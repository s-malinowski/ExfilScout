import type { Item } from "./data";
import { bartersWith, buying, cheapest, craftable, needs, profits, sale, sameFaction, type Access, type Need, type Sale } from "./logic.ts";

/** `worth`: roubles one of them brings that way; `takes`: how many are needed. */
export type Use = { kind: "craft" | "barter"; what: string; where: string; takes: number; worth: number };
export type Advice = { verdict: "KEEP" | "SELL" | "USE"; reasons: string[]; sale: Sale; slot: number; use?: Use };

const rub = (n: number) => `${Math.round(n).toLocaleString("en-GB")} ₽`;
/** A few names, then how many more. */
const some = (names: string[], n = 2) => { const all = [...new Set(names)]; return all.slice(0, n).join(", ") + (all.length > n ? ` and ${all.length - n} more` : ""); };

/** What one of the item brings as part of a craft or barter this profile can make now, best first. The other parts are paid for. */
export function uses(a: Access, item: Item): Use[] {
  const { game } = a, name = (id: string) => game.items[id]?.shortName ?? "Unknown item";
  const crafts = profits(a, (c) => craftable(a, c) && c.requiredItems.some((r) => r.item === item.id && !r.attributes?.tool)).filter((p) => p.priced).map((p): Use => {
    const mine = p.inputs.filter((i) => i.item === item.id && !i.tool), count = mine.reduce((n, i) => n + i.count, 0);
    return { kind: "craft", what: name(p.craft.productItem.item), where: `${game.stations[p.craft.station]?.name} ${p.craft.level}`, takes: count, worth: (p.profit + mine.reduce((n, i) => n + i.source.cost * i.count, 0)) / count };
  });
  const makes = Map.groupBy(game.barters, (b) => b.offeredItem.item);
  const barters = bartersWith(a, item.id).filter((b) => b.open).flatMap(({ barter: b, count }): Use[] => {
    const rest = b.requiredItems.filter((r) => r.item !== item.id).map((r) => ({ n: r.count, s: cheapest(a, r.item, makes, 0) }));
    if (rest.some((r) => r.s.via === "none")) return [];
    const worth = (sale(a, game.items[b.offeredItem.item], b.offeredItem.count).net - rest.reduce((n, r) => n + r.s.cost * r.n, 0)) / count;
    return [{ kind: "barter", what: name(b.offeredItem.item), where: `${game.traders[b.trader]?.name} ${b.minTraderLevel}`, takes: count, worth }];
  });
  return [...crafts, ...barters].sort((x, y) => y.worth - x.worth);
}

/** Unfinished tasks a key opens a door for, accepted ones first. */
function doors({ game, docs, status }: Access, key: string): { name: string; active: boolean }[] {
  return Object.values(game.tasks)
    .filter((t) => !["complete", "failed"].includes(status[t.id]) && sameFaction(t, docs) && (t.neededKeys.some((k) => k.keys?.includes(key)) || t.objectives.some((o) => o.requiredKeys?.some((g) => g.includes(key)))))
    .map((t) => ({ name: t.name, active: status[t.id] === "active" })).sort((x, y) => Number(y.active) - Number(x.active));
}

/**
 * Tells which of the needs for an item are a reason to keep it. Things for later are worth their place
 * only when they are near, or cannot simply be bought when the time comes.
 */
export function holding(a: Access, item: Item): (n: Need) => boolean {
  const again = buying(a, item).now;
  return (n) => n.active || (n.item.length < 8 && (n.fir || !again || (n.source === "quest" && ["available", "unsure"].includes(a.status[n.id]))));
}

/**
 * Whether to keep an item, put it to use or sell it, with the reasons, the weightiest first.
 * `mates` are the names of squad members who need it.
 */
export function advise(a: Access, item: Item, mates: string[] = []): Advice {
  const { game, docs, status } = a, sold = sale(a, item), slot = sold.net / (item.width * item.height || 1);
  const mine = needs(game, status, docs).filter((n) => n.item.includes(item.id));
  const name = (n: Need) => (n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name} ${n.key.split(":")[1]}`);
  const again = buying(a, item).now;
  const now = mine.filter((n) => n.active);
  const later = mine.filter((n) => !n.active), hold = later.filter(holding(a, item));
  const spare = later.filter((n) => !hold.includes(n));
  const keys = item.types.includes("keys") ? doors(a, item.id) : [], owned = (docs.owned?.[item.id] ?? 0) > 0;
  const left = (all: Need[]) => all.reduce((n, x) => n + x.left, 0);
  const reasons: string[] = [];
  if (now.length) reasons.push(`Needed now: ${left(now)} for ${some(now.map(name))}`);
  if (keys.length && !owned) reasons.push(`Opens a door for ${some(keys.map((k) => k.name))}`);
  if (mates.length) reasons.push(`${some(mates)} ${mates.length > 1 ? "need" : "needs"} this`);
  if (hold.length) reasons.push(`Needed later: ${left(hold)} for ${some(hold.map(name))}`);
  if ([...now, ...hold].some((n) => n.fir)) reasons.push([...now, ...hold].every((n) => n.fir) ? "Must be found in raid" : "Some must be found in raid");
  if (reasons.length) return { verdict: "KEEP", reasons, sale: sold, slot };

  if (keys.length && owned) reasons.push("You have this key");
  if (spare.length) reasons.push(`Needed later for ${some(spare.map(name))}, but ${again ? "you can buy it again" : "many items will do"}`);
  const use = uses(a, item)[0];
  if (use && use.worth > sold.net) return { verdict: "USE", reasons: [`${use.kind === "craft" ? "Craft" : "Barter for"} ${use.what} at ${use.where}, takes ${use.takes}: ${rub(use.worth)} each, sold ${rub(sold.net)}`, ...reasons], sale: sold, slot, use };
  const best = sold.via === "none" ? "Nobody buys it right now" : sold.via === "flea" ? `Flea: ${rub(sold.net)} after the fee` : `${game.traders[sold.trader!]?.name} pays the most: ${rub(sold.net)}`;
  return { verdict: "SELL", reasons: [best, ...reasons], sale: sold, slot };
}

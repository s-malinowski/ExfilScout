import { holding } from "./advice.ts";
import { bestTrader, MONEY, needs, sale, sameFaction, type Access } from "./logic.ts";
import type { Spot } from "./match.ts";
import type { Item } from "./data.ts";

/** now: an accepted task or the next hideout level wants it; later: something after that; ask: could not be told. */
export type Tag = { x: number; y: number; kind: "now" | "later" | "sell" | "price" | "ask"; text: string; sub?: string };
export type Stash = { tags: Tag[]; total: number; key: string };
/** "12k" fits in one cell, "12,345 ₽" does not. */
export const brief = (n: number) => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 9_950 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`);

/** Where one piece sells best, with the flea market fee taken off. The flea market only takes what was found in raid. */
export function best(a: Access, i: Item, fir: boolean): { price: number; to: string } | undefined {
  const t = bestTrader(i), s = fir ? sale(a, i) : undefined;
  if (s?.via === "flea") return { price: s.net, to: "Flea" };
  return t && { price: t.priceRUB, to: a.game.traders[t.trader]?.name ?? "Trader" };
}

/** `fir`: how many of those left have to be found in raid. */
type Want = { left: number; now: boolean; fir: number; kappa: boolean };
/** How many of each item to keep for tasks and the hideout, by the same rule as the advice on the price card, with the keys that open task spots. */
export function wanted(a: Access): Map<string, Want> {
  const out = new Map<string, Want>();
  const add = (id: string, left: number, now: boolean, fir: boolean, kappa = false) => { const w = out.get(id); out.set(id, { left: (w?.left ?? 0) + left, now: now || !!w?.now, fir: (w?.fir ?? 0) + (fir ? left : 0), kappa: kappa || !!w?.kappa }); };
  for (const n of needs(a.game, a.status, a.docs)) for (const id of n.item) if (a.game.items[id] && holding(a, a.game.items[id])(n)) add(id, n.left, n.active, n.fir, n.kappa);
  const keys = new Map<string, boolean>();
  for (const t of Object.values(a.game.tasks)) {
    if (["complete", "failed"].includes(a.status[t.id]) || !sameFaction(t, a.docs)) continue;
    for (const k of [...t.neededKeys.flatMap((k) => k.keys ?? []), ...t.objectives.flatMap((o) => o.requiredKeys?.flat() ?? [])]) keys.set(k, keys.get(k) || a.status[t.id] === "active");
  }
  for (const [k, now] of keys) if (!a.docs.owned?.[k]) add(k, 1, now, false);
  return out;
}

/** What to do with every item seen on the screen. */
export function judge(a: Access, spots: Spot<Item>[]): Omit<Stash, "key"> {
  const want = wanted(a), used = new Map<string, number>();
  const take = (key: string, most: number) => { const n = used.get(key) ?? 0; if (n < most) used.set(key, n + 1); return n < most; };
  let total = 0;
  const tags = [...spots].sort((p, q) => Math.round(p.y - q.y) || p.x - q.x).flatMap(({ x, y, found, fir }): Tag[] => {
    const [i] = found;
    if (!i) return [{ x, y, kind: "ask", text: "?" }];
    if (i.categories.includes(MONEY)) return [];
    const needed = found.filter((f) => want.has(f.id));
    // One of the things with this name is needed and another is not: never call that one for sale.
    if (needed.length && needed.length < found.length) return [{ x, y, kind: "ask", text: "Check", sub: "maybe" }];
    const w = want.get(i.id);
    if (w) {
      const special = fir && take(`${i.id} fir`, w.fir);
      if (special || take(i.id, w.left - w.fir)) return [{ x, y, kind: w.now ? "now" : "later", text: `Keep ${w.left}`, sub: w.kappa && (special || !w.fir) ? "Kappa" : special ? "FIR" : w.now ? "now" : "later" }];
    }
    const sales = found.map((f) => best(a, f, fir)).filter((s) => !!s).sort((p, q) => p.price - q.price), [s] = sales;
    if (!s || sales.length < found.length) return [{ x, y, kind: "price", text: found.length > 1 ? "?" : "no buyer" }];
    // Bought or taken from a player: the task that needs this item does not accept it.
    if (w && !fir && w.fir > (used.get(`${i.id} fir`) ?? 0)) return [{ x, y, kind: "ask", text: "Not FIR", sub: brief(s.price) }];
    const same = sales.at(-1)!.price <= s.price * 1.4;
    // Things for barter have no other use. The rest is gear the player may want, so it only gets a price.
    const loot = found.every((f) => f.types.includes("barter") && !f.types.includes("container") && !f.types.includes("specialSlot"));
    if (loot && same) total += s.price;
    return [{ x, y, kind: loot && same ? "sell" : "price", text: `${brief(s.price)}${same ? "" : "+"}`, sub: i.types.includes("ammo") ? "each" : s.to }];
  });
  return { tags, total };
}

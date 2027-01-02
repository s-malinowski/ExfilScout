import type { Barter, Craft, Extract, Flea, Game, GameMap, Item, Objective, Offer, Stack, Task } from "./data";
import type { Vec } from "./geo";

export type Stored = "active" | "failed" | "complete" | "locked";
/** "unsure": every known requirement is met, but the game also checks something it never writes to disk. */
export type Status = Stored | "available" | "unsure";
export type Quests = Record<string, { state: string; at: string }>;
export type Docs = {
  level?: number; faction?: string; traders?: Record<string, number>; hideout?: Record<string, number>; counts?: Record<string, number>;
  owned?: Record<string, number>; hiddenTasks?: string[]; skill?: number; rep?: Record<string, number>; prestige?: number; [k: string]: unknown;
};

/** Raises the level to what accepted tasks require and fills in an unset faction from faction-only tasks. */
export function inferred(tasks: Record<string, Task>, quests: Quests, docs: Docs): Docs {
  const taken = Object.keys(quests).filter((id) => quests[id].state !== "locked" && tasks[id]).map((id) => tasks[id]);
  return {
    ...docs,
    level: Math.max(docs.level ?? 1, ...taken.map((t) => t.minPlayerLevel)),
    faction: docs.faction || taken.find((t) => t.factionName !== "Any")?.factionName.toUpperCase(),
  };
}

/** Status of every task. Finished follow-ups imply finished prerequisites, which covers logs the launcher deleted. */
export function statuses(tasks: Record<string, Task>, quests: Quests, docs: Docs): Record<string, Status> {
  const out: Record<string, Status> = {};
  const stored = (id: string) => quests[id]?.state as Stored | undefined;
  const complete = (id: string) => {
    for (const r of tasks[id]?.taskRequirements ?? []) {
      if (r.status.length === 1 && r.status[0] === "complete" && !out[r.task] && !stored(r.task)) {
        out[r.task] = "complete";
        complete(r.task);
      }
    }
  };
  for (const id in tasks) {
    const s = stored(id);
    if (!s) continue;
    out[id] = s;
    if (s === "active" || s === "complete") complete(id);
  }
  const met = (r: { task: string; status: string[] }) => {
    const s = out[r.task];
    return r.status.some((want) => s === want || (want === "active" && s === "complete"));
  };
  // Decide on known states only, so one derived "available" never unlocks the next task.
  const open = Object.values(tasks).filter(
    (t) => !out[t.id] && t.minPlayerLevel <= (docs.level ?? 1) && sameFaction(t, docs) && t.taskRequirements.every(met) && traderMet(t, docs) && (!t.requiredPrestige || (docs.prestige ?? 0) > 0),
  );
  for (const id in tasks) out[id] ??= "locked";
  for (const t of open) out[t.id] = t.otherRequirements?.some((r) => r.type === "globalVariable") ? "unsure" : "available";
  return out;
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  ">=": (a, b) => a >= b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, "<": (a, b) => a < b, "==": (a, b) => a === b,
};
const traderMet = (t: Task, d: Docs) =>
  (t.traderRequirements ?? []).every((r) => {
    const have = r.requirementType === "level" ? (d.traders?.[r.trader] ?? 1) : (d.rep?.[r.trader] ?? 0);
    return COMPARE[r.compareMethod]?.(have, r.value) ?? true;
  });

export const sameFaction = (t: Task, d: Docs) => t.factionName === "Any" || !d.faction || t.factionName.toLowerCase() === d.faction.toLowerCase();

/** Prerequisites of a task, nearest first. */
export function chain(tasks: Record<string, Task>, id: string, seen = new Set<string>()): string[] {
  const queue = [id];
  for (let at = queue.shift(); at; at = queue.shift())
    for (const r of tasks[at]?.taskRequirements ?? []) if (!seen.has(r.task) && r.task !== id) seen.add(r.task), queue.push(r.task);
  return [...seen];
}

/** What an extract asks for, in full and short enough for a label on the map. */
export function toll(e: Extract, items: Record<string, Item>): { full: string; short: string } | undefined {
  const t = e.transferItem;
  const item = t && items[t.item];
  if (!item) return;
  return t.count > 1 ? { full: `needs ${t.count} × ${item.name}`, short: `${t.count} ${item.shortName}` } : { full: `needs ${item.name}`, short: "needs an item" };
}

/** Every kind of money, and the one most prices are in. */
export const MONEY = "543be5dd4bdc2deb348b4569", ROUBLES = "5449016a4bdc2d6f028b456f";
/**
 * Extracts that stay shut until someone turns a switch on. The data cannot tell: it lists every
 * linked switch of a map under all of its extracts, so all 29 on Customs seemed to need one.
 */
export const SWITCHED = new Set(["ZB-1013", "Bunker Hermetic Door", "D-2", "Saferoom Exfil", "Hangar Gate", "Parking Gate", "Medical Block Elevator", "Cargo Elevator", "Main Elevator", "Sewage Conduit"]);

/** Extracts that open only for a PMC and a Scav together. The data tells it by the name alone. */
export const coop = (e: Extract) => /co-?op/i.test(e.en ?? e.name);

/** Barters that take an item, the ones this profile can make first. */
export function bartersWith(a: Access, id: string): { barter: Barter; count: number; open: boolean }[] {
  return a.game.barters.flatMap((barter) => {
    const count = barter.requiredItems.reduce((n, r) => n + (r.item === id ? r.count : 0), 0);
    return count ? [{ barter, count, open: unlocked(a, barter) }] : [];
  }).sort((x, y) => Number(y.open) - Number(x.open) || x.barter.minTraderLevel - y.barter.minTraderLevel);
}

export type Need = { item: string[]; left: number; total: number; fir: boolean; source: "quest" | "hideout"; id: string; key: string; active: boolean; /** A task on the way to the Kappa container wants it. */ kappa: boolean };

/** Everything still to be collected. An objective that accepts several items is one need listing them all. */
export function needs(game: Game, status: Record<string, Status>, docs: Docs): Need[] {
  const out: Need[] = [];
  const add = (n: Omit<Need, "left">) => {
    const left = n.total - (docs.counts?.[n.key] ?? 0);
    if (left > 0) out.push({ ...n, left });
  };
  for (const t of Object.values(game.tasks)) {
    if (["complete", "failed"].includes(status[t.id]) || !sameFaction(t, docs)) continue;
    const same = (o: Objective) => String([...(o.items ?? [])].sort());
    const handed = new Set(t.objectives.filter((o) => o.type === "giveItem").map(same));
    for (const o of t.objectives) {
      const item = o.items ?? (o.markerItem ? [o.markerItem] : o.item ? [o.item] : []);
      // "Find" and "hand over" describe the same items, so only the hand-over counts.
      if (!item.length || !["giveItem", "findItem", "plantItem", "mark", "buildWeapon"].includes(o.type)) continue;
      if (o.type === "findItem" && handed.has(same(o))) continue;
      add({ item, total: o.count ?? 1, fir: !!o.foundInRaid, source: "quest", id: t.id, key: o.id, active: status[t.id] === "active", kappa: t.kappaRequired });
    }
  }
  for (const s of Object.values(game.stations)) {
    const built = docs.hideout?.[s.id] ?? 0;
    for (const l of s.levels) {
      if (l.level <= built) continue;
      l.itemRequirements.forEach((r) =>
        add({ item: [r.item], total: r.count, fir: !!r.attributes?.foundInRaid, source: "hideout", id: s.id, key: `${s.id}:${l.level}:${r.item}`, active: l.level === built + 1, kappa: false }),
      );
    }
  }
  return out;
}

export type Pack = { items: { item: string[]; count: number; tasks: string[] }[]; keys: { item: string[]; tasks: string[] }[]; gear: { text: string; task: string }[] };

/** What to take into a raid on a map for the accepted tasks: things to leave there, keys, and what to wear or shoot with. */
export function packing(tasks: Record<string, Task>, status: Record<string, Status>, docs: Docs, map: string): Pack {
  const out: Pack = { items: [], keys: [], gear: [] };
  for (const t of Object.values(tasks)) {
    if (status[t.id] !== "active" || docs.hiddenTasks?.includes(t.id)) continue;
    for (const o of t.objectives) {
      const left = (o.count ?? 1) - (docs.counts?.[o.id] ?? 0);
      if (left <= 0 || (o.maps?.length && !o.maps.includes(map))) continue;
      const item = o.type === "plantItem" ? (o.items ?? []) : o.type === "mark" && o.markerItem ? [o.markerItem] : o.type === "useItem" ? (o.useAny ?? []) : [];
      const same = out.items.find((i) => String(i.item) === String(item));
      if (same) same.count += left, same.tasks.includes(t.name) || same.tasks.push(t.name);
      else if (item.length) out.items.push({ item, count: left, tasks: [t.name] });
      for (const k of o.requiredKeys ?? []) {
        const had = out.keys.find((x) => String(x.item) === String(k));
        if (!had) out.keys.push({ item: k, tasks: [t.name] });
        else if (!had.tasks.includes(t.name)) had.tasks.push(t.name);
      }
      // The lists do not say whether all of it or any one of it counts, so the task's own words are shown.
      if ((o.type === "plantItem" && !item.length) || o.usingWeapon?.length || o.usingWeaponMods?.length || o.wearing?.length || o.notWearing?.length) out.gear.push({ text: o.description, task: t.name });
    }
  }
  return out;
}

/** `places`: the locks of a key by map; `tasks`: unfinished ones that ask for it, accepted ones first. */
export type Ring = { item: Item; places: { map: string; at: Vec[]; power: boolean }[]; tasks: Task[] };
/** Every key with what it is good for. `home`: one name for a map and its night or high level version, so their locks count once. */
export function keyring(game: Game, status: Record<string, Status>, home: (m: GameMap) => string): Ring[] {
  const places = new Map<string, Ring["places"]>(), tasks = new Map<string, Set<Task>>();
  for (const m of Object.values(game.maps)) for (const l of m.locks) {
    const map = home(m), all = places.get(l.key) ?? [], had = all.find((p) => p.map === map);
    places.set(l.key, all);
    if (!had) all.push({ map, at: [l.position], power: l.needsPower });
    else if (!had.at.some((p) => Math.hypot(p.x - l.position.x, p.y - l.position.y, p.z - l.position.z) < 1)) had.at.push(l.position);
  }
  for (const t of Object.values(game.tasks)) {
    if (["complete", "failed"].includes(status[t.id])) continue;
    for (const k of [...t.neededKeys.flatMap((n) => n.keys ?? []), ...t.objectives.flatMap((o) => o.requiredKeys?.flat() ?? [])]) tasks.set(k, (tasks.get(k) ?? new Set()).add(t));
  }
  const now = (r: Ring) => Number(r.tasks.some((t) => status[t.id] === "active"));
  return Object.values(game.items).filter((i) => i.types.includes("keys"))
    .map((item): Ring => ({ item, places: places.get(item.id) ?? [], tasks: [...(tasks.get(item.id) ?? [])].sort((a, b) => Number(status[b.id] === "active") - Number(status[a.id] === "active")) }))
    .sort((a, b) => now(b) - now(a) || b.tasks.length - a.tasks.length || fleaPrice(b.item) - fleaPrice(a.item));
}

/** What became of a raid. The game does not log it, so the player says it. */
export type Result = "survived" | "died";
export const resultsOf = (docs: Docs) => (docs.results as Record<string, Result> | undefined) ?? {};
/** Share of raids survived, among those the player marked. */
export function survival(raids: { raid_id: string }[], results: Record<string, Result>): { marked: number; share: number } {
  const marked = raids.filter((r) => results[r.raid_id]);
  return { marked: marked.length, share: marked.filter((r) => results[r.raid_id] === "survived").length / (marked.length || 1) };
}

/** The round itself, or the one inside an ammo pack. */
export function ammoOf(items: Record<string, Item>, i: Item): Item | undefined {
  const round = i.types.includes("ammoBox") ? items[i.containsItems?.[0]?.item ?? ""] : i;
  return round?.properties?.caliber && round.properties.penetrationPower && round.properties.ammoType !== "grenade" ? round : undefined;
}
/**
 * How a round does against undamaged armor of a class: 2 usually goes through, 1 sometimes does, 0 is stopped.
 * A rule of thumb among players, ten points of penetration per class. The game does not publish its own formula.
 */
export const pierces = (i: Item, armor: number) => { const short = armor * 10 - (i.properties?.penetrationPower ?? 0); return short <= 0 ? 2 : short <= 7 ? 1 : 0; };
export const damage = (i: Item) => `${(i.properties?.projectileCount ?? 1) > 1 ? `${i.properties!.projectileCount} × ` : ""}${i.properties?.damage}`;

const extra = (n = 0) => `${n > 0 ? "+" : ""}${Math.round(n * 100)}%`;
/** Added chance to cause a light and a heavy bleed. */
export const bleeds = (i: Item) => [extra(i.properties?.lightBleedModifier), extra(i.properties?.heavyBleedModifier)] as const;
export const bleeding = (i: Item) => (i.properties?.lightBleedModifier ?? 0) > 0 || (i.properties?.heavyBleedModifier ?? 0) > 0;

/** Rounds by caliber, best penetration first. A caliber is named by the words its rounds share. */
export function calibers(items: Record<string, Item>): { name: string; rounds: Item[] }[] {
  const rounds = Object.values(items).filter((i) => !i.types.includes("ammoBox") && ammoOf(items, i));
  return [...Map.groupBy(rounds, (i) => i.properties!.caliber!).values()].map((g) => {
    const words = g.map((i) => (i.en ?? i.name).split(" "));
    const n = g.length === 1 ? 1 : words[0].findIndex((w, k) => k === words[0].length - 1 || words.some((x) => x[k] !== w));
    return { name: words[0].slice(0, Math.max(1, n)).join(" "), rounds: g.sort((a, b) => b.properties!.penetrationPower! - a.properties!.penetrationPower!) };
  }).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

export const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Whether a text has what was typed, however either is spaced or dashed: "hk417" finds "HK 417". */
export const has = (text: string, query: string) => plain(text).includes(plain(query));
/** Guns a search means. Every word has to start at a word of the name and may run on into the next, so "ak 74", "ak74n", "hk417" and "m4" all work. */
export function gunsNamed(items: Record<string, Item>, query: string): Item[] {
  const words = query.split(/\s+/).map(plain).filter(Boolean);
  if (!words.length) return [];
  return Object.values(items).filter((i) => {
    if (!i.properties?.allowedAmmo?.length || !i.types.includes("gun")) return false;
    const name = [i.name, i.shortName].flatMap((s) => s.split(/[\s-]+/).map((_, n, all) => plain(all.slice(n).join(""))));
    return words.every((w) => name.some((n) => n.startsWith(w)));
  });
}
/** Whether a round's name or its caliber has every word of a search, dots and dashes aside. */
export const roundNamed = (i: Item, caliber: string, query: string) => query.split(/\s+/).map(plain).every((w) => `${caliber} ${i.name}`.split(/\s+/).some((x) => plain(x).includes(w)));

/** Everything that has ended by now, and which of it was not announced yet. */
export function finished<T extends { id: string; end: number }>(all: T[], told: string[], now: number): { fresh: T[]; done: string[] } {
  const over = all.filter((x) => x.end <= now);
  return { fresh: over.filter((x) => !told.includes(x.id)), done: over.map((x) => x.id) };
}

/** Seconds per coin. Every extra graphics card adds the same share of the first card's speed. */
export const coinTime = (base: number, cards: number) => base / (1 + (cards - 1) * 0.041225);

/** A timer of the player's own. `build`: the hideout level that is ready when it ends. */
export type Timer = { id: string; name: string; end: number; build?: { station: string; level: number } };
export type Farm = { cards: number; since: number };
export type Water = { filter: number; since: number };

/** The recipes behind the bitcoin farm and the water collector. */
export function steady(game: Game) {
  const at = (name: string) => Object.values(game.stations).find((s) => s.normalizedName === name);
  const filter = Object.values(game.items).find((i) => i.normalizedName === "water-filter")?.id;
  const farm = at("bitcoin-farm"), water = at("water-collector");
  const coin = game.crafts.find((c) => c.station === farm?.id), can = game.crafts.find((c) => c.station === water?.id && c.requiredItems.some((r) => r.item === filter));
  /** Share of a filter that one canister takes, in percent. */
  return { farm, water, coin, can, use: (can?.requiredItems[0].count ?? 0) * 100 };
}

/** When the bitcoin farm is full and the water collector stops. Emptying one starts it again under a new id. */
export function stops({ coin, can, use }: ReturnType<typeof steady>, docs: Docs): Timer[] {
  const f = docs.farm as Farm | undefined, w = docs.water as Water | undefined, out: Timer[] = [];
  if (coin && f?.cards) out.push({ id: `farm:${f.since}`, name: "Bitcoin farm is full", end: f.since + 3000 * coinTime(coin.duration, f.cards) });
  const share = w && use ? Math.min(1, w.filter / use) : 1;
  if (can && w && share > 0) out.push({ id: `water:${w.since}`, name: share < 1 ? "Water filter is used up" : "Water canister", end: w.since + can.duration * 1000 * share });
  return out;
}

/** Restocks of traders with a starred offer. One that is over an hour old is no news any more. */
export function restocks(game: Game, docs: Docs, now: number): Timer[] {
  const starred = new Set(((docs.offers as string[] | undefined) ?? []).map((k) => k.split(":")[0]));
  return Object.values(game.traders).filter((t) => starred.has(t.id)).map((t) => ({ id: `restock:${t.id}:${t.resetTime}`, name: t.name, end: Date.parse(t.resetTime) })).filter((t) => t.end > now - 3_600_000);
}

export const trend = (i: Item) => (i.changeLast48hPercent ? `${i.changeLast48hPercent > 0 ? "+" : ""}${Math.round(i.changeLast48hPercent)}% in 48 h` : "");

export const fleaPrice = (i?: Item) => i?.avg24hPrice || i?.lastLowPrice || 0;

/** Flea market listing fee for `count` items at `price` each. */
export function fleaFee(base: number, price: number, count: number, flea: Flea): number {
  if (base <= 0 || price <= 0) return 0;
  const offer = Math.log10(base / price);
  const ask = Math.log10(price / base);
  const curve = (x: number) => 4 ** (x > 0 ? x ** 1.08 : x);
  return Math.ceil(base * flea.sellOfferFeeRate * curve(offer) * count + price * flea.sellRequirementFeeRate * curve(ask) * count);
}

/** `locked`: this profile lacks the trader level or the finished task for it. */
export type Source = { cost: number; via: "flea" | "trader" | "barter" | "none"; trader?: string; level?: number; locked?: boolean; barter?: Barter };
/** `any` also takes offers this profile has not unlocked. */
export type Access = { game: Game; docs: Docs; status: Record<string, Status>; any?: boolean };

const unlocked = ({ docs, status }: Access, o: Pick<Offer, "trader" | "minTraderLevel" | "taskUnlock">) =>
  (docs.traders?.[o.trader] ?? 1) >= (o.minTraderLevel ?? 1) && (!o.taskUnlock || status[o.taskUnlock] === "complete");
export const onFlea = (a: Access, i: Item) => (a.any || (a.docs.level ?? 1) >= a.game.flea.minPlayerLevel) && !i.types.includes("noFlea") && fleaPrice(i) > 0;

/** Trader offers this profile can use first, then by price, and whether the item can be bought at all right now. */
export function buying(a: Access, i: Item): { offer?: Offer; now: boolean } {
  const offers = i.buyFromTrader.map((o) => ({ o, open: unlocked(a, o) })).sort((x, y) => Number(y.open) - Number(x.open) || x.o.priceRUB - y.o.priceRUB);
  return { offer: offers[0]?.o, now: !!offers[0]?.open || onFlea(a, i) };
}

/** Cheapest way to get one item with the trader levels and tasks this profile has. */
export function cheapest(a: Access, id: string, barters: Map<string, Barter[]>, depth = 1): Source {
  const item = a.game.items[id];
  if (!item) return { cost: 0, via: "none" };
  const options: Source[] = item.buyFromTrader.filter((o) => a.any || unlocked(a, o)).map((o) => ({ cost: o.priceRUB, via: "trader", trader: o.trader, level: o.minTraderLevel ?? 1, locked: !unlocked(a, o) }));
  if (onFlea(a, item)) options.push({ cost: fleaPrice(item), via: "flea" });
  // ponytail: a barter's own inputs are priced as cash only; raise depth if nested barters ever matter
  if (depth)
    for (const b of barters.get(id) ?? []) {
      if (!a.any && !unlocked(a, b)) continue;
      const parts = b.requiredItems.map((r) => ({ s: cheapest(a, r.item, barters, depth - 1), n: r.count }));
      if (parts.every((p) => p.s.via !== "none")) options.push({ cost: parts.reduce((x, p) => x + p.s.cost * p.n, 0) / b.offeredItem.count, via: "barter", trader: b.trader, level: b.minTraderLevel, locked: !unlocked(a, b), barter: b });
    }
  return options.sort((x, y) => x.cost - y.cost)[0] ?? { cost: 0, via: "none" };
}

export const bestTrader = (i?: Item) => i?.sellToTrader.reduce<Offer | undefined>((a, b) => (a && a.priceRUB >= b.priceRUB ? a : b), undefined);

export type Profit = {
  craft: Craft; inputs: (Stack & { tool: boolean; source: Source })[]; cost: number; sale: number; fee: number; via: Sale["via"]; profit: number; perHour: number;
  ready: boolean; priced: boolean;
};

export const craftable = (a: Access, c: Craft) => (a.docs.hideout?.[c.station] ?? 0) >= c.level && (!c.taskUnlock || a.status[c.taskUnlock] === "complete");

export type Sale = { via: "flea" | "trader" | "none"; trader?: string; gross: number; fee: number; net: number };
/** The better way to sell, with the flea market's fee taken off. */
export function sale(a: Access, item: Item | undefined, count = 1): Sale {
  const best = bestTrader(item), trader = (best?.priceRUB ?? 0) * count;
  const gross = item && onFlea(a, item) ? fleaPrice(item) * count : 0;
  const fee = gross ? fleaFee(item!.basePrice, fleaPrice(item), count, a.game.flea) : 0;
  if (gross - fee > trader) return { via: "flea", gross, fee, net: gross - fee };
  return { via: trader ? "trader" : "none", trader: best?.trader, gross: trader, fee: 0, net: trader };
}

/** `only` leaves out crafts before the slow part, which is pricing what goes into them. */
export function profits(a: Access, only: (c: Craft) => boolean = () => true): Profit[] {
  const speed = 1 - 0.0075 * Math.min(50, a.docs.skill ?? 0);
  const barters = Map.groupBy(a.game.barters, (b) => b.offeredItem.item);
  return a.game.crafts
    .filter(only)
    .map((craft): Profit => {
      // Tools come back when the craft ends, so they are shown but not charged.
      const inputs = craft.requiredItems.map((r) => ({ ...r, tool: !!r.attributes?.tool, source: cheapest(a, r.item, barters) }));
      const used = inputs.filter((i) => !i.tool);
      const cost = used.reduce((s, i) => s + i.source.cost * i.count, 0);
      const { item: id, count } = craft.productItem;
      const sold = sale(a, a.game.items[id], count);
      const profit = sold.net - cost;
      return {
        craft, inputs, cost, sale: sold.gross, fee: sold.fee, via: sold.via, profit, perHour: profit / ((craft.duration * speed) / 3600 || 1),
        ready: craftable(a, craft),
        priced: used.every((i) => i.source.via !== "none") && sold.net > 0,
      };
    })
    .sort((x, y) => Number(y.priced) - Number(x.priced) || y.perHour - x.perHour);
}

export type NextTask = { task: Task; score: number; unlocks: string[]; reasons: string[] };

/** Best tasks to do next, with the reasons behind the order. */
export function nextTasks(tasks: Record<string, Task>, status: Record<string, Status>): NextTask[] {
  const followers = new Map<string, string[]>();
  for (const t of Object.values(tasks)) for (const r of t.taskRequirements) followers.set(r.task, [...(followers.get(r.task) ?? []), t.id]);
  const open = Object.values(tasks).filter((t) => ["active", "available", "unsure"].includes(status[t.id]));
  const perMap = new Map<string, number>();
  for (const t of open) for (const m of taskMaps(t)) perMap.set(m, (perMap.get(m) ?? 0) + 1);
  return open
    .map((task) => {
      const seen = new Set<string>();
      const stack = [task.id];
      for (let id = stack.pop(); id; id = stack.pop()) for (const f of followers.get(id) ?? []) if (!seen.has(f) && status[f] !== "complete") seen.add(f), stack.push(f);
      const together = Math.max(0, ...taskMaps(task).map((m) => perMap.get(m)! - 1));
      const reasons: string[] = [];
      if (seen.size) reasons.push(`Unlocks ${seen.size}`);
      if (task.kappaRequired) reasons.push("Kappa");
      if (task.lightkeeperRequired) reasons.push("Lightkeeper");
      if (together) reasons.push(`${together} more on this map`);
      if (status[task.id] === "unsure") reasons.push("May not be offered yet");
      const score = (status[task.id] === "unsure" ? -30 : 0) + seen.size * 2 + (task.kappaRequired ? 12 : 0) + (task.lightkeeperRequired ? 8 : 0) + Math.min(together, 10) + (status[task.id] === "active" ? 6 : 0);
      return { task, score, unlocks: [...seen], reasons };
    })
    .sort((a, b) => b.score - a.score || a.task.minPlayerLevel - b.task.minPlayerLevel);
}

export const open = (o: Objective, docs: Docs) => (docs.counts?.[o.id] ?? 0) < (o.count ?? 1);
/** `outline`: the whole area that counts, where it is known. The point itself is its middle. `tall`: it reaches over several floors. */
export type Place = Vec & { outline?: Vec[]; tall?: boolean };
export const placesOf = (o: Objective, map?: string): Place[] => [...(o.zones ?? []).filter((z) => z.map === map).map((z) => (z.outline && z.outline.length > 2 ? { ...z.position, outline: z.outline, tall: (z.top ?? 0) - (z.bottom ?? 0) > 8 } : z.position)), ...(o.possibleLocations ?? []).filter((l) => l.map === map).flatMap((l) => l.positions)];
/** Places on a map where a task still has something to do. */
export const spots = (t: Task, map: string | undefined, docs: Docs) =>
  t.objectives.filter((o) => open(o, docs)).flatMap((o) => placesOf(o, map).map((p) => ({ ...p, label: t.name, task: t.id, objective: o.id })));

export type Site = { p: Place; objective: string; type: string; text: string; areas: Vec[][] };
/** The same places for the map, once each: what a task asks for in one place would lie on top of each other there. */
export function sites(t: Task, map: string, docs: Docs): Site[] {
  const out: Site[] = [];
  for (const o of t.objectives) {
    if (!open(o, docs)) continue;
    for (const p of placesOf(o, map)) {
      const areas = p.outline ? [p.outline] : [], same = out.find((s) => Math.hypot(s.p.x - p.x, s.p.y - p.y, s.p.z - p.z) < 3);
      if (!same) { out.push({ p, objective: o.id, type: o.type, text: o.description, areas }); continue; }
      // Getting there is part of whatever else there is to do.
      if (same.type === "visit") same.type = o.type;
      if (!same.text.split("\n").includes(o.description)) same.text += `\n${o.description}`;
      same.areas.push(...areas);
    }
  }
  return out;
}

export function taskMaps(t: Task): string[] {
  const ids = new Set<string>(t.map ? [t.map] : []);
  // An objective open on many maps does not tie the task to any of them.
  for (const o of t.objectives) {
    for (const z of o.zones ?? []) ids.add(z.map);
    for (const l of o.possibleLocations ?? []) ids.add(l.map);
    if (o.maps && o.maps.length <= 3) o.maps.forEach((m) => ids.add(m));
  }
  return [...ids];
}

/** One way to get an item. `left`: the tasks still to be done for it, the first ones first. */
export type Way = { via: "trader" | "barter" | "craft" | "flea"; at: string; level: number; have: number; left: string[]; cost?: number; barter?: Barter; craft?: Craft };
const steps = (w: Way) => Math.max(0, w.level - w.have) * 5 + w.left.length;
/** Every way to get an item, with what is still missing for it, the nearest first. */
export function ways({ game, docs, status }: Access, id: string): Way[] {
  const left = (t?: string | null) => (t && game.tasks[t] ? [...chain(game.tasks, t).reverse(), t].filter((x) => status[x] !== "complete") : []);
  const offers = (game.items[id]?.buyFromTrader ?? []).map((o): Way => ({ via: "trader", at: o.trader, level: o.minTraderLevel ?? 1, have: docs.traders?.[o.trader] ?? 1, left: left(o.taskUnlock), cost: o.priceRUB }));
  const swaps = game.barters.filter((b) => b.offeredItem.item === id).map((b): Way => ({ via: "barter", at: b.trader, level: b.minTraderLevel, have: docs.traders?.[b.trader] ?? 1, left: left(b.taskUnlock), barter: b }));
  const made = game.crafts.filter((c) => c.productItem.item === id).map((c): Way => ({ via: "craft", at: c.station, level: c.level, have: docs.hideout?.[c.station] ?? 0, left: left(c.taskUnlock), craft: c }));
  const item = game.items[id], flea: Way[] = item && !item.types.includes("noFlea") && fleaPrice(item) ? [{ via: "flea", at: "", level: game.flea.minPlayerLevel, have: docs.level ?? 1, left: [], cost: fleaPrice(item) }] : [];
  return [...offers, ...swaps, ...made, ...flea].sort((a, b) => steps(a) - steps(b) || (a.cost ?? Infinity) - (b.cost ?? Infinity));
}

const objectiveMaps = (o: Objective) => [...new Set([...(o.zones ?? []).map((z) => z.map), ...(o.possibleLocations ?? []).map((l) => l.map), ...(o.maps ?? [])])];
export type Trip = { maps: string[]; tasks: Task[]; whole: Task[] };
/**
 * Maps by how many accepted tasks can be moved forward there in one raid. `whole`: tasks that need no other map.
 * `same` joins maps that are one place, such as day and night Factory.
 */
export function trips(tasks: Record<string, Task>, status: Record<string, Status>, docs: Docs, same: (map: string) => string): Trip[] {
  const out = new Map<string, Trip>();
  for (const t of Object.values(tasks)) {
    if (status[t.id] !== "active") continue;
    const open = t.objectives.filter((o) => (docs.counts?.[o.id] ?? 0) < (o.count ?? 1));
    // A task tied to one map does not always say so again where it asks for kills or an extract.
    const at = open.map((o) => { const m = objectiveMaps(o); return m.length || !t.map || !["shoot", "extract"].includes(o.type) ? m : [t.map]; });
    // As in taskMaps, an objective open on many maps is no reason to pick any of them.
    const tied = at.filter((m) => m.length <= 3).flat();
    const here = new Set(tied.map(same));
    for (const key of here) {
      const trip = out.get(key) ?? { maps: [], tasks: [], whole: [] };
      trip.maps = [...new Set([...trip.maps, ...tied.filter((m) => same(m) === key)])];
      trip.tasks.push(t);
      if (open.every((o, n) => o.optional || !at[n].length || at[n].some((m) => same(m) === key))) trip.whole.push(t);
      out.set(key, trip);
    }
  }
  return [...out.values()].sort((a, b) => b.tasks.length - a.tasks.length || b.whole.length - a.whole.length);
}

/** What to call out about a raid, from the log times of its steps. Nothing when they are old, as after a start of the app in the middle of a raid. */
export function raidSignal(found: string | undefined, ready: string | undefined, now: number): string | undefined {
  const at = ready ?? found;
  return at && now - Date.parse(at.replace(" ", "T")) < 30_000 ? (ready ? "Raid starts" : "Raid found") : undefined;
}

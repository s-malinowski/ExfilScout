import type { Barter, Craft, Extract, Flea, Game, Item, Offer, Stack, Task } from "./data";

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

/**
 * Extracts that stay shut until someone turns a switch on. The data cannot tell: it lists every
 * linked switch of a map under all of its extracts, so all 29 on Customs seemed to need one.
 */
export const SWITCHED = new Set(["ZB-1013", "Bunker Hermetic Door", "D-2", "Saferoom Exfil", "Hangar Gate", "Parking Gate", "Medical Block Elevator", "Cargo Elevator", "Main Elevator", "Sewage Conduit"]);

/** Barters that take an item, the ones this profile can make first. */
export function bartersWith(a: Access, id: string): { barter: Barter; count: number; open: boolean }[] {
  return a.game.barters.flatMap((barter) => {
    const count = barter.requiredItems.reduce((n, r) => n + (r.item === id ? r.count : 0), 0);
    return count ? [{ barter, count, open: unlocked(a, barter) }] : [];
  }).sort((x, y) => Number(y.open) - Number(x.open) || x.barter.minTraderLevel - y.barter.minTraderLevel);
}

export type Need = { item: string[]; left: number; total: number; fir: boolean; source: "quest" | "hideout"; id: string; key: string; active: boolean };

/** Everything still to be collected. An objective that accepts several items is one need listing them all. */
export function needs(game: Game, status: Record<string, Status>, docs: Docs): Need[] {
  const out: Need[] = [];
  const add = (n: Omit<Need, "left">) => {
    const left = n.total - (docs.counts?.[n.key] ?? 0);
    if (left > 0) out.push({ ...n, left });
  };
  for (const t of Object.values(game.tasks)) {
    if (["complete", "failed"].includes(status[t.id]) || !sameFaction(t, docs)) continue;
    const handed = new Set(t.objectives.filter((o) => o.type === "giveItem").map((o) => String(o.items)));
    for (const o of t.objectives) {
      const item = o.items ?? (o.markerItem ? [o.markerItem] : o.item ? [o.item] : []);
      // "Find" and "hand over" describe the same items, so only the hand-over counts.
      if (!item.length || !["giveItem", "findItem", "plantItem", "mark", "buildWeapon"].includes(o.type)) continue;
      if (o.type === "findItem" && handed.has(String(o.items))) continue;
      add({ item, total: o.count ?? 1, fir: !!o.foundInRaid, source: "quest", id: t.id, key: o.id, active: status[t.id] === "active" });
    }
  }
  for (const s of Object.values(game.stations)) {
    const built = docs.hideout?.[s.id] ?? 0;
    for (const l of s.levels) {
      if (l.level <= built) continue;
      l.itemRequirements.forEach((r) =>
        add({ item: [r.item], total: r.count, fir: !!r.attributes?.foundInRaid, source: "hideout", id: s.id, key: `${s.id}:${l.level}:${r.item}`, active: l.level === built + 1 }),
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

/** The round itself, or the one inside an ammo pack. */
export function ammoOf(items: Record<string, Item>, i: Item): Item | undefined {
  const round = i.types.includes("ammoBox") ? items[i.containsItems?.[0]?.item ?? ""] : i;
  return round?.properties?.caliber && round.properties.penetrationPower && round.properties.ammoType !== "grenade" ? round : undefined;
}
export const damage = (i: Item) => `${(i.properties?.projectileCount ?? 1) > 1 ? `${i.properties!.projectileCount} × ` : ""}${i.properties?.damage}`;

const extra = (n = 0) => `${n > 0 ? "+" : ""}${Math.round(n * 100)}%`;
/** Added chance to cause a light and a heavy bleed. */
export const bleeds = (i: Item) => [extra(i.properties?.lightBleedModifier), extra(i.properties?.heavyBleedModifier)] as const;
export const bleeding = (i: Item) => (i.properties?.lightBleedModifier ?? 0) > 0 || (i.properties?.heavyBleedModifier ?? 0) > 0;

/** Rounds by caliber, best penetration first. A caliber is named by the words its rounds share. */
export function calibers(items: Record<string, Item>): { name: string; rounds: Item[] }[] {
  const rounds = Object.values(items).filter((i) => !i.types.includes("ammoBox") && ammoOf(items, i));
  return [...Map.groupBy(rounds, (i) => i.properties!.caliber!).values()].map((g) => {
    const words = g.map((i) => i.name.split(" "));
    const n = g.length === 1 ? 1 : words[0].findIndex((w, k) => k === words[0].length - 1 || words.some((x) => x[k] !== w));
    return { name: words[0].slice(0, Math.max(1, n)).join(" "), rounds: g.sort((a, b) => b.properties!.penetrationPower! - a.properties!.penetrationPower!) };
  }).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Guns a search means. Every word has to start a word of the name, so "ak 74", "ak74n" and "m4" all work. */
export function gunsNamed(items: Record<string, Item>, query: string): Item[] {
  const words = query.split(/\s+/).map(plain).filter(Boolean);
  if (!words.length) return [];
  return Object.values(items).filter((i) => {
    if (!i.properties?.allowedAmmo?.length || !i.types.includes("gun")) return false;
    const name = `${i.name} ${i.shortName}`.split(/\s+/).flatMap((w) => [w, ...w.split("-")]).map(plain);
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
const onFlea = (a: Access, i: Item) => (a.any || (a.docs.level ?? 1) >= a.game.flea.minPlayerLevel) && !i.types.includes("noFlea") && fleaPrice(i) > 0;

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
  craft: Craft; inputs: (Stack & { tool: boolean; source: Source })[]; cost: number; sale: number; fee: number; via: "flea" | "trader"; profit: number; perHour: number;
  ready: boolean; priced: boolean;
};

export function profits(a: Access): Profit[] {
  const speed = 1 - 0.0075 * Math.min(50, a.docs.skill ?? 0);
  const barters = Map.groupBy(a.game.barters, (b) => b.offeredItem.item);
  return a.game.crafts
    .map((craft): Profit => {
      // Tools come back when the craft ends, so they are shown but not charged.
      const inputs = craft.requiredItems.map((r) => ({ ...r, tool: !!r.attributes?.tool, source: cheapest(a, r.item, barters) }));
      const used = inputs.filter((i) => !i.tool);
      const cost = used.reduce((s, i) => s + i.source.cost * i.count, 0);
      const { item: id, count } = craft.productItem;
      const item = a.game.items[id];
      const trader = (bestTrader(item)?.priceRUB ?? 0) * count;
      const gross = item && onFlea(a, item) ? fleaPrice(item) * count : 0;
      const fee = gross ? fleaFee(item.basePrice, fleaPrice(item), count, a.game.flea) : 0;
      const flea = gross - fee > trader;
      const profit = (flea ? gross - fee : trader) - cost;
      return {
        craft, inputs, cost, sale: flea ? gross : trader, fee: flea ? fee : 0, via: flea ? "flea" : "trader", profit, perHour: profit / ((craft.duration * speed) / 3600 || 1),
        ready: (a.docs.hideout?.[craft.station] ?? 0) >= craft.level && (!craft.taskUnlock || a.status[craft.taskUnlock] === "complete"),
        priced: used.every((i) => i.source.via !== "none") && (gross > 0 || trader > 0),
      };
    })
    .sort((x, y) => Number(y.priced) - Number(x.priced) || y.perHour - x.perHour);
}

export type NextTask = { task: Task; score: number; unlocks: number; reasons: string[] };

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
      if (seen.size) reasons.push(`Unlocks later tasks: ${seen.size}`);
      if (task.kappaRequired) reasons.push("Needed for Kappa");
      if (task.lightkeeperRequired) reasons.push("Needed for Lightkeeper");
      if (together) reasons.push(`Other tasks on the same map: ${together}`);
      if (status[task.id] === "active") reasons.push("Already accepted");
      if (status[task.id] === "unsure") reasons.push("The game has an extra hidden condition here");
      const score = (status[task.id] === "unsure" ? -30 : 0) + seen.size * 2 + (task.kappaRequired ? 12 : 0) + (task.lightkeeperRequired ? 8 : 0) + Math.min(together, 10) + (status[task.id] === "active" ? 6 : 0);
      return { task, score, unlocks: seen.size, reasons };
    })
    .sort((a, b) => b.score - a.score || a.task.minPlayerLevel - b.task.minPlayerLevel);
}

/** Places on a map where a task still has something to do. */
export const spots = (t: Task, map: string | undefined, docs: Docs) =>
  t.objectives
    .filter((o) => (docs.counts?.[o.id] ?? 0) < (o.count ?? 1))
    .flatMap((o) => [...(o.zones ?? []).filter((z) => z.map === map).map((z) => z.position), ...(o.possibleLocations ?? []).filter((l) => l.map === map).flatMap((l) => l.positions)])
    .map((p) => ({ ...p, label: t.name }));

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

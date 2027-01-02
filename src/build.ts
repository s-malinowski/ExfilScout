import type { Item, Objective, Slot } from "./data";
import { cheapest, pierces, type Access, type Source } from "./logic.ts";

/** A gun or a part with whatever is mounted on it, by slot. */
export type Node = { id: string; parts: Record<string, Node> };
/** Parts chosen by hand, by "parent item/slot". An empty string keeps the slot empty. */
export type Pins = Record<string, string>;
export type Goal = "recoil" | "balanced" | "ergonomics" | "price";
/**
 * `point`: the most one point (+1 ergonomics or -1% recoil) may cost, 0 is any price.
 * `zoom`: 0 needs no sight, 1 any red dot or scope, more a scope with at least that zoom. `sight`: this very one.
 */
export type Want = { goal: Goal; budget: number; point: number; zoom: number; sight?: string; silencer: boolean; rounds: number; pins: Pins };

/** Points per rouble, only to choose between equal builds: 100,000 roubles weigh a hundredth of a point. */
const HAIR = 1e-7;
const SILENCER = "550aa4cd4bdc2dd8348b456c", IRON = "55818ac54bdc2d5b648b456e", MOUNT = "55818b224bdc2dde698b456f", AUXILIARY = "5a74651486f7744e73386dd1";
type Items = Record<string, Item>;

/** Chambers and revolver cylinders hold rounds, not parts. */
export const slots = (i?: Item): Slot[] => (i?.properties?.slots ?? []).filter((s) => !/^(patron|camora)/.test(s.nameId));
/** The game lets a gun go without a magazine, but it is no use like that. */
export const required = (i: Item, s: Slot) => s.required || (s.nameId === "mod_magazine" && i.types.includes("gun"));
/** Mounts made only to hold a sight. Some add a point of ergonomics even when empty, but nobody wants that on a gun. */
export const holder = (i: Item) => i.categories.includes(MOUNT) && slots(i).length > 0 && slots(i).every((s) => s.nameId.startsWith("mod_scope"));
const scope = (i: Item) => i.properties?.propertiesType === "ItemPropertiesScope";
/** A red dot or a scope, not iron sights. */
export const optic = (i: Item) => scope(i) && !i.categories.includes(IRON);
const hoods = new WeakMap<Items, Set<string>>();
/** Sights, what only holds them, and their eyecups and shades. They are a matter of taste, so they do not count when builds are compared. */
export function aims(items: Items, i: Item): boolean {
  let on = hoods.get(items);
  if (!on) hoods.set(items, (on = new Set(Object.values(items).filter(scope).flatMap((s) => slots(s).filter((x) => x.nameId.startsWith("mod_tactical")).flatMap((x) => x.filters.allowedItems)).filter((id) => items[id]?.categories.includes(AUXILIARY)))));
  return scope(i) || holder(i) || on.has(i.id);
}
export const guns = (items: Items) => Object.values(items).filter((i) => i.properties?.propertiesType === "ItemPropertiesWeapon" && slots(i).length).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
export const zoom = (i: Item) => Math.max(1, ...(i.properties?.zoomLevels ?? []).flat());
export const pinKey = (parent: string, slot: string) => `${parent}/${slot}`;

/** All mounted parts, without the gun itself. */
export const mounted = (n: Node): Node[] => Object.values(n.parts).flatMap((p) => [p, ...mounted(p)]);

/** Ergonomics and recoil leave the sight out. Tasks measure the whole gun, so they ask for it `all`. */
export function stats(items: Items, root: Node, all = false) {
  const gun = items[root.id].properties!;
  const parts = mounted(root).map((n) => items[n.id]), counted = all ? parts : parts.filter((i) => !aims(items, i));
  const sum = (of: (i: Item) => number | undefined, from = counted) => from.reduce((s, i) => s + (of(i) ?? 0), 0);
  const recoil = 1 + sum((i) => i.properties?.recoilModifier);
  return {
    ergonomics: gun.ergonomics! + sum((i) => i.properties?.ergonomics), vertical: gun.recoilVertical! * recoil, horizontal: gun.recoilHorizontal! * recoil,
    weight: items[root.id].weight + sum((i) => i.weight, parts), rounds: parts.find((i) => i.properties?.propertiesType === "ItemPropertiesMagazine")?.properties?.capacity,
  };
}

/** Pairs that cannot be on one gun. */
export function clashes(items: Items, root: Node): [string, string][] {
  const all = [root, ...mounted(root)], ids = new Set(all.map((n) => n.id)), out: [string, string][] = [];
  const filled = new Map(all.flatMap((n) => slots(items[n.id]).filter((s) => n.parts[s.nameId]).map((s) => [s.id, n.parts[s.nameId].id] as const)));
  for (const id of ids) {
    for (const o of items[id].conflictingItems ?? []) if (ids.has(o)) out.push([id, o]);
    for (const s of items[id].conflictingSlotIds ?? []) if (filled.has(s)) out.push([id, filled.get(s)!]);
  }
  return out;
}

/** Required slots that are still empty. */
export const missing = (items: Items, root: Node): string[] =>
  [root, ...mounted(root)].flatMap((n) => slots(items[n.id]).filter((s) => required(items[n.id], s) && !n.parts[s.nameId]).map((s) => s.name));

const contents = (i: Item) => (i.containsItems ?? []).flatMap((c) => Array<string>(c.count).fill(c.item));
/** Rebuilds the tree of a ready-made gun from its flat list of parts. */
export function assemble(items: Items, preset: Item): Node | undefined {
  const [base, ...rest] = contents(preset);
  const gun = preset.properties?.baseItem ?? base;
  if (!items[gun]) return;
  const root: Node = { id: gun, parts: {} }, nodes = [root];
  let best = root, most = -1, tries = 0;
  // A part may fit several slots, and the wrong one can leave no room for the next part.
  const place = (left: string[]): boolean => {
    if (nodes.length > most) most = nodes.length, best = structuredClone(root);
    if (!left.length) return true;
    for (const id of new Set(left)) for (const n of [...nodes]) for (const s of slots(items[n.id])) {
      if (n.parts[s.nameId] || !s.filters.allowedItems.includes(id) || ++tries > 3000) continue;
      const rest = [...left], part: Node = { id, parts: {} };
      rest.splice(left.indexOf(id), 1);
      n.parts[s.nameId] = part, nodes.push(part);
      if (place(rest)) return true;
      delete n.parts[s.nameId], nodes.pop();
    }
    return false;
  };
  place([base, ...rest].filter((id) => id !== gun && items[id] && !items[id].types.includes("ammo")));
  return best;
}

/** A way to get the gun. Parts that come with it cost nothing more. */
export type Start = { preset?: Item; source: Source; free: string[] };
export type Prices = { of: (id: string) => Source; starts: Start[] };

/** Cheapest way to get any item, looked up once each. `any` also counts offers this profile cannot use yet. */
export function pricer(a: Access, any: boolean): Prices["of"] {
  const access = { ...a, any }, barters = Map.groupBy(a.game.barters, (b) => b.offeredItem.item), known = new Map<string, Source>();
  return (id) => known.get(id) ?? (known.set(id, cheapest(access, id, barters)), known.get(id)!);
}
export function prices(a: Access, gun: string, of: Prices["of"], owned = false): Prices {
  const none: Source = { cost: 0, via: "none" };
  if (owned) return { of, starts: [{ source: none, free: [] }] };
  const starts: Start[] = [{ source: of(gun), free: [] }];
  for (const id of a.game.items[gun].properties?.presets ?? []) {
    const preset = a.game.items[id];
    if (preset) starts.push({ preset, source: of(id), free: contents(preset) });
  }
  const sold = starts.filter((s) => s.source.via !== "none");
  return { of, starts: sold.length ? sold : [{ source: none, free: [] }] };
}

export type Bill = { start: Start; total: number; buy: { id: string; count: number; source: Source }[]; unsold: number };
/** What to buy for a build, with the way of getting the gun that makes it cheapest. */
export function bill(p: Prices, root: Node): Bill {
  const bills = p.starts.map((start): Bill => {
    const free = [...start.free], buy = new Map<string, number>();
    for (const { id } of mounted(root)) {
      const n = free.indexOf(id);
      if (n >= 0) free.splice(n, 1);
      else buy.set(id, (buy.get(id) ?? 0) + 1);
    }
    const lines = [...buy].map(([id, count]) => ({ id, count, source: p.of(id) }));
    return { start, buy: lines, total: start.source.cost + lines.reduce((s, l) => s + l.source.cost * l.count, 0), unsold: lines.filter((l) => l.source.via === "none").length };
  });
  return bills.reduce((a, b) => (b.unsold < a.unsold || (b.unsold === a.unsold && b.total < a.total) ? b : a));
}

const foes = new WeakMap<Items, Map<string, Set<string>>>();
/** Clashes in both directions: the data often lists a pair under one of the two only. */
function rivals(items: Items) {
  let all = foes.get(items);
  if (all) return all;
  foes.set(items, (all = new Map()));
  const add = (a: string, b: string) => all.get(a)?.add(b) ?? all.set(a, new Set([b]));
  for (const i of Object.values(items)) for (const o of i.conflictingItems ?? []) add(i.id, o), add(o, i.id);
  return all;
}

type Found = { value: number; cost: number; root: Node };
type Best = { value: number; cost: number; from?: Best; slot?: string; id?: string; part?: Best };
type Cost = (id: string) => number | undefined;

const grow = (id: string, b: Best): Node => {
  const parts: Record<string, Node> = {};
  for (let at: Best | undefined = b; at; at = at.from) if (at.slot) parts[at.slot] = grow(at.id!, at.part!);
  return { id, parts };
};

/** More to ask of a build: each of `has` has to hold for some part, and no part may fail `may`. */
type Extra = { has: ((i: Item) => boolean)[]; may: (i: Item) => boolean };
/** Finds best builds of one gun for given part prices. */
export function solver(items: Items, gun: string, cost: Cost, w: Want, extra?: Extra) {
  const tests = [...(extra?.has ?? [])];
  if (w.zoom) tests.push((i) => optic(i) && zoom(i) >= w.zoom);
  if (w.sight) tests.push((i) => i.id === w.sight);
  if (w.silencer) tests.push((i) => i.categories.includes(SILENCER));
  const flags = (i: Item) => tests.reduce((f, t, n) => f | (t(i) ? 1 << n : 0), 0), need = (1 << tests.length) - 1;
  // A sight chosen by name counts as chosen by hand: it goes on even when nobody sells it.
  const pinned = new Set([...Object.values(w.pins), w.sight]);
  const all = rivals(items);
  const within = new Set([gun]);
  for (const id of within) for (const s of slots(items[id])) for (const c of s.filters.allowedItems) if (items[c] && (pinned.has(c) || cost(c) !== undefined)) within.add(c);
  const known = new Map([...within].map((id) => [id, new Set([...(all.get(id) ?? [])].filter((o) => within.has(o)))]));
  const shape = (i: Item) => slots(i).map((s) => s.id).join();
  const traits = new Map([...within].map((id) => {
    const i = items[id], counts = !!extra || !aims(items, i);
    return [id, { e: (counts && i.properties?.ergonomics) || 0, r: (counts && i.properties?.recoilModifier) || 0, c: cost(id) ?? 0, w: extra ? i.weight : 0, f: flags(i), s: shape(i), odd: !!i.conflictingSlotIds?.length, not: known.get(id)! }] as const;
  }));
  /** Whether `a` can stand in for `b` in every build and is never worse. */
  const beats = (x: string, y: string) => {
    const a = traits.get(x)!, b = traits.get(y)!;
    return a.e >= b.e && a.r <= b.r && a.c <= b.c && a.w <= b.w && (a.f & b.f) === b.f && a.s === b.s && !a.odd && a.not.size <= b.not.size && [...a.not].every((o) => b.not.has(o));
  };
  const kept = new Map<string, string[]>();
  const choices = (parent: string, s: Slot): string[] => {
    const pin = w.pins[pinKey(parent, s.nameId)];
    if (pin !== undefined) return pin && items[pin] ? [pin] : [];
    const key = s.filters.allowedItems.join() + (s.nameId === "mod_magazine");
    let list = kept.get(key);
    if (list) return list;
    const can = s.filters.allowedItems.filter((c) => items[c] && (c === w.sight || cost(c) !== undefined) && (!extra || extra.may(items[c])) && !(s.nameId === "mod_magazine" && (items[c].properties?.capacity ?? 0) < w.rounds));
    list = [];
    for (const c of can) if (!list.some((k) => beats(k, c))) list = [...list.filter((k) => !beats(c, k)), c];
    kept.set(key, list);
    return list;
  };
  const plan = new Map<string, { s: Slot; must: boolean; list: string[] }[]>();
  const places = (id: string) => plan.get(id) ?? (plan.set(id, slots(items[id]).map((s) => ({ s, must: !!w.pins[pinKey(id, s.nameId)] || (w.pins[pinKey(id, s.nameId)] === undefined && required(items[id], s)), list: choices(id, s) }))), plan.get(id)!);

  /**
   * Best build for value = ergonomics * e + recoil cut in % * r - weight * m - price * rate with parts for at most `room` roubles. Parts on
   * different slots add up, so for each part the best subtrees are worked out once: every one that no other beats on
   * both price and value, or without a limit just the best. Clashing parts are then ruled out until none are left.
   */
  const solve = (e: number, r: number, room = Infinity, rate = HAIR, m = 0): Found | undefined => {
    const worth = (b: { value: number; cost: number }) => b.value - b.cost * rate;
    const trim = (list: Best[]): Best[] => {
      if (room === Infinity) return list.length ? [list.reduce((a, b) => (worth(b) > worth(a) ? b : a))] : [];
      let top = -Infinity;
      return list.sort((a, b) => a.cost - b.cost || b.value - a.value).filter((b) => b.value > top + 1e-9 && ((top = b.value), true));
    };
    const attempt = (banned: Set<string>) => {
      /** By part, then by what the subtree has of the wanted sight and silencer. */
      const memo = new Map<string, Best[][]>();
      const fit = (id: string): Best[][] => {
        const had = memo.get(id);
        if (had) return had;
        memo.set(id, []);
        const t = traits.get(id)!;
        let now: Best[][] = [], bare: Best[][] = [];
        if (id === gun) now[t.f] = [{ value: 0, cost: 0 }];
        else if (t.c <= room) now[t.f] = [{ value: t.e * e - t.r * 100 * r - t.w * m, cost: t.c }];
        if (holder(items[id])) bare = now, now = [];
        for (const { s, must, list } of places(id)) {
          const options: Best[][] = [];
          for (const c of list) if (!banned.has(c)) fit(c).forEach((front, mask) => (options[mask] ??= []).push(...front.map((part) => ({ value: part.value, cost: part.cost, id: c, part }))));
          const picks = options.map(trim), next: Best[][] = must ? [] : now.map((f) => [...f]);
          for (const start of [now, bare]) start.forEach((front, a) => picks.forEach((parts, b) => {
            const to = (next[a | b] ??= []);
            for (const from of front) for (const o of parts) {
              if (from.cost + o.cost > room) break;
              to.push({ value: from.value + o.value, cost: from.cost + o.cost, from, slot: s.nameId, id: o.id, part: o.part });
            }
          }));
          now = next.map(trim);
        }
        memo.set(id, now);
        return now;
      };
      const best = fit(gun)[need]?.reduce<Best | undefined>((x, y) => (x && worth(x) >= worth(y) ? x : y), undefined);
      return best && { value: best.value, cost: best.cost, root: grow(gun, best), banned };
    };
    type Try = NonNullable<ReturnType<typeof attempt>>;
    const queue: Try[] = [];
    const add = (banned: Set<string>) => { const f = attempt(banned); if (f) queue.push(f); };
    add(new Set());
    // ponytail: no real gun came near 400 tries; raise it if a build is ever reported missing
    for (let n = 0; n < 400 && queue.length; n++) {
      const at = queue.splice(queue.reduce((b, q, i) => (worth(q) > worth(queue[b]) ? i : b), 0), 1)[0];
      const pair = clashes(items, at.root)[0];
      if (!pair) return at;
      const [a, b] = known.get(pair[0])!.size >= known.get(pair[1])!.size ? pair : [pair[1], pair[0]];
      const against = known.get(a)!;
      if (!against.has(b)) { for (const id of pair) if (id !== gun && !pinned.has(id)) add(new Set([...at.banned, id])); continue; }
      // Either nothing that clashes with A is used, or A is out, along with every part that clashes with all the same ones.
      if (![...against].some((id) => id === gun || pinned.has(id))) add(new Set([...at.banned, ...against]));
      const open = [...against].filter((id) => !at.banned.has(id));
      const same = [...within].filter((id) => open.every((x) => known.get(id)!.has(x)));
      if (!same.some((id) => id === gun || pinned.has(id))) add(new Set([...at.banned, ...same]));
    }
  };
  return solve;
}

const WEIGHTS: Record<Goal, [number, number]> = { recoil: [0.05, 1], balanced: [1, 1], ergonomics: [1, 0.05], price: [1, 1] };
const FULL = 100;

/** How good a build is for a goal, in points: +1 ergonomics or −1% recoil each, and ergonomics stop counting at 100. */
export function worth(items: Items, goal: Goal, root: Node): number {
  const [e, r] = WEIGHTS[goal], s = stats(items, root);
  return Math.min(FULL, s.ergonomics) * e - (s.vertical / items[root.id].properties!.recoilVertical!) * 100 * r;
}

/** A gun and every part that can end up on it. */
export function reach(items: Items, gun: string): Set<string> {
  const all = new Set([gun]);
  for (const id of all) for (const s of slots(items[id])) for (const c of s.filters.allowedItems) if (items[c]) all.add(c);
  return all;
}

export type Step = { point: number; root: Node; cost: number; gain: number };
/** What more money gives: the builds found for each price of a point, from the cheapest up, without those that cost more for nothing. */
export function* curve(items: Items, gun: string, w: Want, p: Prices, points: number[]): Generator<Step[]> {
  const found: Step[] = [];
  let zero = 0;
  for (const point of [-1, ...points]) {
    const f = optimize(items, gun, { ...w, budget: 0, ...(point < 0 ? { goal: "price" } : { point }) }, p);
    if (!f || !("root" in f)) return;
    const value = worth(items, w.goal, f.root);
    if (point < 0) zero = value;
    found.push({ point, root: f.root, cost: f.bill.total, gain: value - zero });
    let top = -Infinity;
    yield [...found].sort((a, b) => a.cost - b.cost || b.gain - a.gain).filter((s) => s.gain > top + 0.05 && ((top = s.gain), true));
  }
}

export type Result = { root: Node; bill: Bill } | { least: number } | undefined;
/** Undefined when no complete build exists; `least` when the budget is under the cheapest one. */
export function optimize(items: Items, gun: string, w: Want, p: Prices): Result {
  const budget = w.goal === "price" || !(w.budget > 0) ? Infinity : w.budget;
  const ways = p.starts.map((start) => {
    const free = new Set(start.free);
    return { start, solve: solver(items, gun, (id) => { if (free.has(id)) return 0; const s = p.of(id); return s.via === "none" ? undefined : s.cost; }, w) };
  });
  const run = (e: number, r: number, limit: number, rate = w.point > 0 ? 1 / w.point : HAIR) => ways.flatMap(({ start, solve }) => {
    // ponytail: a part that comes with the gun counts as free in every slot; when a second one has to be bought, try again with less
    for (let room = limit - start.source.cost, n = 0; room >= 0 && n < 5; n++) {
      const f = solve(e, r, room, rate);
      if (!f) break;
      const b = bill(p, f.root);
      if (b.total <= limit) return [{ root: f.root, bill: b, value: f.value - b.total * rate }];
      room -= b.total - limit;
    }
    return [];
  }).sort((a, b) => b.value - a.value)[0];
  const least = () => run(HAIR * 1e-6, HAIR * 1e-6, Infinity, HAIR);
  if (w.goal === "price") return least();
  // Without a limit the search is much faster, so the limit only comes in once it is needed.
  let limit = Infinity;
  const aim = (e: number, r: number) => {
    const f = run(e, r, limit);
    if (!f || f.bill.total <= budget) return f;
    limit = budget;
    return run(e, r, limit);
  };
  const [e, r] = WEIGHTS[w.goal];
  const ergonomics = (f: { root: Node }) => stats(items, f.root).ergonomics;
  const score = (f: { root: Node; bill: Bill }) => worth(items, w.goal, f.root) - (w.point > 0 ? f.bill.total / w.point : 0);
  let best = aim(e, r);
  if (!best) { const f = least(); return f && { least: f.bill.total }; }
  // Ergonomics stop counting at 100, so whatever is above goes into less recoil: look for the weight that just gets there.
  if (ergonomics(best) > FULL) for (let n = 0, high = Math.min(e, r * 5), low = r * 0.2; n < 4; n++) {
    const mid = Math.sqrt(low * high), f = aim(mid, r)!;
    if (score(f) > score(best) + 1e-9) best = f;
    if (ergonomics(f) > FULL) high = mid; else low = mid;
  }
  // ponytail: that look is short and can miss when price does not count at all; a very generous price per point then does better
  if (!(w.point > 0) && ergonomics(best) > FULL - 5) { const f = optimize(items, gun, { ...w, point: 50000 }, p); if (f && "root" in f && score(f) > score(best) + 1e-9) return f; }
  return best;
}


/** What a task asks of a gun. */
export type Order = { parts: string[]; kinds: string[]; attributes: Record<string, { value: number; compareMethod: string }> };
export const order = (o: Objective): Order => ({ parts: o.containsAll ?? [], kinds: o.containsCategory ?? [], attributes: Object.fromEntries(Object.entries(o.buildAttributes ?? {}).filter(([, a]) => a.value)) });

/** Everything a task can measure on a gun. Its recoil is both kinds added up, its distance is that of the best sight. */
export function measure(items: Items, root: Node): Record<string, number> {
  const s = stats(items, root, true), gun = items[root.id], parts = mounted(root).map((n) => items[n.id]);
  // The longest part on each side counts, and some parts add up on top of that.
  const grown = (sides: string[]) => sides.reduce((sum, side) => {
    const by = (forced: boolean) => parts.filter((i) => !!i.properties?.increaseSizeForced === forced).map((i) => i.properties?.increaseSize?.[side] ?? 0);
    return sum + Math.max(0, ...by(false)) + by(true).reduce((x, y) => x + y, 0);
  }, 0);
  return {
    ergonomics: s.ergonomics, recoil: s.vertical + s.horizontal, weight: s.weight, magazineCapacity: s.rounds ?? 0,
    effectiveDistance: Math.max(gun.properties!.sightingRange ?? 0, ...parts.map((i) => i.properties?.sightingRange ?? 0)), width: gun.width + grown(["left", "right"]), height: gun.height + grown(["up", "down"]),
  };
}
const holds = (have: number, a: { value: number; compareMethod: string }) => (a.compareMethod === "<=" ? have <= a.value + 1e-6 : have >= a.value - 1e-6);
/** A task's demands one by one, and which of them a build meets. Wear is up to the player. */
export function audit(items: Items, root: Node, o: Order) {
  const have = measure(items, root), on = mounted(root).map((n) => n.id);
  return {
    parts: o.parts.map((id) => ({ id, ok: on.includes(id) })), kinds: o.kinds.map((id) => ({ id, ok: on.some((p) => items[p].categories.includes(id)) })),
    attributes: Object.entries(o.attributes).filter(([k]) => k in have).map(([key, a]) => ({ key, ...a, have: have[key], ok: holds(have[key], a) })),
  };
}
/** How far a build is from a task: 0 when it does everything. */
const short = (items: Items, root: Node, o: Order) => { const a = audit(items, root, o); return [...a.parts, ...a.kinds].filter((x) => !x.ok).length * 100 + a.attributes.reduce((s, x) => s + (x.ok ? 0 : Math.abs(x.have / x.value - 1)), 0); };

/**
 * The cheapest build that does what a task asks. Ergonomics, recoil and weight each get a price, which goes up while the
 * build falls short of it and down while there is some to spare. `bound`: no build can cost less than this.
 * `unsold` lets in parts nobody sells, each counted at that price, so there are as few of them as possible.
 */
export function fulfil(items: Items, gun: string, o: Order, pins: Pins, p: Prices, unsold?: number): { root: Node; bill: Bill; bound: number } | undefined {
  const at = (key: string, method: string) => (o.attributes[key]?.compareMethod === method ? o.attributes[key].value : undefined), g = items[gun], asked = new Set(o.parts);
  const wide = at("width", "<="), tall = at("height", "<="), most = at("magazineCapacity", "<=") ?? Infinity, far = at("effectiveDistance", ">=") ?? 0;
  const base = g.properties!.recoilVertical! + g.properties!.recoilHorizontal!;
  // What is needed, in the units of the solver: ergonomics, recoil cut in %, and spare weight in kg.
  const goals = [at("ergonomics", ">=") ?? -Infinity, at("recoil", "<=") === undefined ? -Infinity : (1 - at("recoil", "<=")! / base) * 100, -(at("weight", "<=") ?? Infinity)];
  const has = [...o.parts.map((id) => (i: Item) => i.id === id), ...o.kinds.map((c) => (i: Item) => i.id !== gun && i.categories.includes(c)), ...((g.properties!.sightingRange ?? 0) < far ? [(i: Item) => (i.properties?.sightingRange ?? 0) >= far] : [])];
  type Built = { root: Node; bill: Bill; lacks: number };
  const seen = new Map<string, Built>(), less = (a: Built, b: Built) => (Math.abs(a.lacks - b.lacks) > 1e-9 ? a.lacks - b.lacks : a.bill.unsold - b.bill.unsold || (Math.abs(a.bill.total - b.bill.total) > 1 ? a.bill.total - b.bill.total : 0));
  const built = (root: Node): Built => ({ root, bill: bill(p, root), lacks: short(items, root, o) });
  let bound = Infinity;
  // Room to the left and to the right is shared, so every way to split it is tried.
  const room = wide === undefined ? [undefined] : Array.from({ length: Math.max(0, wide - g.width) + 1 }, (_, n) => n);
  for (const left of room) for (const start of p.starts) {
    const free = new Set(start.free), size = (i: Item, side: string) => i.properties?.increaseSize?.[side] ?? 0;
    const may = (i: Item) => (left === undefined || (size(i, "left") <= left && size(i, "right") <= wide! - g.width - left)) && (tall === undefined || (size(i, "up") + size(i, "down") <= tall - g.height)) && (i.properties?.propertiesType !== "ItemPropertiesMagazine" || (i.properties.capacity ?? 0) <= most);
    const cost = (id: string) => { if (free.has(id)) return 0; const s = p.of(id); return s.via === "none" ? (asked.has(id) ? 0 : unsold) : s.cost; };
    const solve = solver(items, gun, cost, { goal: "price", budget: 0, point: 0, zoom: 0, silencer: false, rounds: at("magazineCapacity", ">=") ?? 0, pins }, { has, may });
    const price = [0, 0, 0];
    let low = 0;
    for (let n = 0, step = 4; n < 24; n++, step = 1 + (step - 1) * 0.85) {
      const f = solve(price[0], price[1], Infinity, 1, price[2]);
      if (!f) { low = Infinity; break; }
      const s = stats(items, f.root, true), got = [s.ergonomics, (1 - (s.vertical + s.horizontal) / base) * 100, -s.weight];
      const extra = [g.properties!.ergonomics!, 0, -g.weight];
      low = Math.max(low, start.source.cost - (f.value - f.cost - price.reduce((x, y, k) => x + (y ? y * (goals[k] - extra[k]) : 0), 0)));
      seen.set(JSON.stringify(f.root), built(f.root));
      if (!price.some(Boolean) && goals.every((x, k) => got[k] >= x - 1e-6)) break;
      goals.forEach((x, k) => { if (got[k] < x - 1e-6) price[k] = price[k] ? price[k] * step : (unsold ?? 3000) / 10; else price[k] /= step; });
    }
    bound = Math.min(bound, low);
  }
  // Those prices can jump over a build that sits between two others, so single parts are traded for better or cheaper ones while that works.
  const polish = (best: Built): Built => {
    const { root } = best;
    const paths = (n: Node, path: string[]): string[][] => slots(items[n.id]).flatMap((s) => { const to = [...path, s.nameId], part = n.parts[s.nameId]; return [...(pins[pinKey(n.id, s.nameId)] === undefined ? [to] : []), ...(part ? paths(part, to) : [])]; });
    let next = best;
    for (const path of paths(root, [])) {
      const parent = path.slice(0, -1).reduce((n, k) => n.parts[k], root), slot = slots(items[parent.id]).find((s) => s.nameId === path.at(-1))!;
      for (const id of [undefined, ...slot.filters.allowedItems]) {
        if (id && (!items[id] || (p.of(id).via === "none" && !asked.has(id) && !unsold))) continue;
        const b = built(swap(items, root, path, id));
        if (less(b, next) < 0 && !missing(items, b.root).length && !clashes(items, b.root).length) next = b;
      }
    }
    return next === best ? best : polish(next);
  };
  const all = [...seen.values()].sort(less), some = (list: Built[]) => list.slice(0, 12).map(polish);
  const best = [...some(all.filter((b) => !b.lacks)), ...some(all.filter((b) => b.lacks))].sort(less)[0];
  return best && !best.lacks ? { ...best, bound } : undefined;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const number = (n: number, size: number) => Array.from({ length: size }, (_, k) => LETTERS[Math.floor(n / 64 ** (size - 1 - k)) % 64]).join("");
/** Three letters that tell a part from the others that fit the same slot. */
const mark = (id: string) => number([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 262139, 7), 3);
/** A build as a short text to send to someone. Slots go by their place in the list, parts by their mark. */
export function encode(items: Items, root: Node): string {
  const inside = (n: Node): string => { const all = slots(items[n.id]), on = all.filter((s) => n.parts[s.nameId]); return number(on.length, 1) + on.map((s) => number(all.indexOf(s), 1) + mark(n.parts[s.nameId].id) + inside(n.parts[s.nameId])).join(""); };
  return `EXF-${[0, 6, 12, 18].map((k) => number(parseInt(root.id.slice(k, k + 6), 16), 4)).join("")}${inside(root)}`;
}
/** Undefined when the text is no build, is cut off, or names something this game data lacks. */
export function decode(items: Items, text: string): Node | undefined {
  const code = /^EXF-([\w-]{17,})$/.exec(text.trim())?.[1];
  if (!code) return;
  let at = 0, fine = true;
  const read = (size: number) => { const part = code.slice(at, (at += size)); fine &&= part.length === size; return [...part].reduce((n, c) => n * 64 + LETTERS.indexOf(c), 0); };
  const id = [0, 1, 2, 3].map(() => read(4).toString(16).padStart(6, "0")).join("");
  const inside = (id: string): Node => {
    const n: Node = { id, parts: {} };
    for (let left = read(1); left > 0 && fine; left--) {
      const s = slots(items[id])[read(1)], m = number(read(3), 3), same = s?.filters.allowedItems.filter((c) => items[c] && mark(c) === m) ?? [];
      if (same.length !== 1 || n.parts[s.nameId]) fine = false;
      else n.parts[s.nameId] = inside(same[0]);
    }
    return n;
  };
  if (!items[id] || !slots(items[id]).length) return;
  const root = inside(id);
  return fine && at === code.length ? root : undefined;
}

/** The same build with another part in one slot. Whatever was mounted on the old part moves over where it fits. */
export function swap(items: Items, root: Node, path: string[], id: string | undefined): Node {
  const out = structuredClone(root), last = path.at(-1)!;
  const parent = path.slice(0, -1).reduce((n, s) => n.parts[s], out);
  const move = (part: string, old?: Node): Node => ({
    id: part, parts: Object.fromEntries(slots(items[part]).flatMap((s) => { const o = old?.parts[s.nameId]; return o && s.filters.allowedItems.includes(o.id) ? [[s.nameId, move(o.id, o)]] : []; })),
  });
  if (id) parent.parts[last] = move(id, parent.parts[last]);
  else delete parent.parts[last];
  return out;
}

/** Keeps a slot as it is now, along with everything it hangs on. */
export function pinned(pins: Pins, root: Node, path: string[]): Pins {
  const out = { ...pins };
  let at: Node | undefined = root;
  for (const s of path) { if (!at) break; const next: Node | undefined = at.parts[s]; out[pinKey(at.id, s)] = next?.id ?? ""; at = next; }
  return out;
}
/** Lets a slot change again, and everything mounted there. */
export function unpinned(pins: Pins, root: Node, path: string[]): Pins {
  const parent = path.slice(0, -1).reduce((n, s) => n.parts[s], root), part = parent.parts[path.at(-1)!];
  const free = new Set([pinKey(parent.id, path.at(-1)!), ...(part ? [part, ...mounted(part)].flatMap((n) => Object.keys(pins).filter((k) => k.startsWith(`${n.id}/`))) : [])]);
  return Object.fromEntries(Object.entries(pins).filter(([k]) => !free.has(k)));
}

export type Need = { armor: number; auto: boolean; zoom: number; silencer: boolean; rounds: number; kind: string; caliber: string; budget: number; any: boolean };
export type Match = { gun: Item; round?: Item; root: Node; bill: Bill };

/** The cheapest way to have one gun do all that is asked, or undefined when it cannot. */
export function match(a: Access, gun: Item, need: Need, of: Prices["of"]): Match | undefined {
  const items = a.game.items, p = gun.properties!;
  if ((need.auto && !p.fireModes?.includes("fullauto")) || (need.caliber && p.caliber !== need.caliber)) return;
  const rounds = (p.allowedAmmo ?? []).map((id) => items[id]).filter((i) => i && pierces(i, need.armor) === 2);
  const cost = (i: Item) => { const s = of(i.id); return s.via === "none" ? Infinity : s.cost; };
  const round = rounds.reduce<Item | undefined>((x, y) => (x && cost(x) <= cost(y) ? x : y), undefined);
  if (need.armor && (!round || (!need.any && cost(round) === Infinity))) return;
  const want: Want = { goal: "price", budget: 0, point: 0, zoom: need.zoom, silencer: need.silencer, rounds: need.rounds, pins: {} }, real = prices(a, gun.id, of);
  let got = optimize(items, gun.id, want, real);
  // Some guns need a part nobody sells. They count too when offers do not matter, with as few such parts as possible.
  if (!got && need.any) {
    const f = optimize(items, gun.id, want, { ...real, of: (id) => { const s = of(id); return s.via === "none" ? { cost: 1e8, via: "flea" } : s; } });
    if (f && "root" in f) got = { root: f.root, bill: bill(real, f.root) };
  }
  if (!got || !("root" in got) || (!need.any && got.bill.start.source.via === "none") || (need.budget && got.bill.total > need.budget)) return;
  if (need.rounds && (stats(items, got.root).rounds ?? 0) < need.rounds) return;
  return { gun, round: need.armor ? round : undefined, ...got };
}

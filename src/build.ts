import type { Item, Slot } from "./data";
import { cheapest, type Access, type Source } from "./logic.ts";

/** A gun or a part with whatever is mounted on it, by slot. */
export type Node = { id: string; parts: Record<string, Node> };
/** Parts chosen by hand, by "parent item/slot". An empty string keeps the slot empty. */
export type Pins = Record<string, string>;
export type Goal = "recoil" | "balanced" | "ergonomics" | "price";
/** `point`: the most one point (+1 ergonomics or -1% recoil) may cost. 0 is any price. */
export type Want = { goal: Goal; budget: number; point: number; optic: boolean; silencer: boolean; rounds: number; pins: Pins };

/** Points per rouble, only to choose between equal builds: 100,000 roubles weigh a hundredth of a point. */
const HAIR = 1e-7;
const SILENCER = "550aa4cd4bdc2dd8348b456c", IRON = "55818ac54bdc2d5b648b456e", MOUNT = "55818b224bdc2dde698b456f";
type Items = Record<string, Item>;

/** Chambers and revolver cylinders hold rounds, not parts. */
export const slots = (i?: Item): Slot[] => (i?.properties?.slots ?? []).filter((s) => !/^(patron|camora)/.test(s.nameId));
/** The game lets a gun go without a magazine, but it is no use like that. */
export const required = (i: Item, s: Slot) => s.required || (s.nameId === "mod_magazine" && i.types.includes("gun"));
/** Mounts made only to hold a sight. Some add a point of ergonomics even when empty, but nobody wants that on a gun. */
export const holder = (i: Item) => i.categories.includes(MOUNT) && slots(i).length > 0 && slots(i).every((s) => s.nameId.startsWith("mod_scope"));
export const guns = (items: Items) => Object.values(items).filter((i) => i.properties?.propertiesType === "ItemPropertiesWeapon" && slots(i).length).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
export const pinKey = (parent: string, slot: string) => `${parent}/${slot}`;

/** All mounted parts, without the gun itself. */
export const mounted = (n: Node): Node[] => Object.values(n.parts).flatMap((p) => [p, ...mounted(p)]);

export function stats(items: Items, root: Node) {
  const gun = items[root.id].properties!;
  const parts = mounted(root).map((n) => items[n.id]);
  const sum = (of: (i: Item) => number | undefined) => parts.reduce((s, i) => s + (of(i) ?? 0), 0);
  const recoil = 1 + sum((i) => i.properties?.recoilModifier);
  return {
    ergonomics: gun.ergonomics! + sum((i) => i.properties?.ergonomics), vertical: gun.recoilVertical! * recoil, horizontal: gun.recoilHorizontal! * recoil,
    weight: items[root.id].weight + sum((i) => i.weight), rounds: parts.find((i) => i.properties?.propertiesType === "ItemPropertiesMagazine")?.properties?.capacity,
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

/** `any` also counts offers this profile cannot use yet. */
export function prices(a: Access, gun: string, any: boolean, owned: boolean): Prices {
  const access = { ...a, any }, barters = Map.groupBy(a.game.barters, (b) => b.offeredItem.item), known = new Map<string, Source>();
  const of = (id: string) => known.get(id) ?? (known.set(id, cheapest(access, id, barters)), known.get(id)!);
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

const flags = (i: Item) => (i.properties?.propertiesType === "ItemPropertiesScope" && !i.categories.includes(IRON) ? 1 : 0) | (i.categories.includes(SILENCER) ? 2 : 0);
const grow = (id: string, b: Best): Node => {
  const parts: Record<string, Node> = {};
  for (let at: Best | undefined = b; at; at = at.from) if (at.slot) parts[at.slot] = grow(at.id!, at.part!);
  return { id, parts };
};

/** Finds best builds of one gun for given part prices. */
export function solver(items: Items, gun: string, cost: Cost, w: Want) {
  const need = (w.optic ? 1 : 0) | (w.silencer ? 2 : 0);
  const pinned = new Set(Object.values(w.pins));
  const all = rivals(items);
  const within = new Set([gun]);
  for (const id of within) for (const s of slots(items[id])) for (const c of s.filters.allowedItems) if (items[c] && (pinned.has(c) || cost(c) !== undefined)) within.add(c);
  const known = new Map([...within].map((id) => [id, new Set([...(all.get(id) ?? [])].filter((o) => within.has(o)))]));
  const shape = (i: Item) => slots(i).map((s) => s.id).join();
  const traits = new Map([...within].map((id) => {
    const i = items[id];
    return [id, { e: i.properties?.ergonomics ?? 0, r: i.properties?.recoilModifier ?? 0, c: cost(id) ?? 0, f: flags(i) & need, s: shape(i), odd: !!i.conflictingSlotIds?.length, not: known.get(id)! }] as const;
  }));
  /** Whether `a` can stand in for `b` in every build and is never worse. */
  const beats = (x: string, y: string) => {
    const a = traits.get(x)!, b = traits.get(y)!;
    return a.e >= b.e && a.r <= b.r && a.c <= b.c && (a.f & b.f) === b.f && a.s === b.s && !a.odd && a.not.size <= b.not.size && [...a.not].every((o) => b.not.has(o));
  };
  const kept = new Map<string, string[]>();
  const choices = (parent: string, s: Slot): string[] => {
    const pin = w.pins[pinKey(parent, s.nameId)];
    if (pin !== undefined) return pin && items[pin] ? [pin] : [];
    const key = s.filters.allowedItems.join() + (s.nameId === "mod_magazine");
    let list = kept.get(key);
    if (list) return list;
    const can = s.filters.allowedItems.filter((c) => items[c] && cost(c) !== undefined && !(s.nameId === "mod_magazine" && (items[c].properties?.capacity ?? 0) < w.rounds));
    list = [];
    for (const c of can) if (!list.some((k) => beats(k, c))) list = [...list.filter((k) => !beats(c, k)), c];
    kept.set(key, list);
    return list;
  };
  const plan = new Map<string, { s: Slot; must: boolean; list: string[] }[]>();
  const places = (id: string) => plan.get(id) ?? (plan.set(id, slots(items[id]).map((s) => ({ s, must: !!w.pins[pinKey(id, s.nameId)] || (w.pins[pinKey(id, s.nameId)] === undefined && required(items[id], s)), list: choices(id, s) }))), plan.get(id)!);

  /**
   * Best build for value = ergonomics * e + recoil cut in % * r - price * rate with parts for at most `room` roubles. Parts on
   * different slots add up, so for each part the best subtrees are worked out once: every one that no other beats on
   * both price and value, or without a limit just the best. Clashing parts are then ruled out until none are left.
   */
  const solve = (e: number, r: number, room = Infinity, rate = HAIR): Found | undefined => {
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
        else if (t.c <= room) now[t.f] = [{ value: t.e * e - t.r * 100 * r, cost: t.c }];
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
  const score = (f: { root: Node; bill: Bill }) => { const s = stats(items, f.root); return Math.min(FULL, s.ergonomics) * e - (s.vertical / items[gun].properties!.recoilVertical!) * 100 * r - (w.point > 0 ? f.bill.total / w.point : 0); };
  let best = aim(e, r);
  if (!best) { const f = least(); return f && { least: f.bill.total }; }
  // Ergonomics stop counting at 100, so whatever is above goes into less recoil: look for the weight that just gets there.
  if (ergonomics(best) > FULL) for (let n = 0, high = Math.min(e, r * 5), low = r * 0.2; n < 4; n++) {
    const mid = Math.sqrt(low * high), f = aim(mid, r)!;
    if (score(f) > score(best) + 1e-9) best = f;
    if (ergonomics(f) > FULL) high = mid; else low = mid;
  }
  return best;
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

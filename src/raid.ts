import type { Extract, Game, GameMap, Task } from "./data";
import { bestTrader, coop, fleaPrice, nextTasks, open, packing, placesOf, ROUBLES, sameFaction, SWITCHED, taskMaps, type Docs, type Pack, type Place, type Status } from "./logic.ts";

/** One objective with a place on the map. Several places mean that any of them may be the right one. */
export type Stop = { task: string; objective: string; label: string; text: string; at: Place[] };
/** `pick`: the tasks to do, kept when another map is looked at. Without it every task counts that is not hidden on the map. */
export type Plan = { map: string; pick?: string[]; exit: string; packed: string[] };
/** More stops than this do not fit into a raid, and every further one doubles the work of ordering them. */
export const MOST = 12;

export function stops(t: Task, map: string, docs: Docs): Stop[] {
  return t.objectives.filter((o) => !o.optional && open(o, docs)).flatMap((o) => {
    const at = placesOf(o, map);
    return at.length ? [{ task: t.id, objective: o.id, label: t.name, text: o.description, at }] : [];
  });
}

/** Ways out for a PMC or a Scav. The ones that cost something, need a switch or a friendly Scav are left out unless they are asked for by name. */
export const exits = (map: GameMap, scav = false): Extract[] => map.extracts.filter((e) => [scav ? "scav" : "pmc", "shared"].includes(e.faction));
/** Stands in a plan for a way out when any that takes no help will do, also one that has to be paid. */
export const PAID = "paid";
export const easy = (e: Extract, paid = false) => (paid || !e.transferItem) && !SWITCHED.has(e.en ?? e.name) && !coop(e);

/** The way out chosen by name, and all that come into question: that one, else the easy ones, else any. */
export function waysOut(map: GameMap, chosen: string, scav = false): { exit?: Extract; exits: Extract[] } {
  const ways = exits(map, scav), exit = ways.find((e) => e.name === chosen), free = ways.filter((e) => easy(e, chosen === PAID));
  return { exit, exits: exit ? [exit] : free.length ? free : ways };
}

/** Objectives for a map that have no place on it, such as eliminations. */
export const anywhere = (t: Task, map: string, docs: Docs) => t.objectives.filter((o) => !o.optional && open(o, docs) && o.maps?.includes(map) && !placesOf(o, map).length);

/** What is left of a task on this map. */
export const left = (t: Task, map: string, docs: Docs) => t.objectives.filter((o) => !o.optional && open(o, docs) && (placesOf(o, map).length || o.maps?.includes(map)));

/** Whether a raid on this map finishes the task: nothing left has to be done somewhere else. */
export const closes = (t: Task, map: string, docs: Docs) => t.objectives.every((o) => o.optional || !open(o, docs) || !o.maps?.length || o.maps.includes(map));

/** What the rewards of a task are worth in roubles, as far as they have a price. */
export const reward = (game: Game, t: Task) => t.finishRewards.items.reduce((n, r) => {
  const i = game.items[r.item];
  return n + (r.item === ROUBLES ? 1 : Math.max(fleaPrice(i), bestTrader(i)?.priceRUB ?? 0)) * r.count;
}, 0);

export type Choice = { map: GameMap; score: number; ready: Task[]; accept: Task[]; /** What one raid here brings: tasks finished, tasks they unlock, roubles and experience. */ gain: { done: number; opens: number; money: number; xp: number }; reasons: string[]; warnings: string[]; /** Tasks here that two or more of the squad have, all their tasks added up, and who has how many. */ shared: number; all: number; who: string };
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Maps in the order they are worth playing now, each with the reasons. `mates`: tasks other squad members have accepted. */
export function rankMaps(game: Game, status: Record<string, Status>, docs: Docs, mates: { name: string; active: string[] }[] = []): Choice[] {
  const next = new Map(nextTasks(game.tasks, status).map((n) => [n.task.id, n])), level = docs.level ?? 1;
  const rows = Object.values(game.maps).filter((m) => exits(m).length && level >= (m.minPlayerLevel ?? 0) && level <= (m.maxPlayerLevel || 100)).map((map): Choice => {
    const here = Object.values(game.tasks).filter((t) => next.has(t.id) && sameFaction(t, docs) && t.objectives.some((o) => !o.optional && open(o, docs)) && (stops(t, map.id, docs).length || anywhere(t, map.id, docs).length));
    const ready = here.filter((t) => status[t.id] === "active"), accept = here.filter((t) => status[t.id] === "available");
    const done = ready.filter((t) => closes(t, map.id, docs)), opens = new Set(done.flatMap((t) => next.get(t.id)!.unlocks));
    const money = done.reduce((n, t) => n + reward(game, t), 0), xp = done.reduce((n, t) => n + t.experience, 0);
    const offers = done.reduce((n, t) => n + t.finishRewards.offerUnlock.length + t.finishRewards.craftUnlock.length, 0);
    const squad = mates.map((m) => ({ name: m.name, has: m.active.filter((id) => game.tasks[id] && taskMaps(game.tasks[id]).includes(map.id)) })).filter((m) => m.has.length);
    const held = [...ready.map((t) => t.id), ...squad.flatMap((m) => m.has)], shared = new Set(held.filter((id, i) => held.indexOf(id) !== i)).size;
    // An accepted task counts in full when this raid can finish it; one to accept first is only a hint.
    const worth = (t: Task) => 10 + Math.min(40, next.get(t.id)!.unlocks.length * 2) + (t.kappaRequired ? 6 : 0) + (t.lightkeeperRequired ? 4 : 0) + Math.min(10, reward(game, t) / 50_000) + Math.min(6, t.experience / 5000) + Math.min(6, (t.finishRewards.offerUnlock.length + t.finishRewards.craftUnlock.length) * 2);
    const score = ready.reduce((n, t) => n + worth(t) * (done.includes(t) ? 1 : 0.5), 0) + accept.reduce((n, t) => n + worth(t) * 0.2, 0) + squad.reduce((n, m) => n + m.has.length * 4, 0);
    const kappa = done.filter((t) => t.kappaRequired).length;
    return {
      map, score, ready, accept, gain: { done: done.length, opens: opens.size, money, xp }, shared, all: held.length, who: squad.map((m) => `${m.name}: ${count(m.has.length, "task")}`).join(", "),
      reasons: [
        ready.length && `${count(ready.length, "task")}, ${done.length === ready.length ? "all" : done.length || "none"} can be finished`,
        opens.size && `unlocks ${count(opens.size, "task")}`,
        kappa && `${kappa} for Kappa`,
        (money || xp) && `${Math.round(money / 1000).toLocaleString("en-GB")}k ₽, ${Math.round(xp / 1000)}k XP`,
        offers && `${count(offers, "new offer")}`,
        accept.length && `${accept.length} to accept`,
        squad.length && `${shared || "none"} shared, ${held.length} in squad`,
      ].filter((r) => typeof r === "string"),
      warnings: map.accessKeys?.length ? [`Needs ${game.items[map.accessKeys[0]]?.name ?? "a key"} to enter`] : [],
    };
  }).filter((c) => c.score).sort((a, b) => b.score - a.score || a.map.name.localeCompare(b.map.name));
  // Night Factory and the like offer the same tasks as the basic map.
  const same = (c: Choice) => [...c.ready, ...c.accept].map((t) => t.id).sort().join();
  return rows.filter((c, i) => !rows.some((o, j) => j < i && same(o) === same(c) && (o.map.normalizedName.includes(c.map.normalizedName) || c.map.normalizedName.includes(o.map.normalizedName))));
}

export type By = "best" | "shared" | "all";
/** The same maps, those with the most shared tasks or the most tasks of the whole squad first. Ties keep their order. */
export const sortMaps = (maps: Choice[], by: By): Choice[] => (by === "best" ? maps : [...maps].sort((a, b) => b[by] - a[by] || b.all - a.all));

/** A plan worked out: which stops fit, which do not, what can be done anywhere, and the ways out that come into question. */
export function outline(game: Game, status: Record<string, Status>, docs: Docs, map: GameMap, plan: Plan) {
  const tasks = Object.values(game.tasks).filter((t) => status[t.id] === "active" && (plan.pick ? plan.pick.includes(t.id) : !docs.hiddenTasks?.includes(t.id)) && sameFaction(t, docs));
  // Tasks that can be finished here come first, so they are the last to fall out when there are too many stops.
  const all = tasks.sort((a, b) => Number(closes(b, map.id, docs)) - Number(closes(a, map.id, docs))).flatMap((t) => stops(t, map.id, docs));
  return { tasks, goals: all.slice(0, MOST), over: all.slice(MOST), rest: tasks.flatMap((t) => anywhere(t, map.id, docs).map((o) => ({ task: t, text: o.description }))), ...waysOut(map, plan.exit) };
}

/** The plan as a raid uses it: with no task picked for this map all of them count, the same as without a plan. */
export function raidOutline(game: Game, status: Record<string, Status>, docs: Docs, map: GameMap, plan?: Plan) {
  const own: Plan = plan?.map === map.id ? plan : { map: map.id, exit: "", packed: [] }, all = outline(game, status, docs, map, own);
  return own.pick && !all.goals.length && !all.rest.length ? outline(game, status, docs, map, { ...own, pick: undefined }) : all;
}

/**
 * The stops to put in order again from where the player stands. A plan made before the raid keeps
 * its stops, else the first position of a raid takes them all. A spot picked by hand stays.
 * Tasks belong to the PMC, so a Scav gets no stops and only heads for a way out.
 */
export const renew = (goals: Stop[], target: { objective?: string; step?: number; open?: boolean }[], first: boolean, scav = false): Stop[] | undefined =>
  scav ? (first && (!target.length || target[0].step) ? [] : undefined) : target[0]?.open ? goals.filter((g) => target.some((t) => t.objective === g.objective)) : first && goals.length && (!target.length || target[0].step) ? goals : undefined;

/** What to take for the chosen tasks, plus what the way in and the way out ask for. */
export function kit(game: Game, status: Record<string, Status>, docs: Docs, map: GameMap, tasks: string[], exit?: Extract): Pack {
  const chosen = Object.fromEntries(tasks.map((id) => [id, game.tasks[id]])), pack = packing(chosen, { ...status, ...Object.fromEntries(tasks.map((id) => [id, "active" as const])) }, { ...docs, hiddenTasks: [] }, map.id);
  if (map.accessKeys?.length) pack.items.unshift({ item: map.accessKeys, count: 1, tasks: [`To enter ${map.name}`] });
  if (exit?.transferItem) pack.items.push({ item: [exit.transferItem.item], count: exit.transferItem.count, tasks: [`To leave at ${exit.name}`] });
  return pack;
}

/**
 * The shortest way that visits one place of every group, the last group being the way out.
 * `d` holds the distances between places. Without a start, the way may begin at any of them.
 * Exact: it keeps the best way for every set of groups done, whatever their order.
 */
export function order(groups: number[][], d: number[][], start?: number): number[] {
  const out = groups[groups.length - 1], n = groups.length - 1, size = d.length, all = (1 << n) - 1;
  if (n > MOST) throw new Error("Too many stops");
  const cost = new Float64Array((1 << n) * size).fill(Infinity), from = new Int32Array((1 << n) * size).fill(-1);
  groups.slice(0, n).forEach((g, i) => g.forEach((p) => (cost[(1 << i) * size + p] = start === undefined ? 0 : d[start][p])));
  for (let set = 1; set <= all; set++)
    for (let p = 0; p < size; p++) {
      const so = cost[set * size + p];
      if (so === Infinity) continue;
      for (let i = 0; i < n; i++) if (!(set & (1 << i))) for (const q of groups[i]) {
        const at = (set | (1 << i)) * size + q;
        if (so + d[p][q] < cost[at]) (cost[at] = so + d[p][q]), (from[at] = p);
      }
    }
  let [best, last, leave] = [Infinity, -1, out[0]];
  for (const e of out) {
    if (!n && start !== undefined && d[start][e] < best) (best = d[start][e]), (leave = e);
    for (let p = 0; p < size && n; p++) if (cost[all * size + p] + d[p][e] < best) (best = cost[all * size + p] + d[p][e]), (last = p), (leave = e);
  }
  const way = [leave];
  for (let set = all; last >= 0; ) {
    way.unshift(last);
    const i = groups.findIndex((g, k) => k < n && set & (1 << k) && g.includes(last) && (from[set * size + last] < 0 ? set === 1 << k : cost[(set ^ (1 << k)) * size + from[set * size + last]] < Infinity));
    [last, set] = [from[set * size + last], set ^ (1 << i)];
  }
  return way;
}

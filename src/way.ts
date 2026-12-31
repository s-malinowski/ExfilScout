import { useEffect, useRef, useState } from "react";
import type { GameMap } from "./data";
import { distance, mapFor, type Vec } from "./geo";
import { frame, hazardsOf, locksOf, provenOf, ROUTED, spotOf, survey, type Fix, type Frame } from "./ground";
import type { Answer, Ask } from "./nav.worker";
import type { Target } from "./MapView";
import type { Spot, Way } from "./nav";
import { order, type Stop } from "./raid";

export type Leg = { points: { x: number; z: number; floor: string | null }[]; length: number };
/** The way to the next target and what to know about it. `then` holds the legs of a plan after that. */
export type Route = Leg & { goal: number; rest: number; missing?: string; notes: string[]; then?: (Leg | undefined)[] };
type Question = Ask extends infer Q ? (Q extends { id: number } ? Omit<Q, "id"> : never) : never;

type Guide = { frame: Frame; ask: (q: Question) => Promise<Answer>; close: () => void };
let open: Promise<Guide> | undefined, opened = "", rest: ReturnType<typeof setTimeout> | undefined;

/** Finding ways on one map: whether it can be done, is switched on, and what was corrected by hand. */
export type Nav = { key: string; able: boolean; on: boolean; fixes: Fix[] };
export function navOf(settings: Record<string, unknown> | undefined, map?: GameMap): Nav {
  const def = map && mapFor(map.normalizedName), key = `nav:${def?.key}`, saved = settings?.[key] as Partial<Nav> | undefined;
  return { key, able: !!def?.svgPath, on: !!def?.svgPath && (saved?.on ?? ROUTED.has(def.key)), fixes: saved?.fixes ?? [] };
}
/** Corrections pasted from somewhere else, or nothing when they are not what they should be. */
export function readFixes(text: string): Fix[] | undefined {
  try {
    const all = JSON.parse(text) as Fix[], number = (n: unknown) => typeof n === "number" && Number.isFinite(n);
    const fine = Array.isArray(all) && all.every((f) => ["wall", "way", "danger"].includes(f.kind) && (f.floor === null || typeof f.floor === "string") && Array.isArray(f.points) && f.points.length > 1 && f.points.every((p) => number(p.x) && number(p.z)));
    return fine ? all.map((f) => ({ kind: f.kind, floor: f.floor, points: f.points.map(({ x, z }) => ({ x, z })) })) : undefined;
  } catch {
    return undefined;
  }
}

/** Reads the map drawing once and keeps the result in a worker of its own until it has not been asked for five minutes. */
function guide(map: GameMap, fixes: Fix[]): Promise<Guide> {
  const key = JSON.stringify([map.id, fixes]);
  clearTimeout(rest);
  rest = setTimeout(close, 5 * 60_000);
  if (open && opened === key) return open;
  close();
  opened = key;
  const made = (async (): Promise<Guide> => {
    const def = mapFor(map.normalizedName)!, f = frame(def), worker = new Worker(new URL("./nav.worker.ts", import.meta.url), { type: "module" });
    const waiting = new Map<number, { done: (a: Answer) => void; fail: (e: Error) => void }>();
    const stop = (why: string) => { worker.terminate(); waiting.forEach((w) => w.fail(new Error(why))); waiting.clear(); };
    worker.onmessage = (e: MessageEvent<Answer>) => { waiting.get(e.data.id)?.done(e.data); waiting.delete(e.data.id); };
    worker.onerror = (e) => { stop(e.message); if (opened === key) close(); };
    const tell = (a: Ask, move: Transferable[] = []) => worker.postMessage(a, move);
    try {
      await survey(def, f, fixes, (sheets) => tell({ do: "begin", cell: f.cell, sheets }), (strip) => tell({ do: "strip", strip }, [strip.rgba.buffer]));
    } catch (e) {
      stop(String(e));
      throw e;
    }
    tell({ do: "finish", locks: locksOf(def, f, map), hazards: hazardsOf(f, map, fixes), inside: provenOf(def, f, map) });
    let last = 0;
    return { frame: f, close: () => stop("closed"), ask: (q) => new Promise((done, fail) => { const id = ++last; waiting.set(id, { done, fail }); tell({ ...q, id } as Ask); }) };
  })();
  open = made;
  // A failed start, for example without a connection, is tried again next time.
  made.catch(() => void (open === made && ((open = undefined), (opened = ""))));
  return made;
}
function close(): void {
  void open?.then((g) => g.close(), () => {});
  open = undefined;
  opened = "";
}

let queue: Promise<unknown> = Promise.resolve();
/** One question at a time: a question about another map has to wait until the worker for this one is free to go. */
function ask(map: GameMap, fixes: Fix[], make: (at: (p: Vec) => Spot) => Question): Promise<Answer & { frame: Frame }> {
  const mine = queue.then(async () => {
    const def = mapFor(map.normalizedName)!, g = await guide(map, fixes);
    return { ...(await g.ask(make((p) => spotOf(def, g.frame, p)))), frame: g.frame };
  });
  queue = mine.catch(() => {});
  return mine;
}

const leg = (f: Frame, w: Way): Leg => ({ points: w.points.map((p) => ({ ...f.out(p), floor: p.floor })), length: w.length });

/** What to watch out for on a way, in a few words each. */
function notes(map: GameMap, w: Way, name: (item: string) => string | undefined, owned: string[]): string[] {
  const out = new Set<string>(), weight = ["locked", "hazard", "water", "unmapped"];
  // The compass has room for one, so what stops or kills a player comes first.
  for (const a of [...w.through].sort((x, y) => weight.indexOf(x.kind) - weight.indexOf(y.kind))) {
    if (a.kind === "hazard") out.add(`Danger: ${a.label}`);
    if (a.kind === "water") out.add("Crosses water");
    if (a.kind === "unmapped") out.add("Building without a plan");
    if (a.kind === "locked" && !a.keys?.some((k) => owned.includes(k))) out.add(a.keys?.length ? `Needs ${a.keys.map((k) => name(k) ?? "an unknown key").join(" or ")}${map.locks.some((l) => l.needsPower && a.keys!.includes(l.key)) ? " and power" : ""}` : "Locked room");
  }
  if (w.missing) out.add(w.missing);
  if (w.rest > 4) out.add(`Last ${Math.round(w.rest)} m not on the map`);
  return [...out];
}

export async function wayTo(map: GameMap, fixes: Fix[], from: Vec, to: Vec[], owned: string[], name: (item: string) => string | undefined): Promise<Route | undefined> {
  const { way, frame } = await ask(map, fixes, (at) => ({ do: "way", from: at(from), to: to.map(at), owned }));
  return way && { ...leg(frame, way), goal: way.goal, rest: way.rest, missing: way.missing, notes: notes(map, way, name, owned) };
}

/** The legs between places visited one after another. */
async function tour(map: GameMap, fixes: Fix[], places: Vec[], owned: string[]): Promise<(Leg | undefined)[]> {
  const { tour, frame } = await ask(map, fixes, (at) => ({ do: "tour", places: places.map(at), owned }));
  return tour!.map((w) => w && leg(frame, w));
}

/** How dear it is to walk between every two places, locked doors and mines weighing extra, or a guess where no way is known. */
async function effort(map: GameMap, fixes: Fix[], places: Vec[], owned: string[], ends: number): Promise<number[][]> {
  const { table } = await ask(map, fixes, (at) => ({ do: "table", places: places.map(at), owned, ends }));
  return table!.map((row, i) => row.map((d, j) => (Number.isFinite(d) ? d : distance(places[i], places[j]) * 3)));
}

/** Puts stops into the shortest order and ends at one of the ways out. Without a start any stop can be the first. */
export async function arrange(map: GameMap, nav: Nav, goals: Stop[], exits: Target[], owned: string[], start?: Vec): Promise<{ targets: Target[]; legs: number[]; onFoot: boolean; problem?: string }> {
  const run = async (groups: Target[][], table: (places: Vec[]) => number[][] | Promise<number[][]>) => {
    const places: (Vec | Target)[] = start ? [start] : [], index = groups.map((g) => g.map((p) => places.push(p) - 1));
    const d = await table(places), way = order(index, d, start && 0);
    const from = start ? [0, ...way] : way;
    return { targets: way.map((i) => places[i] as Target), legs: from.slice(1).map((p, i) => distance(places[from[i]], places[p])) };
  };
  const all = goals.map((g) => g.at.map((p): Target => ({ x: p.x, y: p.y, z: p.z, label: g.label, task: g.task, objective: g.objective })));
  // Distances on foot take a moment each, so among several possible places of one objective the straight distance decides.
  let best = await run([...all, exits], (p) => p.map((a) => p.map((b) => distance(a, b))));
  let problem: string | undefined;
  try {
    if (nav.on) best = await run([...best.targets.slice(0, -1).map((t) => [t]), exits], (p) => effort(map, nav.fixes, p, owned, exits.length));
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  // Objectives of one task in the same place keep the order the task lists them in.
  const rank = (t: Target) => goals.findIndex((g) => g.objective === t.objective), { targets } = best;
  for (let done = false; !done; ) {
    done = true;
    for (let i = 1; i < targets.length; i++) if (targets[i].task && targets[i].task === targets[i - 1].task && distance(targets[i], targets[i - 1]) < 10 && rank(targets[i]) < rank(targets[i - 1])) [targets[i - 1], targets[i], done] = [targets[i], targets[i - 1], false];
  }
  const onFoot = nav.on && !problem;
  if (onFoot) (await tour(map, nav.fixes, start ? [start, ...targets] : targets, owned)).forEach((l, i) => l && (best.legs[i] = l.length));
  return { targets: best.targets.map((t, i) => ({ ...t, step: i + 1, open: !start })), legs: best.legs, onFoot, problem };
}

/** The way to the target, worked out again for every new position. Undefined where only a straight line is known. */
export function useRoute(map: GameMap | undefined, nav: Nav, position: Vec | undefined, target: Target[], owned: string[], name: (item: string) => string | undefined, fail: (e: string) => void): Route | undefined {
  const [found, set] = useState<{ position?: Vec; target: Target[]; route?: Route }>();
  const kept = useRef<{ target: Target[]; legs: (Leg | undefined)[] }>(undefined);
  const calls = useRef({ name, fail });
  calls.current = { name, fail };
  const { on } = nav, fixes = JSON.stringify(nav.fixes);
  useEffect(() => {
    if (!map || !on || !target.length || (!position && !target[0].step)) return;
    let live = true;
    const say = (route?: Route) => live && set({ position, target, route }), ordered = !!target[0].step, drawn = JSON.parse(fixes) as Fix[];
    void (async () => {
      const way = position ? await wayTo(map, drawn, position, ordered ? target.slice(0, 1) : target, owned, (i) => calls.current.name(i)) : { points: [], length: 0, goal: 0, rest: 0, notes: [] };
      const old = kept.current, same = old && target.length <= old.target.length && target.every((t, i) => t.objective === old.target[old.target.length - target.length + i].objective && distance(t, old.target[old.target.length - target.length + i]) < 0.1);
      if (!ordered || !way || (same && old)) return say(way && { ...way, then: ordered ? old?.legs.slice(old.target.length - target.length) : undefined });
      say(way);
      const legs = await tour(map, drawn, target, owned);
      kept.current = { target, legs };
      say({ ...way, then: legs });
    })().catch((e) => live && calls.current.fail(`No way on foot, only a straight line: ${e instanceof Error ? e.message : e}`));
    return () => void (live = false);
  }, [map, on, fixes, position, target, owned]);
  return on && found?.position === position && found?.target === target ? found.route : undefined;
}

/** Places the game uses that lie away from every known way: where the drawing is wrong or says too little. */
export async function gaps(map: GameMap, fixes: Fix[]): Promise<{ p: Vec; off: number }[]> {
  const all = [...map.extracts, ...map.lootContainers, ...map.spawns].map((x) => x.position);
  const { off } = await ask(map, fixes, (at) => ({ do: "check", places: all.map(at) }));
  return all.map((p, i) => ({ p, off: off![i] })).filter((x) => x.off > 2);
}

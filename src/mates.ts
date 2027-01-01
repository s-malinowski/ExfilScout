import type { Game, GameMap, Task } from "./data";
import { taskMaps, type Status } from "./logic.ts";
import type { Mate } from "./MapView";

// Names every object has, such as "constructor", would be found in the game data although they are not in it.
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 64 && !(x in {})).slice(0, 5000) : []);
const number = (v: unknown): v is number => typeof v === "number" && Math.abs(v) < 1e5;

/** What another computer sent, cut down to what the app can draw. Nothing in it is trusted. */
export function mate(v: unknown): Mate | undefined {
  const m = (v ?? {}) as Partial<Record<keyof Mate, unknown>>, p = (m.position ?? {}) as Record<string, unknown>;
  if (typeof m.id !== "string" || !m.id || typeof m.name !== "string" || !m.name.trim()) return;
  return {
    id: m.id.slice(0, 64), name: m.name.trim().slice(0, 24), map: typeof m.map === "string" ? m.map.slice(0, 64) : "", active: ids(m.active), needs: ids(m.needs),
    ...(number(p.x) && number(p.y) && number(p.z) && number(p.yaw) && { position: { x: p.x, y: p.y, z: p.z, yaw: p.yaw } }),
    age: number(m.age) ? Math.max(0, Math.floor(m.age)) : 0,
  };
}

/** Everyone in a steady order, so each keeps the same colour. */
export const mates = (list: unknown): Mate[] => (Array.isArray(list) ? list.flatMap((m) => mate(m) ?? []).sort((a, b) => (a.id < b.id ? -1 : 1)) : []);

/** The tasks each squad member has on a map, the ones you share first. */
export const together = (game: Game, squad: Mate[], status: Record<string, Status>, map: GameMap): { mate: Mate; tasks: { task: Task; shared: boolean }[] }[] =>
  squad.map((mate) => ({
    mate,
    tasks: mate.active.map((id) => game.tasks[id]).filter((t) => t && taskMaps(t).includes(map.id)).map((task) => ({ task, shared: status[task.id] === "active" })).sort((a, b) => Number(b.shared) - Number(a.shared) || a.task.name.localeCompare(b.task.name)),
  })).filter((r) => r.tasks.length);

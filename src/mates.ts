import type { Game, GameMap, Task } from "./data";
import { taskMaps } from "./logic.ts";
import type { Mate } from "./MapView";

// Names every object has, such as "constructor", would be found in the game data although they are not in it.
const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length <= 64 && !(x in {})))].slice(0, 5000) : []);
const number = (v: unknown): v is number => typeof v === "number" && Math.abs(v) < 1e5;

/** What another computer sent, cut down to what the app can draw. Nothing in it is trusted. */
export function mate(v: unknown): Mate | undefined {
  const m = (v ?? {}) as Partial<Record<keyof Mate, unknown>>, p = (m.position ?? {}) as Record<string, unknown>;
  if (typeof m.id !== "string" || !m.id || typeof m.name !== "string" || !m.name.trim()) return;
  return {
    id: m.id.slice(0, 64), name: m.name.trim().slice(0, 24), map: typeof m.map === "string" ? m.map.slice(0, 64) : "", session: typeof m.session === "string" ? m.session.slice(0, 128) : "", active: ids(m.active), needs: ids(m.needs),
    ...(number(p.x) && number(p.y) && number(p.z) && number(p.yaw) && { position: { x: p.x, y: p.y, z: p.z, yaw: p.yaw } }),
    age: number(m.age) ? Math.max(0, Math.floor(m.age)) : 0,
  };
}

/** Everyone in a steady order, so each keeps the same colour. */
export const mates = (list: unknown): Mate[] => (Array.isArray(list) ? list.flatMap((m) => mate(m) ?? []).sort((a, b) => (a.id < b.id ? -1 : 1)) : []);

/** Whether someone plays another raid, perhaps on the same map. Not when either raid is unknown. */
export const elsewhere = (mate: Mate, session?: string) => !!session && !!mate.session && mate.session !== session;

/** The tasks squad members have on a map besides the ones in your own list. */
export const others = (game: Game, squad: Mate[], mine: Task[], map: GameMap): { mate: Mate; tasks: Task[] }[] =>
  squad.map((mate) => ({
    mate,
    tasks: mate.active.map((id) => game.tasks[id]).filter((t) => t && !mine.includes(t) && taskMaps(t).includes(map.id)).sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((r) => r.tasks.length);

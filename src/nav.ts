/**
 * Ways on foot. Knows nothing of the game or the page: it gets a coloured picture of every floor and answers with lines.
 * All places are counted in cells of the map picture; `Net.cell` says how many metres one is.
 */
export type Spot = { x: number; y: number; floor: string | null };
/** A floor, cut to the part that has anything on it. `bare`: not every locked room in it is marked, so the doors have to be. */
export type Sheet = { floor: string | null; x: number; y: number; w: number; h: number; bare?: boolean };
/**
 * Ground with something to say about it. `keys` open a locked one; without any the key is unknown.
 * "unmapped": a building without a floor plan, though things lie in it. "door": the drawing closes the building, so the way in is a guess.
 */
export type Area = { kind: "water" | "locked" | "hazard" | "unmapped" | "door"; label?: string; keys?: string[] };
export type Lock = Spot & { key: string };
export type Hazard = { label: string; outline: { x: number; y: number }[] };
/** `area` holds the place of an entry in `areas` plus one, so that 0 is plain ground. `stairs`: 1 is a colour in the drawing, 2 an entry in `Net.links`. */
type Floor = Sheet & { at: number; mask: Uint8Array; area: Uint16Array; stairs: Uint8Array };
export type Net = { cell: number; floors: Floor[]; areas: Area[]; size: number; links: Map<number, number[]> };
/** `rest`: metres between the end of the way and the goal. `missing`: the goal's floor, when the drawing does not show it there. */
export type Way = { points: Spot[]; length: number; rest: number; missing?: string; through: Area[]; goal: number };

/** Pixels of the picture along one side of a cell, enough to see a wall between two cells. */
export const SUB = 4;
/** What a pixel means, by which of red, green and blue are lit. */
const LOCKED = 1, STAIRS = 2, WATER = 4, BUILDING = 5, FREE = 7;
export const PAINT = { blocked: "#000", building: "#f0f", free: "#fff", locked: "#f00", stairs: "#0f0", water: "#00f" };
const OPEN = Uint8Array.from({ length: 8 }, (_, c) => Number([LOCKED, STAIRS, WATER, FREE].includes(c)));

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
const PENDING = 0xffff, SOLID = 0xfffe, FAR = 0x7fffffff;
/** A locked door or a minefield is worth a long detour, but stays the way when there is no other. */
const COST = { water: 4, locked: 100, hazard: 100, unmapped: 30, door: 4 }, STEPS = 80, RING = 2048;
/** Metres of stairs from one floor to the next. */
const LEVEL = 4;

export function create(cell: number, sheets: Sheet[]): Net {
  let size = 0;
  const floors = sheets.map((s) => {
    const n = s.w * s.h;
    size += n;
    return { ...s, at: size - n, mask: new Uint8Array(n), area: new Uint16Array(n), stairs: new Uint8Array(n) };
  });
  return { cell, floors, areas: [{ kind: "water" }], size, links: new Map() };
}

/** Reads rows of cells from a picture of them, which has to include one more row below. */
export function paint(net: Net, index: number, row: number, rows: number, rgba: Uint8ClampedArray): void {
  const f = net.floors[index], wide = f.w * SUB, code = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < code.length; i++) code[i] = (rgba[i * 4] >> 7) | ((rgba[i * 4 + 1] >> 7) << 1) | ((rgba[i * 4 + 2] >> 7) << 2);
  for (let y = row; y < Math.min(row + rows, f.h); y++)
    for (let x = 0; x < f.w; x++) {
      const p = ((y - row) * SUB + SUB / 2) * wide + x * SUB + SUB / 2, c = code[p], n = y * f.w + x;
      if (c === BUILDING) f.area[n] = SOLID;
      if (!OPEN[c]) continue;
      if (c === WATER) f.area[n] = 1;
      if (c === LOCKED) f.area[n] = PENDING;
      if (c === STAIRS) f.stairs[n] = 1;
      // Every step is looked at once, from its upper or left end, and noted at both.
      for (let d = 0; d < 4; d++) {
        const [nx, ny] = [x + DX[d], y + DY[d]];
        if (nx < 0 || nx >= f.w || ny >= f.h) continue;
        let open = true;
        for (let k = 1, q = p; k <= SUB && open; k++) {
          // Diagonal steps go sideways first, so they cannot slip between two pixels of a thin wall.
          if (DX[d] && DY[d]) open = !!OPEN[code[(q += DX[d])]] && !!OPEN[code[(q += wide)]];
          else open = !!OPEN[code[(q += DX[d] + DY[d] * wide)]];
        }
        if (open) (f.mask[n] |= 1 << d), (f.mask[ny * f.w + nx] |= 1 << (d + 4));
      }
    }
}

const within = (o: { x: number; y: number }[], x: number, y: number) => {
  let hit = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) if (o[i].y > y !== o[j].y > y && x < ((o[j].x - o[i].x) * (y - o[i].y)) / (o[j].y - o[i].y) + o[i].x) hit = !hit;
  return hit;
};
const floorAt = (net: Net, n: number) => net.floors.findIndex((f) => n >= f.at && n < f.at + f.mask.length);

/** Visits everything next to a node: cells of the same floor, and other floors where both have stairs. */
function around(net: Net, n: number, visit: (to: number, step: number) => void): void {
  const i = floorAt(net, n), f = net.floors[i], c = n - f.at, m = f.mask[c];
  for (let d = 0; d < 8; d++) if (m & (1 << d)) visit(n + DX[d] + DY[d] * f.w, d & 1 ? 7 : 5);
  if (f.stairs[c] & 2) for (const to of net.links.get(n)!) visit(to, STEPS / 2);
  if (!(f.stairs[c] & 1)) return;
  const x = f.x + (c % f.w), y = f.y + Math.floor(c / f.w);
  for (const o of net.floors) {
    const to = (y - o.y) * o.w + x - o.x;
    if (o !== f && x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h && o.stairs[to] & 1 && o.mask[to]) visit(o.at + to, STEPS / 2);
  }
}

/** Opens one step both ways. */
const join = (f: Floor, c: number, d: number) => {
  f.mask[c] |= 1 << d;
  f.mask[c + DX[d] + DY[d] * f.w] |= 1 << ((d + 4) % 8);
};
const step = (f: Floor, c: number, d: number) => {
  const x = (c % f.w) + DX[d], y = Math.floor(c / f.w) + DY[d];
  return x >= 0 && y >= 0 && x < f.w && y < f.h ? y * f.w + x : -1;
};

function nameLocked(net: Net, f: Floor, locks: Lock[]): void {
  const near = 2 / net.cell;
  for (let n = 0; n < f.area.length; n++) {
    if (f.area[n] !== PENDING) continue;
    const keys = new Set<string>(), id = net.areas.push({ kind: "locked" }), stack = [n];
    f.area[n] = id;
    for (let c = stack.pop(); c !== undefined; c = stack.pop()) {
      const x = f.x + (c % f.w), y = f.y + Math.floor(c / f.w);
      for (const l of locks) if (l.floor === f.floor && Math.hypot(l.x - x, l.y - y) < near) keys.add(l.key);
      for (let d = 0; d < 8; d++) {
        const to = c + DX[d] + DY[d] * f.w;
        if (f.mask[c] & (1 << d) && f.area[to] === PENDING) (f.area[to] = id), stack.push(to);
      }
    }
    net.areas[id - 1].keys = [...keys];
  }
}

/** Locked doors on a floor without marked rooms: the ground close to the lock that lies between two walls, but not the corridor in front of it. */
function shutDoors(net: Net, f: Floor, locks: Lock[]): void {
  const near = Math.ceil(1.2 / net.cell), wide = 1.6 / net.cell;
  const free = (c: number, d: number) => { let n = 0; for (; n <= wide && f.mask[c] & (1 << d); n++) c += DX[d] + DY[d] * f.w; return n * (d & 1 ? Math.SQRT2 : 1); };
  for (const l of locks) {
    if (l.floor !== f.floor) continue;
    const id = net.areas.push({ kind: "locked", keys: [l.key] });
    for (let y = Math.max(0, l.y - f.y - near); y <= Math.min(f.h - 1, l.y - f.y + near); y++)
      for (let x = Math.max(0, l.x - f.x - near); x <= Math.min(f.w - 1, l.x - f.x + near); x++) {
        const c = y * f.w + x;
        if (f.mask[c] && !f.area[c] && Math.hypot(x + f.x - l.x, y + f.y - l.y) <= near && [0, 1, 2, 3].some((d) => free(c, d) + free(c, d + 4) < wide)) f.area[c] = id;
      }
  }
}

/** Buildings drawn as one solid shape can be entered when something is known to lie or spawn in them. Their walls stay unknown. */
function enterSolid(net: Net, f: Floor, inside: Spot[]): void {
  const deep = (c: number) => {
    const x = c % f.w, y = Math.floor(c / f.w);
    // The walls round a floor plan have the same colour, but are never two metres thick.
    if (x < 2 || y < 2 || x >= f.w - 2 || y >= f.h - 2) return false;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (f.area[c + i + j * f.w] !== SOLID) return false;
    return true;
  };
  const core = new Set<number>();
  for (const p of inside) {
    const c = (p.y - f.y) * f.w + p.x - f.x;
    if (p.floor !== f.floor || p.x < f.x || p.y < f.y || p.x >= f.x + f.w || p.y >= f.y + f.h || core.has(c) || !deep(c)) continue;
    const stack = [c], id = net.areas.push({ kind: "unmapped" }), all = new Set<number>();
    core.add(c);
    for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) all.add(n + i + j * f.w);
      for (const d of [0, 2, 4, 6]) { const to = step(f, n, d); if (to >= 0 && !core.has(to) && deep(to)) core.add(to), stack.push(to); }
    }
    for (const n of all) for (let d = 0; d < 8; d++) { const to = step(f, n, d); if (to >= 0 && (all.has(to) || (!(d & 1) && f.mask[to]))) join(f, n, d); }
    for (const n of all) f.area[n] = id;
  }
}

/** The thinnest wall between a closed building and the ground outside, as a line of cells. The drawing marks doors as dents in the wall. */
function thinnest(f: Floor, home: (c: number) => boolean, out: (c: number) => boolean, cells: number[]): number[] | undefined {
  let best: number[] | undefined, least = 6.5;
  for (const c of cells) {
    if (f.mask[c] === 255) continue;
    const [x, y] = [c % f.w, Math.floor(c / f.w)];
    for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) {
      const far = Math.hypot(i, j);
      if (far >= least || x + i < 0 || y + j < 0 || x + i >= f.w || y + j >= f.h || !out(c + i + j * f.w)) continue;
      const n = Math.max(Math.abs(i), Math.abs(j)), line = Array.from({ length: n + 1 }, (_, k) => (y + Math.round((j * k) / n)) * f.w + x + Math.round((i * k) / n));
      // Only through the wall of the building: never through a fence or a rock.
      if (line.slice(1, -1).every((q) => f.area[q] === SOLID || home(q) || out(q))) (best = line), (least = far);
    }
  }
  return best;
}

/** Names what the ground is, finds ways into closed buildings, then drops everything that cannot be walked to. `inside`: places known to be reachable. `stairs`: the same stairs as seen on one floor after another. */
export function finish(net: Net, locks: Lock[], hazards: Hazard[], inside: Spot[] = [], stairs: Spot[][] = []): void {
  for (const f of net.floors) {
    nameLocked(net, f, locks);
    if (f.bare) shutDoors(net, f, locks);
    enterSolid(net, f, inside);
    // ponytail: the data gives hazards a height, but the drawing has none, so they count for the ground floor only
    if (f.floor === null)
      for (const h of hazards) {
        const id = net.areas.push({ kind: "hazard", label: h.label }), xs = h.outline.map((p) => p.x), ys = h.outline.map((p) => p.y);
        for (let y = Math.max(f.y, Math.floor(Math.min(...ys))); y <= Math.min(f.y + f.h - 1, Math.max(...ys)); y++)
          for (let x = Math.max(f.x, Math.floor(Math.min(...xs))); x <= Math.min(f.x + f.w - 1, Math.max(...xs)); x++)
            if (within(h.outline, x, y) && f.area[(y - f.y) * f.w + x - f.x] !== SOLID) f.area[(y - f.y) * f.w + x - f.x] = id;
      }
  }
  const part = new Int32Array(net.size), queue = new Int32Array(net.size);
  let sizes = [0];
  const spread = (from: number, id: number) => {
    let end = 1;
    queue[0] = from;
    part[from] = id;
    for (let i = 0; i < end; i++) around(net, queue[i], (to) => void (part[to] !== id && ((part[to] = id), (queue[end++] = to))));
    return end;
  };
  const divide = () => {
    part.fill(0);
    sizes = [0];
    for (const f of net.floors) for (let c = 0; c < f.mask.length; c++) if (f.mask[c] && !part[f.at + c]) sizes[sizes.length] = spread(f.at + c, sizes.length);
  };
  divide();
  // The nearest ground that is part of something larger than the steps themselves.
  const foot = (p: Spot) => nearest(net, net.floors.find((f) => f.floor === p.floor), p, 3, (n) => sizes[part[n]] * net.cell ** 2 >= 4)?.node;
  for (const all of stairs)
    for (let i = 1; i < all.length; i++) {
      const [a, b] = [foot(all[i - 1]), foot(all[i])];
      if (a === undefined || b === undefined) continue;
      for (const [n, to] of [[a, b], [b, a]]) {
        const f = net.floors[floorAt(net, n)];
        f.stairs[n - f.at] |= 2;
        net.links.set(n, [...(net.links.get(n) ?? []), to]);
      }
    }
  if (net.links.size) divide();
  const main = sizes.indexOf(Math.max(...sizes)), ground = net.floors.find((f) => f.floor === null);
  if (ground) {
    // Closed buildings of 20 square metres and more; smaller ones are sheds nobody can enter.
    const closed = new Map<number, number[]>();
    for (let c = 0; c < ground.mask.length; c++) {
      const id = part[ground.at + c];
      if (id && id !== main && sizes[id] * net.cell ** 2 >= 20) closed.get(id)?.push(c) ?? closed.set(id, [c]);
    }
    for (const [id, cells] of closed) {
      const line = thinnest(ground, (c) => part[ground.at + c] === id, (c) => part[ground.at + c] === main, cells);
      if (!line) continue;
      const door = net.areas.push({ kind: "door" });
      for (const [i, c] of line.entries()) {
        if (i) join(ground, line[i - 1], DX.findIndex((x, d) => c === line[i - 1] + x + DY[d] * ground.w));
        if (ground.area[c] === SOLID || !ground.area[c]) ground.area[c] = door;
      }
      spread(ground.at + line[0], main);
    }
  }
  // Any two cells that are left have a way between them, so a goal is either reached or its nearest cell is.
  for (const f of net.floors) for (let c = 0; c < f.mask.length; c++) if (part[f.at + c] !== main) f.mask[c] = 0;
}

function nearest(net: Net, f: Floor | undefined, p: Spot, metres: number, fits = (_: number) => true): { node: number; off: number } | undefined {
  if (!f) return;
  const [cx, cy] = [Math.round(p.x) - f.x, Math.round(p.y) - f.y];
  let node = -1, best = Infinity;
  for (let r = 0; r <= Math.min(metres / net.cell, best); r++)
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x += y === cy - r || y === cy + r ? 1 : 2 * r || 1) {
        if (x < 0 || y < 0 || x >= f.w || y >= f.h || !f.mask[y * f.w + x] || !fits(f.at + y * f.w + x)) continue;
        const off = Math.hypot(x - cx, y - cy);
        if (off < best) (best = off), (node = f.at + y * f.w + x);
      }
  return node < 0 ? undefined : { node, off: best * net.cell };
}
/** The nearest cell to walk on: on the same floor when it has one close by, else on the ground. */
export const snap = (net: Net, p: Spot): { node: number; off: number } | undefined =>
  nearest(net, net.floors.find((f) => f.floor === p.floor), p, 10) ?? nearest(net, net.floors.find((f) => f.floor === null), p, 150);

/** Cost from every cell to the nearest goal. With `until`, it stops once those are known. */
export function flood(net: Net, goals: number[], owned: Set<string>, until?: number[]): Int32Array {
  const dist = new Int32Array(net.size).fill(FAR), ring: number[][] = Array.from({ length: RING }, () => []);
  const price = [1, ...net.areas.map((a) => (a.kind === "locked" && a.keys?.some((k) => owned.has(k)) ? 1 : COST[a.kind]))];
  // The floors do not change while it runs, so looking a node's floor up is cheap as long as neighbours share it.
  let f = net.floors[0];
  const of = (n: number) => ((n < f.at || n >= f.at + f.mask.length) && (f = net.floors[floorAt(net, n)]), price[f.area[n - f.at]]);
  const wait = new Set(until);
  let left = 0;
  for (const g of goals) (dist[g] = 0), ring[0].push(g), left++;
  for (let now = 0; left; now++) {
    const bucket = ring[now % RING];
    for (let i = 0; i < bucket.length; i++) {
      const n = bucket[i];
      left--;
      if (dist[n] !== now) continue;
      if (wait.delete(n) && !wait.size) return dist;
      const here = of(n);
      around(net, n, (to, step) => {
        const d = now + Math.min(RING - 1, step * (here + of(to)));
        if (d < dist[to]) (dist[to] = d), ring[d % RING].push(to), left++;
      });
    }
    bucket.length = 0;
  }
  return dist;
}

/** Whether one can walk straight from a to b without entering other ground than a stands on. */
function clear(f: Floor, a: number, b: number): boolean {
  let x = a % f.w, y = Math.floor(a / f.w);
  const [bx, by] = [b % f.w, Math.floor(b / f.w)], [dx, dy] = [Math.abs(bx - x), Math.abs(by - y)], [sx, sy] = [Math.sign(bx - x), Math.sign(by - y)];
  for (let err = dx - dy; x !== bx || y !== by; ) {
    const twice = 2 * err, mx = twice > -dy ? sx : 0, my = twice < dx ? sy : 0;
    if (mx) err -= dy;
    if (my) err += dx;
    const c = y * f.w + x, d = DX.findIndex((v, i) => v === mx && DY[i] === my);
    if (!(f.mask[c] & (1 << d))) return false;
    x += mx;
    y += my;
    if (f.area[y * f.w + x] !== f.area[a]) return false;
  }
  return true;
}

/** The way from a cell down to the goal the field was made for, with corners only. */
export function trace(net: Net, dist: Int32Array, from: number): Pick<Way, "points" | "length" | "through" | "goal"> {
  const nodes = [from], met = new Set<number>();
  for (let n = from; dist[n] > 0 && dist[n] !== FAR; nodes.push(n)) {
    let next = n;
    around(net, n, (to) => void (dist[to] < dist[next] && (next = to)));
    if (next === n) break;
    n = next;
  }
  const place = (n: number) => { const f = net.floors[floorAt(net, n)]; return { f, c: n - f.at }; };
  const spot = (n: number): Spot => { const { f, c } = place(n); return { x: f.x + (c % f.w), y: f.y + Math.floor(c / f.w), floor: f.floor }; };
  for (const n of nodes) { const { f, c } = place(n); if (f.area[c]) met.add(f.area[c]); }
  const points = [spot(from)];
  for (let i = 0; i < nodes.length - 1; ) {
    const a = place(nodes[i]);
    // Twice as far each time, then back by halves: long open stretches cost few looks.
    const sees = (j: number) => { const b = place(nodes[j]); return b.f === a.f && clear(a.f, a.c, b.c); };
    let ok = i + 1, step = 1;
    while (ok + step < nodes.length && sees(ok + step)) (ok += step), (step *= 2);
    for (; step >= 1; step = Math.floor(step / 2)) if (ok + step < nodes.length && sees(ok + step)) ok += step;
    points.push(spot(nodes[(i = ok)]));
  }
  const length = points.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - points[i].x, p.y - points[i].y) * net.cell + (p.floor === points[i].floor ? 0 : LEVEL), 0);
  return { points, length, through: [...met].map((i) => net.areas[i - 1]), goal: nodes[nodes.length - 1] };
}

const goalsOf = (net: Net, to: Spot[]) => to.map((p) => snap(net, p));
/** One field answers every later question about the same goals, so a new position costs next to nothing. */
export function guide(net: Net, to: Spot[], owned: Set<string>): (from: Spot) => Way | undefined {
  const goals = goalsOf(net, to), nodes = goals.flatMap((g) => (g ? [g.node] : []));
  const dist = nodes.length ? flood(net, nodes, owned) : undefined;
  return (from) => {
    const start = snap(net, from);
    if (!start || !dist) return;
    const way = trace(net, dist, start.node), goal = goals.findIndex((g) => g?.node === way.goal);
    const end = way.points[way.points.length - 1].floor, floor = to[goal]?.floor;
    return { ...way, goal, rest: goals[goal]?.off ?? 0, missing: floor && floor !== end ? floor : undefined };
  };
}

/** How dear it is to walk between places, with locked doors and mines weighing extra. The way back costs the same, so the last places, as many as `ends`, are only looked at from the others. */
export function table(net: Net, places: Spot[], owned: Set<string>, ends = 0): number[][] {
  const goals = goalsOf(net, places);
  const out = places.map((_, i) => places.map((_, j) => (i === j ? 0 : Infinity)));
  goals.slice(0, places.length - ends).forEach((g, i) => {
    if (!g) return;
    const later = goals.slice(i + 1), dist = flood(net, [g.node], owned, later.flatMap((o) => (o ? [o.node] : [])));
    later.forEach((o, k) => o && (out[i][i + 1 + k] = out[i + 1 + k][i] = (dist[o.node] / 10) * net.cell));
  });
  return out;
}

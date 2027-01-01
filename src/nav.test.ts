import assert from "node:assert/strict";
import test from "node:test";
import { create, finish, guide, paint, SUB, table, type Hazard, type Lock, type Net, type Spot } from "./nav.ts";

const COLORS: Record<string, number[]> = { ".": [255, 255, 255], "#": [0, 0, 0], b: [255, 0, 255], L: [255, 0, 0], s: [0, 255, 0], "~": [0, 0, 255] };
/** A net from drawings with one letter for every cell of a metre. */
function draw(floors: Record<string, string[]>, locks: Lock[] = [], hazards: Hazard[] = [], inside: Spot[] = [], stairs: Spot[][] = [], bare = false): Net {
  const strip = 3;
  const all = Object.entries(floors), name = (n: string) => (n === "ground" ? null : n);
  const net = create(1, all.map(([n, r]) => ({ floor: name(n), x: 0, y: 0, w: r[0].length, h: r.length, bare })));
  all.forEach(([, rows], index) => {
    const w = rows[0].length;
    for (let row = 0; row < rows.length; row += strip) {
      const px = new Uint8ClampedArray(w * SUB * (strip + 1) * SUB * 4);
      for (let i = 0; i < px.length / 4; i++) px.set(COLORS[rows[row + Math.floor(i / (w * SUB) / SUB)]?.[Math.floor((i % (w * SUB)) / SUB)] ?? "#"], i * 4);
      paint(net, index, row, strip, px);
    }
  });
  finish(net, locks, hazards, inside, stairs);
  return net;
}
const at = (x: number, y: number, floor: string | null = null): Spot => ({ x, y, floor });
const go = (net: Net, a: Spot, b: Spot, owned: string[] = []) => guide(net, [b], new Set(owned))(a)!;

test("a way goes round a wall through its gap and never through it", () => {
  const net = draw({ ground: ["...#...", "...#...", "...#...", "...#...", "......."] });
  const way = go(net, at(0, 0), at(6, 0));
  assert.ok(way.length > 9 && way.length < 11, String(way.length));
  assert.ok(way.points.some((p) => p.y === 4), "through the gap at the bottom");
  assert.deepEqual([way.rest, way.goal, way.through], [0, 0, []]);
  assert.equal(go(net, at(0, 4), at(6, 4)).points.length, 2, "open ground is one straight line");
});

test("a wall thinner than a cell still stops", () => {
  const net = create(1, [{ floor: null, x: 0, y: 0, w: 4, h: 2 }]), wide = 4 * SUB, px = new Uint8ClampedArray(wide * 3 * SUB * 4).fill(255);
  // One dark column of pixels between the second and the third cell, open along the lower row.
  for (let y = 0; y < SUB; y++) px.fill(0, (y * wide + 2 * SUB) * 4, (y * wide + 2 * SUB + 1) * 4);
  px.fill(0, wide * 2 * SUB * 4);
  paint(net, 0, 0, 2, px);
  finish(net, [], []);
  assert.deepEqual(go(net, at(1, 0), at(2, 0)).points.map((p) => p.y).sort().at(-1), 1);
});

test("a locked room is avoided without its key, and named when there is no other way", () => {
  const plan = { ground: ["..#..", "..L..", "..#..", "..#..", "....."] }, locks = [{ ...at(2, 1), key: "k" }];
  const net = draw(plan, locks);
  assert.deepEqual(go(net, at(1, 1), at(3, 1)).through, []);
  assert.equal(go(net, at(1, 1), at(3, 1), ["k"]).through[0].kind, "locked");
  const only = draw({ ground: plan.ground.slice(0, 4) }, locks);
  assert.deepEqual(go(only, at(1, 1), at(3, 1)).through, [{ kind: "locked", keys: ["k"] }]);
});

test("mines are walked round, and named when the goal lies in them", () => {
  const mines = [{ label: "Mines", outline: [{ x: 1.5, y: -1 }, { x: 3.5, y: -1 }, { x: 3.5, y: 2.5 }, { x: 1.5, y: 2.5 }] }];
  const net = draw({ ground: ["......", "......", "......", "......"] }, [], mines);
  assert.deepEqual(go(net, at(0, 0), at(5, 0)).through, []);
  assert.deepEqual(go(net, at(0, 0), at(2, 0)).through, [{ kind: "hazard", label: "Mines" }]);
});

test("floors are joined by stairs only", () => {
  const net = draw({ ground: ["....s", "....."], "2nd Floor": ["....s", "....."] });
  const way = go(net, at(0, 0), at(0, 0, "2nd Floor"));
  assert.deepEqual([way.points[0].floor, way.points.at(-1)!.floor, way.length], [null, "2nd Floor", 12]);
  assert.equal(go(net, at(0, 0), at(1, 1, "3rd Floor")).missing, "3rd Floor", "a floor nobody drew is said to be missing");
});

test("listed stairs join floors whose drawings show none", () => {
  const rows = [".....", "....."], plan = { ground: rows, "2nd Floor": rows };
  assert.equal(go(draw(plan), at(0, 0), at(0, 0, "2nd Floor")).missing, "2nd Floor");
  const way = go(draw(plan, [], [], [], [[at(4, 0), at(2, 1, "2nd Floor")]]), at(0, 0), at(0, 1, "2nd Floor"));
  assert.deepEqual([way.missing, way.rest, way.points.at(-1)!.floor], [undefined, 0, "2nd Floor"]);
  assert.ok(way.points.some((p) => p.floor === null && p.x === 4), "by the foot of the stairs");
});

test("a picture shows no locked rooms, so the door itself is locked", () => {
  const plan = { ground: ["..#..", "..#..", ".....", "..#..", "..#.."] }, locks = [{ ...at(2, 2), key: "k" }];
  assert.deepEqual(go(draw(plan, locks, [], [], [], true), at(0, 2), at(4, 2)).through, [{ kind: "locked", keys: ["k"] }]);
  assert.deepEqual(go(draw(plan, locks), at(0, 2), at(4, 2)).through, []);
});

test("closed buildings get one way in, fences none", () => {
  const house = (w: string) => ["..........", `.${w.repeat(8)}.`, ...Array(5).fill(`.${w}......${w}.`), `.${w.repeat(8)}.`, ".........."];
  const way = go(draw({ ground: house("b") }), at(0, 0), at(4, 4));
  assert.deepEqual([way.rest, way.through.map((a) => a.kind)], [0, ["door"]]);
  assert.ok(go(draw({ ground: house("#") }), at(0, 0), at(4, 4)).rest > 3, "a yard behind a fence stays closed");
});

test("a solid building opens only when the game puts something in it", () => {
  const plan = { ground: ["..........", ...Array(7).fill("..bbbbbb.."), ".........."] };
  assert.ok(go(draw(plan), at(0, 0), at(5, 4)).rest > 2);
  const way = go(draw(plan, [], [], [at(5, 4)]), at(0, 0), at(5, 4));
  assert.deepEqual([way.rest, way.through.map((a) => a.kind)], [0, ["unmapped"]]);
});

test("the nearest of several goals wins on foot, not in a straight line", () => {
  const net = draw({ ground: ["..#....", "..#....", "..#....", "..#....", "......."] });
  assert.equal(guide(net, [at(3, 0), at(0, 3)], new Set())(at(1, 0))!.goal, 1);
  const [[, there], [back]] = table(net, [at(1, 0), at(3, 0)], new Set());
  assert.ok(there > 8 && there === back);
});

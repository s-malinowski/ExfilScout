import assert from "node:assert/strict";
import test from "node:test";
import { exits, kit, order, outline, PAID, raidOutline, rankMaps, renew, stops, waysOut } from "./raid.ts";

const p = (x: number, z = 0) => ({ x, y: 0, z });
const spot = (id: string, map: string, x: number, more: object = {}) => ({ id, type: "visit", description: id, optional: false, maps: [map], zones: [{ id, map, position: p(x) }], ...more });
const task = (id: string, objectives: object[], more: object = {}) => ({ id, name: id, trader: "t", minPlayerLevel: 1, experience: 5000, factionName: "Any", kappaRequired: false, lightkeeperRequired: false, taskRequirements: [], neededKeys: [], finishRewards: { items: [], traderStanding: [], offerUnlock: [], craftUnlock: [] }, objectives, ...more });
const map = (id: string, more: object = {}) => ({ id, name: id, normalizedName: id, extracts: [{ id: "x", name: "Gate", faction: "pmc" }], ...more });
const game = (tasks: any[], maps: any[]) => ({ tasks: Object.fromEntries(tasks.map((t) => [t.id, t])), maps: Object.fromEntries(maps.map((m) => [m.id, m])), items: { card: { name: "Access card" }, rub: { shortName: "RUB" } } }) as any;

test("maps rank by what a raid there can finish and open up", () => {
  const g = game([task("a", [spot("a1", "woods", 0)]), task("b", [spot("b1", "customs", 0)]), task("c", [spot("c1", "customs", 0), spot("c2", "woods", 0)]), task("d", [], { taskRequirements: [{ task: "b", status: ["complete"] }] }), task("e", [], { taskRequirements: [{ task: "d", status: ["complete"] }] })], [map("woods"), map("customs"), map("tutorial", { extracts: [] }), map("empty")]);
  const all = rankMaps(g, { a: "active", b: "active", c: "active", d: "locked", e: "locked" }, { level: 5 });
  assert.deepEqual(all.map((c) => c.map.id), ["customs", "woods"]);
  assert.match(all[0].reasons.join("; "), /^2 tasks, 1 can be finished; unlocks 2 tasks/);
  assert.deepEqual(all[0].gain, { done: 1, opens: 2, money: 0, xp: 5000 });
  assert.ok(!rankMaps(g, { a: "complete", b: "active", c: "active" }, { counts: { c2: 1 } }).some((c) => c.map.id === "woods"), "finished objectives do not count");
});

test("maps closed to the player are left out, copies of a map too", () => {
  const both = task("a", [spot("a1", "ground-zero", 0, { maps: ["ground-zero", "ground-zero-21"], zones: [{ id: "z", map: "ground-zero", position: p(0) }, { id: "y", map: "ground-zero-21", position: p(0) }] })]);
  const g = game([both, task("l", [spot("l1", "lab", 0)])], [map("ground-zero", { maxPlayerLevel: 20 }), map("ground-zero-21"), map("lab", { accessKeys: ["card"] })]);
  const s = { a: "active", l: "active" } as const;
  assert.deepEqual(rankMaps(g, s, { level: 5 }).map((c) => c.map.id), ["ground-zero", "lab"]);
  assert.deepEqual(rankMaps(g, s, { level: 30 }).map((c) => c.map.id), ["ground-zero-21", "lab"]);
  assert.deepEqual(rankMaps(g, s, { level: 30 })[1].warnings, ["Needs Access card to enter"]);
});

test("a plan has the picked tasks, a raid without any takes them all", () => {
  const g = game([task("a", [spot("a1", "woods", 0)]), task("b", [spot("b1", "woods", 5)]), task("c", [spot("c1", "customs", 0)])], [map("woods"), map("customs")]), s = { a: "active", b: "active", c: "active" } as const;
  const plan = (pick?: string[]) => ({ map: "woods", pick, exit: "", packed: [] }), names = (o: { goals: { objective: string }[] }) => o.goals.map((x) => x.objective);
  assert.deepEqual(names(outline(g, s, {}, g.maps.woods, plan(["b", "c"]))), ["b1"]);
  assert.deepEqual(names(outline(g, s, {}, g.maps.woods, plan([]))), []);
  assert.deepEqual(names(raidOutline(g, s, {}, g.maps.woods, plan(["b"]))), ["b1"]);
  for (const p of [undefined, plan(), plan([]), plan(["c"]), { ...plan(["b"]), map: "customs" }]) assert.deepEqual(names(raidOutline(g, s, {}, g.maps.woods, p)), ["a1", "b1"]);
});

test("a task hidden on the map can still be planned, but is not picked on its own", () => {
  const g = game([task("a", [spot("a1", "woods", 0)]), task("b", [{ ...spot("b1", "woods", 5), type: "mark", markerItem: "ms" }])], [map("woods")]), s = { a: "active", b: "active" } as const, docs = { hiddenTasks: ["b"] };
  const names = (pick?: string[]) => raidOutline(g, s, docs, g.maps.woods, { map: "woods", pick, exit: "", packed: [] }).goals.map((x) => x.objective);
  assert.deepEqual(rankMaps(g, s, docs)[0].ready.map((t) => t.id), ["a", "b"]);
  assert.deepEqual([names(["b"]), names([]), names()], [["b1"], ["a1"], ["a1"]]);
  assert.deepEqual(kit(g, s, docs, g.maps.woods, ["b"]).items.map((i) => i.item), [["ms"]]);
});

test("the kit has the tasks' things and what the way in and out ask for", () => {
  const g = game([task("a", [{ id: "o", type: "mark", markerItem: "ms", maps: ["lab"] }]), task("b", [{ id: "q", type: "mark", markerItem: "other", maps: ["lab"] }])], []);
  const m = map("lab", { accessKeys: ["card"], extracts: [{ id: "e", name: "Car", faction: "pmc", transferItem: { item: "rub", count: 5000 } }, { id: "s", name: "Hole", faction: "scav" }] }) as any;
  assert.deepEqual(exits(m).map((e) => e.name), ["Car"]);
  assert.deepEqual(kit(g, { a: "available", b: "active" }, {}, m, ["a"], m.extracts[0]).items, [{ item: ["card"], count: 1, tasks: ["To enter lab"] }, { item: ["ms"], count: 1, tasks: ["a"] }, { item: ["rub"], count: 5000, tasks: ["To leave at Car"] }]);
});

test("the order is as short as trying every order finds", () => {
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const orders = <T,>(a: T[]): T[][] => (a.length < 2 ? [a] : a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  const picks = (g: number[][]): number[][] => g.reduce<number[][]>((all, o) => all.flatMap((a) => o.map((x) => [...a, x])), [[]]);
  for (let round = 0; round < 40; round++) {
    const n = 1 + (round % 5), groups: number[][] = [], places = [[next(), next()]];
    for (let i = 0; i <= n; i++) groups.push(Array.from({ length: 1 + Math.floor(next() * 3) }, () => places.push([next(), next()]) - 1));
    const d = places.map((a) => places.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])));
    const long = (w: number[]) => w.slice(1).reduce((s, x, i) => s + d[w[i]][x], 0);
    for (const start of [0, undefined]) {
      const best = Math.min(...orders(groups.slice(0, n)).flatMap((g) => picks([...g, groups[n]])).map((w) => long(start === undefined ? w : [start, ...w])));
      const got = order(groups, d, start);
      assert.ok(Math.abs(long(start === undefined ? got : [start, ...got]) - best) < 1e-9, `round ${round}`);
      assert.ok(got.length === n + 1 && groups[n].includes(got[n]) && groups.slice(0, n).every((g) => got.some((x) => g.includes(x))));
    }
  }
  assert.deepEqual(order([[1, 2]], [[0, 5, 3], [5, 0, 1], [3, 1, 0]], 0), [2], "with no stops it is the nearest way out");
});

test("co-op and paid extracts are a way out only when asked for", () => {
  const m = map("woods", { extracts: [{ id: "b", name: "Friendship Bridge (Co-Op)", faction: "shared" }, { id: "o", name: "Outskirts", faction: "pmc" }, { id: "v", name: "V-Ex", faction: "pmc", transferItem: { item: "rub", count: 5000 } }] }) as any;
  const out = (exit: string) => outline(game([], []), {}, {}, m, { map: "woods", exit, packed: [] }).exits.map((e) => e.name);
  assert.deepEqual(out(""), ["Outskirts"]);
  assert.deepEqual(out(PAID), ["Outskirts", "V-Ex"], "paid ones count when asked for");
  assert.deepEqual(out("Friendship Bridge (Co-Op)"), ["Friendship Bridge (Co-Op)"]);
});

test("a Scav leaves by other extracts than a PMC", () => {
  const m = map("woods", { extracts: [{ id: "p", name: "Outskirts", faction: "pmc" }, { id: "s", name: "Scav Bunker", faction: "scav" }, { id: "b", name: "Friendship Bridge (Co-Op)", faction: "shared" }, { id: "r", name: "Road", faction: "shared" }] }) as any;
  const out = (scav?: boolean, chosen = "") => waysOut(m, chosen, scav).exits.map((e) => e.name);
  assert.deepEqual([out(), out(false), out(true)], [["Outskirts", "Road"], ["Outskirts", "Road"], ["Scav Bunker", "Road"]], "a PMC while it is not known");
  assert.deepEqual(out(true, "Outskirts"), ["Scav Bunker", "Road"], "the PMC's way out is not open to a Scav");
});

test("the first position of a raid orders the stops again, but keeps what was chosen", () => {
  const goals = ["a", "b"].map((objective) => ({ objective })) as any, names = (t: object[], first: boolean) => renew(goals, t, first)?.map((g) => g.objective);
  assert.deepEqual(names([], true), ["a", "b"], "nothing planned");
  assert.deepEqual(names([{ objective: "b", step: 2 }], true), ["a", "b"], "left over from the last raid");
  assert.deepEqual(names([{ objective: "b", step: 1, open: true }], true), ["b"], "planned before the raid");
  assert.equal(names([{ objective: "b" }], true), undefined, "picked by hand");
  assert.equal(names([], false), undefined, "cleared during the raid");
  assert.equal(renew([], [], true), undefined, "no tasks here");
  const scav = (t: object[], first: boolean) => renew(goals, t, first, true);
  assert.deepEqual([scav([], true), scav([{ objective: "b", step: 1, open: true }], true)], [[], []], "a Scav does no tasks, also when a PMC raid was planned");
  assert.deepEqual([scav([{ objective: "b" }], true), scav([], false)], [undefined, undefined], "picked by hand, or settled already");
});

test("only open objectives with a place become stops", () => {
  const t = task("a", [spot("x", "m", 1), spot("y", "m", 2, { optional: true }), spot("z", "other", 3), { id: "k", type: "shoot", maps: ["m"], description: "" }]) as any;
  assert.deepEqual(stops(t, "m", {}).map((s) => s.objective), ["x"]);
  assert.deepEqual(stops(t, "m", { counts: { x: 1 } }), []);
});

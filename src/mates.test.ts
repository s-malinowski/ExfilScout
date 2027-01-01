import assert from "node:assert/strict";
import test from "node:test";
import { rankMaps, sortMaps } from "./raid.ts";
import { elsewhere, mate, mates, others } from "./mates.ts";

const ok = { id: "a", name: " Kuba ", map: "woods", session: "fr-1", position: { x: 1, y: 2, z: 3, yaw: 90 }, age: 2.7, active: ["t1"], needs: ["i1"] };

test("a squad member is cut down to what can be drawn", () => {
  assert.deepEqual(mate({ ...ok, extra: "x" }), { ...ok, name: "Kuba", age: 2 });
  for (const bad of [null, 5, "a", {}, { id: "a" }, { id: "", name: "x" }, { id: "a", name: "  " }]) assert.equal(mate(bad), undefined);
  // A position that is not a place would stop the map from drawing.
  for (const x of [NaN, Infinity, 1e300, "1", null]) assert.equal(mate({ ...ok, position: { ...ok.position, x } })!.position, undefined);
  assert.deepEqual(mate({ id: "a", name: "x", active: ["constructor", "__proto__", 4, "t"], needs: "no", age: -1, map: {} }), { id: "a", name: "x", map: "", session: "", active: ["t"], needs: [], age: 0 });
  assert.equal(mate({ ...ok, name: "x".repeat(99) })!.name.length, 24);
});

test("the squad keeps its order, whatever the host sends", () => {
  assert.deepEqual(mates([{ ...ok, id: "b" }, null, ok]).map((m) => m.id), ["a", "b"]);
  assert.deepEqual(mates({ no: 1 }), []);
});

test("another raid on the same map is told apart, an unknown one is not", () => {
  const m = mate(ok)!;
  // Version 0.10.0 sent a number of its own for each player as `raid`, which says nothing.
  assert.equal(elsewhere(mate({ ...ok, session: undefined, raid: "AB12CD" })!, "de-2"), false);
  assert.deepEqual([elsewhere(m, "fr-1"), elsewhere(m, "de-2"), elsewhere(m), elsewhere({ ...m, session: "" }, "de-2")], [false, true, false, false]);
});

test("only tasks you do not have are listed apart, and a map only the squad has tasks on is offered too", () => {
  const task = (id: string, map: string) => ({ id, name: id, experience: 0, factionName: "Any", taskRequirements: [], finishRewards: { items: [], offerUnlock: [], craftUnlock: [] }, objectives: [{ id: `${id}o`, type: "visit", maps: [map], zones: [{ id: "z", map, position: { x: 0, y: 0, z: 0 } }] }] });
  const map = (id: string) => ({ id, name: id, normalizedName: id, extracts: [{ name: "Gate", faction: "pmc" }] });
  const g = { tasks: { a: task("a", "woods"), b: task("b", "woods"), c: task("c", "customs") }, maps: { woods: map("woods"), customs: map("customs") }, items: {} } as any;
  const squad = mates([{ ...ok, active: ["a", "b", "c", "gone"] }]);
  assert.deepEqual(others(g, squad, [g.tasks.b], g.maps.woods)[0].tasks.map((t) => t.id), ["a"]);
  assert.deepEqual(others(g, squad, [g.tasks.a, g.tasks.b], g.maps.woods), []);
  const all = rankMaps(g, { b: "active" }, {}, squad);
  assert.deepEqual(all.map((c) => c.map.id), ["woods", "customs"]);
  assert.deepEqual(all[1].reasons, ["none shared, 1 in squad"]);
  assert.equal(all[0].who, "Kuba: 2 tasks");
  assert.deepEqual(rankMaps(g, { b: "active" }, {}).map((c) => c.map.id), ["woods"]);
});

test("maps can be sorted by shared tasks or by all tasks of the squad", () => {
  const task = (id: string, map: string) => ({ id, name: id, experience: 0, factionName: "Any", taskRequirements: [], finishRewards: { items: [], offerUnlock: [], craftUnlock: [] }, objectives: [{ id: `${id}o`, type: "visit", maps: [map], zones: [{ id: "z", map, position: { x: 0, y: 0, z: 0 } }] }] });
  const list = [task("w1", "woods"), task("w2", "woods"), task("c1", "customs"), task("s1", "shoreline"), task("s2", "shoreline"), task("s3", "shoreline"), task("s4", "shoreline")];
  const g = { tasks: Object.fromEntries(list.map((t) => [t.id, t])), maps: Object.fromEntries(["woods", "customs", "shoreline"].map((id) => [id, { id, name: id, normalizedName: id, extracts: [{ name: "Gate", faction: "pmc" }] }])), items: {} } as any;
  const squad = mates([{ ...ok, id: "a", active: ["c1", "s1", "s2", "s2"] }, { ...ok, id: "b", active: ["c1", "s3", "s4"] }]);
  const maps = rankMaps(g, { w1: "active", w2: "active" }, {}, squad), order = (by: "best" | "shared" | "all") => sortMaps(maps, by).map((c) => `${c.map.id} ${c.shared} ${c.all}`);
  // You have two on Woods, the others share one on Customs, and Shoreline has the most in all.
  assert.deepEqual(order("best"), maps.map((c) => `${c.map.id} ${c.shared} ${c.all}`));
  assert.deepEqual(order("shared"), ["customs 1 2", "shoreline 0 4", "woods 0 2"]);
  assert.deepEqual(order("all")[0], "shoreline 0 4");
  const mine = rankMaps(g, { c1: "active", w1: "active" }, {}, squad).find((c) => c.map.id === "customs")!;
  assert.deepEqual([mine.shared, mine.all], [1, 3], "a task three have is one shared task and three in all");
});

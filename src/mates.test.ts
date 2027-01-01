import assert from "node:assert/strict";
import test from "node:test";
import { rankMaps } from "./raid.ts";
import { mate, mates, together } from "./mates.ts";

const ok = { id: "a", name: " Kuba ", map: "woods", position: { x: 1, y: 2, z: 3, yaw: 90 }, age: 2.7, active: ["t1"], needs: ["i1"] };

test("a squad member is cut down to what can be drawn", () => {
  assert.deepEqual(mate({ ...ok, extra: "x" }), { ...ok, name: "Kuba", age: 2 });
  for (const bad of [null, 5, "a", {}, { id: "a" }, { id: "", name: "x" }, { id: "a", name: "  " }]) assert.equal(mate(bad), undefined);
  // A position that is not a place would stop the map from drawing.
  for (const x of [NaN, Infinity, 1e300, "1", null]) assert.equal(mate({ ...ok, position: { ...ok.position, x } })!.position, undefined);
  assert.deepEqual(mate({ id: "a", name: "x", active: ["constructor", "__proto__", 4, "t"], needs: "no", age: -1, map: {} }), { id: "a", name: "x", map: "", active: ["t"], needs: [], age: 0 });
  assert.equal(mate({ ...ok, name: "x".repeat(99) })!.name.length, 24);
});

test("the squad keeps its order, whatever the host sends", () => {
  assert.deepEqual(mates([{ ...ok, id: "b" }, null, ok]).map((m) => m.id), ["a", "b"]);
  assert.deepEqual(mates({ no: 1 }), []);
});

test("shared tasks come first, and a map only the squad has tasks on is offered too", () => {
  const task = (id: string, map: string) => ({ id, name: id, experience: 0, factionName: "Any", taskRequirements: [], finishRewards: { items: [], offerUnlock: [], craftUnlock: [] }, objectives: [{ id: `${id}o`, type: "visit", maps: [map], zones: [{ id: "z", map, position: { x: 0, y: 0, z: 0 } }] }] });
  const map = (id: string) => ({ id, name: id, normalizedName: id, extracts: [{ name: "Gate", faction: "pmc" }] });
  const g = { tasks: { a: task("a", "woods"), b: task("b", "woods"), c: task("c", "customs") }, maps: { woods: map("woods"), customs: map("customs") }, items: {} } as any;
  const squad = mates([{ ...ok, active: ["a", "b", "c", "gone"] }]);
  assert.deepEqual(together(g, squad, { b: "active" }, g.maps.woods)[0].tasks.map((t) => [t.task.id, t.shared]), [["b", true], ["a", false]]);
  assert.deepEqual(together(g, mates([{ ...ok, active: [] }]), {}, g.maps.woods), []);
  const all = rankMaps(g, { b: "active" }, {}, squad);
  assert.deepEqual(all.map((c) => c.map.id), ["woods", "customs"]);
  assert.deepEqual(all[1].reasons, ["Kuba: 1 task"]);
  assert.deepEqual(rankMaps(g, { b: "active" }, {}).map((c) => c.map.id), ["woods"]);
});

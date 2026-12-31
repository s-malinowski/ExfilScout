import assert from "node:assert/strict";
import test from "node:test";
import { assemble, bill, clashes, missing, mounted, optimize, stats, type Goal, type Node, type Prices, type Want } from "./build.ts";
import type { Item } from "./data.ts";

/** Small random guns, so that every single build can be tried and compared. */
function world(seed: number) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (n: number) => Math.floor(next() * n);
  const items: Record<string, Item> = {}, cost: Record<string, number> = {};
  const make = (id: string, types: string[], slots: [string, boolean, string[]][], extra: object) =>
    (items[id] = { id, name: id, types, weight: 1, categories: pick(4) ? [] : ["550aa4cd4bdc2dd8348b456c"], conflictingItems: [], properties: { ergonomics: pick(21) - 8, recoilModifier: -pick(12) / 100, slots: slots.map(([nameId, required, allowedItems]) => ({ id: id + nameId, nameId, name: nameId, required, filters: { allowedItems } })), ...extra } } as unknown as Item);
  const leaves = Array.from({ length: 6 }, (_, n) => `leaf${n}`), mids = ["mid0", "mid1", "mid2"];
  const some = (from: string[], n: number) => from.filter(() => next() < n / from.length);
  for (const id of leaves) make(id, ["mods"], [], {}), cost[id] = 1000 * pick(30);
  for (const id of mids) make(id, ["mods"], [["a", !pick(3), some(leaves, 3)], ["b", false, some(leaves, 3)]], {}), cost[id] = 1000 * pick(30);
  make("own", ["mods"], [["a", false, some(leaves, 3)]], {}), cost.own = 1000 * pick(30);
  for (let n = 0; n < 4; n++) items[leaves[pick(6)]].conflictingItems!.push([...leaves, ...mids][pick(9)]);
  for (const i of Object.values(items)) i.conflictingItems = i.conflictingItems!.filter((o) => o !== i.id);
  make("gun", ["gun"], [["x", true, mids], ["y", false, [...some(mids, 1), ...some(leaves, 2)]], ["z", false, ["own", ...some(leaves, 3)]]], { ergonomics: 0, recoilVertical: 100, recoilHorizontal: 200, propertiesType: "ItemPropertiesWeapon" });
  items.gun.categories = [];
  const prices: Prices = { of: (id) => ({ cost: cost[id], via: "trader" }), starts: [{ source: { cost: 20000, via: "trader" }, free: [] }, { source: { cost: 45000, via: "trader" }, free: ["own"] }] };
  const every = (id: string): Node[] => items[id].properties!.slots!.reduce<Node[]>((all, s) => {
    const parts = [...(s.required ? [] : [undefined]), ...s.filters.allowedItems.flatMap(every)];
    return all.flatMap((n) => parts.map((p) => (p ? { id, parts: { ...n.parts, [s.nameId]: p } } : n)));
  }, [{ id, parts: {} }]);
  return { items, prices, every: every("gun").filter((n) => !clashes(items, n).length) };
}

test("the optimizer finds what trying every build finds", () => {
  const seen = { built: 0, poor: 0, none: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const { items, prices, every } = world(seed);
    for (const [goal, e, r] of [["recoil", 0.05, 1], ["balanced", 1, 1], ["price", 0, 0]] as [Goal, number, number][]) for (const budget of [0, 32000, 60000]) for (const silencer of [false, true]) for (const point of [0, 1500]) {
      const w: Want = { goal, budget, point, silencer, optic: false, rounds: 0, pins: {} };
      const fits = every.filter((n) => !silencer || mounted(n).some((p) => items[p.id].categories.length)).map((n) => ({ n, total: bill(prices, n).total }));
      const value = (n: Node) => { const s = stats(items, n); return s.ergonomics * e - s.vertical * r - (point && bill(prices, n).total / point); };
      const can = fits.filter((f) => goal === "price" || !budget || f.total <= budget), got = optimize(items, "gun", w, prices), least = Math.min(...fits.map((f) => f.total));
      if (!fits.length) { assert.equal(got, undefined); seen.none++; continue; }
      if (!can.length) { assert.deepEqual(got, { least }); seen.poor++; continue; }
      assert.ok(got && "root" in got);
      assert.deepEqual([clashes(items, got.root), missing(items, got.root)], [[], []]);
      if (goal === "price") assert.equal(got.bill.total, least);
      else assert.ok(value(got.root) >= Math.max(...can.map((f) => value(f.n))) - 0.02, `seed ${seed} ${goal} ${budget} ${silencer} ${point}`);
      seen.built++;
    }
  }
  assert.ok(seen.built > 1000 && seen.poor > 20, JSON.stringify(seen));
});

test("parts chosen by hand stay, and a kept empty slot stays empty", () => {
  const { items, prices } = world(3);
  const allowed = items.gun.properties!.slots![0].filters.allowedItems;
  for (const id of allowed) {
    const got = optimize(items, "gun", { goal: "balanced", budget: 0, point: 0, optic: false, silencer: false, rounds: 0, pins: { "gun/x": id, "gun/z": "" } }, prices);
    if (got && "root" in got) assert.deepEqual([got.root.parts.x.id, got.root.parts.z], [id, undefined]);
  }
});

test("a ready-made gun is put together from its list of parts", () => {
  const part = (id: string, fits: [string, string[]][]) => ({ id, types: ["mods"], properties: { slots: fits.map(([nameId, allowedItems]) => ({ id: nameId, nameId, name: nameId, required: false, filters: { allowedItems } })) } }) as unknown as Item;
  const items = Object.fromEntries([part("gun", [["one", ["rail", "grip"]], ["two", ["rail"]]]), part("rail", [["top", ["sight"]]]), part("grip", []), part("sight", [])].map((i) => [i.id, i]));
  const preset = { containsItems: [{ item: "gun", count: 1 }, { item: "rail", count: 1 }, { item: "sight", count: 1 }, { item: "grip", count: 1 }] } as unknown as Item;
  assert.deepEqual(assemble(items, preset), { id: "gun", parts: { one: { id: "grip", parts: {} }, two: { id: "rail", parts: { top: { id: "sight", parts: {} } } } } });
});

test("ergonomics over 100 are traded for less recoil", () => {
  const { items, prices, every } = world(5);
  items.gun.properties!.ergonomics = 90;
  const got = optimize(items, "gun", { goal: "ergonomics", budget: 0, point: 0, optic: false, silencer: false, rounds: 0, pins: {} }, prices);
  assert.ok(got && "root" in got);
  const most = every.map((n) => stats(items, n)).sort((a, b) => b.ergonomics - a.ergonomics)[0], s = stats(items, got.root);
  assert.ok(most.ergonomics > 100 && s.ergonomics >= 100 && s.vertical <= most.vertical, JSON.stringify([most, s]));
});

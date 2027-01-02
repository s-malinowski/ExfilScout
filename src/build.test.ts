import assert from "node:assert/strict";
import test from "node:test";
import { assemble, audit, bill, clashes, curve, decode, encode, fulfil, match, missing, mounted, optimize, pricer, stats, swap, type Goal, type Need, type Node, type Order, type Prices, type Want } from "./build.ts";
import type { Item } from "./data.ts";
import type { Access } from "./logic.ts";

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
      const w: Want = { goal, budget, point, silencer, zoom: 0, rounds: 0, pins: {} };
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
    const got = optimize(items, "gun", { goal: "balanced", budget: 0, point: 0, zoom: 0, silencer: false, rounds: 0, pins: { "gun/x": id, "gun/z": "" } }, prices);
    if (got && "root" in got) assert.deepEqual([got.root.parts.x.id, got.root.parts.z], [id, undefined]);
  }
});

test("a ready-made gun is put together from its list of parts", () => {
  const part = (id: string, fits: [string, string[]][]) => ({ id, types: ["mods"], properties: { slots: fits.map(([nameId, allowedItems]) => ({ id: nameId, nameId, name: nameId, required: false, filters: { allowedItems } })) } }) as unknown as Item;
  const items = Object.fromEntries([part("gun", [["one", ["rail", "grip"]], ["two", ["rail"]]]), part("rail", [["top", ["sight"]]]), part("grip", []), part("sight", [])].map((i) => [i.id, i]));
  const preset = { containsItems: [{ item: "gun", count: 1 }, { item: "rail", count: 1 }, { item: "sight", count: 1 }, { item: "grip", count: 1 }] } as unknown as Item;
  assert.deepEqual(assemble(items, preset), { id: "gun", parts: { one: { id: "grip", parts: {} }, two: { id: "rail", parts: { top: { id: "sight", parts: {} } } } } });
});

test("a build survives the trip through its code, and a broken code is turned down", () => {
  const { items, every } = world(3), hex = (id: string) => [...id].map((c) => c.charCodeAt(0).toString(16)).join("").padEnd(24, "0");
  const named = JSON.parse(JSON.stringify(items).replace(/"(gun|own|mid\d|leaf\d)"/g, (_, id: string) => `"${hex(id)}"`)) as typeof items;
  for (const n of every.slice(0, 200)) {
    const root = JSON.parse(JSON.stringify(n).replace(/"id":"(\w+)"/g, (_, id: string) => `"id":"${hex(id)}"`)) as Node, code = encode(named, root);
    assert.deepEqual(decode(named, `  ${code}\n`), root);
    assert.equal(decode(named, code.slice(0, -1)), undefined);
    assert.equal(decode(named, code + "A"), undefined);
  }
  assert.deepEqual([decode(named, ""), decode(named, "M4A1"), decode(named, "EXF-!!!!")], [undefined, undefined, undefined]);
});

test("ergonomics over 100 are traded for less recoil", () => {
  const { items, prices, every } = world(5);
  items.gun.properties!.ergonomics = 90;
  const got = optimize(items, "gun", { goal: "ergonomics", budget: 0, point: 0, zoom: 0, silencer: false, rounds: 0, pins: {} }, prices);
  assert.ok(got && "root" in got);
  const most = every.map((n) => stats(items, n)).sort((a, b) => b.ergonomics - a.ergonomics)[0], s = stats(items, got.root);
  assert.ok(most.ergonomics > 100 && s.ergonomics >= 100 && s.vertical <= most.vertical, JSON.stringify([most, s]));
});

test("a gun is found by what it has to do", () => {
  const item = (id: string, types: string[], properties: object, price?: number) => ({ id, name: id, types, weight: 1, categories: [], conflictingItems: [], buyFromTrader: price ? [{ trader: "t", price, priceRUB: price, minTraderLevel: 1 }] : [], properties }) as unknown as Item;
  const slot = (nameId: string, allowedItems: string[]) => ({ id: nameId, nameId, name: nameId, required: false, filters: { allowedItems } });
  const items = Object.fromEntries([
    item("rifle", ["gun"], { propertiesType: "ItemPropertiesWeapon", caliber: "c", fireModes: ["single", "fullauto"], allowedAmmo: ["weak", "good", "dear"], ergonomics: 50, recoilVertical: 100, recoilHorizontal: 200, slots: [slot("mod_magazine", ["small", "big"]), slot("mod_scope", ["dot", "far"])] }, 50000),
    item("small", ["mods"], { propertiesType: "ItemPropertiesMagazine", capacity: 10 }, 100), item("big", ["mods"], { propertiesType: "ItemPropertiesMagazine", capacity: 30 }, 900),
    item("dot", ["mods"], { propertiesType: "ItemPropertiesScope", zoomLevels: [[1]] }, 5000), item("far", ["mods"], { propertiesType: "ItemPropertiesScope", zoomLevels: [[1], [2, 8]] }, 30000),
    item("found", ["gun"], { propertiesType: "ItemPropertiesWeapon", caliber: "c", allowedAmmo: ["good"], ergonomics: 50, recoilVertical: 100, recoilHorizontal: 200, slots: [{ ...slot("mod_barrel", ["unsold"]), required: true }] }), item("unsold", ["mods"], {}),
    item("weak", ["ammo"], { penetrationPower: 35 }, 50), item("good", ["ammo"], { penetrationPower: 40 }, 400), item("dear", ["ammo"], { penetrationPower: 55 }),
  ].map((i) => [i.id, i]));
  const a = { game: { items, barters: [], flea: { minPlayerLevel: 99 } }, docs: {}, status: {} } as unknown as Access;
  const ask = (n: Partial<Need>) => { const m = match(a, items.rifle, { armor: 0, auto: false, zoom: 0, silencer: false, rounds: 0, kind: "", caliber: "", budget: 0, any: false, ...n }, pricer(a, !!n.any)); return m && [m.bill.total, m.round?.id]; };
  assert.deepEqual([ask({}), ask({ armor: 4, auto: true, zoom: 8, rounds: 30 }), ask({ zoom: 1 }), ask({ armor: 5 }), ask({ armor: 5, any: true }), ask({ zoom: 9 }), ask({ silencer: true }), ask({ rounds: 60 }), ask({ budget: 50000 }), ask({ caliber: "x" })],
    [[50100, undefined], [80900, "good"], [55100, undefined], undefined, [50100, "dear"], undefined, undefined, undefined, undefined, undefined]);
  const nobody = (any: boolean) => match(a, items.found, { armor: 4, auto: false, zoom: 0, silencer: false, rounds: 0, kind: "", caliber: "c", budget: 0, any }, pricer(a, any));
  assert.deepEqual([nobody(false), nobody(true)?.root.parts.mod_barrel.id, nobody(true)?.bill.unsold, nobody(true)?.bill.total], [undefined, "unsold", 1, 0]);
});

test("a sight does not count in the numbers, and the one asked for is mounted", () => {
  const slot = (nameId: string, allowedItems: string[]) => ({ id: nameId, nameId, name: nameId, required: false, filters: { allowedItems } });
  const item = (id: string, categories: string[], properties: object) => ({ id, name: id, types: ["mods"], weight: 1, categories, properties }) as unknown as Item;
  const items = Object.fromEntries([
    item("gun", [], { ergonomics: 50, recoilVertical: 100, recoilHorizontal: 200, slots: [slot("mod_scope", ["ring", "dot"]), slot("mod_stock", ["stock"])] }), item("stock", [], { ergonomics: 5, recoilModifier: -0.1 }),
    item("ring", ["55818b224bdc2dde698b456f"], { ergonomics: -2, slots: [slot("mod_scope", ["far", "unsold"])] }), item("dot", [], { propertiesType: "ItemPropertiesScope", ergonomics: -1 }),
    item("far", [], { propertiesType: "ItemPropertiesScope", ergonomics: -9, recoilModifier: -0.2, zoomLevels: [[8]], slots: [slot("mod_tactical", ["eyecup"])] }), item("eyecup", ["5a74651486f7744e73386dd1"], { ergonomics: 30 }), item("unsold", [], { propertiesType: "ItemPropertiesScope", ergonomics: -3 }),
  ].map((i) => [i.id, i]));
  const prices: Prices = { of: (id) => ({ cost: id === "unsold" ? 0 : 1000, via: id === "unsold" ? "none" : "trader" }), starts: [{ source: { cost: 1000, via: "trader" }, free: [] }] };
  const find = (w: Partial<Want>) => { const f = optimize(items, "gun", { goal: "balanced", budget: 0, point: 0, zoom: 0, silencer: false, rounds: 0, pins: {}, ...w }, prices); return f && "root" in f ? f.root : undefined; };
  const on = (w: Partial<Want>) => { const f = find(w); return f && mounted(f).map((n) => n.id).sort().join(); };
  assert.deepEqual([on({}), on({ zoom: 1 }), on({ sight: "far" }), on({ sight: "unsold" }), on({ sight: "far", goal: "price" }), on({ sight: "far", pins: { "gun/mod_scope": "dot" } })], ["stock", "dot,stock", "far,ring,stock", "ring,stock,unsold", "far,ring", undefined]);
  const s = stats(items, find({ sight: "far" })!), all = stats(items, find({ sight: "far" })!, true);
  const cup = swap(items, find({ sight: "far" })!, ["mod_scope", "mod_scope", "mod_tactical"], "eyecup");
  assert.deepEqual([stats(items, cup).ergonomics, stats(items, cup, true).ergonomics], [55, 74]);
  assert.deepEqual([s.ergonomics, Math.round(s.vertical), s.weight, all.ergonomics, Math.round(all.vertical)], [55, 90, 4, 44, 70]);
});

test("the curve only shows builds that give more for more money, from the cheapest to the best", () => {
  let long = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { items, prices, every } = world(seed), w: Want = { goal: "balanced", budget: 30000, point: 0, zoom: 0, silencer: false, rounds: 0, pins: {} };
    const steps = [...curve(items, "gun", w, prices, [500, 1500, 5000, 0])].at(-1);
    if (!every.length) { assert.equal(steps, undefined); continue; }
    const gains = every.map((n) => { const s = stats(items, n); return Math.min(100, s.ergonomics) - s.vertical; });
    assert.equal(steps![0].cost, Math.min(...every.map((n) => bill(prices, n).total)));
    assert.ok(steps!.every((s, n) => !n || (s.cost > steps![n - 1].cost && s.gain > steps![n - 1].gain)), `seed ${seed}`);
    const last = stats(items, steps!.at(-1)!.root);
    assert.ok(Math.min(100, last.ergonomics) - last.vertical >= Math.max(...gains) - 0.1, `seed ${seed}`);
    long += Number(steps!.length > 2);
  }
  assert.ok(long > 10, String(long));
});

test("a gun for a task meets every demand and costs what the cheapest such gun does", () => {
  let built = 0, extra = 0, lost = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const { items, prices, every } = world(seed);
    for (const parts of [[], ["leaf2"]]) for (const [ergonomics, recoil, weight] of [[5, 290, 9], [15, 270, 4], [0, 300, 3]]) {
      const o: Order = { parts, kinds: seed % 2 ? ["550aa4cd4bdc2dd8348b456c"] : [], attributes: { durability: { value: 60, compareMethod: ">=" }, ergonomics: { value: ergonomics, compareMethod: ">=" }, recoil: { value: recoil, compareMethod: "<=" }, weight: { value: weight, compareMethod: "<=" } } };
      const fine = (n: Node) => { const a = audit(items, n, o); return [...a.parts, ...a.kinds, ...a.attributes].every((x) => x.ok); };
      const least = Math.min(...every.filter(fine).map((n) => bill(prices, n).total)), got = fulfil(items, "gun", o, {}, prices);
      if (!got) { lost += Number(least < Infinity); continue; }
      assert.deepEqual([fine(got.root), clashes(items, got.root), missing(items, got.root)], [true, [], []]);
      assert.ok(got.bound <= least + 1 && least <= got.bill.total + 1e-6, `seed ${seed}: ${got.bound} ${least} ${got.bill.total}`);
      built++, extra += got.bill.total / least - 1;
    }
  }
  assert.ok(built > 100 && lost <= built / 50 && extra / built < 0.02, `${built} ${lost} ${extra / built}`);
});

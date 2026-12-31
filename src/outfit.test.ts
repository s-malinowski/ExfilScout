import assert from "node:assert/strict";
import test from "node:test";
import type { Item } from "./data.ts";
import { covers, looks, missing, outfit, together, top } from "./outfit.ts";
import type { Source } from "./logic.ts";

const item = (id: string, properties: object, extra: object = {}) => ({ id, name: id, weight: 1, types: [], categories: [], properties, ...extra }) as unknown as Item;
const items = Object.fromEntries([
  item("vest", { propertiesType: "ItemPropertiesArmor", class: 6, zones: ["Armor Zone Plate_Granit_SAPI_chest"], armorSlots: [{ nameId: "Front_plate", allowedPlates: ["p4", "p5"] }, { nameId: "Back_plate", allowedPlates: ["p4", "p5"] }, { nameId: "Soft_armor_front", class: 3 }] }),
  item("p4", { class: 4 }, { weight: 2 }), item("p5", { class: 5 }, { weight: 3 }), item("kit", {}, { containsItems: [{ item: "vest", count: 1 }, { item: "p5", count: 2 }] }), item("paca", { propertiesType: "ItemPropertiesArmor", class: 2, zones: ["Collider Type RibcageUp", "Collider Type NeckFront"] }),
].map((i) => [i.id, i]));
const at = (prices: Record<string, number>) => (id: string): Source => (prices[id] ? { cost: prices[id], via: "trader" } : { cost: 0, via: "none" });

test("armor is priced with the plates it needs, or as a set when that is cheaper", () => {
  const price = (want: number, of: ReturnType<typeof at>) => { const o = outfit(items, items.vest, [items.kit], want, of); return o && [o.cost, o.class, o.weight, o.buy.length]; };
  assert.deepEqual(price(4, at({ vest: 10, p4: 5, p5: 50, kit: 60 })), [20, 4, 5, 3]);
  assert.deepEqual(price(5, at({ vest: 10, p4: 5, p5: 50, kit: 60 })), [60, 5, 7, 1]);
  assert.deepEqual([price(5, at({ vest: 10, p4: 5 })), price(4, at({ p4: 5 })), price(6, at({ vest: 10, p4: 5, p5: 50, kit: 60 })), top(items, items.vest)], [undefined, undefined, undefined, 5]);
  const found = (want: number, of: ReturnType<typeof at>) => { const o = outfit(items, items.vest, [items.kit], want, of, true)!; return [o.class, o.weight, missing(o).map((b) => b.id)]; };
  assert.deepEqual([found(5, at({ vest: 10, p4: 5 })), found(4, at({ p4: 5 })), found(0, at({}))], [[5, 7, ["p5", "p5"]], [4, 5, ["vest"]], [4, 5, ["vest", "p4", "p4"]]], "what nobody sells still has the class asked for and the weight of its plates");
  assert.deepEqual([outfit(items, items.paca, [], 0, at({ paca: 7 }))?.cost, outfit(items, items.paca, [], 3, at({ paca: 7 }))], [7, undefined]);
  assert.deepEqual([covers(items.vest), covers(items.paca)], [["Chest"], ["Chest", "Neck"]]);
});

test("a helmet and a headset clash whichever of the two says so, and colors count as one thing", () => {
  const helmet = item("helmet", { propertiesType: "ItemPropertiesHelmet" }, { conflictingItems: ["b"] }), shut = item("shut", { propertiesType: "ItemPropertiesHelmet", blocksHeadset: true });
  const a = item("a", { propertiesType: "ItemPropertiesHeadphone" }, { name: "Set (Black)" }), b = item("b", { propertiesType: "ItemPropertiesHeadphone" }, { name: "Set (Tan)" }), c = item("c", { propertiesType: "ItemPropertiesHeadphone" }, { conflictingItems: ["helmet"] });
  assert.deepEqual([a, b, c].map((h) => [together(helmet, h), together(h, helmet), together(shut, h)]), [[true, true, false], [false, false, false], [false, false, false]]);
  assert.deepEqual(looks([a, b, c]).map((l) => l.length), [2, 1]);
});

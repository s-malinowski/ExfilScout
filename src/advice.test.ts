import assert from "node:assert/strict";
import test from "node:test";
import { advise } from "./advice.ts";
import { sale } from "./logic.ts";

const item = (id: string, flea: number, more: object = {}) => ({ id, name: id, shortName: id, basePrice: flea || 100, width: 1, height: 1, types: flea ? [] : ["noFlea"], avg24hPrice: flea, buyFromTrader: [], sellToTrader: [], ...more });
const task = (name: string, objectives: object[], more: object = {}) => ({ id: name === "Far" ? "far" : "t", name, minPlayerLevel: 1, factionName: "Any", taskRequirements: [], neededKeys: [], objectives, ...more });
const give = (id: string, items: string[], fir = false) => ({ id, type: "giveItem", items, count: 2, foundInRaid: fir });
const world = () => ({
  items: Object.fromEntries([item("bolts", 1000), item("fuel", 9000, { width: 2 }), item("lamp", 50000), item("rare", 0, { sellToTrader: [{ trader: "p", priceRUB: 700 }] }), item("key", 20000, { types: ["keys"] }), item("junk", 0)].map((i) => [i.id, i])),
  tasks: {} as Record<string, unknown>, traders: { p: { name: "Prapor" } }, barters: [] as object[], crafts: [] as object[],
  stations: { s: { id: "s", name: "Workbench", levels: [{ level: 1, itemRequirements: [] }, { level: 2, itemRequirements: [{ item: "fuel", count: 3 }] }, { level: 3, itemRequirements: [{ item: "bolts", count: 9 }] }] } },
  flea: { sellOfferFeeRate: 0.05, sellRequirementFeeRate: 0.05, minPlayerLevel: 15 },
});
const ask = (g: ReturnType<typeof world>, id: string, status: Record<string, string> = {}, docs: object = {}, mates: string[] = []) => advise({ game: g, status, docs: { level: 20, hideout: { s: 1 }, ...docs } } as any, g.items[id] as any, mates);

test("what an accepted task or the next station level needs is kept", () => {
  const g = world();
  g.tasks.t = task("Supplies", [give("o", ["lamp"], true)]);
  const a = ask(g, "lamp", { t: "active" });
  assert.deepEqual([a.verdict, a.reasons], ["KEEP", ["Needed now: 2 for Supplies", "Must be found in raid"]]);
  assert.deepEqual(ask(g, "fuel").reasons, ["Needed now: 3 for Workbench 2"]);
  assert.equal(ask(g, "fuel", {}, { hideout: { s: 2 } }).verdict, "SELL");
});

test("things for later are kept only when they are near or cannot be bought again", () => {
  const g = world();
  g.tasks.far = task("Far", [give("o", ["lamp", "rare"])]);
  assert.equal(ask(g, "lamp", { far: "locked" }).verdict, "SELL", "a lamp can be bought again");
  assert.match(ask(g, "lamp", { far: "locked" }).reasons[1], /Needed later for Far, but you can buy it again/);
  assert.equal(ask(g, "lamp", { far: "available" }).verdict, "KEEP");
  assert.equal(ask(g, "rare", { far: "locked" }).verdict, "KEEP", "no trader and no flea offer has it");
  g.tasks.far = task("Far", [give("o", ["lamp"], true)]);
  assert.equal(ask(g, "lamp", { far: "locked" }).verdict, "KEEP", "a bought one would not count");
  assert.equal(ask(g, "lamp", { far: "complete" }).verdict, "SELL");
});

test("squad needs and keys count", () => {
  const g = world();
  assert.deepEqual(ask(g, "junk", {}, {}, ["Ola"]).reasons, ["Ola needs this"]);
  g.tasks.t = task("Room", [{ id: "o", type: "visit", requiredKeys: [["key"]] }]);
  assert.deepEqual([ask(g, "key", { t: "active" }).verdict, ask(g, "key", { t: "active" }, { owned: { key: 1 } }).verdict], ["KEEP", "SELL"]);
});

test("a craft or barter wins when it brings more than selling after the fee", () => {
  const g = world();
  g.crafts = [{ id: "c", station: "s", level: 1, duration: 60, requiredItems: [{ item: "bolts", count: 2 }, { item: "fuel", count: 1 }], productItem: { item: "lamp", count: 1 } }];
  const a = ask(g, "bolts");
  // A lamp brings 45,000 after the fee; the fuel costs 9,000 and two bolts share the rest.
  assert.deepEqual([a.verdict, a.use], ["USE", { kind: "craft", what: "lamp", where: "Workbench 1", takes: 2, worth: 18000 }]);
  assert.equal(ask(g, "bolts", {}, { hideout: {} }).verdict, "SELL", "the station is not built");
  g.crafts = [];
  g.barters = [{ id: "b", trader: "p", minTraderLevel: 2, requiredItems: [{ item: "bolts", count: 5 }], offeredItem: { item: "lamp", count: 1 } }];
  assert.deepEqual([ask(g, "bolts").verdict, ask(g, "bolts", {}, { traders: { p: 2 } }).use?.worth], ["SELL", 9000]);
});

test("the price counts the fee, the space it takes and who may use the flea market", () => {
  const g = world(), a = ask(g, "fuel", {}, { hideout: { s: 3 } });
  assert.deepEqual([a.sale.via, a.sale.fee, a.sale.net, a.slot], ["flea", 900, 8100, 4050]);
  assert.equal(sale({ game: g, docs: { level: 5 }, status: {} } as any, g.items.fuel as any).via, "none");
  assert.deepEqual(ask(g, "rare").reasons, ["Prapor pays the most: 700 ₽"]);
  assert.deepEqual(ask(g, "junk").reasons, ["Nobody buys it right now"]);
});

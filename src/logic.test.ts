import assert from "node:assert/strict";
import test from "node:test";
import { fillSides } from "./data.ts";
import { addSeason, SEASON } from "./season.ts";
import { bartersWith, chain, fleaFee, inferred, needs, profits, statuses, toll } from "./logic.ts";

const task = (id: string, reqs: [string, string[]][] = [], extra = {}) =>
  ({ id, name: id, minPlayerLevel: 1, factionName: "Any", taskRequirements: reqs.map(([task, status]) => ({ task, status })), objectives: [], ...extra }) as any;
const tasks = Object.fromEntries(
  [task("a"), task("b", [["a", ["complete"]]]), task("c", [["b", ["complete"]]]), task("d", [["a", ["active"]]]), task("e", [["b", ["failed"]]]), task("f", [], { minPlayerLevel: 9 })].map((t) => [t.id, t]),
);
const q = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, state]) => [k, { state, at: "" }]));

test("statuses follow prerequisites and never cascade", () => {
  assert.deepEqual(statuses(tasks, {}, {}), { a: "available", b: "locked", c: "locked", d: "locked", e: "locked", f: "locked" });
  const s = statuses(tasks, q({ c: "active" }), {});
  assert.deepEqual([s.a, s.b, s.c, s.d], ["complete", "complete", "active", "available"]);
  assert.equal(statuses(tasks, q({ b: "failed" }), {}).e, "available");
  assert.equal(statuses(tasks, q({ a: "locked" }), {}).b, "locked");
  const gated = { t: task("t", [], { traderRequirements: [{ trader: "p", requirementType: "level", compareMethod: ">=", value: 2 }] }), u: task("u", [], { otherRequirements: [{ type: "globalVariable" }] }) };
  assert.deepEqual(statuses(gated, {}, {}), { t: "locked", u: "unsure" });
  assert.equal(statuses(gated, {}, { traders: { p: 2 } }).t, "available");
  assert.deepEqual(chain(tasks, "c"), ["b", "a"]);
});

test("level and faction come from accepted tasks unless set higher by hand", () => {
  const all = { a: task("a", [], { minPlayerLevel: 12 }), b: task("b", [], { factionName: "Bear" }) };
  assert.deepEqual(inferred(all, q({ a: "active", b: "complete", gone: "active" }), {}), { level: 12, faction: "BEAR" });
  assert.deepEqual(inferred(all, q({ a: "active" }), { level: 20, faction: "USEC" }), { level: 20, faction: "USEC" });
});

test("needs do not count find and hand-over twice", () => {
  const t = task("t", [], { objectives: [{ id: "o1", type: "findItem", items: ["x"], count: 3 }, { id: "o2", type: "giveItem", items: ["x"], count: 3, foundInRaid: true }] });
  const stations = { s: { id: "s", levels: [{ level: 1, itemRequirements: [{ item: "y", count: 2 }] }, { level: 2, itemRequirements: [{ item: "y", count: 5 }] }] } };
  const n = needs({ tasks: { t }, stations } as any, { t: "active" }, { hideout: { s: 1 }, counts: { o2: 1 } });
  assert.deepEqual(n.map((x) => [x.key, x.left, x.fir]), [["o2", 2, true], ["s:2:y", 5, false]]);
});

test("craft profit charges consumed items, not tools, and picks the cheaper source", () => {
  const item = (id: string, flea: number, buy: any[] = [], sell = 0) => ({ id, basePrice: 1000, types: [], avg24hPrice: flea, buyFromTrader: buy, sellToTrader: sell ? [{ trader: "p", priceRUB: sell }] : [] });
  const items = { in: item("in", 500, [{ trader: "p", priceRUB: 300, minTraderLevel: 2 }]), tool: item("tool", 9999), out: item("out", 0, [], 2000) };
  const game = { items, barters: [], flea: { sellOfferFeeRate: 0.05, sellRequirementFeeRate: 0.05, minPlayerLevel: 15 }, crafts: [{ id: "c", station: "s", level: 1, duration: 7200, requiredItems: [{ item: "in", count: 2 }, { item: "tool", count: 1, attributes: { tool: true } }], productItem: { item: "out", count: 1 } }] } as any;
  const run = (docs: any) => profits({ game, docs, status: {} })[0];
  assert.deepEqual([run({ level: 20 }).profit, run({ level: 20, traders: { p: 2 } }).profit], [1000, 1400]);
  assert.equal(run({ level: 20 }).perHour, 500);
  assert.equal(run({ level: 1 }).priced, false, "no flea access and no trader level means no known cost");
});

test("crafts without a known price rank below priced ones", () => {
  const item = (id: string, buy: number, sell: number) => ({ id, basePrice: 1, types: ["noFlea"], buyFromTrader: buy ? [{ trader: "p", priceRUB: buy }] : [], sellToTrader: sell ? [{ trader: "p", priceRUB: sell }] : [] });
  const craft = (id: string, input: string) => ({ id, station: "s", level: 1, duration: 3600, requiredItems: [{ item: input, count: 1 }], productItem: { item: "out", count: 1 } });
  const game = { items: { known: item("known", 900, 0), unknown: item("unknown", 0, 0), out: item("out", 0, 1000) }, barters: [], flea: { minPlayerLevel: 15 }, crafts: [craft("u", "unknown"), craft("k", "known")] } as any;
  assert.deepEqual(profits({ game, docs: {}, status: {} }).map((p) => p.craft.id), ["k", "u"]);
});

test("flea fee is lowest near the base price", () => {
  const f = { sellOfferFeeRate: 0.05, sellRequirementFeeRate: 0.05, minPlayerLevel: 15 };
  assert.equal(fleaFee(1000, 1000, 1, f), 100);
  assert.ok(fleaFee(1000, 5000, 1, f) > 500);
});

test("extracts get their side from the basic map and name what they need", () => {
  const maps = [{ extracts: [{ id: "1", name: "Gate", faction: "pmc" }] }, { extracts: [{ id: "9", name: "Gate" }, { id: "2", name: "New" }] }] as any;
  fillSides(maps);
  assert.deepEqual(maps[1].extracts.map((e: any) => e.faction), ["pmc", "shared"]);
  const items = { eur: { name: "Euros", shortName: "EUR" }, note: { name: "Note", shortName: "Code" } } as any;
  assert.deepEqual(toll({ transferItem: { item: "eur", count: 150 } } as any, items), { full: "needs 150 × Euros", short: "150 EUR" });
  assert.equal(toll({ transferItem: { item: "note", count: 1 } } as any, items)?.full, "needs Note");
  assert.equal(toll({} as any, items), undefined);
});

test("barters that can be made now come first", () => {
  const b = (id: string, level: number, item = "x") => ({ id, trader: "p", minTraderLevel: level, requiredItems: [{ item, count: 2 }, { item, count: 1 }], offeredItem: { item: "o", count: 1 } });
  const found = bartersWith({ game: { barters: [b("far", 4), b("other", 1, "y"), b("near", 1)] }, docs: {}, status: {} } as any, "x");
  assert.deepEqual(found.map((f) => [f.barter.id, f.count, f.open]), [["near", 3, true], ["far", 3, false]]);
});

test("season tasks fill gaps but never replace downloaded ones", () => {
  const [first, , cable] = SEASON;
  const all: any = { [first.id]: { ...first, name: "from tarkov.dev" } };
  addSeason(all);
  assert.equal(all[first.id].name, "from tarkov.dev");
  assert.equal(all[cable.id].objectives.length, 4);
  const s = statuses(all, q({ [cable.id]: "active" }), {});
  assert.deepEqual([s[cable.id], s[SEASON[1].id]], ["active", "complete"]);
});

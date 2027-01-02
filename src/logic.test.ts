import assert from "node:assert/strict";
import test from "node:test";
import { dropBuried, fillSides } from "./data.ts";
import { addSeason, SEASON, seasonFlea } from "./season.ts";
import { has, gunsNamed, roundNamed, ammoOf, bartersWith, bleeding, bleeds, buying, calibers, chain, damage, finished, fleaFee, inferred, keyring, needs, packing, profits, raidSignal, restocks, sites, statuses, steady, stops, survival, SWITCHED, toll, trips, ways } from "./logic.ts";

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

test("needs do not count find and hand-over twice, also when the items come in another order", () => {
  const t = task("t", [], { objectives: [{ id: "o1", type: "findItem", items: ["x", "z"], count: 3 }, { id: "o2", type: "giveItem", items: ["z", "x"], count: 3, foundInRaid: true }] });
  const stations = { s: { id: "s", levels: [{ level: 1, itemRequirements: [{ item: "y", count: 2 }] }, { level: 2, itemRequirements: [{ item: "y", count: 5 }] }] } };
  const n = needs({ tasks: { t }, stations } as any, { t: "active" }, { hideout: { s: 1 }, counts: { o2: 1 } });
  assert.deepEqual(n.map((x) => [x.key, x.left, x.fir]), [["o2", 2, true], ["s:2:y", 5, false]]);
  const k = needs({ tasks: { t: { ...t, kappaRequired: true } }, stations } as any, { t: "locked" }, { hideout: { s: 1 } });
  assert.deepEqual([...new Set(k.map((x) => `${x.source} ${x.kappa}`))], ["quest true", "hideout false"]);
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
  assert.ok(SWITCHED.has("ZB-1013") && !SWITCHED.has("Trailer Park"));
});

test("barters that can be made now come first", () => {
  const b = (id: string, level: number, item = "x") => ({ id, trader: "p", minTraderLevel: level, requiredItems: [{ item, count: 2 }, { item, count: 1 }], offeredItem: { item: "o", count: 1 } });
  const found = bartersWith({ game: { barters: [b("far", 4), b("other", 1, "y"), b("near", 1)] }, docs: {}, status: {} } as any, "x");
  assert.deepEqual(found.map((f) => [f.barter.id, f.count, f.open]), [["near", 3, true], ["far", 3, false]]);
});

test("the season market opens by itself once players sell, with euros turned into rubles", () => {
  const market = (sold: number) => Object.fromEntries([["569668774bdc2da2298b4568", { types: ["noFlea"], buyFromTrader: [{ priceRUB: 186, currency: "RUB" }] }], ...Array.from({ length: 20 }, (_, n) => [`i${n}`, { types: [], avg24hPrice: n < sold ? 50 : 100, lastLowPrice: 40, changeLast48hPercent: 3, buyFromTrader: [{ priceRUB: 18600, currency: "RUB" }] }])]) as any;
  const shut = market(1), open = market(5);
  assert.deepEqual([seasonFlea(shut), shut.i0.avg24hPrice, shut.i9.lastLowPrice, shut.i0.changeLast48hPercent], [false, null, null, null]);
  assert.deepEqual([seasonFlea(open), open.i0.avg24hPrice, open.i9.lastLowPrice, open.i0.changeLast48hPercent], [true, 9300, 7440, 3]);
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

test("the packing list has only what this map still needs", () => {
  const tasks = {
    a: task("a", [], { objectives: [{ id: "a1", type: "mark", markerItem: "ms", count: 1, maps: ["m"] }, { id: "a2", type: "mark", markerItem: "ms", count: 1, maps: ["m"], requiredKeys: [["k1", "k2"]] }, { id: "a3", type: "plantItem", items: ["wifi"], count: 3, maps: ["other"] }] }),
    b: task("b", [], { objectives: [{ id: "b1", type: "plantItem", items: ["wifi"], count: 3, maps: ["m"] }, { id: "b2", type: "shoot", description: "with an M4", usingWeapon: ["m4"], maps: [] }] }),
    hidden: task("hidden", [], { objectives: [{ id: "h", type: "plantItem", items: ["gold"], count: 1, maps: ["m"] }] }),
    later: task("later", [], { objectives: [{ id: "l", type: "plantItem", items: ["gold"], count: 1, maps: ["m"] }] }),
  };
  const docs = { counts: { b1: 1 }, hiddenTasks: ["hidden"] };
  assert.deepEqual(packing(tasks, { a: "active", b: "active", hidden: "active", later: "available" }, docs, "m"), {
    items: [{ item: ["ms"], count: 2, tasks: ["a"] }, { item: ["wifi"], count: 2, tasks: ["b"] }],
    keys: [{ item: ["k1", "k2"], tasks: ["a"] }], gear: [{ text: "with an M4", task: "b" }],
  });
});

test("rounds are grouped by caliber and packs show the round inside", () => {
  const round = (id: string, name: string, caliber: string, penetrationPower: number, more = {}) => ({ id, name, types: ["ammo"], properties: { caliber, penetrationPower, damage: 50, ammoType: "bullet", ...more } });
  const items = Object.fromEntries([round("a", "5.56x45mm M855", "C556", 31), round("b", "5.56x45mm SSA AP", "C556", 57), round("c", "12/70 flechette", "C12", 31, { projectileCount: 8 }), round("d", "40mm VOG", "C40", 1, { ammoType: "grenade" }),
    { id: "box", name: "pack", types: ["ammoBox"], containsItems: [{ item: "a", count: 50 }] }].map((i) => [i.id, i])) as any;
  assert.deepEqual(calibers(items).map((c) => [c.name, c.rounds.map((r) => r.id)]), [["5.56x45mm", ["b", "a"]], ["12/70", ["c"]]]);
  assert.equal(ammoOf(items, items.box)?.id, "a");
  assert.equal(damage(items.c), "8 × 50");
  const hp = round("hp", "HP", "C", 9, { lightBleedModifier: 0.15, heavyBleedModifier: 0 }) as any;
  assert.deepEqual(bleeds(hp), ["+15%", "0%"]);
  assert.ok(bleeding(hp) && !bleeding(items.a));
  const shop = { ...hp, types: ["ammo", "noFlea"], buyFromTrader: [{ trader: "t", minTraderLevel: 3, priceRUB: 5 }, { trader: "t", minTraderLevel: 2, priceRUB: 9 }] };
  const as = (level: number) => buying({ game: { flea: { minPlayerLevel: 15 } }, docs: { traders: { t: level } }, status: {} } as any, shop);
  assert.deepEqual([as(1).now, as(2).now, as(2).offer?.priceRUB, as(3).offer?.priceRUB], [false, true, 9, 5]);
});

test("an ended craft is announced once and forgotten when it is collected", () => {
  const a = { id: "a", end: 10 }, b = { id: "b", end: 30 };
  assert.deepEqual(finished([a, b], [], 20), { fresh: [a], done: ["a"] });
  assert.deepEqual(finished([a, b], ["a"], 20).fresh, []);
  assert.deepEqual(finished([b], ["a"], 40), { fresh: [b], done: ["b"] });
});

test("ammo search takes calibers and guns", () => {
  const round = (id: string, name: string) => ({ id, name, shortName: id, types: ["ammo"], properties: { caliber: id } }) as unknown as Item;
  const gun = (name: string, shortName: string, ammo: string[]) => ({ id: name, name, shortName, types: ["gun"], properties: { allowedAmmo: ammo } }) as unknown as Item;
  const all = Object.fromEntries([gun("Colt M4A1 5.56x45 assault rifle", "M4A1", ["a"]), gun("Kalashnikov AK-74N 5.45x39 assault rifle", "AK-74N", ["b"]), gun("HK MP5 9x19 submachine gun", "MP5", ["c"]), gun("HK 417A2 7.62x51 marksman rifle", "HK 417A2", ["d"])].map((g) => [g.id, g]));
  const found = (q: string) => gunsNamed(all, q).map((g) => g.shortName);
  assert.deepEqual([found("m4"), found("ak 74"), found("ak74n"), found("AK-74"), found("5.45"), found(""), found("zzz")], [["M4A1"], ["AK-74N"], ["AK-74N"], ["AK-74N"], ["AK-74N"], [], []]);
  assert.deepEqual(["hk417", "HK 417", "hk-417", "417", "hk mp5", "hkmp5", "k417"].map(found), [["HK 417A2"], ["HK 417A2"], ["HK 417A2"], ["HK 417A2"], ["MP5"], ["MP5"], []]);
  assert.ok(has("AR-15 HK 417 handguard", "hk417") && has("GP-25", "gp25") && has("anything", " ") && !has("HK 416", "hk417"));
  const m995 = round("a", "5.56x45mm M995");
  assert.deepEqual(["556", "5.56 m995", "5.56x45", "7.62", ""].map((q) => roundNamed(m995, "5.56x45mm", q)), [true, true, true, false, true]);
});

test("the way to an item lists the missing level and tasks, the nearest way first", () => {
  const list = Object.fromEntries([task("a"), task("b", [["a", ["complete"]]]), task("c", [["b", ["complete"]]])].map((t) => [t.id, t]));
  const game = { tasks: list, items: { gun: { types: [], avg24hPrice: 900, buyFromTrader: [{ trader: "t", priceRUB: 500, minTraderLevel: 4 }, { trader: "t", priceRUB: 700, minTraderLevel: 2, taskUnlock: "c" }] } }, flea: { minPlayerLevel: 15 },
    barters: [], crafts: [{ id: "x", station: "bench", level: 1, productItem: { item: "gun", count: 1 } }] } as any;
  const got = ways({ game, docs: { level: 20, traders: { t: 2 }, hideout: { bench: 0 } }, status: { a: "complete", b: "active", c: "locked" } }, "gun");
  assert.deepEqual(got.map((w) => [w.via, w.level, w.have, w.left]), [["flea", 15, 20, []], ["trader", 2, 2, ["b", "c"]], ["craft", 1, 0, []], ["trader", 4, 2, []]]);
});

test("maps are ranked by what can be done there in one raid", () => {
  const goal = (id: string, maps: string[], extra = {}) => ({ id, type: "visit", description: "", optional: false, maps, ...extra });
  const t = (id: string, objectives: object[], extra = {}) => task(id, [], { objectives, ...extra });
  const list = Object.fromEntries([
    t("one", [goal("1", ["day", "night"]), goal("2", [])]), t("two", [goal("3", ["day"]), goal("4", ["woods"])]), t("done", [goal("5", ["woods"]), goal("6", ["day"])]), t("any", [goal("7", ["day", "woods", "x", "y"])]),
    t("kills", [goal("8", [], { type: "shoot" })], { map: "woods" }), t("later", [goal("9", ["woods"])]),
  ].map((x) => [x.id, x]));
  const got = trips(list, { one: "active", two: "active", done: "active", any: "active", kills: "active", later: "locked" }, { counts: { 5: 1 } }, (m) => (m === "night" ? "day" : m));
  assert.deepEqual(got.map((x) => [x.maps, x.tasks.map((y) => y.id), x.whole.map((y) => y.id)]), [[["day", "night"], ["one", "two", "done"], ["one", "done"]], [["woods"], ["two", "kills"], ["kills"]]]);
});

test("the farm, the collector and starred traders say when they are ready", () => {
  const game = {
    stations: { f: { id: "f", normalizedName: "bitcoin-farm" }, w: { id: "w", normalizedName: "water-collector" } }, items: { x: { id: "x", normalizedName: "water-filter" } },
    crafts: [{ id: "c", station: "f", duration: 100, requiredItems: [] }, { id: "d", station: "w", duration: 100, requiredItems: [{ item: "x", count: 0.5 }] }],
    traders: { p: { id: "p", name: "Prapor", resetTime: new Date(9e6).toISOString() }, t: { id: "t", name: "Therapist", resetTime: new Date(9e6).toISOString() } },
  } as any, on = (docs: any) => stops(steady(game), docs).map((s) => [s.id, s.name, s.end]);
  assert.deepEqual(on({}), []);
  assert.deepEqual(on({ farm: { cards: 0, since: 5 } }), [], "no cards, no coins");
  assert.deepEqual(on({ farm: { cards: 1, since: 5 }, water: { filter: 100, since: 7 } }), [["farm:5", "Bitcoin farm is full", 300_005], ["water:7", "Water canister", 100_007]]);
  assert.deepEqual(on({ water: { filter: 25, since: 0 } }), [["water:0", "Water filter is used up", 50_000]]);
  assert.deepEqual(on({ water: { filter: 0, since: 0 } }), []);
  const shops = (now: number) => restocks(game, { offers: ["p:a", "p:b"] }, now).map((r) => r.name);
  assert.deepEqual([shops(8e6), shops(9e6), shops(9e6 + 3_600_000)], [["Prapor"], ["Prapor"], []]);
});

test("a raid is called out when found and when it starts, but not long after", () => {
  const found = "2026-12-30 21:43:39.133", ready = "2026-12-30 21:45:57.156", at = (t: string) => Date.parse(t.replace(" ", "T")) + 2000;
  assert.equal(raidSignal(found, undefined, at(found)), "Raid found");
  assert.equal(raidSignal(found, ready, at(ready)), "Raid starts");
  assert.equal(raidSignal(undefined, ready, at(ready)), "Raid starts", "offline raids are not found, they only start");
  assert.equal(raidSignal(found, undefined, at(ready)), undefined, "the app was opened while the raid was loading");
  assert.equal(raidSignal(undefined, undefined, at(ready)), undefined);
});

test("a key lists its doors once per map and only tasks still to do", () => {
  const key = (id: string, price: number) => ({ id, name: id, types: ["keys"], lastLowPrice: price, avg24hPrice: price });
  const lock = (k: string, x: number) => ({ id: `${k}${x}`, key: k, needsPower: false, position: { x, y: 0, z: 0 } });
  const game = {
    items: { k1: key("k1", 10), k2: key("k2", 90), k3: key("k3", 5), gun: { id: "gun", types: ["gun"] } },
    maps: { day: { normalizedName: "factory", locks: [lock("k1", 1), lock("k1", 50)] }, night: { normalizedName: "night-factory", locks: [lock("k1", 1)] } },
    tasks: { now: task("now", [], { neededKeys: [{ keys: ["k3"] }] }), done: task("done", [], { neededKeys: [{ keys: ["k2"] }] }), soon: task("soon", [], { neededKeys: [], objectives: [{ requiredKeys: [["k1", "k3"]] }] }) },
  } as any;
  const rings = keyring(game, { now: "active", done: "complete", soon: "locked" }, () => "factory");
  assert.deepEqual(rings.map((r) => [r.item.id, r.tasks.map((t) => t.id)]), [["k3", ["now", "soon"]], ["k1", ["soon"]], ["k2", []]]);
  assert.deepEqual(rings[1].places.map((p) => [p.map, p.at.length]), [["factory", 2]]);
});

test("survival counts only the raids that were marked", () => {
  const raids = ["a", "b", "c", "d"].map((raid_id) => ({ raid_id }));
  assert.deepEqual(survival(raids, { a: "survived", b: "survived", c: "died", gone: "died" }), { marked: 3, share: 2 / 3 });
  assert.deepEqual(survival(raids, {}), { marked: 0, share: 0 });
});

test("what a task asks for in one place is one mark, and its area comes along", () => {
  const square = [{ x: 0, y: 0, z: 0 }, { x: 9, y: 0, z: 0 }, { x: 9, y: 0, z: 9 }], zone = (x: number, y = 0, outline?: object[]) => ({ id: "z", map: "m", position: { x, y, z: 0 }, outline });
  const t = task("t", [], { objectives: [
    { id: "go", type: "visit", description: "Locate it", zones: [zone(5, 0, square)] }, { id: "put", type: "plantItem", description: "Stash it", zones: [zone(6)] },
    { id: "up", type: "visit", description: "Look upstairs", zones: [zone(5, 4)] }, { id: "off", type: "shoot", description: "Elsewhere", zones: [{ ...zone(5), map: "n" }] },
  ] });
  assert.deepEqual(sites(t, "m", {}).map((s) => [s.objective, s.type, s.text, s.areas]), [["go", "plantItem", "Locate it\nStash it", [square]], ["up", "visit", "Look upstairs", []]]);
  assert.deepEqual(sites(t, "m", { counts: { go: 1 } }).map((s) => s.objective), ["put", "up"]);
});

test("hazards buried under the whole map are dropped, the rest stay", () => {
  const at = (y: number) => ({ position: { x: 0, y, z: 0 } }), hazard = (id: string, top?: number) => ({ id, top });
  const hazards = [hazard("plane", -135), hazard("cellar mine", -12), hazard("campfire", 1), hazard("no height")];
  const map = { spawns: [at(2)], extracts: [{}], lootContainers: [at(-12.6)], lootLoose: [at(0)], hazards } as any;
  const bare = { spawns: [], extracts: [], lootContainers: [], lootLoose: [], hazards } as any;
  dropBuried([map, bare]);
  assert.deepEqual(map.hazards.map((h: any) => h.id), ["cellar mine", "campfire", "no height"]);
  assert.equal(bare.hazards.length, 4);
});

test("a season task gets the place tarkov.dev lacks, and keeps its own once it has one", () => {
  const id = "6afff81825e7cd0e1237ed7f", own = [{ map: "m", positions: [] }];
  const find = (extra: object) => {
    const all: any = { [id]: task(id, [], { objectives: [{ id: "f", type: "findQuestItem", maps: [], ...extra }] }) };
    addSeason(all);
    return all[id].objectives[0];
  };
  assert.deepEqual([find({}).maps.length, find({}).requiredKeys.length], [1, 1]);
  assert.equal(find({ possibleLocations: own }).possibleLocations, own);
});

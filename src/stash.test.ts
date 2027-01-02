import assert from "node:assert/strict";
import test from "node:test";
import { advise } from "./advice.ts";
import { matchGrid, type Word } from "./match.ts";
import { best, brief, judge } from "./stash.ts";

const item = (name: string, shortName: string, price: number, types = ["barter"], width = 1, height = 1) => ({ id: name, name, shortName, width, height, types, categories: [], basePrice: price, avg24hPrice: 0, lastLowPrice: 0, buyFromTrader: [], sellToTrader: price ? [{ trader: "t", price, priceRUB: price }] : [] }) as any;
const list = [item("Bolts", "Bolts", 4000), item("Screw nuts", "Nuts", 3000), item("Molot drum", "Molot Drum", 9000, ["mods"], 2, 2), item("Secure flash drive", "Flash drive", 5000), item("Encrypted flash drive", "Flash drive", 90000), item("Drum", "Drum", 10), item("Hose", "Hose", 6000, ["barter"], 2, 1), item("Mask A", "Mask", 100), item("Mask B", "Mask", 100, ["barter"], 2, 2), item("Medical bag", "MedBag", 700, ["container"]), item("Wires", "Wires", 1500)];
/** Both readings of a name in the cell at column `cx` and row `cy` of a grid that starts at 3.4, 2.2. */
const at = (cx: number, cy: number, ...texts: string[]): Word[][] => texts.map((text) => { let x = 3.4 + cx + 0.97 - text.length * 0.08; return text.split(" ").map((t) => { const w = { t, x, y: 2.2 + cy + 0.04, w: t.length * 0.08, h: 0.12 }; x += w.w + 0.08; return w; }); });
const screen = [...at(0, 0, "Bolts", "Bolts"), ...at(1, 0, "Bolts", "Bolts"), ...at(2, 0, "Nuts", "Nuts"), ...at(3, 0, "Wires", "Wires"), ...at(5, 0, "Mclct Crum", "Drum"), ...at(0, 1, "Flash drive", "Flash drive"), ...at(1, 1, "Qwxyz", "Qwxyz"), ...at(2, 1, "Mask", "Mask"), ...at(3, 1, "Hose", "Hose")];
const at2 = (spots: ReturnType<typeof matchGrid>, cx: number, cy: number) => spots.find((s) => Math.round(s.x - 4.4 - cx) === 0 && Math.round(s.y - 2.2 - cy) === 0)?.found.map((i) => i.id);

test("reads every cell of a grid, wherever it is on the screen", () => {
  const spots = matchGrid(list, [...screen, ...at(0.4, 3.3, "Nuts", "Nuts")]);
  assert.equal(spots.length, 9, "a word off the grid is not an item");
  assert.deepEqual([at2(spots, 0, 0), at2(spots, 5, 0), at2(spots, 1, 1)], [["Bolts"], ["Molot drum"], []], "look-alike letters are forgiven, a lost first word and nonsense are not");
  assert.deepEqual([at2(spots, 0, 1)?.length, at2(spots, 2, 1)], [2, ["Mask A"]], "a 2 x 2 item would cover the names next to it");
  assert.deepEqual(matchGrid(list, [...at(0, 0, "Bolts"), ...at(1.3, 0, "Nuts"), ...at(2.7, 0.2, "Hose")]), [], "words of a menu are not a grid");
});

test("a name that starts with another one does not make a grid of its own", () => {
  const fans = [item("CPU fan", "CPU fan", 18000), item("PC CPU", "CPU", 20000)];
  const spots = matchGrid(fans, [0, 1, 2, 3, 4].flatMap((cx) => at(cx, 0, "CPU fan", "CPU fan")), [0, 1, 2, 3, 4].map((cx) => [4.4 + cx, 3.2]));
  assert.deepEqual(spots.map((s) => [s.found.map((i) => i.id).join(), s.fir]), Array(5).fill(["CPU fan", true]));
});

test("says what to keep, what to sell and what to check", () => {
  const need = (id: string, item: string, count: number, foundInRaid = false) => ({ id, traderRequirements: [], neededKeys: [], taskRequirements: [], factionName: "Any", objectives: [{ id: `${id}o`, type: "giveItem", items: [item], count, foundInRaid }] });
  const game = { items: Object.fromEntries(list.map((i) => [i.id, i])), tasks: { now: need("now", "Bolts", 1, true), later: need("later", "Secure flash drive", 1), done: need("done", "Hose", 5) }, stations: {}, traders: { t: { name: "Therapist" } }, flea: { minPlayerLevel: 99 } } as any;
  const { tags, total } = judge({ game, docs: {}, status: { now: "active", later: "locked", done: "complete" } as any }, matchGrid(list, screen, [[4.4, 3.2], [5.4, 3.2]]));
  const say = (cx: number, cy: number) => { const t = tags.find((t) => Math.round(t.x - 4.4 - cx) === 0 && Math.round(t.y - 2.2 - cy) === 0)!; return [t.kind, t.text, t.sub]; };
  assert.deepEqual([say(0, 0), say(1, 0)], [["now", "Keep 1", "FIR"], ["sell", "4.0k", "Therapist"]], "only as many as the task takes");
  assert.deepEqual([say(0, 1), say(1, 1), say(3, 1)], [["ask", "Check", "maybe"], ["ask", "?", undefined], ["sell", "6.0k", "Therapist"]]);
  assert.equal(say(5, 0)[0], "price", "a magazine is not called junk");
  assert.equal(total, 4000 + 3000 + 1500 + 100 + 6000);
  assert.deepEqual([950, 9949, 12345, 1_250_000].map(brief), ["950", "9.9k", "12k", "1.3M"]);
});

test("a found-in-raid tick decides about the flea market and about tasks", () => {
  const spots = matchGrid(list, screen, [[5.4, 3.2], [9.4, 4.2], [7.4, 4.2], [4.4, 6.2]]);
  const fir = (cx: number, cy: number) => spots.find((s) => Math.round(s.x - 4.4 - cx) === 0 && Math.round(s.y - 2.2 - cy) === 0)?.fir;
  assert.deepEqual([fir(0, 0), fir(1, 0), fir(5, 0), fir(3, 0), fir(3, 1), fir(0, 1)], [false, true, true, false, true, false], "in the last row of the item, not in the item below or further down");
  const game = { items: Object.fromEntries(list.map((i) => [i.id, i])), tasks: { now: { id: "now", traderRequirements: [], neededKeys: [], taskRequirements: [], factionName: "Any", objectives: [{ id: "o", type: "giveItem", items: ["Bolts"], count: 1, foundInRaid: true }] } }, stations: {}, traders: { t: { name: "Therapist" } }, flea: { minPlayerLevel: 1, sellOfferFeeRate: 0.03, sellRequirementFeeRate: 0.03 } } as any;
  const a = { game, docs: { level: 20 }, status: { now: "active" } as any };
  const { tags } = judge(a, spots), at0 = (cx: number) => tags.find((t) => Math.round(t.x - 4.4 - cx) === 0 && t.y < 3)!;
  assert.deepEqual([at0(0).text, at0(1).text], ["Not FIR", "Keep 1"], "the bought one does not count, the found one does");
  game.tasks.now.kappaRequired = true;
  const kappa = judge({ ...a, status: { now: "locked" } as any }, spots).tags.filter((t) => t.y < 3).sort((p, q) => p.x - q.x);
  assert.deepEqual(kappa.slice(0, 2).map((t) => [t.kind, t.sub]), [["ask", "4.0k"], ["later", "Kappa"]], "only the found one counts for Kappa");
  const nuts = { ...list[1], avg24hPrice: 20000 };
  assert.deepEqual([best(a, nuts, true)?.to, best(a, nuts, false)?.to], ["Flea", "Therapist"]);
});

test("the marks and the advice on the price card agree", () => {
  const need = (id: string, item: string) => ({ id, name: id, traderRequirements: [], neededKeys: [], taskRequirements: [], factionName: "Any", objectives: [{ id: `${id}o`, type: "giveItem", items: [item], count: 1, foundInRaid: false }] });
  // Both are for later, but nuts can simply be bought when the time comes.
  const nuts = { ...list[1], buyFromTrader: [{ trader: "t", priceRUB: 3500, price: 3500 }] }, items = [list[0], nuts, list[10]];
  const game = { items: Object.fromEntries(items.map((i) => [i.id, i])), tasks: { b: need("b", "Bolts"), n: need("n", "Screw nuts") }, stations: {}, crafts: [], barters: [], traders: { t: { name: "Therapist" } }, flea: { minPlayerLevel: 99 } } as any;
  const a = { game, docs: {}, status: { b: "locked", n: "locked" } as any };
  const marks = judge(a, matchGrid(items, [...at(0, 0, "Bolts", "Bolts"), ...at(1, 0, "Nuts", "Nuts"), ...at(2, 0, "Wires", "Wires"), ...at(3, 0, "Wires", "Wires")])).tags.slice(0, 3).map((t) => (t.kind === "sell" ? "SELL" : "KEEP"));
  assert.deepEqual(marks, items.map((i) => advise(a, i).verdict));
  assert.deepEqual(marks, ["KEEP", "SELL", "SELL"]);
});

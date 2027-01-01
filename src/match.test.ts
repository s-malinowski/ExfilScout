import assert from "node:assert/strict";
import test from "node:test";
import { matchItem, type Word } from "./match.ts";

const item = (name: string, shortName: string, width = 1, height = 1, types: string[] = []) => ({ id: name, name, shortName, width, height, types });
const items = [
  item("Graphics card", "GPU", 2, 1), item("Power supply unit", "PSU", 2, 2), item("Cordura polyamide fabric", "Cordura", 2, 1), item("Horse figurine", "Horse", 1, 2),
  item("Bottle of water (0.6L)", "Water", 1, 2), item("Dorm room 314 marked key", "Dorm 314"), item("Dorm room 303 key", "Dorm 303"),
  item("9x18mm PM Pst gzh", "Pst gzh"), item("9x19mm Pst gzh", "Pst gzh"), item("7.62x25mm TT AKBS", "AKBS"), item("7.62x25mm TT FMJ43", "FMJ43"), item("Matches", "Matches"),
];
/** Words of about the game's size, starting at x and y cells from the cursor. */
const line = (x: number, y: number, text: string): Word[] => text.split(" ").map((t) => { const w = { t, x, y, w: t.length * 0.1, h: 0.17 }; x += w.w + 0.1; return w; });
/** A short name with its right end in the corner of a cell. */
const label = (right: number, top: number, text: string) => line(right - 0.03 - (text.length * 0.1), top + 0.04, text);
const hit = (...lines: Word[][]) => matchItem(items, lines).map((i) => i.name);

test("prefers the full name next to the cursor", () => {
  assert.deepEqual(hit(label(0.5, -0.5, "PSU"), line(0.2, -0.4, "Graphics card")), ["Graphics card"]);
  assert.deepEqual(hit(line(0.2, -0.4, "Graphlcs card")), ["Graphics card"]);
  assert.deepEqual(hit(line(-3, -0.4, "Cordura Graphics card PSU")), ["Graphics card"], "text of other cells on the same line");
  assert.deepEqual(hit(line(0.2, -0.6, "Dorm room 314"), line(0.2, -0.4, "marked key")), ["Dorm room 314 marked key"]);
  assert.deepEqual(hit(line(-3, -0.4, "Bottle of water (Ø.6L)")), ["Bottle of water (0.6L)"], "the game's zero, label left of the cursor");
  assert.deepEqual(hit(line(0.2, -0.4, "7.62x25mm TT FMJ43")), ["7.62x25mm TT FMJ43"]);
});

test("falls back to the short name of the cell under the cursor", () => {
  assert.deepEqual(hit(label(1.5, -1.5, "PSU"), label(-0.5, -1.5, "Cordura")), ["Power supply unit"]);
  assert.deepEqual(hit(label(0.5, -0.5, "Matches"), label(1.5, -0.5, "PSU")), ["Matches"]);
  assert.deepEqual(hit(label(0.4, -0.5, "Pst gzh")).length, 2, "a shared short name is not a guess");
});

test("finds nothing on empty cells and other text", () => {
  assert.deepEqual(hit(label(0.5, -2.5, "Cordura"), label(-0.2, -0.5, "PSU")), []);
  assert.deepEqual(hit(line(0, 0, "Search Inspect"), line(-4, -3, "SORT TABLE")), []);
});

test("reads names with letters English does not have", () => {
  const own = [item("Schalldämpfer für MP9", "Dämpfer"), item("Žlutá přístupová karta", "Žlutá"), item("Große Tasche", "Große")];
  // As an engine for English reads them, and as one that knows the letters does.
  for (const [text, name] of [["Zluta pristupova karta", own[1]], ["Žlutá přístupová karta", own[1]], ["Schalldampfer fur MP9", own[0]], ["Grosse Tasche", own[2]]] as const) assert.deepEqual(matchItem(own, [line(0.3, -0.5, text)]), [name]);
});

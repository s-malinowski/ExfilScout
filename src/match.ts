/** A word read from the screen. Its place is counted in inventory cells from the cursor. */
export type Word = { t: string; x: number; y: number; w: number; h: number };
type Named = { id: string; name: string; shortName: string; width: number; height: number; types: string[] };

/** One spelling for characters the game's font makes look alike. Its zero is read as "Ø". */
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/×/g, "x").replace(/ß/g, "ss").replace(/đ/g, "d").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ı/g, "i").replace(/(?<![a-z])ezh/g, "gzh").replace(/[øo]/g, "0").replace(/[il|]/g, "1").replace(/[^a-z0-9]/g, "");
const pairs = (s: string) => {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
  return m;
};
const alike = (a: Map<string, number>, b: Map<string, number>, total: number) => {
  let hit = 0;
  for (const [k, n] of a) hit += Math.min(n, b.get(k) ?? 0);
  return (2 * hit) / total;
};

type Index<T> = { full: Map<string, T[]>; short: Map<string, T[]>; names: { item: T; name: string; grams: Map<string, number> }[] };
const indexes = new WeakMap<object, Index<Named>>();
function index<T extends Named>(items: T[]): Index<T> {
  let found = indexes.get(items) as Index<T> | undefined;
  if (!found) {
    // Presets carry the name of the weapon they are built from.
    const real = items.filter((i) => !i.types.includes("preset"));
    found = {
      full: Map.groupBy(real, (i) => plain(i.name)), short: Map.groupBy(real, (i) => plain(i.shortName)),
      names: real.map((item) => ({ item, name: plain(item.name), grams: pairs(plain(item.name)) })).filter((n) => n.name.length > 4),
    };
    indexes.set(items, found);
  }
  return found;
}

type Span = { text: string; x0: number; x1: number; y0: number; y1: number };
const span = (words: Word[]): Span => ({
  text: words.map((w) => plain(w.t)).join(""),
  x0: Math.min(...words.map((w) => w.x)), x1: Math.max(...words.map((w) => w.x + w.w)), y0: Math.min(...words.map((w) => w.y)), y1: Math.max(...words.map((w) => w.y + w.h)),
});
/** Every run of neighbouring words: text of the next cell often lands on the same line. */
const spans = (line: Word[]) => line.flatMap((_, a) => line.slice(a, a + 14).map((_, n) => span(line.slice(a, a + n + 1)))).filter((s) => s.text.length > 1);
/** At most one letter wrong, missing or added. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
const away = (s: Span) => Math.hypot(Math.max(s.x0, 0, -s.x1), Math.max(s.y0, 0, -s.y1));

/** Whether an item with its short name at `s`, in its top right corner, lies under the cursor. */
function under(item: Named, s: Span): boolean {
  const right = s.x1 + 0.03;
  const down = 0.04 - s.y0;
  const fits = (w: number, h: number) => right >= 0 && right <= w && down >= 0 && down <= h;
  // The size of a weapon depends on its parts.
  return item.types.includes("gun") ? fits(7, 2) || fits(2, 7) : fits(item.width, item.height) || fits(item.height, item.width);
}
/** Whether `o` labels a cell between the name `s` and the cursor, so the cursor is not on that item. */
function between(o: Span, s: Span): boolean {
  const [across, down] = [s.x1 - o.x1, o.y0 - s.y0];
  const grid = (n: number) => Math.abs(n - Math.round(n)) < 0.1;
  return /[a-z]{2}/.test(o.text) && grid(across) && grid(down) && across > -0.1 && down > -0.1 && across + down > 0.5 && o.x1 > -0.03 && o.y0 < 0.04;
}

/**
 * The item under the cursor. Several items mean the screen shows only a name they share.
 * The full name next to the cursor wins, then the short name in the item's cell.
 */
export function matchItem<T extends Named>(items: T[], lines: Word[][]): T[] {
  const { full, short, names } = index(items);
  const perLine = lines.map(spans);
  const all = perLine.flat();
  // A long name can wrap onto the next line.
  const wrapped = lines.slice(1).flatMap((l, i) => {
    const [a, b] = [span(lines[i]), span(l)];
    return Math.abs(a.x0 - b.x0) < 0.6 && b.y0 - a.y1 < 0.2 && b.y0 > a.y0 ? [span([...lines[i], ...l])] : [];
  });

  // Full names: the closest one, with misread letters counted as distance.
  let best: T[] = [];
  let cost = 1.3;
  const offer = (found: T[], c: number) => {
    if (c < cost - 0.001) (best = [...found]), (cost = c);
    else if (best.length && c < cost + 0.001) best.push(...found.filter((i) => !best.includes(i)));
  };
  for (const s of [...all, ...wrapped]) {
    // A short name may just be the label of another cell.
    if (s.text.length < 4 || short.has(s.text) || away(s) >= cost) continue;
    const exact = full.get(s.text);
    if (exact) {
      offer(exact, away(s) - s.text.length / 1000);
      continue;
    }
    if (s.text.length < 6) continue;
    const grams = pairs(s.text);
    for (const n of names) {
      if (Math.abs(n.name.length - s.text.length) > 1 + 0.06 * n.name.length) continue;
      const score = alike(n.grams, grams, n.name.length + s.text.length - 2);
      if (score > 0.8) offer([n.item], away(s) + (1 - score) * 3);
    }
  }
  if (best.length) return best;

  const labels = perLine.flatMap((line) => {
    const known = line.flatMap((s) => {
      const exact = short.get(s.text);
      const found = exact ?? (s.text.length > 4 ? [...short].filter(([k]) => close(k, s.text)).flatMap(([, i]) => i) : []);
      return found.length ? [{ s, found, exact: !!exact }] : [];
    });
    // "Car batt." is not "Car".
    return known.filter((k) => !known.some((o) => o !== k && o.exact >= k.exact && o.s.x0 <= k.s.x0 && o.s.x1 >= k.s.x1 && o.s.text.length > k.s.text.length));
  });
  const cell = labels.map((l) => ({ ...l, found: l.found.filter((i) => under(i, l.s)) })).filter((l) => l.found.length && !all.some((o) => between(o, l.s)))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.s.y0 - a.s.y0);
  // Loose rounds before the boxes named after them.
  if (cell.length) return cell[0].found.sort((a, b) => Number(a.types.includes("ammoBox")) - Number(b.types.includes("ammoBox")));
  // Last, a full name elsewhere on the picture, such as the title of an open item window.
  const far = all.filter((s) => s.text.length > 5 && full.has(s.text) && !short.has(s.text)).sort((a, b) => away(a) - away(b));
  return far.length ? full.get(far[0].text)! : [];
}

/** An item seen in a grid: the right and top edge of its cell, in cells from the corner of the screen. No items found means its name could not be read. `fir`: the item has the found-in-raid tick. */
export type Spot<T> = { x: number; y: number; found: T[]; fir: boolean };
const LOOKALIKE = ["0cdqeag96", "1t7j4", "b86s5e3", "pfr", "nmhu", "vwy", "2z", "gq9y", "kxh"];
const twin = (a: string, b: string) => LOOKALIKE.some((l) => l.includes(a) && l.includes(b));
/** How far a reading is from a name: a letter the small font mixes up counts less than a wrong one. */
function gap(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : twin(a[i - 1], b[j - 1]) ? 0.35 : 1));
    row = next;
  }
  return row[b.length];
}
const apart = (a: number, b: number) => Math.abs(a - b - Math.round(a - b));

/** Every item on a picture of the whole screen, by the short names in the top right corners of their cells. `ticks`: the right edge and bottom of the cells with a found-in-raid tick. */
export function matchGrid<T extends Named>(items: T[], lines: Word[][], ticks: [number, number][] = []): Spot<T>[] {
  const { short } = index(items);
  const edge = (w: Word) => ({ r: w.x + w.w + 0.03, t: w.y - 0.04 });
  // Names read without a mistake show where the grids are: their cells are a whole number of cells apart.
  let left = lines.flatMap((l) => {
    const known = spans(l).filter((s) => s.text.length > 2 && /[a-z]/.test(s.text) && short.has(s.text));
    // The "CPU" in a few "CPU fan" side by side is not a grid of its own, next to the real one.
    return known.filter((s) => !known.some((o) => o.text.length > s.text.length && o.x0 <= s.x0 && o.x1 >= s.x1)).map((s) => ({ r: s.x1 + 0.03, t: s.y0 - 0.04 }));
  });
  const grids: { r: number; t: number }[] = [];
  while (left.length) {
    const near = left.map((a) => left.filter((b) => apart(a.r, b.r) < 0.04 && apart(a.t, b.t) < 0.03)).sort((a, b) => b.length - a.length)[0];
    // Every name is read twice, so this is four items. Buttons and tabs also line up, but not so many of them.
    if (near.length < 7) break;
    const [a] = near, mean = (k: "r" | "t") => a[k] + near.reduce((n, b) => n + (b[k] - a[k] - Math.round(b[k] - a[k])), 0) / near.length;
    grids.push({ r: mean("r"), t: mean("t") });
    left = left.filter((b) => !near.includes(b));
  }
  const cells = new Map<string, { g: number; cx: number; cy: number; x: number; y: number; texts: string[] }>();
  for (const line of lines) {
    const row = [...line].sort((a, b) => a.x - b.x);
    const home = row.map((w) => { const e = edge(w); return grids.findIndex((g) => apart(e.r, g.r) < 0.05 && apart(e.t, g.t) < 0.04); });
    row.forEach((w, n) => {
      if (home[n] < 0) return;
      const g = grids[home[n]], e = edge(w), cx = Math.round(e.r - g.r), cy = Math.round(e.t - g.t), id = `${home[n]}:${cx}:${cy}`;
      let from = n;
      while (from > 0 && home[from - 1] < 0 && row[from].x - row[from - 1].x - row[from - 1].w < 0.15 && Math.abs(row[from].y - row[from - 1].y) < 0.05) from--;
      const text = span(row.slice(from, n + 1)).text;
      if (text.length < 2 || !/[a-z]/.test(text)) return;
      const cell = cells.get(id) ?? { g: home[n], cx, cy, x: g.r + cx, y: g.t + cy, texts: [] };
      cell.texts.push(text);
      cells.set(id, cell);
    });
  }
  const read = (texts: string[]): T[] => {
    const longest = Math.max(...texts.map((t) => t.length));
    // One of the two readings can lose the first letters: "Cord" is not the "PCord" the other one saw.
    const exact = texts.filter((t) => short.has(t) && t.length > longest - 1);
    if (exact.length) return short.get(exact[0])!;
    let best: T[] = [], cost = Infinity, second = Infinity;
    for (const [k, found] of short) {
      const c = Math.min(...texts.filter((t) => t.length > longest - 2 && Math.abs(k.length - t.length) < 2).map((t) => gap(t, k)));
      if (c < cost) (second = cost), (cost = c), (best = found);
      else if (c < second) second = c;
    }
    return cost <= (longest < 5 ? 0.4 : 0.25 * longest) && cost < 1.5 && second - cost > 0.3 ? best : [];
  };
  const all = [...cells.values()], seen = new Map<string, T[]>();
  return all.map((c) => {
    const key = c.texts.join(" ");
    if (!seen.has(key)) seen.set(key, read(c.texts));
    const found = seen.get(key)!;
    // An item cannot reach over the name of another one.
    const free = (w: number, h: number) => !all.some((o) => o !== c && o.g === c.g && o.cx > c.cx - w && o.cx <= c.cx && o.cy >= c.cy && o.cy < c.cy + h);
    const fit = found.filter((i) => i.types.includes("gun") || free(i.width, i.height) || free(i.height, i.width));
    // A tick is in the bottom right corner, so it belongs to the nearest name above it. How long a gun is depends on its parts.
    const next = Math.min(6, ...all.filter((o) => o.g === c.g && o.cx === c.cx && o.cy > c.cy).map((o) => o.cy - c.cy));
    const long = fit.length ? Math.max(...fit.map((i) => (i.types.includes("gun") ? 6 : Math.max(i.width, i.height)))) : 1;
    const fir = ticks.some(([x, y]) => Math.abs(x - c.x) < 0.1 && Math.abs(y - c.y - Math.round(y - c.y)) < 0.1 && Math.round(y - c.y) >= 1 && Math.round(y - c.y) <= Math.min(next, long));
    return { x: c.x, y: c.y, found: fit, fir };
  });
}

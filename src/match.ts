/** A word read from the screen. Its place is counted in inventory cells from the cursor. */
export type Word = { t: string; x: number; y: number; w: number; h: number };
type Named = { id: string; name: string; shortName: string; width: number; height: number; types: string[] };

/** One spelling for characters the game's font makes look alike. Its zero is read as "Ø". */
const plain = (s: string) => s.toLowerCase().replace(/×/g, "x").replace(/(?<![a-z])ezh/g, "gzh").replace(/[øo]/g, "0").replace(/[il|]/g, "1").replace(/[^a-z0-9]/g, "");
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

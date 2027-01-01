import type { Objective } from "./data";

/** Turns the source text of a wiki page into steps and pictures. Knows nothing of how it was downloaded. */
export type Photo = { file: string; caption: string; /** Heading of the part it stands in, such as "Second spawn". */ part?: string };
export type Part = { heading?: string; steps: string[]; photos: Photo[] };
export type Wanted = { name: string; amount: string; role: string; fir: boolean; note: string };
export type Guide = { parts: Part[]; wanted: Wanted[]; conditions: string[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", ndash: "–", mdash: "—", "#39": "'" };
/** Wiki markup to plain words. The result is only ever shown as text, never as HTML. */
export const plain = (s: string): string =>
  s.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref[^>]*?(\/>|>[\s\S]*?<\/ref>)/gi, "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[https?:\S+\s+([^\]]+)\]/g, "$1").replace(/\[https?:\S+\]/g, "")
    .replace(/\{\{[^{}|]*\|([^{}|]*)[^{}]*\}\}/g, "$1").replace(/\{\{[^{}]*\}\}/g, "").replace(/'{2,}/g, "").replace(/&(#?\w+);/g, (all, k) => ENTITIES[k] ?? all).replace(/\s+/g, " ").trim();

/** Some pages have the same section twice: the table in one, the text in the other. */
const section = (text: string, name: string) => [...text.matchAll(new RegExp(`^==\\s*${name}\\s*==[ \\t]*\\n([\\s\\S]*?)(?=^==[^=]|$(?![\\s\\S]))`, "gim"))].map((m) => m[1]).join("\n");
const picture = (s: string) => /\.(png|jpe?g|webp|gif)$/i.test(s);
/** Sentences, so that a long paragraph reads as steps. Dots inside numbers and short names stay. */
const sentences = (s: string) => s.split(/(?<=[a-z0-9)"'”][.!?])\s+(?=[A-Z"“])/).filter(Boolean);

const TABLE = /^\{\|[\s\S]*?^\|\}/gm;
/** Tables list the items of a task, one per row, as icon, name, amount and role, then mostly found in raid and notes. */
function table(text: string): Wanted[] {
  return (text.match(TABLE) ?? []).flatMap((t) => t.replace(/^\|\}/m, "").split(/^\|-.*$/m)).flatMap((row) => {
    const cells = row.split(/^[|!](?![-}+])/m).slice(1).flatMap((c) => c.split(/\|\||!!/)).map((c) => c.replace(/^\s*(?:(?:colspan|rowspan|style|class|scope)="[^"]*"\s*)+\|/, ""));
    const [name, amount, role, ...rest] = (/\[\[(File|Image):/i.test(cells[0] ?? "") ? cells.slice(1) : cells).map(plain);
    if (!name || role === undefined || name === "Icon" || name === "Item name") return [];
    const fir = rest.findIndex((c) => /^(yes|no|n\/a)$/i.test(c));
    return [{ name, amount, role, fir: /^yes$/i.test(rest[fir] ?? ""), note: rest.slice(fir + 1).join(" ") }];
  });
}

export function parse(text: string): Guide {
  const parts: Part[] = [{ steps: [], photos: [] }], body = section(text, "Guide");
  const wanted = table(body);
  let gallery = false, prose = "";
  const flush = () => { parts[parts.length - 1].steps.push(...sentences(plain(prose))); prose = ""; };
  const photo = (file: string, caption = "") => { const p = parts[parts.length - 1]; if (picture(file)) p.photos.push({ file: file.replace(/_/g, " ").trim(), caption: plain(caption), part: p.heading }); };
  for (const raw of body.replace(/<!--[\s\S]*?-->/g, "").replace(TABLE, "").split("\n")) {
    let line = raw;
    if (/<gallery/i.test(line)) flush(), (gallery = true), (line = line.replace(/^.*?<gallery[^>]*>/i, ""));
    if (gallery) {
      const end = /<\/gallery>/i.test(line), m = /^\s*(?:File:|Image:)?([^|<]+?)\s*(?:\|(.*?))?(?:<\/gallery>.*)?$/i.exec(line);
      // Options such as "alt=" may stand before the caption.
      if (m) photo(m[1], m[2]?.split(/\|(?![^[]*\]\])/).filter((c) => !/^\s*(alt|link)=/.test(c)).pop());
      if (end) gallery = false;
      continue;
    }
    const heading = /^(={3,})\s*(.*?)\s*\1\s*$/.exec(line);
    if (heading) { flush(); parts.push({ heading: plain(heading[2]), steps: [], photos: [] }); continue; }
    if (/^\s*(\[\[(Category|[a-z]{2}(-[a-z]+)?):|\{\{Navbox)/.test(line)) continue;
    for (const m of line.matchAll(/\[\[(?:File|Image):([^|\]]+)((?:\|[^\]|]*)*)\]\]/gi)) if (!/icon/i.test(m[1])) photo(m[1], m[2].split("|").filter((c) => c && !/^(thumb|frame|frameless|left|right|center|none|\d+px|x\d+px|link=.*|alt=.*)$/i.test(c.trim())).pop());
    const bullet = /^[*#:;]+\s*(.*)$/.exec(line);
    if (bullet) { flush(); const step = plain(bullet[1]); if (step) parts[parts.length - 1].steps.push(step); }
    else if (!line.trim()) flush();
    else prose += ` ${line}`;
  }
  flush();
  const conditions = section(text, "Requirements").split("\n").map((l) => plain(l.replace(/^[*#:]+/, ""))).filter(Boolean);
  return { parts: parts.filter((p) => p.steps.length || p.photos.length), wanted, conditions };
}

const DULL = new Set("the a an in on at of to and or is are be can it its this that with for from by as you your have has find found locate obtain stash mark marked map location located place one two three needs need required item items near next inside behind under customs woods shoreline interchange reserve lighthouse factory streets tarkov ground zero labs quest".split(" "));
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
/** Words that say something, with common endings taken off. "Ambulance 2" and "the second ambulance" are the same one. */
export const words = (s: string) => new Set(s.toLowerCase().replace(/\b[a-z]+\b/g, (w) => (ORDINALS.includes(w) ? `no${ORDINALS.indexOf(w) + 1}` : w)).replace(/\b([1-9])\b/g, "no$1").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !DULL.has(w)).map((w) => (w.length > 4 ? w.replace(/(ies|es|s|ing|ed)$/, "") : w)));

/**
 * Pictures and sentences for each objective, by the words they share. A word all objectives have says nothing.
 * What fits no objective better than the others is left out, so it can be shown for the task as a whole.
 */
export function assign(guide: Guide, objectives: Pick<Objective, "id" | "description" | "en">[]): Record<string, { steps: string[]; photos: Photo[] }> {
  const own = objectives.map((o) => words(o.en ?? o.description)), weight = (w: string) => 1 / own.filter((o) => o.has(w)).length;
  const out = Object.fromEntries(objectives.map((o) => [o.id, { steps: [] as string[], photos: [] as Photo[] }]));
  const best = (text: string): string[] => {
    const found = [...words(text)], score = own.map((o) => found.reduce((n, w) => n + (o.has(w) ? weight(w) : 0), 0)), top = Math.max(0, ...score);
    const hits = objectives.filter((_, i) => score[i] > top - 0.01).map((o) => o.id);
    return top >= 0.99 && hits.length <= Math.max(1, objectives.length / 2) ? hits : [];
  };
  for (const p of guide.parts) {
    // Pictures without a caption of their own go where their heading and text point.
    const whole = best(`${p.heading ?? ""} ${p.steps.join(" ")}`);
    for (const s of p.steps) for (const id of best(s)) out[id].steps.push(s);
    for (const photo of p.photos) {
      const mine = best(`${photo.caption} ${photo.file.replace(/\.\w+$/, "")}`);
      for (const id of mine.length ? mine : p.heading ? whole : []) out[id].photos.push(photo);
    }
  }
  return out;
}

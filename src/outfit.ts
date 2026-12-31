import type { Prices } from "./build";
import type { Item } from "./data";
import type { Source } from "./logic";

type Items = Record<string, Item>;
const HEADWEAR = "5a341c4086f77401f2541505";
const is = (i: Item, type: string) => i.properties?.propertiesType === `ItemProperties${type}`;
export const bodies = (items: Items) => Object.values(items).filter((i) => (is(i, "Armor") || is(i, "ChestRig")) && !!i.properties!.class);
export const helmets = (items: Items) => Object.values(items).filter((i) => is(i, "Helmet") && !!i.properties!.class && i.categories.includes(HEADWEAR));
export const headsets = (items: Items) => Object.values(items).filter((i) => is(i, "Headphone"));
/** Earplugs go under any helmet. */
export const plugs = (i: Item) => /earplug/i.test(i.name);

/** The name without the color or pattern at its end. */
export const plain = (i: Item) => i.name.replace(/\s*\([^()]*\)$/, "");
/** The same thing in different colors, once each. */
export const looks = (list: Item[]): Item[][] =>
  [...Map.groupBy(list, (i) => { const p = i.properties!; return JSON.stringify([plain(i), p.class, p.durability, p.distanceModifier, p.distortion, p.capacity, p.deafening]); }).values()];

/** Whether two things can be worn at once. The data often lists a clash under one of the two only. */
export const together = (a: Item, b: Item) =>
  !a.conflictingItems?.includes(b.id) && !b.conflictingItems?.includes(a.id) && !(a.properties?.blocksHeadset && is(b, "Headphone")) && !(b.properties?.blocksHeadset && is(a, "Headphone"));

const AREAS: [string, RegExp][] = [
  ["Chest", /RibcageUp|SpineTop/], ["Stomach", /RibcageLow|SpineDown/], ["Sides", /SideChest/], ["Neck", /Neck/], ["Arms", /UpperArm/], ["Groin", /Pelvis/],
  ["Top", /ParietalHead/], ["Back", /BackHead/], ["Ears", /Ears/], ["Eyes", /Eyes/], ["Face", /HeadCommon/], ["Jaw", /Jaw/],
];
/** Parts of the body it covers. A vest with nothing but plates covers the chest alone. */
export function covers(i: Item): string[] {
  const zones = i.properties!.zones ?? [], out = AREAS.filter(([, r]) => zones.some((z) => r.test(z))).map(([n]) => n);
  return !out.includes("Chest") && zones.some((z) => /SAPI.*chest/i.test(z)) ? ["Chest", ...out] : out;
}
const plateSlots = (i: Item) => (i.properties!.armorSlots ?? []).filter((s) => s.allowedPlates?.length && /front|back/i.test(s.nameId));
export const plated = (i: Item) => plateSlots(i).length > 0;
/** Class of the armor sewn in, which stays when the plates are out. */
export const soft = (i: Item) => Math.max(0, ...(i.properties!.armorSlots ?? []).map((s) => s.class ?? 0));

/** Best class of a face shield or visor for a helmet, 0 when it takes none. */
export const visor = (items: Items, i: Item) =>
  Math.max(0, ...(i.properties!.slots ?? []).flatMap((s) => s.filters.allowedItems.map((id) => items[id]).filter((x) => x?.properties?.class && x.properties.zones?.some((z) => /Eyes/.test(z))).map((x) => x.properties!.class!)));

export type Outfit = { item: Item; class: number; weight: number; slow: number; cost: number; buy: { id: string; source: Source }[] };
/** What nobody sells out of it. */
export const missing = (o: Outfit) => o.buy.filter((b) => b.source.via === "none");
export const cheaper = (a: Outfit, b: Outfit) => missing(a).length - missing(b).length || a.cost - b.cost;
/** What an armor costs with front and back plates of at least the wanted class, or the cheapest ones for 0. It is often sold without any. Undefined when that cannot be bought, unless `found` lets in things nobody sells: as few of them as it can, free of charge. */
export function outfit(items: Items, armor: Item, kits: Item[], want: number, of: Prices["of"], found = false): Outfit | undefined {
  const gone = (s: Source) => Number(s.via === "none");
  const holes = plateSlots(armor);
  if (!holes.length && armor.properties!.class! < want) return;
  const ways = [{ item: armor, free: [] as string[] }, ...kits.map((k) => ({ item: k, free: (k.containsItems ?? []).map((c) => c.item) }))].flatMap(({ item, free }): Outfit[] => {
    const source = of(item.id), buy = [{ id: item.id, source }], plates: Item[] = [];
    if (gone(source) && (!found || item !== armor)) return [];
    for (const s of holes) {
      const fit = s.allowedPlates!.map((id) => items[id]).filter((p) => p && p.properties!.class! >= want), own = fit.find((p) => free.includes(p.id));
      const best = own ?? fit.filter((p) => found || !gone(of(p.id))).sort((a, b) => gone(of(a.id)) - gone(of(b.id)) || of(a.id).cost - of(b.id).cost || a.properties!.class! - b.properties!.class!)[0];
      if (!best) return [];
      if (!own) buy.push({ id: best.id, source: of(best.id) });
      plates.push(best);
    }
    return [{ item: armor, buy, class: holes.length ? Math.min(...plates.map((p) => p.properties!.class!)) : armor.properties!.class!, cost: buy.reduce((n, b) => n + b.source.cost, 0), slow: [armor, ...plates].reduce((n, p) => n + (p.properties!.speedPenalty ?? 0), 0), weight: armor.weight + plates.reduce((n, p) => n + p.weight, 0) }];
  });
  return ways.sort(cheaper)[0];
}
/** The best class an armor can have, whatever it costs. */
export const top = (items: Items, i: Item) => { const s = plateSlots(i); return s.length ? Math.min(...s.map((x) => Math.max(0, ...x.allowedPlates!.map((id) => items[id]?.properties?.class ?? 0)))) : i.properties!.class!; };

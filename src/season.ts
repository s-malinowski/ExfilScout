import type { Item, Task } from "./data";

// Season 2 tasks that tarkov.dev does not have yet, so they would be missing from the map and the lists.
// Their ids come from the game log; spots marked "about here" are placed from guides and the map drawing, not measured.
// ponytail: written by hand; delete an entry once tarkov.dev has the task (its own data wins until then).
const CUSTOMS = "56f40101d2720b2a4d8b45d6", INTERCHANGE = "5714dbc024597771384a510d";
type Spot = { map: string; at?: [number, number, number]; count?: number; text: string };

const task = (id: string, name: string, page: string, spots: Spot[], before: string[] = []): Task => ({
  id, name, trader: "5935c25fb3acc3127c3d8cd9", wikiLink: `https://escapefromtarkov.fandom.com/wiki/${page}`, minPlayerLevel: 1, experience: 0, factionName: "Any", kappaRequired: false, lightkeeperRequired: false,
  taskRequirements: before.map((t) => ({ task: t, status: ["complete"] })), neededKeys: [], finishRewards: { items: [], traderStanding: [], offerUnlock: [], craftUnlock: [] },
  objectives: spots.map((s, i) => ({ id: `${id}-${i}`, type: s.text.startsWith("Stash") ? "plantItem" : "visit", description: s.text, optional: false, count: s.count ?? 1, maps: s.map ? [s.map] : [], zones: s.at ? [{ id: `${id}-${i}`, map: s.map, position: { x: s.at[0], y: s.at[1], z: s.at[2] } }] : [] })),
});

const PEACE = "6b13e179f59dfc4a9f698e8d";
export const SEASON: Task[] = [
  task("6b082d8218435408c90b9684", "Reshaping the Market", "Reshaping_the_Market", [{ map: "", text: "Hand over a full expeditionary or metal fuel tank (community goal)" }]),
  task(PEACE, "Peace Begins with Me", "Peace_Begins_with_Me", [{ map: "", count: 5, text: "Eliminate Scavs on Ground Zero, Interchange, Streets, Customs, Woods, Shoreline or Lighthouse. Do not attack UNTAR" }]),
  task("6b13ebdbf644adbfe16e57c1", "Lay the Cable", "Lay_the_Cable", [
    { map: CUSTOMS, at: [-336, 2, -86], text: "Stash a power item or electronics in the shack at the UN Checkpoint extract" },
    { map: CUSTOMS, at: [502, 7, 92], text: "Stash a power item or electronics in the dark metal shack at the UNTAR post, in the clearing by the power pylon south-west of the new gas station (about here)" },
    { map: INTERCHANGE, at: [280, 23, 435], text: "Stash a power item or electronics on the tables near the Ural truck at the transit to Customs" },
    { map: INTERCHANGE, at: [-124, 21, 245], text: "Stash a power item or electronics in the UNTAR camp outside, south of the mall: under the tarps behind the long green tent (about here)" },
  ], [PEACE]),
];

// "No One Walks Away from This Business": tarkov.dev has neither the case nor its key. The spot is the back door of the
// eastern cottage on Shoreline, where the lock is; the wiki puts the case in the living room behind it.
const CASE = { task: "6afff81825e7cd0e1237ed7f", map: "5704e554d2720bac5b8b456e", key: "5a0eb6ac86f7743124037a28", at: { x: 102.5, y: -47.3, z: 102.7 } };

/** Adds the season tasks and places that the downloaded data lacks. */
export function addSeason(tasks: Record<string, Task>): void {
  for (const t of SEASON) tasks[t.id] ??= structuredClone(t);
  const find = tasks[CASE.task]?.objectives.find((o) => o.type === "findQuestItem");
  if (find && !find.possibleLocations?.length) Object.assign(find, { maps: [CASE.map], possibleLocations: [{ map: CASE.map, positions: [CASE.at] }], requiredKeys: [[CASE.key]] });
}

const EURO = "569668774bdc2da2298b4568";
/**
 * The flea market of the season is locked until players together hand over enough fuel ("Reshaping the Market"), and it runs in euros.
 * Until then its prices are the traders' own offers. Once enough items have a price of another kind, players are selling: the market is open.
 * ponytail: the share is a guess (0% while locked, 90% of items have a price in PvP); adjust it if the first days of the open market say so
 */
export function seasonFlea(items: Record<string, Item>): boolean {
  const all = Object.values(items).filter((i) => !i.types.includes("noFlea")), euro = items[EURO]?.buyFromTrader.find((o) => o.currency === "RUB")?.priceRUB ?? 0;
  const players = all.filter((i) => i.avg24hPrice && !i.buyFromTrader.some((o) => Math.abs(o.priceRUB / euro - i.avg24hPrice!) <= 1 + i.avg24hPrice! * 0.03));
  const open = euro > 0 && players.length > all.length * 0.1;
  for (const i of Object.values(items)) {
    if (!open) i.changeLast48hPercent = null;
    for (const k of ["avg24hPrice", "lastLowPrice"] as const) i[k] = open && i[k] ? Math.round(i[k] * euro) : null;
  }
  return open;
}

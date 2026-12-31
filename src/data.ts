import { invoke } from "@tauri-apps/api/core";
import { addSeason, seasonFlea } from "./season.ts";
import type { Vec } from "./geo";

export type Mode = "regular" | "pve" | "pvp-season";
export type Zone = { id: string; map: string; position: Vec; outline?: Vec[]; top?: number; bottom?: number };
export type Objective = {
  id: string; type: string; description: string; optional: boolean; count?: number | null; items?: string[]; item?: string; markerItem?: string;
  questItem?: string; foundInRaid?: boolean; zones?: Zone[]; maps?: string[]; possibleLocations?: { map: string; positions: Vec[] }[]; exitName?: string;
  /** Every group has to be met, by any one of its keys. */
  requiredKeys?: string[][]; useAny?: string[]; usingWeapon?: unknown[]; usingWeaponMods?: unknown[]; wearing?: unknown[]; notWearing?: unknown[];
  /** For "buildWeapon", with `item` as the gun. A value of 0 asks for nothing. */
  containsAll?: string[]; containsCategory?: string[]; buildAttributes?: Record<string, { value: number; compareMethod: string }>;
};
export type Stack = { item: string; count: number; attributes?: Record<string, unknown> };
export type Rewards = { items: Stack[]; traderStanding: { trader: string; standing: number }[]; offerUnlock: unknown[]; craftUnlock: unknown[] };
export type Task = {
  id: string; name: string; trader: string; map?: string; wikiLink?: string; minPlayerLevel: number; experience: number; factionName: string;
  kappaRequired: boolean; lightkeeperRequired: boolean; taskRequirements: { task: string; status: string[] }[];
  traderRequirements?: { trader: string; requirementType: string; compareMethod: string; value: number }[]; otherRequirements?: { type: string }[];
  requiredPrestige?: string | null; gameMode?: string[] | null; objectives: Objective[]; finishRewards: Rewards; neededKeys: { keys?: string[]; map?: string }[];
};
export type Offer = { trader: string; price: number; priceRUB: number; currency?: string; minTraderLevel?: number; taskUnlock?: string | null; buyLimit?: number };
export type Slot = { id: string; nameId: string; name: string; required: boolean; filters: { allowedItems: string[] } };
export type Item = {
  id: string; name: string; shortName: string; iconLink: string; gridImageLink: string; image512pxLink?: string; basePrice: number; width: number; height: number; types: string[];
  lastLowPrice: number | null; avg24hPrice: number | null; changeLast48hPercent: number | null; wikiLink?: string;
  buyFromTrader: Offer[]; sellToTrader: Offer[]; containsItems?: Stack[] | null;
  weight: number; categories: string[]; conflictingItems?: string[]; conflictingSlotIds?: string[];
  properties?: {
    propertiesType?: string; slots?: Slot[] | null; ergonomics?: number; recoilModifier?: number; recoilVertical?: number; recoilHorizontal?: number; fireRate?: number; capacity?: number;
    allowedAmmo?: string[] | null; fireModes?: string[]; zoomLevels?: number[][] | null; presets?: string[]; defaultPreset?: string | null; baseItem?: string;
    sightingRange?: number; increaseSize?: Record<string, number> | null; increaseSizeForced?: boolean;
    class?: number; durability?: number; zones?: string[]; speedPenalty?: number; turnPenalty?: number; ergoPenalty?: number; deafening?: string; blocksHeadset?: boolean;
    armorSlots?: { nameId: string; allowedPlates?: string[]; class?: number }[]; distanceModifier?: number; distortion?: number;
    caliber?: string; ammoType?: string; damage?: number; penetrationPower?: number; armorDamage?: number; projectileCount?: number; initialSpeed?: number; lightBleedModifier?: number; heavyBleedModifier?: number;
  } | null;
};
export type Extract = { id: string; name: string; faction: string; position: Vec; outline?: Vec[]; switches?: string[]; transferItem?: Stack | null; [k: string]: unknown };
export type GameMap = {
  id: string; name: string; normalizedName: string; nameId: string; scenePath: string; raidDuration: number; players: string; description: string;
  bosses: { mob: string; spawnChance: number; spawnLocations: { name: string; chance: number; positions: Vec[] }[] }[];
  spawns: { position: Vec; sides: string[]; categories: string[]; zoneName: string }[];
  extracts: Extract[]; transits: { id: string; description: string; position: Vec }[]; locks: { id: string; key: string; needsPower: boolean; position: Vec }[];
  lootContainers: { lootContainer: string; position: Vec }[]; lootLoose: { position: Vec; items: string[] }[];
  hazards: { id: string; name: string; position: Vec; outline?: Vec[] }[]; btrStops: ({ name: string } & Vec)[];
  minPlayerLevel?: number; maxPlayerLevel?: number; accessKeys?: string[];
};
export type Station = {
  id: string; name: string; normalizedName: string; imageLink: string;
  levels: {
    level: number; constructionTime: number; description: string; itemRequirements: Stack[]; stationLevelRequirements: { station: string; level: number }[];
    traderRequirements: { trader: string; value?: number; level?: number }[]; skillRequirements: { name?: string; skill?: string; level: number }[];
    bonuses: { type: string; name: string; value: number }[];
  }[];
};
export type Trader = { id: string; name: string; normalizedName: string; currency: string; resetTime: string; imageLink: string; levels: { level: number; requiredPlayerLevel: number; requiredReputation?: number; requiredCommerce?: number }[] };
export type Craft = { id: string; station: string; level: number; duration: number; requiredItems: Stack[]; productItem: Stack; taskUnlock?: string | null };
export type Barter = { id: string; trader: string; minTraderLevel: number; taskUnlock?: string | null; requiredItems: Stack[]; offeredItem: Stack; buyLimit?: number };
export type Flea = { sellOfferFeeRate: number; sellRequirementFeeRate: number; minPlayerLevel: number };
export type Named = { id: string; name: string; normalizedName: string };

export type Game = {
  categories: Record<string, Named>; tasks: Record<string, Task>; questItems: Record<string, Named>; items: Record<string, Item>; flea: Flea; maps: Record<string, GameMap>;
  containers: Record<string, Named>; mobs: Record<string, Named>; stations: Record<string, Station>; traders: Record<string, Trader>; crafts: Craft[]; barters: Barter[];
};

/** Only text fields are translated: some keys are equal to record ids, which must stay as they are. */
const TEXT = new Set(["name", "shortName", "description", "exitName", "targetNames", "skill"]);
export function translate<T>(value: T, dict: Record<string, string>): T {
  const word = (s: string) => dict[s] || s;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    for (const k in o) {
      const x = o[k];
      if (!TEXT.has(k)) walk(x);
      else if (typeof x === "string") o[k] = word(x);
      else if (Array.isArray(x)) o[k] = x.map((s) => (typeof s === "string" ? word(s) : s));
      else walk(x);
    }
  };
  walk(value);
  return value;
}

/** Night Factory and Ground Zero 21+ come without the side an extract is for; their basic maps have it. */
export function fillSides(maps: Pick<GameMap, "extracts">[]): void {
  const all = maps.flatMap((m) => m.extracts);
  for (const e of all) e.faction ??= all.find((o) => o.faction && (o.id === e.id || o.name === e.name))?.faction ?? "shared";
}

export async function loadGame(mode: Mode, force = false): Promise<Game> {
  const get = async (name: string) => (await invoke<{ data: any }>("load_data", { mode, name, force })).data;
  const text = async (name: string) => {
    const [data, en] = await Promise.all([get(name), get(`${name}_en`)]);
    return translate(data, en);
  };
  const [tasks, maps, items, stations, traders, crafts, barters] = await Promise.all([
    text("tasks"), text("maps"), text("items"), text("hideout"), text("traders"), get("crafts"), get("barters"),
  ]);
  fillSides(Object.values(maps.maps));
  for (const id in tasks.tasks) if (tasks.tasks[id].gameMode && !tasks.tasks[id].gameMode.includes(mode)) delete tasks.tasks[id];
  // The data leaves this list out for a few tasks.
  for (const t of Object.values<Task>(tasks.tasks)) t.neededKeys ??= [];
  if (mode === "pvp-season") addSeason(tasks.tasks), seasonFlea(items.items);
  return {
    categories: items.itemCategories, tasks: tasks.tasks, questItems: tasks.questItems, items: items.items, flea: items.fleaMarket, maps: maps.maps,
    containers: maps.lootContainers, mobs: maps.mobs, stations, traders, crafts, barters,
  };
}

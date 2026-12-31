import { useAlerts } from "./alerts";
import { Ammo } from "./Ammo";
import { useMemo, useState, type CSSProperties } from "react";
import { distance, maps } from "./geo";
import { Guns } from "./Guns";
import { Hideout, useNow } from "./Hideout";
import { findItems, Items } from "./Items";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useLive } from "./live";
import { packing, spots, taskMaps } from "./logic";
import { COLORS, DEFAULTS, LAYERS, MapView, type MapPrefs, type Snap } from "./MapView";
import { Objectives, Quests, StateSelect } from "./Quests";
import { MODE_NAMES, Settings } from "./Settings";
import { Stats } from "./Stats";
import { useStore } from "./state";
import { Traders } from "./Traders";
import { useUpdate } from "./update";
import { Face, Icon } from "./ui";
import type { Task } from "./data";

const PAGES = { map: "Map", quests: "Tasks", items: "Items", ammo: "Ammo", guns: "Guns", hideout: "Hideout", traders: "Traders", stats: "Stats", settings: "Settings" };
type Page = keyof typeof PAGES;

function TaskCard({ task, map }: { task: Task; map?: string }) {
  const { game, docs, setDoc, setTarget, target } = useStore();
  const hidden = docs.hiddenTasks ?? [];
  const off = hidden.includes(task.id);
  const here = spots(task, map, docs);
  const guiding = target[0]?.label === task.name;
  const left = task.objectives.filter((o) => (docs.counts?.[o.id] ?? 0) < (o.count ?? 1)).length;
  return (
    <details className={`quest ${off ? "muted" : ""}`}>
      <summary><Face trader={game?.traders[task.trader]} size={30} /><span>{task.name}<small>{left === 1 ? "1 objective left" : `${left} objectives left`}</small></span>
        {here.length > 0 && <input className="see" type="checkbox" checked={!off} title="Show on the map" aria-label={`Show ${task.name} on the map`} onChange={() => setDoc("hiddenTasks", off ? hidden.filter((t) => t !== task.id) : [...hidden, task.id])} />}
        {here.length > 0 && <button aria-pressed={guiding} title="Ring these spots on the map and point the compass at them" onClick={(e) => (e.preventDefault(), setTarget(guiding ? [] : here))}>{guiding ? "Stop" : "Guide me"}</button>}</summary>
      <Objectives task={task} /><StateSelect task={task} />
    </details>
  );
}

/** What to take along, shown before the raid as soon as a map is picked. */
function Bring({ map }: { map: string }) {
  const { game, status, docs, setDoc } = useStore();
  const pack = useMemo(() => game && packing(game.tasks, status, docs, map), [game, status, docs, map]);
  if (!game || !pack) return null;
  const all = pack.items.length + pack.keys.length + pack.gear.length;
  const name = (ids: string[]) => `${game.items[ids[0]]?.name ?? "Unknown item"}${ids.length > 1 ? ` or ${ids.length - 1} other${ids.length > 2 ? "s" : ""}` : ""}`;
  const own = (ids: string[], on: boolean) => setDoc("owned", { ...docs.owned, ...Object.fromEntries((on ? ids.slice(0, 1) : ids).map((k) => [k, on ? 1 : 0])) });
  return all > 0 && <details className="group bring"><summary><h3>Bring</h3><small>{all}</small></summary><ul>
    {pack.items.map((i) => <li key={i.item.join()}><Icon item={game.items[i.item[0]]} size={28} /><span>{i.count} × {name(i.item)}<small>{i.tasks.join(", ")}</small></span></li>)}
    {pack.keys.map(({ item, tasks }) => <li key={item.join()}><Icon item={game.items[item[0]]} size={28} /><span>{name(item)}<small>{tasks.join(", ")}</small></span><label><input type="checkbox" checked={item.some((k) => docs.owned?.[k])} aria-label={`I have ${name(item)}`} onChange={(e) => own(item, e.target.checked)} /> Have it</label></li>)}
    {pack.gear.map((g, i) => <li key={i}><span>{g.text}<small>{g.task}</small></span></li>)}
  </ul></details>;
}

function MapPage({ snap, prefs }: { snap: Snap; prefs: MapPrefs }) {
  const { game, quests, map: name, setMap, status, docs, setDoc, target, setTarget, pin, setProblem, guard, position, inRaid, unplaced, seen, setSeen } = useStore();
  const [follow, setFollow] = useState(true);
  const [layers, setLayers] = useState(false);
  const [loot, setLoot] = useState("");
  const map = game && Object.values(game.maps).find((m) => m.normalizedName === name);
  const save = (p: Partial<MapPrefs>) => setDoc(`map:${name}`, { ...prefs, ...p });
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const groups = Map.groupBy<string, Task>(game ? Object.values(game.tasks).filter((t) => status[t.id] === "active") : [], (t) => (!taskMaps(t).length ? "Any map" : map && taskMaps(t).includes(map.id) ? "On this map" : "Other maps"));
  const kinds = [...Map.groupBy(map?.lootContainers ?? [], (c) => c.lootContainer)].sort((a, b) => b[1].length - a[1].length);
  const can = new Set(map?.lootLoose.flatMap((l) => l.items));
  const toggle = (kind: string) => void guard(invoke("toggle_window", { kind }));
  const near = position && target.length ? `, nearest ${Math.round(Math.min(...target.map((t) => distance(position, t))))} m` : "";
  const guide = target.length ? `${target[0].label}: ${target.length} ${target.length === 1 ? "spot" : "spots"} ringed${near}${position ? "" : ". Press your screenshot key in the raid to see the way."}` : "";
  // Layers this map has nothing for are greyed out, so a dead button is never a mystery.
  const sides = new Set(map?.extracts.map((e) => e.faction));
  const has: Record<string, boolean> = !map ? {} : {
    quests: (groups.get("On this map") ?? []).some((t) => spots(t, map.id, docs).length), pmc: sides.has("pmc"), scav: sides.has("scav"), shared: sides.has("shared"), names: map.extracts.length > 0, transits: map.transits.length > 0,
    bosses: map.bosses.length > 0, spawnPmc: map.spawns.length > 0, spawnScav: map.spawns.length > 0, locks: map.locks.length > 0, owned: map.locks.some((l) => docs.owned?.[l.key]), hazards: map.hazards.some((h) => h.outline?.length), btr: map.btrStops.length > 0,
  };
  const unknown = game ? Object.keys(quests).filter((id) => quests[id].state === "active" && !game.tasks[id]).length : 0;
  const hint = unplaced ? "That screenshot was taken before you spawned, so it has no position. Take another one." : inRaid && !position ? "Press your screenshot key to see where you are." : "";
  return (
    <section className={`map-page ${layers ? "with-layers" : ""}`}>
      <MapView snap={snap} follow={follow} onTarget={setTarget} onPin={pin} onProblem={setProblem} padded />
      <aside className="side tasks">
        <select className="pick-map" aria-label="Map" value={name} onChange={(e) => (setTarget([]), setMap(e.target.value))}>{maps.flatMap((m) => [m.key, ...(m.altMaps ?? [])]).map((k) => [k, game && Object.values(game.maps).find((m) => m.normalizedName === k)?.name] as const).filter(([, n]) => n).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        {map && <small>{map.raidDuration} min raid, {map.players} players</small>}
        {map && <Bring map={map.id} />}
        {["On this map", "Any map", "Other maps"].map((g) => {
          const list = groups.get(g) ?? [];
          const hidden = docs.hiddenTasks ?? [];
          const none = list.every((t) => hidden.includes(t.id));
          return list.length > 0 && <details key={g} className="group" open={g === "On this map"}><summary><h3>{g}</h3><small>{list.length}</small>{g === "On this map" && <button className="link" onClick={(e) => (e.preventDefault(), setDoc("hiddenTasks", none ? hidden.filter((h) => !list.some((t) => t.id === h)) : [...new Set([...hidden, ...list.map((t) => t.id)])]))}>{none ? "Show all" : "Hide all"}</button>}</summary>{list.map((t) => <TaskCard key={t.id} task={t} map={map?.id} />)}</details>;
        })}
        {unknown > 0 && <p className="note">{unknown === 1 ? "1 more active task is" : `${unknown} more active tasks are`} too new for the task data from tarkov.dev, so there is no name or spot to show yet. Check your task list in the game.</p>}
        {!groups.size && <p className="empty">No active tasks. Import your logs in Settings, or mark tasks as active on the Tasks page.</p>}
      </aside>
      <div className="map-tools" role="toolbar" aria-label="Map tools">
        {target.length > 0 && <button className="main" onClick={() => setTarget([])}>Stop guiding</button>}
        <button aria-pressed={follow} onClick={() => setFollow(!follow)}>Follow me</button>
        <button onClick={() => toggle("minimap")}>Minimap</button>
        <button onClick={() => toggle("compass")}>Compass</button>
        <button aria-pressed={layers} onClick={() => setLayers(!layers)}>Layers</button>
      </div>
      {(guide || hint) && <p className="hint" role="status">{unplaced ? hint : guide || hint}</p>}
      {layers && <aside className="side layers">
        <h3>Show on the map</h3>
        <div className="chips">{LAYERS.map(([k, label]) => <button key={k} aria-pressed={prefs.on.includes(k)} disabled={!has[k]} title={has[k] ? undefined : k === "owned" ? "Mark keys you own on the Items page first" : "Nothing to show on this map"} style={{ "--c": COLORS[k] ?? "var(--dim)" } as CSSProperties} onClick={() => save({ on: flip(prefs.on, k) })}>{label}</button>)}</div>
        <p>Alt + right click marks a spot, up to three. Right click a mark to remove it. Marks also show on the minimap, compass and phone.</p>
        <label>Marker size <input type="range" min={0.6} max={2} step={0.1} value={prefs.size} onChange={(e) => save({ size: Number(e.target.value) })} /></label>
        {map && map.btrStops.length > 0 && prefs.on.includes("btr") && <><h3>BTR seen at stop</h3><div className="field">{map.btrStops.map((_, i) => <button key={i} aria-pressed={seen?.map === map.id && seen.stop === i} onClick={() => setSeen({ map: map.id, stop: i, time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) })}>{i + 1}</button>)}</div></>}
        <h3>Loose loot</h3>
        <input type="search" placeholder="Find an item" value={loot} onChange={(e) => setLoot(e.target.value)} />
        {game && findItems(game.items, loot, 400).filter((i) => can.has(i.id) && !prefs.loot.includes(i.id)).slice(0, 8).map((i) => <button key={i.id} className="link" onClick={() => (save({ loot: [...prefs.loot, i.id] }), setLoot(""))}>+ {i.name}</button>)}
        <div className="chips">{prefs.loot.map((i) => <button key={i} aria-pressed="true" aria-label={`Remove ${game?.items[i]?.name}`} style={{ "--c": COLORS.loot } as CSSProperties} onClick={() => save({ loot: flip(prefs.loot, i) })}>{game?.items[i]?.shortName} ✕</button>)}</div>
        <h3>Containers</h3>
        <div className="chips">{kinds.map(([k, v]) => <button key={k} aria-pressed={prefs.containers.includes(k)} style={{ "--c": COLORS.container } as CSSProperties} onClick={() => save({ containers: flip(prefs.containers, k) })}>{game?.containers[k]?.name} <small>{v.length}</small></button>)}</div>
        <button className="link" onClick={() => save(DEFAULTS)}>Reset this map</button>
      </aside>}
    </section>
  );
}

/** Tells at a glance whether the app sees the game. */
function GameStatus({ onSettings }: { onSettings: () => void }) {
  const { boot, game, map: name, inRaid, raidStart } = useStore();
  const now = useNow();
  if (boot && !boot.logs?.exists) return <button className="state bad" onClick={onSettings}>Game logs not found</button>;
  const map = game && Object.values(game.maps).find((m) => m.normalizedName === name);
  const left = map && raidStart ? Math.ceil(map.raidDuration - (now - raidStart) / 60_000) : 0;
  return <span className={`state ${inRaid ? "live" : ""}`}>{inRaid ? `${map?.name ?? "In raid"}${left > 0 ? `, ${left} min left` : ""}` : "Not in raid"}</span>;
}

export function App() {
  const { boot, profile, game, problem, setProblem, setSetting, loadData, guard } = useStore();
  const [page, setPage] = useState<Page>("map");
  const [top, setTop] = useState(false);
  const { snap, prefs, refused } = useLive();
  const update = useUpdate();
  useAlerts();
  return (
    <div className="shell">
      <nav>
        <svg className="logo" viewBox="190 180 650 650" aria-hidden="true"><path d="M470 262H322a60 60 0 0 0-60 60v380a60 60 0 0 0 60 60h380a60 60 0 0 0 60-60V554" /><path d="M478 546 772 252M600 252h172v172" /></svg><h1>ExfilScout</h1>
        {Object.entries(PAGES).map(([k, v]) => <button key={k} aria-current={page === k ? "page" : undefined} onClick={() => setPage(k as Page)}>{v}</button>)}
        <div className="right">
          {update.version && <button className="main" disabled={update.installing} title="ExfilScout closes, installs the new version and opens again" onClick={() => void update.install(update.version!)}>{update.installing ? "Updating…" : `Update to ${update.version}`}</button>}
          <GameStatus onSettings={() => setPage("settings")} />
          <button className="pin-top" aria-pressed={top} title="Keep ExfilScout above other windows" onClick={() => (setTop(!top), void getCurrentWindow().setAlwaysOnTop(!top))}>On top</button>
          <select aria-label="Profile" value={profile?.id ?? ""} onChange={(e) => void setSetting("profile", Number(e.target.value))}>{boot?.profiles.map((p) => <option key={p.id} value={p.id}>{p.name === MODE_NAMES[p.mode] ? p.name : `${p.name} (${MODE_NAMES[p.mode]})`}</option>)}</select>
        </div>
      </nav>
      <main key={page}>
        {update.installing && <div role="status" className="alert calm">Updating ExfilScout to {update.version}. It closes for a few seconds and opens again by itself.</div>}
        {problem && <div role="alert" className="alert"><span>{problem}</span><button onClick={() => setProblem(undefined)}>Close</button></div>}
        {page === "settings" ? <Settings refused={refused} update={update} /> : !game ? <p className="loading">{problem ? <button onClick={() => (setProblem(undefined), void guard(loadData()))}>Download game data again</button> : "Downloading game data…"}</p> : { map: <MapPage snap={snap} prefs={prefs} />, quests: <Quests onMap={() => setPage("map")} />, items: <Items />, ammo: <Ammo />, guns: <Guns />, hideout: <Hideout />, traders: <Traders />, stats: <Stats /> }[page]}
      </main>
    </div>
  );
}

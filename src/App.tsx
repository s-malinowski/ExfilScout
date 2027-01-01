import { useAlerts } from "./alerts";
import { Ammo } from "./Ammo";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Gear } from "./Gear";
import { distance, mapFor, maps } from "./geo";
import type { Fix } from "./ground";
import { GuideView } from "./Guide";
import { buildFor, Guns, NEED } from "./Guns";
import { Hideout, useNow } from "./Hideout";
import { findItems, Items } from "./Items";
import { Keys } from "./Keys";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useLive } from "./live";
import { packing, resultsOf, spots, taskMaps, trips } from "./logic";
import { COLORS, DEFAULTS, goalOf, LAYERS, MapView, type MapPrefs, type Mark, type Snap } from "./MapView";
import { Objectives, Quests, StateSelect } from "./Quests";
import { Raids } from "./Raids";
import { MODE_NAMES, Settings } from "./Settings";
import { Setup } from "./Setup";
import { useSquad } from "./Squad";
import { Outcome, Stats } from "./Stats";
import { useStore } from "./state";
import { Traders } from "./Traders";
import { useUpdate } from "./update";
import { report } from "./report";
import { Copy, Face, Glyph, Icon, Info, Safe } from "./ui";
import type { Objective, Task } from "./data";
import type { Nav } from "./way";
import { Ways } from "./Ways";

const PAGES = { map: "Map", raids: "Raids", quests: "Tasks", items: "Items", keys: "Keys", ammo: "Ammo", guns: "Guns", gear: "Gear", hideout: "Hideout", traders: "Traders", stats: "Stats", settings: "Settings" };
type Page = keyof typeof PAGES;

/** `local`: the task is tied to the open map, so it can be guided to and hidden. */
function TaskCard({ task, map, local, onBuild }: { task: Task; map?: string; local: boolean; onBuild: (o: Objective) => void }) {
  const { game, docs, setDoc, setTarget, target } = useStore();
  const hidden = docs.hiddenTasks ?? [];
  const off = hidden.includes(task.id);
  const here = spots(task, map, docs);
  const guiding = target[0]?.label === task.name;
  const left = task.objectives.filter((o) => (docs.counts?.[o.id] ?? 0) < (o.count ?? 1)).length;
  return (
    <details className={`quest ${off ? "muted" : ""} ${guiding ? "guiding" : ""}`}>
      <summary><Face trader={game?.traders[task.trader]} size={30} /><span>{task.name}<small>{left} left</small></span>
        {local && <button className="tool" aria-pressed={guiding} aria-disabled={!here.length} aria-label={`Guide me to ${task.name}`} title={guiding ? "Stop guiding" : here.length ? "Guide me: ring the spots and point the compass at them" : "No known spot on this map"} onClick={(e) => (e.preventDefault(), here.length && setTarget(guiding ? [] : here))}><Glyph n="aim" /></button>}
        {/* A hidden task always has a way back, also once it has no spot left. */}
        {(local || off) && <button className="tool" aria-label={`${off ? "Show" : "Hide"} ${task.name}`} title={off ? "Show" : "Hide on the map, in Bring and in the raid plan"} onClick={(e) => (e.preventDefault(), setDoc("hiddenTasks", off ? hidden.filter((t) => t !== task.id) : [...hidden, task.id]))}><Glyph n={off ? "hidden" : "eye"} /></button>}</summary>
      <Objectives task={task} onBuild={onBuild} /><StateSelect task={task} />
    </details>
  );
}

/** Where most of the accepted tasks can be moved forward in one raid. */
function Trips({ map }: { map?: string }) {
  const { game, status, docs, setMap, setTarget } = useStore();
  const list = useMemo(() => (game ? trips(game.tasks, status, docs, (id) => mapFor(game.maps[id]?.normalizedName ?? "")?.key ?? id).filter((t) => t.maps.some((m) => game.maps[m])).slice(0, 6) : []), [game, status, docs.counts]);
  if (!game || !list.length) return null;
  return <details className="group trips" open><summary><h3>Where to go</h3><small>{list.length}</small></summary><ol>{list.map((t) => {
    const to = t.maps.find((m) => game.maps[m])!, here = !!map && t.maps.includes(map);
    return <li key={to}><button aria-pressed={here} title={t.tasks.map((x) => x.name).join("\n")} onClick={() => { if (!here) setTarget([]), setMap(game.maps[to].normalizedName); }}><b>{game.maps[to].name}</b><span>{t.tasks.length === 1 ? "1 task" : `${t.tasks.length} tasks`}<small>{t.whole.length ? `${t.whole.length} can be finished` : ""}</small></span></button></li>;
  })}</ol></details>;
}

/** Asks about the raid that just ended, until it is answered or an hour old. */
function LastRaid() {
  const { game, raids, docs } = useStore();
  const now = useNow(30_000), raid = raids.find((r) => !r.hidden);
  if (!raid?.ended_at || resultsOf(docs)[raid.raid_id] || now - Date.parse(raid.ended_at.replace(" ", "T")) > 3_600_000) return null;
  return <div className="last-raid"><b>{Object.values(game?.maps ?? {}).find((m) => m.nameId.toLowerCase() === raid.location.toLowerCase())?.name ?? raid.location}</b><Outcome raid={raid.raid_id} /></div>;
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

function MapPage({ snap, prefs, nav, onBuild }: { snap: Snap; prefs: MapPrefs; nav: Nav; onBuild: (o: Objective) => void }) {
  const { game, quests, map: name, setMap, status, docs, setDoc, target, setTarget, pin, setProblem, guard, position, inRaid, unplaced, seen, setSeen } = useStore();
  const [follow, setFollow] = useState(true);
  const [layers, setLayers] = useState(false);
  const [loot, setLoot] = useState("");
  const [reading, setReading] = useState(true);
  const [draft, setDraft] = useState<Fix>();
  const [gaps, setGaps] = useState<Mark[]>([]);
  const map = game && Object.values(game.maps).find((m) => m.normalizedName === name);
  const save = (p: Partial<MapPrefs>) => setDoc(`map:${name}`, { ...prefs, ...p });
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const groups = Map.groupBy<string, Task>(game ? Object.values(game.tasks).filter((t) => status[t.id] === "active") : [], (t) => (!taskMaps(t).length ? "Any map" : map && taskMaps(t).includes(map.id) ? "On this map" : "Other maps"));
  const kinds = [...Map.groupBy(map?.lootContainers ?? [], (c) => c.lootContainer)].sort((a, b) => b[1].length - a[1].length);
  const can = new Set(map?.lootLoose.flatMap((l) => l.items));
  const toggle = (kind: string) => void guard(invoke("toggle_window", { kind }));
  const { route } = snap, goal = goalOf(snap), task = goal?.task ? game?.tasks[goal.task] : undefined, planned = !!target[0]?.step;
  const near = position && goal ? (route ? `, ${Math.round(route.length + route.rest)} m` : `, ${Math.round(distance(position, goal))} m straight`) : "";
  const guide = goal ? `${planned ? `Stop ${goal.step}, ${goal.label}: ${target.length} left` : `${goal.label}${target.length > 1 ? `: ${target.length} spots` : ""}`}${near}${position ? "" : ". Take a screenshot in raid to see the way."}` : "";
  const shown = useMemo(() => (gaps.length ? { ...snap, marks: [...snap.marks, ...gaps] } : snap), [snap, gaps]);
  const fixes = useMemo(() => (layers ? [...nav.fixes, ...(draft ? [draft] : [])] : undefined), [layers, nav, draft]);
  // Layers this map has nothing for are greyed out, so a dead button is never a mystery.
  const sides = new Set(map?.extracts.map((e) => e.faction));
  const has: Record<string, boolean> = !map ? {} : {
    quests: (groups.get("On this map") ?? []).some((t) => spots(t, map.id, docs).length), pmc: sides.has("pmc"), scav: sides.has("scav"), shared: sides.has("shared"), names: map.extracts.length > 0, transits: map.transits.length > 0,
    bosses: map.bosses.length > 0, spawnPmc: map.spawns.length > 0, spawnScav: map.spawns.length > 0, locks: map.locks.length > 0, owned: map.locks.some((l) => docs.owned?.[l.key]), hazards: map.hazards.some((h) => h.outline?.length), btr: map.btrStops.length > 0,
  };
  const unknown = game ? Object.keys(quests).filter((id) => quests[id].state === "active" && !game.tasks[id]).length : 0;
  const hint = unplaced ? "No position yet. Take another screenshot after you spawn." : inRaid && !position ? "Press your screenshot key to see where you are." : "";
  return (
    <section className={`map-page ${layers || (task && reading) ? "with-layers" : ""}`}>
      <MapView snap={shown} follow={follow} onTarget={setTarget} onPin={pin} onProblem={setProblem} padded right={task && reading ? 280 : 0} fixes={fixes} onDraw={draft && ((p, floor) => setDraft({ ...draft, floor: draft.points.length ? draft.floor : floor, points: [...draft.points, p] }))} />
      <aside className="side tasks">
        <select className="pick-map" aria-label="Map" value={name} onChange={(e) => (setTarget([]), setDraft(undefined), setGaps([]), setMap(e.target.value))}>{maps.flatMap((m) => [m.key, ...(m.altMaps ?? [])]).map((k) => [k, game && Object.values(game.maps).find((m) => m.normalizedName === k)?.name] as const).filter(([, n]) => n).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        {map && <small>{map.raidDuration} min · {map.players} players</small>}
        {!inRaid && <LastRaid />}
        {!inRaid && <Trips map={map?.id} />}
        {map && <Bring map={map.id} />}
        {["On this map", "Any map", "Other maps"].map((g) => {
          const local = g === "On this map", marked = new Set(local ? groups.get(g)?.filter((t) => spots(t, map?.id, docs).length) : []);
          const list = (groups.get(g) ?? []).sort((a, b) => Number(marked.has(b)) - Number(marked.has(a)));
          const hidden = docs.hiddenTasks ?? [];
          // Only tasks with something on the map are hidden at once; all of them come back.
          const none = [...marked].every((t) => hidden.includes(t.id)), any = list.some((t) => hidden.includes(t.id));
          return list.length > 0 && <details key={g} className="group" open={local}><summary><h3>{g}</h3><small>{list.length}</small>{local && (marked.size > 0 || any) && <button className="tool" aria-label={none ? "Show all" : "Hide all"} title={none ? "Show all" : "Hide all"} onClick={(e) => (e.preventDefault(), setDoc("hiddenTasks", none ? hidden.filter((h) => !list.some((t) => t.id === h)) : [...new Set([...hidden, ...[...marked].map((t) => t.id)])]))}><Glyph n={none ? "hidden" : "eye"} /></button>}</summary>{list.map((t) => <TaskCard key={t.id} task={t} map={map?.id} local={local} onBuild={onBuild} />)}</details>;
        })}
        {unknown > 0 && <p className="fresh">{unknown} new {unknown === 1 ? "task" : "tasks"} <Info text="Accepted in the game, but the task data does not have it yet. It shows up here on its own." /></p>}
        {!groups.size && <p className="empty">No active tasks. Import your logs in Settings.</p>}
      </aside>
      <div className="map-tools" role="toolbar" aria-label="Map tools">
        {target.length > 0 && <button className="main" onClick={() => setTarget([])}>Stop guiding</button>}
        {task && <button aria-pressed={reading} onClick={() => setReading(!reading)}>Guide</button>}
        <button aria-pressed={follow} onClick={() => setFollow(!follow)}>Follow me</button>
        <button onClick={() => toggle("minimap")}>Minimap</button>
        <button onClick={() => toggle("compass")}>Compass</button>
        <button aria-pressed={layers} onClick={() => (setLayers(!layers), setDraft(undefined), setGaps([]))}>Layers</button>
      </div>
      {(guide || hint) && <div className="hint" role="status">{unplaced ? hint : guide || hint}{!!route?.notes.length && <small>{route.notes.join(" · ")}</small>}
        {planned && <span className="field"><button title="Leave out this stop and go on to the next" onClick={() => setTarget(target.slice(1))}>Next stop</button>
          {position && <button title="Put the stops that are left into the shortest order from where you are" onClick={() => setTarget(target.map((t) => ({ ...t, open: true })))}>Replan</button>}</span>}
      </div>}
      {task && reading && !layers && <aside className="side layers"><h3>{task.name}</h3><GuideView key={task.id} task={task} objective={goal!.objective} /></aside>}
      {layers && <aside className="side layers">
        <h3>Show on the map <Info text="Alt + right click marks a spot, up to three. Right click a mark to remove it. Marks also show on the minimap, compass and phone." /></h3>
        <div className="chips">{LAYERS.map(([k, label]) => <button key={k} aria-pressed={prefs.on.includes(k)} disabled={!has[k]} title={has[k] ? undefined : k === "owned" ? "Mark keys you own on the Keys page first" : "Nothing to show on this map"} style={{ "--c": COLORS[k] ?? "var(--dim)" } as CSSProperties} onClick={() => save({ on: flip(prefs.on, k) })}>{label}</button>)}</div>
        <label>Marker size <input type="range" min={0.6} max={2} step={0.1} value={prefs.size} onChange={(e) => save({ size: Number(e.target.value) })} /></label>
        {map && map.btrStops.length > 0 && prefs.on.includes("btr") && <><h3>BTR seen at stop</h3><div className="field">{map.btrStops.map((_, i) => <button key={i} aria-pressed={seen?.map === map.id && seen.stop === i} onClick={() => setSeen({ map: map.id, stop: i, time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) })}>{i + 1}</button>)}</div></>}
        {map && <Ways key={map.id} map={map} nav={nav} draft={draft} setDraft={setDraft} setGaps={setGaps} />}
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
  const { boot, game, map: name, inRaid, raidStart, scav } = useStore();
  const now = useNow();
  if (boot && !boot.logs?.exists) return <button className="state bad" onClick={onSettings}>Game logs not found</button>;
  const map = game && Object.values(game.maps).find((m) => m.normalizedName === name);
  const left = map && raidStart ? Math.ceil(map.raidDuration - (now - raidStart) / 60_000) : 0;
  const time = `${scav ? "≤ " : ""}${left} min left`, text = inRaid ? `${map?.name ?? "In raid"}${scav ? ", Scav" : ""}${left > 0 ? `, ${time}` : ""}` : "Not in raid";
  return <span className={`state ${inRaid ? "live" : "idle"}`} title={text}>{inRaid && left > 0 ? <><span className="place">{map?.name ?? "In raid"}</span>{time}</> : text}</span>;
}

export function App() {
  const { boot, profile, game, problem, setProblem, setSetting, setDoc, loadData, guard, wanted } = useStore();
  const [page, setPage] = useState<Page>("map");
  const [top, setTop] = useState(false);
  const [need, setNeed] = useState(NEED);
  const { snap, prefs, refused, nav } = useLive();
  const update = useUpdate();
  useAlerts();
  useSquad();
  useEffect(() => { if (wanted) setPage("quests"); }, [wanted]);
  const onBuild = (o: Objective) => (setDoc("build", buildFor(o)), setPage("guns"));
  return (
    <div className="shell">
      <nav>
        <svg className="logo" viewBox="190 180 650 650" aria-hidden="true"><path d="M470 262H322a60 60 0 0 0-60 60v380a60 60 0 0 0 60 60h380a60 60 0 0 0 60-60V554" /><path d="M478 546 772 252M600 252h172v172" /></svg><h1>ExfilScout</h1>
        {Object.entries(PAGES).map(([k, v]) => <button key={k} aria-current={page === k ? "page" : undefined} onClick={() => setPage(k as Page)}>{v}</button>)}
        <div className="right">
          {update.version && <button className="new" disabled={update.installing} aria-label={`Update to ${update.version}`} title={`Version ${update.version}${boot?.settings.autoUpdate === false ? "" : " installs when you close ExfilScout"}. Click to restart into it now`} onClick={() => void update.install()}><Glyph n="update" /></button>}
          <GameStatus onSettings={() => setPage("settings")} />
          <button className="pin-top" aria-pressed={top} aria-label="On top" title="Keep ExfilScout above other windows" onClick={() => (setTop(!top), void getCurrentWindow().setAlwaysOnTop(!top))}><Glyph n="pin" /></button>
          <select aria-label="Profile" value={profile?.id ?? ""} onChange={(e) => void setSetting("profile", Number(e.target.value))}>{boot?.profiles.map((p) => <option key={p.id} value={p.id}>{p.name === MODE_NAMES[p.mode] ? p.name : `${p.name} (${MODE_NAMES[p.mode]})`}</option>)}</select>
        </div>
      </nav>
      <main key={page}>
        {update.installing && <div role="status" className="alert calm">Updating to {update.version}. ExfilScout restarts by itself.</div>}
        {problem && <div role="alert" className="alert"><span>{problem}</span><Copy label="Copy a problem report" title="App and Windows version, screen size and the last errors. Nothing about you." text={() => report(profile ? MODE_NAMES[profile.mode] : "no profile")} /><button onClick={() => setProblem(undefined)}>Close</button></div>}
        <Safe report={() => report(profile ? MODE_NAMES[profile.mode] : "no profile")}>{page === "settings" ? <Settings refused={refused} update={update} /> : page === "map" && boot?.settings.setup === false ? <Setup /> : !game ? <p className="loading">{problem ? <button onClick={() => (setProblem(undefined), void guard(loadData()))}>Download game data again</button> : "Downloading game data…"}</p> : { map: <MapPage snap={snap} prefs={prefs} nav={nav} onBuild={onBuild} />, raids: <Raids onMap={() => setPage("map")} />, quests: <Quests onMap={() => setPage("map")} onBuild={onBuild} />, items: <Items />, keys: <Keys onMap={() => setPage("map")} />, ammo: <Ammo onGuns={(n) => (setNeed({ ...NEED, ...n }), setDoc("build", null), setPage("guns"))} />, guns: <Guns need={need} setNeed={setNeed} />, gear: <Gear />, hideout: <Hideout />, traders: <Traders />, stats: <Stats /> }[page]}</Safe>
      </main>
    </div>
  );
}

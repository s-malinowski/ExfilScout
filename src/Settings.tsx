import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useState, type KeyboardEvent } from "react";
import { NAMES, type Mode } from "./data";
import { HOTKEYS, OVERLAY } from "./live";
import type { Overlay } from "./MapView";
import { openUrl } from "./open";
import { PhoneLink } from "./Squad";
import { useStore } from "./state";
import { report } from "./report";
import { Copy, Info, Tabs } from "./ui";
import type { Update } from "./update";

export const MODE_NAMES: Record<Mode, string> = { regular: "PvP", pve: "PvE", "pvp-season": "Season" };

/** Turns a key press into the form the hotkey service expects. */
const combo = (e: KeyboardEvent) => {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
  return [...mods, e.code.replace(/^Key|^Digit/, "")].join("+");
};

/** The language the game runs in: names from the game follow it, the interface stays in English. */
export function Languages() {
  const { names, readable, setSetting } = useStore();
  return <><div className="field"><label>Game <select value={names} onChange={(e) => void setSetting("names", e.target.value)}>{Object.entries(NAMES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label><Info text="The language the game is set to. Names then match what you see in the game, and the price check can read them." /></div>
    {!readable && <p>Windows cannot read this language, so some names may be missed. Add it in Windows under Language.</p>}</>;
}

/** What the game does not log. */
export function Character() {
  const { docs, setDoc } = useStore();
  return <div className="field"><label>Level <input type="number" min={1} max={79} value={docs.level ?? 1} onChange={(e) => setDoc("level", Math.min(79, Math.max(1, Number(e.target.value) || 1)))} /></label>
    <label>Faction <select value={docs.faction ?? ""} onChange={(e) => setDoc("faction", e.target.value)}><option value="">Not set</option><option>USEC</option><option>BEAR</option></select></label>
    <label>Prestige <input type="number" min={0} max={6} value={docs.prestige ?? 0} onChange={(e) => setDoc("prestige", Number(e.target.value) || 0)} /></label></div>;
}

/** The two folders the game writes to, and the import of what is already there. */
export function GameFiles() {
  const { boot, setSetting, guard, refresh, reload } = useStore();
  const [note, setNote] = useState("");
  if (!boot) return null;
  const browse = async (key: string) => {
    const dir = await open({ directory: true });
    if (dir) await setSetting(key, dir);
  };
  const folder = (label: string, key: "logsPath" | "shotsPath", f: typeof boot.logs) => (
    <div className="field"><span>{label}</span><code>{f?.path ?? "Not found"}</code>{!f?.exists && <em className="minus">Not there</em>}<button onClick={() => void guard(browse(key))}>Change</button>{!!boot.settings[key] && <button onClick={() => void setSetting(key, "")}>Automatic</button>}</div>
  );
  const importLogs = async () => {
    setNote("Reading log history…");
    const r = await guard(invoke<{ sessions: number; applied: number; skipped: number }>("import_logs"));
    setNote(r ? `Sessions read: ${r.sessions}. Tasks updated: ${r.applied}.${r.skipped ? ` Skipped, unknown account: ${r.skipped}.` : ""}` : "");
    await guard(refresh().then(reload));
  };
  return <>
    {folder("Logs", "logsPath", boot.logs)}{folder("Screenshots", "shotsPath", boot.shots)}
    <div className="field"><button className="main" disabled={!boot.logs?.exists} onClick={() => void importLogs()}>Import from logs</button><span role="status">{note}</span></div>
  </>;
}

/** Every look at the map leaves a picture on the disk. This clears away those that only show where the player was. */
function CleanShots() {
  const { boot, setSetting, guard } = useStore();
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState("");
  const clean = async () => {
    setSure(false);
    const n = await guard(invoke<number>("clean_shots"));
    setNote(n === undefined ? "" : `Moved to the Recycle Bin: ${n}`);
  };
  return <div className="field">
    <label><input type="checkbox" checked={boot?.settings.cleanShots === true} onChange={(e) => void setSetting("cleanShots", e.target.checked)} /> Clear screenshots after a raid</label><Info text="Moves the screenshots of the raid that ended to the Recycle Bin. Only those with a position in their name, so pictures of your stash and menus stay." />
    {sure ? <button className="danger" onClick={() => void clean()}>Move all raid screenshots to the Recycle Bin</button> : <button disabled={!boot?.shots?.exists} onClick={() => (setNote(""), setSure(true))}>Clear old ones</button>}<span role="status">{note}</span>
  </div>;
}

export function Settings({ refused, update }: { refused: string[]; update: Update }) {
  const { boot, profile, setSetting, guard, refresh, loadData } = useStore();
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("regular");
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);
  const [version, setVersion] = useState("");
  const [checked, setChecked] = useState("");
  useEffect(() => void getVersion().then(setVersion), []);
  if (!boot || !profile) return null;
  const overlay = { ...OVERLAY, ...(boot.settings.overlay as Partial<Overlay> | undefined) };
  const hotkeys = (boot.settings.hotkeys as Record<string, string> | undefined) ?? {};
  const backup = async () => {
    const path = await save({ defaultPath: `exfilscout-${profile.name}.json`, filters: [{ name: "Profile backup", extensions: ["json"] }] });
    if (path) await invoke("export_profile", { id: profile.id, path }), setNote("Backup saved.");
  };
  const restore = async () => {
    const path = await open({ defaultPath: boot.copies, filters: [{ name: "Profile backup", extensions: ["json", "db"] }] });
    if (path) await setSetting("profile", await invoke<number>("import_profile", { path })), setNote("Backup loaded next to your profiles.");
  };
  return (
    <section className="page settings">
      <section className="group"><h2>Language</h2><div><Languages /></div></section>
      <section className="group"><h2>Character <Info text={"The game does not log your character or hideout level. Set the character here and the hideout on its own page."} /></h2><div>
      <Character />
      </div></section>
      <section className="group"><h2>Game files</h2><div>
      <GameFiles /><CleanShots />
      </div></section>
      <section className="group"><h2>Overlays <Info text={"Hold Alt and drag to move an overlay. Outside raids they stay hidden, except for a few seconds after you open one."} /></h2><div>
      <div className="field">{([["opacity", "Opacity", 0.15, 1, 0.05], ["scale", "Compass size", 0.8, 1.5, 0.05], ["range", "Minimap range, m", 25, 200, 5]] as const).filter(([k]) => k !== "range" || overlay.turn).map(([k, label, min, max, by]) => <label key={k}>{label} <input type="range" min={min} max={max} step={by} value={overlay[k]} onChange={(e) => void setSetting("overlay", { ...overlay, [k]: Number(e.target.value) })} /> {overlay[k]}</label>)}</div>
      <div className="field"><label>Minimap</label><Tabs label="Minimap shape" value={overlay.round ? "round" : "square"} onChange={(v) => void setSetting("overlay", { ...overlay, round: v === "round" })} options={[["square", "Square"], ["round", "Round"]]} />
        <Tabs label="Minimap direction" value={overlay.turn ? "turn" : "north"} onChange={(v) => void setSetting("overlay", { ...overlay, turn: v === "turn" })} options={[["north", "North up"], ["turn", "Turns with me"]]} /><Info text="A minimap that turns shows squad arrows without names, and marks cannot be set on it. Drag the edge of the minimap to resize it." /></div>
      <p>Alt + drag moves an overlay.</p>
      </div></section>
      <section className="group"><h2>Map on your phone <Info text={"Your live map in the phone's browser. Both devices need to be on the same network, and Windows may ask you to allow access once."} /></h2><div><PhoneLink /></div></section>
      <section className="group"><h2>Price check <Info text={"ExfilScout takes a small picture of the screen around your cursor and reads the name with Windows text recognition. Nothing is saved or sent."} /></h2><div>
      <div className="field"><Tabs label="Price check" value={boot.settings.hover ? "hover" : "key"} onChange={(v) => void setSetting("hover", v === "hover")} options={[["key", "Hover + key"], ["hover", "Hover only"]]} /></div>
      <p>{boot.settings.hover ? "Rest the cursor on an item" : `Point at an item and press ${hotkeys.price ?? HOTKEYS.price[1]}`}. Needs borderless mode.</p>
      </div></section>
      <section className="group"><h2>Hotkeys</h2><div>
      {Object.entries(HOTKEYS).map(([k, [label, standard]]) => <div key={k} className="field key"><label>{label} <input readOnly value={hotkeys[k] ?? standard} onKeyDown={(e) => { if (e.key === "Tab") return; e.preventDefault(); const c = e.key === "Backspace" ? "" : combo(e); if (c !== null) void setSetting("hotkeys", { ...hotkeys, [k]: c }); }} /></label>{refused.includes(k) && <em className="minus">Used by another app</em>}</div>)}
      <p>Click a field and press the keys. Backspace turns it off.</p>
      </div></section>
      <section className="group"><h2>Notifications <Info text={"ExfilScout has to be running. Hideout and restocks wait until your raid is over."} /></h2><div>
      <div className="field"><label><input type="checkbox" checked={boot.settings.alerts !== false} onChange={(e) => void setSetting("alerts", e.target.checked)} /> Hideout and timers</label>
        <label><input type="checkbox" checked={boot.settings.restocks !== false} onChange={(e) => void setSetting("restocks", e.target.checked)} /> Restocks</label><Info text="When a trader restocks whose offer you marked with a star under Traders." />
        <label><input type="checkbox" checked={boot.settings.raidStart !== false} onChange={(e) => void setSetting("raidStart", e.target.checked)} /> Raid start</label><Info text="When a raid is found, and about ten seconds before it starts. Only while you are out of the game window." /></div>
      </div></section>
      <section className="group"><h2>Updates <Info text={"ExfilScout asks GitHub for a new version when it starts, downloads it in the background and installs it when you close the app, never while the game is running. The arrow at the top of the window installs it right away."} /></h2><div>
      <div className="field"><label><input type="checkbox" checked={boot.settings.autoUpdate !== false} onChange={(e) => void setSetting("autoUpdate", e.target.checked)} /> Install automatically</label></div>
      <div className="field"><button onClick={() => (setChecked("Checking…"), void guard(update.check()).then((f) => setChecked(f ? `Version ${f.version} is available.` : f === null ? "Up to date." : "")))}>Check now</button><button onClick={() => openUrl("https://github.com/s-malinowski/ExfilScout/releases")}>What is new</button><span role="status">{checked || `Version ${version}`}</span></div>
      </div></section>
      <section className="group"><h2>Profiles <Info text="ExfilScout saves a copy every day you use it and keeps the last seven. Load backup opens their folder. What you load is added as new profiles; nothing is replaced." /></h2><div>
      <ul className="rows">{boot.profiles.map((p) => <li key={p.id}><button aria-pressed={p.id === profile.id} onClick={() => (setSure(false), void setSetting("profile", p.id))}><span>{p.name}</span><small>{MODE_NAMES[p.mode]}</small></button></li>)}</ul>
      <div className="field"><input aria-label="New profile name" placeholder="New profile name" value={name} onChange={(e) => setName(e.target.value)} /><select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>{Object.entries(MODE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button disabled={!name.trim()} onClick={() => void guard(invoke<number>("create_profile", { name, mode }).then((id) => (setName(""), setSetting("profile", id))))}>Add profile</button></div>
      <div className="field"><button onClick={() => void guard(backup())}>Save backup</button><button onClick={() => void guard(restore())}>Load backup</button>
        {sure ? <button className="danger" onClick={() => void guard(invoke("delete_profile", { id: profile.id }).then(() => (setSure(false), refresh())))}>Delete {profile.name} for good</button> : <button disabled={boot.profiles.length < 2} onClick={() => setSure(true)}>Delete profile</button>}<span role="status">{note}</span></div>
      </div></section>
      <section className="group"><h2>Something wrong? <Info text={"The report holds the app and Windows version, the mode you play, your screen size and the last errors, with your Windows user name cut out."} /></h2><div>
      <div className="field"><Copy label="Copy report" text={() => report(MODE_NAMES[profile.mode])} /><button onClick={() => openUrl("https://github.com/s-malinowski/ExfilScout/issues/new")}>Report it on GitHub</button></div>
      <p>Copy it, then paste it on GitHub. Nothing is sent by itself.</p>
      </div></section>
      <section className="group"><h2>Game data <Info text={"Prices, tasks and maps come from tarkov.dev. The last download also works offline. ExfilScout reads files the game writes to disk, and the screen when you check a price or mark the stash."} /></h2><div>
      <div className="field"><button onClick={() => (setNote("Downloading…"), void guard(loadData(true)).then(() => setNote("Data updated.")))}>Refresh now</button><span>From tarkov.dev</span></div>
      <p>A free fan project, not affiliated with Battlestate Games.</p>
      </div></section>
    </section>
  );
}

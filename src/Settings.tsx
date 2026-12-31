import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { Mode } from "./data";
import { HOTKEYS, OVERLAY } from "./live";
import type { Overlay } from "./MapView";
import { openUrl } from "./open";
import { PhoneLink } from "./Squad";
import { useStore } from "./state";
import { Tabs } from "./ui";
import type { Update } from "./update";

export const MODE_NAMES: Record<Mode, string> = { regular: "PvP", pve: "PvE", "pvp-season": "Season" };

/** Turns a key press into the form the hotkey service expects. */
const combo = (e: KeyboardEvent) => {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
  return [...mods, e.code.replace(/^Key|^Digit/, "")].join("+");
};

export function Settings({ refused, update }: { refused: string[]; update: Update }) {
  const { boot, profile, docs, setDoc, setSetting, guard, refresh, reload, loadData } = useStore();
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
  const browse = async (key: string) => {
    const dir = await open({ directory: true });
    if (dir) await setSetting(key, dir);
  };
  const folder = (label: string, key: "logsPath" | "shotsPath", f: typeof boot.logs) => (
    <div className="field"><span>{label}</span><code>{f?.path ?? "Not found"}</code>{!f?.exists && <em className="minus">This folder does not exist</em>}<button onClick={() => void guard(browse(key))}>Change</button>{!!boot.settings[key] && <button onClick={() => void setSetting(key, "")}>Detect automatically</button>}</div>
  );
  const importLogs = async () => {
    setNote("Reading log history…");
    const r = await guard(invoke<{ sessions: number; applied: number; skipped: number }>("import_logs"));
    setNote(r ? `Sessions read: ${r.sessions}. Tasks updated: ${r.applied}.${r.skipped ? ` Entries skipped because the account is unknown: ${r.skipped}.` : ""}` : "");
    await guard(refresh().then(reload));
  };
  const backup = async () => {
    const path = await save({ defaultPath: `exfilscout-${profile.name}.json`, filters: [{ name: "Profile backup", extensions: ["json"] }] });
    if (path) await invoke("export_profile", { id: profile.id, path }), setNote("Backup saved.");
  };
  const restore = async () => {
    const path = await open({ filters: [{ name: "Profile backup", extensions: ["json"] }] });
    if (path) await setSetting("profile", await invoke<number>("import_profile", { path })), setNote("Backup loaded as a new profile.");
  };
  return (
    <section className="page settings">
      <section className="group"><h2>Character</h2><div>
      <div className="field"><label>Level <input type="number" min={1} max={79} value={docs.level ?? 1} onChange={(e) => setDoc("level", Math.min(79, Math.max(1, Number(e.target.value) || 1)))} /></label>
        <label>Faction <select value={docs.faction ?? ""} onChange={(e) => setDoc("faction", e.target.value)}><option value="">Not set</option><option>USEC</option><option>BEAR</option></select></label>
        <label>Prestige <input type="number" min={0} max={6} value={docs.prestige ?? 0} onChange={(e) => setDoc("prestige", Number(e.target.value) || 0)} /></label></div>
      <p>The game does not log your character or hideout level, so set the character here and the hideout on its own page.</p>
      </div></section>
      <section className="group"><h2>Game files</h2><div>
      {folder("Logs", "logsPath", boot.logs)}{folder("Screenshots", "shotsPath", boot.shots)}
      <div className="field"><button className="main" disabled={!boot.logs?.exists} onClick={() => void importLogs()}>Import from logs</button><span role="status">{note}</span></div>
      </div></section>
      <section className="group"><h2>Overlays</h2><div>
      <div className="field">{([["opacity", "Opacity", 0.15, 1, 0.05], ["scale", "Compass size", 0.8, 1.5, 0.05], ["range", "Compass range in metres", 25, 100, 5]] as const).map(([k, label, min, max, by]) => <label key={k}>{label} <input type="range" min={min} max={max} step={by} value={overlay[k]} onChange={(e) => void setSetting("overlay", { ...overlay, [k]: Number(e.target.value) })} /> {overlay[k]}</label>)}</div>
      <p>Hold Alt and drag to move an overlay. Outside raids they stay hidden, except for a few seconds after you open one.</p>
      </div></section>
      <section className="group"><h2>Map on your phone</h2><div><PhoneLink /></div></section>
      <section className="group"><h2>Price check</h2><div>
      <div className="field"><Tabs label="Price check" value={boot.settings.hover ? "hover" : "key"} onChange={(v) => void setSetting("hover", v === "hover")} options={[["key", "Hover + key"], ["hover", "Hover only"]]} /></div>
      <p>{boot.settings.hover ? "Rest the cursor on an item in the game for a moment" : `Point at an item in the game and press ${hotkeys.price ?? HOTKEYS.price[1]}`}. A card with its price and what needs it appears next to the cursor.{!boot.settings.hover && " You can change the key under Hotkeys."}</p>
      <p>ExfilScout takes a small picture of the screen around your cursor and reads the name with Windows text recognition. Nothing is saved or sent. Run the game in borderless mode, with item names in English.</p>
      </div></section>
      <section className="group"><h2>Hotkeys</h2><div>
      {Object.entries(HOTKEYS).map(([k, [label, standard]]) => <div key={k} className="field key"><label>{label} <input readOnly value={hotkeys[k] ?? standard} onKeyDown={(e) => { if (e.key === "Tab") return; e.preventDefault(); const c = e.key === "Backspace" ? "" : combo(e); if (c !== null) void setSetting("hotkeys", { ...hotkeys, [k]: c }); }} /></label>{refused.includes(k) && <em className="minus">Another app already uses this key</em>}</div>)}
      <p>Click a field and press the new keys. Backspace turns a hotkey off.</p>
      </div></section>
      <section className="group"><h2>Notifications</h2><div>
      <div className="field"><label><input type="checkbox" checked={boot.settings.alerts !== false} onChange={(e) => void setSetting("alerts", e.target.checked)} /> Tell me when a craft or a timer ends</label></div>
      <p>ExfilScout has to be running. In a raid it waits until the raid is over.</p>
      </div></section>
      <section className="group"><h2>Updates</h2><div>
      <div className="field"><label><input type="checkbox" checked={boot.settings.autoUpdate !== false} onChange={(e) => void setSetting("autoUpdate", e.target.checked)} /> Install new versions by itself</label></div>
      <div className="field"><button onClick={() => (setChecked("Checking…"), void guard(update.check()).then((f) => setChecked(f ? `Version ${f.version} is available.` : f === null ? "You have the newest version." : "")))}>Check now</button><button onClick={() => openUrl("https://github.com/s-malinowski/ExfilScout/releases")}>What is new</button><span role="status">{checked || `You have version ${version}.`}</span></div>
      <p>ExfilScout asks GitHub for a new version when it starts. It never installs one while the game is running; a button at the top of the window appears instead.</p>
      </div></section>
      <section className="group"><h2>Profiles</h2><div>
      <ul className="rows">{boot.profiles.map((p) => <li key={p.id}><button aria-pressed={p.id === profile.id} onClick={() => (setSure(false), void setSetting("profile", p.id))}><span>{p.name}</span><small>{MODE_NAMES[p.mode]}</small></button></li>)}</ul>
      <div className="field"><input aria-label="New profile name" placeholder="New profile name" value={name} onChange={(e) => setName(e.target.value)} /><select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>{Object.entries(MODE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button disabled={!name.trim()} onClick={() => void guard(invoke<number>("create_profile", { name, mode }).then((id) => (setName(""), setSetting("profile", id))))}>Add profile</button></div>
      <div className="field"><button onClick={() => void guard(backup())}>Save backup</button><button onClick={() => void guard(restore())}>Load backup</button>
        {sure ? <button className="danger" onClick={() => void guard(invoke("delete_profile", { id: profile.id }).then(() => (setSure(false), refresh())))}>Yes, delete {profile.name} for good</button> : <button disabled={boot.profiles.length < 2} onClick={() => setSure(true)}>Delete this profile</button>}</div>
      </div></section>
      <section className="group"><h2>Game data</h2><div>
      <div className="field"><button onClick={() => (setNote("Downloading…"), void guard(loadData(true)).then(() => setNote("Data updated.")))}>Refresh now</button><span>Prices, tasks and maps come from tarkov.dev. The last download also works offline.</span></div>
      <p>ExfilScout is an independent, free fan project, not affiliated with Battlestate Games. It reads files the game writes to disk, and the screen near your cursor when you check a price.</p>
      </div></section>
    </section>
  );
}

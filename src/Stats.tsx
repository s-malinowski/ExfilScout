import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { useMemo } from "react";
import type { Run } from "./Hideout";
import { needs, nextTasks, resultsOf, ROUBLES, survival, taskMaps, type Result } from "./logic";
import { useStore } from "./state";
import { Badge, Bar, rub, Tile } from "./ui";

const week = (at: string) => {
  const d = new Date(at.replace(" ", "T"));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** One click says how a raid ended; a second one takes it back. */
export function Outcome({ raid }: { raid: string }) {
  const { docs, setDoc } = useStore();
  const all = resultsOf(docs);
  const set = (r: Result) => { const { [raid]: old, ...rest } = all; setDoc("results", old === r ? rest : { ...rest, [raid]: r }); };
  return <span className="outcome" role="group" aria-label="How the raid ended"><button aria-pressed={all[raid] === "survived"} onClick={() => set("survived")}>Survived</button><button className="died" aria-pressed={all[raid] === "died"} onClick={() => set("died")}>Died</button></span>;
}

export function Stats() {
  const { game, status, docs, quests, raids, profile, guard, reload } = useStore();
  const picks = useMemo(() => (game ? nextTasks(game.tasks, status).slice(0, 5) : []), [game, status]);
  if (!game || !profile) return null;
  const tasks = Object.values(game.tasks);
  const done = (list: typeof tasks) => list.filter((t) => status[t.id] === "complete").length;
  const group = (label: string, list: typeof tasks) => <li key={label}><span>{label}</span><Bar value={done(list)} max={list.length} /><b>{done(list)} / {list.length}</b></li>;
  const finished = tasks.filter((t) => quests[t.id]?.state === "complete");
  const money = finished.reduce((s, t) => s + t.finishRewards.items.filter((r) => r.item === ROUBLES).reduce((a, r) => a + r.count, 0), 0);
  const runs = ((docs.runs as Run[] | undefined) ?? []).filter((r) => r.collected);
  const live = raids.filter((r) => !r.hidden);
  const perMap = [...Map.groupBy(live, (r) => r.location)].sort((a, b) => b[1].length - a[1].length);
  const mapOf = (loc: string) => Object.values(game.maps).find((m) => m.nameId.toLowerCase() === loc.toLowerCase());
  const open = (loc: string) => { const m = mapOf(loc); return m ? tasks.filter((t) => ["active", "available"].includes(status[t.id]) && taskMaps(t).includes(m.id)).length : 0; };
  const days = [...Map.groupBy(live, (r) => r.at.slice(0, 10))].sort((a, b) => b[1].length - a[1].length);
  // A Scav has little to lose, so those raids are counted apart.
  const results = resultsOf(docs), [asScav, asPmc] = [live.filter((r) => r.scav), live.filter((r) => !r.scav)], lived = survival(asPmc, results), scavs = survival(asScav, results), percent = (n: number) => `${Math.round(n * 100)}%`;
  const chart = (rows: { at: string }[]) => {
    const w = [...Map.groupBy([...rows].sort((a, b) => a.at.localeCompare(b.at)), (r) => week(r.at))].slice(-12);
    const top = Math.max(1, ...w.map((x) => x[1].length));
    return w.length ? <div className="chart">{w.map(([k, v]) => <div key={k} title={`${k}: ${v.length}`}><b>{v.length}</b><i style={{ height: `${(v.length / top) * 100}%` }} /><small>{k}</small></div>)}</div> : <p className="empty">Nothing yet.</p>;
  };
  const fir = needs(game, status, docs).filter((n) => n.source === "hideout" && n.fir);
  const picture = async () => {
    const path = await save({ defaultPath: `exfilscout-${profile.name}.png`, filters: [{ name: "PNG picture", extensions: ["png"] }] });
    if (!path) return;
    const rows: [string, number, number][] = [["All tasks", done(tasks), tasks.length], ...Object.values(game.traders).map((t) => { const l = tasks.filter((x) => x.trader === t.id); return [t.name, done(l), l.length] as [string, number, number]; }).filter((r) => r[2])];
    const c = Object.assign(document.createElement("canvas"), { width: 900, height: 150 + rows.length * 44 });
    const g = c.getContext("2d")!;
    g.fillStyle = "#111918"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#e6ece5"; g.font = "600 32px Bahnschrift, sans-serif"; g.fillText(`${profile.name}, level ${docs.level ?? 1}`, 40, 60);
    g.fillStyle = "#93a69f"; g.font = "18px Segoe UI, sans-serif"; g.fillText(`${live.length} raids, ${finished.length} tasks from logs, made with ExfilScout`, 40, 92);
    rows.forEach(([name, n, max], i) => {
      const y = 130 + i * 44;
      g.fillStyle = "#e6ece5"; g.fillText(name, 40, y + 18); g.fillText(`${n} / ${max}`, 770, y + 18);
      g.fillStyle = "#30423e"; g.fillRect(240, y + 4, 500, 16); g.fillStyle = "#3fb39a"; g.fillRect(240, y + 4, (500 * n) / max, 16);
    });
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
    if (blob) await invoke("save_png", { path, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
  };
  return (
    <section className="page">
      <header className="tools"><h2>What to do next</h2><button onClick={() => void guard(picture())}>Save as picture</button></header>
      <div className="tiles">{picks.map((p) => <div key={p.task.id} className="tile"><small>{game.traders[p.task.trader]?.name}</small><strong>{p.task.name}</strong><Badge s={status[p.task.id]} /><ul>{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>)}</div>
      <h2>Progress</h2>
      <ul className="bars">{group("All tasks", tasks)}{group("Kappa", tasks.filter((t) => t.kappaRequired))}{tasks.some((t) => t.lightkeeperRequired) && group("Lightkeeper", tasks.filter((t) => t.lightkeeperRequired))}{Object.values(game.traders).map((t) => [t, tasks.filter((x) => x.trader === t.id)] as const).filter(([, l]) => l.length).map(([t, l]) => group(t.name, l))}</ul>
      <div className="split even">
        <div><h2>Completed per week</h2>{chart(finished.map((t) => quests[t.id]))}</div>
        <div><h2>Raids per week</h2>{chart(live)}</div>
      </div>
      <h2>Economy</h2>
      <div className="tiles"><Tile label="XP from tasks" value={finished.reduce((s, t) => s + t.experience, 0).toLocaleString("en-GB")} /><Tile label="Roubles from tasks" value={rub(money)} /><Tile label="Craft profit" value={rub(runs.reduce((s, r) => s + r.profit, 0))} /><Tile label="Crafts collected" value={runs.length} /><Tile label="FIR items for hideout" value={fir.reduce((s, n) => s + n.left, 0)} /></div>
      <h2>Raids</h2>
      <div className="tiles"><Tile label="Total" value={live.length}>{asScav.length > 0 && <span>{asScav.length} as Scav</span>}</Tile><Tile label="Most played map" value={perMap[0] ? (mapOf(perMap[0][0])?.name ?? perMap[0][0]) : "none"}>{perMap[0] && <span>{open(perMap[0][0])} open tasks</span>}</Tile><Tile label="Busiest day" value={days[0] ? `${days[0][0]} (${days[0][1].length})` : "none"} /><Tile label="Survived" value={lived.marked ? percent(lived.share) : "–"}><span>{lived.marked} marked</span></Tile>{scavs.marked > 0 && <Tile label="Survived as Scav" value={percent(scavs.share)}><span>{scavs.marked} marked</span></Tile>}</div>
      {lived.marked > 0 && <ul className="bars">{perMap.map(([loc, l]) => [loc, survival(l.filter((r) => !r.scav), results)] as const).filter(([, s]) => s.marked).map(([loc, s]) => <li key={loc}><span>{mapOf(loc)?.name ?? loc}</span><Bar value={s.share} max={1} /><b>{percent(s.share)}</b></li>)}</ul>}
      <table><thead><tr><th>Date</th><th>Map</th><th>Length</th><th>Result</th><th /></tr></thead><tbody>{raids.slice(0, 100).map((r) => (
        <tr key={r.raid_id} className={r.hidden ? "off" : ""}><td>{r.at.slice(0, 16)}</td><td>{mapOf(r.location)?.name ?? r.location}{r.scav && <small> Scav</small>}</td><td>{r.ended_at ? `${Math.round((Date.parse(r.ended_at.replace(" ", "T")) - Date.parse(r.at.replace(" ", "T"))) / 60000)} min` : ""}</td><td><Outcome raid={r.raid_id} /></td><td><button onClick={() => void guard(invoke("hide_raid", { profile: profile.id, raid: r.raid_id, hidden: !r.hidden }).then(reload))}>{r.hidden ? "Restore" : "Remove"}</button></td></tr>
      ))}</tbody></table>
    </section>
  );
}

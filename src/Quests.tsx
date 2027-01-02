import { openUrl } from "./open";
import { useEffect, useMemo, useState } from "react";
import type { Objective, Task } from "./data";
import { GuideView } from "./Guide";
import { chain, has, ROUBLES, spots, taskMaps, type Status } from "./logic";
import { useStore } from "./state";
import { Badge, Bar, Counter, Face, Glyph, Kappa, rub, STATUS, Tabs, typeGlyph } from "./ui";

export function Objectives({ task, onBuild }: { task: Task; onBuild?: (o: Objective) => void }) {
  const { docs, setCount } = useStore();
  const done = (o: Objective) => docs.counts?.[o.id] ?? 0;
  return (
    <ul className="objectives">
      {task.objectives.map((o) => {
        const max = o.count ?? 1;
        return (
          <li key={o.id} className={done(o) >= max ? "done" : ""}>
            {max > 1 ? <Counter label={o.description} value={done(o)} max={max} onChange={(n) => setCount(o.id, n)} />
              : <input type="checkbox" aria-label={o.description} checked={done(o) >= 1} onChange={(e) => setCount(o.id, e.target.checked ? 1 : 0)} />}
            <span><Glyph n={typeGlyph(o.type)} />{o.description}{o.optional && <em> (optional)</em>}{o.foundInRaid && <em> (found in raid)</em>}{onBuild && o.type === "buildWeapon" && <button className="link" onClick={() => onBuild(o)}>Build it for me</button>}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function StateSelect({ task }: { task: Task }) {
  const { quests, setQuest } = useStore();
  return (
    <select aria-label={`State of task ${task.name}`} value={quests[task.id]?.state ?? ""} onChange={(e) => void setQuest(task.id, e.target.value || null)}>
      <option value="">Automatic</option>
      {(["active", "complete", "failed", "locked"] as const).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
    </select>
  );
}

export function Quests({ onMap, onBuild }: { onMap: () => void; onBuild: (o: Objective) => void }) {
  const { game, status, docs, setDoc, setQuest, setMap, setTarget, wanted, openTask } = useStore();
  const [trader, setTrader] = useState("");
  const [tab, setTab] = useState<"" | Status>(wanted ? (status[wanted] ?? "") : "active");
  const [query, setQuery] = useState("");
  // A search starts in every state, and the open tab comes back after it.
  const [within, setWithin] = useState<"" | Status>("");
  const searching = !!query.trim(), show = searching ? within : tab;
  const [only, setOnly] = useState<"" | "kappaRequired" | "lightkeeperRequired">("");
  const [picked, setPicked] = useState(wanted);
  const [reading, setReading] = useState<string>();
  useEffect(() => () => openTask(undefined), [openTask]);
  const matching = useMemo(() => {
    if (!game) return [];
    // The search also matches items a task needs or gives.
    const names = (t: Task) => [t.name, ...t.objectives.flatMap((o) => [o.description, ...(o.items && o.items.length < 12 ? o.items : []).map((i) => game.items[i]?.name ?? "")]), ...t.finishRewards.items.map((r) => game.items[r.item]?.name ?? "")];
    return Object.values(game.tasks)
      .filter((t) => (!only || t[only]) && (!query.trim() || names(t).some((n) => has(n, query))))
      .sort((a, b) => depth(game.tasks, a.id) - depth(game.tasks, b.id) || a.minPlayerLevel - b.minPlayerLevel || a.name.localeCompare(b.name));
  }, [game, query, only]);
  if (!game) return null;
  const mine = matching.filter((t) => !trader || t.trader === trader);
  const list = mine.filter((t) => !show || status[t.id] === show);
  const count = (s: Status) => mine.filter((t) => status[t.id] === s).length;
  const task = picked ? game.tasks[picked] : list[0];
  const before = task ? chain(game.tasks, task.id) : [];
  const after = task ? Object.values(game.tasks).filter((t) => t.taskRequirements.some((r) => r.task === task.id)) : [];
  const place = task && taskMaps(task).map((m) => game.maps[m]).find((m) => m && spots(task, m.id, docs).length);
  const steps = (t: Task) => `${t.objectives.filter((o) => (docs.counts?.[o.id] ?? 0) >= (o.count ?? 1)).length}/${t.objectives.length}`;
  const link = (id: string) => <li key={id}><button className="link" onClick={() => setPicked(id)}>{game.tasks[id]?.name}</button><Badge s={status[id]} /></li>;
  return (
    <section className="page split">
      <div>
        <div className="faces">
          <button aria-pressed={!trader} onClick={() => setTrader("")}><b>All</b></button>
          {Object.values(game.traders).map((t) => [t, Object.values(game.tasks).filter((x) => x.trader === t.id)] as const).filter(([, l]) => l.length).map(([t, l]) => {
            const done = l.filter((x) => status[x.id] === "complete").length;
            return <button key={t.id} aria-pressed={trader === t.id} title={`${t.name}: ${done} of ${l.length} completed`} onClick={() => setTrader(trader === t.id ? "" : t.id)}><Face trader={t} size={40} /><small>{t.name}</small><Bar value={done} max={l.length} /></button>;
          })}
        </div>
        <header className="tools">
          <Tabs label="State" value={show} onChange={(v) => ((searching ? setWithin : setTab)(v), setPicked(undefined))} options={[["active", "Active", count("active")], ["available", "Available", count("available")], ["unsure", "Unconfirmed", count("unsure")], ["locked", "Locked", count("locked")], ["complete", "Completed", count("complete")], ...(count("failed") ? [["failed", "Failed", count("failed")] as [Status, string, number]] : []), ["", "All"]]} />
          <input type="search" placeholder="Task or item" value={query} onChange={(e) => (setQuery(e.target.value), e.target.value.trim() || setWithin(""))} />
          <select aria-label="Goal" value={only} onChange={(e) => setOnly(e.target.value as typeof only)}><option value="">Any goal</option><option value="kappaRequired">Kappa</option><option value="lightkeeperRequired">Lightkeeper</option></select>
        </header>
        {show === "unsure" && <p className="note">The game may not offer these yet.</p>}
        <ul className="list">
          {list.map((t) => (
            <li key={t.id}><button className={`node ${status[t.id]}`} aria-pressed={task?.id === t.id} onClick={() => setPicked(t.id)}>
              <Face trader={game.traders[t.trader]} size={34} />
              <span>{t.name}<small>{taskMaps(t).map((m) => game.maps[m]?.name).filter(Boolean).join(", ") || "Any map"}</small></span>
              {t.kappaRequired && <Kappa />}
              <small>{status[t.id] === "active" ? steps(t) : t.minPlayerLevel > 1 ? `Level ${t.minPlayerLevel}` : ""}</small>
              {!show && <Badge s={status[t.id]} />}
            </button></li>
          ))}
          {!list.length && <li className="empty">No tasks here.</li>}
        </ul>
      </div>
      <aside>
        {!task ? <p className="empty">Pick a task.</p> : (
          <>
            <header className="who"><Face trader={game.traders[task.trader]} size={48} /><div><h2>{task.name}</h2><small>{game.traders[task.trader]?.name}{task.minPlayerLevel > 1 ? `, from level ${task.minPlayerLevel}` : ""}</small></div><Badge s={status[task.id]} /></header>
            <div className="field">
              {status[task.id] === "active" ? <button className="main" onClick={() => void setQuest(task.id, "complete")}>Mark completed</button> : <button className="main" onClick={() => void setQuest(task.id, "active")}>Mark active</button>}
              {place && <button onClick={() => (setMap(place.normalizedName), setTarget(spots(task, place.id, docs)), onMap())}>Show on {place.name}</button>}
              {status[task.id] === "active" && place && <button onClick={() => setDoc("hiddenTasks", docs.hiddenTasks?.includes(task.id) ? docs.hiddenTasks.filter((t) => t !== task.id) : [...(docs.hiddenTasks ?? []), task.id])}>{docs.hiddenTasks?.includes(task.id) ? "Show on map" : "Hide on map"}</button>}
              {reading !== task.id && <><button onClick={() => setReading(task.id)}>Guide</button>{task.wikiLink && <button onClick={() => openUrl(task.wikiLink!)}>Wiki</button>}</>}
            </div>
            <h4>Objectives</h4>
            <Objectives task={task} onBuild={onBuild} />
            {reading === task.id && <><h4>Guide</h4><GuideView key={task.id} task={task} /></>}
            {task.neededKeys.length > 0 && <><h4>Keys</h4><ul>{[...new Set(task.neededKeys.flatMap((k) => k.keys ?? []))].map((k) => <li key={k}>{game.items[k]?.name}{docs.owned?.[k] ? <em> owned</em> : ""}</li>)}</ul></>}
            <h4>Rewards</h4>
            <ul><li>{task.experience.toLocaleString("en-GB")} XP</li>{task.finishRewards.traderStanding.map((r) => <li key={r.trader}>{game.traders[r.trader]?.name} {r.standing > 0 ? "+" : ""}{r.standing}</li>)}{task.finishRewards.items.map((r, i) => <li key={i}>{r.item === ROUBLES ? rub(r.count) : `${game.items[r.item]?.name} × ${r.count}`}</li>)}</ul>
            {before.length > 0 && <><h4>Comes after</h4><ul className="links">{before.map(link)}</ul></>}
            {after.length > 0 && <><h4>Unlocks</h4><ul className="links">{after.map((t) => link(t.id))}</ul></>}
            <h4>Wrong state?</h4><StateSelect task={task} />
          </>
        )}
      </aside>
    </section>
  );
}

const depths = new WeakMap<object, Map<string, number>>();
function depth(tasks: Record<string, Task>, id: string): number {
  let memo = depths.get(tasks);
  if (!memo) depths.set(tasks, (memo = new Map()));
  const known = memo.get(id);
  if (known !== undefined) return known;
  memo.set(id, 0); // guards against a cycle in the data
  const d = Math.max(-1, ...(tasks[id]?.taskRequirements ?? []).map((r) => depth(tasks, r.task))) + 1;
  memo.set(id, d);
  return d;
}

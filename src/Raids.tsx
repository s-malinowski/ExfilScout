import { useEffect, useMemo, useState } from "react";
import { distance } from "./geo";
import { GuideView } from "./Guide";
import { guides, titleOf } from "./guides";
import type { Task } from "./data";
import { toll } from "./logic";
import type { Target } from "./MapView";
import { closes, exits, kit, left, MOST, outline, PAID, rankMaps, sortMaps, type By, type Plan } from "./raid";
import { others } from "./mates";
import { Dot, SquadButton, SquadTile } from "./Squad";
import { useStore } from "./state";
import { Face, Glyph, Icon, Info, Tabs, typeGlyph } from "./ui";
import { arrange, navOf } from "./way";

/** Which map to play next, what to do there in which order, and what to take. */
export function Raids({ onMap }: { onMap: () => void }) {
  const { boot, game, status, docs, setDoc, squad, guard, map: openMap, setMap, position, setTarget } = useStore();
  const [found, setFound] = useState<Awaited<ReturnType<typeof arrange>> & { key: string; map: string; start: boolean }>();
  const [crew, setCrew] = useState(false);
  const by = squad.length ? ((docs.raidSort as By | undefined) ?? "best") : "best";
  const choices = useMemo(() => {
    const all = game ? sortMaps(rankMaps(game, status, docs, squad), by) : [];
    // Alone, a map without an accepted task is no raid to plan yet. In a squad it may still be worth it for the others.
    return squad.length ? all : [...all.filter((c) => c.ready.length), ...all.filter((c) => !c.ready.length)];
  }, [game, status, docs, squad, by]);
  const saved = docs.plan as Plan | undefined, choice = choices.find((c) => c.map.id === saved?.map) ?? choices[0], map = choice?.map;
  const plan = useMemo<Plan>(() => ({ exit: "", packed: [], ...(saved?.map === map?.id && saved), map: map?.id ?? "", pick: saved?.pick ?? [] }), [saved, map]);
  const save = (p: Partial<Plan>) => setDoc("plan", { ...plan, ...p });
  const nav = useMemo(() => navOf(boot?.settings, map), [boot?.settings, map]);
  const all = useMemo(() => game && map && outline(game, status, docs, map, plan), [game, status, docs, map, plan]);
  const start = position && map?.normalizedName === openMap ? position : undefined;
  // Ticking off the checklist changes the plan, but not the way.
  const key = JSON.stringify([map?.id, all?.goals.map((g) => g.objective), all?.exits.map((e) => e.name), start, nav, docs.owned]);
  useEffect(() => {
    if (!game || !map || !all || !all.exits.length) return;
    let live = true;
    const out = all.exits.map((e): Target => ({ x: e.position.x, y: e.position.y, z: e.position.z, label: e.name }));
    const owned = Object.keys(docs.owned ?? {}).filter((k) => docs.owned![k] > 0);
    // A way takes a second or more to work out and cannot be called off, so several picks in a row wait to be one question.
    const wait = setTimeout(() => void guard(arrange(map, nav, all.goals, out, owned, start).then((r) => live && setFound({ ...r, key, map: map.id, start: !!start }))), found?.map === map.id ? 400 : 0);
    return () => { live = false; clearTimeout(wait); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // The last way stays on screen while a new one is worked out, but a raid only starts with the new one.
  const route = found?.map === map?.id ? found : undefined, fresh = route?.key === key;
  if (!game) return null;
  if (!map || !all) return <section className="page"><SquadTile /><p className="empty">No active tasks. Import your logs in Settings.</p></section>;
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const ways = exits(map), last = route?.targets[route.targets.length - 1], exit = ways.find((e) => last && e.name === last.label && distance(e.position, last) < 1);
  const friends = others(game, squad, choice.ready, map);
  const pack = kit(game, status, docs, map, all.tasks.map((t) => t.id), all.exit ?? exit);
  const name = (ids: string[]) => `${game.items[ids[0]]?.name ?? "Unknown item"}${ids.length > 1 ? ` or ${ids.length - 1} other${ids.length > 2 ? "s" : ""}` : ""}`;
  // The map is named at the top already.
  const on = ` on ${map.name}`, short = (t: string) => (t.endsWith(on) ? t.slice(0, -on.length) : t);
  const things = [
    ...pack.items.map((i) => ({ id: i.item.join(), item: i.item[0], n: i.count, text: name(i.item), why: i.tasks.join(", "), miss: false })),
    ...pack.keys.map((k) => { const miss = !k.item.some((i) => docs.owned?.[i]); return { id: k.item.join(), item: k.item[0], n: 1, text: name(k.item), why: `${k.tasks.join(", ")}${miss ? ", not owned" : ""}`, miss }; }),
    ...pack.gear.map((g) => ({ id: g.text, item: undefined, n: 1, text: short(g.text), why: g.task, miss: false })),
  ];
  const packed = things.filter((t) => plan.packed.includes(t.id)).length, total = route?.legs.reduce((a, b) => a + b, 0) ?? 0;
  const go = () => {
    setDoc("plan", plan);
    setMap(map.normalizedName);
    setTarget(route!.targets);
    // The guides of the chosen tasks are fetched together now, so they are at hand in the raid.
    void guides(all.tasks.flatMap((t) => titleOf(t) ?? []), () => {}).catch(() => {});
    onMap();
  };
  const k = (n: number) => (n >= 500 ? `${Math.round(n / 1000).toLocaleString("en-GB")}k` : ""), later = squad.length ? choices.length : choices.filter((c) => c.ready.length).length;
  const maps = (list: typeof choices, ranked: boolean) => <ul className="maps">{list.map((c, i) => (
    <li key={c.map.id}><button className="map-row" title={[...c.reasons, c.who].filter(Boolean).join("\n")} aria-label={[c.map.name, ...c.reasons, ...c.warnings].join(", ")} aria-pressed={c === choice} onClick={() => save({ map: c.map.id, exit: "", packed: [] })}>
      <b>{ranked && i + 1}</b><span>{c.map.name}{c.warnings.map((w) => <span key={w} className="minus" title={w}><Glyph n="key" /></span>)}</span>
      <i>{c.ready.length ? `${c.gain.done}/${c.ready.length}` : ranked ? "" : c.accept.length}</i><i>{c.gain.opens || ""}</i><i>{k(c.gain.money)}</i><i>{k(c.gain.xp)}</i>{by !== "best" && <b>{c[by]}</b>}
    </button></li>
  ))}</ul>;
  const dots = (t: Task) => squad.filter((m) => m.active.includes(t.id)).map((m) => <Dot key={m.id} mate={m} />);
  /** One thing to do, in the route or beside it. */
  const row = (key: string, t: Task, text: string, more: { n?: number; metres?: number; objective?: string } = {}) => {
    const head = <>{more.n && <b>{more.n}</b>}<Face trader={game.traders[t.trader]} size={28} /><span>{t.name} {dots(t)}<small>{short(text)}</small></span>{more.metres !== undefined && <small>{Math.round(more.metres)} m</small>}</>;
    return <li key={key}>{more.objective ? <Step head={head}><GuideView task={t} objective={more.objective} /></Step> : <div>{head}</div>}</li>;
  };
  const picked = choice.ready.filter((t) => plan.pick!.includes(t.id)), full = picked.length === choice.ready.length, idle = choice.ready.length > 0 && !picked.length;
  const some = plan.pick!.filter((id) => !choice.ready.some((t) => t.id === id));
  const way = route?.targets.filter((t) => t.task && game.tasks[t.task]) ?? [], out = route?.legs[route.targets.length - (route.start ? 1 : 2)], cost = exit && toll(exit, game.items)?.full;
  return (
    <section className="page split plan">
      <div>
        {squad.length > 0 && <div className="tools sort"><Tabs label="Sort maps" value={by} onChange={(v) => setDoc("raidSort", v)} options={[["best", "Best"], ["shared", "Shared"], ["all", "All"]]} /><Info text="Best: what you can finish there and what it pays. Shared: tasks that two or more of you have. All: everyone's tasks added up." /></div>}
        {later > 0 && <><div className="map-row head" aria-hidden="true"><b /><span /><i title="Tasks you can finish, out of those you have there"><Glyph n="check" /></i><i title="Tasks this unlocks"><Glyph n="unlock" /></i><i title="Rewards in roubles">₽</i><i title="Experience">XP</i>{by !== "best" && <b />}</div>
          {maps(choices.slice(0, later), true)}</>}
        {later < choices.length && <><h4>To accept</h4>{maps(choices.slice(later), false)}</>}
      </div>
      <aside>
        <header className="who"><div><h2>{map.name}</h2><small><span title="Raid time"><Glyph n="clock" />{map.raidDuration} min</span> <span title="Players"><Glyph n="people" />{map.players}</span></small></div><SquadButton open={crew} onClick={() => setCrew(!crew)} /><button className="main" disabled={!fresh || idle} title={idle ? "Pick a task first" : undefined} onClick={go}>Start</button></header>
        {crew && <SquadTile />}
        {choice.ready.length > 0 && <><h4>Tasks <small>{picked.length}/{choice.ready.length}</small> {!full && <button className="link" onClick={() => save({ pick: [...some, ...choice.ready.map((t) => t.id)] })}>All</button>}{picked.length > 0 && <button className="link" onClick={() => save({ pick: some })}>Clear all</button>}</h4>
          <div className="picks">{choice.ready.map((t) => {
            const todo = left(t, map.id, docs);
            return <button key={t.id} aria-pressed={plan.pick!.includes(t.id)} title={[...todo.map((o) => short(o.description)), ...(closes(t, map.id, docs) ? [] : ["The rest is on other maps"])].join("\n")} onClick={() => save({ pick: flip(plan.pick!, t.id) })}>
              <Face trader={game.traders[t.trader]} size={32} /><span>{t.name} {dots(t)}</span>{[...new Set(todo.map((o) => typeGlyph(o.type)))].map((n) => <Glyph key={n} n={n} />)}
            </button>;
          })}</div></>}
        {choice.accept.length > 0 && <><h4>Accept <em>{choice.accept.length}</em></h4>
          <div className="bring">{[...new Set(choice.accept.map((t) => t.trader))].map((id) => {
            const who = game.traders[id]?.name, names = choice.accept.filter((t) => t.trader === id).map((t) => t.name);
            return <span key={id} role="img" title={[`${who}:`, ...names].join("\n")} aria-label={`${who}: ${names.join(", ")}`}><Face trader={game.traders[id]} size={32} /><b className="bubble">{names.length}</b></span>;
          })}</div></>}
        {idle ? <p className="empty">Pick tasks to get a route.</p> : <>
        <h4>Bring <small>{things.length ? `${packed}/${things.length}` : "nothing"}</small></h4>
        {things.length > 0 && <div className="bring">{things.map((t) => { const label = `${t.n > 1 ? `${t.n.toLocaleString("en-GB")} × ` : ""}${t.text}`; return <button key={t.id} className={t.miss ? "miss" : undefined} title={`${label}\n${t.why}`} aria-label={`${label}, ${t.why}`} aria-pressed={plan.packed.includes(t.id)} onClick={() => save({ packed: flip(plan.packed, t.id) })}>{t.item ? <Icon item={game.items[t.item]} size={38} /> : t.text}{t.n > 1 && <b>{t.n.toLocaleString("en-GB")}</b>}</button>; })}</div>}
        <h4>Route{route && <small title={`${route.onFoot ? "On foot" : "In straight lines"}, ${route.start ? "from where you are" : "from the first stop"}`}> {Math.round(total).toLocaleString("en-GB")} m{!route.onFoot && " straight"}</small>} <Info text="The app cannot know which extracts you get. Check them at the start of the raid." /></h4>
        {route?.problem && <p className="note" title={route.problem}>The map did not load, distances are straight.</p>}
        <ol className="steps" aria-busy={!fresh}>
          {!route && <li className="empty">Planning…</li>}
          {way.map((t, i) => {
            const many = all.goals.find((g) => g.objective === t.objective)?.at.length ?? 1, task = game.tasks[t.task!];
            return row(t.objective!, task, `${short(task.objectives.find((o) => o.id === t.objective)?.description ?? "")}${many > 1 ? ` (1 of ${many} places)` : ""}`, { n: t.step, metres: route!.legs[route!.start ? i : i - 1], objective: t.objective });
          })}
          <li className="out"><div><b><Glyph n="exit" /></b><span><select aria-label="Way out" value={plan.exit} onChange={(e) => save({ exit: e.target.value })}><option value="">{exit && !plan.exit ? `${exit.name}, nearest` : "Nearest free one"}</option><option value={PAID}>{exit && plan.exit === PAID ? `${exit.name}, nearest, paid too` : "Nearest, paid too"}</option>{[...new Set(ways.map((e) => e.name))].map((n) => { const cost = toll(ways.find((e) => e.name === n)!, game.items); return <option key={n} value={n}>{n}{cost ? `, ${cost.full}` : ""}</option>; })}</select>{cost && <small>{cost}</small>}</span>{out !== undefined && <small>{Math.round(out)} m</small>}</div></li>
        </ol>
        {all.rest.length > 0 && <><h4>On the way</h4><ol className="steps">{all.rest.map((r) => row(r.task.id + r.text, r.task, r.text))}</ol></>}
        {all.over.length > 0 && <><h4>Left out <Info text={`A route has at most ${MOST} stops. Pick fewer tasks to make room.`} /></h4><ol className="steps">{all.over.map((s) => row(s.objective, game.tasks[s.task], s.text))}</ol></>}
        </>}
        {friends.length > 0 && <><h4>Squad <Info text="What else they have on this map. Dots in your list mark the tasks you share." /></h4>
          <ul className="uses">{friends.map(({ mate, tasks }) => <li key={mate.id}><details className="mate"><summary><Dot mate={mate} /><b>{mate.name}</b><small>+{tasks.length}</small></summary>{tasks.map((t) => <small key={t.id}>{t.name}</small>)}</details></li>)}</ul></>}
      </aside>
    </section>
  );
}

/** Opens the guide, and downloads it, only when asked. */
function Step({ head, children }: { head: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}><summary>{head}</summary>{open && children}</details>;
}

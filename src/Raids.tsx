import { useEffect, useMemo, useState } from "react";
import { distance } from "./geo";
import { GuideView } from "./Guide";
import { guides, titleOf } from "./guides";
import { toll } from "./logic";
import type { Target } from "./MapView";
import { exits, kit, MOST, outline, PAID, rankMaps, sortMaps, type By, type Plan } from "./raid";
import { others } from "./mates";
import { Dot, SquadTile } from "./Squad";
import { useStore } from "./state";
import { Face, Icon, Info, Tabs } from "./ui";
import { arrange, navOf } from "./way";

/** Which map to play next, what to do there in which order, and what to take. */
export function Raids({ onMap }: { onMap: () => void }) {
  const { boot, game, status, docs, setDoc, squad, guard, map: openMap, setMap, position, setTarget } = useStore();
  const [route, setRoute] = useState<Awaited<ReturnType<typeof arrange>>>();
  const by = squad.length ? ((docs.raidSort as By | undefined) ?? "best") : "best";
  const choices = useMemo(() => (game ? sortMaps(rankMaps(game, status, docs, squad), by) : []), [game, status, docs, squad, by]);
  const saved = docs.plan as Plan | undefined, choice = choices.find((c) => c.map.id === saved?.map) ?? choices[0], map = choice?.map;
  const plan = useMemo<Plan>(() => (saved && saved.map === map?.id ? saved : { map: map?.id ?? "", skip: [], exit: "", packed: [] }), [saved, map]);
  const save = (p: Partial<Plan>) => setDoc("plan", { ...plan, ...p });
  const nav = useMemo(() => navOf(boot?.settings, map), [boot?.settings, map]);
  const all = useMemo(() => game && map && outline(game, status, docs, map, plan), [game, status, docs, map, plan]);
  const start = position && map?.normalizedName === openMap ? position : undefined;
  // Ticking off the checklist changes the plan, but not the way.
  const key = JSON.stringify([map?.id, all?.goals.map((g) => g.objective), all?.exits.map((e) => e.name), start, nav, docs.owned]);
  useEffect(() => {
    setRoute(undefined);
    if (!game || !map || !all || !all.exits.length) return;
    let live = true;
    const out = all.exits.map((e): Target => ({ x: e.position.x, y: e.position.y, z: e.position.z, label: e.name }));
    const owned = Object.keys(docs.owned ?? {}).filter((k) => docs.owned![k] > 0);
    void guard(arrange(map, nav, all.goals, out, owned, start).then((r) => live && setRoute(r)));
    return () => void (live = false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!game) return null;
  if (!map || !all) return <section className="page"><SquadTile /><p className="empty">No active tasks. Import your logs in Settings.</p></section>;
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const ways = exits(map), last = route?.targets[route.targets.length - 1], exit = ways.find((e) => last && e.name === last.label && distance(e.position, last) < 1);
  const friends = others(game, squad, choice.ready, map);
  const pack = kit(game, status, docs, map, all.tasks.map((t) => t.id), all.exit ?? exit);
  const name = (ids: string[]) => `${game.items[ids[0]]?.name ?? "Unknown item"}${ids.length > 1 ? ` or ${ids.length - 1} other${ids.length > 2 ? "s" : ""}` : ""}`;
  const things = [
    ...pack.items.map((i) => ({ id: i.item.join(), item: i.item[0], text: `${i.count.toLocaleString("en-GB")} × ${name(i.item)}`, why: i.tasks.join(", ") })),
    ...pack.keys.map((k) => ({ id: k.item.join(), item: k.item[0], text: name(k.item), why: `${k.tasks.join(", ")}${k.item.some((i) => docs.owned?.[i]) ? "" : ", not owned"}` })),
    ...pack.gear.map((g) => ({ id: g.text, item: undefined, text: g.text, why: g.task })),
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
  return (
    <section className="page split plan">
      <div>
        <SquadTile />
        {squad.length > 0 && <div className="tools sort"><Tabs label="Sort maps" value={by} onChange={(v) => setDoc("raidSort", v)} options={[["best", "Best"], ["shared", "Shared"], ["all", "All"]]} /><Info text="Best: what you can finish there and what it pays. Shared: tasks that two or more of you have. All: everyone's tasks added up." /></div>}
        <ul className="list">{choices.map((c, i) => (
          <li key={c.map.id}><button className="pick" title={c.who || undefined} aria-pressed={c === choice} onClick={() => save({ map: c.map.id, skip: [], exit: "", packed: [] })}>
            <b className="rank">{i + 1}</b><span>{c.map.name}<small>{c.reasons.join(" · ")}</small>{c.warnings.map((w) => <small key={w} className="minus">{w}</small>)}</span>{by !== "best" && <b className="sum">{c[by]}</b>}
          </button></li>
        ))}</ul>
      </div>
      <aside>
        <header className="who"><div><h2>{map.name}</h2><small>{map.raidDuration} min raid, {map.players} players</small></div><button className="main" disabled={!route} onClick={go}>Start</button></header>
        {choice.ready.length > 0 && <h4>Tasks</h4>}
        <ul className="uses">{choice.ready.map((t) => <li key={t.id}><label><input type="checkbox" checked={!plan.skip.includes(t.id)} onChange={() => save({ skip: flip(plan.skip, t.id) })} /><Face trader={game.traders[t.trader]} size={24} /><span>{t.name}</span>{squad.filter((m) => m.active.includes(t.id)).map((m) => <Dot key={m.id} mate={m} />)}</label></li>)}</ul>
        {choice.accept.length > 0 && <p>Accept first: {choice.accept.map((t) => `${t.name} (${game.traders[t.trader]?.name})`).join(", ")}</p>}
        {friends.length > 0 && <><h4>Squad <Info text="What else they have on this map. Dots in your list mark the tasks you share." /></h4>
          <ul className="uses">{friends.map(({ mate, tasks }) => <li key={mate.id}><details className="mate"><summary><Dot mate={mate} /><b>{mate.name}</b><small>+{tasks.length}</small></summary>{tasks.map((t) => <small key={t.id}>{t.name}</small>)}</details></li>)}</ul></>}
        <h4>Way out <Info text="The app cannot know which extracts you get. Check them at the start of the raid." /></h4>
        <select aria-label="Way out" value={plan.exit} onChange={(e) => save({ exit: e.target.value })}><option value="">Nearest free one</option><option value={PAID}>Nearest, paid too</option>{[...new Set(ways.map((e) => e.name))].map((n) => { const cost = toll(ways.find((e) => e.name === n)!, game.items); return <option key={n} value={n}>{n}{cost ? `, ${cost.full}` : ""}</option>; })}</select>
        <h4>Order{route && <small title={`${route.onFoot ? "On foot" : "In straight lines"}, ${start ? "from where you are" : "from the first stop"}`}> {Math.round(total).toLocaleString("en-GB")} m{!route.onFoot && " straight"}</small>}</h4>
        {route?.problem && <p className="note" title={route.problem}>The map did not load, distances are straight.</p>}
        {!ways.length ? <p className="empty">No known extracts.</p> : !route ? <p className="empty">Planning…</p> : <ol className="steps">{route.targets.map((t, i) => {
          const task = t.task ? game.tasks[t.task] : undefined, metres = route.legs[start ? i : i - 1], many = all.goals.find((g) => g.objective === t.objective)?.at.length ?? 1;
          const text = task?.objectives.find((o) => o.id === t.objective)?.description ?? (exit ? toll(exit, game.items)?.full : "");
          const head = <><b>{t.step}</b><span>{t.label}<small>{text}{many > 1 && ` (1 of ${many} places)`}</small></span>{metres !== undefined && <small>{Math.round(metres)} m</small>}</>;
          return <li key={t.step}>{task ? <Step head={head}><GuideView task={task} objective={t.objective} /></Step> : <div>{head}</div>}</li>;
        })}</ol>}
        {all.over.length > 0 && <p className="note">Over {MOST} stops, left out: {[...new Set(all.over.map((s) => s.label))].join(", ")}</p>}
        {all.rest.length > 0 && <><h4>On the way</h4><ul className="uses">{all.rest.map((r) => <li key={r.task.id + r.text}><span>{r.text}<small>{r.task.name}</small></span></li>)}</ul></>}
        <h4>Bring{things.length > 0 && <small> {packed}/{things.length}</small>}</h4>
        {things.length ? <ul className="uses">{things.map((t) => <li key={t.id}><label><input type="checkbox" checked={plan.packed.includes(t.id)} onChange={() => save({ packed: flip(plan.packed, t.id) })} />{t.item && <Icon item={game.items[t.item]} size={26} />}<span>{t.text}<small>{t.why}</small></span></label></li>)}</ul> : <p>Nothing special.</p>}
      </aside>
    </section>
  );
}

/** Opens the guide, and downloads it, only when asked. */
function Step({ head, children }: { head: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}><summary>{head}</summary>{open && children}</details>;
}

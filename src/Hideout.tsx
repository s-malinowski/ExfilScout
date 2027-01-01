import { useEffect, useMemo, useState } from "react";
import { has, profits, type Timer } from "./logic";
import { useStore } from "./state";
import { Stations } from "./Timers";
import { Icon, rub, span, Counter, Tabs } from "./ui";

export type Run = { id: string; craft: string; start: number; end: number; profit: number; collected?: number };

export const useNow = (every = 1000) => {
  const [now, set] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
};

export function Hideout() {
  const { game, docs, status, setDoc } = useStore();
  const [tab, setTab] = useState<"crafts" | "stations">(Object.keys(docs.hideout ?? {}).length ? "crafts" : "stations");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [idle, setIdle] = useState(false);
  const [station, setStation] = useState<string>();
  const now = useNow();
  const rows = useMemo(() => (game ? profits({ game, docs, status }) : []), [game, docs, status]);
  if (!game) return null;
  const runs = (docs.runs as Run[] | undefined) ?? [];
  const running = runs.filter((r) => !r.collected);
  const stars = (docs.stars as string[] | undefined) ?? [];
  const busy = new Set(running.map((r) => game.crafts.find((c) => c.id === r.craft)?.station));
  const shown = rows
    .filter((r) => (all || r.ready) && (!idle || !busy.has(r.craft.station)) && (!query || [r.craft.productItem, ...r.craft.requiredItems].some((i) => has(game.items[i.item]?.name ?? "", query))))
    .sort((a, b) => Number(stars.includes(b.craft.id)) - Number(stars.includes(a.craft.id)));
  // Crafting skill shortens production by 0.75% a level.
  const time = (s: number) => s * (1 - 0.0075 * Math.min(50, docs.skill ?? 0));
  const level = (id: string) => docs.hideout?.[id] ?? 0;
  const picked = station ? game.stations[station] : undefined;
  const next = picked?.levels.find((l) => l.level === level(picked.id) + 1);
  const timers = (docs.timers as Timer[] | undefined) ?? [], building = timers.find((t) => t.build?.station === picked?.id && t.build?.level === next?.level);
  return (
    <section className="page">
      <header className="tools">
        <Tabs label="View" value={tab} onChange={setTab} options={[["crafts", "Crafts"], ["stations", "Stations"]]} />
        {tab === "crafts" && <><input type="search" placeholder="Product or ingredient" value={query} onChange={(e) => setQuery(e.target.value)} /><button aria-pressed={all} onClick={() => setAll(!all)}>Show locked</button><button aria-pressed={idle} onClick={() => setIdle(!idle)}>Idle only</button><label>Crafting skill <input type="number" min={0} max={50} value={docs.skill ?? 0} onChange={(e) => setDoc("skill", Math.min(50, Math.max(0, Number(e.target.value) || 0)))} /></label></>}
      </header>
      {tab === "crafts" && <Stations now={now} />}
      {tab === "stations" && !Object.keys(docs.hideout ?? {}).length && <p className="note">Set each station once, the game does not log it.</p>}
      {running.length > 0 && <div className="tiles">{running.map((r) => {
        const c = game.crafts.find((x) => x.id === r.craft);
        const done = now >= r.end;
        return <div key={r.id} className={`tile ${done ? "ready" : ""}`}><small>{c && game.stations[c.station]?.name}</small><strong>{c && game.items[c.productItem.item]?.name}</strong><span>{done ? "Ready to collect" : `${span((r.end - now) / 1000)} left`}</span>
          <span><button onClick={() => setDoc("runs", runs.map((x) => (x.id === r.id ? { ...x, collected: Date.now() } : x)))} disabled={!done}>Collected</button> <button onClick={() => setDoc("runs", runs.filter((x) => x.id !== r.id))}>Cancel</button></span></div>;
      })}</div>}
      {tab === "crafts" && !shown.length && <p className="empty">Nothing matches. Are your levels set under Stations?</p>}
      {tab === "crafts" ? (
        <table className="crafts">
          <thead><tr><th /><th>Product</th><th>Station</th><th>Time</th><th>Cost</th><th>Sale</th><th>Profit</th><th>Per hour</th><th /></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.craft.id} className={r.ready ? "" : "off"}>
              <td><button className="star" aria-label="Favourite" aria-pressed={stars.includes(r.craft.id)} onClick={() => setDoc("stars", stars.includes(r.craft.id) ? stars.filter((s) => s !== r.craft.id) : [...stars, r.craft.id])}>★</button></td>
              <td><details><summary><Icon item={game.items[r.craft.productItem.item]} size={28} /> {game.items[r.craft.productItem.item]?.name} × {r.craft.productItem.count}</summary><ul>{r.inputs.map((i, n) => <li key={n}>{game.items[i.item]?.name} × {i.count}: {i.tool ? "tool, returned" : i.source.via === "none" ? "no price" : `${rub(i.source.cost * i.count)} (${i.source.via === "flea" ? "flea market" : `${game.traders[i.source.trader!]?.name}${i.source.via === "barter" ? ", barter" : ""}`})`}</li>)}{r.fee > 0 && <li>Flea fee: {rub(r.fee)}</li>}{r.craft.taskUnlock && status[r.craft.taskUnlock] !== "complete" && <li>Needs task: {game.tasks[r.craft.taskUnlock]?.name}</li>}</ul></details></td>
              <td>{game.stations[r.craft.station]?.name} {r.craft.level}</td><td>{span(time(r.craft.duration))}</td>
              {r.priced ? <><td>{rub(r.cost)}</td><td>{rub(r.sale)}</td><td className={r.profit > 0 ? "plus" : "minus"}>{rub(r.profit)}</td><td>{rub(r.perHour)}</td></> : <td colSpan={4}>At least one item has no price</td>}
              <td><button disabled={!r.ready || busy.has(r.craft.station)} onClick={() => setDoc("runs", [...runs, { id: crypto.randomUUID(), craft: r.craft.id, start: Date.now(), end: Date.now() + time(r.craft.duration) * 1000, profit: r.priced ? r.profit : 0 }])}>Start</button></td>
            </tr>
          ))}</tbody>
        </table>
      ) : (
        <div className="split">
          <div className="stations">{Object.values(game.stations).map((s) => (
            <div key={s.id} className={station === s.id ? "on" : ""}><button aria-pressed={station === s.id} onClick={() => setStation(s.id)}><img src={s.imageLink} alt="" width={44} height={44} /><span>{s.name}</span></button><Counter label={`${s.name} level`} value={level(s.id)} max={s.levels.length} onChange={(n) => setDoc("hideout", { ...docs.hideout, [s.id]: n })} /></div>
          ))}</div>
          <aside>
            {!picked ? <p className="empty">Pick a station.</p> : <>
              <h2>{picked.name}</h2>
              <label>Built level <select value={level(picked.id)} onChange={(e) => setDoc("hideout", { ...docs.hideout, [picked.id]: Number(e.target.value) })}>{[0, ...picked.levels.map((l) => l.level)].map((l) => <option key={l}>{l}</option>)}</select></label>
              {next ? <><h4>Level {next.level}, {span(next.constructionTime)}</h4>
                {building ? now >= building.end ? <button onClick={() => (setDoc("hideout", { ...docs.hideout, [picked.id]: next.level }), setDoc("timers", timers.filter((t) => t !== building)))}>Built</button> : <p>Ready in {span((building.end - now) / 1000)}</p> : next.constructionTime > 0 && <button title="Start this when you start building in the game" onClick={() => setDoc("timers", [...timers, { id: crypto.randomUUID(), name: `${picked.name}, level ${next.level}`, end: Date.now() + next.constructionTime * 1000, build: { station: picked.id, level: next.level } }])}>Start timer</button>}<ul>
                {next.itemRequirements.map((r, i) => <li key={i}>{game.items[r.item]?.name} × {r.count.toLocaleString("en-GB")}{!!r.attributes?.foundInRaid && <em> found in raid</em>}</li>)}
                {next.stationLevelRequirements.map((r) => <li key={r.station} className={level(r.station) >= r.level ? "done" : ""}>{game.stations[r.station]?.name} {r.level}</li>)}
                {next.traderRequirements.map((r, i) => <li key={i}>{game.traders[r.trader]?.name}, level {r.value ?? r.level}</li>)}
                {next.skillRequirements.map((r, i) => <li key={i}>{r.skill ?? r.name} {r.level}</li>)}
              </ul></> : <p>Fully upgraded.</p>}
              <h4>Active bonuses</h4>
              <ul>{[...Map.groupBy(Object.values(game.stations).flatMap((s) => s.levels.filter((l) => l.level <= level(s.id)).flatMap((l) => l.bonuses)), (b) => b.name)].map(([name, b]) => <li key={name}>{name}{b[0].type !== "StashSize" && b.some((x) => x.value) && `: ${+b.reduce((s, x) => s + x.value, 0).toFixed(2)}`}</li>)}</ul>
            </>}
          </aside>
        </div>
      )}
    </section>
  );
}

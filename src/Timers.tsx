import { useState } from "react";
import { bestTrader, coinTime, fleaPrice, steady, type Farm, type Timer, type Water } from "./logic";
import { useStore } from "./state";
import { rub, span } from "./ui";

export function Stations({ now }: { now: number }) {
  const { game, docs, setDoc } = useStore();
  const [name, setName] = useState("Scav case");
  const [hours, setHours] = useState(3);
  if (!game) return null;
  const { farm, water, coin, can, use } = steady(game);
  const f = { cards: 0, since: now, ...(docs.farm as Partial<Farm> | undefined) };
  const w = { filter: 100, since: now, ...(docs.water as Partial<Water> | undefined) };
  const timers = (docs.timers as Timer[] | undefined) ?? [];
  const drop = (t: Timer) => setDoc("timers", timers.filter((x) => x.id !== t.id));
  const per = coin && f.cards ? coinTime(coin.duration, f.cards) : 0;
  const made = per ? Math.min(3, (now - f.since) / 1000 / per) : 0;
  const price = coin ? Math.max(bestTrader(game.items[coin.productItem.item])?.priceRUB ?? 0, 0) : 0;
  const daily = per ? (86400 / per) * price : 0;
  const card = fleaPrice(Object.values(game.items).find((i) => i.normalizedName === "graphics-card"));
  const filled = can ? Math.min(1, (now - w.since) / 1000 / can.duration, use ? w.filter / use : 1) : 0;
  return (
    <div className="tiles">
      {coin && <div className="tile"><small>{farm?.name}</small><strong>{Math.floor(made)} of 3 coins</strong>
        <label>Graphics cards <input type="number" min={0} max={50} value={f.cards} onChange={(e) => setDoc("farm", { cards: Math.min(50, Math.max(0, Number(e.target.value) || 0)), since: docs.farm ? f.since : Date.now() })} /></label>
        {per > 0 && <><span>{made >= 3 ? "Full, stopped" : `Next coin in ${span((1 - (made % 1)) * per)}`}</span><span>{rub(daily)} a day</span>{card > 0 && daily > 0 && <span>Pays back in {Math.ceil((card * f.cards) / daily)} days</span>}<button onClick={() => setDoc("farm", { cards: f.cards, since: made >= 3 ? Date.now() : Date.now() - (made % 1) * per * 1000 })}>Collected</button></>}
      </div>}
      {can && <div className="tile"><small>{water?.name}</small><strong>{filled >= 1 ? "Canister ready" : docs.water ? `${Math.floor(filled * 100)}% full` : "Not running"}</strong>
        <span>Filter left: {Math.max(0, w.filter - (docs.water ? filled * use : 0)).toFixed(0)}%</span>
        {!!docs.water && filled < 1 && <span>{w.filter < use && filled >= w.filter / use ? "The filter is used up" : `Ready in ${span((1 - filled) * can.duration)}`}</span>}
        <span><button onClick={() => setDoc("water", { filter: Math.max(0, w.filter - (docs.water ? filled * use : 0)), since: Date.now() })}>{docs.water ? "Collected, restart" : "Start"}</button> <button onClick={() => setDoc("water", { filter: 100, since: Date.now() - filled * can.duration * 1000 })}>New filter</button></span>
      </div>}
      <div className="tile"><small>Your timers</small><label>Name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label><label>Hours <input type="number" min={0.1} max={200} step={0.1} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></label>
        <button disabled={!name.trim() || !(hours > 0)} onClick={() => setDoc("timers", [...timers, { id: crypto.randomUUID(), name: name.trim(), end: Date.now() + hours * 3_600_000 }])}>Start timer</button></div>
      {timers.map((t) => <div key={t.id} className={`tile ${now >= t.end ? "ready" : ""}`}><small>Timer</small><strong>{t.name}</strong><span>{now >= t.end ? "Done" : `${span((t.end - now) / 1000)} left`}</span>{t.build && now >= t.end ? <button onClick={() => (setDoc("hideout", { ...docs.hideout, [t.build!.station]: Math.max(docs.hideout?.[t.build!.station] ?? 0, t.build!.level) }), drop(t))}>Built</button> : <button onClick={() => drop(t)}>Remove</button>}</div>)}
    </div>
  );
}

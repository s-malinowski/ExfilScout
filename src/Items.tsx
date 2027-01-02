import { useMemo, useState } from "react";
import type { Item } from "./data";
import { advise } from "./advice";
import { ammoOf, bartersWith, bestTrader, bleeding, bleeds, damage, fleaPrice, has, MONEY, needs, plain, trend, type Need } from "./logic";
import { openUrl } from "./open";
import { useStore } from "./state";
import { Counter, Icon, Kappa, rub, Tabs } from "./ui";

export function ItemCard({ item }: { item: Item }) {
  const { game, status, docs, setDoc, setCount, squad } = useStore();
  const mine = useMemo(() => (game ? needs(game, status, docs).filter((n) => n.item.includes(item.id)) : []), [game, status, docs, item]);
  const advice = useMemo(() => game && advise({ game, docs, status }, item, squad.filter((m) => m.needs.includes(item.id)).map((m) => m.name)), [game, docs, status, item, squad]);
  if (!game || !advice) return null;
  const sell = bestTrader(item);
  const round = ammoOf(game.items, item);
  const where = (n: Need) => (n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name}, level ${n.key.split(":")[1]}`);
  const barters = bartersWith({ game, docs, status }, item.id).map((b) => b.barter);
  return (
    <article className="card">
      <header><Icon item={item} size={56} /><div><h2>{item.name}</h2><small>{item.width}×{item.height}</small></div>{mine.some((n) => n.kappa) && <Kappa />}</header>
      <div className="advice"><b className={`verdict ${advice.verdict}`}>{advice.verdict}</b><ul>{advice.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>
      <dl>
        <dt>Flea market</dt><dd>{fleaPrice(item) ? rub(fleaPrice(item)) : "no offers"} <small>{trend(item)}</small></dd>
        <dt>Best trader</dt><dd>{sell ? `${game.traders[sell.trader]?.name}, ${rub(sell.priceRUB)}` : "not bought by traders"}</dd>
        <dt title="After the flea market fee">Per slot</dt><dd>{rub(advice.slot)}</dd>
        {round && <><dt>Penetration, damage</dt><dd>{round.properties!.penetrationPower}, {damage(round)}</dd>{bleeding(round) && <><dt>Light, heavy bleed</dt><dd>{bleeds(round).join(", ")}</dd></>}</>}
      </dl>
      <h4>{mine.length ? "Needed for" : "Not needed"}</h4>
      <ul className="uses">{mine.sort((a, b) => Number(b.active) - Number(a.active)).map((n) => (
        <li key={n.key}><span>{where(n)}<small>{[n.active ? "now" : "later", n.fir && "found in raid"].filter(Boolean).join(", ")}</small></span><Counter label={where(n)} value={n.total - n.left} max={n.total} onChange={(v) => setCount(n.key, v)} /></li>
      ))}</ul>
      {squad.filter((m) => m.needs.includes(item.id)).map((m) => <p key={m.id}><span className="badge active">{m.name} needs this</span></p>)}
      {barters.length > 0 && <p>Barters: {barters.slice(0, 5).map((b) => game.items[b.offeredItem.item]?.shortName).join(", ")}{barters.length > 5 && ` +${barters.length - 5}`}</p>}
      {item.types.includes("keys") && <p>In stash: <Counter label="Number of keys" value={docs.owned?.[item.id] ?? 0} onChange={(n) => setDoc("owned", { ...docs.owned, [item.id]: n })} /></p>}
      {item.wikiLink && <button onClick={() => openUrl(item.wikiLink!)}>Wiki</button>}
    </article>
  );
}

export const findItems = (items: Record<string, Item>, query: string, limit = 60) => {
  const q = plain(query);
  if (q.length < 2) return [];
  const rank = (i: Item) => (plain(i.shortName) === q ? 0 : plain(i.name).startsWith(q) ? 1 : 2);
  return Object.values(items).filter((i) => has(i.name, q) || has(i.shortName, q)).sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length).slice(0, limit);
};


export function Items() {
  const { game, status, docs, setCount } = useStore();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"" | Need["source"] | "kappa">("quest");
  const [now, setNow] = useState(true);
  const [picked, setPicked] = useState<string>();
  const all = useMemo(() => (game ? needs(game, status, docs) : []), [game, status, docs]);
  const kappa = useMemo(() => new Set(all.filter((n) => n.kappa).flatMap((n) => n.item)), [all]);
  const wanted = useMemo(() => {
    if (!game) return [];
    const money = (n: Need) => Number(!!game.items[n.item[0]]?.categories.includes(MONEY));
    // The Collector opens last, but its items are worth picking up from the first raid on.
    const rows = all.filter((n) => (source === "kappa" ? n.kappa : (!source || n.source === source) && (!now || n.active)));
    return [...Map.groupBy(rows, (n) => `${n.item.join()}|${n.fir}`).values()]
      .map((g) => ({ ...g[0], left: g.reduce((s, n) => s + n.left, 0), total: g.reduce((s, n) => s + n.total, 0), parts: g }))
      .sort((a, b) => money(a) - money(b) || Number(b.fir) - Number(a.fir) || b.left - a.left);
  }, [game, all, source, now]);
  if (!game) return null;
  const found = findItems(game.items, query);
  const item = game.items[picked ?? found[0]?.id ?? wanted[0]?.item[0] ?? ""];
  const uses = (parts: Need[]) => {
    const names = [...new Set(parts.map((n) => (n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name} ${n.key.split(":")[1]}`)))];
    return names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : "");
  };
  return (
    <section className="page split">
      <div>
        <header className="tools">
          <input type="search" placeholder="Search every item" value={query} onChange={(e) => (setQuery(e.target.value), setPicked(undefined))} />
          {!found.length && <><Tabs label="Source" value={source} onChange={setSource} options={[["quest", "Tasks"], ["hideout", "Hideout"], ["kappa", "Kappa", kappa.size], ["", "All"]]} />
          {source !== "kappa" && <button aria-pressed={now} onClick={() => setNow(!now)}>Needed now</button>}</>}
        </header>
        {(!source || source === "hideout") && !found.length && !Object.keys(docs.hideout ?? {}).length && <p className="note">Set your station levels under Hideout first.</p>}
        <ul className="list">
          {found.length > 0 ? found.map((i) => <li key={i.id}><button className="pick" aria-pressed={item?.id === i.id} onClick={() => setPicked(i.id)}><Icon item={i} size={40} /><span>{i.name}</span>{kappa.has(i.id) && <Kappa />}<b>{fleaPrice(i) ? rub(fleaPrice(i)) : ""}</b></button></li>)
            : wanted.map((n) => (
              <li key={n.key} className="need">
                <button className="pick" aria-pressed={n.item.includes(item?.id ?? "")} onClick={() => setPicked(n.item[0])}><Icon item={game.items[n.item[0]]} size={40} /><span>{game.items[n.item[0]]?.name}{n.item.length > 1 && ` or ${n.item.length - 1} others`}<small>{uses(n.parts)}</small></span>{source !== "kappa" && n.parts.some((p) => p.kappa) && <Kappa />}{n.fir && <em title="Must be found in raid">FIR</em>}</button>
                {n.parts.length === 1 ? <Counter label="Collected" value={n.total - n.left} max={n.total} onChange={(v) => setCount(n.key, v)} /> : <button className="sum" title="Open to count each use" onClick={() => setPicked(n.item[0])}>{(n.total - n.left).toLocaleString("en-GB")} / {n.total.toLocaleString("en-GB")}</button>}
              </li>
            ))}
          {!found.length && !wanted.length && <li className="empty">Nothing to collect{now && source !== "kappa" ? " right now" : ""}.</li>}
        </ul>
      </div>
      <aside>{item ? <ItemCard item={item} /> : <p className="empty">Pick an item.</p>}</aside>
    </section>
  );
}

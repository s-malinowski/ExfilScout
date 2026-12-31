import { useMemo, useState } from "react";
import type { Item } from "./data";
import { ammoOf, bartersWith, bestTrader, bleeding, bleeds, damage, fleaPrice, needs, trend, type Need } from "./logic";
import { openUrl } from "./open";
import { useStore } from "./state";
import { Counter, Icon, rub, Tabs } from "./ui";

export function ItemCard({ item }: { item: Item }) {
  const { game, status, docs, setDoc, setCount, squad } = useStore();
  const mine = useMemo(() => (game ? needs(game, status, docs).filter((n) => n.item.includes(item.id)) : []), [game, status, docs, item]);
  if (!game) return null;
  const sell = bestTrader(item);
  const round = ammoOf(game.items, item);
  const where = (n: Need) => (n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name}, level ${n.key.split(":")[1]}`);
  const barters = bartersWith({ game, docs, status }, item.id).map((b) => b.barter);
  return (
    <article className="card">
      <header><Icon item={item} size={56} /><div><h2>{item.name}</h2><small>{item.width}×{item.height}</small></div></header>
      <dl>
        <dt>Flea market</dt><dd>{fleaPrice(item) ? rub(fleaPrice(item)) : "no offers"} <small>{trend(item)}</small></dd>
        <dt>Best trader</dt><dd>{sell ? `${game.traders[sell.trader]?.name}, ${rub(sell.priceRUB)}` : "not bought by traders"}</dd>
        <dt>Per slot</dt><dd>{rub(Math.max(fleaPrice(item), sell?.priceRUB ?? 0) / (item.width * item.height))}</dd>
        {round && <><dt>Penetration, damage</dt><dd>{round.properties!.penetrationPower}, {damage(round)}</dd>{bleeding(round) && <><dt>Light, heavy bleed</dt><dd>{bleeds(round).join(", ")}</dd></>}</>}
      </dl>
      <h4>{mine.length ? "You need this" : "Nothing needs this any more"}</h4>
      <ul className="uses">{mine.sort((a, b) => Number(b.active) - Number(a.active)).map((n) => (
        <li key={n.key}><span>{where(n)}<small>{[n.active ? "needed now" : "needed later", n.fir && "found in raid"].filter(Boolean).join(", ")}</small></span><Counter label={where(n)} value={n.total - n.left} max={n.total} onChange={(v) => setCount(n.key, v)} /></li>
      ))}</ul>
      {squad.filter((m) => m.needs.includes(item.id)).map((m) => <p key={m.id}><span className="badge active">{m.name} needs this</span></p>)}
      {barters.length > 0 && <p>Barters that use this item: {barters.slice(0, 5).map((b) => game.items[b.offeredItem.item]?.shortName).join(", ")}{barters.length > 5 && ` and ${barters.length - 5} more`}</p>}
      {item.types.includes("keys") && <p>In stash: <Counter label="Number of keys" value={docs.owned?.[item.id] ?? 0} onChange={(n) => setDoc("owned", { ...docs.owned, [item.id]: n })} /></p>}
      {item.wikiLink && <button onClick={() => openUrl(item.wikiLink!)}>Open wiki</button>}
    </article>
  );
}

export const findItems = (items: Record<string, Item>, query: string, limit = 60) => {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const rank = (i: Item) => (i.shortName.toLowerCase() === q ? 0 : i.name.toLowerCase().startsWith(q) ? 1 : 2);
  return Object.values(items).filter((i) => i.name.toLowerCase().includes(q) || i.shortName.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length).slice(0, limit);
};

const MONEY = ["RUB", "USD", "EUR"];

export function Items() {
  const { game, status, docs, setCount } = useStore();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"" | "quest" | "hideout">("quest");
  const [now, setNow] = useState(true);
  const [picked, setPicked] = useState<string>();
  const wanted = useMemo(() => {
    if (!game) return [];
    const money = (n: Need) => Number(MONEY.includes(game.items[n.item[0]]?.shortName));
    const rows = needs(game, status, docs).filter((n) => (!source || n.source === source) && (!now || n.active));
    return [...Map.groupBy(rows, (n) => `${n.item.join()}|${n.fir}`).values()]
      .map((g) => ({ ...g[0], left: g.reduce((s, n) => s + n.left, 0), total: g.reduce((s, n) => s + n.total, 0), parts: g }))
      .sort((a, b) => money(a) - money(b) || Number(b.fir) - Number(a.fir) || b.left - a.left);
  }, [game, status, docs, source, now]);
  if (!game) return null;
  const found = findItems(game.items, query);
  const item = game.items[picked ?? found[0]?.id ?? wanted[0]?.item[0] ?? ""];
  const uses = (parts: Need[]) => {
    const names = [...new Set(parts.map((n) => (n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name} ${n.key.split(":")[1]}`)))];
    return names.slice(0, 2).join(", ") + (names.length > 2 ? ` and ${names.length - 2} more` : "");
  };
  return (
    <section className="page split">
      <div>
        <header className="tools">
          <input type="search" placeholder="Search every item" value={query} onChange={(e) => (setQuery(e.target.value), setPicked(undefined))} />
          {!found.length && <><Tabs label="Source" value={source} onChange={setSource} options={[["quest", "Tasks"], ["hideout", "Hideout"], ["", "Both"]]} />
          <button aria-pressed={now} onClick={() => setNow(!now)}>Needed right now</button></>}
        </header>
        {source !== "quest" && !found.length && !Object.keys(docs.hideout ?? {}).length && <p className="note">Set your station levels under Hideout, so items for stations you already built disappear from this list.</p>}
        <ul className="list">
          {found.length > 0 ? found.map((i) => <li key={i.id}><button className="pick" aria-pressed={item?.id === i.id} onClick={() => setPicked(i.id)}><Icon item={i} size={40} /><span>{i.name}</span><b>{fleaPrice(i) ? rub(fleaPrice(i)) : ""}</b></button></li>)
            : wanted.map((n) => (
              <li key={n.key} className="need">
                <button className="pick" aria-pressed={n.item.includes(item?.id ?? "")} onClick={() => setPicked(n.item[0])}><Icon item={game.items[n.item[0]]} size={40} /><span>{game.items[n.item[0]]?.name}{n.item.length > 1 && ` or ${n.item.length - 1} others`}<small>{uses(n.parts)}</small></span>{n.fir && <em>Found in raid</em>}</button>
                {n.parts.length === 1 ? <Counter label="Collected" value={n.total - n.left} max={n.total} onChange={(v) => setCount(n.key, v)} /> : <button className="sum" title="Open to count each use" onClick={() => setPicked(n.item[0])}>{(n.total - n.left).toLocaleString("en-GB")} / {n.total.toLocaleString("en-GB")}</button>}
              </li>
            ))}
          {!found.length && !wanted.length && <li className="empty">Nothing to collect. Accept a task, or turn off "Needed right now" to see what comes later.</li>}
        </ul>
      </div>
      <aside>{item ? <ItemCard item={item} /> : <p className="empty">Pick an item to see its prices and what it is good for.</p>}</aside>
    </section>
  );
}

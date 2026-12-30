import { useMemo, useState } from "react";
import { bestTrader, fleaFee, fleaPrice } from "./logic";
import { useNow } from "./Hideout";
import { useStore } from "./state";
import { Face, Icon, rub, span } from "./ui";

export function Traders() {
  const { game, docs, status, setDoc } = useStore();
  const [trader, setTrader] = useState("");
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(true);
  const [gains, setGains] = useState(true);
  const now = useNow();
  const stars = (docs.offers as string[] | undefined) ?? [];
  const hidden = (docs.hiddenOffers as string[] | undefined) ?? [];
  const rows = useMemo(() => {
    if (!game) return [];
    return Object.values(game.items).flatMap((item) => item.buyFromTrader.map((o) => {
      const flea = item.types.includes("noFlea") ? 0 : fleaPrice(item);
      const net = flea - fleaFee(item.basePrice, flea, 1, game.flea);
      const other = bestTrader(item);
      return { item, o, key: `${o.trader}:${item.id}`, gain: Math.max(net, other?.priceRUB ?? 0) - o.priceRUB };
    }));
  }, [game]);
  if (!game) return null;
  const toggle = (doc: string, list: string[], key: string) => setDoc(doc, list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  const q = query.toLowerCase();
  const shown = rows
    .filter(({ item, o, key, gain }) => (!trader || o.trader === trader) && (!gains || gain > 0) && !hidden.includes(key) && (!q || item.name.toLowerCase().includes(q)) && (!mine || ((docs.traders?.[o.trader] ?? 1) >= (o.minTraderLevel ?? 1) && (!o.taskUnlock || status[o.taskUnlock] === "complete"))))
    .sort((a, b) => Number(stars.includes(b.key)) - Number(stars.includes(a.key)) || b.gain - a.gain);
  return (
    <section className="page">
      <div className="traders">{Object.values(game.traders).filter((t) => t.levels.length > 1).map((t) => {
        const left = (Date.parse(t.resetTime) - now) / 1000;
        return <div key={t.id}><Face trader={t} size={48} /><b>{t.name}</b><small>{left > 0 ? `Restocks in ${span(left)}` : "Restocking"}</small><label><select aria-label={`${t.name} level`} value={docs.traders?.[t.id] ?? 1} onChange={(e) => setDoc("traders", { ...docs.traders, [t.id]: Number(e.target.value) })}>{t.levels.map((l) => <option key={l.level} value={l.level}>Level {l.level}</option>)}</select></label></div>;
      })}</div>
      <header className="tools">
        <input type="search" placeholder="Item name" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Trader" value={trader} onChange={(e) => setTrader(e.target.value)}><option value="">All traders</option>{Object.values(game.traders).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <button aria-pressed={mine} onClick={() => setMine(!mine)}>I can buy</button><button aria-pressed={gains} onClick={() => setGains(!gains)}>Profitable</button>
        {hidden.length > 0 && <button onClick={() => setDoc("hiddenOffers", [])}>Restore hidden ({hidden.length})</button>}
      </header>
      {!shown.length && <p className="empty">No offers match. Set your trader levels above, or turn off "Profitable" to see every offer.</p>}
      {shown.length > 0 && <table className="offers">
        <thead><tr><th /><th>Item</th><th>Trader</th><th>Price</th><th>Limit</th><th>Profit each</th><th>Profit per restock</th><th /></tr></thead>
        <tbody>{shown.slice(0, 200).map(({ item, o, key, gain }) => (
          <tr key={key + o.minTraderLevel}><td><button className="star" aria-label="Favourite" aria-pressed={stars.includes(key)} onClick={() => toggle("offers", stars, key)}>★</button></td><td><Icon item={item} size={28} /> {item.name}</td><td>{game.traders[o.trader]?.name} {o.minTraderLevel}</td><td>{rub(o.priceRUB)}</td><td>{o.buyLimit || "no limit"}</td><td className={gain > 0 ? "plus" : "minus"}>{rub(gain)}</td><td>{o.buyLimit ? rub(gain * o.buyLimit) : ""}</td><td><button className="link" onClick={() => toggle("hiddenOffers", hidden, key)}>Hide</button></td></tr>
        ))}</tbody>
      </table>}
      {shown.length > 200 && <p className="empty">Showing 200 of {shown.length}. Narrow the search.</p>}
    </section>
  );
}

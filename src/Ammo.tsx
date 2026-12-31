import { useMemo, useState } from "react";
import { calibers, damage, fleaPrice } from "./logic";
import { useStore } from "./state";
import { Icon, rub } from "./ui";

export function Ammo() {
  const { game } = useStore();
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState("");
  const all = useMemo(() => (game ? calibers(game.items) : []), [game]);
  if (!game) return null;
  const q = query.trim().toLowerCase();
  const shown = all.filter((c) => !only || c.name === only).map((c) => ({ ...c, rounds: c.rounds.filter((i) => i.name.toLowerCase().includes(q)) })).filter((c) => c.rounds.length);
  return (
    <section className="page">
      <header className="tools">
        <select aria-label="Caliber" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All calibers</option>{all.map((c) => <option key={c.name}>{c.name}</option>)}</select>
        <input type="search" placeholder="Find a round" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      {!shown.length && <p className="empty">No round matches. Clear the search or pick another caliber.</p>}
      {shown.length > 0 && <table className="ammo">
        <thead><tr><th>Round</th><th>Penetration</th><th>Damage</th><th>Armor damage</th><th>Speed, m/s</th><th>Flea market</th><th>Traders</th></tr></thead>
        {shown.map((c) => <tbody key={c.name}><tr><th colSpan={7} scope="rowgroup">{c.name}</th></tr>{c.rounds.map((i) => {
          const offer = [...i.buyFromTrader].sort((a, b) => a.priceRUB - b.priceRUB)[0];
          return <tr key={i.id}><td><Icon item={i} size={28} /> {i.name}</td><td><b>{i.properties!.penetrationPower}</b></td><td>{damage(i)}</td><td>{i.properties!.armorDamage}%</td><td>{i.properties!.initialSpeed}</td><td>{fleaPrice(i) ? rub(fleaPrice(i)) : "no offers"}</td><td>{offer ? `${game.traders[offer.trader]?.name} ${offer.minTraderLevel ?? 1}, ${rub(offer.priceRUB)}` : ""}</td></tr>;
        })}</tbody>)}
      </table>}
    </section>
  );
}

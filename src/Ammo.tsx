import { useMemo, useState } from "react";
import type { Item } from "./data";
import { bleeding, bleeds, buying, calibers, damage, fleaPrice } from "./logic";
import { useStore } from "./state";
import { Icon, rub } from "./ui";

const COLUMNS: [string, (i: Item) => number][] = [
  ["Penetration", (i) => i.properties!.penetrationPower!], ["Damage", (i) => i.properties!.damage! * (i.properties!.projectileCount ?? 1)], ["Armor damage", (i) => i.properties!.armorDamage!],
  ["Light bleed", (i) => i.properties!.lightBleedModifier ?? 0], ["Heavy bleed", (i) => i.properties!.heavyBleedModifier ?? 0], ["Speed, m/s", (i) => i.properties!.initialSpeed!],
];

export function Ammo() {
  const { game, docs, status } = useStore();
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState("");
  const [least, setLeast] = useState(0);
  const [bleed, setBleed] = useState(false);
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState(0);
  const all = useMemo(() => (game ? calibers(game.items) : []), [game]);
  if (!game) return null;
  const q = query.trim().toLowerCase();
  const by = COLUMNS[sort][1];
  const fits = (i: Item) => i.name.toLowerCase().includes(q) && i.properties!.penetrationPower! >= least && (!bleed || bleeding(i)) && (!mine || buying({ game, docs, status }, i).now);
  const shown = all.filter((c) => !only || c.name === only).map((c) => ({ ...c, rounds: c.rounds.filter(fits).sort((a, b) => by(b) - by(a)) })).filter((c) => c.rounds.length);
  return (
    <section className="page">
      <header className="tools">
        <select aria-label="Caliber" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All calibers</option>{all.map((c) => <option key={c.name}>{c.name}</option>)}</select>
        <select aria-label="Least penetration" value={least} onChange={(e) => setLeast(Number(e.target.value))}><option value={0}>Any penetration</option>{[20, 30, 40, 50, 60].map((n) => <option key={n} value={n}>Penetration {n}+</option>)}</select>
        <button aria-pressed={bleed} onClick={() => setBleed(!bleed)}>More bleeding</button>
        <button aria-pressed={mine} title="With your trader levels, finished tasks and flea market access" onClick={() => setMine(!mine)}>I can buy it now</button>
        <input type="search" placeholder="Find a round" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      {!shown.length && <p className="empty">No round matches. Turn off a filter or clear the search.{mine && " Set your trader levels on the Traders page."}</p>}
      {shown.length > 0 && <table className="ammo">
        <thead><tr><th>Round</th>{COLUMNS.map(([name], n) => <th key={name} aria-sort={sort === n ? "descending" : undefined}><button title={`Highest ${name.replace(/,.*/, "").toLowerCase()} first`} onClick={() => setSort(n)}>{name}{sort === n && " ▾"}</button></th>)}<th>Flea market</th><th>Traders</th></tr></thead>
        {shown.map((c) => <tbody key={c.name}><tr><th colSpan={9} scope="rowgroup">{c.name}</th></tr>{c.rounds.map((i) => {
          const { offer } = buying({ game, docs, status }, i);
          const [light, heavy] = bleeds(i);
          return <tr key={i.id}><td><Icon item={i} size={28} /> {i.name}</td><td><b>{i.properties!.penetrationPower}</b></td><td>{damage(i)}</td><td>{i.properties!.armorDamage}%</td><td className={light === "0%" ? "none" : ""}>{light}</td><td className={heavy === "0%" ? "none" : ""}>{heavy}</td><td>{i.properties!.initialSpeed}</td><td>{fleaPrice(i) ? rub(fleaPrice(i)) : "no offers"}</td><td>{offer ? `${game.traders[offer.trader]?.name} ${offer.minTraderLevel ?? 1}, ${rub(offer.priceRUB)}` : ""}</td></tr>;
        })}</tbody>)}
      </table>}
    </section>
  );
}

import { useMemo, useState } from "react";
import { pricer, type Need } from "./build";
import type { Item } from "./data";
import { bleeding, bleeds, calibers, damage, gunsNamed, pierces, roundNamed } from "./logic";
import { useStore } from "./state";
import { Where } from "./Unlock";
import { Classes, Glyph, Icon, rub, Tabs } from "./ui";

const total = (i: Item) => i.properties!.damage! * (i.properties!.projectileCount ?? 1);
const SORTS: [string, (i: Item) => number][] = [["Penetration", (i) => i.properties!.penetrationPower!], ["Damage", total], ["Armor damage", (i) => i.properties!.armorDamage!], ["Bleeding", (i) => (i.properties!.heavyBleedModifier ?? 0) * 10 + (i.properties!.lightBleedModifier ?? 0)], ["Speed", (i) => i.properties!.initialSpeed!]];

export function Ammo({ onGuns }: { onGuns: (n: Partial<Need>) => void }) {
  const { game, docs, status } = useStore();
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState("");
  const [armor, setArmor] = useState(0);
  const [bleed, setBleed] = useState(false);
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState(0);
  const all = useMemo(() => (game ? calibers(game.items) : []), [game]);
  const named = useMemo(() => (game ? gunsNamed(game.items, query) : []), [game, query]);
  const [now, every] = useMemo(() => (game ? [false, true].map((any) => pricer({ game, docs, status }, any)) : []), [game, docs.traders, docs.level, status]);
  if (!game || !now || !every) return null;
  const fed = new Set(named.flatMap((g) => g.properties!.allowedAmmo!)), by = SORTS[sort][1];
  const fits = (i: Item, caliber: string) => (fed.has(i.id) || roundNamed(i, caliber, query)) && (!armor || pierces(i, armor) === 2) && (!bleed || bleeding(i)) && (!mine || now(i.id).via !== "none");
  const left = all.map((c) => ({ ...c, id: c.rounds[0].properties!.caliber!, rounds: c.rounds.filter((i) => fits(i, c.name)).sort((a, b) => by(b) - by(a)) })).filter((c) => c.rounds.length);
  const shown = left.filter((c) => !only || c.name === only);
  const users = (id: string) => Object.values(game.items).filter((g) => g.types.includes("gun") && g.properties?.caliber === id).length;
  return (
    <section className="page rounds">
      <aside>
        <button aria-pressed={!only} onClick={() => setOnly("")}>All calibers<small>{left.reduce((n, c) => n + c.rounds.length, 0)}</small></button>
        {left.map((c) => <button key={c.name} aria-pressed={only === c.name} onClick={() => setOnly(c.name)}>{c.name}<small>{c.rounds.length}</small></button>)}
      </aside>
      <div>
        <header className="tools">
          <input type="search" className="wide" aria-label="Find a round, caliber or gun" placeholder="Round, caliber or gun" value={query} onChange={(e) => (setQuery(e.target.value), setOnly(""))} />
          <span className="with" title="Armor class it goes through. A rule of thumb: ten points of penetration per class"><Glyph n="shield" /><Tabs label="Goes through armor class" value={String(armor)} options={[["0", "Any"], ...["2", "3", "4", "5", "6"].map((n): [string, string] => [n, n])]} onChange={(v) => setArmor(Number(v))} /></span>
          <button aria-pressed={bleed} title="Causes more bleeding than usual" onClick={() => setBleed(!bleed)}><Glyph n="drop" />Bleed</button>
          <button aria-pressed={mine} title="With your trader levels, finished tasks and flea market access" onClick={() => setMine(!mine)}><Glyph n="cart" />Can buy</button>
          <span className="classes legend" title="A rule of thumb. Usually: at least 10 penetration for each armor class, so 40 for class 4. Sometimes: up to 7 short of that."><i className="p2">4</i> through <i className="p1">4</i> sometimes <i className="p0">4</i> stopped</span>
        </header>
        {named.length > 0 && <div className="key-line"><b>{named.length > 8 ? `For ${named.length} guns` : `For ${named.map((g) => g.shortName).join(", ")}`}</b></div>}
        {!shown.length && <p className="empty">Nothing matches.{mine && " Are your trader levels set under Traders?"}</p>}
        {shown.length > 0 && <table className="ammo">
          <thead><tr><th>Round</th><th>Armor</th>{SORTS.map(([name], n) => <th key={name} aria-sort={sort === n ? "descending" : undefined}><button title={`Highest ${name.toLowerCase()} first`} onClick={() => setSort(n)}>{name}{sort === n && " ▾"}</button></th>)}<th>Buy</th></tr></thead>
          {shown.map((c) => <tbody key={c.name}>
            <tr className="caliber"><th colSpan={8} scope="rowgroup"><div><h2>{c.name}</h2>{users(c.id) > 0 && <button className="link" onClick={() => onGuns({ caliber: c.id, armor, any: !mine })}>{users(c.id) === 1 ? "1 gun" : `${users(c.id)} guns`} →</button>}</div></th></tr>
            {c.rounds.map((i) => {
              const s = now(i.id).via === "none" ? every(i.id) : now(i.id), open = now(i.id).via !== "none", [light, heavy] = bleeds(i), pen = i.properties!.penetrationPower!;
              return <tr key={i.id}>
                <td><Icon item={i} size={32} /> <b>{i.name.startsWith(c.name) && i.name.length > c.name.length ? i.name.slice(c.name.length).trim() : i.name}</b></td>
                <td><Classes round={i} /></td>
                <td><b>{pen}</b><span className="meter"><span style={{ width: `${Math.min(100, (pen / 70) * 100)}%` }} /></span></td>
                <td>{damage(i)}</td><td>{i.properties!.armorDamage}%</td>
                <td className={bleeding(i) ? "" : "none"}>{bleeding(i) ? <>{light !== "0%" && <span>{light} light</span>}{heavy !== "0%" && <span>{heavy} heavy</span>}</> : "–"}</td>
                <td>{i.properties!.initialSpeed} <small>m/s</small></td>
                <td className={open ? "" : "none"}>{s.via !== "none" && <b>{rub(s.cost)}</b>}<Where id={i.id} source={open ? s : { ...s, locked: true }} /></td>
              </tr>;
            })}
          </tbody>)}
        </table>}
      </div>
    </section>
  );
}

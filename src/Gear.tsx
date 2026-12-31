import { useMemo, useState, type ReactNode } from "react";
import { pricer } from "./build";
import type { Item } from "./data";
import { bodies, cheaper, covers, headsets, helmets, looks, missing, outfit, plain, plated, plugs, soft, together, top, visor, type Outfit } from "./outfit";
import { calibers, has, pierces, type Source } from "./logic";
import { useStore } from "./state";
import { Where } from "./Unlock";
import { Glyph, Icon, rub, Tabs } from "./ui";

type Kind = "body" | "helmet" | "headset";
/** What the player means to wear. `plates`: the class asked of the plates. */
type Kit = { body?: string; helmet?: string; headset?: string; plates?: number };
type Col = [string, (r: Row) => number | string, (r: Row) => ReactNode, string?];
type Row = { item: Item; all: Item[]; fit?: Outfit; now: boolean; class: number; weight: number; cost: number; foe?: Item; mates: number };

const MUFFLE: Record<string, string> = { None: "no", Low: "a little", High: "a lot" };
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const HITS = ["stopped", "sometimes goes through", "usually goes through"];

export function Gear() {
  const { game, docs, status, setDoc } = useStore();
  const [kind, setKind] = useState<Kind>("body");
  const [query, setQuery] = useState("");
  const [cls, setCls] = useState(0);
  const [mine, setMine] = useState(false);
  const [rig, setRig] = useState(false);
  const [ears, setEars] = useState(false);
  const [round, setRound] = useState("");
  const [sort, setSort] = useState<[number, boolean]>();
  const kit = (docs.kit as Kit | undefined) ?? {};
  const [now, every] = useMemo(() => (game ? [false, true].map((any) => pricer({ game, docs, status }, any)) : []), [game, docs.traders, docs.level, status]);
  const stock = useMemo(() => {
    if (!game) return;
    const { items } = game, kits = Map.groupBy(Object.values(items).filter((i) => i.properties?.baseItem && !i.types.includes("gun")), (i) => i.properties!.baseItem!);
    return { kits, body: looks(bodies(items)), helmet: looks(helmets(items)), headset: looks(headsets(items)) };
  }, [game]);
  const rows = useMemo(() => {
    if (!game || !stock || !now || !every) return;
    const { items } = game, sets = stock.headset.map((l) => l[0]), hats = stock.helmet.map((l) => l[0]), worn = [kit.body, kit.helmet, kit.headset].map((id) => items[id ?? ""]).filter(Boolean);
    return stock[kind].map((all): Row => {
      const want = kind === "body" ? cls : 0, get = (of: (id: string) => Source, found = false) => all.map((i) => outfit(items, i, stock.kits.get(i.id) ?? [], want, of, found)).filter((o) => !!o).sort(cheaper)[0];
      const have = get(now), fit = have ?? get(every) ?? get(every, true), item = fit?.item ?? all[0];
      return { item, all, fit, now: !!have, class: fit?.class ?? item.properties!.class ?? 0, weight: fit?.weight ?? item.weight, cost: fit && !missing(fit).length ? fit.cost : Infinity, foe: worn.find((w) => !all.includes(w) && !stock[kind].flat().includes(w) && !together(w, item)), mates: (kind === "helmet" ? sets : kind === "headset" ? hats : []).filter((o) => together(o, item)).length };
    });
  }, [game, stock, now, every, kind, cls, docs.kit]);
  if (!game || !stock || !rows || !now || !every) return null;
  const { items } = game, shot = items[round];
  const Class = ({ n }: { n: number }) => <span className="classes"><i className={shot ? `p${2 - pierces(shot, n)} hit` : "p2 plain"} title={shot ? `${shot.shortName}: ${HITS[pierces(shot, n)]}` : `Armor class ${n}`}>{n}</i></span>;
  const mates = (r: Row, all: number) => (r.mates === all ? "all" : !r.mates ? "none" : kind === "helmet" && stock.headset.every((l) => plugs(l[0]) || !together(l[0], r.item)) ? "earplugs only" : `${r.mates} of ${all}`);
  const columns: Record<Kind, Col[]> = {
    body: [
      ["Class", (r) => -r.class, (r) => <Class n={r.class} />, "With the plates in the price"],
      ["Soft armor", (r) => -soft(r.item), (r) => (plated(r.item) ? soft(r.item) ? <Class n={soft(r.item)} /> : <small>–</small> : <small>–</small>), "Armor class where the plates do not reach"],
      ["Covers", (r) => -covers(r.item).length, (r) => <small className="covers">{covers(r.item).join(", ")}</small>],
      ["Pockets", (r) => -(r.item.properties!.capacity ?? 0), (r) => r.item.properties!.capacity ?? <small>–</small>, "Cells in the rig"],
      ["Weight", (r) => r.weight, (r) => `${r.weight.toFixed(1)} kg`],
      ["Slows you", (r) => -(r.fit?.slow ?? r.item.properties!.speedPenalty ?? 0), (r) => pct(-(r.fit?.slow ?? r.item.properties!.speedPenalty ?? 0))],
    ],
    helmet: [
      ["Class", (r) => -r.class, (r) => <Class n={r.class} />],
      ["Visor", (r) => -visor(items, r.item), (r) => { const v = visor(items, r.item); return v ? <Class n={v} /> : <small>–</small>; }, "The best face shield it takes, sold separately"],
      ["Covers", (r) => -covers(r.item).length, (r) => <small className="covers">{covers(r.item).join(", ")}</small>],
      ["Muffles", (r) => ["None", "Low", "High"].indexOf(r.item.properties!.deafening ?? "None"), (r) => <span className={r.item.properties!.deafening === "High" ? "minus" : ""}>{MUFFLE[r.item.properties!.deafening ?? "None"]}</span>],
      ["Headsets", (r) => -r.mates, (r) => <span className={r.mates < 3 ? "minus" : ""}>{mates(r, stock.headset.length)}</span>, "How many headsets fit under it"],
      ["Weight", (r) => r.weight, (r) => `${r.weight.toFixed(1)} kg`],
    ],
    headset: [
      ["Hearing range", (r) => -(r.item.properties!.distanceModifier ?? 1), (r) => { const d = (r.item.properties!.distanceModifier ?? 1) - 1; return <><b>{d > 0 ? `+${pct(d)}` : "–"}</b><span className="meter"><span style={{ width: `${Math.min(100, (d / 0.15) * 100)}%` }} /></span></>; }, "How much farther sounds reach you, from the game files"],
      ["Distortion", (r) => r.item.properties!.distortion ?? 0, (r) => pct(r.item.properties!.distortion ?? 0), "Lower is cleaner"],
      ["Helmets", (r) => -r.mates, (r) => mates(r, stock.helmet.length), "How many helmets it fits under"],
      ["Weight", (r) => r.weight, (r) => `${r.weight.toFixed(2)} kg`],
    ],
  };
  const cols = columns[kind], price: Col = ["Price", (r) => r.cost, () => null];
  const [by, down] = sort ?? [cols.length, false], key = [...cols, price][by][1];
  const shown = rows.filter((r) => has(r.item.name, query) && (!mine || r.now) && (kind === "headset" || !cls || (kind === "body" ? top(items, r.item) : r.class) >= cls) && (kind !== "body" || !rig || r.item.properties!.capacity) && (kind !== "helmet" || !ears || stock.headset.some((l) => !plugs(l[0]) && together(l[0], r.item))))
    .sort((a, b) => Number(!!a.foe) - Number(!!b.foe) || Number(b.now) - Number(a.now) || Number(key(a) > key(b)) - Number(key(a) < key(b)) || a.cost - b.cost);
  if (down) shown.sort((a, b) => Number(!!a.foe) - Number(!!b.foe) || Number(b.now) - Number(a.now) || Number(key(b) > key(a)) - Number(key(b) < key(a)));
  const pick = (r: Row) => setDoc("kit", r.all.some((i) => i.id === kit[kind]) ? { ...kit, [kind]: undefined } : { ...kit, [kind]: r.item.id, ...(kind === "body" && { plates: cls }) });
  const change = (k: Kind) => (setKind(k), setSort(undefined), setQuery(""));
  return (
    <section className="page split geared">
      <div>
        <header className="tools">
          <Tabs label="Kind" value={kind} onChange={change} options={[["body", "Body armor", stock.body.length], ["helmet", "Helmets", stock.helmet.length], ["headset", "Headsets", stock.headset.length]]} />
          <input type="search" aria-label="Find gear" placeholder="Find gear" value={query} onChange={(e) => setQuery(e.target.value)} />
          {kind !== "headset" && <span className="with" title="Armor class, at least"><Glyph n="shield" /><Tabs label="Armor class" value={String(cls)} options={[["0", "Any"], ...["3", "4", "5", "6"].map((n): [string, string] => [n, n === "6" ? n : `${n}+`])]} onChange={(v) => setCls(Number(v))} /></span>}
          {kind !== "headset" && <select aria-label="Against a round" title="Colors the armor classes by how this round does against them" value={round} onChange={(e) => setRound(e.target.value)}><option value="">Against a round…</option>{calibers(items).map((c) => <optgroup key={c.name} label={c.name}>{[...c.rounds].sort((a, b) => b.properties!.penetrationPower! - a.properties!.penetrationPower!).map((i) => <option key={i.id} value={i.id}>{i.shortName}, {i.properties!.penetrationPower}</option>)}</optgroup>)}</select>}
          {kind === "body" && <button aria-pressed={rig} onClick={() => setRig(!rig)}>Pockets</button>}
          {kind === "helmet" && <button aria-pressed={ears} title="Leaves out helmets that only go with earplugs" onClick={() => setEars(!ears)}>Fits a headset</button>}
          <button aria-pressed={mine} title="With your trader levels, finished tasks and flea market access" onClick={() => setMine(!mine)}><Glyph n="cart" />Can buy</button>
        </header>
        {kind !== "headset" && shot && <div className="key-line"><span className="classes">{shot.shortName}: <i className="p2 hit">✓</i> stopped <i className="p1 hit">~</i> sometimes <i className="p0 hit">✕</i> through</span></div>}
        {!shown.length ? <p className="empty">Nothing matches.</p> : <table className="gear">
          <thead><tr><th>Name</th>{[...cols, price].map(([name, , , tip], n) => <th key={name} aria-sort={by === n ? (down ? "descending" : "ascending") : undefined}><button title={tip} onClick={() => setSort([n, by === n && !down])}>{name}{by === n && (down ? " ▴" : " ▾")}</button></th>)}</tr></thead>
          <tbody>{shown.map((r) => {
            const on = r.all.some((i) => i.id === kit[kind]), blocked = (r.fit && missing(r.fit)[0]) ?? r.fit?.buy.find((b) => b.source.locked) ?? r.fit?.buy[0], plates = r.fit?.buy.slice(1) ?? [], first = blocked === r.fit?.buy[0];
            return <tr key={r.all[0].id} className={`${on ? "on" : ""} ${r.foe ? "off" : ""}`}>
              <td><button aria-pressed={on} title={on ? "Take it out of your set" : "Add it to your set"} onClick={() => pick(r)}><Icon item={r.item} size={40} /><span>{plain(r.item)}<small className={r.foe ? "minus" : ""} title={r.all.length > 1 ? r.all.map((i) => i.name).join("\n") : undefined}>{r.foe ? `Clashes with ${r.foe.shortName}` : r.all.length > 1 ? `${r.all.length} colors` : ""}</small></span></button></td>
              {cols.map(([name, , show]) => <td key={name}>{show(r)}</td>)}
              <td className={r.now ? "" : "none"}>{r.cost < Infinity && <b>{rub(r.cost)}</b>}{plates.length > 0 && (r.cost < Infinity || !first) && <small title={plates.map((p) => items[p.id].name).join("\n")}>{first ? "with plates" : r.cost < Infinity ? "with plates:" : `class ${r.class} plates:`}</small>}<Where id={blocked?.id ?? r.item.id} source={blocked?.source ?? { cost: 0, via: "none" }} /></td>
            </tr>;
          })}</tbody>
        </table>}
      </div>
      <Worn items={items} kit={kit} now={now} every={every} kits={stock.kits} onKit={(k) => setDoc("kit", k)} onKind={change} />
    </section>
  );
}

/** The set picked so far: whether it can be worn together, what it weighs and costs. */
function Worn({ items, kit, now, every, kits, onKit, onKind }: { items: Record<string, Item>; kit: Kit; now: (id: string) => Source; every: (id: string) => Source; kits: Map<string, Item[]>; onKit: (k: Kit) => void; onKind: (k: Kind) => void }) {
  const names: [Kind, string][] = [["body", "Body armor"], ["helmet", "Helmet"], ["headset", "Headset"]];
  const on = names.flatMap(([k]) => { const item = items[kit[k] ?? ""]; if (!item) return []; const get = (of: typeof now, found = false) => outfit(items, item, kits.get(item.id) ?? [], k === "body" ? (kit.plates ?? 0) : 0, of, found), fit = get(now) ?? get(every) ?? get(every, true); return [{ k, item, fit, sold: !!fit && !missing(fit).length }]; });
  const clash = on.flatMap((a, n) => on.slice(n + 1).filter((b) => !together(a.item, b.item)).map((b) => [a.item, b.item]))[0];
  const helmet = on.find((o) => o.k === "helmet")?.item, headset = on.find((o) => o.k === "headset")?.item, far = (headset?.properties!.distanceModifier ?? 1) - 1, deaf = helmet?.properties!.deafening;
  const unsold = on.filter((o) => !o.sold).length;
  return (
    <aside className="worn">
      <div className="top"><h2>Your set</h2>{on.length > 0 && <button className="link" onClick={() => onKit({})}>Clear</button>}</div>
      <ul className="shop">{names.map(([k, name]) => { const o = on.find((x) => x.k === k); return <li key={k}><Icon item={o?.item} size={40} />{o ? <><span>{plain(o.item)}<small>{[o.fit?.class ?? o.item.properties!.class].filter(Boolean).map((c) => `class ${c}, `)}{(o.fit?.weight ?? o.item.weight).toFixed(1)} kg</small></span><b>{o.sold ? rub(o.fit!.cost) : ""}</b><button aria-label={`Take off ${o.item.name}`} title="Take it out" onClick={() => onKit({ ...kit, [k]: undefined })}>✕</button></> : <span><button className="link" onClick={() => onKind(k)}>+ {name}</button></span>}</li>; })}</ul>
      {!on.length && <p>Pick from the table.</p>}
      {clash ? <p className="note bad">{plain(clash[0])} and {plain(clash[1])} do not fit together.</p> : on.length > 1 && <p className="plus">✓ Fits together</p>}
      {(helmet || headset) && <dl><dt>Hearing range</dt><dd>{far > 0 ? `+${pct(far)}` : headset ? "normal" : "no headset"}</dd>{helmet && <><dt>Muffled</dt><dd className={deaf === "High" ? "minus" : ""}>{MUFFLE[deaf ?? "None"]}</dd></>}</dl>}
      {on.length > 0 && <><dl><dt>Weight</dt><dd>{on.reduce((n, o) => n + (o.fit?.weight ?? o.item.weight), 0).toFixed(1)} kg</dd></dl><div className="total"><span>Total</span><b>{rub(on.reduce((n, o) => n + (o.sold ? o.fit!.cost : 0), 0))}</b></div>{unsold > 0 && <p>{unsold} not sold, left out of the total.</p>}</>}
    </aside>
  );
}

import { useMemo, useState } from "react";
import { assemble, bill, clashes, guns, missing, mounted, optimize, pinKey, pinned, prices, required, slots, stats, swap, unpinned, type Goal, type Node, type Want } from "./build";
import type { Item, Slot } from "./data";
import { gunsNamed, type Source } from "./logic";
import { useStore } from "./state";
import { Icon, rub, Tabs } from "./ui";

type Build = { root: Node; want: Want; any: boolean; owned: boolean };
type Saved = { name: string; root: Node };
const FRESH: Want = { goal: "balanced", budget: 0, point: 5000, optic: false, silencer: false, rounds: 0, pins: {} };
const GOALS: [Goal, string][] = [["recoil", "Least recoil"], ["balanced", "Balanced"], ["ergonomics", "Best ergonomics"], ["price", "Lowest price"]];
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n * 10) / 10)}`;
const effect = (i: Item) => [i.properties?.ergonomics && `${signed(i.properties.ergonomics)} ergo`, i.properties?.recoilModifier && `${signed(i.properties.recoilModifier * 100)}% recoil`, i.properties?.capacity && `${i.properties.capacity} rounds`].filter(Boolean).join(", ");

const POINTS = [1000, 2500, 5000, 10000, 25000, 0];
const points = (i: Item) => (i.properties?.ergonomics ?? 0) - (i.properties?.recoilModifier ?? 0) * 100;

export function Guns() {
  const { game, docs, status, setDoc } = useStore();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const all = useMemo(() => (game ? guns(game.items) : []), [game]);
  const items = game?.items ?? {};
  const whole = (n?: Node): n is Node => !!n && [n, ...mounted(n)].every((p) => items[p.id]);
  const stored = docs.build as Build | undefined;
  const build = whole(stored?.root) ? stored : undefined;
  const gun = build && items[build.root.id];
  // Every offer, locked ones too, so a part out of reach still shows what it takes to get it.
  const [mine, every] = useMemo(() => (game && gun ? [false, true].map((any) => prices({ game, docs, status }, gun.id, any, !!build.owned)) : []), [game, docs.traders, docs.level, status, gun, build?.owned]);
  if (!game) return null;

  const factory = (g: Item) => { const p = items[g.properties?.defaultPreset ?? ""]; return (p && assemble(items, p)) || { id: g.id, parts: {} }; };
  const save = (b: Partial<Build>) => (setNote(""), setDoc("build", { want: FRESH, any: false, owned: false, ...build, ...b }));
  const choose = (root: Node) => (setQuery(""), setOpen(undefined), save({ root, want: { ...(build?.want ?? FRESH), rounds: stats(items, root).rounds ?? 0, pins: {} } }));
  const kept = (docs.builds as Saved[] | undefined)?.filter((b) => whole(b.root)) ?? [];
  const found = query.trim() ? gunsNamed(items, query).filter((g) => all.includes(g)) : all;

  const picker = (
    <>
      <header className="tools">
        <input type="search" className="wide" aria-label="Find a gun" placeholder="Find a gun, e.g. M4A1" value={query} onChange={(e) => setQuery(e.target.value)} />
        {kept.map((b, n) => <span key={n} className="saved"><button onClick={() => choose(b.root)}>{b.name}</button><button aria-label={`Delete ${b.name}`} title="Delete this build" onClick={() => setDoc("builds", kept.filter((x) => x !== b))}>✕</button></span>)}
      </header>
      {(query.trim() || !gun) && (found.length ? <ul className="gun-list">{found.map((g) => <li key={g.id}><button onClick={() => choose(factory(g))}><Icon item={g} size={40} /> <span>{g.shortName}<small>{g.name}</small></span></button></li>)}</ul> : <p className="empty">No gun has that name.</p>)}
    </>
  );
  if (!build || !gun || !mine || !every) return <section className="page">{picker}</section>;

  const { root, want } = build;
  const set = (w: Partial<Want>) => save({ want: { ...want, ...w } });
  const p = build.any ? every : mine;
  const source = (id: string): Source => { const s = p.of(id); return s.via === "none" ? every.of(id) : s; };
  const where = (s: Source) => (s.via === "none" ? "not sold" : s.via === "flea" ? "flea market" : `${game.traders[s.trader!]?.name} ${s.level}${s.via === "barter" ? ", barter" : ""}${s.locked ? ", locked" : ""}`);
  const now = stats(items, root), was = stats(items, factory(gun)), cost = bill(p, root);
  const lacks = missing(items, root), clash = clashes(items, root);
  const mags = [...new Set(slots(gun).find((s) => s.nameId === "mod_magazine")?.filters.allowedItems.map((i) => items[i]?.properties?.capacity ?? 0))].sort((a, b) => a - b);

  const run = () => {
    setBusy(true);
    // The search blocks the window for up to a second or two on the largest guns, so the button changes first.
    setTimeout(() => {
      const r = optimize(items, gun.id, want, p);
      if (r && "root" in r) save({ root: r.root }), setOpen(undefined);
      else if (r) setNote(`Too little money. The cheapest complete build costs ${rub(r.least)}.`);
      else setNote(`No complete build fits these choices.${build.any ? "" : " Try it with parts you cannot buy yet."}${Object.keys(want.pins).length ? " Or let go of a kept part." : ""}`);
      setBusy(false);
    }, 50);
  };

  const list = (path: string[], parent: Node, s: Slot) => {
    const has = parent.parts[s.nameId];
    const score = (i: Item) => (want.goal === "price" ? -(source(i.id).cost || 1e9) : (i.properties?.ergonomics ?? 0) * (want.goal === "recoil" ? 0.05 : 1) - (i.properties?.recoilModifier ?? 0) * 100 * (want.goal === "ergonomics" ? 0.05 : 1));
    const pick = (id?: string) => { const next = swap(items, root, path, id); setOpen(undefined); save({ root: next, want: { ...want, pins: pinned(want.pins, next, path) } }); };
    return (
      <ul className="options">
        {has && !required(items[parent.id], s) && <li><button onClick={() => pick()}>Leave empty</button></li>}
        {s.filters.allowedItems.filter((i) => items[i]).map((i) => items[i]).sort((a, b) => score(b) - score(a)).map((i) => {
          const bad = clashes(items, swap(items, root, path, i.id)).find((c) => c.includes(i.id))?.find((c) => c !== i.id);
          const from = source(i.id);
          return <li key={i.id}><button aria-pressed={has?.id === i.id} disabled={!!bad} title={bad ? `Does not go with ${items[bad].name}` : undefined} onClick={() => pick(i.id)}><Icon item={i} size={28} /><span>{i.name}<small>{bad ? `Does not go with ${items[bad].shortName}` : [effect(i) || "no effect", from.via !== "none" && points(i) > 0 && `${rub(from.cost / points(i))} a point`].filter(Boolean).join(", ")}</small></span><small className="cost">{from.via !== "none" && rub(from.cost)}<br />{where(from)}</small></button></li>;
        })}
      </ul>
    );
  };
  const rows = (n: Node, path: string[]) => {
    const places = slots(items[n.id]), empty = places.filter((s) => !n.parts[s.nameId]);
    return (
      <>
        {places.filter((s) => n.parts[s.nameId]).map((s) => {
          const part = n.parts[s.nameId], here = [...path, s.nameId], at = here.join("/"), i = items[part.id], keep = want.pins[pinKey(n.id, s.nameId)] === part.id;
          return (
            <li key={at}>
              <div className="part">
                <button aria-expanded={open === at} title="Choose another part" onClick={() => setOpen(open === at ? undefined : at)}><Icon item={i} size={32} /><span>{i.name}<small>{[s.name, effect(i)].filter(Boolean).join(": ")}</small></span></button>
                <button className="keep" aria-pressed={keep} title="A kept part stays when ExfilScout looks for the best build" onClick={() => save({ want: { ...want, pins: keep ? unpinned(want.pins, root, here) : pinned(want.pins, root, here) } })}>Keep</button>
              </div>
              {open === at && list(here, n, s)}
              {slots(i).length > 0 && <ul>{rows(part, here)}</ul>}
            </li>
          );
        })}
        {empty.length > 0 && <li className="vacant">{empty.map((s) => { const at = [...path, s.nameId].join("/"); return <button key={at} aria-expanded={open === at} className={required(items[n.id], s) ? "due" : ""} onClick={() => setOpen(open === at ? undefined : at)}>+ {s.name}</button>; })}{empty.filter((s) => open === [...path, s.nameId].join("/")).map((s) => <div key={s.nameId}>{list([...path, s.nameId], n, s)}</div>)}</li>}
      </>
    );
  };
  const cut = (a: number, b: number) => { const d = Math.round((a / b - 1) * 100); return d ? <small className={d < 0 ? "plus" : "minus"}>{signed(d)}%</small> : null; };
  const ergo = Math.round(now.ergonomics - was.ergonomics);
  const locked = cost.buy.filter((b) => b.source.via === "none");
  return (
    <section className="page">
      {picker}
      <div className="split">
        <div>
          <div className="who gun"><Icon item={gun} size={64} /><div><h2>{gun.name}</h2><small>{gun.properties!.fireRate} rounds a minute</small></div><button onClick={() => (setOpen(undefined), save({ root: factory(gun), want: { ...want, pins: {} } }))}>Back to factory parts</button></div>
          {clash.length > 0 && <p className="note">These do not go together: {clash.slice(0, 1).map(([a, b]) => `${items[a].name} and ${items[b].name}`)}.</p>}
          {lacks.length > 0 && <p className="note">Still missing: {lacks.join(", ")}.</p>}
          <ul className="tree">{rows(root, [])}</ul>
        </div>
        <aside>
          <dl className="stats">
            <dt>Ergonomics</dt><dd title={now.ergonomics > 100 ? "Only the first 100 count in the game" : undefined}><b>{Math.round(now.ergonomics)}</b> {ergo !== 0 && <small className={ergo > 0 ? "plus" : "minus"}>{signed(ergo)}</small>}</dd>
            <dt>Vertical recoil</dt><dd><b>{Math.round(now.vertical)}</b> {cut(now.vertical, was.vertical)}</dd>
            <dt>Horizontal recoil</dt><dd><b>{Math.round(now.horizontal)}</b> {cut(now.horizontal, was.horizontal)}</dd>
            <dt>Weight</dt><dd>{now.weight.toFixed(2)} kg</dd>
            <dt>Magazine</dt><dd>{now.rounds ? `${now.rounds} rounds` : "none"}</dd>
          </dl>
          <h3>Find the best build</h3>
          <Tabs label="Goal" value={want.goal} options={GOALS} onChange={(goal) => set({ goal })} />
          {want.goal !== "price" && <label className="row">Spend at most, ₽ <input type="number" min={0} step={10000} placeholder="no limit" value={want.budget || ""} onChange={(e) => set({ budget: Math.max(0, Number(e.target.value) || 0) })} /></label>}
          {want.goal !== "price" && <label className="row" title="A point is +1 ergonomics or −1% recoil. A dearer part is taken only when each extra point costs no more than this.">One point may cost <select value={want.point} onChange={(e) => set({ point: Number(e.target.value) })}>{POINTS.map((n) => <option key={n} value={n}>{n ? `up to ${rub(n)}` : "any price"}</option>)}</select></label>}
          {mags.length > 1 && <label className="row">Magazine <select value={want.rounds > mags[0] ? want.rounds : 0} onChange={(e) => set({ rounds: Number(e.target.value) })}><option value={0}>any size</option>{mags.slice(1).map((n) => <option key={n} value={n}>{n} rounds or more</option>)}</select></label>}
          <label><input type="checkbox" checked={want.optic} onChange={(e) => set({ optic: e.target.checked })} /> With a scope or red dot</label>
          <label><input type="checkbox" checked={want.silencer} onChange={(e) => set({ silencer: e.target.checked })} /> With a silencer</label>
          <label><input type="checkbox" checked={!build.any} onChange={(e) => save({ any: !e.target.checked })} /> Only parts I can buy now</label>
          <label><input type="checkbox" checked={build.owned} onChange={(e) => save({ owned: e.target.checked })} /> I already have the bare gun</label>
          <button className="main" disabled={busy} onClick={run}>{busy ? "Looking…" : "Find the best build"}</button>
          {note && <p role="status">{note}</p>}
          <h3>What to buy <span>{rub(cost.total)}</span></h3>
          <ul className="uses">
            <li><span>{cost.start.preset?.name ?? gun.name}<small>{build.owned ? "you have it" : cost.start.source.via === "none" ? (every.starts[0].source.via === "none" ? "not sold, so it has to be found" : `out of reach: ${where(every.starts.map((s) => s.source).reduce((a, b) => (b.cost < a.cost ? b : a)))}`) : where(cost.start.source)}</small></span><b>{cost.start.source.via !== "none" && rub(cost.start.source.cost)}</b></li>
            {cost.buy.map((b) => <li key={b.id}><span>{b.count > 1 && `${b.count} × `}{items[b.id].name}<small>{where(source(b.id))}</small></span><b>{b.source.via !== "none" && rub(b.source.cost * b.count)}</b></li>)}
          </ul>
          {locked.length > 0 && <p>{locked.length === 1 ? "1 part you cannot buy now is" : `${locked.length} parts you cannot buy now are`} not in the total.</p>}
          <form className="field" onSubmit={(e) => (e.preventDefault(), setDoc("builds", [...kept, { name: name.trim() || gun.shortName, root }]), setName(""))}><input aria-label="Name of the build" placeholder={gun.shortName} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /><button>Save build</button></form>
        </aside>
      </div>
    </section>
  );
}

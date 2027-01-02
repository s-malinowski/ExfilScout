import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { aims, assemble, audit, bill, clashes, decode, encode, guns, match, missing, mounted, optic, order, pinKey, pinned, pricer, prices, reach, required, slots, stats, swap, unpinned, zoom, type Goal, type Match, type Need, type Node, type Order, type Prices, type Step, type Want } from "./build";
import type { Answer, Ask } from "./curve";
import type { Game, Item, Objective, Slot, Task } from "./data";
import { calibers, gunsNamed, has, type Source } from "./logic";
import { useStore } from "./state";
import { Where } from "./Unlock";
import { Classes, Copy, Glyph, Icon, rub, Tabs, where } from "./ui";

/** `task`: the objective this gun is built for. */
type Build = { root: Node; want: Want; any: boolean; owned: boolean; task?: string };
type Saved = { name: string; root: Node };
const FRESH: Want = { goal: "balanced", budget: 0, point: 5000, zoom: 0, silencer: false, rounds: 0, pins: {} };
export const NEED: Need = { armor: 0, auto: false, zoom: 0, silencer: false, rounds: 0, kind: "", caliber: "", budget: 0, any: true };
const GOALS: [Goal, string][] = [["balanced", "Balanced"], ["recoil", "Recoil"], ["ergonomics", "Ergonomics"], ["price", "Cheapest"]];
const SIGHTS: [number, string][] = [[0, "Any"], [1, "Red dot"], [4, "4x"], [6, "6x"], [8, "8x"], [16, "16x"]];
const sightName = (n: number) => { const l = SIGHTS.find(([z]) => z === n)?.[1] ?? `${n}x`; return n > 1 ? `${l} or more` : l; };
const POINTS = [1000, 2500, 5000, 10000, 25000, 50000, 0];
const KINDS: Record<string, string> = { "L M G": "Machine gun", "S A W": "Machine gun", Handgun: "Pistol", "Revolver Pistol": "Pistol", "Revolver Shotgun": "Shotgun", "Revolver Launcher": "Grenade launcher", "Assault carbine": "Carbine" };
const FIRE: Record<string, string> = { fullauto: "full auto", burst: "burst", single: "single", doublet: "double shot", doubleaction: "double action", semiauto: "semi-auto" };

/** An empty gun for an objective. The builder fills it in by itself. */
export const buildFor = (o: Objective): Build => ({ root: { id: o.item!, parts: {} }, want: { ...FRESH, goal: "price" }, any: false, owned: false, task: o.id });
type Job = { task: Task; goal: Objective };
const jobs = (game: Game): Job[] => Object.values(game.tasks).flatMap((task) => task.objectives.filter((o) => o.type === "buildWeapon" && o.item && game.items[o.item]).map((goal) => ({ task, goal }))).sort((a, b) => a.task.name.localeCompare(b.task.name, "en", { numeric: true }));

/** Searches in the background. Calling what it returns stops it. */
function search(items: Game["items"], gun: string, want: Want, p: Prices, on: (a: Answer) => void, more?: Pick<Ask, "points" | "order" | "unsold">) {
  const ids = [...reach(items, gun)], worker = new Worker(new URL("./curve.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Answer>) => (on(data), data.done && worker.terminate());
  worker.onerror = () => on({ done: true });
  worker.postMessage({ items: Object.fromEntries(ids.map((id) => [id, items[id]])), gun, want, costs: new Map(ids.map((id) => [id, p.of(id)])), starts: p.starts, ...more } satisfies Ask);
  return () => worker.terminate();
}

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n * 10) / 10)}`;
const ergo = (i?: Item) => i?.properties?.ergonomics ?? 0;
const kick = (i?: Item) => (i?.properties?.recoilModifier ?? 0) * 100;
const points = (i: Item) => ergo(i) - kick(i);
const kind = (game: Game, g: Item) => { const c = game.categories[g.categories[0]], n = c?.en ?? c?.name ?? ""; return KINDS[n] ?? n; };
const factory = (items: Game["items"], g: Item): Node => { const p = items[g.properties?.defaultPreset ?? ""]; return (p && assemble(items, p)) || { id: g.id, parts: {} }; };
const Photo = ({ items, gun }: { items: Game["items"]; gun: Item }) => { const whole = items[gun.properties?.defaultPreset ?? ""] ?? gun; return <span className="photo"><img src={whole.image512pxLink ?? whole.gridImageLink} alt="" loading="lazy" /></span>; };

/** What a part does, green where it helps and red where it hurts. */
const Effect = ({ e, r, children }: { e: number; r: number; children?: ReactNode }) => (
  <small className="effect">{Math.abs(e) > 0.04 && <i className={e > 0 ? "plus" : "minus"}>{signed(e)} ergo</i>}{Math.abs(r) > 0.04 && <i className={r < 0 ? "plus" : "minus"}>{signed(r)}% recoil</i>}{children}</small>
);

export function Guns({ need, setNeed }: { need: Need; setNeed: (n: Need) => void }) {
  const { game, docs, setDoc } = useStore();
  const items = game?.items ?? {};
  const whole = (n?: Node) => !!n && [n, ...mounted(n)].every((p) => items[p.id]);
  const stored = docs.build as Build | null | undefined;
  if (!game) return null;
  const saved = ((docs.builds as Saved[] | undefined) ?? []).filter((b) => whole(b.root));
  // Builds from 0.5.0 lack the newer choices.
  const build = stored && whole(stored.root) ? { ...stored, want: { ...FRESH, ...stored.want } } : undefined;
  const open = (root: Node, from?: Need) => setDoc("build", { root, owned: false, any: from?.any ?? false, want: { ...FRESH, rounds: stats(items, root).rounds ?? 0, ...(from && { zoom: from.zoom, silencer: from.silencer, budget: from.budget }) } } satisfies Build);
  return build
    ? <Builder key={build.root.id + build.task} game={game} build={build} job={jobs(game).find((j) => j.goal.id === build.task)} saved={saved} onSave={(b) => setDoc("build", b)} onBack={() => setDoc("build", null)} />
    : <Finder game={game} need={need} setNeed={setNeed} saved={saved} onOpen={open} onTask={(o) => setDoc("build", buildFor(o))} />;
}

function Finder({ game, need, setNeed, saved, onOpen, onTask }: { onTask: (o: Objective) => void; game: Game; need: Need; setNeed: (n: Need) => void; saved: Saved[]; onOpen: (root: Node, from?: Need) => void }) {
  const { docs, status, setDoc } = useStore();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"price" | "recoil" | "ergonomics">("price");
  const { items } = game;
  const all = useMemo(() => guns(items), [items]);
  const kinds = useMemo(() => [...new Set(all.map((g) => kind(game, g)))].sort(), [all, game]);
  const bores = useMemo(() => calibers(items).map((c) => [c.rounds[0].properties!.caliber!, c.name] as const).filter(([id]) => all.some((g) => g.properties!.caliber === id)), [items, all]);
  const access = useMemo(() => ({ game, docs, status }), [game, docs.traders, docs.level, status]);
  const [mine, every] = useMemo(() => [pricer(access, false), pricer(access, true)], [access]);
  const [bad, setBad] = useState(false);
  const work = useMemo(() => Map.groupBy(jobs(game).filter((j) => status[j.task.id] !== "complete"), (j) => (status[j.task.id] === "active" ? "active" : "later")), [game, status]);
  const paste = (text: string) => { const root = decode(items, text); setBad(!root && !!text.trim()); if (root) onOpen(root); };
  const asked = useDeferredValue(need);
  const look = useMemo(() => (n: Need, list: Item[]) => list.filter((g) => !n.kind || kind(game, g) === n.kind).flatMap((g) => match(access, g, n, n.any ? every : mine) ?? []), [access, game, mine, every]);
  const found = useMemo(() => look({ ...asked, any: false }, all), [look, asked, all]);
  const named = useMemo(() => (query.trim() ? gunsNamed(items, query) : undefined), [items, query]);
  const sold = (m: Match) => m.bill.start.source.via !== "none";
  const order = (list: Match[]) => list.map((m) => ({ ...m, s: stats(items, m.root) }))
    .sort((a, b) => Number(sold(b)) - Number(sold(a)) || (sort === "recoil" ? a.s.vertical - b.s.vertical : sort === "ergonomics" ? b.s.ergonomics - a.s.ergonomics : a.bill.total - b.bill.total));
  const rows = order(found.filter((m) => !named || named.includes(m.gun)));
  // Guns that do it all but cannot be bought come after the others. With "I can buy it now" they only show when asked for by name, or when nothing else would.
  const locked = useMemo(() => (asked.any || named || !found.length ? look({ ...asked, any: true }, (named ?? all).filter((g) => !found.some((m) => m.gun === g))) : []), [look, asked, named, all, found]);
  const set = (n: Partial<Need>) => setNeed({ ...need, ...n });
  const asks = JSON.stringify(need) !== JSON.stringify(NEED);
  const card = ({ gun, round, root, bill: b, s }: ReturnType<typeof order>[number], far: boolean) => {
    const from = b.start.source, stop = [from, ...b.buy.map((x) => x.source)].filter((x) => x.locked);
    return <li key={gun.id}><button title="Open this gun and change its parts" onClick={() => onOpen(asks ? root : factory(items, gun), { ...need, any: far })}>
      <Photo items={items} gun={gun} />
      <span className="title"><b>{gun.shortName}</b><small>{[kind(game, gun), bores.find(([id]) => id === gun.properties!.caliber)?.[1]].filter(Boolean).join(", ")}</small></span>
      <span className="facts"><i>{Math.round(s.ergonomics)}<small>ergo</small></i><i>{Math.round(s.vertical)}<small>recoil</small></i>{s.rounds && <i>{s.rounds}<small>rounds</small></i>}</span>
      {round && <span className="round"><Icon item={round} size={22} /> {round.shortName}<small>{where(game, far ? every(round.id) : mine(round.id))}</small></span>}
      <span className="price">{from.via === "none" ? "Not sold" : <><small>from</small> {rub(b.total)}{stop.length > 0 && <small className="minus" title={stop.map((x) => where(game, x)).join("\n")}><Glyph n="lock" />{where(game, stop[0])}{stop.length > 1 && ` +${stop.length - 1}`}</small>}</>}</span>
    </button></li>;
  };
  return (
    <section className="page finder">
      <aside>
        <div className="top"><h2>Filters</h2>{asks && <button className="link" onClick={() => setNeed(NEED)}>Clear</button>}</div>
        <div className="ask"><span title="Has a round for this armor class. A rule of thumb: ten points of penetration per class"><Glyph n="shield" />Penetrates class</span><Tabs label="Armor class" value={String(need.armor)} options={[["0", "Any"], ...["2", "3", "4", "5", "6"].map((n): [string, string] => [n, n])]} onChange={(v) => set({ armor: Number(v) })} /></div>
        <div className="ask"><span title="At least">Zoom</span><Tabs label="Zoom" value={String(need.zoom)} options={SIGHTS.map(([n, l]) => [String(n), l])} onChange={(v) => set({ zoom: Number(v) })} /></div>
        <div className="ask"><span title="At least">Magazine</span><Tabs label="Magazine" value={String(need.rounds)} options={[["0", "Any"], ["20", "20"], ["30", "30"], ["45", "45"], ["60", "60"]]} onChange={(v) => set({ rounds: Number(v) })} /></div>
        <div className="switches"><button aria-pressed={need.auto} onClick={() => set({ auto: !need.auto })}><Glyph n="auto" />Full auto</button><button aria-pressed={need.silencer} onClick={() => set({ silencer: !need.silencer })}><Glyph n="silencer" />Silencer</button><button aria-pressed={!need.any} title="Hides guns you cannot buy with your trader levels, finished tasks and flea market access" onClick={() => set({ any: !need.any })}><Glyph n="cart" />Can buy</button></div>
        <label className="ask"><span>Type</span><select value={need.kind} onChange={(e) => set({ kind: e.target.value })}><option value="">Any</option>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label className="ask"><span>Caliber</span><select value={need.caliber} onChange={(e) => set({ caliber: e.target.value })}><option value="">Any</option>{bores.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        <label className="ask"><span>Max price, ₽</span><input type="number" min={0} step={10000} placeholder="any" value={need.budget || ""} onChange={(e) => set({ budget: Math.max(0, Number(e.target.value) || 0) })} /></label>
      </aside>
      <div>
        <div className="mine">
          {work.get("active")?.map(({ task, goal }) => <button key={goal.id} className="job" title={`Build the ${items[goal.item!].shortName} this task asks for`} onClick={() => onTask(goal)}><Icon item={items[items[goal.item!].properties?.defaultPreset ?? ""] ?? items[goal.item!]} size={28} /> {task.name}<small>{items[goal.item!].shortName}</small></button>)}
          {work.has("later") && <select aria-label="Build a gun for a task" value="" onChange={(e) => onTask(work.get("later")!.find((j) => j.goal.id === e.target.value)!.goal)}><option value="" disabled>Build for a task…</option>{work.get("later")!.map(({ task, goal }) => <option key={goal.id} value={goal.id}>{task.name.includes(items[goal.item!].shortName) ? task.name : `${task.name}, ${items[goal.item!].shortName}`}</option>)}</select>}
          <input aria-label="Paste a build code" aria-invalid={bad} placeholder="Paste EXF-… code" value="" onChange={() => {}} onPaste={(e) => (e.preventDefault(), paste(e.clipboardData.getData("text")))} />
          {bad && <small className="minus" role="status">This code is cut short or has an unknown part.</small>}
        </div>
        {saved.length > 0 && <div className="mine"><h3>Your builds</h3>{saved.map((b, n) => <span key={n} className="saved"><button onClick={() => onOpen(b.root)}><Icon item={items[b.root.id]} size={24} /> {b.name}</button><button aria-label={`Delete ${b.name}`} title="Delete this build" onClick={() => setDoc("builds", saved.filter((x) => x !== b))}>✕</button></span>)}</div>}
        <header className="tools"><input type="search" className="wide" aria-label="Find a gun" placeholder="Find a gun" value={query} onChange={(e) => setQuery(e.target.value)} /><small>{rows.length + locked.length === 1 ? "1 gun" : `${rows.length + locked.length} guns`}</small><Tabs label="Sort" value={sort} options={[["price", "Cheapest"], ["recoil", "Recoil"], ["ergonomics", "Ergonomics"]]} onChange={setSort} /></header>
        {!rows.length && !locked.length && <p className="empty">No gun does all of this.</p>}
        {rows.length > 0 && <ul className="guns" aria-busy={asked !== need}>{rows.map((m) => card(m, false))}</ul>}
        {locked.length > 0 && <><h3><Glyph n="lock" />Not yet</h3><ul className="guns" aria-busy={asked !== need}>{order(locked).map((m) => card(m, true))}</ul></>}
      </div>
    </section>
  );
}

const Stat = ({ label, value, was, best, max, less }: { label: string; value: number; was: number; best?: string; max: number; less?: boolean }) => {
  const d = less ? Math.round((value / was - 1) * 100) : Math.round(value - was), good = less ? d < 0 : d > 0;
  return <div className="stat" title={best}><small>{label}</small><b>{Math.round(value)}</b>{d !== 0 && <i className={good ? "plus" : "minus"}>{signed(d)}{less && "%"}</i>}<span className="meter"><span style={{ width: `${Math.min(100, Math.max(0, (value / max) * 100))}%` }} /><u style={{ left: `${Math.min(100, Math.max(0, (was / max) * 100))}%` }} /></span></div>;
};

function Builder({ game, build, job, saved, onSave, onBack }: { game: Game; build: Build; job?: Job; saved: Saved[]; onSave: (b: Build) => void; onBack: () => void }) {
  const { docs, status, setDoc, openTask } = useStore();
  const [open, setOpen] = useState<string[]>();
  const [aiming, setAiming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [best, setBest] = useState<Node>();
  const [tab, setTab] = useState<"best" | "buy" | "ammo">("best");
  const { items } = game, { root, want } = build, gun = items[root.id];
  // Every offer, locked ones too, so a part out of reach still shows what it takes to get it.
  const priced = useMemo(() => { const a = { game, docs, status }, of = [pricer(a, false), pricer(a, true)]; return (any: boolean, owned: boolean) => prices(a, gun.id, of[Number(any)], owned); }, [game, docs.traders, docs.level, status, gun]);
  const [mine, every] = useMemo(() => [priced(false, build.owned), priced(true, build.owned)], [priced, build.owned]);
  const stop = useRef(() => {}), asks = useMemo(() => job && order(job.goal), [job?.goal]);
  useEffect(() => { if (asks && !Object.keys(root.parts).length) seek(); return () => stop.current(); }, []);
  const save = (b: Partial<Build>) => { stop.current(); setBusy(false); setNote(""); setBest(undefined); onSave({ ...build, ...b }); };
  /** Saves a choice and looks for the build that fits it best. Parts chosen by hand are kept, so they survive. */
  const seek = (b: Partial<Build> = {}, wait = 0) => {
    const next = { ...build, ...b };
    save(b); setBusy(true);
    let end = () => {};
    const timer = setTimeout(() => {
      end = search(items, gun.id, next.want, priced(next.any, next.owned), ({ best: r, done }) => {
        if (done) return setBusy(false);
        if (r && "root" in r) setBest(r.root), onSave({ ...next, root: r.root });
        // For a task the gun has to be found one way or another, so parts out of reach come in when the rest is not enough.
        else if (asks && !next.any) seek({ ...b, any: true });
        else if (r) setNote(`Not enough. The cheapest costs ${rub(r.least)}.`);
        else setNote(`Nothing fits.${next.any ? "" : " Try without Can buy."}${Object.keys(next.want.pins).length ? " Try without a ★ part." : ""}`);
      }, { order: asks, unsold: next.any });
    }, wait);
    stop.current = () => { clearTimeout(timer); end(); };
  };
  const set = (w: Partial<Want>, wait?: number) => seek({ want: { ...want, ...w } }, wait);
  const p = build.any ? every : mine;
  const source = (id: string): Source => { const s = p.of(id); return s.via === "none" ? every.of(id) : s; };
  const start = useMemo(() => factory(items, gun), [items, gun]);
  const now = stats(items, root, !!asks), was = stats(items, start, !!asks), cost = bill(p, root);
  const lacks = missing(items, root), clash = clashes(items, root)[0];
  const mags = [...new Set(slots(gun).find((s) => s.nameId === "mod_magazine")?.filters.allowedItems.map((i) => items[i]?.properties?.capacity ?? 0))].sort((a, b) => a - b);
  const sights = useMemo(() => [...reach(items, gun.id)].map((id) => items[id]).filter(optic).sort((a, b) => zoom(a) - zoom(b) || a.name.localeCompare(b.name, "en", { numeric: true })), [items, gun]);
  /** A zoom or one sight. A sight or mount kept by hand would be in the way of the one asked for now. */
  const aim = (v: string | number) => set(typeof v === "string" ? { sight: v, zoom: 0, pins: Object.fromEntries(Object.entries(want.pins).filter(([k, id]) => (items[id] ? !aims(items, items[id]) || (!optic(items[id]) && !slots(items[id]).length) : !k.includes("/mod_scope")))) } : { sight: undefined, zoom: v });
  const from = cost.start.source.via === "none" ? every.starts.reduce((a, b) => (b.source.cost < a.source.cost ? b : a)) : cost.start;
  const out = cost.buy.filter((b) => b.source.via === "none").length;
  const rounds = (gun.properties!.allowedAmmo ?? []).map((id) => items[id]).filter((i) => i?.properties?.penetrationPower).sort((a, b) => b.properties!.penetrationPower! - a.properties!.penetrationPower!);

  const pick = (path: string[], id?: string) => { const next = swap(items, root, path, id), old = path.reduce<Node | undefined>((n, s) => n?.parts[s], root)?.id; setOpen(undefined); save({ root: next, want: { ...want, sight: old === want.sight ? undefined : want.sight, pins: pinned(want.pins, next, path) } }); };

  const parts = (n: Node, path: string[]): { part: Node; parent: Node; s: Slot; at: string[] }[] => slots(items[n.id]).filter((s) => n.parts[s.nameId]).flatMap((s) => { const part = n.parts[s.nameId], at = [...path, s.nameId]; return [{ part, parent: n, s, at }, ...parts(part, at)]; });
  const holes = (n: Node, path: string[]): { parent: Node; s: Slot; at: string[] }[] => slots(items[n.id]).flatMap((s) => { const at = [...path, s.nameId]; return n.parts[s.nameId] ? holes(n.parts[s.nameId], at) : [{ parent: n, s, at }]; });
  const Hole = ({ h }: { h: { parent: Node; s: Slot; at: string[] } }) => <button className={required(items[h.parent.id], h.s) ? "due" : ""} title={`On ${items[h.parent.id].name}`} onClick={() => setOpen(h.at)}>+ {h.s.name}</button>;
  const section = (s: Slot) => {
    const part = root.parts[s.nameId], all = part ? [{ part, parent: root, s, at: [s.nameId] }, ...parts(part, [s.nameId])] : [], empty = part ? holes(part, [s.nameId]) : [], due = empty.filter((h) => required(items[h.parent.id], h.s));
    return part && (
      <section key={s.nameId} className="area">
        {all.length > 1 && <h3>{s.name}</h3>}
        <ul>{all.map(({ part: n, parent, s: slot, at }) => {
          const i = items[n.id], keep = want.pins[pinKey(parent.id, slot.nameId)] === n.id;
          return <li key={at.join("/")} className={keep ? "kept" : ""}>
            <button title={`${i.name}\nOn ${items[parent.id].name}`} onClick={() => setOpen(at)}><Icon item={i} size={64} /><small>{slot.name}</small><span>{i.name}</span><Effect e={asks || !aims(items, i) ? ergo(i) : 0} r={asks || !aims(items, i) ? kick(i) : 0}>{i.properties?.capacity && <i>{i.properties.capacity} rounds</i>}</Effect></button>
            <button className="keep" aria-pressed={keep} aria-label={`Keep ${i.name}`} title={keep ? "Kept: the search leaves it alone. Press to let it go" : "Keep this part when looking for the best build"} onClick={() => save({ want: { ...want, pins: keep ? unpinned(want.pins, root, at) : pinned(want.pins, root, at) } })}>{keep ? "★" : "☆"}</button>
          </li>;
        })}</ul>
        {due.length > 0 && <div className="holes">{due.map((h) => <Hole key={h.at.join("/")} h={h} />)}</div>}
        {empty.length > due.length && <details className="holes"><summary>{empty.length - due.length === 1 ? "1 empty slot" : `${empty.length - due.length} empty slots`}</summary>{empty.filter((h) => !due.includes(h)).map((h) => <Hole key={h.at.join("/")} h={h} />)}</details>}
      </section>
    );
  };
  // Large groups first, so the single parts share rows below them.
  const size = (s: Slot) => (root.parts[s.nameId] ? 1 + mounted(root.parts[s.nameId]).length : 0);
  const bare = slots(gun).filter((s) => !root.parts[s.nameId]);
  const goal = want.goal;
  return (
    <section className="page builder">
      <header className="gunbar">
        <button className="back" title="Back to all guns" aria-label="Back to all guns" onClick={onBack}><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M15 9H3M8 4 3 9l5 5" /></svg></button>
        <Photo items={items} gun={gun} />
        <div className="title"><h2>{gun.shortName}</h2><small>{job && <><button className="link" onClick={() => openTask(job.task.id)}>{job.task.name}</button>, </>}{kind(game, gun)}, {gun.properties!.fireModes?.map((f) => FIRE[f] ?? f).join(", ")}, {gun.properties!.fireRate} rpm</small></div>
        <Stat label="Ergonomics" value={now.ergonomics} was={was.ergonomics} max={100} best={now.ergonomics > 100 ? "Only the first 100 count in the game" : asks ? undefined : "Without the sight"} />
        <Stat label="Vertical recoil" value={now.vertical} was={was.vertical} max={gun.properties!.recoilVertical! * 1.1} less />
        <Stat label="Horizontal recoil" value={now.horizontal} was={was.horizontal} max={gun.properties!.recoilHorizontal! * 1.1} less />
        <div className="sums"><b>{rub(cost.total)}</b><small>{now.weight.toFixed(2)} kg, {now.rounds ? `${now.rounds} rounds` : "no magazine"}</small></div>
      </header>
      {clash && <p className="note bad">{items[clash[0]].name} and {items[clash[1]].name} do not fit together.</p>}
      {lacks.length > 0 && <p className="note bad">Missing: {lacks.join(", ")}</p>}
      <div className="split">
        <div>
          <div className="areas">{[...slots(gun)].sort((a, b) => size(b) - size(a)).map(section)}</div>
          {bare.length > 0 && <div className="holes">{bare.map((s) => <Hole key={s.nameId} h={{ parent: root, s, at: [s.nameId] }} />)}</div>}
          <button className="link" onClick={() => save({ root: start, want: { ...want, pins: {} } })}>Reset to factory</button>
        </div>
        <aside>
          <Tabs label="Panel" value={tab} options={[["best", asks ? "Task" : "Best build"], ["buy", "Buy", cost.buy.length + Number(!build.owned)], ["ammo", "Ammo"]]} onChange={setTab} />
          {tab === "best" && <>
            {asks ? <Asks game={game} root={root} asks={asks} /> : <><div className="goals" role="group" aria-label="Goal">{GOALS.map(([g, l]) => <button key={g} aria-pressed={goal === g} onClick={() => set({ goal: g })}>{l}</button>)}</div>
            {goal !== "price" && <>
              <label className="ask"><span>Max price, ₽</span><input type="number" min={0} step={10000} placeholder="any" value={want.budget || ""} onChange={(e) => set({ budget: Math.max(0, Number(e.target.value) || 0) }, 500)} /></label>
            </>}
            <div className="ask"><span>Sight</span><button aria-haspopup="dialog" title={items[want.sight ?? ""]?.name} onClick={() => setAiming(true)}>{items[want.sight ?? ""]?.name ?? sightName(want.zoom)}</button></div>
            {mags.length > 1 && <label className="ask"><span>Magazine</span><select value={want.rounds > mags[0] ? want.rounds : 0} onChange={(e) => set({ rounds: Number(e.target.value) })}><option value={0}>Any</option>{mags.slice(1).map((n) => <option key={n} value={n}>{n} or more</option>)}</select></label>}</>}
            <div className="switches">{!asks && <button aria-pressed={want.silencer} onClick={() => set({ silencer: !want.silencer })}><Glyph n="silencer" />Silencer</button>}<button aria-pressed={!build.any} title="With your trader levels, finished tasks and flea market access" onClick={() => seek({ any: !build.any })}><Glyph n="cart" />Can buy</button><button aria-pressed={build.owned} title="Count only the parts, not the gun" onClick={() => seek({ owned: !build.owned })}>Own the gun</button></div>
            {best && same(best, root) ? <p role="status" className="found">✓ {asks ? "Cheapest for this task" : "Best for these choices"}</p> : <button className="main big" disabled={busy} onClick={() => seek()}>{busy ? "Looking…" : asks ? "Find cheapest build" : "Find best build"}</button>}
            {note && <p role="status" className="minus">{note}</p>}
            {!build.owned && cost.start.source.via === "none" && <p>{build.any ? "Gun not sold" : "Gun locked"}: prices are for parts only.</p>}
            {asks && build.any && cost.buy.some((x) => x.source.locked || x.source.via === "none") && <p>Some parts are locked, see <b>Buy</b>.</p>}
            {asks && <button className="link" onClick={() => save({ task: undefined })}>Drop the task</button>}
            {!asks && goal !== "price" && <Curve items={items} gun={gun} want={want} prices={p} root={root} onPick={(s) => { save({ root: s.root, want: { ...want, point: s.point < 0 ? 1 : s.point } }); setBest(s.root); }} />}
            <p>★ parts always stay.</p>
          </>}
          {tab === "buy" && <>
            <ul className="shop">
              {!build.owned && <li><Icon item={cost.start.preset ?? gun} size={40} /><span>{cost.start.preset?.name ?? gun.name}<Where id={from.preset?.id ?? gun.id} source={from.source} /></span><b>{cost.start.source.via !== "none" && rub(cost.start.source.cost)}</b></li>}
              {cost.buy.map((b) => <li key={b.id}><Icon item={items[b.id]} size={40} /><span>{b.count > 1 && `${b.count} × `}{items[b.id].name}<Where id={b.id} source={source(b.id)} /></span><b>{b.source.via !== "none" && rub(b.source.cost * b.count)}</b></li>)}
            </ul>
            <div className="total"><span>Total</span><b>{rub(cost.total)}</b></div>
            {out > 0 && <p>{out} not available, left out of the total.</p>}
          </>}
          {tab === "ammo" && <ul className="shop">{rounds.map((i) => { const s = source(i.id); return <li key={i.id}><Icon item={i} size={32} /><span>{i.shortName}{s.via !== "none" && <small>{rub(s.cost)}</small>}<Where id={i.id} source={s} /></span><Classes round={i} /></li>; })}</ul>}
          <SaveAs key={gun.id} name={gun.shortName} onSave={(name) => setDoc("builds", [...saved, { name, root }])} />
          <div className="field"><Copy label="Copy build code" title="A short text. Anyone with ExfilScout can paste it on the Guns page" text={() => encode(items, root)} /></div>
        </aside>
      </div>
      {aiming && <Sights game={game} sights={sights} value={want.sight ?? want.zoom} source={source} onPick={(v) => (setAiming(false), aim(v))} onClose={() => setAiming(false)} />}
      {open && <Picker game={game} build={build} path={open} source={source} onPick={(id) => pick(open, id)} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

const NAMES: Record<string, [string, string]> = { ergonomics: ["Ergonomics", ""], recoil: ["Recoil, both added up", ""], weight: ["Weight", " kg"], magazineCapacity: ["Magazine", " rounds"], effectiveDistance: ["Sighting range", " m"], width: ["Width", " cells"], height: ["Height", " cells"] };
/** What the task wants, ticked off for the gun as it is now. */
function Asks({ game, root, asks }: { game: Game; root: Node; asks: Order }) {
  const { parts, kinds, attributes } = audit(game.items, root, asks), wear = asks.attributes.durability?.value;
  const row = (key: string, ok: boolean, text: ReactNode, have?: string) => <li key={key} className={ok ? "met" : ""}><i aria-label={ok ? "Done" : "Missing"}>{ok ? "✓" : "✕"}</i><span>{text}{have && <small>now {have}</small>}</span></li>;
  return <ul className="asks">
    {attributes.map(({ key, value, compareMethod, have, ok }) => { const [name, unit] = NAMES[key]; return row(key, ok, `${name} ${compareMethod === "<=" ? "≤" : "≥"} ${value}${unit}`, `${Math.round(have * 100) / 100}${unit}`); })}
    {kinds.map(({ id, ok }) => row(id, ok, `Any ${game.categories[id]?.name ?? "unknown"}`))}
    {parts.map(({ id, ok }) => row(id, ok, game.items[id]?.name ?? "An unknown part"))}
    {wear && <li><i>•</i><span>Durability ≥ {wear}<small>check in game</small></span></li>}
  </ul>;
}

const few = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
const same = (a: Node, b: Node): boolean => a.id === b.id && Object.keys({ ...a.parts, ...b.parts }).every((k) => a.parts[k] && b.parts[k] && same(a.parts[k], b.parts[k]));

/** What each step up in price gives, one row for each build. Picking a row mounts it. */
function Curve({ items, gun, want, prices: p, root, onPick }: { items: Game["items"]; gun: Item; want: Want; prices: Prices; root: Node; onPick: (s: Step) => void }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(true);
  const pins = JSON.stringify(want.pins);
  useEffect(() => {
    setBusy(true);
    // The old rows stay, faded, until the new ones are complete or have taken a while.
    let last: Step[] = [];
    const since = performance.now();
    return search(items, gun.id, want, p, ({ steps: s, done }) => { if (s) last = s; if (done || performance.now() - since > 300) setSteps(last); if (done) setBusy(false); }, { points: POINTS });
  }, [items, gun, p, want.goal, want.zoom, want.sight, want.silencer, want.rounds, pins]);

  const most = steps.at(-1)?.gain || 1;
  return (
    <div className="ladder" aria-busy={busy}>
      <h3 title="What each step up in price gives. A point is +1 ergonomics or −1% recoil. With one of the two as the goal, the other counts for little.">Price ladder</h3>
      {steps.length > 0 && <ol>{steps.map((s, n) => {
        const st = stats(items, s.root), was = steps[n - 1], up = was && s.gain - was.gain, over = want.budget > 0 && s.cost > want.budget;
        return <li key={n}><button aria-pressed={same(s.root, root)} disabled={over} title={over ? "Over your limit" : "Use this build"} onClick={() => onPick(s)}>
          <b>{rub(s.cost)}</b><span>{Math.round(st.ergonomics)} ergo, {Math.round(st.vertical)} recoil</span>
          <span className="gain" aria-hidden="true"><i style={{ width: `${((was?.gain ?? 0) / most) * 100}%` }} /><u style={{ width: `${((up ?? 0) / most) * 100}%` }} /></span>
          <small>{up ? `+${few(up)} pts, ${rub(Math.round((s.cost - was.cost) / up / 100) * 100)} each` : "cheapest"}</small>
        </button></li>;
      })}</ol>}
      {busy ? <p>Looking…</p> : !steps.length ? <p>No complete build can be bought.</p> : steps.length === 1 && <p>Paying more does not help.</p>}
    </div>
  );
}

function SaveAs({ name, onSave }: { name: string; onSave: (n: string) => void }) {
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);
  return <form className="field" onSubmit={(e) => (e.preventDefault(), onSave(text.trim() || name), setText(""), setDone(true))}><input aria-label="Name of the build" placeholder="Build name" value={text} maxLength={40} onChange={(e) => (setText(e.target.value), setDone(false))} /><button>{done ? "Saved ✓" : "Save"}</button></form>;
}

/** Any sight with enough zoom, or one of them by name. */
function Sights({ game, sights, value, source, onPick, onClose }: { game: Game; sights: Item[]; value: string | number; source: (id: string) => Source; onPick: (v: string | number) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); box.current?.querySelector("input")?.focus(); }, []);
  const words = query.split(/\s+/), named = (...names: string[]) => words.every((w) => names.some((n) => has(n, w)));
  const kinds = SIGHTS.filter(([n]) => named(sightName(n))), shown = sights.filter((i) => named(i.name, i.shortName, `${zoom(i)}x`));
  return (
    <dialog ref={box} className="picker" aria-label="Choose: Sight" onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div>
        <header><h2>Sight</h2><small /><button aria-label="Close" onClick={() => box.current?.close()}>✕</button></header>
        <div className="tools"><input type="search" aria-label="Find a sight" placeholder="Find a sight" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <ul>
          {kinds.map(([n]) => <li key={n}><button aria-pressed={value === n} onClick={() => onPick(n)}><span>{sightName(n)}</span></button></li>)}
          {shown.map((i) => { const from = source(i.id); return <li key={i.id}><button aria-pressed={value === i.id} onClick={() => onPick(i.id)}>
            <Icon item={i} size={48} /><span>{i.name}<small>{zoom(i)}x</small></span>
            <span className="cost">{from.via !== "none" && <b>{rub(from.cost)}</b>}<small className={from.locked || from.via === "none" ? "minus" : ""}>{from.locked && <Glyph n="lock" />}{where(game, from)}</small></span>
          </button></li>; })}
        </ul>
        {!kinds.length && !shown.length && <p className="empty">No sight has that name.</p>}
      </div>
    </dialog>
  );
}

/** Every part for one slot, compared with the one mounted now. */
function Picker({ game, build, path, source, onPick, onClose }: { game: Game; build: Build; path: string[]; source: (id: string) => Source; onPick: (id?: string) => void; onClose: () => void }) {
  const { items } = game, { root, want } = build;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Goal>(want.goal);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); box.current?.querySelector("input")?.focus(); }, []);
  const parent = path.slice(0, -1).reduce((n, s) => n.parts[s], root), slot = slots(items[parent.id]).find((s) => s.nameId === path.at(-1))!, now = items[parent.parts[slot.nameId]?.id ?? ""];
  const whole = !!build.task, base = stats(items, root, whole);
  const rows = useMemo(() => slot.filters.allowedItems.filter((id) => items[id]).map((id) => {
    const next = swap(items, root, path, id), s = stats(items, next, whole), foe = clashes(items, next).find((c) => c.includes(id))?.find((c) => c !== id);
    return { i: items[id], from: source(id), foe: foe && items[foe], e: s.ergonomics - base.ergonomics, r: ((s.vertical - base.vertical) / items[root.id].properties!.recoilVertical!) * 100 };
  }), [items, root, path, slot, source, base]);
  const score = (x: (typeof rows)[number]) => (sort === "price" ? -(x.from.cost || 1e9) : sort === "recoil" ? -x.r + x.e / 20 : sort === "ergonomics" ? x.e - x.r / 20 : x.e - x.r);
  const shown = rows.filter((x) => has(x.i.name, query)).sort((a, b) => Number(!!a.foe) - Number(!!b.foe) || score(b) - score(a) || (a.from.cost || 1e9) - (b.from.cost || 1e9));
  return (
    <dialog ref={box} className="picker" aria-label={`Choose: ${slot.name}`} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div>
        <header><h2>{slot.name}</h2><small>on {items[parent.id].name}</small><button aria-label="Close" onClick={() => box.current?.close()}>✕</button></header>
        <div className="tools"><input type="search" aria-label="Find a part" placeholder="Find a part" value={query} onChange={(e) => setQuery(e.target.value)} /><Tabs label="Sort" value={sort} options={[["balanced", "Best"], ["recoil", "Recoil"], ["ergonomics", "Ergonomics"], ["price", "Price"]]} onChange={setSort} />{now && !required(items[parent.id], slot) && <button onClick={() => onPick()}>Leave empty</button>}</div>
        {now && <p>vs <b>{now.name}</b></p>}
        <ul>{shown.map(({ i, from, foe, e, r }) => <li key={i.id}><button aria-pressed={now?.id === i.id} disabled={!!foe} onClick={() => onPick(i.id)}>
          <Icon item={i} size={48} />
          <span>{i.name}{foe ? <small>Clashes with {foe.name}</small> : now?.id === i.id ? <small>mounted</small> : <Effect e={e} r={r}>{Math.abs(e) <= 0.04 && Math.abs(r) <= 0.04 && (whole || !aims(items, i)) && <i>same as now</i>}{zoom(i) > 1 && <i>{zoom(i)}x zoom</i>}{i.properties?.capacity && <i>{i.properties.capacity} rounds</i>}</Effect>}</span>
          <span className="cost">{from.via !== "none" && <b>{rub(from.cost)}</b>}<small className={from.locked || from.via === "none" ? "minus" : ""}>{from.locked && <Glyph n="lock" />}{where(game, from)}</small>{from.via !== "none" && (whole || !aims(items, i)) && points(i) > 0 && <small>{rub(from.cost / points(i))}/pt</small>}</span>
        </button></li>)}</ul>
        {!shown.length && <p className="empty">No part has that name.</p>}
      </div>
    </dialog>
  );
}

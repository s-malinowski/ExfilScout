import { useMemo, useState } from "react";
import { mapFor } from "./geo";
import { fleaPrice, has, keyring } from "./logic";
import { openUrl } from "./open";
import { useStore } from "./state";
import { Badge, Counter, Icon, rub, Tabs } from "./ui";

/** Every key: where it fits, which tasks want it, what it costs and whether it is in the stash. */
export function Keys({ onMap }: { onMap: () => void }) {
  const { game, status, docs, setDoc, setMap, setTarget, openTask } = useStore();
  const [show, setShow] = useState<"need" | "mine" | "all">("need");
  const [query, setQuery] = useState("");
  const [map, setPlace] = useState("");
  const [picked, setPicked] = useState<string>();
  const rings = useMemo(() => (game ? keyring(game, status, (m) => mapFor(m.normalizedName)?.key ?? m.normalizedName) : []), [game, status]);
  if (!game) return null;
  const own = (id: string) => docs.owned?.[id] ?? 0;
  const title = (key: string) => Object.values(game.maps).find((m) => m.normalizedName === key)?.name ?? key;
  const places = [...new Set(rings.flatMap((r) => r.places.map((p) => p.map)))].sort((a, b) => title(a).localeCompare(title(b)));
  const shown = rings.filter((r) => (query ? has(r.item.name, query) : show === "all" || (show === "mine" ? own(r.item.id) : r.tasks.length)) && (!map || r.places.some((p) => p.map === map)));
  const one = shown.find((r) => r.item.id === picked) ?? shown[0];
  return (
    <section className="page split">
      <div>
        <header className="tools">
          <input type="search" placeholder="Key" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select aria-label="Map" value={map} onChange={(e) => setPlace(e.target.value)}><option value="">Any map</option>{places.map((p) => <option key={p} value={p}>{title(p)}</option>)}</select>
          {!query && <Tabs label="Keys" value={show} onChange={setShow} options={[["need", "For tasks"], ["mine", "Mine"], ["all", "All"]]} />}
        </header>
        <ul className="list">
          {shown.map((r) => <li key={r.item.id}><button className="pick" aria-pressed={one === r} onClick={() => setPicked(r.item.id)}>
            <Icon item={r.item} size={40} /><span>{r.item.name}<small>{r.places.map((p) => title(p.map)).join(", ")}</small></span>
            {r.tasks.some((t) => status[t.id] === "active") && <em title="An accepted task needs it">Now</em>}{own(r.item.id) > 0 && <small className="plus" title="In your stash">✓</small>}<b>{fleaPrice(r.item) ? rub(fleaPrice(r.item)) : ""}</b>
          </button></li>)}
          {!shown.length && <li className="empty">No keys here.</li>}
        </ul>
      </div>
      <aside>{!one ? <p className="empty">Pick a key.</p> : <article className="card">
        <header><Icon item={one.item} size={56} /><h2>{one.item.name}</h2></header>
        <p>{one.item.description}</p>
        <dl>
          <dt>Flea market</dt><dd>{fleaPrice(one.item) ? rub(fleaPrice(one.item)) : "no offers"}</dd>
          {!!one.item.properties?.uses && <><dt>Uses</dt><dd>{one.item.properties.uses}</dd></>}
          <dt>In stash</dt><dd><Counter label="Number of keys" value={own(one.item.id)} onChange={(n) => setDoc("owned", { ...docs.owned, [one.item.id]: n })} /></dd>
        </dl>
        <h4>Opens</h4>
        {one.places.length ? <ul className="links">{one.places.map((p) => <li key={p.map}><button className="link" title="Show on the map" onClick={() => (setMap(p.map), setTarget(p.at.map((v) => ({ ...v, label: one.item.name }))), onMap())}>{title(p.map)}</button><small>{[p.at.length > 1 && `${p.at.length} doors`, p.power && "needs power"].filter(Boolean).join(", ")}</small></li>)}</ul> : <p className="empty">Lock unknown.</p>}
        <h4>{one.tasks.length ? "Tasks" : "No task needs it"}</h4>
        <ul className="links">{one.tasks.map((t) => <li key={t.id}><button className="link" onClick={() => openTask(t.id)}>{t.name}</button><Badge s={status[t.id]} /></li>)}</ul>
        {one.item.wikiLink && <div className="field"><button onClick={() => openUrl(one.item.wikiLink!)}>Wiki</button></div>}
      </article>}</aside>
    </section>
  );
}

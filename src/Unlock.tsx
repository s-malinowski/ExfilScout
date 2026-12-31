import { useEffect, useMemo, useRef, useState } from "react";
import { ways, type Source, type Way } from "./logic";
import { useStore } from "./state";
import { Badge, Face, Glyph, Icon, rub, where } from "./ui";

/** Where something comes from. When this profile cannot buy it yet, a click shows what is left to do for it. */
export function Where({ id, source }: { id: string; source: Source }) {
  const { game } = useStore();
  const [open, setOpen] = useState(false);
  if (!game) return null;
  if (!source.locked && source.via !== "none") return <small>{where(game, source)}</small>;
  return <><button className="link lock" title="See how to get it" onClick={() => setOpen(true)}>{source.locked && source.via !== "none" && <Glyph n="lock" />}{where(game, source)}</button>{open && <Unlock id={id} onClose={() => setOpen(false)} />}</>;
}

function Unlock({ id, onClose }: { id: string; onClose: () => void }) {
  const { game, docs, status, openTask } = useStore();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current?.showModal(), []);
  const all = useMemo(() => (game ? ways({ game, docs, status }, id) : []), [game, docs, status, id]);
  if (!game) return null;
  const item = game.items[id];
  const title = (w: Way) => (w.via === "flea" ? "Flea market" : w.via === "craft" ? `Craft: ${game.stations[w.at]?.name}, level ${w.level}` : `${game.traders[w.at]?.name}, level ${w.level}${w.via === "barter" ? ", barter" : ""}`);
  const things = (w: Way) => (w.barter ?? w.craft)?.requiredItems;
  const needs = (w: Way) => {
    if (w.have >= w.level) return;
    if (w.via === "flea") return `Your level: ${w.have} → ${w.level}`;
    if (w.via === "craft") return `Station level: ${w.have} → ${w.level}`;
    const l = game.traders[w.at]?.levels.find((x) => x.level === w.level);
    return `Trader level: ${w.have} → ${w.level}${l ? ` (your level ${Math.max(1, l.requiredPlayerLevel)}${l.requiredReputation ? `, reputation ${l.requiredReputation}` : ""}${l.requiredCommerce ? `, ${rub(l.requiredCommerce)} spent` : ""})` : ""}`;
  };
  const task = (t: string) => <li key={t}><button className="link" onClick={() => openTask(t)}>{game.tasks[t].name}</button><small>{game.traders[game.tasks[t].trader]?.name}</small><Badge s={status[t]} /></li>;
  return (
    <dialog ref={box} className="picker unlock" aria-label={`How to get ${item.name}`} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div>
        <header><Icon item={item} size={40} /><h2>{item.name}</h2><button aria-label="Close" onClick={() => box.current?.close()}>✕</button></header>
        {!all.length && <p>Only found in raids.</p>}
        <ul className="ways">{all.map((w, n) => {
          const need = needs(w), now = w.left.filter((t) => status[t] === "active" || status[t] === "available"), later = w.left.filter((t) => !now.includes(t)), parts = things(w);
          return <li key={n}>
            <h3>{(w.via === "trader" || w.via === "barter") && <Face trader={game.traders[w.at]} size={28} />}{title(w)}{w.cost !== undefined && <b>{rub(w.cost)}</b>}</h3>
            {need && <p>{need}</p>}
            {parts && <p>{w.via === "craft" ? "Needs" : "Give"} {parts.map((r) => `${r.count > 1 ? `${Math.ceil(r.count)} × ` : ""}${game.items[r.item]?.name ?? "an unknown item"}`).join(", ")}</p>}
            {w.left.length > 0 && <p>Tasks left: {w.left.length}{now.length > 0 && now.length < w.left.length && ` (${now.length} now)`}</p>}
            {now.length > 0 && <ul className="links">{now.map(task)}</ul>}
            {later.length > 0 && (now.length ? <details><summary>{later.length} later</summary><ul className="links">{later.map(task)}</ul></details> : <ul className="links">{later.map(task)}</ul>)}
            {!need && !w.left.length && <p className="plus">✓ Available</p>}
          </li>;
        })}</ul>
        <p>Wrong level? Set it under Traders.</p>
      </div>
    </dialog>
  );
}

import { useState } from "react";
import type { GameMap } from "./data";
import type { Fix } from "./ground";
import type { Mark } from "./MapView";
import { useStore } from "./state";
import { gaps, readFixes, type Nav } from "./way";

const KINDS: Record<Fix["kind"], [string, string]> = {
  wall: ["Wall", "Click along the wall."], way: ["Opening", "Click on both sides of the opening."], danger: ["Danger", "Click at least three corners."],
};

/** Ways on foot come from the map drawing. This is where a player corrects what the drawing gets wrong or leaves out. */
export function Ways({ map, nav, draft, setDraft, setGaps }: { map: GameMap; nav: Nav; draft?: Fix; setDraft: (f?: Fix) => void; setGaps: (m: Mark[]) => void }) {
  const { setSetting, guard } = useStore();
  const [text, setText] = useState<string>();
  const [note, setNote] = useState("");
  const save = (p: Partial<Nav>) => void setSetting(nav.key, { on: nav.on, fixes: nav.fixes, ...p });
  const enough = draft && draft.points.length >= (draft.kind === "danger" ? 3 : 2);
  const check = async () => {
    setNote("Checking…");
    const all = await guard(gaps(map, nav.fixes));
    if (!all) return setNote("");
    setGaps(all.map((g) => ({ p: g.p, layer: "gap", glyph: "?", title: Number.isFinite(g.off) ? `${Math.round(g.off)} m from any known way` : "No known way near here", more: "There should be one here" })));
    setNote(all.length ? `${all.length} places have no way, marked "?".` : "Every place has a way.");
  };
  if (!nav.able) return null;
  return <>
    <h3>Ways on foot</h3>
    <label><input type="checkbox" checked={nav.on} onChange={(e) => save({ on: e.target.checked })} /> Go around walls</label>
    {!nav.on && <p>Not checked on this map yet.</p>}
    {nav.on && (draft ? <>
      <p>{KINDS[draft.kind][1]} {draft.points.length} set.</p>
      <div className="field"><button className="main" disabled={!enough} onClick={() => (save({ fixes: [...nav.fixes, draft] }), setDraft())}>Save</button><button onClick={() => setDraft()}>Cancel</button></div>
    </> : <>
      <div className="field">{Object.entries(KINDS).map(([k, [name, help]]) => <button key={k} title={help} onClick={() => setDraft({ kind: k as Fix["kind"], floor: null, points: [] })}>+ {name}</button>)}</div>
      <ul>{nav.fixes.map((f, i) => <li key={i} className="fix"><span>{KINDS[f.kind][0]}<small> {f.floor ?? "ground"}, {f.points.length} points</small></span><button className="link" onClick={() => save({ fixes: nav.fixes.filter((_, k) => k !== i) })}>Remove</button></li>)}</ul>
      <button onClick={() => void check()}>Check this map</button>
      {note && <p role="status">{note}</p>}
      <details onToggle={(e) => setText(e.currentTarget.open ? JSON.stringify(nav.fixes) : undefined)}><summary>Copy or paste corrections</summary>
        <textarea aria-label="Corrections" rows={5} value={text ?? ""} onChange={(e) => setText(e.target.value)} />
        <button disabled={!readFixes(text ?? "")} onClick={() => save({ fixes: readFixes(text!)! })}>Use this text</button></details>
    </>)}
  </>;
}

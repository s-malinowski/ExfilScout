import { useEffect, useRef, useState } from "react";
import type { Task } from "./data";
import { about, useGuide, usePicture, type Shot } from "./guides";
import { openUrl } from "./open";
import { useStore } from "./state";

const Credit = ({ shot }: { shot: Shot }) => <small>Picture: {shot.by || "unknown"}, <button className="link" onClick={() => openUrl(shot.page)}>Escape from Tarkov Wiki</button></small>;

/** A small picture, downloaded only once it comes into view. */
function Thumb({ shot, onOpen }: { shot: Shot; onOpen: () => void }) {
  const [near, setNear] = useState(false);
  const box = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const eye = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: "150px" });
    eye.observe(box.current!);
    return () => eye.disconnect();
  }, []);
  const src = usePicture(shot.thumb, near), name = shot.caption || shot.part || "Picture without a description";
  return <button ref={box} className="thumb" title={name} aria-label={`Enlarge: ${name}`} onClick={onOpen}>{src ? <img src={src} alt="" /> : <span>{src === null ? "No connection" : ""}</span>}<small>{name}</small></button>;
}

/** Pictures one at a time in full size: arrows turn the page, the wheel or a click zooms, dragging moves. */
function Viewer({ shots, start, onClose }: { shots: Shot[]; start: number; onClose: () => void }) {
  const [n, setN] = useState(start);
  const [zoom, setZoom] = useState(1);
  const dialog = useRef<HTMLDialogElement>(null), pane = useRef<HTMLDivElement>(null), grip = useRef<{ x: number; y: number; moved: boolean }>(undefined);
  const shot = shots[n], small = usePicture(shot.thumb), full = usePicture(shot.full, true, false);
  const turn = (by: number) => (setZoom(1), setN((n + by + shots.length) % shots.length));
  useEffect(() => dialog.current?.showModal(), []);
  const scale = (to: number) => setZoom(Math.min(5, Math.max(1, to)));
  return (
    <dialog ref={dialog} className="viewer" aria-label={shot.caption || "Picture"} onClose={onClose} onKeyDown={(e) => { if (e.key === "ArrowRight") turn(1); if (e.key === "ArrowLeft") turn(-1); }}>
      <div ref={pane} className={`pane ${zoom > 1 ? "zoomed" : ""}`} onWheel={(e) => scale(zoom * (e.deltaY < 0 ? 1.25 : 0.8))}
        onPointerDown={(e) => { grip.current = { x: e.clientX, y: e.clientY, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const g = grip.current; if (!g || !pane.current) return; const [dx, dy] = [e.clientX - g.x, e.clientY - g.y]; if (Math.hypot(dx, dy) < 4 && !g.moved) return; pane.current.scrollBy(-dx, -dy); grip.current = { x: e.clientX, y: e.clientY, moved: true }; }}
        onPointerUp={() => { if (grip.current && !grip.current.moved) scale(zoom > 1 ? 1 : 2.5); grip.current = undefined; }}>
        {full || small ? <img draggable={false} src={full || small!} alt={shot.caption} style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }} /> : <p className="empty">{full === null && small === null ? "The picture could not be loaded." : "Loading…"}</p>}
      </div>
      <footer>
        <button disabled={shots.length < 2} onClick={() => turn(-1)}>Previous</button><button disabled={shots.length < 2} onClick={() => turn(1)}>Next</button>
        <span>{shot.caption || shot.part}<small>{n + 1} of {shots.length}</small> <Credit shot={shot} /></span>
        <button onClick={() => dialog.current?.close()}>Close</button>
      </footer>
    </dialog>
  );
}

function Shots({ shots }: { shots: Shot[] }) {
  const [open, setOpen] = useState<number>();
  return <>{shots.length > 0 && <div className="shots">{shots.map((s, i) => <Thumb key={`${s.file}${i}`} shot={s} onOpen={() => setOpen(i)} />)}</div>}{open !== undefined && <Viewer shots={shots} start={open} onClose={() => setOpen(undefined)} />}</>;
}

/** What the wiki says about a task, with what belongs to the given objective first. */
export function GuideView({ task, objective }: { task: Task; objective?: string }) {
  const { game } = useStore();
  const { page, failed } = useGuide(task);
  const o = task.objectives.find((x) => x.id === objective);
  const keys = o ? (o.requiredKeys ?? []) : task.neededKeys.map((k) => k.keys ?? []);
  const wiki = task.wikiLink && <button onClick={() => openUrl(task.wikiLink!)}>Wiki</button>;
  const needs = keys.filter((k) => k.length).map((k) => k.map((i) => game?.items[i]?.name ?? "Unknown key").join(" or "));
  const mine = page ? about(page, task, objective) : { steps: [], shots: [] };
  const rest = page?.shots.filter((s) => !mine.shots.includes(s)) ?? [], found = mine.steps.length > 0 || mine.shots.length > 0;
  const all = page?.guide.parts.map((p) => ({ ...p, shots: rest.filter((s) => p.photos.some((f) => f.file === s.file)) })).filter((p) => p.steps.length || p.shots.length) ?? [];
  const whole = all.map((p, i) => <div key={i}>{p.heading && <h4>{p.heading}</h4>}{p.steps.length > 0 && <ol>{p.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>}<Shots shots={p.shots} /></div>);
  return (
    <div className="guide">
      {o && <p><b>{o.description}</b></p>}
      {needs.length > 0 && <p className="need">Keys: {needs.join(", ")}</p>}
      {page?.guide.conditions.map((c) => <p key={c} className="note">{c}</p>)}
      {!task.wikiLink ? <p className="empty">No wiki page.</p> : failed ? <p className="empty">The wiki cannot be reached.</p> : !page ? <p className="empty">Loading…</p> : !all.length && !found ? <p className="empty">No guide on the wiki yet.</p> : null}
      {found && <>{mine.steps.length > 0 && <ol>{mine.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}<Shots shots={mine.shots} /></>}
      {found && all.length > 0 ? <details><summary>The whole guide</summary>{whole}</details> : whole}
      {page && page.guide.wanted.length > 0 && <details><summary>Items and keys</summary><ul className="uses">{page.guide.wanted.map((w, i) => <li key={i}><span>{w.name}{w.amount && ` × ${w.amount}`}<small>{[w.role, w.fir && "found in raid", w.note].filter(Boolean).join(". ")}</small></span></li>)}</ul></details>}
      <div className="field">{wiki}</div>
      {page && page.rev > 0 && <small>Escape from Tarkov Wiki, shortened, CC BY-NC-SA. Pictures by their authors.</small>}
    </div>
  );
}

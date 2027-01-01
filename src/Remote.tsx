import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState, type CSSProperties, type MouseEvent } from "react";
import { bearing, distance, floorOf, mapFor, zoomFor } from "./geo";
import { usePicture } from "./guides";
import { useNow } from "./Hideout";
import { goalOf, MapView, type Card, type Shown, type Snap } from "./MapView";
import type { Stash, Tag } from "./stash";
import { rub } from "./ui";

/** Overlay windows and phones draw what the main window publishes; they hold no game data of their own. */
export function OverlayView({ kind }: { kind: "minimap" | "compass" | "item" | "stash" }) {
  const [snap, setSnap] = useState<Snap | null>(null);
  useEffect(() => {
    document.body.classList.add("overlay");
    void invoke<Snap | null>("snapshot").then(setSnap);
    const off = listen<Snap>("snapshot", (e) => setSnap(e.payload));
    return () => void off.then((f) => f());
  }, []);
  const drag = (e: MouseEvent) => void (e.altKey && e.button === 0 && (e.preventDefault(), e.stopPropagation(), getCurrentWindow().startDragging()));
  // Outside raids the overlays leave the screen, after a moment in which a new one can be placed.
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setFresh(false), 8000);
    return () => clearTimeout(t);
  }, []);
  const placed = kind === "minimap" || kind === "compass", resting = placed && !!snap?.idle && !fresh;
  const known = !!snap;
  useEffect(() => {
    if (placed && known) void invoke("lock_windows", { resting });
  }, [placed, known, resting]);
  if (!snap || resting) return null;
  if (kind === "stash") return <StashOverlay stash={snap.stash} />;
  return (
    <div onMouseDownCapture={drag} style={{ opacity: snap.overlay.opacity }}>
      {kind === "minimap" ? <div className="overlay-box"><MapView snap={snap} follow onPin={(p, remove) => void emit("pin", { p, remove })} />{snap.ends && <Left ends={snap.ends} />}{snap.guide && <GuideOverlay guide={snap.guide} />}</div> : kind === "item" ? <ItemOverlay card={snap.card} /> : <Compass snap={snap} />}
    </div>
  );
}

/** Raid time left. A Scav joins later and the clock starts again for a player who rejoins, so it can only promise "at most". */
function Left({ ends }: { ends: number }) {
  const min = Math.ceil((ends - useNow()) / 60_000);
  return min > 0 ? <output className={`left ${min <= 10 ? "low" : ""}`} title="At most this long. Shorter for a Scav, who joins later, and after you rejoin">≤ {min} min</output> : null;
}

/** What to do at the current goal and how it looks there, over the minimap until the key is pressed again. */
function GuideOverlay({ guide: g }: { guide: Shown }) {
  const src = usePicture(g.shot?.thumb);
  return (
    <div className="guide-overlay">
      <h3>{g.title}</h3><p>{g.text}</p>
      {g.needs.length > 0 && <p className="need">Needs {g.needs.join(", ")}</p>}
      {g.shot && <figure>{src ? <img src={src} alt={g.shot.caption} /> : <span className="empty">{src === null ? "The picture could not be loaded" : "Loading…"}</span>}<figcaption>{g.shot.caption}<small>Picture: {g.shot.by || "unknown"}, Escape from Tarkov Wiki</small></figcaption></figure>}
      {g.steps.length > 0 && <ol>{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
      {g.note && <p className="empty">{g.note}</p>}
      {g.of > 1 && <small className="page-no">{g.n + 1} / {g.of}</small>}
    </div>
  );
}

/** The game draws a cell as 63 of 1080 lines, so everything here is a share of the screen height. */
const CELL = 6300 / 1080;
type Doing = "reading" | "moving" | "on" | "none" | "off";
function StashOverlay({ stash }: { stash?: Stash }) {
  const [doing, setDoing] = useState<Doing>("reading");
  useEffect(() => {
    void invoke<Doing>("marks_state").then(setDoing);
    const off = listen<Doing>("marks", (e) => setDoing(e.payload));
    return () => void off.then((f) => f());
  }, []);
  const tags = doing === "on" ? (stash?.tags ?? []) : [];
  const n = (...k: Tag["kind"][]) => tags.filter((t) => k.includes(t.kind)).length;
  const hide = stash?.key && <span><kbd>{stash.key}</kbd> hides the marks</span>;
  return (
    <div className="stash">
      {tags.map((t) => <div key={`${t.x} ${t.y}`} className={`tag ${t.kind}`} style={{ left: `${(t.x - 1) * CELL}vh`, top: `${(t.y + 0.27) * CELL}vh`, width: `${CELL}vh` }}><span><b>{t.text}</b>{t.sub && <small>{t.sub}</small>}</span></div>)}
      <footer className={doing} role="status">
        <i />
        {doing === "reading" && <strong>Reading the screen…</strong>}
        {doing === "moving" && <><strong>Waiting until it stops moving…</strong>{hide}</>}
        {doing === "on" && <><strong>Marks on</strong><b className="now">Keep {n("now", "later")}</b><b className="sell">Sell {n("sell")}, about {rub(stash?.total ?? 0)}</b><b className="ask">Check {n("ask")}</b>{hide}</>}
        {doing === "none" && <><strong>No items read here</strong><span>Open your stash, a case or the search</span>{hide}</>}
        {doing === "off" && <strong>Marks off</strong>}
      </footer>
    </div>
  );
}

function ItemOverlay({ card }: { card?: Card }) {
  if (!card) return <div className="overlay-box item"><p className="empty">Point at an item in the game and press your price key</p></div>;
  return <div className="overlay-box item"><h3>{card.name}</h3>{card.advice && <div className="advice"><b className={`verdict ${card.advice.verdict}`}>{card.advice.verdict}</b><ul>{card.advice.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>}<dl>{card.prices.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>{card.needs.length ? <ul>{card.needs.map((n) => <li key={n}>{n}</li>)}</ul> : !card.advice && <p>Nothing needs this any more</p>}{!!card.barters?.length && <><h4>Barters</h4><ul>{card.barters.map((b) => <li key={b}>{b}</li>)}</ul></>}</div>;
}

function Compass({ snap }: { snap: Snap }) {
  const { position: me, target, overlay, route } = snap;
  const def = mapFor(snap.map);
  const goal = me && goalOf(snap);
  // On foot the needle follows the way round the next corner instead of pointing through walls.
  const ahead = goal && (route?.points.slice(1).find((p) => distance({ ...p, y: 0 }, me) > 6) ?? goal);
  const width = Math.min(window.innerWidth, window.innerHeight - 40);
  if (!def || !me) return <div className="compass"><output>{snap.idle ? "The compass appears here during raids. Hold Alt and drag to move it." : "Press your screenshot key to see your position"}</output></div>;
  const floor = goal && floorOf(def, goal);
  const lift = goal && !goal.tall && floor !== floorOf(def, me) && goal.y ? (goal.y > me.y ? " ▲ " : " ▼ ") + (floor ?? def.layerLabel ?? "Ground floor") : "";
  const turn = me.yaw + def.coordinateRotation;
  return (
    <div className="compass">
      <output>{goal ? `${goal.step ? `${goal.step}. ` : ""}${goal.label}: ${Math.round(route ? route.length + route.rest : distance(me, goal))} m${lift}${target.length > 1 && !goal.step ? `, ${target.length} spots` : ""}` : "No target"}</output>
      {route?.notes[0] && <output className="warn">{route.notes[0]}</output>}
      <div className="dial" style={{ transform: `scale(${overlay.scale})`, transformOrigin: "top" }}>
        <div className="turn" style={{ transform: `rotate(${-turn}deg)`, "--up": `${turn}deg` } as CSSProperties}><MapView snap={snap} follow still={{ zoom: zoomFor(def, overlay.range, width / 2) }} /></div>
        {ahead && <div className="needle" style={{ transform: `rotate(${bearing(me, { ...ahead, y: 0 }) - me.yaw}deg)` }} />}
      </div>
    </div>
  );
}

export function PhoneView() {
  const [snap, setSnap] = useState<Snap | null>(null);
  const [lost, setLost] = useState("");
  useEffect(() => {
    // The key stays in the fragment, so it is never part of a request line.
    const key = location.hash.slice(1);
    let last = "";
    const read = async () => {
      try {
        const r = await fetch("/api/state", { headers: { "X-Key": key } });
        if (r.status === 403) return setLost("This link has expired. Scan the code in ExfilScout again.");
        const body = await r.text();
        if (body !== last) last = body, setSnap(JSON.parse(body));
        setLost("");
      } catch {
        setLost("No connection to your PC. Check that ExfilScout is running and both devices use the same network.");
      }
    };
    void read();
    const t = setInterval(read, 1000);
    return () => clearInterval(t);
  }, []);
  return <div className="overlay-box">{lost && <p role="alert" className="alert">{lost}</p>}{snap ? <><MapView snap={{ ...snap, zoom: 0 }} follow />{snap.ends && <Left ends={snap.ends} />}</> : !lost && <p className="empty">Waiting for the map…</p>}</div>;
}

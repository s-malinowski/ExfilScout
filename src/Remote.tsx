import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState, type MouseEvent } from "react";
import { bearing, distance, floorOf, mapFor, zoomFor } from "./geo";
import { MapView, type Card, type Snap } from "./MapView";

/** Overlay windows and phones draw what the main window publishes; they hold no game data of their own. */
export function OverlayView({ kind }: { kind: "minimap" | "compass" | "item" }) {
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
  const resting = kind !== "item" && !!snap?.idle && !fresh;
  const known = !!snap;
  useEffect(() => {
    if (kind !== "item" && known) void invoke("lock_windows", { resting });
  }, [kind, known, resting]);
  if (!snap || resting) return null;
  return (
    <div onMouseDownCapture={drag} style={{ opacity: snap.overlay.opacity }}>
      {kind === "minimap" ? <div className="overlay-box"><MapView snap={snap} follow onPin={(p, remove) => void emit("pin", { p, remove })} /></div> : kind === "item" ? <ItemOverlay card={snap.card} /> : <Compass snap={snap} />}
    </div>
  );
}

function ItemOverlay({ card }: { card?: Card }) {
  if (!card) return <div className="overlay-box item"><p className="empty">Point at an item in the game and press your price key</p></div>;
  return <div className="overlay-box item"><h3>{card.name}</h3><dl>{card.prices.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>{card.needs.length ? <ul>{card.needs.map((n) => <li key={n}>{n}</li>)}</ul> : <p>Nothing needs this any more</p>}{!!card.barters?.length && <><h4>Barters</h4><ul>{card.barters.map((b) => <li key={b}>{b}</li>)}</ul></>}</div>;
}

function Compass({ snap }: { snap: Snap }) {
  const { position: me, target, overlay } = snap;
  const def = mapFor(snap.map);
  const goal = me && [...target].sort((a, b) => distance(me, a) - distance(me, b))[0];
  const width = Math.min(window.innerWidth, window.innerHeight - 40);
  if (!def || !me) return <div className="compass"><output>{snap.idle ? "The compass appears here during raids. Hold Alt and drag to move it." : "Press your screenshot key to see your position"}</output></div>;
  const floor = goal && floorOf(def, goal);
  const lift = goal && floor !== floorOf(def, me) && goal.y ? (goal.y > me.y ? " ▲ " : " ▼ ") + (floor ?? def.layerLabel ?? "Ground floor") : "";
  return (
    <div className="compass">
      <output>{goal ? `${goal.label}: ${Math.round(distance(me, goal))} m${lift}${target.length > 1 ? `, ${target.length} spots` : ""}` : "No target"}</output>
      <div className="dial" style={{ transform: `scale(${overlay.scale})`, transformOrigin: "top" }}>
        <div className="turn" style={{ transform: `rotate(${-(me.yaw + def.coordinateRotation)}deg)` }}><MapView snap={snap} follow still={{ zoom: zoomFor(def, overlay.range, width / 2) }} /></div>
        {goal && <div className="needle" style={{ transform: `rotate(${bearing(me, goal) - me.yaw}deg)` }} />}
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
  return <div className="overlay-box">{lost && <p role="alert" className="alert">{lost}</p>}{snap ? <MapView snap={{ ...snap, zoom: 0 }} follow /> : !lost && <p className="empty">Waiting for the map…</p>}</div>;
}

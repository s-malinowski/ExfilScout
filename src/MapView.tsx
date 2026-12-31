import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameMap } from "./data";
import { at, box, crs, distance, floorOf, mapFor, type MapDef, type Vec } from "./geo";
import { SWITCHED, toll } from "./logic";
import { useStore, type Position } from "./state";

export type MapPrefs = { on: string[]; containers: string[]; loot: string[]; size: number };
export const DEFAULTS: MapPrefs = { on: ["quests", "pmc", "scav", "shared", "transits", "names"], containers: [], loot: [], size: 1 };
export const LAYERS: [string, string][] = [
  ["quests", "Task objectives"], ["pmc", "PMC extracts"], ["scav", "Scav extracts"], ["shared", "Shared extracts"], ["transits", "Transits"], ["names", "Extract names"], ["bosses", "Bosses"],
  ["spawnPmc", "PMC spawns"], ["spawnScav", "Scav spawns"], ["locks", "Locks"], ["owned", "My keys only"], ["hazards", "Hazards"], ["btr", "BTR stops"],
];
export const COLORS: Record<string, string> = {
  quests: "#f2c14e", pmc: "#58c98b", scav: "#d9a05b", shared: "#62b6e8", transits: "#b79cf0", bosses: "#ef6a5b", spawnPmc: "#8fd0ff", spawnScav: "#c7a98a",
  locks: "#e6e0c8", btr: "#7fe0d0", loot: "#ff9fd0", container: "#a9b8b0",
};

export type Target = Vec & { label: string };
export type Mate = { id: string; name: string; map: string; position?: Position; active: string[]; needs: string[] };
export type Overlay = { opacity: number; range: number; scale: number };
export type Snap = { map: string; marks: Mark[]; areas: { title: string; outline: Vec[] }[]; size: number; position?: Position; target: Target[]; squad: Mate[]; overlay: Overlay; card?: Card; pins: Vec[]; zoom: number; idle: boolean };
export type Card = { name: string; prices: [string, string][]; needs: string[]; barters?: string[] };
const MATES = ["#ff9f6b", "#7cc7ff", "#d7a6ff", "#ffe27a", "#8ff0a4", "#ff8fb8", "#9fe8e0", "#c9d17b", "#b6b3ff", "#f0b7a0"];

export type Mark = { p: Vec; layer: string; title: string; glyph?: string; more?: string; label?: string };

export function useMarks(map: GameMap | undefined, prefs: MapPrefs): Mark[] {
  const { game, status, docs, seen } = useStore();
  return useMemo(() => {
    if (!game || !map) return [];
    const on = new Set(prefs.on);
    const out: Mark[] = [];
    if (on.has("quests"))
      for (const t of Object.values(game.tasks)) {
        if (status[t.id] !== "active" || docs.hiddenTasks?.includes(t.id)) continue;
        for (const o of t.objectives) {
          if ((docs.counts?.[o.id] ?? 0) >= (o.count ?? 1)) continue;
          const points = [...(o.zones ?? []).filter((z) => z.map === map.id).map((z) => z.position), ...(o.possibleLocations ?? []).filter((l) => l.map === map.id).flatMap((l) => l.positions)];
          for (const p of points) out.push({ p, layer: "quests", title: t.name, more: o.description, glyph: "!" });
        }
      }
    // Extracts that share a place would print their names on top of each other.
    const named: Vec[] = [];
    const alone = (p: Vec) => on.has("names") && !named.some((n) => distance(n, p) < 45) && !!named.push(p);
    for (const e of map.extracts) {
      if (!on.has(e.faction)) continue;
      const cost = toll(e, game.items);
      const more = [cost?.full, SWITCHED.has(e.name) && "needs a switch turned on"].filter(Boolean).join(", ");
      out.push({ p: e.position, layer: e.faction, title: e.name, more: more && more[0].toUpperCase() + more.slice(1), glyph: "↗", label: alone(e.position) ? (cost ? `${e.name}, ${cost.short}` : e.name) : undefined });
    }
    if (on.has("transits")) for (const t of map.transits) out.push({ p: t.position, layer: "transits", title: t.description, glyph: "⇄" });
    if (on.has("bosses"))
      for (const b of map.bosses)
        for (const l of b.spawnLocations) for (const p of l.positions) out.push({ p, layer: "bosses", title: game.mobs[b.mob]?.name ?? b.mob, more: `Chance ${Math.round(b.spawnChance * 100)}%, this spot ${Math.round(l.chance * 100)}%`, glyph: "☠" });
    for (const s of map.spawns) {
      if (on.has("spawnPmc") && s.categories.includes("player") && s.sides.some((x) => x === "pmc" || x === "all")) out.push({ p: s.position, layer: "spawnPmc", title: "PMC spawn" });
      if (on.has("spawnScav") && s.categories.includes("bot") && s.sides.includes("scav")) out.push({ p: s.position, layer: "spawnScav", title: "Scav spawn" });
    }
    if (on.has("locks") || on.has("owned"))
      for (const l of map.locks) {
        const have = docs.owned?.[l.key] ?? 0;
        if (on.has("owned") && !have) continue;
        out.push({ p: l.position, layer: "locks", title: game.items[l.key]?.name ?? "Lock", more: [have ? `Owned: ${have}` : "You do not have this key", l.needsPower && "needs power"].filter(Boolean).join(", "), glyph: "⚿" });
      }
    if (on.has("btr")) map.btrStops.forEach((b, i) => out.push({ p: b, layer: "btr", title: b.name.includes("/") ? `BTR stop ${i + 1}` : b.name, more: seen?.stop === i && seen.map === map.id ? `Seen here at ${seen.time}` : undefined, glyph: seen?.stop === i && seen.map === map.id ? "★" : "B" }));
    for (const c of map.lootContainers) if (prefs.containers.includes(c.lootContainer)) out.push({ p: c.position, layer: "container", title: game.containers[c.lootContainer]?.name ?? "Container" });
    if (prefs.loot.length)
      for (const l of map.lootLoose) {
        const hit = l.items.filter((i) => prefs.loot.includes(i));
        if (hit.length) out.push({ p: l.position, layer: "loot", title: hit.map((i) => game.items[i]?.name).join(", "), glyph: "◆" });
      }
    return out;
  }, [game, map, prefs, status, docs, seen]);
}

/** The map drawing, with one floor visible above the faded base. */
async function drawing(def: MapDef): Promise<SVGElement | null> {
  if (!def.svgPath) return null;
  const r = await fetch(def.svgPath);
  if (!r.ok) throw new Error(`Map: ${r.status}`);
  const svg = new DOMParser().parseFromString(await r.text(), "image/svg+xml").documentElement;
  if (svg.nodeName !== "svg") throw new Error("Map: invalid file");
  svg.querySelectorAll("script,foreignObject").forEach((n) => n.remove());
  for (const el of [svg, ...svg.querySelectorAll("*")]) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  return document.importNode(svg, true) as unknown as SVGElement;
}

const text = (s: string) => Object.assign(document.createElement("span"), { textContent: s }).innerHTML;

type Props = { snap: Snap; follow: boolean; onTarget?: (t: Target[]) => void; onPin?: (p: Vec, remove: boolean) => void; onProblem?: (s: string) => void; still?: { zoom: number }; padded?: boolean };

export function MapView({ snap, follow, onTarget, onPin, onProblem, still, padded }: Props) {
  const { map: name, position, target, marks, areas, size: scale, squad, pins, zoom } = snap;
  const def = mapFor(name);
  const calls = useRef({ onTarget, onPin, onProblem });
  calls.current = { onTarget, onPin, onProblem };
  const fixed = !!still;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ map: L.Map; marks: L.LayerGroup; me: L.LayerGroup; pins: L.LayerGroup } | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [svg, setSvg] = useState<SVGElement | null>(null);

  useEffect(() => {
    if (!def || !host.current) return;
    const m = L.map(host.current, { crs: crs(def), minZoom: def.minZoom - 1, maxZoom: def.maxZoom + 2, zoomSnap: 0.25, zoomControl: false, preferCanvas: true, attributionControl: !fixed, dragging: !fixed, scrollWheelZoom: !fixed });
    if (!fixed) m.attributionControl.setPrefix(false).addAttribution(`Map: ${text(def.author)}, tarkov.dev, CC BY-NC-SA 4.0`);
    const bounds = box(def.bounds);
    // The main window floats its task list over the left edge.
    m.fitBounds(bounds, padded ? { paddingTopLeft: [330, 56], paddingBottomRight: [20, 20] } : {});
    if (!fixed) m.setMaxBounds(bounds.pad(0.4));
    const group = () => L.layerGroup().addTo(m);
    view.current = { map: m, marks: group(), me: group(), pins: group() };
    m.on("contextmenu", (e) => {
      const { lat: z, lng: x } = e.latlng;
      const near = view.current!.pins.getLayers().map((p) => (p as L.Marker).getLatLng()).find((p) => m.latLngToContainerPoint(p).distanceTo(e.containerPoint) < 16);
      if (near) return calls.current.onPin?.({ x: near.lng, y: 0, z: near.lat }, true);
      if (!e.originalEvent.altKey) return calls.current.onTarget?.([{ x, y: 0, z, label: "Marked spot" }]);
      calls.current.onPin?.({ x, y: 0, z }, false);
    });
    const size = new ResizeObserver(() => m.invalidateSize());
    size.observe(host.current);
    let live = true;
    setFloor(null);
    setSvg(null);
    if (def.svgPath) drawing(def).then((s) => live && s && (L.svgOverlay(s, box(def.svgBounds ?? def.bounds)).addTo(m), setSvg(s)), (e) => live && calls.current.onProblem?.(String(e)));
    return () => {
      live = false;
      size.disconnect();
      m.remove();
      view.current = null;
    };
  }, [def, fixed, padded]);

  // Floors: named groups in the drawing, or a separate tile set.
  useEffect(() => {
    const layer = def?.layers.find((l) => l.name === floor);
    if (svg && def) {
      const ids = new Set(def.layers.map((l) => l.svgLayer).filter(Boolean));
      for (const g of svg.children) {
        if (g.id === def.svgLayer) (g as SVGElement).style.opacity = layer ? "0.35" : "1";
        else if (ids.has(g.id)) (g as SVGElement).style.display = g.id === layer?.svgLayer ? "" : "none";
      }
    }
    // A few floors are missing from the drawing and exist only as tiles, which then go on top of it.
    const over = !!def?.svgPath;
    const url = over ? (layer?.svgLayer ? undefined : layer?.tilePath) : (layer?.tilePath ?? def?.tilePath);
    if (!url || !view.current || !def) return;
    const tiles = L.tileLayer(url, { tileSize: def.tileSize ?? 256, minNativeZoom: def.minZoom, maxNativeZoom: def.maxZoom, minZoom: def.minZoom - 1, maxZoom: def.maxZoom + 2, bounds: box(def.bounds), ...(over && { pane: "overlayPane", zIndex: 2 }) }).addTo(view.current.map);
    return () => void tiles.remove();
  }, [def, floor, svg]);

  useEffect(() => {
    const g = view.current?.marks;
    if (!g || !def) return;
    g.clearLayers();
    for (const m of marks) {
      const color = COLORS[m.layer] ?? "#fff";
      const other = def.layers.length > 0 && floorOf(def, m.p) !== floor;
      const layer = m.glyph
        ? L.marker(at(m.p), { icon: L.divIcon({ className: "mark", html: `<i style="--c:${color};opacity:${other ? 0.45 : 1}">${m.glyph}</i>${m.label ? `<b style="--c:${color}">${text(m.label)}</b>` : ""}`, iconSize: [20 * scale, 20 * scale] }) })
        : L.circleMarker(at(m.p), { radius: 3.5 * scale, color, weight: 1, fillOpacity: other ? 0.2 : 0.75, opacity: other ? 0.4 : 1 });
      layer.bindTooltip(`<b>${text(m.title)}</b>${m.more ? `<br>${text(m.more)}` : ""}`, { className: "tip" });
      layer.on("click", () => calls.current.onTarget?.([{ ...m.p, label: m.title }]));
      layer.addTo(g);
    }
  }, [marks, def, floor, scale]);

  useEffect(() => {
    const g = view.current?.pins;
    g?.clearLayers();
    for (const p of pins) L.marker(at(p), { icon: L.divIcon({ className: "pin", html: "✕", iconSize: [22, 22] }) }).addTo(g!);
  }, [pins, def, fixed, padded]);

  // The zoom keys count steps, so a map opened later starts at its own zoom.
  const zoomed = useRef(zoom);
  useEffect(() => {
    const m = view.current?.map;
    const by = zoom - zoomed.current;
    zoomed.current = zoom;
    if (!m || fixed || !by) return;
    m.setZoomAround(position ? at(position) : m.getCenter(), m.getZoom() + by, { animate: false });
    if (position && follow) m.panTo(at(position), { animate: false });
  }, [zoom, fixed, position, follow]);

  useEffect(() => {
    const m = view.current?.map;
    if (!m || !areas.length) return;
    const g = L.layerGroup(areas.map((a) => L.polygon(a.outline.map(at), { color: "#ef6a5b", weight: 1, fillOpacity: 0.25 }).bindTooltip(text(a.title), { className: "tip" }))).addTo(m);
    return () => void g.remove();
  }, [areas, def]);

  useEffect(() => {
    if (def && position) setFloor(floorOf(def, position));
  }, [def, position]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.me.clearLayers();
    if (!def) return;
    const arrow = (p: Position, color: string, tip?: string) => {
      const m = L.marker(at(p), { zIndexOffset: 1000, icon: L.divIcon({ className: "me", html: `<svg viewBox="-12 -12 24 24" style="transform:rotate(${p.yaw + def.coordinateRotation}deg);fill:${color}"><path d="M0-11 7 8 0 4-7 8Z"/></svg>`, iconSize: [30, 30] }) });
      if (tip) m.bindTooltip(text(tip), { permanent: true, direction: "bottom", offset: [0, 12], className: "tip" });
      m.addTo(v.me);
    };
    squad.forEach((s, i) => s.position && mapFor(s.map) === def && arrow(s.position, MATES[i % MATES.length], `${s.name}, ${floorOf(def, s.position) ?? def.layerLabel ?? "Ground floor"}`));
    for (const t of target) L.circleMarker(at(t), { radius: 17, color: "#f2c14e", weight: 3, fill: false, interactive: false }).addTo(v.me);
    if (!position) return;
    for (const t of target) L.polyline([at(position), at(t)], { color: "#f2c14e", dashArray: "6 6", weight: 2 }).addTo(v.me);
    arrow(position, "#3fb39a");
    if (still) v.map.setView(at(position), still.zoom, { animate: false });
    // Not animated: an animated pan can collide with the pan back into bounds and leave Leaflet running on a removed map.
    else if (follow) v.map.panTo(at(position), { animate: false });
  }, [position, target, def, follow, svg, squad, still?.zoom]);

  // Being guided somewhere new brings the spots into view, clear of the task list.
  const goal = target[0]?.label;
  useEffect(() => {
    const m = view.current?.map;
    if (!m || !padded || !target.length) return;
    const all = [...target, ...(position ? [position] : [])].map(at);
    const { x: w, y: h } = m.getSize();
    if (all.every((p) => { const { x, y } = m.latLngToContainerPoint(p); return x > 330 && x < w - 20 && y > 60 && y < h - 20; })) return;
    m.fitBounds(L.latLngBounds(all), { paddingTopLeft: [350, 90], paddingBottomRight: [60, 60], maxZoom: m.getMinZoom() + 3, animate: false });
  }, [goal, def, padded]);

  if (!def) return <div className="empty">There is no public map for this location yet.</div>;
  return (
    <div className="map">
      <div ref={host} className="map-host" />
      {!fixed && def.layers.length > 0 && (
        <div className="floors" role="group" aria-label="Floors">
          {[...def.layers].reverse().map((l) => <button key={l.name} aria-pressed={floor === l.name} onClick={() => setFloor(l.name)}>{l.name}</button>)}
          <button aria-pressed={floor === null} onClick={() => setFloor(null)}>{def.layerLabel ?? "Ground floor"}</button>
        </div>
      )}
    </div>
  );
}

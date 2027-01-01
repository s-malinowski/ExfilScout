import type { Stash } from "./stash";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameMap } from "./data";
import { at, box, crs, distance, drawing, floorOf, mapFor, type Vec } from "./geo";
import type { Fix } from "./ground";
import type { Shot } from "./guides";
import { sites, SWITCHED, toll, type Place } from "./logic";
import { elsewhere } from "./mates";
import { useStore, type Position } from "./state";
import { GLYPHS, typeGlyph } from "./ui";
import type { Leg, Route } from "./way";

export type MapPrefs = { on: string[]; containers: string[]; loot: string[]; size: number };
export const DEFAULTS: MapPrefs = { on: ["quests", "pmc", "scav", "shared", "transits", "names"], containers: [], loot: [], size: 1 };
export const LAYERS: [string, string][] = [
  ["quests", "Task objectives"], ["pmc", "PMC extracts"], ["scav", "Scav extracts"], ["shared", "Shared extracts"], ["transits", "Transits"], ["names", "Extract names"], ["bosses", "Bosses"],
  ["spawnPmc", "PMC spawns"], ["spawnScav", "Scav spawns"], ["locks", "Locks"], ["owned", "My keys only"], ["hazards", "Hazards"], ["btr", "BTR stops"],
];
export const COLORS: Record<string, string> = {
  quests: "#f2c14e", pmc: "#58c98b", scav: "#d9a05b", shared: "#62b6e8", transits: "#b79cf0", bosses: "#ef6a5b", spawnPmc: "#8fd0ff", spawnScav: "#c7a98a",
  locks: "#e6e0c8", btr: "#7fe0d0", loot: "#ff9fd0", container: "#a9b8b0", gap: "#ef6a5b",
};

/** `step` marks targets that belong together as a plan and are visited in this order; `open`: the plan was made before the start was known. */
export type Target = Place & { label: string; task?: string; objective?: string; step?: number; open?: boolean };
/** One picture and the text for the current goal, as the overlay shows it. */
export type Shown = { title: string; text: string; needs: string[]; steps: string[]; shot?: Shot; n: number; of: number; note?: string };
export type Mate = { id: string; name: string; map: string; /** Server session of the raid, empty outside one. */ session: string; position?: Position; /** Of the position, in minutes. */ age: number; active: string[]; needs: string[] };
/** `range`: metres to the edge of a minimap that turns. `scale`: of the compass. */
export type Overlay = { opacity: number; range: number; scale: number; round: boolean; turn: boolean };
export type Snap = { map: string; marks: Mark[]; areas: { title: string; outline: Vec[] }[]; size: number; position?: Position; target: Target[]; squad: Mate[]; session?: string; /** Why the squad is gone. */ lost?: string; overlay: Overlay; card?: Card; stash?: Stash; pins: Vec[]; zoom: number; idle: boolean; /** When the raid time runs out, in ms. */ ends?: number; route?: Route; guide?: Shown };
export type Card = { name: string; prices: [string, string][]; needs: string[]; barters?: string[]; advice?: { verdict: string; reasons: string[] } };
const SIDES: [L.Direction, number, number][] = [["bottom", 0, 12], ["top", 0, -12], ["right", 8, 0], ["left", -8, 0]];
/** Colours of the squad, in the order of its members. */
export const MATES = ["#ff9f6b", "#7cc7ff", "#d7a6ff", "#ffe27a", "#8ff0a4", "#ff8fb8", "#9fe8e0", "#c9d17b", "#b6b3ff", "#f0b7a0"];

/** Where the way leads now: the next step of a plan, the target the way on foot chose, or the nearest one. */
export const goalOf = ({ position: me, target, route }: Pick<Snap, "position" | "target" | "route">): Target | undefined =>
  target[0]?.step || !me ? target[0] : route ? target[route.goal] : target.reduce<Target | undefined>((a, b) => (a && distance(me, a) <= distance(me, b) ? a : b), undefined);

/** `glyph`: a name out of `GLYPHS`, else a character. `areas`: everywhere this can be done. */
export type Mark = { p: Place; layer: string; title: string; glyph?: string; areas?: Vec[][]; more?: string; label?: string; task?: string; objective?: string };

export function useMarks(map: GameMap | undefined, prefs: MapPrefs): Mark[] {
  const { game, status, docs, seen } = useStore();
  return useMemo(() => {
    if (!game || !map) return [];
    const on = new Set(prefs.on);
    const out: Mark[] = [];
    if (on.has("quests"))
      for (const t of Object.values(game.tasks)) {
        if (status[t.id] !== "active" || docs.hiddenTasks?.includes(t.id)) continue;
        for (const s of sites(t, map.id, docs)) out.push({ p: s.p, layer: "quests", title: t.name, more: s.text, glyph: typeGlyph(s.type), areas: s.areas, task: t.id, objective: s.objective });
      }
    // Extracts that share a place would print their names on top of each other.
    const named: Vec[] = [];
    const alone = (p: Vec) => on.has("names") && !named.some((n) => distance(n, p) < 45) && !!named.push(p);
    for (const e of map.extracts) {
      if (!on.has(e.faction)) continue;
      const cost = toll(e, game.items);
      const more = [cost?.full, SWITCHED.has(e.en ?? e.name) && "needs a switch turned on"].filter(Boolean).join(", ");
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

const text = (s: string) => Object.assign(document.createElement("span"), { textContent: s }).innerHTML;

type Props = { snap: Snap; follow: boolean; onTarget?: (t: Target[]) => void; onPin?: (p: Vec, remove: boolean) => void; onProblem?: (s: string) => void; still?: { zoom: number }; padded?: boolean; /** Room a panel takes on the right. */ right?: number; fixes?: Fix[]; onDraw?: (p: { x: number; z: number }, floor: string | null) => void };

export function MapView({ snap, follow, onTarget, onPin, onProblem, still, padded, right = 0, fixes, onDraw }: Props) {
  const { map: name, position, target, marks, areas, size: scale, squad, session, lost, pins, zoom, route } = snap;
  const def = mapFor(name);
  const calls = useRef({ onTarget, onPin, onProblem, onDraw });
  calls.current = { onTarget, onPin, onProblem, onDraw };
  const fixed = !!still;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ map: L.Map; marks: L.LayerGroup; me: L.LayerGroup; pins: L.LayerGroup } | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const shown = useRef(floor);
  shown.current = floor;
  const [svg, setSvg] = useState<SVGElement | null>(null);

  useEffect(() => {
    if (!def || !host.current) return;
    const m = L.map(host.current, { crs: crs(def), minZoom: def.minZoom - 1, maxZoom: def.maxZoom + 2, zoomSnap: 0.25, zoomControl: false, preferCanvas: true, attributionControl: !fixed, dragging: !fixed, scrollWheelZoom: !fixed });
    const credit = text(`Map: ${def.author}${def.spare ? "" : ", tarkov.dev"}, CC BY-NC-SA 4.0`);
    if (!fixed) m.attributionControl.setPrefix(false).addAttribution(credit);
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
    m.on("click", (e) => calls.current.onDraw?.({ x: e.latlng.lng, z: e.latlng.lat }, shown.current));
    const size = new ResizeObserver(() => m.invalidateSize());
    size.observe(host.current);
    let live = true;
    setFloor(null);
    setSvg(null);
    if (def.svgPath) drawing(def).then((s) => live && s && (L.svgOverlay(s, box(def.svgBounds ?? def.bounds)).addTo(m), setSvg(s), s.classList.contains("sketch") && !fixed && m.attributionControl.removeAttribution(credit).addAttribution("Offline sketch, a few metres off")), (e) => live && calls.current.onProblem?.(String(e)));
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
      const other = def.layers.length > 0 && !m.p.tall && floorOf(def, m.p) !== floor;
      const drawn = m.glyph && GLYPHS[m.glyph as keyof typeof GLYPHS];
      const layer = m.glyph
        ? L.marker(at(m.p), { icon: L.divIcon({ className: "mark", html: `<i style="--c:${color};opacity:${other ? 0.45 : 1}">${drawn ? `<svg class="glyph" viewBox="0 0 16 16"><path d="${drawn}"/></svg>` : m.glyph}</i>${m.label ? `<b style="--c:${color}">${text(m.label)}</b>` : ""}`, iconSize: [20 * scale, 20 * scale] }) })
        : L.circleMarker(at(m.p), { radius: 3.5 * scale, color, weight: 1, fillOpacity: other ? 0.2 : 0.75, opacity: other ? 0.4 : 1 });
      layer.bindTooltip(`<b>${text(m.title)}</b>${m.more ? `<br>${text(m.more)}` : ""}`, { className: "tip" });
      layer.on("click", () => !calls.current.onDraw && calls.current.onTarget?.([{ ...m.p, label: m.title, task: m.task, objective: m.objective }]));
      // An area lets the mouse through, as it can fill the whole screen. Its mark brings it out instead.
      const faint = { fillOpacity: other ? 0.05 : 0.1, weight: 1.5, opacity: other ? 0.4 : 0.8 };
      const areas = (m.areas ?? []).map((a) => L.polygon(a.map(at), { color, interactive: false, ...faint }).addTo(g));
      if (areas.length) layer.on("mouseover", () => areas.forEach((a) => a.setStyle({ fillOpacity: 0.35, weight: 3, opacity: 1 }))).on("mouseout", () => areas.forEach((a) => a.setStyle(faint)));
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

  // Corrections drawn by hand, on the floor they belong to.
  useEffect(() => {
    const m = view.current?.map, here = fixes?.filter((f) => f.floor === floor || f.kind === "danger");
    if (!m || !here?.length) return;
    const g = L.layerGroup(here.map((f) => {
      const look = { color: f.kind === "way" ? "#58c98b" : "#ef6a5b", weight: 4, interactive: false };
      return f.kind === "danger" && f.points.length > 2 ? L.polygon(f.points.map(at), look) : L.polyline(f.points.map(at), look);
    })).addTo(m);
    for (const f of here) for (const p of f.points) L.circleMarker(at(p), { radius: 3, color: "#fff", weight: 1, interactive: false }).addTo(g);
    return () => void g.remove();
  }, [fixes, floor, def]);

  useEffect(() => {
    if (def && position) setFloor(floorOf(def, position));
  }, [def, position]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.me.clearLayers();
    if (!def) return;
    const arrow = (p: Position, color: string, opacity = 1) =>
      L.marker(at(p), { zIndexOffset: 1000, opacity, icon: L.divIcon({ className: "me", html: `<svg viewBox="-12 -12 24 24" style="transform:rotate(${p.yaw + def.coordinateRotation}deg);fill:${color}"><path d="M0-11 7 8 0 4-7 8Z"/></svg>`, iconSize: [30, 30] }) }).addTo(v.me);
    squad.forEach((s, i) => {
      if (!s.position || mapFor(s.map) !== def || elsewhere(s, session)) return;
      const color = MATES[i % MATES.length], on = floorOf(def, s.position) ?? null;
      const m = arrow(s.position, color, s.age >= 5 ? 0.45 : 1);
      // Names would turn with a map that turns.
      if (fixed) return;
      const more = [s.age > 0 && `${s.age} min`, on !== floor && (on ?? def.layerLabel ?? "Ground floor")].filter(Boolean).join(" · ");
      // ponytail: a squad stands close together, so each of the four others gets a side of its own; more than four can overlap
      const [direction, x, y] = SIDES[i % SIDES.length];
      m.bindTooltip(`<b>${text(s.name)}</b>${text(more)}`, { permanent: true, direction, offset: [x, y], className: "mate-tag" });
      m.getTooltip()?.getElement()?.style.setProperty("color", color);
    });
    for (const t of target) L.circleMarker(at(t), { radius: 17, color: "#f2c14e", weight: 3, fill: false, interactive: false }).addTo(v.me);
    for (const t of target[0]?.step ? target.slice(0, 1) : target) if (t.outline) L.polygon(t.outline.map(at), { color: "#f2c14e", weight: 3, fillOpacity: 0.12, interactive: false }).addTo(v.me);
    for (const t of target) if (t.step) L.marker(at(t), { interactive: false, icon: L.divIcon({ className: "step", html: String(t.step), iconSize: [18, 18], iconAnchor: [-6, 24] }) }).addTo(v.me);
    const dashed = (a: { x: number; z: number }, b: { x: number; z: number }, opacity = 1) => L.polyline([at(a), at(b)], { color: "#f2c14e", dashArray: "6 6", weight: 2, opacity, interactive: false }).addTo(v.me);
    // Parts on another floor are pale. The last bit, from where the known way ends to the target itself, is dashed.
    const walk = (leg: Leg | undefined, from: { x: number; z: number }, to: { x: number; z: number }, next: boolean) => {
      if (!leg?.points.length) return void dashed(from, to, next ? 1 : 0.5);
      const p = leg.points;
      for (let i = 1, s = 0; i < p.length; i++) {
        if (i < p.length - 1 && p[i].floor === p[s].floor) continue;
        L.polyline(p.slice(s, i + 1).map(at), { color: "#f2c14e", weight: next ? 4 : 2, opacity: (p[s].floor === floor ? 0.95 : 0.4) * (next ? 1 : 0.6), interactive: false }).addTo(v.me);
        s = i;
      }
      dashed(p[p.length - 1], to, next ? 1 : 0.5);
    };
    if (target[0]?.step) target.slice(1).forEach((t, i) => walk(route?.then?.[i], target[i], t, false));
    if (!position) return;
    if (route) walk(route, position, target[route.goal], true);
    else for (const t of target[0]?.step ? target.slice(0, 1) : target) dashed(position, t);
    arrow(position, "#3fb39a");
    if (still) v.map.setView(at(position), still.zoom, { animate: false });
    // Not animated: an animated pan can collide with the pan back into bounds and leave Leaflet running on a removed map.
    else if (follow) v.map.panTo(at(position), { animate: false });
  }, [position, target, route, floor, def, follow, svg, squad, session, still?.zoom]);

  // Being guided somewhere new brings the spots into view, clear of the task list.
  const goal = target[0]?.label;
  useEffect(() => {
    const m = view.current?.map;
    if (!m || !padded || !target.length) return;
    const all = [...target, ...(position ? [position] : [])].map(at);
    const { x: w, y: h } = m.getSize();
    if (all.every((p) => { const { x, y } = m.latLngToContainerPoint(p); return x > 330 && x < w - 20 - right && y > 60 && y < h - 20; })) return;
    m.fitBounds(L.latLngBounds(all), { paddingTopLeft: [350, 90], paddingBottomRight: [60 + right, 60], maxZoom: m.getMinZoom() + 3, animate: false });
  }, [goal, def, padded, right]);

  if (!def) return <div className="empty">There is no public map for this location yet.</div>;
  return (
    <div className="map">
      <div ref={host} className="map-host" />
      {lost && !fixed && <output className="lost" title={`Squad: ${lost}`}>{lost}</output>}
      {!fixed && def.layers.length > 0 && (
        <div className="floors" role="group" aria-label="Floors">
          {[...def.layers].reverse().map((l) => <button key={l.name} aria-pressed={floor === l.name} onClick={() => setFloor(l.name)}>{l.name}</button>)}
          <button aria-pressed={floor === null} onClick={() => setFloor(null)}>{def.layerLabel ?? "Ground floor"}</button>
        </div>
      )}
    </div>
  );
}

import L from "leaflet";
import raw from "./maps.json";

export type Vec = { x: number; y: number; z: number };
type Pair = [number, number];
type Extent = { height: Pair; bounds?: [Pair, Pair, ...unknown[]][] };
export type Layer = { name: string; svgLayer?: string; tilePath?: string; extents?: Extent[] };
export type MapDef = {
  key: string; altMaps?: string[]; transform: number[]; coordinateRotation: number; bounds: [Pair, Pair]; svgBounds?: [Pair, Pair];
  svgPath?: string; svgLayer?: string; tilePath?: string; tileSize?: number; minZoom: number; maxZoom: number;
  heightRange?: Pair; layerLabel?: string; author: string; authorLink?: string; /** A rough sketch in the app, for when the drawing cannot be loaded. It also has the names of the rooms, those the drawing has a floor for in #names. Ways cannot be read from either. */ spare?: string; layers: Layer[];
};

export const maps = raw as unknown as MapDef[];
export const mapFor = (name: string) => maps.find((m) => m.key === name || m.altMaps?.includes(name));

/** Game x/z to Leaflet: latitude is z, longitude is x. */
export const at = (p: { x: number; z: number }): L.LatLngTuple => [p.z, p.x];
export const box = (b: [Pair, Pair]) => L.latLngBounds([b[0][1], b[0][0]], [b[1][1], b[1][0]]);

export function crs(def: MapDef): L.CRS {
  const turn = (p: L.LatLng, degrees: number) => {
    const r = (degrees * Math.PI) / 180;
    return L.latLng(p.lng * Math.sin(r) + p.lat * Math.cos(r), p.lng * Math.cos(r) - p.lat * Math.sin(r));
  };
  const flat = L.Projection.LonLat;
  const [sx, mx, sz, mz] = def.transform;
  return L.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(sx, mx, -sz, mz),
    projection: {
      bounds: flat.bounds,
      project: (p: L.LatLng) => flat.project(turn(p, def.coordinateRotation)),
      unproject: (p: L.Point) => turn(flat.unproject(p), -def.coordinateRotation),
    },
  }) as L.CRS;
}

/** Name of the floor a point is on, or null for the base level. */
export function floorOf(def: MapDef, p: Vec): string | null {
  const hit = def.layers.find((l) =>
    l.extents?.some((e) => p.y >= e.height[0] && p.y < e.height[1] && (!e.bounds || e.bounds.some((b) => box([b[0], b[1]]).contains(at(p))))),
  );
  return hit?.name ?? null;
}

/** Zoom at which `metres` fill `pixels` on this map. */
export const zoomFor = (def: MapDef, metres: number, pixels: number) => Math.log2(pixels / (metres * def.transform[0]));

export const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.z - b.z);
/** Compass-style bearing in degrees, in the same convention as the player's yaw. */
export const bearing = (a: Vec, b: Vec) => ((Math.atan2(b.x - a.x, b.z - a.z) * 180) / Math.PI + 360) % 360;

/** How far to turn from one bearing to another: negative to the left, positive to the right, never more than half a turn. */
export const swing = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** The map drawing, made safe to put into the page. */
export async function drawing(def: MapDef): Promise<SVGElement | null> {
  if (!def.svgPath) return null;
  if (!def.spare) return load(def.svgPath);
  const [spare, plan] = await Promise.all([load(def.spare), load(def.svgPath).catch(() => undefined)]);
  // A plan that was redrawn to another size would lie in the wrong place.
  const floor = plan?.getAttribute("viewBox") === spare.getAttribute("viewBox") && plan?.querySelector("#terragroup-floor");
  if (!floor) return spare;
  floor.append(spare.querySelector("#names")!);
  return plan!;
}
async function load(path: string): Promise<SVGElement> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Map: ${r.status}`);
  const svg = new DOMParser().parseFromString(await r.text(), "image/svg+xml").documentElement;
  if (svg.nodeName !== "svg") throw new Error("Map: invalid file");
  svg.querySelectorAll("script,foreignObject").forEach((n) => n.remove());
  for (const el of [svg, ...svg.querySelectorAll("*")]) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  return document.importNode(svg, true) as unknown as SVGElement;
}

import L from "leaflet";
import type { GameMap } from "./data";
import { box, crs, drawing, floorOf, type MapDef, type Vec } from "./geo";
import { PAINT, SUB, type Hazard, type Lock, type Sheet, type Spot } from "./nav";

/** What a player drew where the map is wrong: two ends of a wall or an opening, or the corners of a dangerous place. */
export type Fix = { kind: "wall" | "way" | "danger"; floor: string | null; points: { x: number; z: number }[] };
/** Turns places in the game into cells of the picture and back. */
export type Frame = { cell: number; w: number; h: number; into: (p: { x: number; z: number }) => { x: number; y: number }; out: (p: { x: number; y: number }) => { x: number; z: number } };

/**
 * Maps whose drawing agrees with the places the game uses. On Reserve, Ground Zero and Streets most ways lead
 * through buildings the drawing has no floor plan for, so there they can only be switched on by hand.
 */
export const ROUTED = new Set(["customs", "factory", "interchange", "lighthouse", "shoreline", "woods"]);

/** Cells of half a metre, larger on maps where that would be more than some two million of them. */
export function frame(def: MapDef): Frame {
  const c = crs(def), b = box(def.svgBounds ?? def.bounds);
  const [p, q] = [c.latLngToPoint(b.getNorthWest(), 0), c.latLngToPoint(b.getSouthEast(), 0)];
  const [x0, y0, wide, high] = [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(p.x - q.x), Math.abs(p.y - q.y)];
  const metre = def.transform[0], cell = Math.max(0.5, Math.sqrt((wide * high) / metre ** 2 / 2.4e6)), k = cell * metre;
  return {
    cell, w: Math.ceil(wide / k), h: Math.ceil(high / k),
    into: (v) => { const o = c.latLngToPoint(L.latLng(v.z, v.x), 0); return { x: (o.x - x0) / k, y: (o.y - y0) / k }; },
    out: (s) => { const o = c.pointToLatLng(L.point((s.x + 0.5) * k + x0, (s.y + 0.5) * k + y0), 0); return { x: o.lng, z: o.lat }; },
  };
}

export const spotOf = (def: MapDef, f: Frame, p: Vec): Spot => {
  const { x, y } = f.into(p);
  return { x: Math.floor(x), y: Math.floor(y), floor: floorOf(def, p) };
};

// Shapes placed with <use> take their colour from where they are placed, so no rule may name all shapes.
// Anything the list does not know stays solid. A new kind of shape can make a way longer, but never lead through a wall.
const paint = (names: string, color: string, stroke = false) => `${names.split(" ").map((n) => `.${n}, .${n} *`).join(",")}{fill:${stroke ? "none" : color}!important;stroke:${stroke ? color : "none"}!important}`;
const STYLE = [
  `*{shape-rendering:crispEdges;filter:none!important;opacity:1!important;fill-opacity:1!important;stroke-dasharray:none!important}svg{fill:${PAINT.blocked}}`,
  paint("land trees cement tarmac gravel wood floor", PAINT.free), paint("water", PAINT.water), paint("rock", PAINT.blocked), paint("building wall structure", PAINT.building),
  paint("road_tarmac road_gravel", PAINT.free, true), ".road_small{stroke-width:5}.road_medium{stroke-width:8}.road_large{stroke-width:12}", paint("fence", PAINT.blocked, true), ".fence{stroke-width:1}",
  paint("floor", PAINT.free), paint("locked", PAINT.locked), paint("stairs", PAINT.stairs), ".danger,.powerline,.railroad,.map_border,.task{display:none!important}",
].join("");

/** A picture of one floor in the colours `nav.ts` reads. */
async function sheet(svg: SVGElement, def: MapDef, f: Frame, floor: string | null, fixes: Fix[]): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGElement, layer = def.layers.find((l) => l.name === floor)?.svgLayer;
  const others = new Set(def.layers.map((l) => l.svgLayer).filter(Boolean));
  for (const g of [...copy.children]) if (g.nodeName === "g" && (layer ? g.id !== layer : others.has(g.id))) g.remove();
  copy.querySelectorAll("style").forEach((s) => s.remove());
  // An outer picture in cells keeps the drawing's own scale and lets corrections use the same units.
  const lines = fixes.filter((x) => x.floor === floor && x.kind !== "danger").map((x) => `<polyline points="${x.points.map((p) => { const o = f.into(p); return `${o.x},${o.y}`; }).join(" ")}" style="fill:none;stroke:${x.kind === "wall" ? PAINT.blocked : PAINT.free};stroke-width:${1.2 / f.cell}"/>`);
  copy.setAttribute("width", String(f.w));
  copy.setAttribute("height", String(f.h));
  const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f.w} ${f.h}" width="${f.w * SUB}" height="${f.h * SUB}"><style>${STYLE}</style>${new XMLSerializer().serializeToString(copy)}${lines.join("")}</svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  await image.decode();
  return image;
}

export type Strip = { index: number; row: number; rows: number; rgba: Uint8ClampedArray };
const ROWS = 64;

/** Draws every floor, tells how large each is, then hands over the pictures strip by strip so the window stays responsive. */
export async function survey(def: MapDef, f: Frame, fixes: Fix[], begin: (sheets: Sheet[]) => void, strip: (s: Strip) => void): Promise<void> {
  const svg = await drawing(def);
  if (!svg) throw new Error("This map has no drawing to find a way on");
  const names = [null, ...def.layers.filter((l) => l.svgLayer).map((l) => l.name)];
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true })!;
  const look = (image: HTMLImageElement, x: number, y: number, w: number, h: number, scale: number) => {
    canvas.width = w * scale;
    canvas.height = h * scale;
    pen.fillStyle = PAINT.blocked;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, -x * scale, -y * scale, f.w * scale, f.h * scale);
    return pen.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const images = await Promise.all(names.map((n) => sheet(svg, def, f, n, fixes)));
  const sheets = images.map((image, i): Sheet => {
    if (!names[i]) return { floor: null, x: 0, y: 0, w: f.w, h: f.h };
    const px = look(image, 0, 0, f.w, f.h, 1);
    let [x0, y0, x1, y1] = [f.w, f.h, 0, 0];
    for (let n = 0; n < f.w * f.h; n++) if (px[n * 4] | px[n * 4 + 1] | px[n * 4 + 2]) {
      const x = n % f.w, y = Math.floor(n / f.w);
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    }
    [x0, y0] = [Math.max(0, x0 - 2), Math.max(0, y0 - 2)];
    return { floor: names[i], x: x0, y: y0, w: Math.max(1, Math.min(f.w, x1 + 3) - x0), h: Math.max(1, Math.min(f.h, y1 + 3) - y0) };
  });
  begin(sheets);
  for (const [index, s] of sheets.entries())
    for (let row = 0; row < s.h; row += ROWS) {
      const rows = Math.min(ROWS, s.h - row);
      strip({ index, row, rows, rgba: look(images[index], s.x, s.y + row, s.w, rows + 1, SUB) });
      await new Promise((r) => setTimeout(r));
    }
}

export const locksOf = (def: MapDef, f: Frame, map: GameMap): Lock[] => map.locks.map((l) => ({ ...spotOf(def, f, l.position), key: l.key }));
export const hazardsOf = (f: Frame, map: GameMap, fixes: Fix[]): Hazard[] => [
  ...map.hazards.filter((h) => h.outline?.length).map((h) => ({ label: h.name, outline: h.outline!.map(f.into) })),
  ...fixes.filter((x) => x.kind === "danger" && x.points.length > 2).map((x) => ({ label: "A place you marked as dangerous", outline: x.points.map(f.into) })),
];
/** Places where the game puts things or people, which is proof that one can stand there. */
export const provenOf = (def: MapDef, f: Frame, map: GameMap): Spot[] => [...map.lootContainers, ...map.lootLoose, ...map.spawns].map((p) => spotOf(def, f, p.position));

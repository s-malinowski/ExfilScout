import { invoke } from "@tauri-apps/api/core";
import L from "leaflet";
import type { GameMap } from "./data";
import { box, crs, drawing, floorOf, type Layer, type MapDef, type Vec } from "./geo";
import stairs from "./stairs.json";
import { PAINT, SUB, type Hazard, type Lock, type Sheet, type Spot } from "./nav";

/** Turns places in the game into cells of the picture and back. `on` starts from a point of the map at zoom 0. */
export type Frame = { cell: number; w: number; h: number; on: (p: { x: number; y: number }) => { x: number; y: number }; into: (p: { x: number; z: number }) => { x: number; y: number }; out: (p: { x: number; y: number }) => { x: number; z: number } };

/** Cells of half a metre, half of that inside one building, larger on maps where it would be more than some two million of them. */
export function frame(def: MapDef): Frame {
  const c = crs(def), b = box(def.svgBounds ?? def.bounds);
  const [p, q] = [c.latLngToPoint(b.getNorthWest(), 0), c.latLngToPoint(b.getSouthEast(), 0)];
  const [x0, y0, wide, high] = [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(p.x - q.x), Math.abs(p.y - q.y)];
  const metre = def.transform[0], cell = Math.max(def.svgPath ? 0.5 : 0.25, Math.sqrt((wide * high) / metre ** 2 / 2.4e6)), k = cell * metre;
  const on = (o: { x: number; y: number }) => ({ x: (o.x - x0) / k, y: (o.y - y0) / k });
  return {
    cell, w: Math.ceil(wide / k), h: Math.ceil(high / k), on,
    into: (v) => on(c.latLngToPoint(L.latLng(v.z, v.x), 0)),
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

/** Maps whose pictures show more than the drawing: rooms in buildings it leaves blank, and newer upper floors (the tunnels of Customs are older there). */
const ROOMS = new Set(["customs", "ground-zero", "interchange", "reserve", "shoreline"]), NEWER = new Set(["customs", "reserve"]);
/** The address of a floor's pictures, when it is read from them. */
const pictured = (def: MapDef, floor: string | null): string | undefined => {
  if (floor === null) return !def.svgPath || ROOMS.has(def.key) ? def.tilePath : undefined;
  const l = def.layers.find((l) => l.name === floor);
  return !l?.svgLayer || (NEWER.has(def.key) && floor !== "Underground") ? l?.tilePath : undefined;
};
/** On the ship every picture also shows the decks below it, each at half the brightness of the one above. */
const below = (def: MapDef, floor: string | null): string | undefined => {
  if (def.key !== "icebreaker") return;
  const low = (l?: Layer) => l?.extents?.[0].height[0] ?? 18.2, now = low(def.layers.find((l) => l.name === floor));
  const next = [undefined, ...def.layers].filter((l) => low(l) < now).sort((a, b) => low(b) - low(a));
  return next.length ? pictured(def, next[0]?.name ?? null) : undefined;
};

const shows = ({ data, width, height }: ImageData, i: number, j: number) => {
  for (let y = (j * height) >> 1; y < ((j + 1) * height) >> 1; y++) for (let x = (i * width) >> 1; x < ((i + 1) * width) >> 1; x++) if (data[(y * width + x) * 4 + 3]) return true;
  return false;
};
type Tile = { image: HTMLCanvasElement; x: number; y: number; size: number };
/**
 * Where one can stand on a floor, white on nothing. The pictures of tarkov.dev are cuts through the game itself,
 * and where a wall is cut they are see-through. The webview may show but not read them, so they come through the app.
 * With `wanted` only the surroundings of those places are read.
 */
async function plan(def: MapDef, f: Frame, floor: string | null, wanted?: Spot[]): Promise<Tile[]> {
  const path = pictured(def, floor)!, under = below(def, floor), side = def.tileSize ?? 256, tiles: Tile[] = [], outside = (def.layers.find((l) => l.name === floor)?.extents?.[0].height[0] ?? 0) > 20;
  // The zoom closest to what is read of a cell: much finer and thin walls fall between two pixels, much coarser and they blur.
  const zoom = Math.min(def.maxZoom, Math.round(Math.log2(((SUB / f.cell / def.transform[0]) * side) / 256)));
  const read = async (path: string, z: number, x: number, y: number) => {
    const bytes = await invoke<ArrayBuffer>("tile", { url: path.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)) });
    if (!bytes.byteLength) return;
    const bitmap = await createImageBitmap(new Blob([bytes])), image = document.createElement("canvas");
    [image.width, image.height] = [bitmap.width, bitmap.height];
    const pen = image.getContext("2d", { willReadFrequently: true })!;
    pen.drawImage(bitmap, 0, 0);
    return { image, pen, px: pen.getImageData(0, 0, image.width, image.height) };
  };
  const at = (x: number, y: number, z: number) => f.on({ x: (x * side) / 2 ** z, y: (y * side) / 2 ** z });
  const around = 20 / f.cell;
  let todo = [{ x: 0, y: 0 }];
  for (let z = 0; z <= zoom; z++) {
    const next: typeof todo = [], size = at(1, 0, z).x - at(0, 0, z).x;
    // A few at a time, as a map on the page does it.
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let t = todo.pop(); t; t = todo.pop()) {
        const { x, y } = t, p = at(x, y, z);
        if (p.x >= f.w || p.y >= f.h || p.x + size <= 0 || p.y + size <= 0) continue;
        if (wanted && !wanted.some((w) => w.x > p.x - around && w.x < p.x + size + around && w.y > p.y - around && w.y < p.y + size + around)) continue;
        if (z < zoom) {
          // Only the quarters that show anything are looked at more closely.
          const all = z < def.minZoom, px = all ? undefined : (await read(path, z, x, y))?.px;
          for (const i of [0, 1]) for (const j of [0, 1]) if (all || (px && shows(px, i, j))) next.push({ x: 2 * x + i, y: 2 * y + j });
          continue;
        }
        const top = await read(path, z, x, y), low = top && under ? await read(under, z, x, y) : undefined;
        if (!top) continue;
        const { data } = top.px, dim = low?.px.data;
        for (let i = 0; i < data.length; i += 4) {
          // Too dark to compare: below deck that is the metal one walks on, above it the sea of shadows further down.
          const faint = dim && dim[i] + dim[i + 1] + dim[i + 2] < 40 && !outside;
          const deck = dim && !faint && dim[i + 3] > 250 && Math.abs(data[i] - dim[i] / 2) + Math.abs(data[i + 1] - dim[i + 1] / 2) + Math.abs(data[i + 2] - dim[i + 2] / 2) < 8;
          data[i + 3] = data[i + 3] < 250 || deck ? 0 : 255;
          data[i] = data[i + 1] = data[i + 2] = 255;
        }
        top.pen.putImageData(top.px, 0, 0);
        tiles.push({ image: top.image, ...p, size });
      }
    }));
    todo = next;
  }
  return tiles;
}

/** A picture of one floor in the colours `nav.ts` reads. Without a drawing it is one solid building. */
async function sheet(svg: SVGElement | null, def: MapDef, f: Frame, floor: string | null): Promise<HTMLImageElement> {
  const copy = (svg?.cloneNode(true) ?? new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="none"><rect class="building" width="1" height="1"/></svg>`, "image/svg+xml").documentElement) as SVGElement;
  const layer = def.layers.find((l) => l.name === floor)?.svgLayer, others = new Set(def.layers.map((l) => l.svgLayer).filter(Boolean));
  for (const g of [...copy.children]) if (g.nodeName === "g" && (layer ? g.id !== layer : others.has(g.id))) g.remove();
  copy.querySelectorAll("style").forEach((s) => s.remove());
  // An outer picture in cells keeps the drawing's own scale.
  copy.setAttribute("width", String(f.w));
  copy.setAttribute("height", String(f.h));
  const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f.w} ${f.h}" width="${f.w * SUB}" height="${f.h * SUB}"><style>${STYLE}</style>${new XMLSerializer().serializeToString(copy)}</svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  await image.decode();
  return image;
}

type Picture = { whole: boolean; drawn: HTMLImageElement; tiles?: Tile[] };
export type Strip = { index: number; row: number; rows: number; rgba: Uint8ClampedArray };
const ROWS = 64;

/** Draws every floor, tells how large each is, then hands over the pictures strip by strip so the window stays responsive. */
export async function survey(def: MapDef, f: Frame, inside: Spot[], begin: (sheets: Sheet[]) => void, strip: (s: Strip) => void): Promise<void> {
  const svg = await drawing(def), names = [null, ...def.layers.filter((l) => l.svgLayer || l.tilePath).map((l) => l.name)];
  const pens = [0, 1].map(() => document.createElement("canvas").getContext("2d", { willReadFrequently: true })!);
  const look = ({ whole, drawn, tiles }: Picture, x: number, y: number, w: number, h: number, scale: number) => {
    const [px, rooms] = pens.slice(0, tiles ? 2 : 1).map((pen, i) => {
      [pen.canvas.width, pen.canvas.height] = [w * scale, h * scale];
      pen.imageSmoothingEnabled = !i;
      pen.fillStyle = PAINT.blocked;
      pen.fillRect(0, 0, w * scale, h * scale);
      if (!i) pen.drawImage(drawn, -x * scale, -y * scale, f.w * scale, f.h * scale);
      else for (const t of tiles!) if (t.x < x + w && t.y < y + h && t.x + t.size > x && t.y + t.size > y) pen.drawImage(t.image, (t.x - x) * scale, (t.y - y) * scale, t.size * scale, t.size * scale);
      return pen.getImageData(0, 0, w * scale, h * scale).data;
    });
    // The pictures open the buildings. What they show outdoors is left to the drawing, which knows fences and rocks.
    if (rooms) for (let i = 0; i < px.length; i += 4) if (px[i] > 127 && px[i + 1] < 128 && px[i + 2] > 127) {
      if (rooms[i] > 127) px[i + 1] = 255;
      else if (!whole) px[i] = px[i + 2] = 0;
    }
    return px;
  };
  const images = await Promise.all(names.map(async (floor): Promise<Picture> => {
    const whole = floor === null && !!svg, drawn = await sheet(pictured(def, floor) && !whole ? null : svg, def, f, floor);
    if (!pictured(def, floor)) return { whole, drawn };
    const px = whole ? look({ whole, drawn }, 0, 0, f.w, f.h, 1) : undefined, closed = (p: Spot) => { const i = (p.y * f.w + p.x) * 4; return px![i] > 127 && px![i + 1] < 128; };
    return { whole, drawn, tiles: await plan(def, f, floor, px && inside.filter((p) => p.floor === null && p.x >= 0 && p.x < f.w && closed(p))) };
  }));
  const sheets = images.map((image, i): Sheet => {
    const bare = !!image.tiles;
    if (!names[i]) return { floor: null, x: 0, y: 0, w: f.w, h: f.h, bare };
    const px = look(image, 0, 0, f.w, f.h, 1);
    let [x0, y0, x1, y1] = [f.w, f.h, 0, 0];
    for (let n = 0; n < f.w * f.h; n++) if (px[n * 4] | px[n * 4 + 1] | px[n * 4 + 2]) {
      const x = n % f.w, y = Math.floor(n / f.w);
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    }
    [x0, y0] = [Math.max(0, x0 - 2), Math.max(0, y0 - 2)];
    return { floor: names[i], x: x0, y: y0, w: Math.max(1, Math.min(f.w, x1 + 3) - x0), h: Math.max(1, Math.min(f.h, y1 + 3) - y0), bare };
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
/**
 * Stairs, escalators and ramps, which no data names, and one gate the pictures show closed.
 * They were read off the pictures of the floors they join, null being the ground. Four numbers give the two ends apart.
 */
export const stairsOf = (def: MapDef, f: Frame): Spot[][] =>
  ((stairs as Record<string, { floors: (string | null)[]; at: number[][] }[]>)[def.key] ?? []).flatMap((s) => s.at.map(([x, z, x2 = x, z2 = z]) => s.floors.map((floor, i) => ({ ...f.into(i ? { x: x2, z: z2 } : { x, z }), floor }))));
export const hazardsOf = (f: Frame, map: GameMap): Hazard[] => map.hazards.filter((h) => h.outline?.length).map((h) => ({ label: h.name, outline: h.outline!.map(f.into) }));
/** Places where the game puts things or people, which is proof that one can stand there. */
export const provenOf = (def: MapDef, f: Frame, map: GameMap): Spot[] => [...map.lootContainers, ...map.lootLoose, ...map.spawns].map((p) => spotOf(def, f, p.position));

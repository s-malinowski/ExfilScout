import { create, finish, guide, paint, snap, table, type Hazard, type Lock, type Net, type Sheet, type Spot, type Way } from "./nav";
import type { Strip } from "./ground";

export type Ask =
  | { do: "begin"; cell: number; sheets: Sheet[] } | { do: "strip"; strip: Strip } | { do: "finish"; locks: Lock[]; hazards: Hazard[]; inside: Spot[] }
  | { do: "way"; id: number; from: Spot; to: Spot[]; owned: string[] } | { do: "tour"; id: number; places: Spot[]; owned: string[] }
  | { do: "table"; id: number; places: Spot[]; owned: string[]; ends: number } | { do: "check"; id: number; places: Spot[] };
export type Answer = { id: number; way?: Way; tour?: (Way | undefined)[]; table?: number[][]; off?: number[] };

let net: Net;
let toured: { key: string; ways: (Way | undefined)[] } | undefined;
let last: { key: string; from: ReturnType<typeof guide> } | undefined;

onmessage = ({ data: q }: MessageEvent<Ask>) => {
  const say = (a: Answer) => postMessage(a);
  if (q.do === "begin") net = create(q.cell, q.sheets);
  if (q.do === "strip") paint(net, q.strip.index, q.strip.row, q.strip.rows, q.strip.rgba);
  if (q.do === "finish") finish(net, q.locks, q.hazards, q.inside);
  if (q.do === "way") {
    const key = JSON.stringify([q.to, q.owned]);
    if (last?.key !== key) last = { key, from: guide(net, q.to, new Set(q.owned)) };
    say({ id: q.id, way: last.from(q.from) });
  }
  if (q.do === "tour") {
    const key = JSON.stringify([q.places, q.owned]);
    if (toured?.key !== key) toured = { key, ways: q.places.slice(1).map((p, i) => guide(net, [p], new Set(q.owned))(q.places[i])) };
    say({ id: q.id, tour: toured.ways });
  }
  if (q.do === "table") say({ id: q.id, table: table(net, q.places, new Set(q.owned), q.ends) });
  if (q.do === "check") say({ id: q.id, off: q.places.map((p) => snap(net, p)?.off ?? Infinity) });
};

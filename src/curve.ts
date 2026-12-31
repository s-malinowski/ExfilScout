import { curve, fulfil, optimize, type Order, type Prices, type Result, type Step, type Want } from "./build";
import type { Game } from "./data";

export type Ask = { items: Game["items"]; gun: string; want: Want; costs: Map<string, ReturnType<Prices["of"]>>; starts: Prices["starts"]; points?: number[]; order?: Order; unsold?: boolean };
export type Answer = { best?: Result; steps?: Step[]; done?: boolean };
// A worker, because the largest guns take seconds and the window has to stay smooth. With points it draws the curve, without them it finds one build.
onmessage = ({ data: { items, gun, want, costs, starts, points, order, unsold } }: MessageEvent<Ask>) => {
  const p: Prices = { of: (id) => costs.get(id)!, starts }, say = (a: Answer) => postMessage(a);
  // Parts nobody sells only come in when there is no other way, as few of them as possible.
  if (order) say({ best: fulfil(items, gun, order, want.pins, p) ?? (unsold ? fulfil(items, gun, order, want.pins, p, 1e6) : undefined) });
  else if (points) for (const steps of curve(items, gun, want, p, points)) say({ steps });
  else say({ best: optimize(items, gun, want, p) });
  say({ done: true });
};

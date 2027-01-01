import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Window } from "@tauri-apps/api/window";
import { useEffect, useMemo, useRef, useState } from "react";
import { advise } from "./advice";
import { distance, type Vec } from "./geo";
import { about, useGuide } from "./guides";
import { DEFAULTS, goalOf, useMarks, type Card, type MapPrefs, type Overlay, type Shown, type Snap } from "./MapView";
import { ammoOf, bartersWith, bestTrader, bleeding, bleeds, coop, damage, fleaPrice, needs, toll, trend } from "./logic";
import { matchGrid, matchItem, type Word } from "./match";
import { exits, outline, renew, waysOut, type Plan } from "./raid";
import { judge, type Stash } from "./stash";
import { useStore } from "./state";
import { rub } from "./ui";
import { arrange, navOf, useRoute, type Nav } from "./way";

export const OVERLAY: Overlay = { opacity: 0.85, range: 60, scale: 1, round: false, turn: false };
export const HOTKEYS: Record<string, [string, string]> = {
  price: ["Price check", "Alt+D"], stash: ["Stash marks", "Alt+S"], minimap: ["Minimap", "Ctrl+Alt+M"], compass: ["Compass", "Ctrl+Alt+C"], extract: ["Way to an extract", "Ctrl+Alt+E"],
  guide: ["Guide on the minimap", "Ctrl+Alt+G"], next: ["Next stop", "Ctrl+Alt+N"],
  zoomIn: ["Zoom in", "Ctrl+Alt+Equal"], zoomOut: ["Zoom out", "Ctrl+Alt+Minus"],
  lock: ["Lock overlays", "Ctrl+Alt+L"], fade: ["Fade overlays", "Ctrl+Alt+F"], clear: ["Clear target", "Ctrl+Alt+X"],
};

type Scan = { lines: Word[][]; x: number; y: number; hover: boolean };
type Sweep = { lines: Word[][]; ticks: [number, number][]; run: number; look: number };

/** Builds the shared picture of the map, publishes it, and answers hotkeys. Mounted once, in the main window. */
export function useLive(): { snap: Snap; prefs: MapPrefs; refused: string[]; nav: Nav } {
  const { boot, game, map: name, docs, position, target, setTarget, pins: allPins, pin, squad, link, session, guard, status, inRaid, raidStart, scav, setProblem } = useStore();
  const map = useMemo(() => game && Object.values(game.maps).find((m) => m.normalizedName === name), [game, name]);
  const saved = docs[`map:${name}`] as Partial<MapPrefs> | undefined;
  const prefs = useMemo(() => ({ ...DEFAULTS, ...saved }), [saved]);
  const marks = useMarks(map, prefs);
  const pins = useMemo(() => allPins[name] ?? [], [allPins, name]);
  const [zoom, setZoom] = useState(0);
  const [faded, setFaded] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const [card, setCard] = useState<Card>();
  const [stash, setStash] = useState<Stash>();
  /** What to show on the screen once the new picture is published. */
  const popup = useRef<() => Promise<unknown>>(undefined);
  const list = useMemo(() => Object.values(game?.items ?? {}), [game]);
  const scan = useRef<(s: Scan) => void>(() => {});
  scan.current = ({ lines, x, y, hover }) => {
    if (!game) return;
    const found = matchItem(list, lines);
    if (!found.length && hover) return;
    popup.current = () => invoke("show_item", { x, y });
    const [item] = found;
    if (!item) return setCard({ name: "Not recognised", prices: [], needs: ["Wait until the game shows the item's name, then press the key again"] });
    if (found.length > 1) return setCard({ name: `Several items are called ${item.shortName}`, prices: found.slice(0, 6).map((i) => [i.name, rub(Math.max(fleaPrice(i), bestTrader(i)?.priceRUB ?? 0))]), needs: ["Wait until the game shows the full name to see the right one"] });
    const sell = bestTrader(item);
    const round = ammoOf(game.items, item);
    const { verdict, reasons, slot } = advise({ game, docs, status }, item, squad.filter((m) => m.needs.includes(item.id)).map((m) => m.name));
    const mine = needs(game, status, docs).filter((n) => n.item.includes(item.id)).sort((a, b) => Number(b.active) - Number(a.active));
    setCard({
      name: item.name, advice: { verdict, reasons: reasons.slice(0, 3) },
      prices: [...(round ? [["Penetration, damage", `${round.properties!.penetrationPower}, ${damage(round)}`] as [string, string], ...(bleeding(round) ? [["Light, heavy bleed", bleeds(round).join(", ")] as [string, string]] : [])] : []), ["Flea market", fleaPrice(item) ? [rub(fleaPrice(item)), trend(item)].filter(Boolean).join(", ") : "no offers"], ["Best trader", sell ? `${game.traders[sell.trader]?.name}, ${rub(sell.priceRUB)}` : "none"], ["Per slot", rub(slot)]],
      barters: bartersWith({ game, docs, status }, item.id).slice(0, 3).map(({ barter: b, count, open }) => `${count} × for ${game.items[b.offeredItem.item]?.shortName}, ${game.traders[b.trader]?.name} ${b.minTraderLevel}${open ? "" : ", locked"}`),
      needs: mine.slice(0, 4).map((n) => `${n.left} × ${n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name} ${n.key.split(":")[1]}`}${n.fir ? ", found in raid" : ""}${n.active ? " (now)" : ""}`),
    });
  };
  const sweep = useRef<(s: Sweep) => void>(() => {});
  sweep.current = ({ lines, ticks, ...at }) => {
    if (!game) return;
    const seen = judge({ game, docs, status }, matchGrid(list, lines, ticks));
    popup.current = () => invoke("show_marks", { ...at, any: seen.tags.length > 0 });
    setStash({ ...seen, key: (boot?.settings.hotkeys as Record<string, string> | undefined)?.stash ?? HOTKEYS.stash[1] });
  };
  useEffect(() => {
    const off = listen<Sweep>("stash", (e) => sweep.current(e.payload));
    return () => void off.then((f) => f());
  }, []);
  const hovering = !!boot?.settings.hover;
  useEffect(() => {
    void guard(invoke("set_hover", { on: hovering }));
    const off = listen<Scan>("scan", (e) => scan.current(e.payload));
    return () => void off.then((f) => f());
  }, [hovering, guard]);

  const settings = boot?.settings;
  const nav = useMemo(() => navOf(settings, map), [settings, map]);
  const owned = useMemo(() => Object.keys(docs.owned ?? {}).filter((k) => docs.owned![k] > 0), [docs.owned]);
  const route = useRoute(map, nav, position, target, owned, (i) => game?.items[i]?.name, setProblem);
  // Where a raid starts is known only from its first position, so that settles the order.
  const plan = docs.plan as Plan | undefined;
  const settled = useRef(false), here = useRef(position);
  here.current = position;
  // Ordering takes seconds, so only the start and end of a raid count here: a new screenshot must not begin it again.
  const placed = !!position;
  useEffect(() => {
    const position = here.current;
    if (!position) return void (settled.current = false);
    if (!game || !map) return;
    if (target.length && !target[0].step) settled.current = true;
    const all = outline(game, status, docs, map, plan?.map === map.id ? plan : { map: map.id, skip: [], exit: "", packed: [] });
    const goals = renew(all.goals, target, !settled.current, scav), ends = scav ? waysOut(map, "", true).exits : all.exits;
    if (!goals || !ends.length) return;
    let live = true;
    const out = ends.map((e) => ({ ...e.position, label: e.name }));
    void guard(arrange(map, nav, goals, out, owned, position).then((r) => live && ((settled.current = true), setTarget(r.targets))));
    return () => void (live = false);
  }, [placed, scav, target, game, map, plan, status, docs, nav, owned, guard, setTarget]);
  // The way out of a Scav must not lead the PMC in the next raid.
  useEffect(() => (scav ? () => setTarget([]) : undefined), [scav, setTarget]);

  const [page, setPage] = useState<number>();
  const goal = goalOf({ position, target, route }), task = goal?.task ? game?.tasks[goal.task] : undefined;
  const { page: text, failed } = useGuide(page === undefined ? undefined : task);
  useEffect(() => setPage((n) => n && 0), [goal?.objective]);
  const pictures = useMemo(() => {
    if (!text || !task) return { steps: [], shots: [] };
    const mine = about(text, task, goal?.objective);
    return { steps: mine.steps.length ? mine.steps : text.guide.parts.flatMap((p) => p.steps), shots: mine.shots.length ? mine.shots : text.shots };
  }, [text, task, goal?.objective]);
  // The overlay cannot be scrolled in a raid, so the text comes first and every picture has a page of its own.
  const lead = Number(pictures.steps.length > 0 || !pictures.shots.length), pages = lead + pictures.shots.length;
  const guide = useMemo<Shown | undefined>(() => {
    if (page === undefined || !game) return;
    if (!task) return { title: "No task to show", text: "Pick a task on the map first.", needs: [], steps: [], n: 0, of: 0 };
    const o = task.objectives.find((x) => x.id === goal?.objective);
    return {
      title: task.name, text: o?.description ?? "", needs: (o?.requiredKeys ?? []).map((k) => k.map((i) => game.items[i]?.name).join(" or ")), steps: page < lead ? pictures.steps.slice(0, 6) : [], shot: pictures.shots[page - lead], n: page, of: pages,
      note: failed ? "The wiki cannot be reached" : !text ? "Loading the guide…" : !pictures.steps.length && !pictures.shots.length ? "The wiki has no guide for this task" : undefined,
    };
  }, [page, game, task, goal?.objective, pictures, lead, pages, text, failed]);

  const areas = useMemo(() => (prefs.on.includes("hazards") ? (map?.hazards ?? []).filter((h) => h.outline?.length).map((h) => ({ title: h.name, outline: h.outline! })) : []), [map, prefs]);
  const set = boot?.settings.overlay as Partial<Overlay> | undefined;
  const ends = inRaid && map && raidStart ? raidStart + map.raidDuration * 60_000 : undefined;
  const snap = useMemo<Snap>(() => {
    const overlay = { ...OVERLAY, ...set };
    return { map: name, marks, areas, size: prefs.size, position, target, squad, session, lost: squad.length ? undefined : link?.problem, card, stash, pins, zoom, idle: !inRaid && !position, overlay: faded ? { ...overlay, opacity: 0.25 } : overlay, ends, route, guide };
  }, [route, guide, name, marks, areas, prefs.size, position, target, squad, session, link, set, faded, card, stash, pins, zoom, inRaid, ends]);
  useEffect(() => {
    const t = setTimeout(() => void guard(invoke("publish", { snap }).then(() => {
      const at = popup.current;
      popup.current = undefined;
      return at?.();
    })), popup.current ? 0 : 60);
    return () => clearTimeout(t);
  }, [snap, guard]);

  // Leave out each target once it has been reached, so the arrow moves on to the next.
  useEffect(() => {
    if (!position || !target.length) return;
    // The stops of a plan are visited in order, so passing a later one does not count.
    const left = target[0].step ? target.slice(distance(position, target[0]) > 8 ? 0 : 1) : target.filter((t) => distance(position, t) > 8);
    if (left.length !== target.length) setTarget(left);
  }, [position, target, setTarget]);

  const locked = useRef(false);
  const step = useRef(0);
  const act = useRef<(a: string) => void>(() => {});
  act.current = (a) => {
    if (a === "minimap" || a === "compass") void guard(invoke("toggle_window", { kind: a }));
    if (a === "lock") void guard(invoke("lock_windows", { locked: (locked.current = !locked.current) }));
    if (a === "fade") setFaded((f) => !f);
    if (a === "clear") setTarget([]);
    if (a === "next" && target[0]?.step) setTarget(target.slice(1));
    if (a === "guide") {
      // The guide lies over the minimap, so that has to be open.
      if (page === undefined) void guard(Window.getByLabel("minimap").then((w) => w || invoke("toggle_window", { kind: "minimap" })));
      setPage(page === undefined ? 0 : page + 1 < pages ? page + 1 : undefined);
    }
    if (a === "zoomIn" || a === "zoomOut") setZoom((z) => z + (a === "zoomIn" ? 0.5 : -0.5));
    if (a === "extract" && position && map) {
      // The layers decide only while it is not known who is being played.
      const shown = scav === undefined ? map.extracts.filter((e) => prefs.on.includes(e.faction)) : exits(map, scav);
      // Hardly anyone gets out through a co-op extract, so those come last.
      const near = [...shown].sort((x, y) => Number(coop(x)) - Number(coop(y)) || distance(position, x.position) - distance(position, y.position));
      const next = near[step.current++ % near.length];
      const cost = next && toll(next, game!.items);
      if (next) setTarget([{ ...next.position, label: cost ? `${next.name}, ${cost.full}` : next.name }]);
    }
  };
  useEffect(() => void (step.current = 0), [position]);
  useEffect(() => {
    const off = listen<string>("hotkey", (e) => act.current(e.payload));
    return () => void off.then((f) => f());
  }, []);
  // Spots marked on the minimap, which is a window of its own.
  useEffect(() => {
    const off = listen<{ p: Vec; remove: boolean }>("pin", (e) => pin(e.payload.p, e.payload.remove));
    return () => void off.then((f) => f());
  }, [pin]);
  const custom = boot?.settings.hotkeys as Record<string, string> | undefined;
  const ready = !!boot;
  const chosen = JSON.stringify(custom ?? {});
  useEffect(() => {
    if (!ready) return;
    const keys = Object.fromEntries(Object.entries(HOTKEYS).map(([k, [, d]]) => [k, k === "price" && hovering ? "" : (JSON.parse(chosen)[k] ?? d)]));
    void guard(invoke<string[]>("set_hotkeys", { keys })).then((r) => setRefused(r ?? []));
  }, [ready, chosen, hovering, guard]);
  return { snap, prefs, refused, nav };
}

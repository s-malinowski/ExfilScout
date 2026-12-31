import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState } from "react";
import { distance, type Vec } from "./geo";
import { DEFAULTS, useMarks, type Card, type MapPrefs, type Overlay, type Snap } from "./MapView";
import { ammoOf, bartersWith, bestTrader, bleeding, bleeds, damage, fleaPrice, needs, toll, trend } from "./logic";
import { matchItem, type Word } from "./match";
import { useStore } from "./state";
import { rub } from "./ui";

export const OVERLAY: Overlay = { opacity: 0.85, range: 60, scale: 1 };
export const HOTKEYS: Record<string, [string, string]> = {
  price: ["Price of the item under the cursor", "Alt+D"], minimap: ["Show or hide minimap", "Ctrl+Alt+M"], compass: ["Show or hide compass", "Ctrl+Alt+C"], extract: ["Guide me to the next extract", "Ctrl+Alt+E"],
  zoomIn: ["Zoom the map in", "Ctrl+Alt+Equal"], zoomOut: ["Zoom the map out", "Ctrl+Alt+Minus"],
  lock: ["Lock overlays, so clicks reach the game", "Ctrl+Alt+L"], fade: ["Fade overlays", "Ctrl+Alt+F"], clear: ["Clear target", "Ctrl+Alt+X"],
};

type Scan = { lines: Word[][]; x: number; y: number; hover: boolean };

/** Builds the shared picture of the map, publishes it, and answers hotkeys. Mounted once, in the main window. */
export function useLive(): { snap: Snap; prefs: MapPrefs; refused: string[] } {
  const { boot, game, map: name, docs, position, target, setTarget, pins: allPins, pin, squad, guard, status, inRaid } = useStore();
  const map = useMemo(() => game && Object.values(game.maps).find((m) => m.normalizedName === name), [game, name]);
  const saved = docs[`map:${name}`] as Partial<MapPrefs> | undefined;
  const prefs = useMemo(() => ({ ...DEFAULTS, ...saved }), [saved]);
  const marks = useMarks(map, prefs);
  const pins = useMemo(() => allPins[name] ?? [], [allPins, name]);
  const [zoom, setZoom] = useState(0);
  const [faded, setFaded] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const [card, setCard] = useState<Card>();
  const popup = useRef<{ x: number; y: number }>(undefined);
  const list = useMemo(() => Object.values(game?.items ?? {}), [game]);
  const scan = useRef<(s: Scan) => void>(() => {});
  scan.current = ({ lines, x, y, hover }) => {
    if (!game) return;
    const found = matchItem(list, lines);
    if (!found.length && hover) return;
    popup.current = { x, y };
    const [item] = found;
    if (!item) return setCard({ name: "Not recognised", prices: [], needs: ["Wait until the game shows the item's name, then press the key again"] });
    if (found.length > 1) return setCard({ name: `Several items are called ${item.shortName}`, prices: found.slice(0, 6).map((i) => [i.name, rub(Math.max(fleaPrice(i), bestTrader(i)?.priceRUB ?? 0))]), needs: ["Wait until the game shows the full name to see the right one"] });
    const sell = bestTrader(item);
    const round = ammoOf(game.items, item);
    const mine = needs(game, status, docs).filter((n) => n.item.includes(item.id)).sort((a, b) => Number(b.active) - Number(a.active));
    setCard({
      name: item.name,
      prices: [...(round ? [["Penetration, damage", `${round.properties!.penetrationPower}, ${damage(round)}`] as [string, string], ...(bleeding(round) ? [["Light, heavy bleed", bleeds(round).join(", ")] as [string, string]] : [])] : []), ["Flea market", fleaPrice(item) ? [rub(fleaPrice(item)), trend(item)].filter(Boolean).join(", ") : "no offers"], ["Best trader", sell ? `${game.traders[sell.trader]?.name}, ${rub(sell.priceRUB)}` : "none"], ["Per slot", rub(Math.max(fleaPrice(item), sell?.priceRUB ?? 0) / (item.width * item.height))]],
      barters: bartersWith({ game, docs, status }, item.id).slice(0, 3).map(({ barter: b, count, open }) => `${count} × for ${game.items[b.offeredItem.item]?.shortName}, ${game.traders[b.trader]?.name} ${b.minTraderLevel}${open ? "" : " (locked)"}`),
      needs: [...mine.slice(0, 5).map((n) => `${n.left} × ${n.source === "quest" ? game.tasks[n.id].name : `${game.stations[n.id].name} ${n.key.split(":")[1]}`}${n.fir ? ", found in raid" : ""}${n.active ? " (now)" : ""}`), ...squad.filter((m) => m.needs.includes(item.id)).map((m) => `${m.name} needs this`)],
    });
  };
  const hovering = !!boot?.settings.hover;
  useEffect(() => {
    void guard(invoke("set_hover", { on: hovering }));
    const off = listen<Scan>("scan", (e) => scan.current(e.payload));
    return () => void off.then((f) => f());
  }, [hovering, guard]);

  const areas = useMemo(() => (prefs.on.includes("hazards") ? (map?.hazards ?? []).filter((h) => h.outline?.length).map((h) => ({ title: h.name, outline: h.outline! })) : []), [map, prefs]);
  const set = boot?.settings.overlay as Partial<Overlay> | undefined;
  const snap = useMemo<Snap>(() => {
    const overlay = { ...OVERLAY, ...set };
    return { map: name, marks, areas, size: prefs.size, position, target, squad, card, pins, zoom, idle: !inRaid && !position, overlay: faded ? { ...overlay, opacity: 0.25 } : overlay };
  }, [name, marks, areas, prefs.size, position, target, squad, set, faded, card, pins, zoom, inRaid]);
  useEffect(() => {
    const t = setTimeout(() => void guard(invoke("publish", { snap }).then(() => {
      const at = popup.current;
      popup.current = undefined;
      return at && invoke("show_item", at);
    })), popup.current ? 0 : 60);
    return () => clearTimeout(t);
  }, [snap, guard]);

  // Leave out each target once it has been reached, so the arrow moves on to the next.
  useEffect(() => {
    if (!position || !target.length) return;
    const left = target.filter((t) => distance(position, t) > 8);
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
    if (a === "zoomIn" || a === "zoomOut") setZoom((z) => z + (a === "zoomIn" ? 0.5 : -0.5));
    if (a === "extract" && position && map) {
      const shown = map.extracts.filter((e) => prefs.on.includes(e.faction));
      const near = [...shown].sort((x, y) => distance(position, x.position) - distance(position, y.position));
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
  return { snap, prefs, refused };
}

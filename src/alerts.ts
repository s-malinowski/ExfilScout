import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo } from "react";
import { useNow, type Run } from "./Hideout";
import { finished, restocks, steady, stops, type Timer } from "./logic";
import { useStore } from "./state";

/** Tells through Windows when something in the hideout is ready or a trader with a starred offer restocks. Mounted once; in a raid it waits until the raid is over. */
export function useAlerts() {
  const { boot, game, docs, setDoc, guard, known, inRaid, raidStart } = useStore();
  const now = useNow(5000);
  // No raid lasts an hour, so a crash of the game cannot hold notifications back for good.
  const raiding = inRaid && (!raidStart || now - raidStart < 3_600_000);
  const on = !!boot && boot.settings.alerts !== false, shops = !!boot && boot.settings.restocks !== false;
  const recipes = useMemo(() => game && steady(game), [game]);
  useEffect(() => {
    if (!(on || shops) || !game || !recipes || !known || raiding) return;
    const runs = ((docs.runs as Run[] | undefined) ?? []).filter((r) => !r.collected);
    const name = (r: Run) => game.items[game.crafts.find((c) => c.id === r.craft)?.productItem.item ?? ""]?.name ?? "Craft";
    const told = (docs.told as string[] | undefined) ?? [];
    const home: Timer[] = [...runs.map((r) => ({ id: r.id, end: r.end, name: name(r) })), ...((docs.timers as Timer[] | undefined) ?? []), ...stops(recipes, docs)];
    const { fresh, done } = finished([...(on ? home : []), ...(shops ? restocks(game, docs, now) : [])], told, now);
    if (!fresh.length) return;
    setDoc("told", done);
    const tell = (title: string, list: Timer[]) => list.length && void guard(invoke("notify", { title, body: list.map((f) => f.name).join(", ") }));
    const sold = fresh.filter((f) => f.id.startsWith("restock:")), ready = fresh.filter((f) => !sold.includes(f));
    tell(ready.length === 1 ? "Ready in your hideout" : `${ready.length} things are ready in your hideout`, ready);
    tell("Restocked", sold);
  }, [on, shops, game, recipes, known, raiding, docs, now, setDoc, guard]);
}

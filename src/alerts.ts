import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { useNow, type Run } from "./Hideout";
import { finished } from "./logic";
import { useStore } from "./state";
import type { Timer } from "./Timers";

/** Tells through Windows when a craft or a timer ends. Mounted once; in a raid it waits until the raid is over. */
export function useAlerts() {
  const { boot, game, docs, setDoc, guard, known, inRaid, raidStart } = useStore();
  const now = useNow(5000);
  // No raid lasts an hour, so a crash of the game cannot hold notifications back for good.
  const raiding = inRaid && (!raidStart || now - raidStart < 3_600_000);
  const on = !!boot && boot.settings.alerts !== false;
  useEffect(() => {
    if (!on || !game || !known || raiding) return;
    const runs = ((docs.runs as Run[] | undefined) ?? []).filter((r) => !r.collected);
    const name = (r: Run) => game.items[game.crafts.find((c) => c.id === r.craft)?.productItem.item ?? ""]?.name ?? "Craft";
    const told = (docs.told as string[] | undefined) ?? [];
    const { fresh, done } = finished([...runs.map((r) => ({ id: r.id, end: r.end, name: name(r) })), ...((docs.timers as Timer[] | undefined) ?? [])], told, now);
    if (!fresh.length) return;
    setDoc("told", done);
    void guard(invoke("notify", { title: fresh.length === 1 ? "Ready in your hideout" : `${fresh.length} things are ready in your hideout`, body: fresh.map((f) => f.name).join(", ") }));
  }, [on, game, known, raiding, docs, now, setDoc, guard]);
}

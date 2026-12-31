import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "./state";

type Found = { version: string; playing: boolean } | null;

/** Looks for a new version at start and every 6 hours. It is downloaded in the background, but never while the game runs, and installed when the app closes. */
export function useUpdate() {
  const { boot, guard } = useStore();
  const [version, setVersion] = useState<string>();
  const [installing, setInstalling] = useState(false);
  const check = useCallback(async () => {
    const found = await invoke<Found>("check_update");
    setVersion(found?.version);
    return found;
  }, []);
  const install = useCallback(async () => {
    setInstalling(true);
    await guard(invoke("install_update"));
    setInstalling(false);
  }, [guard]);
  const ready = !!boot;
  const auto = boot?.settings.autoUpdate !== false;
  useEffect(() => {
    if (!ready) return;
    // Being offline is normal, so a failed background check stays quiet.
    const look = () => void check().then((f) => f && !f.playing && auto ? invoke("prepare_update") : undefined).catch(() => {});
    look();
    const timer = setInterval(look, 6 * 3_600_000);
    return () => clearInterval(timer);
  }, [ready, auto]);
  return { version, installing, check, install };
}
export type Update = ReturnType<typeof useUpdate>;

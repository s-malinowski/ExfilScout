import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "./state";

type Found = { version: string; playing: boolean } | null;

/** Looks for a new version at start and every 6 hours. Only the check at start may install by itself, and never while the game runs. */
export function useUpdate() {
  const { boot, setSetting, guard } = useStore();
  const [version, setVersion] = useState<string>();
  const [installing, setInstalling] = useState(false);
  const check = useCallback(async () => {
    const found = await invoke<Found>("check_update");
    setVersion(found?.version);
    return found;
  }, []);
  const install = useCallback(async (v: string) => {
    setInstalling(true);
    // Remembered first: a version that fails to install is not tried again at every start.
    await setSetting("updateTried", v);
    // The installer shows no window, so there has to be time to read why the app closes.
    await new Promise((done) => setTimeout(done, 3000));
    await guard(invoke("install_update"));
    setInstalling(false);
  }, [setSetting, guard]);
  const ready = !!boot;
  useEffect(() => {
    if (!ready) return;
    // Being offline is normal, so a failed background check stays quiet.
    check().then((f) => {
      if (f && !f.playing && boot.settings.autoUpdate !== false && boot.settings.updateTried !== f.version) return install(f.version);
    }).catch(() => {});
    const timer = setInterval(() => void check().catch(() => {}), 6 * 3_600_000);
    return () => clearInterval(timer);
  }, [ready]);
  return { version, installing, check, install };
}
export type Update = ReturnType<typeof useUpdate>;

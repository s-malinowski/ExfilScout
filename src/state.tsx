import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadGame, type Game, type Mode } from "./data";
import type { Vec } from "./geo";
import type { Mate, Target } from "./MapView";
import { note } from "./report";
import { inferred, statuses, type Docs, type Quests, type Status } from "./logic";

export type Profile = { id: number; name: string; mode: Mode };
export type Raid = { raid_id: string; location: string; online: boolean; at: string; ended_at: string | null; hidden: boolean; /** Null when the log did not tell. */ scav: boolean | null };
export type Folder = { path: string; exists: boolean } | null;
type Now = { place: string | null; raid: string | null; session: string | null; /** Everyone has loaded. */ ready: string | null; started: string | null; scav: boolean | null; position: Position | null; unplaced: boolean };
export type Boot = { profiles: Profile[]; settings: Record<string, unknown>; logs: Folder; shots: Folder; /** The folder with the daily copies. */ copies: string; /** What happened to the progress file, said once. */ notice: string | null };
export type Position = Vec & { yaw: number };
type Progress = { quests: Quests; docs: Docs; raids: Raid[] };

const useApp = () => {
  const [boot, setBoot] = useState<Boot>();
  const [progress, setProgress] = useState<Progress>({ quests: {}, docs: {}, raids: [] });
  const [game, setGame] = useState<Game>();
  const [map, setMap] = useState("customs");
  const [now, setNow] = useState<Now>();
  const position = now?.position ?? undefined;
  const raidStart = now?.started ? Date.parse(now.started.replace(" ", "T")) : undefined;
  const [problem, showProblem] = useState<string>();
  const setProblem = useCallback((text?: string) => { if (text) note(text); showProblem(text); }, []);
  const [target, setTarget] = useState<Target[]>([]);

  /** A task to open on the Tasks page. */
  const [wanted, openTask] = useState<string>();
  const [seen, setSeen] = useState<{ map: string; stop: number; time: string }>();
  const [pins, setPins] = useState<Record<string, Vec[]>>({});
  /** Adds or removes a marked spot on the open map. The oldest of three makes room for a fourth. */
  const pin = useCallback((p: Vec, remove: boolean) => setPins((all) => {
    const here = (all[map] ?? []).filter((o) => o.x !== p.x || o.z !== p.z);
    return { ...all, [map]: remove ? here : [...here, p].slice(-3) };
  }), [map]);
  const [squad, setSquad] = useState<Mate[]>([]);
  /** How the squad connection is doing: nothing until the first answer. `own` is the code of a squad hosted here. */
  const [link, setLink] = useState<{ own?: string; problem?: string }>();

  const guard = useCallback(async <T,>(work: Promise<T>): Promise<T | undefined> => {
    try {
      return await work;
    } catch (e) {
      setProblem(String(e));
    }
  }, []);
  const refresh = useCallback(async () => {
    const b = await invoke<Boot>("bootstrap");
    setBoot(b);
    if (b.notice) setProblem(b.notice);
  }, [setProblem]);
  useEffect(() => void guard(refresh()), [guard, refresh]);

  const profile = boot?.profiles.find((p) => p.id === boot.settings.profile) ?? boot?.profiles[0];
  const id = profile?.id;
  const mode = profile?.mode;
  /** The language of the names from the game, and whether Windows can read it from the screen. */
  const names = (boot?.settings.names as string | undefined) ?? "en";
  const [readable, setReadable] = useState(true);
  useEffect(() => { if (boot) void guard(invoke<boolean>("set_names", { lang: names })).then((ok) => setReadable(ok !== false)); }, [!boot, names, guard]);
  const current = useRef(id);
  current.current = id;
  const source = `${mode} ${names}`, played = useRef(source);
  played.current = source;

  const reload = useCallback(async () => {
    if (id === undefined) return;
    const p = await invoke<Progress>("progress", { profile: id });
    if (current.current === id) setProgress(p);
  }, [id]);
  useEffect(() => void guard(reload()), [guard, reload]);

  const loadData = useCallback(async (force = false) => {
    if (!mode) return;
    const g = await loadGame(mode, force, names);
    // A slow answer for the previous character must not replace the current one.
    if (played.current === source) setGame(g);
  }, [mode, names, source]);
  useEffect(() => {
    setGame(undefined);
    void guard(loadData());
    const timer = setInterval(() => void guard(loadData()), 20 * 60_000);
    return () => clearInterval(timer);
  }, [guard, loadData]);

  useEffect(() => {
    const off = [
      listen<Now>("now", (e) => setNow(e.payload)),
      listen<string>("problem", (e) => setProblem(e.payload)),
      listen("game", () => void guard(refresh().then(reload))),
    ];
    // Anything sent before the listeners were ready is picked up here.
    void guard(Promise.all(off).then(() => Promise.all([refresh(), invoke<Now>("now").then(setNow)])));
    return () => off.forEach((o) => void o.then((f) => f()));
  }, [guard, refresh, reload]);

  // Runs again once game data arrives, so a raid already in progress opens its map too.
  const place = now?.place?.toLowerCase();
  const found = useMemo(() => (place && game ? Object.values(game.maps).find((m) => m.nameId.toLowerCase() === place || m.scenePath?.toLowerCase() === place)?.normalizedName : undefined), [place, game]);
  useEffect(() => {
    if (!found) return;
    // Targets belong to the map they were set on.
    if (found !== map) setTarget([]);
    setMap(found);
    setSeen(undefined);
  }, [place, now?.raid, game]);

  // The game does not log level or faction, but accepted tasks give a lower bound and the side.
  const docs = useMemo(() => (game ? inferred(game.tasks, progress.quests, progress.docs) : progress.docs), [game, progress]);
  // Only what the task rules read: a saved gun build must not work everything out again.
  const status = useMemo(() => (game ? statuses(game.tasks, progress.quests, docs) : {}) as Record<string, Status>, [game, progress.quests, docs.level, docs.faction, docs.traders, docs.rep, docs.prestige]);
  const setDoc = useCallback((key: string, value: unknown) => {
    if (id === undefined) return;
    setProgress((p) => ({ ...p, docs: { ...p.docs, [key]: value } }));
    void guard(invoke("set_doc", { profile: id, key, value }));
  }, [guard, id]);
  const setCount = (key: string, n: number) => setDoc("counts", { ...progress.docs.counts, [key]: Math.max(0, n) });
  const setQuest = (quest: string, state: string | null) => guard(invoke("set_quest", { profile: id, id: quest, state }).then(reload));
  const setSetting = (key: string, value: unknown) => guard(invoke("set_setting", { key, value }).then(refresh));

  return { boot, names, readable, profile, wanted, openTask, ...progress, docs, game, status, map, setMap, position, unplaced: !!now?.unplaced, known: !!now, inRaid: !!now?.raid, raidFound: now?.raid ?? undefined, raidReady: now?.ready ?? undefined, scav: now?.scav ?? undefined, target, setTarget, pins, pin, raidMap: now?.raid || position ? found : undefined, session: now?.session ?? undefined, squad, setSquad, link, setLink, seen, setSeen, raidStart, problem, setProblem, guard, refresh, reload, loadData, setDoc, setCount, setQuest, setSetting };
};

const Ctx = createContext<ReturnType<typeof useApp> | null>(null);
export const AppProvider = ({ children }: { children: ReactNode }) => <Ctx value={useApp()}>{children}</Ctx>;
export const useStore = () => useContext(Ctx)!;

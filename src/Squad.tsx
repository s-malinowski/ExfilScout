import { invoke } from "@tauri-apps/api/core";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { needs } from "./logic";
import { MATES, type Mate } from "./MapView";
import { elsewhere, mates } from "./mates";
import { enter, isRoom } from "./relay";
import { useStore } from "./state";
import { Copy, Glyph, Info } from "./ui";

/** Address of the squad server (see server/README.md), which must also be in the CSP of tauri.conf.json. Without one, squads work on the home network only. */
const SERVER: string = import.meta.env.VITE_SQUAD_SERVER ?? "wss://exfilscout-squad.exfilscout.workers.dev";

/** On the home network `key` belongs to the host and `code` to everyone else: a host has no code to join with. Online everyone has the same `code`. */
type Setup = { name: string; id: string; key: string; code: string; on: boolean };
const setupOf = (settings?: Record<string, unknown>): Setup => {
  const s = { name: "", id: "", key: "", code: "", on: false, ...(settings?.squad as Partial<Setup> | undefined) };
  return { ...s, on: s.on && !!(s.code || s.key) };
};
const online = (s: Setup) => !!SERVER && isRoom(s.code);

/** Keeps the squad in step while it is switched on. Mounted once, in the main window. */
export function useSquad() {
  const { boot, game, status, docs, raidMap, session, position, setSquad, setLink } = useStore();
  const saved = JSON.stringify(setupOf(boot?.settings));
  const setup = useMemo(() => JSON.parse(saved) as Setup, [saved]);
  // A position comes only with a screenshot, so the others are told how old it is.
  const spot = JSON.stringify(position ?? null), taken = useRef({ spot, at: 0 });
  if (taken.current.spot !== spot) taken.current = { spot, at: Date.now() };
  const me = useMemo(() => {
    if (!setup.on || !game) return null;
    const active = Object.keys(status).filter((t) => status[t] === "active");
    const items = [...new Set(needs(game, status, docs).filter((n) => n.active).flatMap((n) => n.item))];
    // The map of the raid, not the one that is open to read.
    return { id: setup.id, name: setup.name, map: raidMap ?? "", session: session ?? "", position: raidMap ? position : undefined, active, needs: items };
  }, [setup, game, status, docs, raidMap, session, position]);
  const latest = useRef(me);
  latest.current = me;
  const { code, key, id } = setup, far = setup.on && online(setup), on = setup.on && !far;

  const room = useRef<ReturnType<typeof enter>>(undefined);
  useEffect(() => {
    if (!far) return;
    const r = room.current = enter(SERVER, code, id, (list) => setSquad((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list)), (problem) => setLink({ problem }));
    return () => {
      room.current = undefined;
      r.leave();
      setSquad([]);
      setLink(undefined);
    };
  }, [far, code, id, setSquad, setLink]);
  // After the effect above, so a new room hears about this player too.
  useEffect(() => { if (far && me) room.current?.tell(me, taken.current.at); }, [far, code, id, me]);

  useEffect(() => {
    if (!on) return;
    let live = true, missed = 0, timer = 0;
    const sync = async () => {
      // While the game data loads, as after a change of profile, there is nothing to tell yet.
      if (latest.current) try {
        // Asking every time also opens the squad again after a restart, and follows a new address of this PC.
        const own = code ? undefined : await invoke<string>("squad_host", { key });
        if (!live) return void (own && invoke("squad_leave"));
        const age = Math.floor((Date.now() - taken.current.at) / 60_000);
        const list = mates(await invoke<unknown>("squad_sync", { code: code || null, me: { ...latest.current, age } }));
        if (!live) return;
        missed = 0;
        // The same answer must not make the map and the ranking work again.
        setSquad((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list));
        setLink((old) => (old?.own === own && !old?.problem && old ? old : { own }));
      } catch (e) {
        if (!live) return;
        // One lost answer is no reason to take everyone off the map.
        if (++missed === 3) setSquad([]);
        setLink((old) => (old?.problem === String(e) ? old : { problem: String(e) }));
      }
      if (live) timer = window.setTimeout(sync, 3000);
    };
    void sync();
    return () => {
      live = false;
      clearTimeout(timer);
      setSquad([]);
      setLink(undefined);
      if (!code) void invoke("squad_leave");
    };
  }, [on, code, key, setSquad, setLink]);
}

/** Link and QR code that open the live map on a phone. */
export function PhoneLink() {
  const { guard } = useStore();
  const [qr, setQr] = useState("");
  const share = async () => {
    const address = await guard(invoke<string>("share"));
    if (!address) return;
    const [host, key] = address.split("/");
    setQr(await QRCode.toDataURL(`http://${host}/?view=phone#${key}`, { margin: 2, width: 360 }));
  };
  return <>
    <div className="field"><button onClick={() => void share()}>Show QR code</button></div>
    {qr && <><img className="qr" src={qr} alt="QR code with the phone map link" /><small>Anyone with this link can see your map until you close ExfilScout.</small></>}
  </>;
}

/** The colour a squad member has on the map. */
export const Dot = ({ mate }: { mate: Mate }) => {
  const { squad } = useStore();
  return <i className="dot" title={mate.name} style={{ background: MATES[squad.findIndex((m) => m.id === mate.id) % MATES.length] }} />;
};

/** Opens the squad box. Shows who is there, and a lost connection, without opening it. */
export function SquadButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const { boot, squad, link } = useStore();
  return <button className={link?.problem ? "minus" : undefined} title={link?.problem ?? (setupOf(boot?.settings).on ? "You are in a squad" : "Play together")} aria-expanded={open} onClick={onClick}><Glyph n="people" />Squad {squad.map((m) => <Dot key={m.id} mate={m} />)}</button>;
}

/** Host or join a squad, and who is in it. */
export function SquadTile() {
  const { boot, game, squad, link, session, setSetting } = useStore();
  const setup = setupOf(boot?.settings);
  const [name, setName] = useState(setup.name);
  const [code, setCode] = useState(setup.code);
  const save = (s: Partial<Setup>) => void setSetting("squad", { ...setup, name: name.trim(), id: setup.id || crypto.randomUUID(), ...s });
  const fresh = () => crypto.randomUUID().replaceAll("-", "");
  const home = () => save({ on: true, code: "", key: fresh() });
  const place = (m: Mate) => Object.values(game?.maps ?? {}).find((x) => x.normalizedName === m.map)?.name;
  return (
    <div className="tile squad">
      <h2>Squad <Info text={`${SERVER ? "One player hosts and sends the code to the others. It goes through the ExfilScout server, which stores nothing. At home: no server, but all of you must be on the same network, and the code works until the host leaves." : "One player hosts and sends the code to the others on the same home network. The code works until the host leaves."} ${SERVER ? "There Windows" : "Windows"} may ask the host once to allow access. The squad sees your name, your position, your active tasks and the items you need.`} /></h2>
      {setup.on ? <>
        <div className="field">
          {(link?.own || online(setup)) && <Copy label="Copy code" title="Send it to your squad" text={() => link?.own ?? setup.code} />}
          <button onClick={() => save({ on: false, name: setup.name })}>Leave</button>
          <small role="status" className={link?.problem ? "minus" : ""}>{link?.problem ?? (!link ? "Connecting…" : setup.code ? "Joined" : "Hosting")}</small>
        </div>
        {squad.length > 0 ? <ul>{squad.map((m) => <li key={m.id}><Dot mate={m} /><b>{m.name}</b><small>{place(m)}{elsewhere(m, session) && ", other raid"}</small></li>)}</ul> : link && !link.problem && <small>Nobody else yet</small>}
      </> : <>
        <div className="field"><input aria-label="Your name" placeholder="Your name" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={!name.trim()} title={name.trim() ? undefined : "Enter your name first"} onClick={() => (SERVER ? save({ on: true, code: fresh() }) : home())}>Host</button>
          {SERVER && <button disabled={!name.trim()} title="Without the server, on the same network only" onClick={home}>At home</button>}</div>
        <form className="field" onSubmit={(e) => (e.preventDefault(), save({ on: true, code: code.trim() }))}><input aria-label="Squad code" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} /><button disabled={!name.trim() || !code.trim()}>Join</button></form>
      </>}
    </div>
  );
}

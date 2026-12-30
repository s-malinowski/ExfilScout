import { invoke } from "@tauri-apps/api/core";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { needs, taskMaps } from "./logic";
import type { Mate } from "./MapView";
import { useStore } from "./state";

export type SquadSetup = { name: string; id: string; code: string; on: boolean };

/** Keeps the squad in step while it is switched on. Mounted once, in the main window. */
export function useSquad() {
  const { boot, game, status, docs, map, position, setSquad, setProblem } = useStore();
  const setup = boot?.settings.squad as SquadSetup | undefined;
  const me = useMemo(() => {
    if (!setup?.on || !game) return null;
    const active = Object.keys(status).filter((t) => status[t] === "active");
    const items = [...new Set(needs(game, status, docs).filter((n) => n.active).flatMap((n) => n.item))];
    return { id: setup.id, name: setup.name.slice(0, 24), map, position, active, needs: items } satisfies Mate;
  }, [setup, game, status, docs, map, position]);
  useEffect(() => {
    if (!me) return setSquad([]);
    let live = true;
    const sync = () => invoke<Mate[]>("squad_sync", { code: setup!.code || null, me }).then((m) => live && setSquad(m.filter((x) => x && typeof x.name === "string" && Array.isArray(x.active) && Array.isArray(x.needs))), (e) => live && setProblem(String(e)));
    void sync();
    const t = setInterval(sync, 3000);
    return () => { live = false; clearInterval(t); };
  }, [me, setup?.code, setSquad, setProblem]);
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
    <p>Shows your live map in the phone's browser. Both devices need to be on the same network, and Windows may ask you to allow access once.</p>
    <button onClick={() => void share()}>Show QR code</button>
    {qr && <><img className="qr" src={qr} alt="QR code with the phone map link" /><small>Anyone with this link can see your map until you close ExfilScout.</small></>}
  </>;
}

// ponytail: the Squad page is switched off for now; to bring it back add it to PAGES in App.tsx and call useSquad() in App.
export function Squad() {
  const { boot, game, status, squad, setSetting, guard } = useStore();
  const setup: SquadSetup = { name: "", id: "", code: "", on: false, ...(boot?.settings.squad as Partial<SquadSetup> | undefined) };
  const [name, setName] = useState(setup.name);
  const [code, setCode] = useState(setup.code);
  const [link, setLink] = useState("");
  const [pin, setPin] = useState("");
  if (!game) return null;
  const share = async () => {
    const address = await guard(invoke<string>("share"));
    if (!address) return;
    setLink(address);
  };
  const save = (s: Partial<SquadSetup>) => setSetting("squad", { ...setup, name, id: setup.id || crypto.randomUUID(), ...s });
  const people = [{ id: "me", name: name || "You", active: Object.keys(status).filter((t) => status[t] === "active") }, ...squad];
  const plan = Object.values(game.maps)
    .map((m) => ({ m, rows: people.map((p) => ({ p, tasks: p.active.map((t) => game.tasks[t]).filter((t) => t && taskMaps(t).includes(m.id)) })) }))
    .map((x) => ({ ...x, players: x.rows.filter((r) => r.tasks.length).length, total: x.rows.reduce((s, r) => s + r.tasks.length, 0) }))
    .filter((x) => x.total && (!pin || x.rows.some((r) => r.tasks.some((t) => t.id === pin))))
    .sort((a, b) => b.players - a.players || b.total - a.total);
  const all = [...new Set(people.flatMap((p) => p.active))].map((t) => game.tasks[t]).filter(Boolean);
  return (
    <section className="page">
      <div className="split even">
        <div className="tile">
          <h2>Phone or tablet map</h2>
          <PhoneLink />
        </div>
        <div className="tile">
          <h2>Squad</h2>
          <p>One player hosts and sends the code to the others. Outside your home network, use a private network such as Tailscale or Radmin VPN.</p>
          <div className="field"><label>Your name <input maxLength={24} value={name} onChange={(e) => setName(e.target.value)} /></label></div>
          {setup.on ? <><p>{setup.code ? "You joined a squad." : "You are hosting."} Squadmates online: {squad.length}</p><button onClick={() => void save({ on: false })}>Leave squad</button></> : <>
            <button disabled={!name.trim()} onClick={() => void share().then(() => save({ on: true, code: "" }))}>Host a squad</button>
            <div className="field"><input placeholder="Squad code" value={code} onChange={(e) => setCode(e.target.value)} /><button disabled={!name.trim() || !code.trim()} onClick={() => void save({ on: true, code: code.trim() })}>Join</button></div></>}
          {setup.on && !setup.code && (link ? <p>Squad code: <code>{link}</code></p> : <button onClick={() => void share()}>Show squad code</button>)}
          <ul>{squad.map((m) => <li key={m.id}>{m.name}, {Object.values(game.maps).find((x) => x.normalizedName === m.map)?.name}</li>)}</ul>
        </div>
      </div>
      <h2>Raid planner</h2>
      <label>Must include <select value={pin} onChange={(e) => setPin(e.target.value)}><option value="">Any task</option>{all.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      {!plan.length && <p className="empty">No active tasks tied to a map yet.</p>}
      <div className="tiles">{plan.map(({ m, rows, players, total }) => <div key={m.id} className="tile"><small>{players} of {people.length} players, {total} tasks</small><strong>{m.name}</strong>{rows.filter((r) => r.tasks.length).map((r) => <div key={r.p.id}><b>{r.p.name}</b><ul>{r.tasks.map((t) => <li key={t.id}>{t.name}</li>)}</ul></div>)}</div>)}</div>
    </section>
  );
}

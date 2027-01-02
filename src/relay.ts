import type { Mate } from "./MapView";
import { mates } from "./mates.ts";

/** What a player tells the squad. The age of the position is added when it is sent. */
type Me = Omit<Mate, "age">;
const MINUTE = 60_000;

/** A room code made by this app. A squad on the home network has an address in its code instead. */
export const isRoom = (code: string) => /^[0-9a-f]{32}$/.test(code);

/**
 * Stays in a room on the squad server until `leave`. Sends only what changed, and never faster than the server allows:
 * the newest state waits for its turn, so nothing is lost. `report` gets a problem, or nothing once connected.
 */
export function enter(server: string, code: string, id: string, show: (squad: Mate[]) => void, report: (problem?: string) => void) {
  const squad = new Map<string, { mate: Mate; at: number }>();
  let socket: WebSocket | undefined, ready = false, left = false, failed = 0, gap = 5000;
  let me: { state: Me; text: string; taken: number } | undefined, sent = "", last = 0, heard = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined;

  // The others send a position once, so its age is counted here.
  const publish = () => show(mates([...squad.values()].map(({ mate, at }) => ({ ...mate, age: mate.age + Math.floor((Date.now() - at) / MINUTE) }))));
  const send = () => {
    clearTimeout(waiting);
    if (!ready || !me || me.text === sent) return;
    const wait = last + gap - Date.now();
    if (wait > 0) return void (waiting = setTimeout(send, wait));
    socket!.send(JSON.stringify({ ...me.state, age: Math.floor((Date.now() - me.taken) / MINUTE) }));
    [sent, last] = [me.text, Date.now()];
  };
  const connect = () => {
    const ws = socket = new WebSocket(`${server}/${code}?id=${encodeURIComponent(id)}`);
    const lost = (why: string, final: boolean) => {
      if (left || socket !== ws) return;
      socket = undefined;
      ready = false;
      clearTimeout(waiting);
      ws.close();
      report(why);
      // One short break is no reason to take everyone off the map.
      if (++failed === 3) { squad.clear(); publish(); }
      // Not all at once after the server restarts.
      retry = setTimeout(connect, (final ? MINUTE : Math.min(MINUTE, 1000 * 2 ** (failed - 1))) * (0.75 + Math.random() / 2));
    };
    ws.onclose = (e) => lost(e.code >= 4000 && e.reason ? e.reason : "Server offline", e.code > 4000);
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      heard = Date.now();
      if (data === "pong") return;
      let m: { gap?: number; ids?: string[]; hello?: string; gone?: string; mate?: unknown };
      try { m = JSON.parse(data); } catch { return; }
      if (m.ids) {
        gap = Math.max(0, Number(m.gap) || 0);
        for (const known of squad.keys()) if (!m.ids.includes(known)) squad.delete(known);
        [ready, failed, sent] = [true, 0, ""];
        report();
        publish();
        send();
      } else if (m.hello) {
        sent = "";
        send();
      } else if (m.gone) {
        if (squad.delete(m.gone)) publish();
      } else {
        const [mate] = mates([m.mate]);
        if (!mate) return;
        squad.set(mate.id, { mate, at: Date.now() });
        publish();
      }
    };
    heard = Date.now();
  };
  const beat = setInterval(() => {
    publish();
    // A cable that was pulled closes nothing by itself.
    if (socket && Date.now() - heard > 2.5 * MINUTE) return socket.onclose?.({ code: 0, reason: "" } as CloseEvent);
    if (ready) socket!.send("ping");
  }, MINUTE);
  connect();
  return {
    /** `taken`: when the position was taken. */
    tell(state: Me, taken: number) {
      me = { state, text: JSON.stringify(state), taken };
      send();
    },
    leave() {
      left = true;
      clearInterval(beat);
      clearTimeout(waiting);
      clearTimeout(retry);
      socket?.close();
    },
  };
}

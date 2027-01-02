// The squad server: passes what each player sends to the others in the same room. It stores and logs nothing.
// A room is a random code made by the app, so there are no accounts and nothing to create here.
import { DurableObject } from "cloudflare:workers";

const SEATS = 10;
const MAX_TEXT = 256 * 1024;
/** Updates that may come at once, for those a slow network held back. */
const BURST = 3;
/** The app pings once a minute. After this long without a sign of life a player is gone. */
const SILENT = 150_000;

export default {
  fetch(request, env) {
    const room = new URL(request.url).pathname.match(/^\/([0-9a-f]{32})$/)?.[1];
    if (!room || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("ExfilScout squad server", { status: 404 });
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.gap = Number(env.GAP_SECONDS) * 1000 || 5000;
    // Answered without waking the room up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  fetch(request) {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const { 0: client, 1: server } = new WebSocketPair();
    const answer = new Response(null, { status: 101, webSocket: client });
    // The same player again is a new connection in place of one that broke.
    for (const old of this.open()) if (old.deserializeAttachment().id === id) old.close(4002, "Open elsewhere");
    const others = this.open();
    const refuse = !/^[\w-]{1,64}$/.test(id) ? "Wrong code" : others.length >= SEATS ? "Squad full" : "";
    if (refuse) {
      // A refused upgrade would not tell the app why.
      server.accept();
      server.close(4001, refuse);
      return answer;
    }
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, last: Date.now(), credit: BURST });
    server.send(JSON.stringify({ gap: this.gap, ids: others.map((o) => o.deserializeAttachment().id) }));
    // Nothing is stored, so the others tell the new one about themselves.
    this.tell(server, { hello: id });
    return answer;
  }

  webSocketMessage(ws, text) {
    const now = Date.now(), { id, last, credit } = ws.deserializeAttachment();
    const left = Math.min(BURST, credit + (now - last) / this.gap) - 1;
    if (left < 0) return this.drop(ws, "Too many updates");
    ws.serializeAttachment({ id, last: now, credit: left });
    let mate;
    try { mate = typeof text === "string" && text.length <= MAX_TEXT && JSON.parse(text); } catch { /* refused below */ }
    if (!mate || typeof mate !== "object" || Array.isArray(mate)) return this.drop(ws, "Wrong update");
    // Nobody can speak for another player.
    this.tell(ws, { mate: { ...mate, id } });
  }

  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }

  /** Connections in use. Those of a computer that lost power or network are closed on the way. */
  open() {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws.readyState !== WebSocket.OPEN) return false;
      const seen = Math.max(ws.deserializeAttachment().last, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (Date.now() - seen < SILENT) return true;
      ws.close(4000, "Silent");
      return false;
    });
  }

  tell(from, message) {
    const text = JSON.stringify(message);
    for (const ws of this.open()) if (ws !== from) ws.send(text);
  }

  drop(ws, why) {
    ws.close(4003, why);
    this.gone(ws);
  }

  gone(ws) {
    const { id } = ws.deserializeAttachment();
    if (!this.open().some((o) => o !== ws && o.deserializeAttachment().id === id)) this.tell(ws, { gone: id });
  }
}

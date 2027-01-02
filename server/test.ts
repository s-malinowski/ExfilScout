// Runs the real server on this computer and plays a squad on it: npm run test:server. With an address (npm run test:server -- wss://…) it plays on that server instead.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { enter, isRoom } from "../src/relay.ts";

const PORT = 18787, live = process.argv[2], URL = live ?? `ws://127.0.0.1:${PORT}`, GAP = live ? 5000 : 1000;
const server = live ? undefined : spawn(`npx --yes wrangler@4.160.0 dev --port ${PORT} --ip 127.0.0.1 --var GAP_SECONDS:${GAP / 1000}`, { cwd: import.meta.dirname, shell: true, stdio: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
let log = "";
for (const s of server ? [server.stdout, server.stderr] : []) s.on("data", (d) => (log += d));
const stop = () => { if (server) try { process.platform === "win32" ? execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" }) : server.kill(); } catch { /* gone already */ } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => unknown, ms = 8000) => {
  for (const end = Date.now() + ms; !ok(); await sleep(20)) assert.ok(Date.now() < end, `${what} did not happen`);
};
const code = () => crypto.randomUUID().replaceAll("-", "");
const state = (id: string, x = 0) => ({ id, name: id.toUpperCase(), map: "customs", session: "s", position: { x, y: 0, z: 0, yaw: 0 }, active: ["t"], needs: ["i"] });
const player = (room: string, id: string) => {
  const p = { squad: [] as any[], problem: "none yet" as string | undefined, seen: [] as { at: number; x: number }[], sees: () => p.squad.map((m) => m.id).join(), ...({} as ReturnType<typeof enter>) };
  Object.assign(p, enter(URL, room, id, (s) => { p.squad = s; const x = s[0]?.position?.x; if (x !== undefined && p.seen.at(-1)?.x !== x) p.seen.push({ at: Date.now(), x }); }, (e) => (p.problem = e)));
  return p;
};
const raw = (room: string, id: string) => new Promise<{ ws: WebSocket; closed: Promise<string> }>((done, fail) => {
  const ws = new WebSocket(`${URL}/${room}?id=${id}`);
  const closed = new Promise<string>((r) => (ws.onclose = (e) => r(`${e.code} ${e.reason}`)));
  ws.onopen = () => done({ ws, closed });
  ws.onerror = () => fail(new Error("refused"));
});

try {
  for (const end = Date.now() + 60_000; ; await sleep(300)) {
    if (await fetch(URL.replace("ws", "http")).then((r) => r.status === 404, () => false)) break;
    assert.ok(Date.now() < end && server?.exitCode == null, `The server did not start:\n${log}`);
  }
  assert.ok(isRoom(code()) && !isRoom("192.168.0.10:17870/abc") && !isRoom("abc"));
  const room = code(), a = player(room, "a"), b = player(room, "b"), stranger = player(code(), "z");
  a.tell(state("a"), Date.now() - 180_000);
  b.tell(state("b"), Date.now());
  stranger.tell(state("z"), Date.now());
  await until("Two players seeing each other", () => a.sees() === "b" && b.sees() === "a");
  assert.equal(b.squad[0].age, 3);
  assert.equal(a.problem, undefined);

  // A quick series: the first goes at once, the newest follows after the gap, the ones between are left out.
  // Both may still repeat themselves for the other, who has just come.
  await sleep(2 * GAP + 300);
  b.seen = [];
  const start = Date.now();
  for (let x = 1; x <= 5; x++) a.tell(state("a", x), Date.now());
  await until("The newest position", () => b.squad[0].position.x === 5);
  assert.deepEqual(b.seen.map((s) => s.x), [1, 5]);
  assert.ok(b.seen[0].at - start < 500 && b.seen[1].at - start >= GAP - 50, JSON.stringify(b.seen.map((s) => s.at - start)));

  // Someone who comes later learns about everyone, although the server stores nothing.
  const c = player(room, "c");
  c.tell(state("c"), Date.now());
  await until("The late one seeing everybody", () => c.sees() === "a,b" && a.sees() === "b,c");
  assert.equal(c.squad[0].position.x, 5);
  c.leave();
  await until("The one who left going away", () => a.sees() === "b" && b.sees() === "a");

  // The same player on a new connection is still one player, and nobody can speak for another.
  const fake = await raw(room, "d"), again = await raw(room, "d");
  assert.equal(await fake.closed, "4002 Open elsewhere");
  again.ws.send(JSON.stringify({ ...state("a", 99), name: "Liar" }));
  await until("The update", () => b.sees() === "a,d");
  assert.equal(b.squad[0].position.x, 5);
  again.ws.send("[]");
  assert.equal(await again.closed, "4003 Wrong update");
  await until("The one who was thrown out going away", () => b.sees() === "a");
  const spam = await raw(room, "s");
  for (let i = 0; i < 8; i++) spam.ws.send(JSON.stringify(state("s", i)));
  assert.equal(await spam.closed, "4003 Too many updates");

  const more = await Promise.all([..."efghijkl"].map((id) => raw(room, id)));
  const late = player(room, "late");
  await until("The full squad", () => late.problem === "Squad full");
  late.leave();
  more.forEach((m) => m.ws.close());
  await assert.rejects(raw("wrong", "a"));
  assert.equal(stranger.sees(), "");

  stop();
  if (server) await until("The lost server", () => a.problem === "Server offline");
  for (const p of [a, b, stranger]) p.leave();
  console.log("The squad server works");
} finally {
  stop();
}
process.exit(0);

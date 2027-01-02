#!/usr/bin/env node
// An isolated T3 Code server with made-up threads and steady made-up work.
//   lab.mjs setup HOME            home folder, two small git projects, Replay as the only provider
//   lab.mjs threads HOME N        N threads with real replayed turns (the patterns for `grow`)
//   lab.mjs grow HOME GB          copies those threads, with new ids, until the history has this size
//   lab.mjs run HOME SECONDS      server + steady work, until SECONDS are over or HOME/stop exists
// BIN=<apps/server/dist/bin.mjs or src/bin.ts>  REPO=<checkout>
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
const [cmd, homeArg, arg] = process.argv.slice(2);
const HERE = import.meta.dirname, home = path.resolve(homeArg), base = path.join(home, "base"), data = path.join(base, "userdata");
const REPO = path.resolve(process.env.REPO ?? "."), BIN = path.resolve(process.env.BIN ?? path.join(REPO, "apps/server/dist/bin.mjs"));
const dbFile = path.join(data, "statev2.sqlite"), num = (k, d) => Number(process.env[k] ?? d);
const keep = [...Object.keys(process.env).filter((k) => /^(LAB_TRUTH|INJECT_)/.test(k)), "PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "COMSPEC", "ComSpec", "PATHEXT", "ProgramFiles", "ProgramData", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "SystemDrive"];
const env = { ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME: home, USERPROFILE: home, APPDATA: path.join(home, "appdata"), LOCALAPPDATA: path.join(home, "localappdata"), TEMP: path.join(home, "tmp"), TMP: path.join(home, "tmp"), TMPDIR: path.join(home, "tmp"), T3CODE_DEV_SEED: "0", T3CODE_NO_BROWSER: "true", T3CODE_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", NODE_NO_WARNINGS: "1", ...JSON.parse(process.env.LAB_ENV ?? "{}") };
const projects = [0, 1].map((i) => path.join(home, `project-${i}`));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8", windowsHide: true });
const cli = (...a) => new Promise((ok, no) => { const p = spawn(process.execPath, [BIN, ...a, "--base-dir", base], { cwd: home, env, windowsHide: true }); let o = "", e = ""; p.stdout.on("data", (b) => (o += b)); p.stderr.on("data", (b) => (e += b)); p.on("exit", (c) => (c ? no(Error(`${a.slice(0, 2)} exit ${c}: ${(e + o).slice(-900)}`)) : ok(o))); });
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function setup() {
  for (const d of ["appdata", "localappdata", "tmp"]) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  for (const p of projects) {
    for (let i = 0; i < num("FILES", 1500); i++) { const d = path.join(p, `src/m${i % 40}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `f${i}.ts`), `export const v${i} = ${i};\n`.repeat(40)); }
    git(p, "-c", "init.defaultRefFormat=files", "init", "-q", "-b", "main"); git(p, "add", "."); git(p, "-c", "user.name=lab", "-c", "user.email=lab@example.com", "commit", "-qm", "init");
  }
  const off = Object.fromEntries(["codex", "claudeAgent", "cursor", "githubCopilot", "muse", "pi", "opencode", "antigravity"].map((driver) => [driver, { driver, enabled: false }]));
  const replay = { driver: "acpRegistry", enabled: true, displayName: "Replay (dev)", config: { source: "local", commandPath: process.execPath, commandArgs: [path.join(REPO, "apps/server/scripts/dev-replay-agent.ts")] } };
  fs.writeFileSync(path.join(data, "settings.json"), JSON.stringify({ defaultModelSelection: { instanceId: "devReplay", model: "showcase" }, textGenerationModelSelection: { instanceId: "devReplay", model: "showcase" }, providerInstances: { ...off, devReplay: replay } }, null, 1));
}

async function start(extra = {}) {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  fs.rmSync(path.join(data, "server-runtime.json"), { force: true });
  const log = fs.openSync(path.join(home, "server.log"), "a");
  const p = spawn(process.execPath, ["--import", pathToFileURL(path.join(HERE, "probe.mjs")).href, ...(process.env.LAB_IMPORT ? ["--import", pathToFileURL(path.resolve(process.env.LAB_IMPORT)).href] : []), BIN, "serve", "--host", "127.0.0.1", "--port", String(port), "--no-browser", "--base-dir", base], { cwd: home, env: { ...env, LAB_PROBE: path.join(process.env.LAB_OUT ?? home, "probe.ndjson"), ...(process.env.LAB_PROFILE ? { LAB_PROFILE: "1" } : {}), ...extra }, stdio: ["ignore", log, log], windowsHide: true });
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => { p.kill(); process.exit(1); });
  const t = Date.now();
  while (!fs.existsSync(path.join(data, "server-runtime.json"))) { if (p.exitCode !== null || Date.now() - t > 300000) throw Error("server did not start: " + fs.readFileSync(path.join(home, "server.log"), "utf8").slice(-1500)); await wait(100); }
  say("server up in", Date.now() - t, "ms, pid", p.pid, "port", port);
  const token = (await cli("auth", "session", "issue", "--token-only")).trim();
  return { p, port, token, origin: `http://127.0.0.1:${port}`, stop: async () => { if (p.exitCode === null) { if (process.platform === "win32") { try { execFileSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} } else p.kill("SIGTERM"); } for (let i = 0; i < 80 && p.exitCode === null && p.signalCode === null; i++) await wait(100); if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL"); } };
}

// The server's own WebSocket protocol (Effect RPC as JSON), only what this needs.
async function connect(s) {
  const version = Number(/ORCHESTRATION_PROTOCOL_VERSION\s*=\s*(\d+)/.exec(fs.readFileSync(path.join(REPO, "packages/contracts/src/environment.ts"), "utf8"))[1]);
  const { ticket } = await (await fetch(s.origin + "/api/auth/websocket-ticket", { method: "POST", headers: { authorization: `Bearer ${s.token}` } })).json();
  const ws = new WebSocket(`${s.origin.replace("http", "ws")}/ws?orchestrationProtocol=${version}&wsTicket=${encodeURIComponent(ticket)}`);
  const open = new Map(); let id = 0;
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(Error("ws failed")); });
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  ws.onmessage = async (e) => {
    const text = typeof e.data === "string" ? e.data : Buffer.from(await e.data.arrayBuffer()).toString();
    for (const m of [JSON.parse(text)].flat()) {
      const r = open.get(String(m.requestId));
      if (m._tag === "Chunk") { send({ _tag: "Ack", requestId: m.requestId }); for (const v of m.values) r?.item?.(v); }
      else if (m._tag === "Exit") { open.delete(String(m.requestId)); m.exit._tag === "Success" ? r?.ok(m.exit.value) : r?.no(Error(JSON.stringify(m.exit).slice(0, 600))); }
      else if (m._tag === "Defect") say("defect", JSON.stringify(m).slice(0, 400));
    }
  };
  const ping = setInterval(() => send({ _tag: "Ping" }), 10000);
  const call = (tag, payload, item) => new Promise((ok, no) => { const i = String(++id); open.set(i, { ok, no, item }); send({ _tag: "Request", id: i, tag, payload, headers: [] }); });
  return { call, version, close: () => { clearInterval(ping); ws.close(); }, get up() { return ws.readyState === 1; } };
}

const threadIds = (where = "") => { const db = new DatabaseSync(dbFile, { readOnly: true }); try { return db.prepare(`select thread_id from orchestration_v2_projection_threads where deleted_at is null ${where}`).all().map((r) => r.thread_id); } finally { db.close(); } };

// the provider lists its models a moment after the server answers
const retry = async (...a) => { for (let i = 0; ; i++) try { return await cli(...a); } catch (e) { if (i > 20 || !/not advertised/.test(e.message)) throw e; await wait(1500); } };
async function threads(n) {
  const s = await start(); const ids = [];
  try {
    for (const p of projects) await cli("project", "add", p);
    for (let i = 0; i < n; i++) { const r = JSON.parse(await retry("thread", "start", projects[i % 2], `Made-up task ${i}`, "--title", `Made-up thread ${i}`, "--provider", "devReplay", "--model", i % 2 ? "bench-heavy" : "showcase", "--json")); ids.push(r.threadId); }
    const c = await connect(s);
    for (let turn = 0; turn < num("TURNS", 3); turn++) { await wait(num("TURN_WAIT", 9000)); for (const t of ids) await send(c, t, `next ${turn}`).catch((e) => say("send", e.message)); }
    await wait(12000); c.close();
  } finally { await s.stop(); }
  fs.writeFileSync(path.join(home, "live.json"), JSON.stringify(ids)); say("threads", ids.length, "history", (fs.statSync(dbFile).size / 1e6).toFixed(1), "MB");
}
const send = (c, threadId, text) => { const id = crypto.randomUUID(); return c.call("orchestration.dispatchCommand", { type: "message.dispatch", commandId: id, threadId, messageId: id, text, attachments: [], createdBy: "user", creationSource: "web", dispatchMode: { type: "start_immediately" } }); };
export { start, connect, send, cli, threadIds, home, base, data, dbFile, projects, say, num, env, git, REPO };

async function run(seconds) {
  const s = await start(), until = Date.now() + seconds * 1000, live = JSON.parse(fs.readFileSync(path.join(home, "live.json"), "utf8")), all = threadIds().filter((t) => !live.includes(t));
  const marks = fs.createWriteStream(path.join(process.env.LAB_OUT ?? home, "client.ndjson"), { flags: "a" }), note = (o) => marks.write(JSON.stringify({ end: Date.now(), ...o }) + "\n");
  const go = () => Date.now() < until && !fs.existsSync(process.env.LAB_STOP ?? path.join(home, "stop")) && s.p.exitCode === null;
  let c = await connect(s), reads = 0, turns = 0, failed = 0;
  const watch = () => { c.call("orchestration.subscribeShell", { requestCompletionMarker: true, omitIdleSubagents: true, omitOlderSettled: true }, () => {}).catch(() => {}); for (const cwd of projects) c.call("subscribeVcsStatus", { cwd }, () => {}).catch((e) => say("vcs", e.message)); };
  watch();
  const headers = { authorization: `Bearer ${s.token}`, "x-t3-orchestration-protocol": String(c.version) };
  const head = /ORCHESTRATION_PROTOCOL_HEADER\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(REPO, "packages/contracts/src/environment.ts"), "utf8")); if (head) headers[head[1]] = String(c.version);
  const jobs = [
    // what a person's phone notices: the time a tiny request takes
    (async () => { while (go()) { const t = performance.now(); try { await (await fetch(s.origin + "/.well-known/t3/environment")).arrayBuffer(); } catch { failed++; } const ms = performance.now() - t; if (ms > 200) note({ k: "slow", ms: Math.round(ms) }); await wait(250); } })(),
    // open old threads, each from a cold part of the history
    (async () => { let i = 0; while (go()) { if (all.length) { const t = all[(i++ * 7919) % all.length], at = performance.now(); try { const r = await fetch(`${s.origin}/api/orchestration/threads/${t}/bounded?compactTurnItems=1&dedupeBodies=1&compactIds=1&deferWork=1`, { headers }); const size = (await r.arrayBuffer()).byteLength; if (!r.ok) failed++; reads++; note({ k: "read", ms: Math.round(performance.now() - at), status: r.status, size }); } catch { failed++; } } await wait(num("READ_MS", 400)); } })(),
    // turns that stream, write and take checkpoints
    (async () => { let i = 0; while (go()) { try { if (!c.up) { c = await connect(s); watch(); } fs.writeFileSync(path.join(projects[i % 2], "src/m0/now.ts"), `export const now = ${Date.now()};\n`); await Promise.race([send(c, live[i % live.length], `turn ${i}`), wait(60000)]); turns++; } catch (e) { failed++; if (failed < 5) say("turn", e.message.slice(0, 300)); } i++; await wait(num("TURN_MS", 2500)); } })(),
  ];
  await Promise.all(jobs); say("reads", reads, "turns", turns, "failed", failed, "exit", s.p.exitCode); c.close(); await s.stop();
}

// Copies pattern threads. Ids are UUIDs inside ids, keys and payloads, so one replace gives each copy its own.
const settled = (p) => JSON.stringify({ ...JSON.parse(p), settledOverride: "settled", settledAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" });
function grow(gb) {
  const db = new DatabaseSync(dbFile), live = JSON.parse(fs.readFileSync(path.join(home, "live.json"), "utf8"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF; PRAGMA cache_size=-400000; PRAGMA foreign_keys=OFF;");
  const tables = db.prepare("select name from sqlite_master where type='table' and name not like '%search%' and name not like '%outbox%' and name not like '%receipts%' and name not like '%launch_workflows%' and name not like '%count%' and name not like '%buckets%' and name not like '%provider_session%' and name not like 'scheduled%' and name not like 'workflow%' and name not like 'effect_sql%'").all().map((t) => t.name)
    .map((name) => ({ name, cols: db.prepare("select name from pragma_table_info(?)").all(name).map((c) => c.name) })).filter((t) => t.cols.includes("thread_id") || t.name === "orchestration_events");
  const fix = db.prepare("update orchestration_v2_projection_threads set payload_json=?, updated_at='2026-12-20T09:00:00.000Z' where thread_id=?");
  db.exec("BEGIN"); for (const r of db.prepare("select thread_id,payload_json from orchestration_v2_projection_threads where payload_json like '%\"settledAt\":null%'").all()) if (!live.includes(r.thread_id)) fix.run(settled(r.payload_json), r.thread_id); db.exec("COMMIT");
  const kept = new Set(db.prepare("select project_id from projection_projects").all().map((r) => r.project_id));
  const words = Array.from({ length: 4096 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(36)); let w = 0;
  const filler = (n) => { let s = ""; while (s.length < n) { s += words[(w = (Math.imul(w, 1103515245) + 12345) >>> 0) & 4095] + (w & 15 ? " " : "\\n"); } return s; };
  const patterns = live.map((t) => tables.map(({ name, cols }) => { const auto = cols[0] === "sequence"; const use = auto ? cols.slice(1) : cols; const rows = db.prepare(`select ${use.join(",")} from ${name} where ${name === "orchestration_events" ? "stream_id" : "thread_id"}=?`).all(t); return { name, use, text: JSON.stringify(rows), n: rows.length }; }).filter((t) => t.n));
  const inserts = new Map(tables.map(({ name, cols }) => { const use = cols[0] === "sequence" ? cols.slice(1) : cols; return [name, db.prepare(`insert or ignore into ${name}(${use.join(",")}) values(${use.map(() => "?").join(",")})`)]; }));
  const hex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g; let k = 0, size = 0; const pad = num("PAD", 6000);
  for (; size < gb * 1e9; k++) {
    db.exec("BEGIN");
    for (let j = 0; j < 20; j++) { const tag = (k * 20 + j + 1).toString(16).padStart(8, "0");
      for (const t of patterns[(k * 20 + j) % patterns.length]) for (const row of JSON.parse(t.text.replace(hex, (u) => (kept.has(u) ? u : tag + u.slice(8))))) {
        if (pad && (t.name.endsWith("turn_items") || t.name.endsWith("_events") || t.name === "orchestration_events") && typeof row.payload_json === "string" && row.payload_json.length > 200) row.payload_json = row.payload_json.replace(/"((?:text|output|aggregatedOutput))":"([^"]{20,})/, (m, key, v) => `"${key}":"${filler(pad)}${v}`);
        if (t.name === "orchestration_v2_projection_threads") row.payload_json = settled(row.payload_json);
        inserts.get(t.name).run(...t.use.map((c) => row[c] ?? null)); } }
    db.exec("COMMIT"); size = fs.statSync(dbFile).size + (fs.existsSync(dbFile + "-wal") ? fs.statSync(dbFile + "-wal").size : 0);
    if (k % 25 === 0) say("copies", (k + 1) * 20, (size / 1e9).toFixed(2), "GB");
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close(); say("history", (fs.statSync(dbFile).size / 1e9).toFixed(2), "GB in", k * 20, "copied threads");
}

if (cmd === "setup") setup(); else if (cmd === "threads") await threads(Number(arg)); else if (cmd === "grow") grow(Number(arg)); else if (cmd === "run") await run(Number(arg));
if (["setup", "threads", "grow", "run"].includes(cmd)) process.exit(0);

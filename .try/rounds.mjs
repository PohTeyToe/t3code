// rounds.mjs HOME NAME "N,M,S,B,X" STYLE   one server for the whole round; each letter is one phase:
//   N nothing   M little free memory   S full Defender scan   B both   X both, with HOME excluded from Defender
// STYLE steady: memory is taken once per phase and kept. pulse: taken for 20 s, given back for 10 s, again and again.
// FREE = GB left available while memory is held, SEC = seconds per phase. Results: ../NAME and $OUT/NAME after each phase.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path"; import { setTimeout as wait } from "node:timers/promises";
const [home, name, plan, style] = process.argv.slice(2), SEC = Number(process.env.SEC ?? 120), FREE = process.env.FREE ?? "2";
const out = path.join(path.resolve(home), "..", name), send = path.join(process.env.OUT ?? path.join(out, "send"), name), win = path.resolve(home).replaceAll("/", "\\");
fs.mkdirSync(out); fs.mkdirSync(send, { recursive: true });
const ps = (c) => { try { return execFileSync("powershell", ["-NoProfile", "-Command", c], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { return "ERR " + String(e.stderr).slice(0, 300); } };
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), MP = "C:/Program Files/Windows Defender/MpCmdRun.exe";
say(ps(`Set-MpPreference -DisableRealtimeMonitoring $false -ScanAvgCPULoadFactor 50 -DisableArchiveScanning $false -ScanOnlyIfIdleEnabled $false; Remove-MpPreference -ExclusionPath 'C:\\','D:\\'; Start-Sleep 5; $s=Get-MpComputerStatus; $p=Get-MpPreference; "realtime $($s.RealTimeProtectionEnabled) excluded [$($p.ExclusionPath)]"`));
const phases = plan.split(","), stop = path.join(out, "stop"), log = [];
const server = spawn(process.execPath, [path.join(import.meta.dirname, "lab.mjs"), "run", home, String(phases.length * (SEC + 60) + 200)], { stdio: "inherit", windowsHide: true, env: { ...process.env, LAB_OUT: out, LAB_STOP: stop } });
const counters = ["\\Memory\\Available MBytes", "\\Memory\\Pages Input/sec", "\\PhysicalDisk(_Total)\\Disk Read Bytes/sec", "\\PhysicalDisk(_Total)\\Avg. Disk sec/Read", "\\PhysicalDisk(_Total)\\Avg. Disk sec/Write", "\\Processor(_Total)\\% Processor Time", "\\Process(MsMpEng)\\% Processor Time", "\\Process(MsMpEng)\\IO Read Bytes/sec", "\\Process(MsMpEng)\\Working Set"];
const perf = spawn("typeperf", ["-si", "2", "-f", "CSV", "-o", path.join(out, "counters.csv"), ...counters], { stdio: "ignore", windowsHide: true });
const save = () => { fs.writeFileSync(path.join(out, "phases.json"), JSON.stringify(log)); for (const f of ["phases.json", "probe.ndjson", "client.ndjson", "counters.csv"]) try { fs.copyFileSync(path.join(out, f), path.join(send, f)); } catch {} try { fs.copyFileSync(path.join(home, "base/userdata/logs/event-loop-stalls.ndjson"), path.join(send, "event-loop-stalls.ndjson")); } catch {} };
await wait(40000);
for (const k of phases) {
  const mem = "MBX".includes(k), scans = "SBX".includes(k);
  ps((k === "X" ? `Add-MpPreference -ExclusionPath '${win}'` : `Remove-MpPreference -ExclusionPath '${win}' -ErrorAction SilentlyContinue`));
  await wait(3000);
  const row = { k, style, free: FREE, from: Date.now(), grabs: [] }; let scan, ended, hold;
  if (scans) { scan = spawn(MP, ["-Scan", "-ScanType", "2"], { stdio: "ignore", windowsHide: true }); scan.on("exit", () => (ended ??= Date.now())); await wait(5000); }
  else await wait(5000);
  const grab = () => { row.grabs.push(Date.now()); hold = spawn(process.execPath, [path.join(import.meta.dirname, "hold.mjs"), FREE], { stdio: "ignore", windowsHide: true }); };
  const until = row.from + SEC * 1000;
  if (!mem) await wait(until - Date.now());
  else if (style === "steady") { grab(); await wait(until - Date.now()); }
  else while (until - Date.now() > 25000) { grab(); await wait(20000); hold.kill(); await wait(10000); }
  row.to = Date.now(); hold?.kill();
  row.scan = scan ? (ended ? `ended after ${Math.round((ended - row.from) / 1000)} s` : "running") : "-";
  row.state = ps(`$s=Get-MpComputerStatus; $p=Get-MpPreference; "rt=$($s.RealTimeProtectionEnabled) ex=[$($p.ExclusionPath)]"`);
  if (scan) ps(`& '${MP}' -Scan -Cancel`);
  log.push(row); save(); say(JSON.stringify({ ...row, grabs: row.grabs.length })); await wait(15000);
}
fs.writeFileSync(stop, ""); await new Promise((r) => server.once("exit", r)); perf.kill(); save(); say("round done"); process.exit(0);

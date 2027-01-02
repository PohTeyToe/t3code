// Preloaded into the server's main thread: writes every pause of its event loop and one line per second.
import { isMainThread } from "node:worker_threads";
import { createWriteStream } from "node:fs";
if (isMainThread && process.env.LAB_PROBE) {
  const out = createWriteStream(process.env.LAB_PROBE, { flags: "a" });
  const STEP = 20, MIN = Number(process.env.LAB_MIN_PAUSE ?? 200);
  const read = () => {
    const r = process.resourceUsage(), t = process.threadCpuUsage?.() ?? { user: 0, system: 0 };
    return { at: performance.now(), user: r.userCPUTime / 1e3, sys: r.systemCPUTime / 1e3, main: (t.user + t.system) / 1e3, majflt: r.majorPageFault, fsRead: r.fsRead };
  };
  let before = read(), second = before, worst = 0;
  setInterval(() => {
    const now = read(), gap = now.at - before.at - STEP;
    if (gap > worst) worst = gap;
    if (gap >= MIN) out.write(JSON.stringify({ k: "pause", end: Date.now(), ms: Math.round(gap), mainCpuMs: Math.round(now.main - before.main), allCpuMs: Math.round(now.user + now.sys - before.user - before.sys), faults: now.majflt - before.majflt }) + "\n");
    if (now.at - second.at >= 1000) {
      out.write(JSON.stringify({ k: "s", end: Date.now(), worst: Math.round(worst), mainCpuMs: Math.round(now.main - second.main), allCpuMs: Math.round(now.user + now.sys - second.user - second.sys), faults: now.majflt - second.majflt, rssMb: Math.round(process.memoryUsage.rss() / 1048576) }) + "\n");
      second = now; worst = 0;
    }
    before = now;
  }, STEP).unref();
  if (process.env.LAB_PROFILE) {
    // Names what the main thread was in during each pause: V8 samples the stack also inside a blocking native call.
    const { Session } = await import("node:inspector");
    const s = new Session(); s.connect();
    const post = (m, p) => new Promise((ok, no) => s.post(m, p, (e, r) => (e ? no(e) : ok(r))));
    await post("Profiler.enable"); await post("Profiler.setSamplingInterval", { interval: 5000 });
    const loop = async () => {
      await post("Profiler.start"); const wall = Date.now();
      await new Promise((r) => setTimeout(r, 20000));
      const { profile } = await post("Profiler.stop");
      const nodes = new Map(profile.nodes.map((n) => [n.id, n])), parent = new Map();
      for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
      const name = (n) => `${n.callFrame.functionName || "(anonymous)"}@${n.callFrame.url.split(/[\\/]/).slice(-2).join("/")}:${n.callFrame.lineNumber + 1}`;
      const stack = (id) => { const s = []; for (let i = id; i && s.length < 14; i = parent.get(i)) { const n = nodes.get(i); if (n.callFrame.functionName !== "(root)") s.push(name(n)); } return s; };
      // one stretch without (idle) = one turn of the loop that was not waiting for events
      let t = 0, from = 0, busy = new Map();
      const flush = (to) => { const ms = (to - from) / 1e3; if (ms >= MIN) { const top = [...busy].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, us]) => ({ ms: Math.round(us / 1e3), stack: stack(id) })); out.write(JSON.stringify({ k: "why", start: Math.round(wall + from / 1e3), ms: Math.round(ms), top }) + "\n"); } busy = new Map(); };
      profile.samples.forEach((id, i) => {
        t += profile.timeDeltas[i]; const d = profile.timeDeltas[i + 1] ?? 0;
        if (nodes.get(id).callFrame.functionName === "(idle)") { flush(t); from = t + d; }
        else busy.set(id, (busy.get(id) ?? 0) + d);
      });
      flush(t); setImmediate(loop);
    };
    loop();
  }
}

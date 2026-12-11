// Noisy neighbour: tenant B runs a small query 5 times a second on one connection while
// a heavy load (8 connections of CPU-bound queries) runs nowhere, on tenant A's own
// compute, or on B's compute (what a shared database would do). 3 cycles of 20 s phases.
// Usage: node scripts/05-noisy.mjs [cycles=3] [phaseSeconds=20]
import pg from "pg";
import { resultsFile, now, sleep } from "./lib/run.mjs";
import { readState } from "./lib/state.mjs";

const CYCLES = Number(process.argv[2] ?? 3);
const PHASE_MS = Number(process.argv[3] ?? 20) * 1000;
const { branches } = readState();
const [A, B] = [branches[0], branches[1]];
const HEAVY = "SELECT sum(x) FROM generate_series(1, 3000000) x";
const PROBE = "SELECT count(*) FROM invoices WHERE customer_id = $1";
const client = (uri) => new pg.Client({ connectionString: uri, connectionTimeoutMillis: 20000, query_timeout: 120000 });

async function load(uri, stop) {
  const conns = await Promise.all(Array.from({ length: 8 }, async () => { const c = client(uri); await c.connect(); return c; }));
  let n = 0;
  await Promise.all(conns.map(async (c) => { while (!stop.done) { await c.query(HEAVY); n++; } }));
  await Promise.all(conns.map((c) => c.end()));
  return n;
}

const out = resultsFile("noisy");
out.write({ type: "config", cycles: CYCLES, phaseMs: PHASE_MS, heavy: HEAVY, probe: PROBE, a: A.name, b: B.name });
const probe = client(B.uri);
await probe.connect();
// Wake both computes before the first phase.
await probe.query("SELECT 1");
{ const c = client(A.uri); await c.connect(); await c.query("SELECT 1"); await c.end(); }

for (let cycle = 1; cycle <= CYCLES; cycle++) {
  for (const phase of ["quiet", "load on A", "load on B"]) {
    const stop = { done: false };
    const target = phase === "load on A" ? A.uri : phase === "load on B" ? B.uri : null;
    const loader = target ? load(target, stop) : Promise.resolve(0);
    if (target) await sleep(3000); // let the load start before sampling
    const samples = [];
    const t0 = now();
    let i = 0;
    while (now() - t0 < PHASE_MS) {
      const ts = now();
      await probe.query(PROBE, [1 + (i++ % 1000)]);
      samples.push(now() - ts);
      await sleep(Math.max(0, 200 - (now() - ts)));
    }
    stop.done = true;
    const heavyDone = await loader;
    out.write({ type: "phase", cycle, phase, samples, heavyQueries: heavyDone });
    const s = [...samples].sort((a, b) => a - b);
    console.log(`cycle ${cycle} ${phase}: p50 ${s[Math.floor(s.length / 2)].toFixed(1)} ms, p95 ${s[Math.floor(s.length * 0.95)].toFixed(1)} ms (n=${s.length}, heavy ${heavyDone})`);
    await sleep(5000);
  }
}
await probe.end();
out.close();
console.log(out.path);

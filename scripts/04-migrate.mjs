// Roll migration v2 across every tenant branch, starting from computes that scaled to
// zero, and time it. A project allows only so many active computes on non-default
// branches at once, so the runner suspends each tenant's compute when it is done.
// Runs: 10 tenants at a time (x repeats), one at a time, and one pass without the
// suspend step, followed by the re-run that finishes it.
// Between runs, v2 is rolled back so the next run applies it again.
// Usage: node scripts/04-migrate.mjs [repeats=3]
import { readFileSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { fanOut } from "./lib/fanout.mjs";
import { neonApi, suspend, suspendNoWait } from "./lib/neonapi.mjs";
import { withClient } from "./lib/pg.mjs";
import { resultsFile } from "./lib/run.mjs";
import { readState } from "./lib/state.mjs";

const REPEATS = Number(process.argv[2] ?? 3);
const api = neonApi(need(loadEnv(".secrets.env"), "NEON_API_KEY"));
const { template, branches } = readState();
const up = readFileSync("sql/migration-v2-up.sql", "utf8");
const down = readFileSync("sql/migration-v2-down.sql", "utf8");
const out = resultsFile("migrate");
out.write({ type: "config", tenants: branches.length, repeats: REPEATS });
const park = (t) => suspendNoWait(api, template.id, t.endpointId);

async function suspendAll() {
  for (let i = 0; i < branches.length; i += 10) {
    await Promise.all(branches.slice(i, i + 10).map((b) => suspend(api, template.id, b.endpointId)));
  }
}
async function versions() {
  const tally = {};
  for (let i = 0; i < branches.length; i += 10) {
    const v = await Promise.all(
      branches.slice(i, i + 10).map(async (b) => {
        const r = await withClient(b.uri, (c) => c.query("SELECT max(version)::int AS v FROM schema_migrations"));
        await park(b);
        return r.rows[0].v;
      }),
    );
    for (const x of v) tally[x] = (tally[x] ?? 0) + 1;
  }
  return tally;
}
function line(label, run, after) {
  const applied = run.results.filter((x) => x.ok && x.applied).length;
  const failed = run.results.filter((x) => !x.ok);
  console.log(`${label}: ${Math.round(run.wallMs)} ms, applied ${applied}/${branches.length}, failed ${failed.length}, versions ${JSON.stringify(after)}`);
}

const plan = [];
for (let r = 1; r <= REPEATS; r++) plan.push({ label: "c10", concurrency: 10, r, suspendAfter: true });
plan.push({ label: "c1", concurrency: 1, r: 1, suspendAfter: true });
plan.push({ label: "no-suspend", concurrency: 10, r: 1, suspendAfter: false });

for (const p of plan) {
  const undo = await fanOut(branches, { version: 2, sql: down, direction: "down", concurrency: 10, after: park });
  if (undo.results.some((x) => !x.ok)) throw new Error("rollback failed: " + JSON.stringify(undo.results.filter((x) => !x.ok)));
  await suspendAll();
  const run = await fanOut(branches, { version: 2, sql: up, concurrency: p.concurrency, after: p.suspendAfter ? park : null });
  if (!p.suspendAfter) await suspendAll();
  const after = await versions();
  out.write({ type: "run", ...p, wallMs: run.wallMs, results: run.results, versionsAfter: after });
  line(`${p.label} #${p.r}`, run, after);
  if (!p.suspendAfter) {
    // The re-run: tenants that already have v2 are skipped, failed ones get it now.
    const rerun = await fanOut(branches, { version: 2, sql: up, concurrency: 10, after: park });
    const after2 = await versions();
    out.write({ type: "rerun", wallMs: rerun.wallMs, results: rerun.results, versionsAfter: after2 });
    line("re-run", rerun, after2);
  }
}
out.close();
console.log(out.path);

// Roll migration v2 across every tenant branch and time it: with the computes scaled to
// zero (each tenant has to wake first) and awake, 10 tenants at a time and one at a
// time. Between runs, v2 is rolled back so the next run applies it again.
// Usage: node scripts/04-migrate.mjs [repeats=3]
import { readFileSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { fanOut } from "./lib/fanout.mjs";
import { neonApi, suspend } from "./lib/neonapi.mjs";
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

async function suspendAll() {
  for (let i = 0; i < branches.length; i += 10) {
    await Promise.all(branches.slice(i, i + 10).map((b) => suspend(api, template.id, b.endpointId)));
  }
}
async function versions() {
  const v = await Promise.all(
    branches.map((b) => withClient(b.uri, (c) => c.query("SELECT max(version)::int AS v FROM schema_migrations")).then((r) => r.rows[0].v)),
  );
  return v.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
}

const plan = [];
for (let r = 1; r <= REPEATS; r++) {
  plan.push({ start: "cold", concurrency: 10, r }, { start: "warm", concurrency: 10, r });
}
plan.push({ start: "cold", concurrency: 1, r: 1 }, { start: "warm", concurrency: 1, r: 1 });

for (const p of plan) {
  // Undo v2 (computes are awake afterwards), then set the start state.
  const undo = await fanOut(branches, { version: 2, sql: down, direction: "down", concurrency: 10 });
  if (undo.results.some((x) => !x.ok)) throw new Error("rollback failed: " + JSON.stringify(undo.results.filter((x) => !x.ok)));
  if (p.start === "cold") await suspendAll();
  const run = await fanOut(branches, { version: 2, sql: up, direction: "up", concurrency: p.concurrency });
  const after = await versions();
  out.write({ type: "run", ...p, wallMs: run.wallMs, results: run.results, versionsAfter: after });
  const ok = run.results.filter((x) => x.ok && x.applied).length;
  console.log(`${p.start} c=${p.concurrency} #${p.r}: ${Math.round(run.wallMs)} ms, applied ${ok}/${branches.length}, versions ${JSON.stringify(after)}`);
}
out.close();
console.log(out.path);

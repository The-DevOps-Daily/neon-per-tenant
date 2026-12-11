// Project per tenant, one tenant at a time: create a project, load the v1 schema, time
// the first query after its compute scaled to zero, delete it, and (every 4th tenant)
// recover it from deletion and delete it again.
// Usage: node scripts/01-projects.mjs [N=20]
import { readFileSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { neonApi, suspend, waitOps } from "./lib/neonapi.mjs";
import { firstQuery, timedQuery, withClient } from "./lib/pg.mjs";
import { now, resultsFile, sleep } from "./lib/run.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { COMPUTE, createTenantProject } from "./lib/tenant.mjs";

const N = Number(process.argv[2] ?? 20);
const env = loadEnv(".secrets.env");
const api = neonApi(need(env, "NEON_API_KEY"));
const org = need(env, "NEON_ORG_ID");
const region = env.NEON_REGION || "aws-eu-central-1";
const RUN = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const v1 = readFileSync("sql/tenant-v1.sql", "utf8");
const out = resultsFile("projects");
out.write({ type: "config", n: N, region, compute: COMPUTE });
const state = readState();

for (let i = 1; i <= N; i++) {
  const name = `pt-${RUN}-tenant-${String(i).padStart(3, "0")}`;
  const { timing, project } = await createTenantProject(api, { name, org, region });
  state.projects.push(project);
  writeState(state);
  const ts = now();
  await withClient(project.uri, (c) => c.query(v1));
  out.write({ type: "create", i, ...timing, schemaMs: now() - ts });

  // First query after scale to zero: suspend the compute, wait, then one new connection.
  await suspend(api, project.id, project.endpointId);
  await sleep(5000);
  const cold = await timedQuery(project.uri);
  const warm = [];
  for (let k = 0; k < 5; k++) warm.push(await timedQuery(project.uri));
  out.write({ type: "cold", i, cold, warm });

  // Delete. Every 4th tenant: recover it, time to the first query, delete again.
  const td = now();
  await api("DELETE", `/projects/${project.id}`);
  const deleteMs = now() - td;
  let recover = null;
  if (i % 4 === 0) {
    await sleep(5000);
    const tr = now();
    await api("POST", `/projects/${project.id}/recover`);
    const recoverApiMs = now() - tr;
    const fq = await firstQuery(project.uri, { timeoutMs: 300000 });
    const rows = await withClient(project.uri, (c) => c.query("SELECT count(*)::int AS n FROM invoices"));
    recover = { recoverApiMs, firstQueryMs: now() - tr, attempts: fq.attempts, invoices: rows.rows[0].n };
    await waitOps(api, project.id);
    await api("DELETE", `/projects/${project.id}`);
  }
  state.projects = state.projects.filter((p) => p.id !== project.id);
  writeState(state);
  out.write({ type: "delete", i, deleteMs, recover });
  console.log(
    `tenant ${i}/${N}: create ${Math.round(timing.firstQueryMs)} ms, cold ${Math.round(cold.totalMs)} ms` +
      (recover ? `, recover ${Math.round(recover.firstQueryMs)} ms` : ""),
  );
}
out.close();
console.log(out.path);

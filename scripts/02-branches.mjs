// Branch per tenant: one template project holds the v1 schema and data, and each tenant
// is a branch of it with its own compute. Creates N branches one at a time, timed from
// the API call to the first answered query.
// Usage: node scripts/02-branches.mjs [N=50]
import { readFileSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { neonApi } from "./lib/neonapi.mjs";
import { withClient } from "./lib/pg.mjs";
import { resultsFile } from "./lib/run.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { COMPUTE, createTenantBranch, createTenantProject } from "./lib/tenant.mjs";

const N = Number(process.argv[2] ?? 50);
const env = loadEnv(".secrets.env");
const api = neonApi(need(env, "NEON_API_KEY"));
const region = env.NEON_REGION || "aws-eu-central-1";
const state = readState();
const out = resultsFile("branches");
out.write({ type: "config", n: N, region, compute: COMPUTE });

if (!state.template) {
  const RUN = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
  const { project } = await createTenantProject(api, { name: `pt-${RUN}-template`, org: need(env, "NEON_ORG_ID"), region });
  await withClient(project.uri, (c) => c.query(readFileSync("sql/tenant-v1.sql", "utf8")));
  const { branches } = await api("GET", `/projects/${project.id}/branches`);
  state.template = { ...project, rootBranchId: branches[0].id };
  writeState(state);
}
for (let i = state.branches.length + 1; i <= N; i++) {
  const name = `tenant-${String(i).padStart(3, "0")}`;
  const { timing, branch } = await createTenantBranch(api, state.template, name);
  state.branches.push(branch);
  writeState(state);
  // The branch starts with the template's schema and rows: check, do not load.
  const rows = await withClient(branch.uri, (c) => c.query("SELECT count(*)::int AS n FROM invoices"));
  out.write({ type: "branch", i, ...timing, invoices: rows.rows[0].n });
  console.log(`branch ${i}/${N}: first query ${Math.round(timing.firstQueryMs)} ms`);
}
out.close();
console.log(out.path);

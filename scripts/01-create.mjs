// Create N tenant projects and N tenant branches (of one template project), one at a
// time, and time each from the API call to the first answered query.
// Usage: node scripts/01-create.mjs [N=50]
import { readFileSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { neonApi, waitOps } from "./lib/neonapi.mjs";
import { firstQuery, withClient } from "./lib/pg.mjs";
import { now, resultsFile } from "./lib/run.mjs";
import { readState, writeState } from "./lib/state.mjs";

const N = Number(process.argv[2] ?? 50);
const env = loadEnv(".secrets.env");
const api = neonApi(need(env, "NEON_API_KEY"));
const ORG = need(env, "NEON_ORG_ID");
const REGION = env.NEON_REGION || "aws-eu-central-1";
const RUN = new Date().toISOString().slice(5, 16).replace(/[-:T]/g, "");
const v1 = readFileSync("sql/tenant-v1.sql", "utf8");
// Launch-like compute settings: 0.25 to 1 CU, scale to zero after 5 minutes.
const compute = { autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1, suspend_timeout_seconds: 300 };

const out = resultsFile("create");
const state = readState();
out.write({ type: "config", n: N, region: REGION, compute });

async function newProject(name) {
  const r0 = api.retries;
  const t0 = now();
  const res = await api("POST", "/projects", {
    project: { name, org_id: ORG, region_id: REGION, default_endpoint_settings: compute },
  });
  const apiMs = now() - t0;
  const uri = res.connection_uris[0].connection_uri;
  const fq = await firstQuery(uri);
  const firstQueryMs = now() - t0;
  await waitOps(api, res.project.id);
  return {
    rec: { apiMs, firstQueryMs, attempts: fq.attempts, apiRetries: api.retries - r0, pgVersion: res.project.pg_version },
    project: { id: res.project.id, name, uri, endpointId: res.endpoints[0].id },
  };
}

// 1. Project per tenant: each tenant gets its own project, then the v1 schema and data.
for (let i = 1; i <= N; i++) {
  const name = `pt-${RUN}-tenant-${String(i).padStart(3, "0")}`;
  const { rec, project } = await newProject(name);
  state.projects.push(project);
  writeState(state);
  const ts = now();
  await withClient(project.uri, (c) => c.query(v1));
  out.write({ type: "project", i, ...rec, schemaMs: now() - ts });
  console.log(`project ${i}/${N}: first query ${Math.round(rec.firstQueryMs)} ms (api ${Math.round(rec.apiMs)} ms)`);
}

// 2. Branch per tenant: one template project holds the v1 schema and data; each tenant
// is a branch of it with its own compute.
if (!state.template) {
  const { project } = await newProject(`pt-${RUN}-template`);
  await withClient(project.uri, (c) => c.query(v1));
  const { branches } = await api("GET", `/projects/${project.id}/branches`);
  state.template = { ...project, rootBranchId: branches[0].id };
  writeState(state);
}
const tpl = state.template;
for (let i = 1; i <= N; i++) {
  const name = `tenant-${String(i).padStart(3, "0")}`;
  const r0 = api.retries;
  const t0 = now();
  const res = await api("POST", `/projects/${tpl.id}/branches`, {
    branch: { parent_id: tpl.rootBranchId, name },
    endpoints: [{ type: "read_write", ...compute }],
  });
  const apiMs = now() - t0;
  const uri = res.connection_uris[0].connection_uri;
  const fq = await firstQuery(uri);
  const firstQueryMs = now() - t0;
  state.branches.push({ id: res.branch.id, name, uri, endpointId: res.endpoints[0].id });
  writeState(state);
  await waitOps(api, tpl.id);
  // The branch already has the template's schema and rows: check, do not create.
  const rows = await withClient(uri, (c) => c.query("SELECT count(*)::int AS n FROM invoices"));
  out.write({ type: "branch", i, apiMs, firstQueryMs, attempts: fq.attempts, apiRetries: api.retries - r0, invoices: rows.rows[0].n });
  console.log(`branch ${i}/${N}: first query ${Math.round(firstQueryMs)} ms (api ${Math.round(apiMs)} ms)`);
}
out.close();
console.log(out.path);

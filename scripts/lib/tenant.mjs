import { neonApi, waitOps } from "./neonapi.mjs";
import { firstQuery } from "./pg.mjs";
import { now } from "./run.mjs";

// Launch-like compute settings for every tenant: 0.25 to 1 CU, scale to zero after 5 minutes.
export const COMPUTE = { autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 1, suspend_timeout_seconds: 300 };

// A new tenant project, timed from the API call to the first answered query.
export async function createTenantProject(api, { name, org, region }) {
  const r0 = api.retries;
  const t0 = now();
  const res = await api("POST", "/projects", {
    project: { name, org_id: org, region_id: region, default_endpoint_settings: COMPUTE },
  });
  const apiMs = now() - t0;
  const uri = res.connection_uris[0].connection_uri;
  const fq = await firstQuery(uri);
  const firstQueryMs = now() - t0;
  await waitOps(api, res.project.id);
  return {
    timing: { apiMs, firstQueryMs, attempts: fq.attempts, apiRetries: api.retries - r0, pgVersion: res.project.pg_version },
    project: { id: res.project.id, name, uri, endpointId: res.endpoints[0].id },
  };
}

// A new tenant branch of a template project, with its own compute.
export async function createTenantBranch(api, tpl, name) {
  const r0 = api.retries;
  const t0 = now();
  const res = await api("POST", `/projects/${tpl.id}/branches`, {
    branch: { parent_id: tpl.rootBranchId, name },
    endpoints: [{ type: "read_write", ...COMPUTE }],
  });
  const apiMs = now() - t0;
  const uri = res.connection_uris[0].connection_uri;
  const fq = await firstQuery(uri);
  const firstQueryMs = now() - t0;
  await waitOps(api, tpl.id);
  return {
    timing: { apiMs, firstQueryMs, attempts: fq.attempts, apiRetries: api.retries - r0 },
    branch: { id: res.branch.id, name, uri, endpointId: res.endpoints[0].id },
  };
}

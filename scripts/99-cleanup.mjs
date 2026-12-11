// Delete every project this demo created (tenants and the template).
import { rmSync } from "node:fs";
import { loadEnv, need } from "./lib/env.mjs";
import { neonApi } from "./lib/neonapi.mjs";
import { readState } from "./lib/state.mjs";

const api = neonApi(need(loadEnv(".secrets.env"), "NEON_API_KEY"));
const s = readState();
const ids = [...s.projects.map((p) => p.id), ...(s.template ? [s.template.id] : [])];
for (const id of ids) {
  try {
    await api("DELETE", `/projects/${id}`);
    console.log(`deleted ${id}`);
  } catch (e) {
    console.log(`${id}: ${e.message.slice(0, 120)}`);
  }
}
rmSync(".state", { recursive: true, force: true });

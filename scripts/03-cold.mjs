// First query after scale to zero on tenant branches: suspend each compute through the
// API, wait, then time one new connection and query. Then 5 warm queries.
// Usage: node scripts/03-cold.mjs [tenants=10] [rounds=2]
import { loadEnv, need } from "./lib/env.mjs";
import { neonApi, suspend } from "./lib/neonapi.mjs";
import { timedQuery } from "./lib/pg.mjs";
import { resultsFile, sleep } from "./lib/run.mjs";
import { readState } from "./lib/state.mjs";

const T = Number(process.argv[2] ?? 10);
const ROUNDS = Number(process.argv[3] ?? 2);
const api = neonApi(need(loadEnv(".secrets.env"), "NEON_API_KEY"));
const { template, branches } = readState();
const out = resultsFile("cold");
out.write({ type: "config", tenants: T, rounds: ROUNDS });
for (let r = 1; r <= ROUNDS; r++) {
  for (const b of branches.slice(0, T)) {
    await suspend(api, template.id, b.endpointId);
    await sleep(5000);
    const cold = await timedQuery(b.uri);
    const warm = [];
    for (let k = 0; k < 5; k++) warm.push(await timedQuery(b.uri));
    out.write({ type: "cold", round: r, tenant: b.name, cold, warm });
    console.log(`round ${r} ${b.name}: cold ${Math.round(cold.totalMs)} ms, warm ${Math.round(warm[4].totalMs)} ms`);
  }
}
out.close();
console.log(out.path);

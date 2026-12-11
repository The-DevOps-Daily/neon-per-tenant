import { withClient } from "./pg.mjs";
import { now } from "./run.mjs";

// Apply one migration to every tenant, `concurrency` at a time. Each tenant runs it in
// one transaction, guarded by schema_migrations, so a re-run skips tenants that have it
// and retries the ones that failed. A short lock_timeout makes a blocked tenant fail
// fast instead of queueing behind a long query. `after(tenant)` runs once a tenant is
// done, e.g. to suspend its compute.
export async function fanOut(tenants, { version, sql, direction = "up", concurrency = 10, after = null }) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < tenants.length) {
      const t = tenants[next++];
      const t0 = now();
      let connectMs = null;
      try {
        const applied = await withClient(t.uri, async (c) => {
          connectMs = now() - t0;
          await c.query("BEGIN");
          await c.query("SET LOCAL lock_timeout = '5s'");
          const has = await c.query("SELECT 1 FROM schema_migrations WHERE version = $1 FOR UPDATE", [version]);
          if ((direction === "up") === (has.rowCount > 0)) {
            await c.query("ROLLBACK");
            return false;
          }
          await c.query(sql);
          await c.query("COMMIT");
          return true;
        });
        results.push({ tenant: t.name, ok: true, applied, ms: now() - t0, connectMs });
      } catch (e) {
        results.push({ tenant: t.name, ok: false, error: e.message.slice(0, 200), ms: now() - t0 });
      }
      if (after) await after(t).catch(() => {});
    }
  }
  const t0 = now();
  await Promise.all(Array.from({ length: Math.min(concurrency, tenants.length) }, worker));
  return { wallMs: now() - t0, results };
}

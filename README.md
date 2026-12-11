# neon-per-tenant

One Postgres database per tenant on Neon: create it, wake it, migrate it,
isolate it, delete it and recover it, measured. Companion repo for the DevOps
Daily post
[Database per Tenant in 2027: Neon vs Turso, Measured, and What 1,000 Tenants Cost](https://devops-daily.com/posts/database-per-tenant-neon-vs-turso).

Every tenant gets the same schema (`sql/tenant-v1.sql`): `customers` (1,000
rows), `invoices` (20,000 rows) and `schema_migrations`. Tenant computes use
Launch-like settings: autoscaling from 0.25 to 1 CU, scale to zero after 5
minutes.

| Script | What it measures |
| --- | --- |
| `01-projects.mjs` | Project per tenant, one at a time: API call to first query, schema load, first query after the compute scaled to zero, delete, and (every 4th tenant) recover from deletion to first query |
| `02-branches.mjs` | Branch per tenant: a template project with the v1 schema and data, then N branches of it, API call to first query |
| `03-cold.mjs` | First query after scale to zero on tenant branches, plus 5 warm queries |
| `04-migrate.mjs` | Migration v2 (`sql/migration-v2-up.sql`) across every tenant branch from scaled-to-zero computes: 10 at a time, one at a time, and a pass without suspending computes followed by the re-run |
| `05-noisy.mjs` | Tenant B's query latency with no load, with heavy load on tenant A, and with the same load on B's own compute |
| `06-report.mjs` | Medians and ranges from the result files |
| `costs.mjs` | What 10, 100 and 1,000 tenants cost a month on Neon, Turso and Supabase at list prices verified on 2026-12-11 |
| `99-cleanup.mjs` | Deletes every project the scripts created |

## Run it

```bash
npm ci
cp .env.example .secrets.env       # NEON_API_KEY and NEON_ORG_ID
node scripts/01-projects.mjs 20
node scripts/02-branches.mjs 50
node scripts/03-cold.mjs 10 2
node scripts/04-migrate.mjs 3
node scripts/05-noisy.mjs 3 20
node scripts/06-report.mjs results/*.jsonl
node scripts/costs.mjs
node scripts/99-cleanup.mjs
```

Node.js 20.19 or newer, and a Neon organization on a paid plan. Keys are read
from `.secrets.env`, never from the command line. Connection strings are kept
in `.state/` (gitignored) and never written to `results/`. Each result line
carries a hash of the code and SQL files that produced it (`stamp`) and the
commit. Before publishing we rewrote the history to cut local paths from two
error records, so the `commit` values in `results/` are the old hashes:
`bbf2462` is now `365d876`, `ef8b588` is `ae044c1`, `5397f2b` is `e8cd605`,
`e938298` is `cc7279f`, `aa92657` is `bfb3b68`, and `20a1a7f` is `4014935`.

## The migration runner

`scripts/lib/fanout.mjs` applies one migration to every tenant, N at a time.
Each tenant runs it in one transaction with a short `lock_timeout`, guarded by
its `schema_migrations` row, so a re-run skips tenants that already have it
and retries the ones that failed. After each tenant it can run a hook; the
measurement uses it to suspend the tenant's compute.

That hook matters for branch per tenant. A Neon project limits how many
computes can be active at once on its non-default branches
([docs](https://neon.com/docs/manage/computes#concurrently-active-compute-limit)).
A migration wakes every tenant, and each one stays awake for its 5-minute
timeout unless you suspend it. With a project per tenant, each project has its
own limit.

## Notes

- Our Neon organization is on the Scale plan; the tenants use Launch-like
  compute settings. Project-per-tenant numbers come from 20 projects created,
  measured and deleted one at a time. The 50-tenant tests run on branches of one
  template project.
- `results/branches-2026-12-11T13-00-20-990Z.jsonl` ends with an error record:
  the first version of `02-branches.mjs` left each new tenant branch awake, and
  the 21st branch could not start a compute because of the project's limit on
  concurrently active computes. The script now suspends each tenant after
  measuring it and resumes where a run stopped;
  `results/branches-2026-12-11T13-05-25-530Z.jsonl` holds tenants 21 to 50 (the unrecorded 21st branch was deleted and created again).
- One day, one region (AWS eu-central-1), from a client about 45 ms of round
  trip away, through `node-postgres` on direct (unpooled) connections. Your
  numbers will differ.
- Turso and Supabase are not measured here; their figures in `costs.mjs` come
  from their pricing pages.

## License

MIT

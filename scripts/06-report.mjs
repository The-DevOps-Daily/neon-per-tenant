// Summarise result files: node scripts/06-report.mjs results/*.jsonl
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const recs = files.flatMap((f) => readFileSync(f, "utf8").trim().split("\n").map((l) => ({ ...JSON.parse(l), file: f })));
for (const f of files) {
  const last = recs.filter((r) => r.file === f).at(-1);
  if (last?.type !== "done") console.log(`WARNING: ${f} did not finish (${last?.type})`);
}
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sum = (label, xs, unit = "ms") => xs.length && console.log(`${label}: median ${med(xs).toFixed(0)} ${unit}, min ${Math.min(...xs).toFixed(0)}, max ${Math.max(...xs).toFixed(0)} (n=${xs.length})`);
const of = (type) => recs.filter((r) => r.type === type);

sum("project: API call returned", of("create").map((r) => r.apiMs));
sum("project: create to first query", of("create").map((r) => r.firstQueryMs));
sum("project: load v1 schema and data", of("create").map((r) => r.schemaMs));
const pc = of("cold").filter((r) => r.i);
sum("project: first query after scale to zero (connect + query)", pc.map((r) => r.cold.totalMs));
sum("project: same, warm compute, new connection", pc.flatMap((r) => r.warm.map((w) => w.totalMs)));
sum("project: delete API call", of("delete").map((r) => r.deleteMs));
const rec = of("delete").filter((r) => r.recover);
sum("project: recover to first query", rec.map((r) => r.recover.firstQueryMs));
if (rec.length) console.log(`  recovered row counts: ${[...new Set(rec.map((r) => r.recover.invoices))].join(", ")}`);

sum("branch: API call returned", of("branch").map((r) => r.apiMs));
sum("branch: create to first query", of("branch").map((r) => r.firstQueryMs));
if (of("branch").length) console.log(`  rows in each new branch: ${[...new Set(of("branch").map((r) => r.invoices))].join(", ")}`);
const bc = of("cold").filter((r) => r.round);
sum("branch: first query after scale to zero (connect + query)", bc.map((r) => r.cold.totalMs));
sum("  of which connect", bc.map((r) => r.cold.connectMs));
sum("branch: same, warm compute, new connection", bc.flatMap((r) => r.warm.map((w) => w.totalMs)));

for (const r of [...of("run"), ...of("rerun")]) {
  const ok = r.results.filter((x) => x.ok && x.applied);
  const failed = r.results.filter((x) => !x.ok);
  const label = r.type === "rerun" ? "re-run" : `${r.label} #${r.r}`;
  console.log(
    `migrate ${label}: wall ${(r.wallMs / 1000).toFixed(1)} s, applied ${ok.length}/${r.results.length}, failed ${failed.length}` +
      (ok.length ? `, per tenant median ${med(ok.map((x) => x.ms)).toFixed(0)} ms (connect ${med(ok.map((x) => x.connectMs)).toFixed(0)}), max ${Math.max(...ok.map((x) => x.ms)).toFixed(0)}` : "") +
      `, versions after ${JSON.stringify(r.versionsAfter)}` +
      (failed.length ? `\n  first error: ${failed[0].error}` : ""),
  );
}
for (const phase of ["quiet", "load on A", "load on B"]) {
  const s = of("phase").filter((r) => r.phase === phase);
  if (!s.length) continue;
  const all = s.flatMap((r) => r.samples);
  console.log(`noisy ${phase}: tenant B p50 ${q(all, 0.5).toFixed(1)} ms, p95 ${q(all, 0.95).toFixed(1)} ms, max ${Math.max(...all).toFixed(0)} (n=${all.length}); per cycle p50 ${s.map((r) => q(r.samples, 0.5).toFixed(1)).join(" / ")}`);
}

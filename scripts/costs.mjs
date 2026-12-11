// What N tenant databases cost a month at list prices, verified on 2026-12-11.
// Change the tenant profiles or prices below and run: node scripts/costs.mjs
// USD, 730-hour month, GB = 10^9 bytes, no egress, no taxes, monthly billing.

const PROFILES = {
  // Neon's own pricing-page example: 0.25 CU about an hour a day, 150 MB.
  typical: { label: "Active tenant", sessions: 30, sessionMin: 60, storageGb: 0.15, historyGb: 0.01, rowsRead: 3e6, rowsWritten: 5e4 },
  // A tenant that signs in a few times a month.
  quiet: { label: "Quiet tenant", sessions: 4, sessionMin: 30, storageGb: 0.05, historyGb: 0.002, rowsRead: 2e5, rowsWritten: 5e3 },
};

const NEON = {
  // https://neon.com/pricing and https://neon.com/docs/introduction/plans
  launch: { cuHour: 0.106, gbMonth: 0.35, restoreGbMonth: 0.2, projects: 100, branchesIncluded: 10, extraBranch: 1.5 },
  scale: { cuHour: 0.222, gbMonth: 0.35, restoreGbMonth: 0.2, projects: 1000, branchesIncluded: 25, extraBranch: 1.5 },
  // https://neon.com/docs/introduction/agent-plan (needs Scale and Neon's approval)
  agent: { cuHour: 0.106, gbMonth: 0.35, restoreGbMonth: 0.2, projects: Infinity },
  free: { projects: 100, cuHoursPerProject: 100, gbPerProject: 1, gbTotal: 20, branchesPerProject: 10 },
  minCu: 0.25,
  suspendMin: 5, // scale to zero after 5 minutes idle (Launch default)
};

const TURSO = [
  // https://turso.tech/pricing (monthly billing; yearly is lower)
  { plan: "Free", fee: 0, dbs: 100, gb: 5, read: 500e6, written: 10e6, over: null },
  { plan: "Developer", fee: 5.99, dbs: Infinity, gb: 9, read: 2.5e9, written: 25e6, over: { gb: 0.75, readB: 1, writtenM: 1 } },
  { plan: "Scaler", fee: 29, dbs: Infinity, gb: 24, read: 100e9, written: 100e6, over: { gb: 0.5, readB: 0.8, writtenM: 0.8 } },
  { plan: "Pro", fee: 499, dbs: Infinity, gb: 50, read: 250e9, written: 250e6, over: { gb: 0.45, readB: 0.75, writtenM: 0.75 } },
];

// https://supabase.com/pricing: Pro $25 with $10 compute credit; each project is billed
// for its compute every hour (Micro $10/month), 8 GB disk per project included.
const SUPABASE = { proFee: 25, credit: 10, microMonth: 10 };

const round = (x) => Math.round(x * 100) / 100;
const cuHours = (p) => (p.sessions * (p.sessionMin + NEON.suspendMin) * NEON.minCu) / 60;

function neonProjects(n, p, plan) {
  const r = NEON[plan];
  if (n > r.projects) return null;
  return round(n * (cuHours(p) * r.cuHour + p.storageGb * r.gbMonth + p.historyGb * r.restoreGbMonth));
}
function neonFree(n, p) {
  const f = NEON.free;
  const ok = n <= f.projects && cuHours(p) <= f.cuHoursPerProject && p.storageGb <= f.gbPerProject && n * p.storageGb <= f.gbTotal;
  return ok ? 0 : null;
}
// One project, a template root branch plus one child branch per tenant.
function neonBranches(n, p, plan) {
  const r = NEON[plan];
  const extra = Math.max(0, n + 1 - r.branchesIncluded);
  return round(n * (cuHours(p) * r.cuHour + p.storageGb * r.gbMonth) + extra * r.extraBranch);
}
function turso(n, p) {
  let best = null;
  for (const t of TURSO) {
    if (n > t.dbs) continue;
    const gb = n * p.storageGb, read = n * p.rowsRead, written = n * p.rowsWritten;
    let cost = t.fee;
    if (gb > t.gb || read > t.read || written > t.written) {
      if (!t.over) continue;
      cost += Math.max(0, gb - t.gb) * t.over.gb + (Math.max(0, read - t.read) / 1e9) * t.over.readB + (Math.max(0, written - t.written) / 1e6) * t.over.writtenM;
    }
    if (!best || cost < best.cost) best = { plan: t.plan, cost: round(cost) };
  }
  return best;
}
const supabase = (n) => round(SUPABASE.proFee + n * SUPABASE.microMonth - SUPABASE.credit);

const fmt = (x) => (x == null ? "n/a" : `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
for (const [key, p] of Object.entries(PROFILES)) {
  console.log(`\n${p.label}: ${p.sessions} sessions x ${p.sessionMin} min (+${NEON.suspendMin} min tail) = ${cuHours(p).toFixed(3)} CU-hours, ${p.storageGb * 1000} MB, ${p.rowsRead / 1e6}M rows read, ${p.rowsWritten / 1e3}k written a month`);
  console.log("tenants | Neon Free | Neon Launch (project each) | Neon Scale (project each) | Neon Agent plan rate | Neon Launch (branch each) | Turso | Supabase Pro (project each)");
  for (const n of [10, 100, 1000]) {
    const t = turso(n, p);
    console.log([n, fmt(neonFree(n, p)), fmt(neonProjects(n, p, "launch")), fmt(neonProjects(n, p, "scale")), fmt(neonProjects(n, p, "agent")), fmt(neonBranches(n, p, "launch")), `${fmt(t?.cost)} (${t?.plan})`, fmt(supabase(n))].join(" | "));
  }
}

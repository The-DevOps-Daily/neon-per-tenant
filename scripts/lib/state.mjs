import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// .state/state.json holds project ids and connection strings (with passwords).
// It is gitignored and never copied into results.
const P = ".state/state.json";
export function readState() {
  return existsSync(P) ? JSON.parse(readFileSync(P, "utf8")) : { projects: [], template: null, branches: [] };
}
export function writeState(s) {
  mkdirSync(".state", { recursive: true });
  writeFileSync(P, JSON.stringify(s, null, 2), { mode: 0o600 });
}

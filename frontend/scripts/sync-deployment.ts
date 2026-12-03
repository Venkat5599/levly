// Copies contracts/deployments/296.json (written by the deploy script) to
// frontend/lib/levly/deployment.json, which the console reads at runtime.
// Usage: bun scripts/sync-deployment.ts [chainId]   (run from frontend/)
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const chainId = process.argv[2] ?? "296";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = path.join(root, "contracts", "deployments", `${chainId}.json`);
const dst = path.join(root, "frontend", "lib", "levly", "deployment.json");

if (!existsSync(src)) {
  console.error(`missing ${path.relative(root, src)}: deploy the contracts first`);
  process.exit(1);
}
const d = JSON.parse(readFileSync(src, "utf8")) as { levly?: string; token?: string; core?: string };
for (const k of ["levly", "token", "core"] as const) {
  if (!d[k]) {
    console.error(`${path.relative(root, src)} has no "${k}" field`);
    process.exit(1);
  }
}
copyFileSync(src, dst);
console.log(`wrote ${path.relative(root, dst)} from ${path.relative(root, src)}`);

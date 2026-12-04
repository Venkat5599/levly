import { getAddress } from "viem";
import type { Deployment } from "./types";

type Fs = typeof import("node:fs");
type Path = typeof import("node:path");

/** Walks up from the working directory to the repository root (the folder holding contracts/deployments). */
function findRoot(fs: Fs, path: Path): string {
  let dir = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(dir, "contracts", "deployments"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error("loadDeployment: contracts/deployments not found above the working directory; pass root");
    dir = up;
  }
}

function num(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new Error(`deployment.${field} must be a non-negative integer`);
  return v;
}

/** Validates the parsed JSON of a deployment file. */
export function parseDeployment(json: unknown): Deployment {
  const d = json as Record<string, any>;
  if (!d || typeof d !== "object" || !d.params || typeof d.params !== "object") throw new Error("deployment must be an object with params");
  const p = d.params as Record<string, unknown>;
  const opt = (field: string) => (p[field] !== undefined ? { [field]: num(p[field], `params.${field}`) } : {});
  return {
    chainId: num(d.chainId, "chainId"),
    ...(d.version !== undefined ? { version: num(d.version, "version") } : {}),
    core: getAddress(d.core),
    levly: getAddress(d.levly),
    token: getAddress(d.token),
    deployBlock: num(d.deployBlock, "deployBlock"),
    ...(d.deployTimestamp !== undefined ? { deployTimestamp: num(d.deployTimestamp, "deployTimestamp") } : {}),
    params: {
      window: num(p.window, "params.window"),
      ackTimeout: num(p.ackTimeout, "params.ackTimeout"),
      maxQuoteTtl: num(p.maxQuoteTtl, "params.maxQuoteTtl"),
      postGrace: num(p.postGrace, "params.postGrace"),
      minJobLifetime: num(p.minJobLifetime, "params.minJobLifetime"),
      finderFeeBps: num(p.finderFeeBps, "params.finderFeeBps"),
      scheduleService: getAddress(p.scheduleService as string),
      ...opt("keeperTipBps"),
      ...opt("keeperTipCap"),
      ...opt("scheduleMargin"),
      ...opt("scheduledReleaseGas"),
    },
  };
}

/**
 * Reads `<root>/contracts/deployments/<chainId>.json`. Server-side only (Node or Bun `fs`).
 * `root` defaults to the nearest folder above the working directory that holds contracts/deployments.
 */
export function loadDeployment(chainId: number, root?: string): Deployment {
  const fs = process.getBuiltinModule("node:fs") as Fs;
  const path = process.getBuiltinModule("node:path") as Path;
  const base = root ?? findRoot(fs, path);
  const file = path.join(base, "contracts", "deployments", `${chainId}.json`);
  const dep = parseDeployment(JSON.parse(fs.readFileSync(file, "utf8")));
  if (dep.chainId !== chainId) throw new Error(`${file}: chainId ${dep.chainId} does not match ${chainId}`);
  return dep;
}

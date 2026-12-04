// HCS-10 state of agents that are not hosted shops (the main seller): agents/.data/hcs-agents.json
// (or HCS_AGENTS_FILE), mode 0600, written with an atomic rename. Hosted shops keep the same
// state in their shop record (`hcs`).

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAddress, type Address } from "viem";
import type { HcsState } from "../shops/hcs";

export type AgentEntry = HcsState & { name: string };

type AgentsFile = { version: 1; agents: Record<string, AgentEntry> };

export function defaultAgentsFile(): string {
  return process.env.HCS_AGENTS_FILE?.trim() || join(import.meta.dir, "..", "..", ".data", "hcs-agents.json");
}

export class AgentsFileStore {
  private data: AgentsFile;

  constructor(readonly path: string = defaultAgentsFile()) {
    this.data = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as AgentsFile) : { version: 1, agents: {} };
    if (!this.data.agents) this.data = { version: 1, agents: {} };
  }

  get(name: string): AgentEntry | undefined {
    return this.data.agents[name];
  }

  byAddress(evm: Address): AgentEntry | undefined {
    const a = getAddress(evm);
    return Object.values(this.data.agents).find((e) => getAddress(e.evmAddress) === a);
  }

  all(): AgentEntry[] {
    return Object.values(this.data.agents);
  }

  put(entry: AgentEntry): void {
    this.data.agents[entry.name] = entry;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
  }
}

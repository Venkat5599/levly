// Starts the HCS-10 listener in the seller process for every registered agent: the hosted shops
// whose 'hedera' step created an inbound topic, and the main seller when it was registered with
// register-existing.ts (agents/.data/hcs-agents.json). Off when Levly is not on Hedera, when
// MIRROR_URL is unset, or with HCS_LISTENER=0.

import { join } from "node:path";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { LevlyInfo } from "../chain";
import { decryptSecret } from "../shops/crypto";
import { hcsOf } from "../shops/hcs";
import { SERVING } from "../shops/runner";
import type { ShopStore } from "../shops/store";
import { AgentsFileStore } from "./agents-file";
import { HcsListener, type Handler, type ListenerAgent } from "./listener";
import { accountInfo, mirrorFeed } from "./mirror";
import { sdkConnectionOps, type ConnectionOps, type Network } from "./ops";
import { hederaNetwork } from "./profile";

export type StartHcsOptions = {
  info: Pick<LevlyInfo, "chainId">;
  mirrorUrl?: string;
  /** The main seller: its name, key and HTTP handler. */
  main?: { name: string; key: Hex; handler: Handler };
  /** The hosted shop service (store and per-shop handlers). */
  shops?: { store: ShopStore; shopHandler(label: string): Handler | undefined };
  /** SHOP_KEY_SECRET, to decrypt hosted agent keys. */
  keySecret?: string;
  statePath?: string;
  agentsFile?: string;
  pollMs?: number;
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
};

/** Builds and starts the listener, or returns undefined when HCS-10 is not available here. */
export function startHcsListener(o: StartHcsOptions): HcsListener | undefined {
  const env = o.env ?? process.env;
  const network = hederaNetwork(o.info.chainId);
  const mirrorUrl = o.mirrorUrl ?? env.MIRROR_URL;
  const off = ["0", "false", "no", "off"].includes((env.HCS_LISTENER ?? "").trim().toLowerCase());
  if (!network || !mirrorUrl || off) return undefined;
  const listener = createHcsListener({ ...o, mirrorUrl, network });
  listener.start(o.pollMs ?? 5000);
  (o.log ?? console.log)(`[hcs] HCS-10 listener on ${network}: ${listener.agentCount()} agents now, polling every ${(o.pollMs ?? 5000) / 1000} s`);
  return listener;
}

class ServiceListener extends HcsListener {
  constructor(
    opts: ConstructorParameters<typeof HcsListener>[0],
    private readonly list: () => ListenerAgent[],
  ) {
    super(opts);
  }
  agentCount(): number {
    return this.list().length;
  }
}

export function createHcsListener(o: StartHcsOptions & { mirrorUrl: string; network: Network }): ServiceListener {
  const opsCache = new Map<string, Promise<ConnectionOps>>();
  const opsFor = (accountId: string, key: () => Hex) => () => {
    let p = opsCache.get(accountId);
    if (!p) {
      p = sdkConnectionOps({ network: o.network, accountId, privateKey: key() });
      p.catch(() => opsCache.delete(accountId));
      opsCache.set(accountId, p);
    }
    return p;
  };
  const agentsFile = new AgentsFileStore(o.agentsFile);
  const mainAddress = o.main ? privateKeyToAccount(o.main.key).address : undefined;
  const list = (): ListenerAgent[] => {
    const out: ListenerAgent[] = [];
    if (o.main && mainAddress) {
      const e = new AgentsFileStore(agentsFile.path).byAddress(mainAddress);
      if (e?.accountId && e.inboundTopicId) {
        const key = o.main.key;
        out.push({ name: o.main.name, accountId: e.accountId, inboundTopicId: e.inboundTopicId, handler: o.main.handler, ops: opsFor(e.accountId, () => key) });
      }
    }
    if (o.shops && o.keySecret) {
      const secret = o.keySecret;
      for (const s of o.shops.store.all()) {
        // Shops registered by the shop runner carry it in the record; shops registered later
        // with register-existing.ts are in the agents file.
        const f = new AgentsFileStore(agentsFile.path).byAddress(s.agent.address);
        const h = hcsOf(s) ?? (f?.accountId && f.inboundTopicId ? { accountId: f.accountId, inboundTopicId: f.inboundTopicId } : undefined);
        const handler = o.shops.shopHandler(s.label);
        if (!h?.accountId || !h.inboundTopicId || !SERVING.includes(s.status) || !handler) continue;
        out.push({
          name: s.ensName,
          accountId: h.accountId,
          inboundTopicId: h.inboundTopicId,
          handler,
          ops: opsFor(h.accountId, () => decryptSecret(s.agent.keyEnc, secret, s.label) as Hex),
        });
      }
    }
    return out;
  };
  return new ServiceListener(
    {
      feed: mirrorFeed(o.mirrorUrl),
      agents: list,
      evmOf: async (id) => (await accountInfo(o.mirrorUrl, id))?.evm ?? null,
      statePath: o.statePath ?? join(import.meta.dir, "..", "..", ".data", "hcs-listener.json"),
      log: o.log,
    },
    list,
  );
}

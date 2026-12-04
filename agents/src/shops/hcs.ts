// The 'hedera' step of a hosted shop: registers the shop's agent as an HCS-10 agent with an
// HCS-11 profile, so other Hedera agents can find it in the registry and message it. Runs after
// the 'ens' step and never blocks the shop: on repeated failure the HCS state is marked failed
// with a reason and the shop goes live anyway.
//
// Sub-steps (each persisted before the next starts, so a restart resumes):
//   account   Hedera account id of the agent's EVM alias (mirror node)
//   outbound  outbound topic (memo hcs-10:0:60:1, admin and submit key = agent)
//   inbound   inbound topic (memo hcs-10:0:60:0:<account>, public)
//   profile   HCS-11 profile inscribed as an HCS-1 file
//   memo      account memo hcs-11:hcs://1/<profile topic>
//   registry  registration in the network's HCS-10 registry topic

import type { Address, Hex } from "viem";
import type { LevlyInfo } from "../chain";
import { accountIdOf } from "../hcs/mirror";
import { sdkRegistrationOps, type Network, type RegistrationOps } from "../hcs/ops";
import { buildSellerProfile, hederaNetwork, profileMemo } from "../hcs/profile";
import { decryptSecret } from "./crypto";
import type { ShopRecord, ShopStore } from "./store";

export type HcsStatus = "pending" | "done" | "failed";

export type HcsState = {
  status: HcsStatus;
  network: Network;
  evmAddress: Address;
  accountId?: string;
  outboundTopicId?: string;
  inboundTopicId?: string;
  profileTopicId?: string;
  memo?: string;
  memoSet?: boolean;
  registry?: { transactionId?: string; confirmed?: boolean; done?: boolean };
  /** Failed attempts of the step. */
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
  reason?: string;
  startedAt: number;
  doneAt?: number;
};

/** Shop record with the HCS state (persisted in the same shops file). */
export type ShopWithHcs = ShopRecord & { hcs?: HcsState };

export const hcsOf = (shop: ShopRecord): HcsState | undefined => (shop as ShopWithHcs).hcs;

export function newHcsState(network: Network, evmAddress: Address, now: number): HcsState {
  return { status: "pending", network, evmAddress, attempts: 0, startedAt: now };
}

export type StepDeps = {
  ops: () => Promise<RegistrationOps> | RegistrationOps;
  /** Hedera account id of the agent's EVM address, or null while the account does not exist. */
  resolveAccount: (evm: Address) => Promise<string | null>;
  /** HCS-11 profile for the two topic ids. */
  profile: (inboundTopicId: string, outboundTopicId: string) => ReturnType<typeof buildSellerProfile>;
  /** Persists the state after every sub-step. */
  save: (s: HcsState) => void;
  log?: (line: string) => void;
};

/**
 * Runs the remaining sub-steps of the registration. Idempotent: every finished sub-step is
 * skipped. Throws on the first failing sub-step (the caller counts attempts).
 */
export async function runHcsRegistration(state: HcsState, d: StepDeps): Promise<HcsState> {
  const log = d.log ?? (() => {});
  const s: HcsState = { ...state, registry: state.registry ? { ...state.registry } : undefined };
  const save = () => d.save({ ...s, registry: s.registry ? { ...s.registry } : undefined });
  if (s.status === "done") return s;
  if (!s.accountId) {
    const id = await d.resolveAccount(s.evmAddress);
    if (!id) throw new Error(`no Hedera account for ${s.evmAddress} yet`);
    s.accountId = id;
    save();
    log(`account ${id}`);
  }
  let ops: RegistrationOps | undefined;
  const get = async () => (ops ??= await d.ops());
  try {
    if (!s.outboundTopicId) {
      s.outboundTopicId = await (await get()).createOutboundTopic();
      save();
      log(`outbound topic ${s.outboundTopicId}`);
    }
    if (!s.inboundTopicId) {
      s.inboundTopicId = await (await get()).createInboundTopic(s.accountId);
      save();
      log(`inbound topic ${s.inboundTopicId}`);
    }
    if (!s.profileTopicId) {
      s.profileTopicId = await (await get()).inscribeProfile(d.profile(s.inboundTopicId, s.outboundTopicId));
      s.memo = profileMemo(s.profileTopicId);
      save();
      log(`HCS-11 profile ${s.profileTopicId}`);
    }
    if (!s.memoSet) {
      await (await get()).setAccountMemo(s.accountId, s.profileTopicId);
      s.memoSet = true;
      s.memo = profileMemo(s.profileTopicId);
      save();
      log(`account memo ${s.memo}`);
    }
    if (!s.registry?.done) {
      const r = await (await get()).register(s.accountId);
      s.registry = { transactionId: r.transactionId, confirmed: r.confirmed, done: true };
      save();
      log(`registered in the HCS-10 registry (${r.transactionId ?? "no tx id"}, confirmed ${r.confirmed})`);
    }
  } finally {
    ops?.close();
  }
  s.status = "done";
  s.lastError = undefined;
  s.nextAttemptAt = undefined;
  s.doneAt = Math.floor(Date.now() / 1000);
  save();
  return s;
}

/** Records a failed attempt: backoff (10 s doubling, at most 5 min) or failed after `max`. */
export function hcsFailure(s: HcsState, err: unknown, now: number, max: number): HcsState {
  const msg = ((err as Error)?.message ?? String(err)).split("\n")[0]!.slice(0, 300);
  const attempts = s.attempts + 1;
  if (attempts >= max) return { ...s, attempts, lastError: msg, status: "failed", reason: `hedera step failed ${attempts} times: ${msg}`, nextAttemptAt: undefined };
  return { ...s, attempts, lastError: msg, nextAttemptAt: now + Math.min(300, 10 * 2 ** (attempts - 1)) };
}

export type ShopHederaOptions = {
  store: ShopStore;
  keySecret: string;
  info: Pick<LevlyInfo, "levly" | "chainId">;
  mirrorUrl?: string;
  /** Model name written into the profile; default LLM_MODEL or "llm". */
  model?: string;
  /** Registry base URL override (default: the SDK's guarded registry). */
  registryBaseUrl?: string;
  /** Test seam: registration operations for an agent. */
  opsFor?: (c: { network: Network; accountId: string; privateKey: Hex }) => RegistrationOps | Promise<RegistrationOps>;
  resolveAccount?: (evm: Address) => Promise<string | null>;
  now?: () => number;
  log?: (line: string) => void;
};

/** Profile input of a hosted shop. */
export function shopProfile(shop: ShopRecord, levly: Address, chainId: number, model: string, inboundTopicId: string, outboundTopicId: string) {
  return buildSellerProfile({
    ensName: shop.ensName,
    summary: shop.product.summary,
    levly,
    chainId,
    signer: shop.agent.address,
    endpoint: shop.endpoint,
    products: [{ slug: shop.product.slug, title: shop.product.title, deliverable: shop.product.deliverable, listPrice: shop.product.listPrice }],
    model,
    inboundTopicId,
    outboundTopicId,
  });
}

/**
 * The runner's 'hedera' step for hosted shops, or undefined when Levly is not on Hedera (local
 * chains have no consensus service) or no mirror node is configured.
 */
export function shopHederaStep(o: ShopHederaOptions): ((shop: ShopRecord) => Promise<HcsState>) | undefined {
  const network = hederaNetwork(o.info.chainId);
  const mirrorUrl = o.mirrorUrl ?? process.env.MIRROR_URL;
  if (!network || (!mirrorUrl && !o.resolveAccount)) return undefined;
  const model = o.model ?? process.env.LLM_MODEL ?? "llm";
  const resolveAccount = o.resolveAccount ?? ((evm: Address) => accountIdOf(mirrorUrl!, evm));
  return async (shop) => {
    const label = shop.label;
    const now = o.now?.() ?? Math.floor(Date.now() / 1000);
    const start = hcsOf(shop) ?? newHcsState(network, shop.agent.address, now);
    const save = (s: HcsState) => void o.store.update(label, (x) => void ((x as ShopWithHcs).hcs = s));
    if (!hcsOf(shop)) save(start);
    return runHcsRegistration(start, {
      resolveAccount,
      save,
      log: (l) => (o.log ?? console.log)(`[shops] ${label}: hedera ${l}`),
      profile: (inb, out) => shopProfile(shop, o.info.levly, o.info.chainId, model, inb, out),
      ops: () => {
        const cur = hcsOf(o.store.get(label)!)!;
        const privateKey = decryptSecret(shop.agent.keyEnc, o.keySecret, label) as Hex;
        const c = { network, accountId: cur.accountId!, privateKey };
        return o.opsFor ? o.opsFor(c) : sdkRegistrationOps(c, { registryBaseUrl: o.registryBaseUrl });
      },
    });
  };
}

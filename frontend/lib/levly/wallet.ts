// Browser wallet access for the console: an injected EIP-1193 provider, Hedera testnet
// (chain 296) through the public JSON-RPC relay for reads, simulation before every write,
// receipts decoded with the Levly, core and token ABIs, and custom errors decoded by name.
// Client-side only; imported by client components.
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  custom,
  decodeErrorResult,
  decodeEventLog,
  defineChain,
  getAddress,
  http,
  type Abi,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { coreAbi, levlyAbi, mockUsdcAbi } from "levly-sdk/src/abi";

export const HEDERA_RPC = "https://testnet.hashio.io/api";
export const HASHSCAN = "https://hashscan.io/testnet";

export const hederaTestnet = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [HEDERA_RPC] } },
  blockExplorers: { default: { name: "HashScan", url: HASHSCAN } },
  testnet: true,
});

export const publicClient = createPublicClient({ chain: hederaTestnet, transport: http(HEDERA_RPC, { timeout: 20_000, retryCount: 2 }) }) as PublicClient;

export type Eip1193 = {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
  removeListener?(event: string, fn: (...a: unknown[]) => void): void;
};

export function injected(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum ?? null) as Eip1193 | null;
}

const CHAIN_HEX = `0x${hederaTestnet.id.toString(16)}`;

/** Switches the wallet to Hedera testnet, adding the network when the wallet does not know it. */
export async function ensureHedera(p: Eip1193): Promise<void> {
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (e) {
    const code = (e as { code?: number; data?: { originalError?: { code?: number } } }).code ?? (e as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902 && code !== -32603) throw e;
    await p.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: CHAIN_HEX,
          chainName: "Hedera Testnet",
          nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
          rpcUrls: [HEDERA_RPC],
          blockExplorerUrls: [HASHSCAN],
        },
      ],
    });
  }
}

export function walletClient(p: Eip1193, account: Address) {
  return createWalletClient({ chain: hederaTestnet, transport: custom(p), account });
}

const ABIS: Abi[] = [levlyAbi as Abi, coreAbi as Abi, mockUsdcAbi as Abi];

/** True when the wallet refused because this site is not authorised for the account (EIP-1193 code 4100). */
export function isUnauthorized(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; e && i < 12; i++) {
    if ((e as { code?: number }).code === 4100) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Human text for a failed wallet or contract call: custom error names first. */
export function explainError(err: unknown): string {
  let e: unknown = err;
  for (let i = 0; e && i < 12; i++) {
    const x = e as { code?: number; data?: unknown; cause?: unknown; errorName?: string };
    if (x.code === 4001) return "Rejected in the wallet.";
    if (x.code === 4100) return "Your wallet has not allowed this site to use this account. Open the wallet, connect levly-app.vercel.app to the account shown at the top right (or switch to it), and try again. If you have more than one wallet extension, turn off the others.";
    if (x.code === 4200) return "Your wallet does not support this request on Hedera testnet. Use a wallet that supports custom EVM networks, such as MetaMask or Rabby.";
    if (x.data && typeof x.data === "object" && typeof (x.data as { errorName?: unknown }).errorName === "string") {
      const d = x.data as { errorName: string; args?: readonly unknown[] };
      return `Reverted: ${d.errorName}${d.args?.length ? `(${d.args.map(String).join(", ")})` : ""}`;
    }
    const raw = typeof x.data === "string" ? x.data : typeof (x.data as { data?: unknown })?.data === "string" ? ((x.data as { data: string }).data) : null;
    if (raw && raw.startsWith("0x") && raw.length >= 10) {
      for (const abi of ABIS) {
        try {
          const d = decodeErrorResult({ abi, data: raw as Hex });
          return `Reverted: ${d.errorName}${d.args?.length ? `(${d.args.map(String).join(", ")})` : ""}`;
        } catch {
          // try the next ABI
        }
      }
    }
    e = x.cause;
  }
  if (err instanceof BaseError) return err.shortMessage;
  return (err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 300);
}

export type DecodedEvent = { name: string; address: Address; args: Record<string, unknown>; logIndex: number };

/** Decodes every log of a receipt with the Levly, core and token ABIs. */
export function decodeReceipt(receipt: TransactionReceipt): DecodedEvent[] {
  const out: DecodedEvent[] = [];
  for (const log of receipt.logs) {
    for (const abi of ABIS) {
      try {
        const ev = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true });
        out.push({ name: String(ev.eventName), address: getAddress(log.address), args: (ev.args ?? {}) as Record<string, unknown>, logIndex: log.logIndex ?? 0 });
        break;
      } catch {
        // not this ABI
      }
    }
  }
  return out;
}

export type ContractWrite = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };
export type Sent = { hash: Hex; receipt: TransactionReceipt; events: DecodedEvent[] };

/**
 * Simulates the call against the latest block (so a revert is decoded before the wallet opens),
 * sends it from the wallet, and waits for the receipt.
 */
export async function sendTx(p: Eip1193, account: Address, call: ContractWrite, onHash?: (h: Hex) => void): Promise<Sent> {
  await ensureHedera(p);
  let request: unknown;
  try {
    ({ request } = await publicClient.simulateContract({ ...call, account } as never));
  } catch (e) {
    // The Hedera relay rejects eth_call from an address that has no Hedera account yet (it is
    // created by the first HBAR transfer to it). Say so instead of "invalid parameters".
    if (/invalid parameters/i.test(String((e as Error).message)) && (await publicClient.getBalance({ address: account }).catch(() => 1n)) === 0n) {
      throw new Error("This address has no Hedera account yet. Send it testnet HBAR from the faucet first; the first transfer creates the account.");
    }
    throw e;
  }
  const hash = await walletClient(p, account).writeContract({ ...(request as object), account, chain: hederaTestnet } as never);
  onHash?.(hash);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error(`${call.functionName} reverted on chain in ${hash}`);
  return { hash, receipt, events: decodeReceipt(receipt) };
}

/** Plain HBAR transfer from the injected wallet. Hedera takes whole tinybars (10^10 weibar). */
export async function sendValueTx(p: Eip1193, account: Address, to: Address, value: bigint, onHash?: (h: Hex) => void): Promise<Sent> {
  await ensureHedera(p);
  const v = (value / 10_000_000_000n) * 10_000_000_000n;
  const hash = await walletClient(p, account).sendTransaction({ account, chain: hederaTestnet, to, value: v });
  onHash?.(hash);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error(`transfer reverted on chain in ${hash}`);
  return { hash, receipt, events: decodeReceipt(receipt) };
}

/** A key held in this browser tab (the buyer agent's session key): simulate, sign locally, send, wait. */
export async function sendLocalTx(account: LocalAccount, call: ContractWrite, onHash?: (h: Hex) => void): Promise<Sent> {
  const { request } = await publicClient.simulateContract({ ...call, account } as never);
  const wc = createWalletClient({ chain: hederaTestnet, transport: http(HEDERA_RPC, { timeout: 30_000, retryCount: 2 }), account });
  const hash = await wc.writeContract(request as never);
  onHash?.(hash);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error(`${call.functionName} reverted on chain in ${hash}`);
  return { hash, receipt, events: decodeReceipt(receipt) };
}

/** Sends almost all HBAR of a local key to `to`, keeping the gas of this transfer. */
export async function sweepHbar(account: LocalAccount, to: Address): Promise<Sent | null> {
  const [bal, gasPrice] = await Promise.all([publicClient.getBalance({ address: account.address }), publicClient.getGasPrice()]);
  const fee = gasPrice * 30_000n * 2n;
  const value = ((bal - fee) / 10_000_000_000n) * 10_000_000_000n;
  if (value <= 0n) return null;
  const wc = createWalletClient({ chain: hederaTestnet, transport: http(HEDERA_RPC, { timeout: 30_000, retryCount: 2 }), account });
  const hash = await wc.sendTransaction({ to, value, gas: 30_000n, gasPrice });
  const receipt = await waitReceipt(hash);
  return { hash, receipt, events: [] };
}

/** Latest block time. The public relay sometimes answers "block not found" for "latest"; retry, then fall back to this machine's clock (callers already take the max of both). */
export async function chainTime(): Promise<number> {
  for (let i = 0; i < 3; i++) {
    try {
      return Number((await publicClient.getBlock({ blockTag: "latest" })).timestamp);
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return Math.floor(Date.now() / 1000);
}

/** Waits for a receipt, treating "not found" from the relay as "not yet" until the timeout. */
async function waitReceipt(hash: Hex): Promise<TransactionReceipt> {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await publicClient.getTransactionReceipt({ hash });
      if (r) return r;
    } catch (e) {
      if (Date.now() - t0 > 180_000) throw new Error(`No receipt for ${hash} after 3 minutes. Check it on HashScan; it may still confirm. (${(e as Error).message.split("\n")[0]})`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export const txUrl = (h: string) => `${HASHSCAN}/transaction/${h}`;
export const accountUrl = (a: string) => `${HASHSCAN}/account/${a}`;

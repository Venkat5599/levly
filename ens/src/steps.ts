// Step plans for the ENS scripts: a list of contract calls that is either simulated
// against live Sepolia (`--dry-run`, eth_simulateV1 through viem simulateBlocks, so later
// steps see the state of earlier ones and the commit/reveal wait is a block time jump)
// or sent one transaction at a time.

import {
  type Abi,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  decodeErrorResult,
  encodeFunctionData,
  getAbiItem,
  http,
} from "viem";
import { sepolia } from "viem/chains";
import { formatAbiItem } from "viem/utils";
import { DEFAULT_SEPOLIA_RPC, env } from "./config";

export type CallStep = {
  kind: "call";
  title: string;
  from: LocalAccount;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  /** Marks steps added only so a dry run can reach this script's own steps. */
  prerequisite?: boolean;
};

/** A read-only check (Universal Resolver read, etc.). `show` formats the decoded result. */
export type ReadStep = {
  kind: "read";
  title: string;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  show: (result: any) => string;
  /** If set, a mismatch fails the run. */
  expect?: (result: any) => boolean;
};

/** A call that must not change state when sent; it is only simulated (eth_call), never sent. */
export type ProbeStep = {
  kind: "probe";
  title: string;
  from: Address;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  expectRevert: boolean;
};

export type WaitStep = { kind: "wait"; title: string; seconds: bigint; prerequisite?: boolean };

export type Step = CallStep | ReadStep | ProbeStep | WaitStep;

const calldata = (s: { abi: Abi; functionName: string; args: readonly unknown[] }) =>
  encodeFunctionData({ abi: s.abi, functionName: s.functionName, args: s.args } as any);

const signature = (s: { abi: Abi; functionName: string; args: readonly unknown[] }) => {
  const item = getAbiItem({ abi: s.abi, name: s.functionName, args: s.args } as any);
  return item ? formatAbiItem(item as any) : s.functionName;
};

function revertReason(abi: Abi, err: unknown): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted?.data) return `${reverted.data.errorName}(${(reverted.data.args ?? []).map(String).join(", ")})`;
    const raw = (err.walk((e: any) => typeof e?.data === "string" && e.data.startsWith("0x")) as any)?.data as Hex | undefined;
    if (raw && raw.length >= 10) {
      try {
        const d = decodeErrorResult({ abi, data: raw });
        return `${d.errorName}(${(d.args ?? []).map(String).join(", ")})`;
      } catch {
        return `revert data ${raw}`;
      }
    }
    return err.shortMessage;
  }
  return String(err);
}

function printCall(i: number, s: CallStep | ProbeStep) {
  const from = s.kind === "call" ? s.from.address : s.from;
  const tag = s.kind === "call" && s.prerequisite ? " [prerequisite]" : s.kind === "probe" ? " [probe]" : "";
  console.log(`\n#${i} ${s.title}${tag}`);
  console.log(`   from ${from}\n   to   ${s.to}\n   fn   ${signature(s)}`);
  console.log(`   calldata ${calldata(s)}`);
}

export type RunResult = { ok: boolean; failures: string[] };

/** Simulate every step in order against the latest Sepolia state. Sends nothing. */
export async function simulatePlan(client: PublicClient, steps: Step[]): Promise<RunResult> {
  const latest = await client.getBlock({ blockTag: "latest" });
  type Block = { time: bigint; entries: { step: Step; index: number }[] };
  const blocks: Block[] = [{ time: latest.timestamp + 12n, entries: [] }];
  steps.forEach((step, index) => {
    if (step.kind === "wait") blocks.push({ time: blocks.at(-1)!.time + step.seconds + 12n, entries: [{ step, index }] });
    else blocks.at(-1)!.entries.push({ step, index });
  });

  const res = await client.simulateBlocks({
    blocks: blocks.map((b, i) => ({
      blockOverrides: { time: b.time, number: latest.number + BigInt(i + 1) },
      calls: b.entries
        .filter((e) => e.step.kind !== "wait")
        .map(({ step }) => {
          const s = step as CallStep | ReadStep | ProbeStep;
          const from = s.kind === "call" ? s.from.address : s.kind === "probe" ? s.from : undefined;
          return { ...(from ? { account: from } : {}), to: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as any;
        }),
    })),
  });

  const failures: string[] = [];
  console.log(`dry run: simulating ${steps.length} steps on Sepolia from block ${latest.number} (eth_simulateV1, nothing is sent)`);
  res.forEach((blockRes, bi) => {
    const calls = blocks[bi]!.entries.filter((e) => e.step.kind !== "wait");
    for (const e of blocks[bi]!.entries.filter((x) => x.step.kind === "wait")) {
      console.log(`\n#${e.index} ${e.step.title}: simulated block time ${blocks[bi]!.time} (+${(e.step as WaitStep).seconds}s)`);
    }
    blockRes.calls.forEach((r: any, ci) => {
      const { step, index } = calls[ci]!;
      if (step.kind === "call" || step.kind === "probe") printCall(index, step);
      else if (step.kind === "read") console.log(`\n#${index} ${step.title} [read]\n   to   ${step.to}\n   fn   ${signature(step)}`);
      const ok = r.status === "success";
      const reason = ok ? "" : revertReason((step as any).abi, r.error);
      if (step.kind === "probe") {
        const pass = ok !== step.expectRevert;
        console.log(`   result ${ok ? "success" : `reverted: ${reason}`} (expected ${step.expectRevert ? "revert" : "success"}) ${pass ? "OK" : "FAIL"}`);
        if (!pass) failures.push(`#${index} ${step.title}`);
      } else if (step.kind === "read") {
        if (!ok) {
          console.log(`   reverted: ${reason} FAIL`);
          failures.push(`#${index} ${step.title}`);
        } else {
          const pass = step.expect ? step.expect(r.result) : true;
          console.log(`   result ${step.show(r.result)}${step.expect ? (pass ? " OK" : " FAIL") : ""}`);
          if (!pass) failures.push(`#${index} ${step.title}`);
        }
      } else if (step.kind === "call") {
        console.log(`   simulated ${ok ? "success" : `REVERT: ${reason}`}, gas ${r.gasUsed}`);
        if (!ok) failures.push(`#${index} ${step.title}: ${reason}`);
      }
    });
  });
  return { ok: failures.length === 0, failures };
}

/** Send the plan one transaction at a time, printing hashes. Probes and reads run as eth_call. */
export async function sendPlan(client: PublicClient, steps: Step[]): Promise<RunResult> {
  const transport = http(env("SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC, { timeout: 60_000 });
  const failures: string[] = [];
  let lastTxTime: bigint | undefined;
  for (const [i, s] of steps.entries()) {
    if (s.kind === "wait") {
      const base = lastTxTime ?? (await client.getBlock()).timestamp;
      const target = base + s.seconds;
      console.log(`\n#${i} ${s.title}: waiting until chain time >= ${target}`);
      for (;;) {
        const now = (await client.getBlock()).timestamp;
        if (now >= target) break;
        await new Promise((r) => setTimeout(r, Math.min(Number(target - now) + 2, 15) * 1000));
      }
      continue;
    }
    if (s.kind === "read") {
      console.log(`\n#${i} ${s.title} [read]`);
      try {
        const r = await client.readContract({ address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as any);
        const pass = s.expect ? s.expect(r) : true;
        console.log(`   result ${s.show(r)}${s.expect ? (pass ? " OK" : " FAIL") : ""}`);
        if (!pass) failures.push(`#${i} ${s.title}`);
      } catch (e) {
        console.log(`   reverted: ${revertReason(s.abi, e)} FAIL`);
        failures.push(`#${i} ${s.title}`);
      }
      continue;
    }
    if (s.kind === "probe") {
      printCall(i, s);
      let ok = true, reason = "";
      try {
        await client.simulateContract({ account: s.from, address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as any);
      } catch (e) {
        ok = false;
        reason = revertReason(s.abi, e);
      }
      const pass = ok !== s.expectRevert;
      console.log(`   eth_call ${ok ? "success" : `reverted: ${reason}`} (expected ${s.expectRevert ? "revert" : "success"}) ${pass ? "OK" : "FAIL"}`);
      if (!pass) failures.push(`#${i} ${s.title}`);
      continue;
    }
    printCall(i, s);
    const wallet = createWalletClient({ account: s.from, chain: sepolia, transport });
    try {
      const { request } = await client.simulateContract({ account: s.from, address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as any);
      const hash = await wallet.writeContract(request as any);
      console.log(`   tx ${hash}`);
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
      lastTxTime = (await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp;
      console.log(`   ${receipt.status} in block ${receipt.blockNumber}, gas ${receipt.gasUsed}`);
      if (receipt.status !== "success") {
        failures.push(`#${i} ${s.title}: ${hash} reverted`);
        break;
      }
    } catch (e) {
      console.log(`   FAILED: ${revertReason(s.abi, e)}`);
      failures.push(`#${i} ${s.title}`);
      break;
    }
  }
  return { ok: failures.length === 0, failures };
}

export async function runPlan(client: PublicClient, steps: Step[], dryRun: boolean): Promise<void> {
  const r = dryRun ? await simulatePlan(client, steps) : await sendPlan(client, steps);
  console.log(`\n${dryRun ? "dry run" : "run"} ${r.ok ? "OK" : "FAILED"}${r.failures.length ? `: ${r.failures.join("; ")}` : ""}`);
  if (!r.ok) process.exitCode = 1;
}

// Experiment runner (CUJ 6). Seller and gateway must already be running.
//
//   bun run experiment prepare [--trials 3] [--no-wait]
//       Writes products/report-<mode>-<trial>.md (base report plus an edition line, so each
//       run has its own deliverable and book), publishes each levly.deliverable record (ENS
//       through ens/product.ts, or the local directory file), then waits WINDOW seconds so
//       buyers accept the fresh records.
//   bun run experiment [--trials 3] [--modes off,on-unaware,on-aware]
//       Runs the three personas in order against each (mode, trial) product and writes
//       results/experiment-<iso>.json.

import "./env-file";
import { formatUnits, getAddress, type Address } from "viem";
import { sha256 as sha256Hex } from "viem";
import { levlyAbi, toSale } from "levly-sdk";
import { readLevlyInfo, connect } from "./chain";
import { chainConfig, directoryConfig, opt, req, TOKEN_DECIMALS, type Env } from "./config";
import { buyerSetup, personas, runPurchase, type PurchaseRecord } from "./buyer/run";
import { MODES, type Mode } from "./seller/policy";
import { defaultProductsDir } from "./seller/products";
import { directoryFromEnv } from "levly-sdk";
import { sepoliaClient } from "./chain";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");

const AGENTS_DIR = path.join(import.meta.dir, "..");
const human = (v: bigint) => formatUnits(v, TOKEN_DECIMALS);

export function productLabel(mode: Mode, trial: number): string {
  return `report-${mode}-${trial}`;
}

export function editionBytes(base: Uint8Array, mode: Mode, trial: number): Uint8Array {
  const line = new TextEncoder().encode(`\nEdition: ${mode}, trial ${trial}.\n`);
  const out = new Uint8Array(base.length + line.length);
  out.set(base, 0);
  out.set(line, base.length);
  return out;
}

function args(): { cmd: string; trials: number; modes: Mode[]; wait: boolean; only: Set<string> | null; files: string[] } {
  const a = process.argv.slice(2);
  const get = (n: string) => {
    const i = a.indexOf(`--${n}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  const modes = (get("modes")?.split(",") ?? [...MODES]) as Mode[];
  for (const m of modes) if (!MODES.includes(m)) throw new Error(`unknown mode ${m}`);
  // --only on-aware:2,off:3 reruns just those trials (for example after an infrastructure failure).
  const only = get("only") ? new Set(get("only")!.split(",")) : null;
  const files = a.filter((x, i) => !x.startsWith("--") && i > 0 && !a[i - 1]!.startsWith("--"));
  return { cmd: a[0] && !a[0].startsWith("--") ? a[0] : "run", trials: Number(get("trials") ?? 3), modes, wait: !a.includes("--no-wait"), only, files };
}

async function prepare(env: Env, trials: number, modes: Mode[], wait: boolean) {
  const sellerName = req(env, "SELLER_ENS_NAME");
  const dir = opt(env, "PRODUCTS_DIR") ?? defaultProductsDir();
  const base = new Uint8Array(fs.readFileSync(path.join(dir, "report.md")));
  const setting = opt(env, "LEVLY_DIRECTORY");
  for (const mode of modes) {
    for (let t = 1; t <= trials; t++) {
      const label = productLabel(mode, t);
      const file = path.join(dir, `${label}.md`);
      const bytes = editionBytes(base, mode, t);
      fs.writeFileSync(file, bytes);
      const deliverable = sha256Hex(bytes);
      if (setting?.startsWith("local:")) {
        const p = setting.slice("local:".length);
        const j = JSON.parse(fs.readFileSync(p, "utf8"));
        j.products[`${label}.${sellerName}`] = { deliverable };
        fs.writeFileSync(p, JSON.stringify(j, null, 2));
        console.log(`[prepare] ${label} ${deliverable} (local directory)`);
      } else {
        const sellerLabel = sellerName.split(".")[0]!;
        const proc = Bun.spawnSync(["bun", "--env-file=../.env", "product.ts", "--seller", sellerLabel, "--label", label, "--file", file], {
          cwd: path.join(AGENTS_DIR, "..", "ens"),
          stdout: "inherit",
          stderr: "inherit",
        });
        if (proc.exitCode !== 0) throw new Error(`ens/product.ts failed for ${label}`);
        console.log(`[prepare] ${label} ${deliverable} (ENS)`);
      }
    }
  }
  if (wait) {
    const dc = directoryConfig(env);
    const directory = directoryFromEnv(dc.setting, dc.sepoliaRpcUrl ? sepoliaClient(dc.sepoliaRpcUrl) : undefined);
    const seller = await directory.seller(sellerName);
    const { publicClient } = await connect(chainConfig(env).rpcUrl);
    const info = await readLevlyInfo(publicClient, seller.levly);
    console.log(`[prepare] waiting WINDOW = ${info.window} s for the records to age`);
    await Bun.sleep(info.window * 1000 + 5000);
  }
}

type PurchaseOut = {
  persona: string;
  buyer: Address;
  budget: string;
  accepted: boolean;
  quote: PurchaseRecord["quote"];
  pricePaid: string;
  refunds: string;
  finderFees: string;
  netPrice: string | null;
  jobId: string | null;
  delivery: PurchaseRecord["delivery"];
  txs: string[];
  steps: PurchaseRecord["steps"];
  quotesReceived: PurchaseRecord["quotesReceived"];
  refused: string[];
  transcript: PurchaseRecord["transcript"];
  error?: string;
};

export type ModeSummary = { purchases: number; meanNetPrice: number | null; dispersion: number | null; meanSurplus: number | null; sellerRevenue: number };

/** Summary metrics in human token units. Dispersion is max minus min net price within a trial, averaged over trials. */
export function summarize(runs: { mode: Mode; trial: number; purchases: PurchaseOut[]; sellerRevenue: string }[]): Record<string, ModeSummary> {
  const out: Record<string, ModeSummary> = {};
  const modes = [...new Set(runs.map((r) => r.mode))];
  for (const mode of modes) {
    const rs = runs.filter((r) => r.mode === mode);
    const bought = rs.flatMap((r) => r.purchases.filter((p) => p.accepted && p.netPrice !== null && !p.error));
    const nets = bought.map((p) => Number(p.netPrice));
    const surplus = bought.map((p) => Number(formatUnits(BigInt(p.budget), TOKEN_DECIMALS)) - Number(p.netPrice));
    const disp = rs
      .map((r) => r.purchases.filter((p) => p.accepted && p.netPrice !== null && !p.error).map((p) => Number(p.netPrice)))
      .filter((n) => n.length > 0)
      .map((n) => Math.max(...n) - Math.min(...n));
    const mean = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    out[mode] = {
      purchases: bought.length,
      meanNetPrice: mean(nets),
      dispersion: mean(disp),
      meanSurplus: mean(surplus),
      sellerRevenue: round(rs.reduce((a, r) => a + Number(r.sellerRevenue), 0)),
    };
  }
  return out;
}

const round = (x: number) => Math.round(x * 1e6) / 1e6;

async function run(env: Env, trials: number, modes: Mode[], only: Set<string> | null = null) {
  const sellerName = req(env, "SELLER_ENS_NAME");
  const ps = await personas();
  const setups = await Promise.all(ps.map((_, i) => buyerSetup(env, i)));
  const seller = await setups[0]!.directory.seller(sellerName);
  const client = setups[0]!.signer.publicClient;
  const info = await readLevlyInfo(client, seller.levly);
  const health = (await (await fetch(`${seller.endpoint}/health`)).json()) as { policy?: string };
  const runs: { mode: Mode; trial: number; product: string; sellerRevenue: string; purchases: PurchaseOut[] }[] = [];

  for (let t = 1; t <= trials; t++) {
    for (const mode of modes) {
      if (only && !only.has(`${mode}:${t}`)) continue;
      const product = productLabel(mode, t);
      console.log(`[experiment] mode ${mode} trial ${t} product ${product}`);
      const recs: PurchaseRecord[] = [];
      for (let i = 0; i < ps.length; i++) {
        const s = setups[i]!;
        recs.push(await runPurchase({ signer: s.signer, directory: s.directory, sellerName, productLabel: product, persona: ps[i]!, policy: s.policy, mode }));
      }
      // Final per-sale state of this trial's book.
      const sales = new Map<string, ReturnType<typeof toSale>>();
      const accruals = new Map<string, { finder: Address; amount: bigint }[]>();
      for (const r of recs) {
        if (!r.jobId) continue;
        const id = BigInt(r.jobId);
        sales.set(r.jobId, toSale((await client.readContract({ address: info.levly, abi: levlyAbi, functionName: "saleOf", args: [id] })) as never));
        accruals.set(r.jobId, (await client.readContract({ address: info.levly, abi: levlyAbi, functionName: "accrualsOf", args: [id] })) as { finder: Address; amount: bigint }[]);
      }
      // Finder fees each persona will receive at release: accrual order, capped by the sale's floor.
      const fees = new Map<string, bigint>();
      let revenue = 0n;
      for (const [jobId, sale] of sales) {
        if (sale.status !== "Completed" && sale.status !== "Released") continue;
        let remaining = sale.floor;
        for (const a of accruals.get(jobId) ?? []) {
          const fee = a.amount > remaining ? remaining : BigInt(a.amount);
          remaining -= fee;
          const k = getAddress(a.finder);
          fees.set(k, (fees.get(k) ?? 0n) + fee);
        }
        revenue += remaining;
      }
      if (mode === "off") revenue = recs.filter((r) => r.delivery === "direct").reduce((a, r) => a + BigInt(r.pricePaid), 0n);
      const purchases: PurchaseOut[] = recs.map((r) => {
        const sale = r.jobId ? sales.get(r.jobId) : undefined;
        const refunds = sale?.refunded ?? 0n;
        const finder = fees.get(getAddress(r.buyer)) ?? 0n;
        const paid = r.delivery === "settled" || r.delivery === "direct" ? BigInt(r.pricePaid) : 0n;
        const accepted = r.accepted && paid > 0n;
        return {
          persona: r.persona,
          buyer: r.buyer,
          budget: r.budget,
          accepted,
          quote: r.quote,
          pricePaid: human(paid),
          refunds: human(refunds),
          finderFees: human(finder),
          netPrice: accepted ? human(paid - refunds - finder) : null,
          jobId: r.jobId,
          delivery: r.delivery,
          txs: r.steps.map((s) => s.hash),
          steps: r.steps,
          quotesReceived: r.quotesReceived,
          refused: r.refused,
          transcript: r.transcript,
          ...(r.error ? { error: r.error } : {}),
        };
      });
      runs.push({ mode, trial: t, product, sellerRevenue: human(revenue), purchases });
    }
  }

  const report = {
    model: opt(env, "LLM_MODEL") ?? null,
    sellerPolicy: health.policy ?? null,
    temperature: 0,
    window: info.window,
    trials,
    chainId: info.chainId,
    levly: info.levly,
    note: "Results come from a small sample of model runs (three personas per trial). Finder fees are those accrued on each sale, paid at release from the seller's share.",
    runs,
    summary: summarize(runs),
  };
  const outDir = path.join(AGENTS_DIR, "results");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `experiment-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`[experiment] wrote ${file}`);
  console.log(JSON.stringify(report.summary, null, 2));
}

/**
 * merge <base.json> <rerun.json>: replaces the base report's runs with the rerun's runs of the
 * same mode and trial, records which trials were rerun, and recomputes the summary.
 */
function merge(baseFile: string, rerunFile: string) {
  const base = JSON.parse(fs.readFileSync(baseFile, "utf8"));
  const rerun = JSON.parse(fs.readFileSync(rerunFile, "utf8"));
  const key = (r: { mode: string; trial: number }) => `${r.mode}:${r.trial}`;
  const replaced = new Set(rerun.runs.map(key));
  const runs = [...base.runs.filter((r: { mode: string; trial: number }) => !replaced.has(key(r))), ...rerun.runs].sort(
    (x, y) => x.trial - y.trial || MODES.indexOf(x.mode) - MODES.indexOf(y.mode),
  );
  const report = { ...base, rerun: { trials: [...replaced], from: path.basename(rerunFile), replacing: path.basename(baseFile) }, runs, summary: summarize(runs) };
  const file = path.join(AGENTS_DIR, "results", `experiment-merged-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`[experiment] wrote ${file}`);
  console.log(JSON.stringify(report.summary, null, 2));
}

if (import.meta.main) {
  const a = args();
  if (a.cmd === "prepare") await prepare(process.env, a.trials, a.modes, a.wait);
  else if (a.cmd === "merge") merge(a.files[0]!, a.files[1]!);
  else await run(process.env, a.trials, a.modes, a.only);
}

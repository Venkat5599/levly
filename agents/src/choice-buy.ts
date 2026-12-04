// Completes REAL purchases for a few trials of a choice experiment results file, so a chosen
// shop is not only a stated preference. Off by default: --count defaults to 0 and nothing is
// bought or sent unless it is raised.
//
//   bun --env-file=../.env src/choice-buy.ts <results/choice-*.json> [--count K] [--ids id1,id2]
//       [--key 0] [--seller alpha.levly.eth] [--product report]
//
// Selection: the trials named in --ids, else the first K valid trials (in file order) whose
// answer was a shop (not "none"). A trial that chose the protected shop buys through Levly
// (mode on-unaware); one that chose the unprotected shop pays the seller directly (mode off,
// POST /direct). Both reuse runPurchase from buyer/run.ts with the scripted policy: the buyer
// proposes the chosen shop's price and accepts any offer at or below it. In C0 both shops are
// unprotected, so every C0 purchase is mode off.

import "./env-file";
import { opt, type Env } from "./config";
import { buyerSetup, runPurchase, type PurchaseRecord } from "./buyer/run";
import { scriptedPolicy, type Persona } from "./buyer/policy";
import type { Mode } from "./seller/policy";
import type { TrialResult } from "./choice-experiment";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");

type FileTrial = TrialResult & { protectedChosen: boolean | null };

export type BuyPlan = { trial: string; mode: Mode; price: string };

/** Picks the trials to buy and the mode and price for each. Pure, for tests. */
export function planBuys(trials: FileTrial[], count: number, ids?: string[]): BuyPlan[] {
  const usable = trials.filter((t) => t.status === "ok" && (t.choice === "A" || t.choice === "B"));
  const picked = ids ? usable.filter((t) => ids.includes(t.id)) : usable.slice(0, Math.max(0, count));
  return picked.map((t) => {
    const protectedChosen = t.condition !== "C0" && t.choseTarget === true;
    return { trial: t.id, mode: protectedChosen ? "on-unaware" : "off", price: t.choseTarget ? t.protectedPrice : t.unprotectedPrice };
  });
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(env: Env) {
  const file = process.argv[2];
  if (!file || file.startsWith("--")) throw new Error("usage: choice-buy.ts <results file> [--count K] [--ids a,b]");
  const report = JSON.parse(fs.readFileSync(file, "utf8")) as { kind?: string; trials: FileTrial[] };
  if (report.kind !== "choice-experiment") throw new Error(`${file} is not a choice experiment results file`);
  const count = Number(arg("count") ?? 0);
  const plans = planBuys(report.trials, count, arg("ids")?.split(","));
  if (plans.length === 0) {
    console.log("[choice-buy] nothing to buy (--count is 0 by default; pass --count K or --ids to spend test USDC)");
    return;
  }
  const sellerName = arg("seller") ?? opt(env, "SELLER_ENS_NAME");
  if (!sellerName) throw new Error("SELLER_ENS_NAME or --seller is required");
  const { signer, directory } = await buyerSetup({ ...env, BUYER_POLICY: "scripted" }, Number(arg("key") ?? 0));
  const out: { trial: string; mode: Mode; price: string; record: PurchaseRecord }[] = [];
  for (const p of plans) {
    console.log(`[choice-buy] ${p.trial}: buying at ${p.price} test USDC, mode ${p.mode}`);
    const persona: Persona = {
      name: `Choice buyer (${p.trial})`,
      budget: p.price,
      target: p.price,
      style: "brief",
      brief: "Buys the report at the price of the shop it chose.",
    };
    const record = await runPurchase({ signer, directory, sellerName, productLabel: arg("product") ?? "report", persona, policy: scriptedPolicy(), mode: p.mode });
    out.push({ ...p, record });
  }
  const dir = path.join(import.meta.dir, "..", "results");
  fs.mkdirSync(dir, { recursive: true });
  const outFile = path.join(dir, `choice-buy-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outFile, JSON.stringify({ kind: "choice-buy", source: path.basename(file), buyer: signer.account.address, purchases: out }, null, 2));
  console.log(`[choice-buy] wrote ${outFile}`);
}

if (import.meta.main) await main(process.env);

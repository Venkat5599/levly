// ENS: the seller and product records a buyer agent reads, with the live values of
// alpha.levly.eth read server-side through the console loader.
import { connection } from "next/server";
import { Suspense } from "react";
import { loadEns } from "@/lib/levly/data";
import { short } from "@/lib/levly/format";
import SectionHead from "./SectionHead";

// Editions made only for the price experiment (README, "Does it change what buyers pay?").
// They are real ENS names but not products a buyer would look for, so the landing hides them.
const EXPERIMENT = /^report-(off|on-unaware|on-aware)-\d+$/;

const POINTS: [string, string][] = [
  ["Seller records", "The seller name holds the quote signing key, the address of the Levly contract on Hedera and the endpoint of the seller agent. Buyers refuse quotes that do not match them."],
  ["Product records", "Each product is its own name, such as report.alpha.levly.eth, with a levly.deliverable record holding the fingerprint (sha256) of the file being sold."],
  ["Freshness check", "Buyers refuse a product whose record changed within the last 15 minutes, so a seller cannot quietly swap what a price refers to."],
];

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="lv-rec-row">
      <span>{k}</span>
      <b>{children}</b>
    </div>
  );
}

async function Records() {
  await connection();
  const data = await loadEns();
  const s = data.sellers[0];
  if (!data.status.connected || !s) return <p className="lv-muted">ENS records cannot be read right now.</p>;
  if (s.error) return <p className="lv-muted">{s.name} cannot be resolved right now.</p>;
  return (
    <>
      <Row k="Quote signing key">{s.signer ? short(s.signer) : "missing"}</Row>
      <Row k="Levly contract on Hedera">
        {s.levly ? short(s.levly) : "missing"} {s.levlyMatches === true && <span className="lv-ok-chip">matches</span>}
      </Row>
      <Row k="Seller agent">{s.endpoint ? "endpoint set" : "missing"}</Row>
      {s.products.filter((p) => !EXPERIMENT.test(p.name.split(".")[0])).map((p) => (
        <Row key={p.name} k={p.name}>
          {p.changedWithinWindow === false ? <span className="lv-ok-chip">unchanged for 15 min</span> : p.changedWithinWindow ? <span className="lv-bad-chip">changed recently</span> : p.deliverable ? "record set" : "missing"}
        </Row>
      ))}
    </>
  );
}

export default function EnsSection() {
  return (
    <section id="ens" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="ENS" title="Sellers and products are ENS names" lead="Discovery and product identity live in ENS on Sepolia, where any buyer agent can check them before paying." />
        <div className="lv-split">
          <div className="lv-points">
            {POINTS.map(([b, t]) => (
              <div key={b}>
                <b>{b}</b>
                <p>{t}</p>
              </div>
            ))}
          </div>
          <div className="lv-rec" aria-label="Live records of alpha.levly.eth">
            <div className="lv-rec-head">
              <span>alpha.levly.eth</span>
              <span className="lv-muted">live from Sepolia</span>
            </div>
            <Suspense fallback={<div className="lv-rec-skel" aria-hidden="true"><span className="lv-skel"></span><span className="lv-skel"></span><span className="lv-skel"></span></div>}>
              <Records />
            </Suspense>
            <a className="lv-rec-link" href="/console/ens">All records in the console</a>
          </div>
        </div>
      </div>
    </section>
  );
}

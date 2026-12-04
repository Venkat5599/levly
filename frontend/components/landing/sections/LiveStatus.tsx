// Live status strip: totals read server-side from the console loaders (Hedera mirror node and
// the Levly contract), each with a HashScan link to the latest matching transaction.
import { connection } from "next/server";
import { Suspense } from "react";
import { loadBooks, loadFeed } from "@/lib/levly/data";
import { amount, time } from "@/lib/levly/format";
import { contractUrl, txUrl } from "@/components/landing/facts";

type Cell = { label: string; value: string; unit?: string; href?: string; link?: string };

function Strip({ cells, foot }: { cells: Cell[] | null; foot: React.ReactNode }) {
  return (
    <div className="lv-status" aria-busy={cells ? undefined : true}>
      <div className="lv-status-grid">
        {(cells ?? PLACEHOLDER).map((c) => (
          <div key={c.label} className="lv-status-cell">
            <div className="lv-status-label">{c.label}</div>
            <div className="lv-status-value">
              {cells ? c.value : <span className="lv-skel"></span>}
              {cells && c.unit && <span className="lv-status-unit">{c.unit}</span>}
            </div>
            {cells && c.href ? (
              <a className="lv-status-link" href={c.href} target={c.href.startsWith("http") ? "_blank" : undefined} rel="noopener">
                {c.link}
              </a>
            ) : (
              <span className="lv-status-link lv-status-link-off">{cells ? c.link ?? "" : "Reading"}</span>
            )}
          </div>
        ))}
      </div>
      <div className="lv-status-foot">{foot}</div>
    </div>
  );
}

const PLACEHOLDER: Cell[] = ["Books", "Sales", "Refunds paid", "Finder fees", "Released"].map((label) => ({ label, value: "" }));

async function StatusData() {
  await connection();
  const [books, feed] = await Promise.all([loadBooks(), loadFeed()]);
  const t = books.status.connected ? books.totals : null;
  if (!t) {
    return <Strip cells={null} foot={<span>Live numbers cannot be read right now. The console shows what is missing.</span>} />;
  }
  const latest = (...names: string[]) => feed.events.find((e) => names.includes(e.name))?.txHash;
  const sales = feed.events.filter((e) => e.name === "SaleOpened").length;
  const link = (hash: string | undefined, label: string) => (hash ? { href: txUrl(hash), link: label } : { link: "none yet" });
  const cells: Cell[] = [
    { label: "Books", value: String(t.books), href: "/console", link: "Open in the console" },
    { label: "Sales", value: String(sales), ...link(latest("SaleOpened"), "Latest sale on HashScan") },
    { label: "Refunds paid", value: amount(t.refunds), unit: "test USDC", ...link(latest("Refunded"), "Latest refund on HashScan") },
    { label: "Finder fees", value: amount(t.finderFees), unit: "test USDC paid", ...link(latest("FinderPaid", "FinderAccrued"), "Latest fee on HashScan") },
    { label: "Released", value: amount(t.released), unit: "test USDC", ...link(latest("Released"), "Latest release on HashScan") },
  ];
  const d = books.deployment;
  return (
    <Strip
      cells={cells}
      foot={
        <>
          <span className="lv-status-live">
            <span className="lv-live-dot" aria-hidden="true"></span>
            Live on Hedera testnet, read {time(String(Math.floor(books.fetchedAt / 1000)))}.
          </span>
          {d && (
            <a href={contractUrl(d.levly)} target="_blank" rel="noopener">
              Levly contract on HashScan
            </a>
          )}
        </>
      }
    />
  );
}

export default function LiveStatus() {
  return (
    <section className="lv-sec lv-sec-status" aria-label="Live status">
      <div className="lv-wrap">
        <Suspense fallback={<Strip cells={null} foot={<span>Reading Hedera testnet...</span>} />}>
          <StatusData />
        </Suspense>
      </div>
    </section>
  );
}

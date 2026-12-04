// Server parts of the Marketplace: one card per shop with its status, ENS check and books.
import Link from "next/link";
import type { MarketCard } from "@/lib/levly/shops";
import { accountUrl, amount, short, shopReason } from "@/lib/levly/format";
import { StatusChip } from "./shop";

export function ShopCard({ c }: { c: MarketCard }) {
  const live = c.status === "live";
  return (
    <article className="cs-shop" data-testid={`shop-card-${c.label}`}>
      <header className="cs-shop-head">
        <h3 className="cs-h3 cs-mono cs-break">{c.ensName}</h3>
        <StatusChip status={c.status} liveAt={c.liveAt} />
      </header>
      <div className="cs-shop-product">
        <b>{c.product?.title ?? "No product listed"}</b>
        {c.product?.summary ? <p className="cs-muted">{c.product.summary}</p> : null}
      </div>
      {c.status === "failed" && <p className="cs-error cs-shop-reason">{c.hosted ? shopReason(c.reason) : c.reason}</p>}
      <dl className="cs-shop-facts">
        <div><dt>List price</dt><dd>{c.product?.listPrice ? `${c.product.listPrice} test USDC` : "n/a"}</dd></div>
        <div>
          <dt>Owner</dt>
          <dd>{c.ownerWallet ? <a className="cs-link cs-mono" href={accountUrl(c.ownerWallet)} target="_blank" rel="noopener" title={c.ownerWallet}>{short(c.ownerWallet)}</a> : "Levly demo seller"}</dd>
        </div>
        <div><dt>Sales</dt><dd>{c.book ? c.book.sales : "n/a"}</dd></div>
        <div><dt>Refunds paid</dt><dd>{c.book ? `${amount(c.book.refunds)} test USDC` : "n/a"}</dd></div>
      </dl>
      <div className={c.ens.state === "verified" ? "cs-check cs-check-ok" : c.ens.state === "mismatch" ? "cs-check cs-check-bad" : "cs-check cs-check-wait"} data-testid="ens-check">
        <i aria-hidden="true">{c.ens.state === "verified" ? "\u2713" : c.ens.state === "mismatch" ? "\u2717" : "\u2022"}</i>
        {c.ens.text}
      </div>
      <footer className="cs-shop-foot">
        {live && c.product ? (
          <Link className="cs-btn cs-btn-primary" href={`/console/buy?shop=${c.label}&product=${c.product.slug}`} prefetch={false} data-testid="open-shop">
            Open shop
          </Link>
        ) : (
          <Link className="cs-btn cs-btn-primary" href={`/console/shops/${c.label}`} prefetch={false} data-testid="open-shop">
            {c.status === "failed" ? "See what went wrong" : "Watch it open"}
          </Link>
        )}
        {c.hosted && live && (
          <Link className="cs-btn" href={`/console/shops/${c.label}`} prefetch={false}>
            Setup and payouts
          </Link>
        )}
      </footer>
    </article>
  );
}

"use client";
// Client roots of the Buy, Prove and book pages: product choice and the wallet steps. The wallet
// itself comes from the console-wide provider and its top-bar button.
import { useState } from "react";
import type { MarketJson } from "@/lib/levly/market";
import { PostQuoteForm, Purchases, ReleaseButton } from "./actions";
import { BuyFlow, type Dep, type Seller } from "./buy";
import { ProveFlow } from "./prove";
import { WalletHint } from "./wallet";

type Props = { market: MarketJson; seller: Seller; dep: Dep; initialProduct?: string | null };

function ProductPicker({ market, value, onChange }: { market: MarketJson; value: string; onChange: (v: string) => void }) {
  const products = market.seller?.products ?? [];
  return (
    <div className="cs-products" role="radiogroup" aria-label="Product">
      {products.map((p) => (
        <button key={p.label} type="button" role="radio" aria-checked={p.label === value} className={p.label === value ? "cs-product cs-product-on" : "cs-product"} onClick={() => onChange(p.label)}>
          <span className="cs-product-title">{p.title}</span>
          <span className="cs-muted">{p.name}, list price {p.listPrice} test USDC</span>
          <span className={p.deliverableMatches ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}>
            <i aria-hidden="true">{p.deliverableMatches ? "\u2713" : "\u2717"}</i>
            {p.deliverableMatches ? "Deliverable matches the ENS product record" : p.error ?? "Deliverable differs from the ENS product record"}
          </span>
        </button>
      ))}
    </div>
  );
}

const firstLabel = (products: { label: string }[], wanted?: string | null) =>
  (wanted && products.some((p) => p.label === wanted) ? wanted : products[0]?.label) ?? "";

export function BuyApp({ market, seller, dep, initialProduct }: Props) {
  const products = market.seller?.products ?? [];
  const [label, setLabel] = useState(() => firstLabel(products, initialProduct));
  const product = products.find((p) => p.label === label) ?? null;
  return (
    <>
      <WalletHint />
      <h2 className="cs-section-title cs-gap">Product</h2>
      {products.length === 0 ? <p className="cs-muted">This shop lists no products.</p> : <ProductPicker market={market} value={label} onChange={setLabel} />}
      {product && product.deliverable && product.deliverableMatches ? (
        <>
          <h2 className="cs-section-title cs-gap">Buy</h2>
          <div className="cs-board cs-board-flow">
            <BuyFlow key={product.label} slot="buy" seller={seller} dep={dep} product={product} suggestions={[`Hi, what is your best price for ${product.title}?`, "Can you go lower?", "I accept that price."]} />
          </div>
        </>
      ) : product ? (
        <p className="cs-error">This product cannot be bought safely: its ENS levly.deliverable is missing or differs from the seller endpoint.</p>
      ) : null}
      <h2 className="cs-section-title cs-gap">My purchases</h2>
      <div className="cs-board cs-board-flow">
        <Purchases dep={dep} />
      </div>
      <h2 className="cs-section-title cs-gap">Post a quote</h2>
      <div className="cs-board cs-board-flow">
        <p className="cs-note">Paste any signed quote in wire format to record it in its book. If it lowers the floor of a live sale, that buyer is refunded and the quote&apos;s buyer accrues the finder fee.</p>
        <PostQuoteForm dep={dep} />
      </div>
    </>
  );
}

export function ProveApp({ market, seller, dep, initialProduct }: Props) {
  const products = market.seller?.products ?? [];
  const [label, setLabel] = useState(() => firstLabel(products, initialProduct));
  const product = products.find((p) => p.label === label) ?? null;
  return (
    <>
      <WalletHint />
      {products.length > 1 && <ProductPicker market={market} value={label} onChange={setLabel} />}
      {product && product.deliverable && product.deliverableMatches ? (
        <ProveFlow key={product.label} seller={seller} dep={dep} product={product} />
      ) : (
        <p className="cs-error">No product with a verified ENS fingerprint is available from this shop.</p>
      )}
    </>
  );
}

export function BookActionsApp({ dep, bookId, dueAt }: { dep: Dep; bookId: string; dueAt: number | null }) {
  return (
    <>
      <WalletHint />
      <BookActionsInner dep={dep} bookId={bookId} dueAt={dueAt} />
    </>
  );
}

function BookActionsInner({ dep, bookId, dueAt }: { dep: Dep; bookId: string; dueAt: number | null }) {
  return (
    <div className="cs-bookactions">
      <div>
        <h3 className="cs-h3">Release</h3>
        <p className="cs-note">Release pays every completed sale whose protection has ended: finder fees first, then the rest of the floor to the seller. Anyone can call it. A release can also be scheduled with the Hedera Schedule Service, and the network then runs it at the release time.</p>
        <ReleaseButton levly={dep.levly} bookId={bookId as `0x${string}`} dueAt={dueAt} />
      </div>
      <div>
        <h3 className="cs-h3">Post a quote</h3>
        <p className="cs-note">Paste a signed quote for this book. A lower price refunds every overlapping sale and accrues the finder fee to the quote&apos;s buyer.</p>
        <PostQuoteForm dep={dep} bookId={bookId} />
      </div>
    </div>
  );
}

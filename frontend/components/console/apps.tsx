"use client";
// Client root of the Buy page: product choice, the purchase steps from the connected wallet and
// the product's price protection. The wallet comes from the console-wide provider.
import Link from "next/link";
import { useState } from "react";
import type { MarketJson } from "@/lib/levly/market";
import { BuyFlow, type Dep, type Seller } from "./buy";
import { PriceProtection } from "./protection";
import { WalletHint } from "./wallet";

type Props = { market: MarketJson; seller: Seller; dep: Dep; initialProduct?: string | null; feeBps: number };

function ProductPicker({ market, value, onChange }: { market: MarketJson; value: string; onChange: (v: string) => void }) {
  const products = market.seller?.products ?? [];
  if (products.length > 3) {
    const p = products.find((x) => x.label === value);
    return (
      <div className="cs-pickrow">
        <label className="cs-k" htmlFor="product">Product</label>
        <select id="product" className="cs-input" value={value} onChange={(e) => onChange(e.target.value)}>
          {products.map((x) => (
            <option key={x.label} value={x.label}>{x.title}, {x.name} ({x.listPrice} test USDC)</option>
          ))}
        </select>
        {p && <span className={p.deliverableMatches ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}><i aria-hidden="true">{p.deliverableMatches ? "\u2713" : "\u2717"}</i>{p.deliverableMatches ? "File matches its ENS fingerprint" : "File differs from its ENS fingerprint"}</span>}
      </div>
    );
  }
  return (
    <div className="cs-products" role="radiogroup" aria-label="Product">
      {products.map((p) => (
        <button key={p.label} type="button" role="radio" aria-checked={p.label === value} className={p.label === value ? "cs-product cs-product-on" : "cs-product"} onClick={() => onChange(p.label)}>
          <span className="cs-product-title">{p.title}</span>
          <span className="cs-muted">List price {p.listPrice} test USDC</span>
          <span className={p.deliverableMatches ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}>
            <i aria-hidden="true">{p.deliverableMatches ? "\u2713" : "\u2717"}</i>
            {p.deliverableMatches ? "The file matches its fingerprint on ENS" : "The file differs from its fingerprint on ENS"}
          </span>
        </button>
      ))}
    </div>
  );
}

const firstLabel = (products: { label: string }[], wanted?: string | null) => (wanted && products.some((p) => p.label === wanted) ? wanted : products[0]?.label) ?? "";

export function BuyApp({ market, seller, dep, initialProduct, feeBps }: Props) {
  const products = market.seller?.products ?? [];
  const [label, setLabel] = useState(() => firstLabel(products, initialProduct));
  const product = products.find((p) => p.label === label) ?? null;
  const ok = !!(product && product.deliverable && product.deliverableMatches);
  return (
    <>
      <WalletHint />
      {products.length > 1 && <ProductPicker market={market} value={label} onChange={setLabel} />}
      {products.length === 0 && <p className="cs-muted">This shop lists no products.</p>}
      {product && !ok && <p className="cs-error">{product.title} cannot be bought safely: the file the seller offers differs from its fingerprint on ENS.</p>}
      {product && ok && (
        <div className="cs-buygrid">
          <section className="cs-board cs-board-flow" aria-label="Buy">
            <div className="cs-row-head">
              <h2 className="cs-section-title">Buy {product.title}</h2>
              <Link className="cs-link" href="/console/me">My purchases</Link>
            </div>
            <BuyFlow key={product.label} slot="buy" seller={seller} dep={dep} product={product} suggestions={[`Hi, what is your best price for ${product.title}?`, "Can you go lower?", "I accept that price."]} />
          </section>
          <section className="cs-board cs-board-flow" aria-label="Price protection">
            <h2 className="cs-section-title cs-mb">Price protection</h2>
            <PriceProtection key={product.label} dep={dep} seller={seller} product={product} feeBps={feeBps} />
          </section>
        </div>
      )}
    </>
  );
}

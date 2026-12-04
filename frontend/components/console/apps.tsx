"use client";
// Client root of the Buy page: shop and product choice, the product summary, the chat and the
// purchase steps from the connected wallet, and the finder fee section. The wallet comes from the
// console-wide provider.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MarketJson, MarketProduct } from "@/lib/levly/market";
import { BuyFlow, type Dep, type Seller } from "./buy";
import { LowestNow, PriceProtection, useBook, type BookView } from "./protection";
import { shortHex, WalletHint } from "./wallet";

/** Experiment editions of the demo report: hidden from the picker unless asked for in the URL. */
const EXPERIMENT = /^report-(off|on-unaware|on-aware)-\d+$/;

export type ShopInfo = {
  name: string;
  /** Link for the shop name: its shop page when hosted, else the market. */
  href: string;
  verified: boolean;
  /** Why the shop is not verified, in plain words. */
  verifiedText: string | null;
  problems: string[];
};

type Props = { market: MarketJson; seller: Seller; dep: Dep; initialProduct?: string | null; feeBps: number; shop: ShopInfo; shopPicker: React.ReactNode; details: React.ReactNode };

/** Shop dropdown fed by the Shops page data; opens the chosen shop on change. */
export function ShopPicker({ current, shops }: { current: string; shops: { value: string; label: string }[] }) {
  const router = useRouter();
  const list = shops.some((s) => s.value === current) ? shops : [{ value: current, label: current.includes(".") ? current : `${current}.levly.eth` }, ...shops];
  return (
    <form action="/console/buy" method="get" className="cs-buy-field">
      <label className="cs-buy-label" htmlFor="shop">Shop</label>
      <select
        id="shop"
        name="shop"
        className="cs-input"
        defaultValue={current}
        onChange={(e) => router.push(`/console/buy?shop=${encodeURIComponent(e.target.value)}`)}
      >
        {list.map((s) => (
          <option key={s.value} value={s.value}>{s.label}</option>
        ))}
      </select>
      <button type="submit" className="cs-sr">Open shop</button>
    </form>
  );
}

function productOptions(products: MarketProduct[], keep: string | null): MarketProduct[] {
  return products.filter((p) => !EXPERIMENT.test(p.label) || p.label === keep);
}

function ProductPicker({ products, value, onChange }: { products: MarketProduct[]; value: string; onChange: (v: string) => void }) {
  const count = (t: string) => products.filter((p) => p.title === t).length;
  return (
    <div className="cs-buy-field">
      <label className="cs-buy-label" htmlFor="product">Product</label>
      <select id="product" className="cs-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {products.map((x) => (
          <option key={x.label} value={x.label}>
            {count(x.title) > 1 ? `${x.title}, ${x.listPrice} test USDC${EXPERIMENT.test(x.label) ? ", test edition" : ""}` : x.title}
          </option>
        ))}
      </select>
    </div>
  );
}

const firstLabel = (products: { label: string }[], wanted?: string | null) => (wanted && products.some((p) => p.label === wanted) ? wanted : products[0]?.label) ?? "";

export function BuyApp({ market, seller, dep, initialProduct, feeBps, shop, shopPicker, details }: Props) {
  const all = market.seller?.products ?? [];
  const products = productOptions(all, initialProduct ?? null);
  const [label, setLabel] = useState(() => firstLabel(products, initialProduct));
  const product = products.find((p) => p.label === label) ?? null;
  const ok = !!(product && product.deliverable && product.deliverableMatches);

  return (
    <>
      <div className="cs-buy-pickers">
        {shopPicker}
        {products.length > 1 && <ProductPicker products={products} value={label} onChange={setLabel} />}
      </div>
      {products.length === 0 && <p className="cs-muted">This shop lists no products.</p>}
      {product ? <ProductArea key={product.label} product={product} seller={seller} dep={dep} feeBps={feeBps} shop={shop} details={details} ok={ok} /> : <WalletHint />}
    </>
  );
}

function ProductArea({ product, seller, dep, feeBps, shop, details, ok }: { product: MarketProduct; seller: Seller; dep: Dep; feeBps: number; shop: ShopInfo; details: React.ReactNode; ok: boolean }) {
  const view = useBook(dep, seller, product);
  return (
    <>
      <ProductCard product={product} dep={dep} shop={shop} details={details} ok={ok} view={view} />
      <WalletHint />
      {!ok && <p className="cs-error">{product.title} cannot be bought safely: the file the seller offers differs from its fingerprint on ENS.</p>}
      {ok && (
        <>
          <BuyFlow slot="buy" seller={seller} dep={dep} product={product} suggestions={[`Hi, what is your best price for ${product.title}?`, "Can you go lower?", "I accept that price."]} />
          <PriceProtection dep={dep} seller={seller} product={product} feeBps={feeBps} view={view} />
        </>
      )}
    </>
  );
}

function ProductCard({ product, dep, shop, details, ok, view }: { product: MarketProduct; dep: Dep; shop: ShopInfo; details: React.ReactNode; ok: boolean; view: BookView }) {
  const verified = shop.verified && ok;
  return (
    <section className="cs-buy-card" data-testid="shop-facts" aria-label="Product">
      <div className="cs-buy-card-main">
        <h2 className="cs-buy-card-title">{product.title}</h2>
        <p className="cs-buy-card-from">
          from <Link className="cs-link" href={shop.href}>{shop.name}</Link>
        </p>
        {product.summary && <p className="cs-buy-card-summary">{product.summary}</p>}
        <p className={verified ? "cs-check cs-check-ok cs-buy-verified" : "cs-check cs-check-bad cs-buy-verified"} data-testid="verified">
          <i aria-hidden="true">{verified ? "\u2713" : "\u2717"}</i>
          {verified ? `Verified on ENS: the seller and the file match ${shop.name}` : !ok ? "Not verified: the file differs from its fingerprint on ENS" : `Not verified: ${shop.verifiedText ?? "the ENS records do not match"}`}
        </p>
        {shop.problems.map((p) => (
          <p key={p} className="cs-bad">{p}</p>
        ))}
      </div>
      <dl className="cs-buy-prices">
        <div>
          <dt>List price</dt>
          <dd><b>{product.listPrice} test USDC</b></dd>
        </div>
        <div>
          <dt>Lowest price right now</dt>
          <dd><LowestNow dep={dep} view={view} /></dd>
        </div>
      </dl>
      <details className="cs-buy-details">
        <summary>Details</summary>
        <dl className="cs-buy-dl">
          {details}
          <div>
            <dt>File fingerprint</dt>
            <dd className="cs-mono" title={product.deliverable ?? undefined}>{shortHex(product.deliverable, 10, 6)}</dd>
          </div>
          <div>
            <dt>Product name</dt>
            <dd className="cs-mono">{product.name}</dd>
          </div>
        </dl>
      </details>
    </section>
  );
}

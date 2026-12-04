// Server parts of the Buy page: shop choice, the shop's facts and its setup note.
import Link from "next/link";
import type { MarketJson } from "@/lib/levly/market";
import type { MarketCard } from "@/lib/levly/shops";
import { agentPageUrl, ensAppUrl } from "@/lib/levly/ens-abi";
import { accountUrl, short } from "@/lib/levly/format";
import type { Dep, Seller } from "./buy";

/** Shop choice: a shop name, with the marketplace shops suggested. */
export function SellerForm({ action, name, shops }: { action: string; name: string; shops: string[] }) {
  const value = name.endsWith(".levly.eth") ? name.slice(0, -".levly.eth".length) : name;
  return (
    <form action={action} method="get" className="cs-seller-form cs-seller-inline">
      <label className="cs-k" htmlFor="shop">Shop</label>
      <div className="cs-suffix">
        <input id="shop" name="shop" className="cs-input" defaultValue={value} list="shop-names" spellCheck={false} autoComplete="off" />
        <span className="cs-suffix-text">.levly.eth</span>
        <datalist id="shop-names">
          {shops.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      <button type="submit" className="cs-btn">Open shop</button>
    </form>
  );
}

/** A plain note when a hosted shop is not open to buyers yet. */
export function ShopStatusNote({ label, status, liveAt }: { label: string | null; status: string | null; liveAt: number | null }) {
  if (!status || status === "live") return null;
  const text =
    status === "cooling"
      ? `This shop opens at ${liveAt ? new Date(liveAt * 1000).toISOString().slice(11, 16) + " UTC" : "the end of its cooling period"}. Buyer agents refuse a product record younger than the protection window.`
      : status === "failed"
        ? "This shop's setup failed, so it cannot sell."
        : "This shop is still being set up. It can sell once it is live.";
  return (
    <p className="cs-hint" role="status">
      {text} {label && <Link className="cs-link" href={`/console/shops/${label}`}>See the setup steps</Link>}
    </p>
  );
}

/** Returns the seller and deployment when every record the flow needs is present and consistent. */
export function readyParts(m: MarketJson): { seller: Seller; dep: Dep } | null {
  const s = m.seller;
  if (!s || !s.endpoint || !s.signer || !s.levly || !m.deployment || s.levlyMatches !== true) return null;
  return { seller: { name: s.name, endpoint: s.endpoint, signer: s.signer, levly: s.levly }, dep: m.deployment };
}

/** Owner, ENS name, ERC-8004 agent and the verification result, in one compact strip. */
export function ShopFacts({ m, card, agentId }: { m: MarketJson; card: MarketCard | null; agentId: string | null }) {
  const s = m.seller;
  const problems = [
    ...m.missing.map((x) => `${x} is not set`),
    ...(s?.error ? [s.error] : []),
    ...(s && s.levlyMatches === false ? ["this shop's ENS record names a different Levly contract"] : []),
  ];
  const verified = card ? card.ens.state === "verified" : !!(s && !s.error && s.levlyMatches && s.products.some((p) => p.deliverableMatches));
  return (
    <div className="cs-facts" data-testid="shop-facts">
      <span className={verified ? "cs-badge cs-badge-ok" : "cs-badge cs-badge-bad"} data-testid="verified">
        <i aria-hidden="true"></i>
        {verified ? "Verified on ENS" : card?.ens.text ?? "Not verified"}
      </span>
      <span className="cs-fact">
        <span className="cs-k">Name</span>
        {s ? <a className="cs-link cs-mono" href={ensAppUrl(s.name)} target="_blank" rel="noopener">{s.name}</a> : "n/a"}
      </span>
      <span className="cs-fact">
        <span className="cs-k">Owner</span>
        {card?.ownerWallet ? <a className="cs-link cs-mono" href={accountUrl(card.ownerWallet)} target="_blank" rel="noopener" title={card.ownerWallet}>{short(card.ownerWallet)}</a> : <span>Levly demo seller</span>}
      </span>
      <span className="cs-fact">
        <span className="cs-k">Signing key</span>
        {s?.signer ? <a className="cs-link cs-mono" href={accountUrl(s.signer)} target="_blank" rel="noopener" title={s.signer}>{short(s.signer)}</a> : "n/a"}
      </span>
      {agentId && (
        <span className="cs-fact">
          <span className="cs-k">Agent</span>
          <a className="cs-link cs-mono" href={agentPageUrl(agentId)} target="_blank" rel="noopener">#{agentId}</a>
        </span>
      )}
      {problems.map((p) => (
        <span key={p} className="cs-bad">{p}</span>
      ))}
    </div>
  );
}

/** Plain-words shop verification for the Buy page summary card. */
export function shopCheck(m: MarketJson, card: MarketCard | null): { verified: boolean; verifiedText: string | null; problems: string[] } {
  const s = m.seller;
  const problems = [
    ...m.missing.map((x) => `${x} is not set`),
    ...(s?.error ? [s.error] : []),
    ...(s && s.levlyMatches === false ? ["this shop's ENS record names a different Levly contract"] : []),
  ];
  const verified = card ? card.ens.state === "verified" : !!(s && !s.error && s.levlyMatches && s.products.some((p) => p.deliverableMatches));
  return { verified, verifiedText: verified ? null : card?.ens.text ?? null, problems };
}

/** The technical facts behind the Buy page's Details disclosure (rows of a <dl>). */
export function ShopDetails({ m, card, agentId }: { m: MarketJson; card: MarketCard | null; agentId: string | null }) {
  const s = m.seller;
  return (
    <>
      <div>
        <dt>ENS name</dt>
        <dd>{s ? <a className="cs-link cs-mono" href={ensAppUrl(s.name)} target="_blank" rel="noopener">{s.name}</a> : "n/a"}</dd>
      </div>
      <div>
        <dt>Owner</dt>
        <dd>{card?.ownerWallet ? <a className="cs-link cs-mono" href={accountUrl(card.ownerWallet)} target="_blank" rel="noopener" title={card.ownerWallet}>{short(card.ownerWallet)}</a> : "Levly demo seller"}</dd>
      </div>
      <div>
        <dt>Signing key</dt>
        <dd>{s?.signer ? <a className="cs-link cs-mono" href={accountUrl(s.signer)} target="_blank" rel="noopener" title={s.signer}>{short(s.signer)}</a> : "n/a"}</dd>
      </div>
      {agentId && (
        <div>
          <dt>Agent</dt>
          <dd><a className="cs-link cs-mono" href={agentPageUrl(agentId)} target="_blank" rel="noopener">#{agentId}</a></dd>
        </div>
      )}
    </>
  );
}

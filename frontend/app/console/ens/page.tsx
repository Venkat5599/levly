import { connection } from "next/server";
import { Addr, Badge, Board, ContextView, Disconnected, Empty, href, matches, MetricList, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard } from "@/components/console/ui";
import { loadEns } from "@/lib/levly/data";
import { sepoliaTxUrl, short, time } from "@/lib/levly/format";

const TABS = ["records", "products"] as const;
type Tab = (typeof TABS)[number];

export default async function EnsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(one(sp, "tab")) ? (one(sp, "tab") as Tab) : "records";
  const q = one(sp, "q");
  const data = await loadEns();
  const on = data.status.connected;
  const products = data.sellers.flatMap((s) => s.products.map((p) => ({ seller: s.name, ...p })));
  const stable = products.filter((p) => p.changedWithinWindow === false).length;
  const changed = products.filter((p) => p.changedWithinWindow === true).length;
  const missing = data.sellers.reduce((n, s) => n + (s.error ? 0 : [s.signer, s.levly, s.endpoint, s.context].filter((v) => !v).length), 0);
  const sellers = data.sellers.filter((s) => matches(q, s.name, s.signer, s.levly, s.endpoint, ...s.products.map((p) => p.name)));
  const rows = products.filter((p) => matches(q, p.seller, p.name, p.deliverable));
  const tHref = (k: Tab) => href("/console/ens", { tab: k === "records" ? undefined : k, q: q || undefined });

  return (
    <>
      <PageHead title="ENS" sub="Seller and product records on Sepolia for each seller name, and whether each product record stayed unchanged over the last protection window." meta={data} />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label="Products" value={on ? String(products.length) : "n/a"} chip={on ? { text: `${stable} stable`, up: stable > 0 } : undefined} />
          <ReportLink to="/console/ens?tab=products" label="See products" />
        </div>
        {on && (
          <MetricList
            rows={[
              { label: "Seller names", value: String(data.sellers.length) },
              { label: "Changed within the window", value: data.window ? String(changed) : "n/a" },
              { label: "Missing seller records", value: String(missing) },
              { label: "Freshness window", value: data.window ? (data.window % 60 === 0 ? `${data.window / 60} min` : `${data.window} s`) : "n/a" },
            ]}
          />
        )}
      </div>

      <SectionHead
        title="Records"
        active={tab}
        tabs={[
          { key: "records", label: "Seller records", href: tHref("records") },
          { key: "products", label: "Products", href: tHref("products") },
        ]}
      />
      <SearchBox action="/console/ens" q={q} keep={{ tab: tab === "records" ? undefined : tab }} placeholder="Search by name, address or deliverable" />

      <Board>
        {!on ? (
          <Disconnected meta={data} what="ENS records" />
        ) : data.sellers.length === 0 ? (
          <Empty>No sellers configured.</Empty>
        ) : tab === "records" ? (
          sellers.length === 0 ? (
            <Empty>{`No seller matches "${q}".`}</Empty>
          ) : (
            <div className="cs-sellers">
              {sellers.map((s) => (
                <article key={s.name} className="cs-seller">
                  <h3 className="cs-h3 cs-mono">{s.name}</h3>
                  {s.error ? (
                    <p className="cs-error">{s.error}</p>
                  ) : (
                    <div className="cs-kv">
                      <div title="ENS address record, coin type 60"><span className="cs-k">Quote signing key</span>{s.signer ? <Addr addr={s.signer} /> : <span className="cs-bad">missing</span>}</div>
                      <div title="ENS address record, coin type 2147483944 (Hedera, chain 296)">
                        <span className="cs-k">Levly contract on Hedera</span>
                        <span className="cs-inline">
                          {s.levly ? <Addr addr={s.levly} contract /> : <span className="cs-bad">missing</span>}
                          {s.levlyMatches === true && <Badge tone="ok">matches this deployment</Badge>}
                          {s.levlyMatches === false && <Badge tone="bad">differs from this deployment</Badge>}
                        </span>
                      </div>
                      <div title="ENS text record agent-endpoint[web]"><span className="cs-k">Agent endpoint</span>{s.endpoint ? <a className="cs-link cs-break" href={s.endpoint} target="_blank" rel="noopener">{s.endpoint.replace(/^https?:\/\//, "")}</a> : <span className="cs-bad">missing</span>}</div>
                      <div title="ENS text record agent-context"><span className="cs-k">Agent description</span>{s.context ? <ContextView value={s.context} /> : <span className="cs-bad">missing</span>}</div>
                      <div><span className="cs-k">Products listed</span><span>{s.products.length ? s.products.map((p) => p.name).join(", ") : "none"}{s.productsError ? <span className="cs-bad"> {s.productsError}</span> : null}</span></div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )
        ) : rows.length === 0 ? (
          <Empty>{q && products.length ? `No product matches "${q}".` : data.sellers.map((s) => s.productsError).filter(Boolean).join("; ") || "Neither the seller description in ENS nor the seller endpoint lists a product."}</Empty>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Deliverable fingerprint</th>
                  <th>Freshness{data.window ? ` (last ${data.window % 60 === 0 ? `${data.window / 60} min` : `${data.window} s`})` : ""}</th>
                  <th>Last change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.name}>
                    <td className="cs-mono">{p.name}</td>
                    <td className="cs-mono" title={p.deliverable ?? undefined}>{p.deliverable ? short(p.deliverable, 10, 6) : <span className="cs-bad">{p.error ?? "missing"}</span>}</td>
                    <td>
                      {p.changedWithinWindow === null ? (
                        <span className="cs-muted">{p.deliverable && p.error ? p.error : data.window ? "n/a" : "needs the deployment window"}</span>
                      ) : p.changedWithinWindow ? (
                        <Badge tone="bad">changed recently, buyers refuse it</Badge>
                      ) : (
                        <Badge tone="ok">unchanged</Badge>
                      )}
                    </td>
                    <td>
                      {p.lastChange ? (
                        <>
                          <div>{time(p.lastChange)}</div>
                          {p.lastChangeTx && <a className="cs-link cs-mono" href={sepoliaTxUrl(p.lastChangeTx)} target="_blank" rel="noopener">{short(p.lastChangeTx, 8, 6)}</a>}
                        </>
                      ) : (
                        <span className="cs-muted">none in window</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Board>
    </>
  );
}

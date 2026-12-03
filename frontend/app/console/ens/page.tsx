import { connection } from "next/server";
import { Addr, Disconnected, Empty, PageHead } from "@/components/console/ui";
import { loadEns } from "@/lib/levly/data";
import { sepoliaTxUrl, short, time } from "@/lib/levly/format";

export default async function EnsPage() {
  await connection();
  const data = await loadEns();
  return (
    <>
      <PageHead title="ENS" sub="Seller and product records on Sepolia for each ENS_SELLERS name, with deliverable freshness over the last window." meta={data} />
      {!data.status.connected ? (
        <Disconnected meta={data} what="ENS records" />
      ) : data.sellers.length === 0 ? (
        <Empty>No sellers configured.</Empty>
      ) : (
        data.sellers.map((s) => (
          <section key={s.name} className="cs-card">
            <h2 className="cs-h2 cs-mono">{s.name}</h2>
            {s.error ? (
              <p className="cs-error">{s.error}</p>
            ) : (
              <>
                <div className="cs-kv">
                  <div><span className="cs-k">addr(60), signing key</span>{s.signer ? <span className="cs-mono cs-break">{s.signer}</span> : <span className="cs-bad">missing</span>}</div>
                  <div>
                    <span className="cs-k">addr(2147483944), Levly on chain 296</span>
                    {s.levly ? <Addr addr={s.levly} contract /> : <span className="cs-bad">missing</span>}
                    {s.levlyMatches === true && <span className="cs-badge cs-badge-completed">matches deployment</span>}
                    {s.levlyMatches === false && <span className="cs-badge cs-badge-dropped">differs from deployment</span>}
                  </div>
                  <div><span className="cs-k">agent-endpoint[web]</span>{s.endpoint ? <span className="cs-mono cs-break">{s.endpoint}</span> : <span className="cs-bad">missing</span>}</div>
                  <div><span className="cs-k">agent-context</span>{s.context ? <code className="cs-code">{s.context}</code> : <span className="cs-bad">missing</span>}</div>
                </div>
                <h3 className="cs-h3">Products</h3>
                {s.products.length === 0 ? (
                  <Empty>agent-context lists no products.</Empty>
                ) : (
                  <div className="cs-table-wrap">
                    <table className="cs-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>levly.deliverable</th>
                          <th>Freshness{data.window ? ` (last ${data.window} s)` : ""}</th>
                          <th>Last change</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.products.map((p) => (
                          <tr key={p.name}>
                            <td className="cs-mono">{p.name}</td>
                            <td className="cs-mono" title={p.deliverable ?? undefined}>{p.deliverable ? short(p.deliverable, 10, 6) : <span className="cs-bad">{p.error ?? "missing"}</span>}</td>
                            <td>
                              {p.changedWithinWindow === null ? (
                                <span className="cs-muted">{data.window ? "n/a" : "needs the deployment window"}</span>
                              ) : p.changedWithinWindow ? (
                                <span className="cs-badge cs-badge-dropped">changed, buyers refuse</span>
                              ) : (
                                <span className="cs-badge cs-badge-completed">stable</span>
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
              </>
            )}
          </section>
        ))
      )}
    </>
  );
}

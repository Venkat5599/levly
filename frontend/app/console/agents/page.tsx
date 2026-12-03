import { connection } from "next/server";
import { Addr, DeploymentLine, Disconnected, Empty, PageHead } from "@/components/console/ui";
import { loadAgents } from "@/lib/levly/data";
import { amount } from "@/lib/levly/format";

export default async function AgentsPage() {
  await connection();
  const data = await loadAgents();
  return (
    <>
      <PageHead title="Agents" sub="Income and spend of each CONSOLE_AGENTS account, recomputed from Levly events and token transfers. Gas is excluded." meta={data} />
      {!data.status.connected ? (
        <Disconnected meta={data} what="Agent ledgers" />
      ) : (
        <>
          <DeploymentLine meta={data} />
          {data.invalid.length > 0 && (
            <p className="cs-error">Ignored CONSOLE_AGENTS entries (expected name:address): {data.invalid.join(", ")}</p>
          )}
          {!data.gateway && (
            <p className="cs-note cs-muted">Inference spend is counted as transfers to the inference gateway. Add a CONSOLE_AGENTS entry named gateway to include it.</p>
          )}
          <section className="cs-ledgers">
            {data.agents.length === 0 ? (
              <Empty>No agents configured.</Empty>
            ) : (
              data.agents.map((a) => (
                <article key={a.address} className="cs-card cs-ledger">
                  <header className="cs-ledger-head">
                    <div>
                      <h2 className="cs-h2">{a.name}</h2>
                      <Addr addr={a.address} />
                    </div>
                    <div className={a.net.startsWith("-") ? "cs-net cs-neg" : "cs-net cs-pos"}>
                      <span className="cs-k">Net</span>
                      {amount(a.net.replace(/^-/, "")) === "0" ? "0" : `${a.net.startsWith("-") ? "-" : "+"}${amount(a.net.replace(/^-/, ""))}`}
                    </div>
                  </header>
                  {a.error ? (
                    <p className="cs-error">{a.error}</p>
                  ) : (
                    <div className="cs-ledger-cols">
                      <div>
                        <div className="cs-ledger-title">Income</div>
                        <Row k="Released as seller" v={a.income.released} />
                        <Row k="Finder fees" v={a.income.finderFees} />
                        <Row k="Refunds received" v={a.income.refunds} />
                      </div>
                      <div>
                        <div className="cs-ledger-title">Spend</div>
                        <Row k="Purchases (fund)" v={a.spend.purchases} />
                        <Row k="Inference payments" v={a.spend.inference} />
                      </div>
                    </div>
                  )}
                </article>
              ))
            )}
          </section>
        </>
      )}
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="cs-row">
      <span className="cs-muted">{k}</span>
      <span className="cs-mono">{amount(v)}</span>
    </div>
  );
}

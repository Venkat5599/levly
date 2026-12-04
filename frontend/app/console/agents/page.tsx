import { connection } from "next/server";
import { Addr, Board, Disconnected, Empty, href, matches, MetricList, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard } from "@/components/console/ui";
import { loadAgents } from "@/lib/levly/data";
import { amount } from "@/lib/levly/format";
import type { LedgerJson } from "@/lib/levly/types";

const TABS = ["ledgers", "income", "spend"] as const;
type Tab = (typeof TABS)[number];

const big = (v: string) => BigInt(v || "0");
const signed = (v: bigint) => (v === 0n ? "0" : `${v < 0n ? "-" : "+"}${amount((v < 0n ? -v : v).toString())}`);
const incomeOf = (a: LedgerJson) => big(a.income.released) + big(a.income.finderFees) + big(a.income.refunds) + big(a.income.inferenceSales);
const spendOf = (a: LedgerJson) => big(a.spend.purchases) + big(a.spend.inference);

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(one(sp, "tab")) ? (one(sp, "tab") as Tab) : "ledgers";
  const q = one(sp, "q");
  const data = await loadAgents();
  const on = data.status.connected;
  const agents = data.agents.filter((a) => matches(q, a.name, a.address));
  const positive = data.agents.filter((a) => !a.error && big(a.net) > 0n).length;
  const income = data.agents.reduce((n, a) => n + incomeOf(a), 0n);
  const spend = data.agents.reduce((n, a) => n + spendOf(a), 0n);
  const tHref = (k: Tab) => href("/console/agents", { tab: k === "ledgers" ? undefined : k, q: q || undefined });

  return (
    <>
      <PageHead title="Agents" sub="Income and spend of each configured agent account, recomputed from Levly events and token transfers. Gas is excluded." meta={data} />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label="Agent ledgers" value={on ? String(data.agents.length) : "n/a"} chip={on ? { text: `${positive} net positive`, up: positive > 0 } : undefined} />
          <ReportLink to="/console/agents?tab=income" label="See income by agent" json="/api/levly/agents" />
        </div>
        {on && (
          <MetricList
            rows={[
              { label: "Income, all agents", value: amount(income.toString()) },
              { label: "Spend, all agents", value: amount(spend.toString()) },
              { label: "Net, all agents", value: signed(income - spend) },
              { label: "Inference gateway", value: data.gateway ? "configured" : "not configured" },
            ]}
          />
        )}
      </div>

      {data.invalid.length > 0 && <p className="cs-error">Ignored CONSOLE_AGENTS entries (expected name:address): {data.invalid.join(", ")}</p>}
      {on && !data.gateway && <p className="cs-note">Inference spend is counted as token transfers to the inference gateway, and the gateway counts them as inference sales. Add a CONSOLE_AGENTS entry named gateway to include it.</p>}

      <SectionHead
        title="Ledgers"
        active={tab}
        tabs={[
          { key: "ledgers", label: "Ledgers", href: tHref("ledgers") },
          { key: "income", label: "Income", href: tHref("income") },
          { key: "spend", label: "Spend", href: tHref("spend") },
        ]}
      />
      <SearchBox action="/console/agents" q={q} keep={{ tab: tab === "ledgers" ? undefined : tab }} placeholder="Search by name or address" />

      <Board>
        {!on ? (
          <Disconnected meta={data} what="Agent ledgers" />
        ) : agents.length === 0 ? (
          <Empty>{q && data.agents.length ? `No agent matches "${q}".` : "No agents configured."}</Empty>
        ) : tab === "ledgers" ? (
          <div className="cs-ledgers">
            {agents.map((a) => {
              const net = big(a.net);
              return (
                <article key={a.address} className="cs-ledger">
                  <header className="cs-ledger-head">
                    <div>
                      <h3 className="cs-h3">{a.name}</h3>
                      <Addr addr={a.address} />
                    </div>
                    <div className="cs-net">
                      <span className="cs-k">Net</span>
                      <span className={net > 0n ? "cs-chip cs-chip-up" : net < 0n ? "cs-chip cs-chip-neg" : "cs-chip"}>{signed(net)}</span>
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
                        <Row k="Inference sales" v={a.income.inferenceSales} />
                      </div>
                      <div>
                        <div className="cs-ledger-title">Spend</div>
                        <Row k="Purchases (fund)" v={a.spend.purchases} />
                        <Row k="Inference payments" v={a.spend.inference} />
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                {tab === "income" ? (
                  <tr>
                    <th>Agent</th>
                    <th>Address</th>
                    <th className="cs-num">Released as seller</th>
                    <th className="cs-num">Finder fees</th>
                    <th className="cs-num">Refunds received</th>
                    <th className="cs-num">Inference sales</th>
                    <th className="cs-num">Total</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Agent</th>
                    <th>Address</th>
                    <th className="cs-num">Purchases (fund)</th>
                    <th className="cs-num">Inference payments</th>
                    <th className="cs-num">Total</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {agents.map((a) =>
                  tab === "income" ? (
                    <tr key={a.address}>
                      <td>{a.name}</td>
                      <td><Addr addr={a.address} /></td>
                      <td className="cs-num">{amount(a.income.released)}</td>
                      <td className="cs-num">{amount(a.income.finderFees)}</td>
                      <td className="cs-num">{amount(a.income.refunds)}</td>
                      <td className="cs-num">{amount(a.income.inferenceSales)}</td>
                      <td className="cs-num"><b>{amount(incomeOf(a).toString())}</b></td>
                    </tr>
                  ) : (
                    <tr key={a.address}>
                      <td>{a.name}</td>
                      <td><Addr addr={a.address} /></td>
                      <td className="cs-num">{amount(a.spend.purchases)}</td>
                      <td className="cs-num">{amount(a.spend.inference)}</td>
                      <td className="cs-num"><b>{amount(spendOf(a).toString())}</b></td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </Board>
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

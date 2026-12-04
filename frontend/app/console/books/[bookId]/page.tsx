import { connection } from "next/server";
import { Addr, Badge, Board, Disconnected, Empty, href, matches, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard, statusTone, Tx } from "@/components/console/ui";
import { BookActionsApp } from "@/components/console/apps";
import { loadBook } from "@/lib/levly/data";
import { loadDeploymentView } from "@/lib/levly/market";
import type { EventJson } from "@/lib/levly/types";
import { amount, short, time } from "@/lib/levly/format";

const TABS = ["sales", "points", "events"] as const;
type Tab = (typeof TABS)[number];

export default async function BookPage({ params, searchParams }: { params: Promise<{ bookId: string }>; searchParams: Promise<Params> }) {
  await connection();
  const { bookId } = await params;
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(one(sp, "tab")) ? (one(sp, "tab") as Tab) : "sales";
  const q = one(sp, "q");
  const [data, dep] = await Promise.all([loadBook(bookId), loadDeploymentView()]);
  const due = data.sales.filter((s) => s.status === "Completed").map((s) => Number(s.releaseAt));
  const dueAt = due.length ? Math.min(...due) : null;
  const proof = proofRows(data.events);
  const base = `/console/books/${data.bookId}`;
  const on = data.status.connected;
  const live = data.sales.filter((s) => s.live).length;

  const sales = data.sales.filter((s) => matches(q, s.jobId, s.buyer, s.status));
  const points = data.points.filter((p) => matches(q, p.finder, p.price));
  const events = data.events.filter((e) => matches(q, e.name, e.txHash, ...e.fields.map((f) => f[1])));
  const tHref = (k: Tab) => href(base, { tab: k === "sales" ? undefined : k, q: q || undefined });
  const placeholder = { sales: "Search by job, buyer or status", points: "Search by finder or price", events: "Search by event, transaction or value" }[tab];

  return (
    <>
      <PageHead title={`Book ${short(data.bookId, 10, 6)}`} sub="Sales, price points and the event timeline of one seller key and one deliverable." meta={data} back={{ href: "/console", label: "All books" }} />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label="Sales" value={on ? String(data.sales.length) : "n/a"} chip={on ? { text: `${live} live`, up: live > 0 } : undefined} />
          <ReportLink to="#proof" label="See proof" json={`/api/levly/books/${data.bookId}`} />
        </div>
        <div className="cs-metrics">
          <div className="cs-metric"><span>Book id</span><b className="cs-mono cs-break">{data.bookId}</b></div>
          <div className="cs-metric"><span>Seller key</span>{data.seller ? <Addr addr={data.seller} /> : <b className="cs-muted">n/a</b>}</div>
          <div className="cs-metric"><span>Deliverable (sha256)</span><b className="cs-mono cs-break">{data.deliverable ?? "no sale yet"}</b></div>
          <div className="cs-metric"><span>Price points</span><b>{on ? data.points.length : "n/a"}</b></div>
          <div className="cs-metric"><span>Events</span><b>{on ? data.events.length : "n/a"}</b></div>
        </div>
      </div>

      <section className="cs-proofpanel" id="proof" data-testid="proof-panel">
        <h2 className="cs-section-title">Proof</h2>
        <p className="cs-note">Every refund this book has paid, from the Refunded logs, with the levelling and finder accrual logged in the same transaction.</p>
        <Board>
          {!on ? (
            <Disconnected meta={data} what="Refunds" />
          ) : proof.length === 0 ? (
            <Empty>No refund has been paid in this book yet.</Empty>
          ) : (
            <div className="cs-table-wrap">
              <table className="cs-table">
                <thead>
                  <tr>
                    <th>Sale</th>
                    <th>Recipient</th>
                    <th className="cs-num">Refunded</th>
                    <th className="cs-num">Levelled to</th>
                    <th>Finder</th>
                    <th className="cs-num">Finder accrual</th>
                    <th>Time</th>
                    <th>Transaction</th>
                  </tr>
                </thead>
                <tbody>
                  {proof.map((r, i) => (
                    <tr key={`${r.txHash}-${i}`}>
                      <td className="cs-mono">#{r.jobId}</td>
                      <td><Addr addr={r.buyer} /></td>
                      <td className="cs-num"><span className="cs-chip cs-chip-up">+{amount(r.amount)}</span></td>
                      <td className="cs-num">{r.levelledTo ? amount(r.levelledTo) : <span className="cs-muted">at settle</span>}</td>
                      <td>{r.finder ? <Addr addr={r.finder} /> : <span className="cs-muted">{r.levelledTo ? "none (seller's own quote)" : "n/a"}</span>}</td>
                      <td className="cs-num">{r.accrued ? amount(r.accrued) : "0"}</td>
                      <td>{time(r.timestamp)}</td>
                      <td><Tx hash={r.txHash} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Board>
      </section>

      {dep && on && (
        <section>
          <h2 className="cs-section-title">Actions</h2>
          <div className="cs-board cs-board-flow">
            <BookActionsApp dep={dep} bookId={data.bookId} dueAt={dueAt} />
          </div>
        </section>
      )}

      <SectionHead
        title="Book activity"
        active={tab}
        tabs={[
          { key: "sales", label: "Sales", href: tHref("sales") },
          { key: "points", label: "Points", href: tHref("points") },
          { key: "events", label: "Events", href: tHref("events") },
        ]}
      />
      <SearchBox action={base} q={q} keep={{ tab: tab === "sales" ? undefined : tab }} placeholder={placeholder} />

      <Board>
        {!on ? (
          <Disconnected meta={data} what="This book" />
        ) : tab === "sales" ? (
          sales.length === 0 ? (
            <Empty>{q && data.sales.length ? `No sale matches "${q}".` : "No sale has been funded in this book."}</Empty>
          ) : (
            <div className="cs-table-wrap">
              <table className="cs-table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Buyer</th>
                    <th className="cs-num">Price</th>
                    <th className="cs-num">Floor</th>
                    <th className="cs-num">Refunded</th>
                    <th className="cs-num">Finder fees</th>
                    <th>Status</th>
                    <th>Paid at</th>
                    <th>Release at</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((s) => (
                    <tr key={s.jobId}>
                      <td className="cs-mono">#{s.jobId}</td>
                      <td><Addr addr={s.buyer} /></td>
                      <td className="cs-num">{amount(s.price)}</td>
                      <td className="cs-num">{amount(s.floor)}</td>
                      <td className="cs-num">{s.refunded === "0" ? "0" : <span className="cs-chip cs-chip-up">+{amount(s.refunded)}</span>}</td>
                      <td className="cs-num" title={s.finders.map((f) => `${f.finder}: ${amount(f.amount)}`).join("\n") || undefined}>
                        {s.status === "Released" ? <>{amount(s.feesPaid)} <span className="cs-muted">paid</span></> : s.accrued === "0" ? "0" : <>{amount(s.accrued)} <span className="cs-muted">accrued</span></>}
                      </td>
                      <td><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                      <td>{time(s.paidAt)}</td>
                      <td>{time(s.releaseAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "points" ? (
          <>
            <p className="cs-note">Signed prices the book still holds. A point with a finder came from a posted quote; its finder accrues a fee on the refunds it causes, paid at release from the seller&apos;s share.</p>
            {points.length === 0 ? (
              <Empty>{q && data.points.length ? `No price point matches "${q}".` : "The book holds no price points."}</Empty>
            ) : (
              <div className="cs-table-wrap">
                <table className="cs-table">
                  <thead>
                    <tr>
                      <th className="cs-num">Price</th>
                      <th>Valid from</th>
                      <th>Valid until</th>
                      <th>Finder</th>
                    </tr>
                  </thead>
                  <tbody>
                    {points.map((p, i) => (
                      <tr key={i}>
                        <td className="cs-num">{amount(p.price)}</td>
                        <td>{time(p.validFrom)}</td>
                        <td>{time(p.validUntil)}</td>
                        <td>{p.finder ? <Addr addr={p.finder} /> : <span className="cs-muted">used in a sale</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : events.length === 0 ? (
          <Empty>{q && data.events.length ? `No event matches "${q}".` : "No events for this book."}</Empty>
        ) : (
          <ol className="cs-timeline">
            {events.map((e, i) => (
              <li key={`${e.txHash}-${i}`} className="cs-event">
                <span className={`cs-event-dot cs-ev-${e.name}`} aria-hidden="true"></span>
                <div className="cs-event-body">
                  <div className="cs-event-head">
                    <b>{e.name}</b>
                    <span className="cs-muted">{time(e.timestamp)}</span>
                    <Tx hash={e.txHash} />
                  </div>
                  <div className="cs-event-fields">
                    {e.fields.map(([k, v, kind]) => (
                      <span key={k} className="cs-field">
                        <span className="cs-k">{k}</span>
                        {kind === "amount" ? <span className="cs-mono">{amount(v)}</span> : kind === "address" ? <Addr addr={v} /> : kind === "time" ? <span className="cs-mono">{time(v)}</span> : <span className="cs-mono">{v}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Board>
    </>
  );
}

type ProofRow = { jobId: string; buyer: string; amount: string; timestamp: string; txHash: string; levelledTo: string | null; finder: string | null; accrued: string | null };

/** One row per Refunded event, joined with the PriceLevelled and FinderAccrued logs of the same transaction. */
function proofRows(events: EventJson[]): ProofRow[] {
  const f = (e: EventJson, k: string) => e.fields.find((x) => x[0] === k)?.[1] ?? null;
  return events
    .filter((e) => e.name === "Refunded")
    .map((e) => {
      const same = events.filter((x) => x.txHash === e.txHash);
      const lev = same.find((x) => x.name === "PriceLevelled");
      const jobId = f(e, "jobId") ?? "";
      const acc = same.find((x) => x.name === "FinderAccrued" && f(x, "jobId") === jobId);
      return {
        jobId,
        buyer: f(e, "buyer") ?? "",
        amount: f(e, "amount") ?? "0",
        timestamp: e.timestamp,
        txHash: e.txHash,
        levelledTo: lev ? f(lev, "price") : null,
        finder: acc ? f(acc, "finder") : lev && !/^0x0{40}$/i.test(f(lev, "finder") ?? "") ? f(lev, "finder") : null,
        accrued: acc ? f(acc, "amount") : null,
      };
    });
}

import Link from "next/link";
import { connection } from "next/server";
import { Addr, DeploymentLine, Disconnected, Empty, PageHead, Tx } from "@/components/console/ui";
import { loadBook } from "@/lib/levly/data";
import { amount, short, time } from "@/lib/levly/format";

export default async function BookPage({ params }: { params: Promise<{ bookId: string }> }) {
  await connection();
  const { bookId } = await params;
  const data = await loadBook(bookId);
  return (
    <>
      <Link href="/console" className="cs-back">All books</Link>
      <PageHead title={`Book ${short(data.bookId, 10, 6)}`} sub="Sales, price points and the event timeline of one seller key and one deliverable." meta={data} />
      {!data.status.connected ? (
        <Disconnected meta={data} what="This book" />
      ) : (
        <>
          <DeploymentLine meta={data} />
          <section className="cs-card cs-kv">
            <div><span className="cs-k">Book id</span><span className="cs-mono cs-break">{data.bookId}</span></div>
            <div><span className="cs-k">Seller key</span>{data.seller ? <Addr addr={data.seller} /> : <span className="cs-muted">n/a</span>}</div>
            <div><span className="cs-k">Deliverable (sha256)</span><span className="cs-mono cs-break">{data.deliverable ?? "no sale yet"}</span></div>
          </section>

          <section className="cs-card">
            <h2 className="cs-h2">Sales</h2>
            {data.sales.length === 0 ? (
              <Empty>No sale has been funded in this book.</Empty>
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
                    {data.sales.map((s) => (
                      <tr key={s.jobId}>
                        <td className="cs-mono">#{s.jobId}</td>
                        <td><Addr addr={s.buyer} /></td>
                        <td className="cs-num">{amount(s.price)}</td>
                        <td className="cs-num">{amount(s.floor)}</td>
                        <td className="cs-num cs-pos">{s.refunded === "0" ? "0" : `+${amount(s.refunded)}`}</td>
                        <td className="cs-num">{amount(s.feesPaid)}</td>
                        <td><span className={`cs-badge cs-badge-${s.status.toLowerCase()}`}>{s.status}</span></td>
                        <td>{time(s.paidAt)}</td>
                        <td>{time(s.releaseAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="cs-card">
            <h2 className="cs-h2">Price points</h2>
            <p className="cs-muted cs-note">Signed prices the book still holds. A point with a finder came from a posted quote; its finder accrues a fee on the refunds it causes, paid at release from the seller&apos;s share.</p>
            {data.points.length === 0 ? (
              <Empty>The book holds no price points.</Empty>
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
                    {data.points.map((p, i) => (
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
          </section>

          <section className="cs-card">
            <h2 className="cs-h2">Event timeline</h2>
            {data.events.length === 0 ? (
              <Empty>No events for this book.</Empty>
            ) : (
              <ol className="cs-timeline">
                {data.events.map((e, i) => (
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
          </section>
        </>
      )}
    </>
  );
}

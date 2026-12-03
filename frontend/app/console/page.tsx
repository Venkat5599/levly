import Link from "next/link";
import { connection } from "next/server";
import { Addr, DeploymentLine, Disconnected, Empty, PageHead, Stat, Tx } from "@/components/console/ui";
import { loadBooks } from "@/lib/levly/data";
import { amount, short, time } from "@/lib/levly/format";

export default async function ConsoleHome() {
  await connection();
  const data = await loadBooks();
  const t = data.totals;
  return (
    <>
      <PageHead title="Books" sub="Every seller key and deliverable that Levly has seen, read from the mirror node and the getBook view." meta={data} />
      {!data.status.connected || !t ? (
        <Disconnected meta={data} what="Books and sales" />
      ) : (
        <>
          <DeploymentLine meta={data} />
          <section className="cs-stats">
            <Stat label="Books" value={String(t.books)} />
            <Stat label="Live sales" value={String(t.liveSales)} />
            <Stat label="Refunded to buyers" value={amount(t.refunds)} unit="tokens" />
            <Stat label="Finder fees paid" value={amount(t.finderFees)} unit="tokens" />
            <Stat label="Released to sellers" value={amount(t.released)} unit="tokens" />
          </section>
          <section className="cs-card">
            <h2 className="cs-h2">Books</h2>
            {data.books.length === 0 ? (
              <Empty>No Levly events on chain yet. Books appear here after the first quote is recorded.</Empty>
            ) : (
              <div className="cs-table-wrap">
                <table className="cs-table">
                  <thead>
                    <tr>
                      <th>Book</th>
                      <th>Seller</th>
                      <th>Deliverable</th>
                      <th className="cs-num">Live sales</th>
                      <th className="cs-num">Lowest floor</th>
                      <th>Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.books.map((b) => (
                      <tr key={b.bookId}>
                        <td>
                          <Link className="cs-link cs-mono" href={`/console/books/${b.bookId}`} title={b.bookId}>
                            {short(b.bookId, 10, 6)}
                          </Link>
                        </td>
                        <td><Addr addr={b.seller} /></td>
                        <td className="cs-mono" title={b.deliverable ?? undefined}>{b.deliverable ? short(b.deliverable, 10, 6) : <span className="cs-muted">no sale yet</span>}</td>
                        <td className="cs-num">{b.liveSales}</td>
                        <td className="cs-num">{b.lowestFloor ? amount(b.lowestFloor) : <span className="cs-muted">n/a</span>}</td>
                        <td>
                          <div>{time(b.lastActivity)}</div>
                          <Tx hash={b.lastTx} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

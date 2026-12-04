import Link from "next/link";
import { connection } from "next/server";
import { Addr, Board, Disconnected, Empty, href, matches, MetricList, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard, Tx } from "@/components/console/ui";
import { loadBooks } from "@/lib/levly/data";
import { amount, short, time } from "@/lib/levly/format";

const METRICS = ["books", "live", "refunds", "fees", "released"] as const;
type Metric = (typeof METRICS)[number];
const TABS = ["books", "live", "activity"] as const;
type Tab = (typeof TABS)[number];

export default async function ConsoleHome({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const metric: Metric = (METRICS as readonly string[]).includes(one(sp, "metric")) ? (one(sp, "metric") as Metric) : "books";
  const tab: Tab = (TABS as readonly string[]).includes(one(sp, "tab")) ? (one(sp, "tab") as Tab) : "books";
  const q = one(sp, "q");
  const data = await loadBooks();
  const t = data.status.connected ? data.totals : null;

  const keep = { metric: metric === "books" ? undefined : metric, tab: tab === "books" ? undefined : tab };
  const pos = (raw: string) => raw !== "0";
  const booksWithLive = data.books.filter((b) => b.liveSales > 0).length;
  const stat = !t
    ? { label: "Books", value: "n/a", chip: undefined as { text: string; up: boolean } | undefined, unit: undefined as string | undefined }
    : {
        books: { label: "Books", value: String(t.books), unit: undefined, chip: { text: `${t.liveSales} live sales`, up: t.liveSales > 0 } },
        live: { label: "Live sales", value: String(t.liveSales), unit: undefined, chip: { text: `in ${booksWithLive} ${booksWithLive === 1 ? "book" : "books"}`, up: t.liveSales > 0 } },
        refunds: { label: "Refunded to buyers", value: amount(t.refunds), unit: "tokens", chip: { text: "to buyers", up: pos(t.refunds) } },
        fees: { label: "Finder fees paid", value: amount(t.finderFees), unit: "tokens", chip: { text: "to finders", up: pos(t.finderFees) } },
        released: { label: "Released to sellers", value: amount(t.released), unit: "tokens", chip: { text: "to sellers", up: pos(t.released) } },
      }[metric];

  const rows = data.books
    .filter((b) => (tab === "live" ? b.liveSales > 0 : true))
    .filter((b) => matches(q, b.bookId, b.seller, b.deliverable));
  const mHref = (m: Metric) => href("/console", { metric: m === "books" ? undefined : m, tab: keep.tab, q: q || undefined });
  const tHref = (k: Tab) => href("/console", { metric: keep.metric, tab: k === "books" ? undefined : k, q: q || undefined });

  return (
    <>
      <PageHead title="Books" sub="Every seller key and deliverable Levly has seen, read from the mirror node and the getBook view." meta={data} />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label={stat.label} value={stat.value} unit={stat.unit} chip={stat.chip} />
          <ReportLink to="/api/levly/books" />
        </div>
        {t && (
          <MetricList
            rows={[
              { label: "Books", value: String(t.books), href: mHref("books"), on: metric === "books" },
              { label: "Live sales", value: String(t.liveSales), href: mHref("live"), on: metric === "live" },
              { label: "Refunded to buyers", value: amount(t.refunds), href: mHref("refunds"), on: metric === "refunds" },
              { label: "Finder fees paid", value: amount(t.finderFees), href: mHref("fees"), on: metric === "fees" },
              { label: "Released to sellers", value: amount(t.released), href: mHref("released"), on: metric === "released" },
            ]}
          />
        )}
      </div>

      <SectionHead
        title={tab === "activity" ? "Events" : "Books"}
        active={tab}
        tabs={[
          { key: "books", label: "All books", href: tHref("books") },
          { key: "live", label: "Live sales", href: tHref("live") },
          { key: "activity", label: "Events", href: tHref("activity") },
        ]}
      />
      <SearchBox action="/console" q={q} keep={keep} placeholder="Search by book, seller or deliverable" />

      <Board>
        {!t ? (
          <Disconnected meta={data} what="Books and sales" />
        ) : data.books.length === 0 ? (
          <Empty>No Levly events on chain yet. Books appear here after the first quote is recorded.</Empty>
        ) : rows.length === 0 ? (
          <Empty>{q ? `No book matches "${q}".` : "No book has a live sale right now."}</Empty>
        ) : tab === "activity" ? (
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>Last event</th>
                  <th>Transaction</th>
                  <th>Book</th>
                  <th>Seller</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].sort((a, b) => Number.parseFloat(b.lastActivity ?? "0") - Number.parseFloat(a.lastActivity ?? "0")).map((b) => (
                  <tr key={b.bookId}>
                    <td>{time(b.lastActivity)}</td>
                    <td><Tx hash={b.lastTx} /></td>
                    <td><Link className="cs-link cs-mono" href={`/console/books/${b.bookId}?tab=events`} title={b.bookId}>{short(b.bookId, 10, 6)}</Link></td>
                    <td><Addr addr={b.seller} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                {rows.map((b) => (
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
      </Board>
    </>
  );
}

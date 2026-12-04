import Link from "next/link";
import { connection } from "next/server";
import { Addr, Board, Disconnected, Empty, href, matches, MetricList, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard, Tx } from "@/components/console/ui";
import { type FeedJson, loadBooks, loadFeed } from "@/lib/levly/data";
import { amount, eventLabel, fieldLabel, short, time } from "@/lib/levly/format";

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
  const [data, feed] = await Promise.all([loadBooks(), loadFeed()]);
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
        fees: { label: "Finder fees accrued", value: amount(t.finderAccrued), unit: "tokens", chip: { text: `${amount(t.finderFees)} paid so far`, up: pos(t.finderFees) } },
        released: { label: "Released to sellers", value: amount(t.released), unit: "tokens", chip: { text: "to sellers", up: pos(t.released) } },
      }[metric];

  const view = EVENT_VIEWS[metric as keyof typeof EVENT_VIEWS] ?? (tab === "activity" ? EVENT_VIEWS.activity : null);
  const rows = data.books
    .filter((b) => (tab === "live" || metric === "live" ? b.liveSales > 0 : true))
    .filter((b) => matches(q, b.bookId, b.seller, b.deliverable));
  const mHref = (m: Metric) => href("/console", { metric: m === "books" ? undefined : m, tab: keep.tab, q: q || undefined });
  const tHref = (k: Tab) => href("/console", { metric: keep.metric, tab: k === "books" ? undefined : k, q: q || undefined });

  return (
    <>
      <PageHead title="Books" sub="Every seller and deliverable Levly has seen, read live from the Hedera mirror node and the Levly contract." meta={data} />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label={stat.label} value={stat.value} unit={stat.unit} chip={stat.chip} />
          <ReportLink to="/console?tab=activity" label="See all events" />
        </div>
        {t && (
          <MetricList
            rows={[
              { label: "Books", value: String(t.books), href: mHref("books"), on: metric === "books" },
              { label: "Live sales", value: String(t.liveSales), href: mHref("live"), on: metric === "live" },
              { label: "Refunded to buyers", value: amount(t.refunds), href: mHref("refunds"), on: metric === "refunds" },
              { label: "Finder fees accrued / paid", value: `${amount(t.finderAccrued)} / ${amount(t.finderFees)}`, href: mHref("fees"), on: metric === "fees" },
              { label: "Released to sellers", value: amount(t.released), href: mHref("released"), on: metric === "released" },
            ]}
          />
        )}
      </div>

      <SectionHead
        title={view ? view.title : metric === "live" || tab === "live" ? "Books with live sales" : "Books"}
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
        ) : view ? (
          <EventTable feed={feed} names={view.names} q={q} empty={view.empty} />
        ) : rows.length === 0 ? (
          <Empty>{q ? `No book matches "${q}".` : "No book has a live sale right now."}</Empty>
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

const EVENT_VIEWS = {
  refunds: { title: "Refunds", names: ["Refunded"], empty: "No refund has been paid yet." },
  fees: { title: "Finder fees", names: ["FinderAccrued", "FinderPaid"], empty: "No finder fee has accrued yet." },
  released: { title: "Releases", names: ["Released"], empty: "No sale has been released yet." },
  activity: { title: "Events", names: null, empty: "No events yet." },
} as const;

const AMOUNT_FIELDS = new Set(["price", "amount", "floor"]);
const ADDRESS_FIELDS = new Set(["seller", "buyer", "finder", "account"]);
const TIME_FIELDS = new Set(["paidAt", "releaseAt", "issuedAt", "expiresAt", "at"]);

/** Decoded Levly events, newest first, optionally restricted to some event names. */
function EventTable({ feed, names, q, empty }: { feed: FeedJson; names: readonly string[] | null; q: string; empty: string }) {
  if (!feed.status.connected) return <Disconnected meta={feed} what="Events" />;
  const list = feed.events.filter((e) => !names || names.includes(e.name)).filter((e) => matches(q, e.name, eventLabel(e.name), e.txHash, e.bookId, ...e.fields.map((f) => f[1])));
  if (list.length === 0) return <Empty>{q ? `No event matches "${q}".` : empty}</Empty>;
  return (
    <div className="cs-table-wrap">
      <table className="cs-table" data-testid="event-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Event</th>
            <th>Details</th>
            <th>Book</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {list.map((e, i) => (
            <tr key={`${e.txHash}-${i}`}>
              <td>{time(e.timestamp)}</td>
              <td><b>{eventLabel(e.name)}</b></td>
              <td className="cs-cell-wrap">
                <span className="cs-event-fields">
                  {e.fields.map(([k, v]) => (
                    <span key={k} className="cs-field">
                      <span className="cs-k">{fieldLabel(k)}</span>
                      {AMOUNT_FIELDS.has(k) ? <b className="cs-mono">{amount(v)}</b> : ADDRESS_FIELDS.has(k) ? <Addr addr={v} /> : TIME_FIELDS.has(k) ? <span className="cs-mono">{time(v)}</span> : <span className="cs-mono">{v.length > 24 ? short(v, 8, 6) : v}</span>}
                    </span>
                  ))}
                </span>
              </td>
              <td>{e.bookId ? <Link className="cs-link cs-mono" href={`/console/books/${e.bookId}`} title={e.bookId}>{short(e.bookId, 8, 4)}</Link> : <span className="cs-muted">n/a</span>}</td>
              <td><Tx hash={e.txHash} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

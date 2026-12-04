import Link from "next/link";
import { connection } from "next/server";
import { Board, Disconnected, Empty, href, matches, MetricList, one, type Params, PageHead, SearchBox, StatCard, Tx } from "@/components/console/ui";
import { ReleaseButton } from "@/components/console/actions";
import { BookActions, EarnFees, MyRefunds, Until } from "@/components/console/views";
import { loadBooks } from "@/lib/levly/data";
import { amount, short, time, txUrl } from "@/lib/levly/format";
import { bookShops, buyHref, levlyFeatures, loadLiveBooks, loadSentences, type DueBook, type Sentence } from "@/lib/levly/insights";
import { loadDeploymentView } from "@/lib/levly/market";

const METRICS = ["books", "live", "refunds", "fees", "released"] as const;
type Metric = (typeof METRICS)[number];

const HEAD: Record<Metric | "activity", { title: string; sub: string }> = {
  books: { title: "Books", sub: "Every product that has sold on Levly, read live from Hedera. Buy it, post a lower price for it, or release its payouts." },
  live: { title: "Live sales", sub: "Sales still inside their protection window or waiting to be paid out. Anyone can release a sale once its time has passed." },
  refunds: { title: "Refunds", sub: "Refunds paid to your wallet, and the action that triggers refunds for everyone: posting a lower signed price." },
  fees: { title: "Finder fees", sub: "Post a lower signed price and earn a share of the refunds it causes." },
  released: { title: "Released", sub: "Payouts to sellers and finders. Release the ones that are due." },
  activity: { title: "Events", sub: "Everything that happened on Levly, in plain words, with the transaction of each. Release the payouts that are due." },
};

export default async function ConsoleHome({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const metric: Metric = (METRICS as readonly string[]).includes(one(sp, "metric")) ? (one(sp, "metric") as Metric) : "books";
  const view = one(sp, "tab") === "activity" && metric === "books" ? "activity" : metric;
  const q = one(sp, "q");
  const [data, dep, f] = await Promise.all([loadBooks(), loadDeploymentView(), levlyFeatures()]);
  const t = data.status.connected ? data.totals : null;
  const tip = f.keeperTipBps > 0 ? { bps: f.keeperTipBps, delay: f.keeperDelay } : null;
  const feeBps = f.finderFeeBps || dep?.finderFeeBps || 0;
  const mHref = (m: Metric) => href("/console", { metric: m === "books" ? undefined : m });

  const stat = !t
    ? { label: HEAD[view].title, value: "n/a", unit: undefined as string | undefined }
    : {
        books: { label: "Books", value: String(t.books), unit: undefined },
        live: { label: "Live sales", value: String(t.liveSales), unit: undefined },
        refunds: { label: "Refunded to buyers", value: amount(t.refunds), unit: "test USDC" },
        fees: { label: "Finder fees paid", value: amount(t.finderFees), unit: "test USDC" },
        released: { label: "Released to sellers", value: amount(t.released), unit: "test USDC" },
        activity: { label: "Released to sellers", value: amount(t.released), unit: "test USDC" },
      }[view];

  return (
    <>
      <PageHead title={HEAD[view].title} sub={HEAD[view].sub} />
      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label={stat.label} value={stat.value} unit={stat.unit} />
        </div>
        {t && (
          <MetricList
            rows={[
              { label: "Books", value: String(t.books), href: mHref("books"), on: view === "books" },
              { label: "Live sales", value: String(t.liveSales), href: mHref("live"), on: view === "live" },
              { label: "Refunded to buyers", value: `${amount(t.refunds)} test USDC`, href: mHref("refunds"), on: view === "refunds" },
              { label: "Finder fees earned / paid", value: `${amount(t.finderAccrued)} / ${amount(t.finderFees)}`, href: mHref("fees"), on: view === "fees" },
              { label: "Released to sellers", value: `${amount(t.released)} test USDC`, href: mHref("released"), on: view === "released" },
            ]}
          />
        )}
      </div>

      {!dep ? (
        <Board><Disconnected meta={data} what="Books and sales" /></Board>
      ) : view === "refunds" ? (
        <MyRefunds dep={dep} feeBps={feeBps} />
      ) : view === "fees" ? (
        <EarnFees dep={dep} feeBps={feeBps} />
      ) : view === "live" ? (
        <LiveSales dep={dep} tip={tip} />
      ) : view === "released" || view === "activity" ? (
        <Feed dep={dep} tip={tip} names={view === "released" ? ["Released", "FinderPaid", "KeeperPaid", "ReleaseScheduled"] : undefined} q={q} view={view} />
      ) : (
        <BooksTable q={q} dep={dep} tip={tip} feeBps={feeBps} meta={data} />
      )}
    </>
  );
}

async function BooksTable({ q, dep, tip, feeBps, meta }: { q: string; dep: NonNullable<Awaited<ReturnType<typeof loadDeploymentView>>>; tip: { bps: number; delay: number } | null; feeBps: number; meta: Awaited<ReturnType<typeof loadBooks>> }) {
  const [shops, live] = await Promise.all([bookShops(), loadLiveBooks()]);
  const due = new Map(live.books.map((b) => [b.bookId.toLowerCase(), b]));
  const rows = meta.books.filter((b) => matches(q, b.bookId, b.seller, shops[b.bookId]?.ensName, shops[b.bookId]?.title));
  return (
    <>
      <SearchBox action="/console" q={q} placeholder="Search by shop or product" />
      <Board>
        {!meta.status.connected ? (
          <Disconnected meta={meta} what="Books" />
        ) : meta.books.length === 0 ? (
          <Empty>Nothing has sold yet. <Link className="cs-link" href="/console/market">Buy the first thing.</Link></Empty>
        ) : rows.length === 0 ? (
          <Empty>No book matches &quot;{q}&quot;.</Empty>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table cs-table-stack" data-testid="books-table">
              <thead>
                <tr>
                  <th>Shop and product</th>
                  <th className="cs-num">Live sales</th>
                  <th className="cs-num">Lowest price now</th>
                  <th>Last activity</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => {
                  const s = shops[b.bookId];
                  const d = due.get(b.bookId.toLowerCase());
                  return (
                    <tr key={b.bookId}>
                      <td className="cs-cell-wrap">
                        {s ? <Link className="cs-link cs-mono" href={buyHref(s)}>{s.ensName}</Link> : <span className="cs-mono" title={b.seller ?? undefined}>seller {short(b.seller)}</span>}
                        <div className="cs-muted">{s?.title ?? "a product no longer listed"}</div>
                      </td>
                      <td className="cs-num" data-k="Live sales">{b.liveSales}</td>
                      <td className="cs-num" data-k="Lowest price now">{b.lowestFloor ? `${amount(b.lowestFloor)} test USDC` : <span className="cs-muted">n/a</span>}</td>
                      <td data-k="Last activity">
                        <div>{time(b.lastActivity)}</div>
                        <Tx hash={b.lastTx} />
                      </td>
                      <td className="cs-cell-wrap">
                        <BookActions dep={dep} bookId={b.bookId as `0x${string}`} buy={s ? buyHref(s) : null} dueAt={d && d.dueCount > 0 ? d.lastDueAt : null} tip={tip} feeBps={feeBps} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Board>
    </>
  );
}

const SALE_WORDS: Record<string, string> = { Pending: "waiting for delivery", Completed: "settled", Released: "paid out", Dropped: "rejected" };

function DueCard({ b, dep, tip, compact = false }: { b: DueBook; dep: { levly: `0x${string}`; window: number }; tip: { bps: number; delay: number } | null; compact?: boolean }) {
  return (
    <article className="cs-shop" data-testid="due-book">
      <header className="cs-shop-head">
        <h3 className="cs-h3 cs-mono">{b.shop ? <Link className="cs-link" href={buyHref(b.shop)}>{b.shop.ensName}</Link> : `seller book ${short(b.bookId, 8, 4)}`}</h3>
        <span className={b.dueCount > 0 ? "cs-badge cs-badge-ok" : "cs-badge"}><i aria-hidden="true"></i>{b.dueCount > 0 ? `${b.dueCount} ready to pay out` : `${b.sales.length} in the window`}</span>
      </header>
      {!compact && (
        <ul className="cs-sentences">
          {b.sales.map((s) => (
            <li key={s.jobId}>
              <span>
                Sale #{s.jobId}: paid {amount(s.price)}, pays {amount(s.floor)}
                {s.refunded !== "0" ? `, refunded ${amount(s.refunded)}` : ""} ({SALE_WORDS[s.status] ?? s.status}).
              </span>
              <span className="cs-muted">
                {s.status === "Completed" ? <>payout <Until at={Number(s.releaseAt)} done="due now" /></> : <>protection ends <Until at={Number(s.paidAt) + dep.window} done="ended" /></>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ReleaseButton levly={dep.levly} bookId={b.bookId} dueAt={b.dueCount > 0 ? b.lastDueAt : b.nextReleaseAt} tip={tip} />
    </article>
  );
}

async function LiveSales({ dep, tip }: { dep: NonNullable<Awaited<ReturnType<typeof loadDeploymentView>>>; tip: { bps: number; delay: number } | null }) {
  const live = await loadLiveBooks();
  return (
    <Board>
      {!live.connected ? (
        <Empty>Live sales cannot be read right now{live.error ? `: ${live.error}` : "."}</Empty>
      ) : live.books.length === 0 ? (
        <Empty>No sale is inside its protection window right now. <Link className="cs-link" href="/console/market">Buy something</Link></Empty>
      ) : (
        <div className="cs-shops" data-testid="live-sales">
          {live.books.map((b) => (
            <DueCard key={b.bookId} b={b} dep={dep} tip={tip} />
          ))}
        </div>
      )}
    </Board>
  );
}

async function Feed({ dep, tip, names, q, view }: { dep: NonNullable<Awaited<ReturnType<typeof loadDeploymentView>>>; tip: { bps: number; delay: number } | null; names?: string[]; q: string; view: string }) {
  const [{ feed, rows }, live] = await Promise.all([loadSentences(names), loadLiveBooks()]);
  const due = live.books.filter((b) => b.dueCount > 0);
  const shown = rows.filter((r: Sentence) => matches(q, r.text, r.tx, r.shop?.ensName)).slice(0, 200);
  return (
    <>
      {due.length > 0 && (
        <>
          <h2 className="cs-section-title">Payouts ready to release</h2>
          <div className="cs-shops" data-testid="due-books">
            {due.map((b) => (
              <DueCard key={b.bookId} b={b} dep={dep} tip={tip} compact />
            ))}
          </div>
        </>
      )}
      <SearchBox action="/console" q={q} keep={view === "activity" ? { tab: "activity" } : { metric: view }} placeholder="Search by shop, buyer or transaction" />
      <Board>
        {!feed.status.connected ? (
          <Disconnected meta={feed} what="Events" />
        ) : shown.length === 0 ? (
          <Empty>{q ? `Nothing matches "${q}".` : view === "released" ? "Nothing has been paid out yet." : "No events yet."}</Empty>
        ) : (
          <ul className="cs-sentences cs-feed" data-testid="feed">
            {shown.map((r) => (
              <li key={r.key} className={r.tone === "ok" ? "cs-sentence-ok" : undefined}>
                <span>{r.text}</span>
                <span className="cs-feed-meta">
                  <span className="cs-muted">{time(r.at)}</span>
                  <a className="cs-link cs-mono" href={txUrl(r.tx)} target="_blank" rel="noopener">HashScan</a>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Board>
    </>
  );
}

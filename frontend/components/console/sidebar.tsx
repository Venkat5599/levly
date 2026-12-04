// Streamed parts of the console sidebar. The layout renders the shell at once; these read the
// books loader inside Suspense boundaries, so a slow chain read never holds up navigation.
import Link from "next/link";
import { connection } from "next/server";
import { loadBooks } from "@/lib/levly/data";
import { fetchShops } from "@/lib/levly/shops";
import { short } from "@/lib/levly/format";
import type { BookRow } from "@/lib/levly/types";
import { IconFolder, IconFolderOpen } from "./icons";
import { SideNav } from "./nav";

/** The grouped navigation with its counts (shops, books, live sales) once the loaders answer. */
export async function SideNavWithCounts() {
  await connection();
  const [data, shops] = await Promise.all([loadBooks(), fetchShops().then((r) => r.shops.length + 1, () => null)]);
  const t = data.status.connected ? data.totals : null;
  return <SideNav books={t ? t.books : null} liveSales={t ? t.liveSales : null} shops={shops} />;
}

export async function BooksCount() {
  await connection();
  const data = await loadBooks();
  return data.status.connected && data.totals ? <span className="cs-count">{data.totals.books}</span> : null;
}

/** Books grouped by seller key. */
export async function BooksTree() {
  await connection();
  const data = await loadBooks();
  const t = data.status.connected ? data.totals : null;
  if (!t) return <p className="cs-tree-empty">Books cannot be read right now.</p>;
  const sellers = groupBySeller(data.books);
  if (sellers.length === 0) return <p className="cs-tree-empty">No books on chain yet.</p>;
  return (
    <>
      {sellers.map((s) => (
        <div key={s.seller} className="cs-tree-group">
          <div className="cs-tree-row cs-tree-seller" title={s.seller}>
            <IconFolderOpen size={16} />
            <span className="cs-mono">{s.seller === "unknown" ? "unknown seller" : short(s.seller)}</span>
            <span className="cs-count">{s.books.length}</span>
          </div>
          {s.books.map((b) => (
            <Link key={b.bookId} href={`/console/books/${b.bookId}`} prefetch="shell" className="cs-tree-row cs-tree-book" title={b.bookId}>
              <IconFolder size={15} />
              <span className="cs-mono">{short(b.bookId, 8, 4)}</span>
              <span className="cs-count">{b.liveSales}</span>
            </Link>
          ))}
        </div>
      ))}
    </>
  );
}

export function TreeSkeleton() {
  return (
    <div className="cs-tree-skel" aria-hidden="true">
      <span className="cs-skel" style={{ width: "70%" }}></span>
      <span className="cs-skel" style={{ width: "58%", marginLeft: 18 }}></span>
    </div>
  );
}

function groupBySeller(books: BookRow[]): { seller: string; books: BookRow[] }[] {
  const m = new Map<string, BookRow[]>();
  for (const b of books) {
    const k = b.seller ?? "unknown";
    m.set(k, [...(m.get(k) ?? []), b]);
  }
  return [...m.entries()].map(([seller, list]) => ({ seller, books: list })).sort((a, b) => b.books.length - a.books.length);
}

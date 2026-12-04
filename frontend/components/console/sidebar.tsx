// Streamed parts of the console sidebar. The layout renders the shell at once; these read the
// loaders inside Suspense boundaries, so a slow chain read never holds up navigation.
import Link from "next/link";
import { connection } from "next/server";
import { loadBooks } from "@/lib/levly/data";
import { loadMarketplace } from "@/lib/levly/shops";
import { IconStore } from "./icons";
import { SideNav } from "./nav";

/** The grouped navigation with its counts (shops, books, live sales) once the loaders answer. */
export async function SideNavWithCounts() {
  await connection();
  const [data, m] = await Promise.all([loadBooks(), loadMarketplace()]);
  const t = data.status.connected ? data.totals : null;
  return <SideNav books={t ? t.books : null} liveSales={t ? t.liveSales : null} shops={m.cards.length} />;
}

export async function ShopsCount() {
  await connection();
  const m = await loadMarketplace();
  return m.cards.length ? <span className="cs-count">{m.cards.length}</span> : null;
}

/** Every shop by its ENS name; each opens its buy page. The count is its sales in the protection window. */
export async function ShopsTree() {
  await connection();
  const m = await loadMarketplace();
  if (m.cards.length === 0) return <p className="cs-tree-empty">{m.error ? "Shops cannot be read right now." : "No shops yet."}</p>;
  return (
    <>
      {m.cards.map((c) => (
        <Link
          key={c.label}
          href={c.status === "live" && c.product ? `/console/buy?shop=${c.label}&product=${c.product.slug}` : `/console/shops/${c.label}`}
          prefetch={false}
          className="cs-tree-row cs-tree-book"
          title={c.status === "live" ? `Buy from ${c.ensName}` : `${c.ensName} is not open yet`}
        >
          <IconStore size={15} />
          <span className="cs-mono">{c.ensName}</span>
          {c.book && c.book.liveSales > 0 ? <span className="cs-count">{c.book.liveSales}</span> : null}
        </Link>
      ))}
    </>
  );
}

export function TreeSkeleton() {
  return (
    <div className="cs-tree-skel" aria-hidden="true">
      <span className="cs-skel" style={{ width: "70%" }}></span>
      <span className="cs-skel" style={{ width: "58%" }}></span>
    </div>
  );
}

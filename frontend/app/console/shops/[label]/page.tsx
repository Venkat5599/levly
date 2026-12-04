import Link from "next/link";
import { connection } from "next/server";
import { Board, Empty, PageHead } from "@/components/console/ui";
import { ShopLive, ShopLoader } from "@/components/console/shop";
import { loadDeploymentView } from "@/lib/levly/market";
import { checkShopEns, fetchShop, shopBook, validLabel } from "@/lib/levly/shops";

export default async function ShopPage({ params }: { params: Promise<{ label: string }> }) {
  await connection();
  const { label } = await params;
  const back = { href: "/console/market", label: "Marketplace" };
  if (label === "alpha") {
    return (
      <>
        <PageHead title="alpha.levly.eth" sub="Levly's own demo seller. It is not a hosted shop, so it has no setup steps or payouts here." back={back} />
        <Board>
          <Empty>
            <Link className="cs-btn cs-btn-primary" href="/console/buy?shop=alpha&product=report">Buy from alpha.levly.eth</Link>
          </Empty>
        </Board>
      </>
    );
  }
  let shop: Awaited<ReturnType<typeof fetchShop>> = null;
  let error: string | null = null;
  if (validLabel(label)) {
    try {
      shop = await fetchShop(label);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  if (!shop) {
    const dep = await loadDeploymentView();
    return (
      <>
        <PageHead title={validLabel(label) ? `${label}.levly.eth` : "Shop"} sub="Setup progress, sales on Hedera and payouts to the owner's wallet." back={back} />
        {error || !validLabel(label) ? (
          <Board>
            <Empty>{error ? `The shop service could not be read: ${error}` : `${label} is not a valid shop name.`}</Empty>
          </Board>
        ) : (
          <ShopLoader label={label} windowSeconds={dep?.window ?? 0} />
        )}
      </>
    );
  }
  const serving = shop.status === "cooling" || shop.status === "live";
  const [ens, book, dep] = await Promise.all([checkShopEns(shop), serving ? shopBook(shop.agent) : Promise.resolve({ book: null, error: null }), loadDeploymentView()]);
  return (
    <>
      <PageHead title={shop.ensName} sub={shop.product.summary || shop.product.title} back={back} />
      <ShopLive initial={{ shop, ens, book: book.book, bookError: book.error }} windowSeconds={dep?.window ?? 0} />
    </>
  );
}

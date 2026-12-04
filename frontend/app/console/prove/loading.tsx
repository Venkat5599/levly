import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Prove it" sub="Reproduce the claim with one wallet: buy at a higher price, post a lower signed quote from the same seller, and watch the refund land in that same transaction." />;
}

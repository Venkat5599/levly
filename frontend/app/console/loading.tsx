import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Books" sub="Every product that has sold on Levly, read live from Hedera. Buy it, post a lower price for it, or release its payouts." />;
}

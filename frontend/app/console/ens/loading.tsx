import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="ENS" sub="Seller and product records on Sepolia for each seller name, and whether each product record stayed unchanged over the last protection window." />;
}

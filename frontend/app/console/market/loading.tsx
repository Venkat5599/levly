import { PageSkeleton } from "@/components/console/ui";

// Shown at once while the shops, their ENS records and their books stream in.
export default function Loading() {
  return <PageSkeleton title="Marketplace" sub="Every shop on Levly. Each has an AI seller that haggles with buyers, and any lower price it gives within the protection window refunds earlier buyers." />;
}

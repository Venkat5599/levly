import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Activity" sub="Every product that has sold on Levly, read live from Hedera." stats={false} />;
}

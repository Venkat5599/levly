import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Book" sub="Sales, signed prices and the event history of one seller and one deliverable." />;
}

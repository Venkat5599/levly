import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Agents" sub="Income and spend of each configured agent account, recomputed from Levly events and token transfers. Gas is excluded." />;
}

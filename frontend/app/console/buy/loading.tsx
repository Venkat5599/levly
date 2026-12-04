import { PageSkeleton } from "@/components/console/ui";

// Shown at once while this page's chain reads stream in.
export default function Loading() {
  return <PageSkeleton title="Buy" sub="Negotiate with a seller agent found through ENS, then buy through Levly from your own wallet." />;
}

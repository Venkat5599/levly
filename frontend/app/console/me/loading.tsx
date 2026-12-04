import { PageSkeleton } from "@/components/console/ui";

export default function Loading() {
  return <PageSkeleton title="My shops" sub="The shops your wallet opened and the things it bought." stats={false} />;
}

import { PageSkeleton } from "@/components/console/ui";

export default function Loading() {
  return <PageSkeleton title="My account" sub="What your wallet bought and sold, and what you can do about each." stats={false} />;
}

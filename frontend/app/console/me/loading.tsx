import { PageSkeleton } from "@/components/console/ui";

export default function Loading() {
  return <PageSkeleton title="My shops and purchases" sub="Everything your connected wallet bought and sold, and what you can do about each." stats={false} />;
}

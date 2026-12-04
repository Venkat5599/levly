import { PageSkeleton } from "@/components/console/ui";

export default function Loading() {
  return <PageSkeleton title="Buy" sub="Haggle with the shop's AI seller, pay into escrow from your wallet, check the file against ENS, and get refunded automatically if anyone is later signed a lower price." stats={false} />;
}

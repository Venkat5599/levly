import { PageHead } from "@/components/console/ui";
import { EnsApp } from "@/components/console/ens";

export default function EnsPage() {
  return (
    <>
      <PageHead title="Manage your shop name" sub="Your shop's ENS name tells every buyer agent who signs your prices, where your seller agent lives and which file you sell. Change those records here with your own wallet, or check any name." />
      <EnsApp />
    </>
  );
}

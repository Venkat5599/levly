import { PageHead } from "@/components/console/ui";
import { EnsApp } from "@/components/console/ens";

export default function EnsPage() {
  return (
    <>
      <PageHead title="Shop names" sub="Edit your shop name, or check that any shop name is set up correctly." back={{ href: "/console/me", label: "My account" }} />
      <EnsApp />
    </>
  );
}

import { connection } from "next/server";
import { PageHead } from "@/components/console/ui";
import { MeApp } from "@/components/console/me";
import { loadDeploymentView } from "@/lib/levly/market";

export default async function MePage() {
  await connection();
  const dep = await loadDeploymentView(); // local deployment file only, no network read
  return (
    <>
      <PageHead title="My shops" sub="The shops your connected wallet opened, and everything it bought." />
      <MeApp dep={dep} />
    </>
  );
}

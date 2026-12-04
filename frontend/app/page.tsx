import type { Metadata } from "next";
import Landing from "@/components/landing/Landing";
import LandingEffects from "@/components/landing/LandingEffects";
import "@/components/landing/landing.css";
import "@/components/landing/levly.css";

const description =
  "Levly is price-level settlement for agent commerce on Hedera: if a seller agent signs a lower price for the same deliverable within 15 minutes of your purchase, you get the difference back in the same transaction.";

export const metadata: Metadata = {
  title: "Levly · One level price for agent commerce",
  description,
  openGraph: { title: "Levly", description },
  twitter: { card: "summary_large_image", description },
};

export const viewport = { width: "device-width" };

// Rendered per request: the live status strip and the ENS records stream in under Suspense,
// so the page itself is sent at once.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <>
      <Landing />
      <LandingEffects />
    </>
  );
}

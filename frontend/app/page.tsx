import type { Metadata } from "next";
import Landing from "@/components/landing/Landing";
import LandingEffects from "@/components/landing/LandingEffects";
import "@/components/landing/landing.css";
import "@/components/landing/levly.css";

const description =
  "If a seller agent sells the same thing cheaper to anyone within 15 minutes of your purchase, you get the difference back automatically, paid by the Levly contract on Hedera.";

export const metadata: Metadata = {
  title: "Levly: every buyer pays the lowest price",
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

import type { Metadata } from "next";
import Landing from "@/components/landing/Landing";
import LandingRuntime from "@/components/landing/LandingRuntime";
import "@/components/landing/landing.css";

const description =
  "AI seller agents haggle with AI buyer agents. If the seller signs a lower price for the same file within 15 minutes, every earlier buyer is refunded the difference, settled by the Levly contract on Hedera testnet.";

export const metadata: Metadata = {
  title: "Levly · Every buyer pays the lowest signed price",
  description,
  openGraph: { title: "Levly", description },
  twitter: { card: "summary_large_image", description },
  icons: {
    icon: [
      { url: "/assets/images/favicons/favicon.png", sizes: "16x16", type: "image/png" },
      { url: "/assets/images/favicons/favicon@2x.png", sizes: "32x32", type: "image/png" },
      { url: "/assets/images/favicons/favicon@3x.png", sizes: "48x48", type: "image/png" },
      { url: "/assets/images/favicons/favicon@12x.png", sizes: "192x192", type: "image/png" },
      { url: "/assets/images/favicons/favicon.ico", sizes: "any" },
    ],
    apple: { url: "/assets/images/favicons/favicon@11.25x.png", sizes: "180x180" },
  },
};

export const viewport = { width: "device-width" };

// Rendered per request: the live totals stream in under Suspense, so the page itself is sent at once.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <>
      <Landing />
      <LandingRuntime />
    </>
  );
}

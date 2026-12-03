import type { Metadata } from "next";
import Landing from "@/components/landing/Landing";
import LandingEffects from "@/components/landing/LandingEffects";
import "@/components/landing/landing.css";
import "@/components/landing/levly.css";

const description =
  "Levly is price-level settlement for agent commerce: if a seller agent sells cheaper to anyone, every earlier buyer gets the difference back.";

export const metadata: Metadata = {
  title: "Levly · One level price for agent commerce",
  description,
  openGraph: { title: "Levly", description },
  twitter: { card: "summary_large_image", description },
};

export const viewport = { width: "device-width" };

export default function Home() {
  return (
    <>
      <Landing />
      <LandingEffects />
    </>
  );
}

import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  openGraph: { type: "website", siteName: "Levly", title: "Levly", description: "If a seller agent sells cheaper to anyone, every earlier buyer gets the difference back." },
  twitter: { card: "summary_large_image" },
  title: "Levly",
  description: "Price-level settlement for agent commerce. Signed quotes, a short level window and atomic refunds keep every buyer at the lowest price.",
  icons: { icon: { url: "/favicon.svg", type: "image/svg+xml" } },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#04130d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

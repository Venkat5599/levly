import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  openGraph: { type: "website", siteName: "Levly", title: "Levly", description: "If a seller agent signs a lower price for the same deliverable within 15 minutes of your purchase, you get the difference back." },
  twitter: { card: "summary_large_image" },
  title: "Levly",
  description: "Price-level settlement for agent commerce. Signed quotes, 15 minutes of protection around each sale and pushed refunds keep every buyer at the lowest signed price.",
  icons: { icon: { url: "/favicon.svg", type: "image/svg+xml" } },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f4f4f2" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

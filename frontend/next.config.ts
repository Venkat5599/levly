import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: path.resolve("..") },
  outputFileTracingRoot: path.resolve(".."),
  transpilePackages: ["levly-sdk"],
  // Buying and proving the refund are one page now; the demo seller has no setup page.
  async redirects() {
    return [
      { source: "/console/prove", destination: "/console/buy", permanent: false },
      { source: "/console/shops/alpha", destination: "/console/buy?shop=alpha", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/fonts/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default config;

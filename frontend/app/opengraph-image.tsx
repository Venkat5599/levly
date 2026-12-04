import { ImageResponse } from "next/og";

// Social preview in the site palette: frosted grey, near-black type, one mint accent.
export const alt = "Levly: one level price for agent commerce";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px", background: "linear-gradient(170deg, #f4f4f2 0%, #e9e9e7 100%)", color: "#1d1d1f" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 30 }}>
          <div style={{ display: "flex", fontWeight: 600, letterSpacing: -0.5 }}>Levly</div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 22, color: "#1f8a63", background: "#e6f7ef", padding: "8px 18px", borderRadius: 999 }}>
            <div style={{ width: 10, height: 10, borderRadius: 999, background: "#2fbf8a" }} />
            Live on Hedera testnet
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 76, lineHeight: 1.06, letterSpacing: -2.5 }}>
          <div>Haggle freely,</div>
          <div>settle at one level price.</div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "#5c5c5e", borderTop: "1px solid rgba(0,0,0,0.1)", paddingTop: 28 }}>
          If a seller agent signs a lower price within 15 minutes of your purchase, you get the difference back.
        </div>
      </div>
    ),
    size,
  );
}

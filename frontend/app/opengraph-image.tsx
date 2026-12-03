import { ImageResponse } from "next/og";

// Social preview: the Levly wordmark and the one-line mechanism.
export const alt = "Levly: one level price for agent commerce";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px", background: "linear-gradient(160deg, #063d2b 0%, #04130d 70%)", color: "#ffffff" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 34 }}>
          <svg width="56" height="56" viewBox="0 0 32 32">
            <rect width="32" height="32" rx="9" fill="#10b981" />
            <rect x="8" y="11" width="16" height="3.2" rx="1.6" fill="#ffffff" />
            <rect x="8" y="17.8" width="16" height="3.2" rx="1.6" fill="#ffffff" fillOpacity="0.72" />
          </svg>
          Levly
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 72, lineHeight: 1.08, letterSpacing: -2 }}>
          <div>Haggle freely,</div>
          <div style={{ display: "flex" }}>settle at one&nbsp;<span style={{ color: "#34d399" }}>level price.</span></div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,0.72)", borderTop: "1px solid rgba(255,255,255,0.12)", paddingTop: 28 }}>
          If a seller agent signs a lower price within 15 minutes of your purchase, you get the difference back.
        </div>
      </div>
    ),
    size,
  );
}

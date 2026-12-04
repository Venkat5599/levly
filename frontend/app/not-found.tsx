// Root 404. Styled inline so no landing stylesheet is preloaded on every other route.
const ink = "#1d1d1f";

export default function NotFound() {
  const btn: React.CSSProperties = { display: "inline-flex", alignItems: "center", height: 42, padding: "0 18px", borderRadius: 999, font: "500 14px/1 Inter, ui-sans-serif, system-ui, sans-serif", textDecoration: "none" };
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", textAlign: "center", padding: 24, color: ink, background: "radial-gradient(120% 80% at 50% 0%, #fbfbfa, #f4f4f2 70%)", fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 16 }}>Levly</div>
        <h1 style={{ fontSize: 44, lineHeight: "52px", letterSpacing: "-0.02em", fontWeight: 500, margin: "20px 0 12px" }}>Nothing at this address.</h1>
        <p style={{ color: "#5c5c5e", margin: "0 0 28px" }}>This page does not exist. The mechanism, the live proof and the FAQ are on the home page.</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <a href="/" style={{ ...btn, color: "#fff", background: ink }}>Back to Levly</a>
          <a href="/console" style={{ ...btn, color: ink, background: "#fff", boxShadow: "0 0 0 1px rgba(0,0,0,.08)" }}>Console</a>
        </div>
      </div>
    </main>
  );
}

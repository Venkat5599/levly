import { REPO } from "@/components/landing/site";
import { PROOF_RUN_URL, README_OPT_IN_URL } from "@/components/landing/facts";

// Footer = destinations; the header nav = sections of this page.
const SECTIONS: { title: string; links: [string, string][] }[] = [
  { title: "Use it", links: [["Marketplace", "/console/market"], ["Buy a report", "/console/buy"], ["Run a buyer agent", "/console/agents"], ["Open a shop", "/console/sell"], ["My shops", "/console/me"]] },
  { title: "Evidence", links: [["Live console", "/console"], ["Recorded run", PROOF_RUN_URL], ["Seller opt-in test", README_OPT_IN_URL]] },
  { title: "On this page", links: [["How it works", "#how-it-works"], ["Proof", "#proof"], ["ENS", "#ens"], ["Hedera", "#hedera"], ["FAQ", "#faq"]] },
  { title: "Project", links: [["Repository on GitHub", REPO], ["README", `${REPO}#readme`]] },
];

export default function Footer() {
  return (
    <footer style={{ "--body-light-loud": "#1d1d1f", "--body-light-ghost": "#8a8a8a", "--body-light-muted": "#5c5c5e" } as React.CSSProperties} className="footer">
      <div className="footer-container px-24 sm:px-32 lg:px-24 xl:px-0">
        <div className="footer-header">
          <a href="/" className="footer-brand">
            <span className="footer-brand-name">Levly</span>
          </a>
          <a aria-label="Status: live on Hedera testnet" data-footer-status="" href="/console" className="footer-status-pill">
            <span data-footer-status-indicator="" style={{ "--status-dot": "#2fbf8a", "--status-ring": "rgba(47, 191, 138, 0.18)", "--status-glow": "rgba(47, 191, 138, 1)" } as React.CSSProperties} className="footer-status-indicator">
              <span className="footer-status-dot"></span>
            </span>
            <span data-footer-status-text="" className="footer-status-text">Live on Hedera testnet, chain 296</span>
          </a>
        </div>
        <div aria-hidden="true" className="footer-divider footer-divider-top"></div>
        <div className="footer-links">
          {SECTIONS.map((s) => (
            <nav key={s.title} aria-label={s.title} className="footer-section">
              <h2 className="footer-section-title">{s.title}</h2>
              <ul className="footer-section-links">
                {s.links.map(([label, href]) => (
                  <li key={label}>
                    <a href={href} className="footer-link" {...(href.startsWith("http") ? { target: "_blank", rel: "noopener" } : {})}>{label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div aria-hidden="true" className="footer-divider footer-divider-bottom"></div>
        <div className="footer-meta">
          <p className="footer-copyright">{"\u00a9 2026 Levly"}</p>
          <p className="footer-yc">
            <span>Settlement for negotiating agents. Testnet only: test USDC has no value.</span>
          </p>
        </div>
      </div>
    </footer>
  );
}

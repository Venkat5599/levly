import { LevlyMark } from "@/components/landing/icons";
import { REPO } from "@/components/landing/site";

const SECTIONS: { title: string; links: [string, string][] }[] = [
  { title: "Levly", links: [["How it works", "#how-it-works"], ["Protocol", "#features"], ["Roles", "#roles"], ["FAQ", "#faq"], ["Console", "/console"]] },
  { title: "Mechanism", links: [["Signed quotes", "#features"], ["Level window", "#features"], ["Level refunds", "#features"], ["Finder's fee", "#features"]] },
  { title: "Built on", links: [["ERC-8183 Agentic Commerce", "#features"], ["ENS", "#features"], ["Hedera testnet", "#faq"]] },
  { title: "Project", links: [["Repository", REPO], ["README", `${REPO}#readme`], ["Open an issue", `${REPO}/issues`]] },
];

export default function Footer() {
  return (
    <footer style={{ "--body-light-loud": "#141414", "--body-light-ghost": "#A4A4A4", "--body-light-muted": "#656565" } as React.CSSProperties} className="footer">
      <div className="footer-container px-24 sm:px-32 lg:px-24 xl:px-0">
        <div className="footer-header">
          <a href="/" className="footer-brand">
            <LevlyMark size={44} className="footer-brand-logo" />
            <span className="footer-brand-name">Levly</span>
          </a>
          <a aria-label="Project status: testnet deployment in progress" data-footer-status="" href={REPO} className="footer-status-pill" target="_blank" rel="noopener">
            <span data-footer-status-indicator="" style={{ "--status-dot": "#0E9F6E", "--status-ring": "rgba(14, 159, 110, 0.12)", "--status-glow": "rgba(14, 159, 110, 1)" } as React.CSSProperties} className="footer-status-indicator">
              <span className="footer-status-dot"></span>
            </span>
            <span data-footer-status-text="" className="footer-status-text">Testnet deployment in progress</span>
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
            <LevlyMark size={20} className="footer-yc-logo" />
            <span>Settlement for negotiating agents</span>
          </p>
        </div>
      </div>
    </footer>
  );
}

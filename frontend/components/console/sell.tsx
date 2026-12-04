"use client";
// Sell: open a shop from the browser. The owner fills in the shop name, the product, the file and
// the prices; the browser fingerprints the file (sha256), the connected wallet signs the exact
// listing text the shop service checks, and the console forwards the listing to the service.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { short } from "@/lib/levly/format";
import { IconUpload } from "./icons";
import { CUSTODY_PLAIN } from "./shop";
import { Btn, useWallet } from "./wallet";

const MAX_FILE = 1024 * 1024;
const RESERVED = ["alpha", "www", "app", "api", "admin", "levly"];
const PRICE = /^\d+(\.\d{1,6})?$/;
const MEDIA = /^[\w.+-]+\/[\w.+-]+(;\s*[\w-]+=[\w.-]+)?$/;

type Picked = { name: string; size: number; type: string; sha: `0x${string}`; base64: string };
type NameCheck = { state: "idle" | "checking" | "ok" | "bad" | "unknown"; text: string };

function labelRule(v: string): string | null {
  if (!v) return null;
  if (v.length < 3) return "Use at least 3 characters.";
  if (v.length > 20) return "Use at most 20 characters.";
  if (!/^[a-z0-9-]+$/.test(v)) return "Use only lowercase letters, digits and hyphens.";
  if (RESERVED.includes(v)) return `${v}.levly.eth is reserved.`;
  return null;
}

const slugOf = (title: string) => {
  const s = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");
  return s.length >= 3 ? s : "";
};

function priceUnits(v: string): bigint | null {
  if (!PRICE.test(v)) return null;
  const [i, f = ""] = v.split(".");
  return BigInt(i!) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
}

const sizeText = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`);

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function fingerprint(file: File): Promise<Picked> {
  const buf = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  const sha = `0x${Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")}` as const;
  return { name: file.name, size: file.size, type: file.type && MEDIA.test(file.type) ? file.type : "application/octet-stream", sha, base64: toBase64(buf) };
}

const ERRORS: Record<string, string> = {
  bad_label: "That shop name cannot be used.",
  label_reserved: "That shop name is reserved.",
  stale_signature: "The signature is more than 10 minutes away from the service's clock. Check your computer's clock and sign again.",
  bad_signature: "The signature does not belong to the connected wallet. Sign again with the same account.",
  label_taken: "That shop name was taken just now. Choose another one.",
  too_large: "The file is larger than 1 MB.",
  file_too_large: "The file is larger than 1 MB.",
  rate_limited: "Too many shops were opened from here today.",
  shops_disabled: "Opening shops is switched off on the service right now. Try again later.",
  directory_unavailable: "The name could not be checked on ENS right now. Try again in a minute.",
  unreachable: "The shop service did not answer. Try again in a minute.",
};

function explain(status: number, code: string | undefined, message: string | undefined): string {
  const base = (code && ERRORS[code]) ?? (status === 503 ? ERRORS.shops_disabled! : status === 413 ? ERRORS.too_large! : null);
  const detail = message ? message.charAt(0).toUpperCase() + message.slice(1) : `The service answered ${status}.`;
  if (!base) return detail.endsWith(".") ? detail : `${detail}.`;
  return code === "rate_limited" || code === "bad_label" || code === "bad_request" ? `${base} ${detail}${detail.endsWith(".") ? "" : "."}` : base;
}

function signError(e: unknown): string {
  const err = e as { code?: number; message?: string };
  if (err?.code === 4001 || /reject|denied|cancel/i.test(err?.message ?? "")) return "You declined the signature, so nothing was sent.";
  return `The wallet could not sign: ${(err?.message ?? String(e)).split("\n")[0]}`;
}

export function SellForm({ windowMinutes }: { windowMinutes: number }) {
  const w = useWallet();
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [summary, setSummary] = useState("");
  const [list, setList] = useState("");
  const [floor, setFloor] = useState("");
  const [style, setStyle] = useState("");
  const [file, setFile] = useState<Picked | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [drag, setDrag] = useState(false);
  const [name, setName] = useState<NameCheck>({ state: "idle", text: "" });
  const [phase, setPhase] = useState<"idle" | "signing" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const effSlug = slugEdited ? slug : slugOf(title);

  // Live name check: rules at once, availability after a short pause.
  useEffect(() => {
    const rule = labelRule(label);
    if (!label) return setName({ state: "idle", text: "" });
    if (rule) return setName({ state: "bad", text: rule });
    setName({ state: "checking", text: "Checking the name..." });
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/levly/shop-name?label=${encodeURIComponent(label)}`, { cache: "no-store", signal: ctl.signal });
        const j = (await res.json()) as { available: boolean | null; reason: string | null };
        setName(j.available === true ? { state: "ok", text: `${label}.levly.eth is available.` } : j.available === false ? { state: "bad", text: j.reason ?? "That name is taken." } : { state: "unknown", text: j.reason ?? "The name could not be checked. The service checks it again when you open the shop." });
      } catch (e) {
        if ((e as Error).name !== "AbortError") setName({ state: "unknown", text: "The name could not be checked. The service checks it again when you open the shop." });
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [label]);

  const pick = useCallback(async (f: File | undefined | null) => {
    setFileErr(null);
    if (!f) return;
    if (f.size === 0) return setFileErr("The file is empty.");
    if (f.size > MAX_FILE) return setFileErr(`The file is ${sizeText(f.size)}. The limit is 1 MB.`);
    setReading(true);
    try {
      setFile(await fingerprint(f));
    } catch (e) {
      setFileErr(`The file could not be read: ${(e as Error).message}`);
    } finally {
      setReading(false);
    }
  }, []);

  const listU = priceUnits(list.trim());
  const floorU = priceUnits(floor.trim());
  const problems = useMemo(() => {
    const p: Record<string, string> = {};
    if (title && title.trim().length > 80) p.title = "Use at most 80 characters.";
    if (effSlug && !/^[a-z0-9-]{3,24}$/.test(effSlug)) p.slug = "Use 3 to 24 lowercase letters, digits and hyphens.";
    if (list && listU === null) p.list = "Enter an amount like 6 or 6.5 (at most 6 decimals).";
    else if (listU !== null && listU > 1000_000_000n) p.list = "The most a listing can ask is 1000.";
    if (floor && floorU === null) p.floor = "Enter an amount like 2 or 2.5 (at most 6 decimals).";
    else if (floorU !== null && floorU === 0n) p.floor = "The lowest price must be above 0.";
    else if (floorU !== null && listU !== null && floorU > listU) p.floor = "The lowest price cannot be above the list price.";
    return p;
  }, [title, effSlug, list, floor, listU, floorU]);

  const ready =
    name.state !== "bad" && name.state !== "checking" && !labelRule(label) && !!label &&
    !!title.trim() && !!effSlug && !!file && listU !== null && floorU !== null && Object.keys(problems).length === 0 &&
    summary.length <= 280 && style.length <= 200;

  const submit = async () => {
    if (!ready || !file) return;
    setError(null);
    if (!w.account) {
      await w.connect();
      return;
    }
    const listPrice = list.trim();
    const floorPrice = floor.trim();
    const issuedAt = Math.floor(Date.now() / 1000);
    const message = `levly:create-shop:${label}:${file.sha.toLowerCase()}:${listPrice}:${floorPrice}:${issuedAt}`;
    setPhase("signing");
    let signature: string;
    try {
      signature = await w.signMessage(message);
    } catch (e) {
      setPhase("idle");
      setError(signError(e));
      return;
    }
    setPhase("sending");
    try {
      const body = {
        ownerWallet: w.account,
        ownerSignature: signature,
        issuedAt,
        label,
        product: { slug: effSlug, title: title.trim(), summary: summary.trim(), listPrice, floorPrice, ...(style.trim() ? { style: style.trim() } : {}), contentType: file.type },
        file: file.base64,
      };
      const res = await fetch("/api/levly/shops", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = (await res.json().catch(() => ({}))) as { label?: string; error?: string; message?: string };
      if (res.status !== 202 && !res.ok) throw new Error(explain(res.status, j.error, j.message));
      setPhase("done");
      router.push(`/console/shops/${j.label ?? label}`);
    } catch (e) {
      setPhase("idle");
      setError((e as Error).message);
    }
  };

  const busy = phase === "signing" || phase === "sending" || phase === "done";

  return (
    <div className="cs-sell">
      <form
        className="cs-form"
        data-testid="sell-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="cs-fieldset">
          <label className="cs-label" htmlFor="shop-label">Shop name</label>
          <div className="cs-suffix">
            <input id="shop-label" className="cs-input" value={label} onChange={(e) => setLabel(e.target.value.toLowerCase().replace(/\s+/g, "-"))} maxLength={20} spellCheck={false} autoComplete="off" placeholder="yourshop" aria-describedby="shop-label-help" data-testid="sell-label" />
            <span className="cs-suffix-text">.levly.eth</span>
          </div>
          <p id="shop-label-help" className={`cs-help cs-help-${name.state}`} role="status" data-testid="sell-label-check">
            {name.text || "3 to 20 lowercase letters, digits or hyphens. This becomes your shop's ENS name."}
          </p>
        </div>

        <div className="cs-fieldset">
          <label className="cs-label" htmlFor="shop-title">Product title</label>
          <input id="shop-title" className="cs-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="What buyers get" data-testid="sell-title" />
          {problems.title && <p className="cs-help cs-help-bad">{problems.title}</p>}
        </div>

        <div className="cs-fieldset">
          <label className="cs-label" htmlFor="shop-slug">Product name on ENS</label>
          <input id="shop-slug" className="cs-input" value={effSlug} onChange={(e) => { setSlugEdited(true); setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-")); }} maxLength={24} spellCheck={false} autoComplete="off" placeholder="report" data-testid="sell-slug" />
          <p className={problems.slug ? "cs-help cs-help-bad" : "cs-help"}>
            {problems.slug ?? (
              <>
                Filled in from the title. Buyers find the file&apos;s fingerprint at <span className="cs-mono cs-break">{effSlug || "report"}.{label || "yourshop"}.levly.eth</span>.
              </>
            )}
          </p>
        </div>

        <div className="cs-fieldset">
          <label className="cs-label" htmlFor="shop-summary">Summary <span className="cs-muted">({summary.length}/280)</span></label>
          <textarea id="shop-summary" className="cs-input cs-textarea" value={summary} onChange={(e) => setSummary(e.target.value.slice(0, 280))} rows={3} placeholder="One or two sentences buyers see in the marketplace" data-testid="sell-summary" />
        </div>

        <div className="cs-fieldset">
          <span className="cs-label" id="shop-file-label">File</span>
          <div
            className={drag ? "cs-drop cs-drop-on" : file ? "cs-drop cs-drop-has" : "cs-drop"}
            role="button"
            tabIndex={0}
            aria-labelledby="shop-file-label"
            aria-describedby="shop-file-help"
            onClick={() => input.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                input.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void pick(e.dataTransfer.files?.[0]);
            }}
            data-testid="sell-drop"
          >
            <IconUpload size={20} />
            {reading ? (
              <span>Reading the file...</span>
            ) : file ? (
              <span className="cs-drop-file">
                <b className="cs-break">{file.name}</b>
                <span className="cs-muted">{sizeText(file.size)}. Drop another file to replace it.</span>
              </span>
            ) : (
              <span>
                <b>Drop a file here</b> <span className="cs-muted">or click to choose one. Any type, up to 1 MB.</span>
              </span>
            )}
            <input ref={input} type="file" hidden onChange={(e) => void pick(e.target.files?.[0])} data-testid="sell-file" />
          </div>
          {fileErr ? (
            <p className="cs-help cs-help-bad" role="alert">{fileErr}</p>
          ) : file ? (
            <p id="shop-file-help" className="cs-help" data-testid="sell-fingerprint">
              Fingerprint <span className="cs-mono" title={file.sha}>{short(file.sha, 10, 8)}</span>, computed in your browser. Buyers check the file they receive against it.
            </p>
          ) : (
            <p id="shop-file-help" className="cs-help">The file stays private until a buyer pays. Its fingerprint is published on ENS.</p>
          )}
        </div>

        <div className="cs-form-row">
          <div className="cs-fieldset">
            <label className="cs-label" htmlFor="shop-list">List price</label>
            <div className="cs-suffix">
              <input id="shop-list" className="cs-input" inputMode="decimal" value={list} onChange={(e) => setList(e.target.value.trim())} placeholder="6" data-testid="sell-list" />
              <span className="cs-suffix-text">USDC</span>
            </div>
            <p className={problems.list ? "cs-help cs-help-bad" : "cs-help"}>{problems.list ?? "Where your agent starts."}</p>
          </div>
          <div className="cs-fieldset">
            <label className="cs-label" htmlFor="shop-floor">Lowest price</label>
            <div className="cs-suffix">
              <input id="shop-floor" className="cs-input" inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value.trim())} placeholder="2" data-testid="sell-floor" />
              <span className="cs-suffix-text">USDC</span>
            </div>
            <p className={problems.floor ? "cs-help cs-help-bad" : "cs-help"}>{problems.floor ?? "Your agent never goes below this."}</p>
          </div>
        </div>

        <div className="cs-fieldset">
          <label className="cs-label" htmlFor="shop-style">Agent tone <span className="cs-muted">(optional)</span></label>
          <input id="shop-style" className="cs-input" value={style} onChange={(e) => setStyle(e.target.value.slice(0, 200))} maxLength={200} placeholder="friendly and brief" data-testid="sell-style" />
        </div>

        <div className="cs-form-submit">
          <Btn primary disabled={!ready || busy} busy={busy} testId="sell-submit" onClick={() => void submit()}>
            {!w.account ? "Connect wallet to open the shop" : phase === "signing" ? "Waiting for your signature..." : phase === "sending" ? "Opening the shop..." : phase === "done" ? "Opening the shop page..." : "Sign and open the shop"}
          </Btn>
          <p className="cs-help">
            {w.account
              ? `Your wallet ${short(w.account)} signs a message naming the shop, the file fingerprint, both prices and the time. Signing is free and sends no transaction.`
              : "A connected wallet becomes the shop's owner and receives its payouts."}
          </p>
          {error && <p className="cs-error" role="alert" data-testid="sell-error">{error}</p>}
        </div>
      </form>

      <aside className="cs-explain" aria-label="What happens when you open a shop">
        <h3 className="cs-h3">What happens</h3>
        <ol>
          <li><b>Your AI seller haggles with every buyer</b> between your list price and your lowest price, in its own words.</li>
          <li><b>Every buyer gets the best price.</b> If your agent gives anyone a lower price within {windowMinutes} minutes of a sale, the earlier buyer is refunded the difference automatically.</li>
          <li><b>Your shop gets its own name</b>, {label || "yourshop"}.levly.eth, with the file&apos;s fingerprint published on ENS so buyers can check what they receive.</li>
          <li><b>Opening is free for you.</b> Levly pays the test HBAR that sets up the agent and the name. The shop opens about {windowMinutes} minutes after its records are written.</li>
          <li><b>You get paid in your wallet.</b> {CUSTODY_PLAIN}</li>
        </ol>
        <p className="cs-note">
          <b>Why opt in:</b> when AI buyer agents were offered the same report at the same price from a protected and an unprotected shop, they chose the protected shop 40 times out of 40. It costs a seller who keeps one price nothing. Buyers did not pay extra for it, so price the same as everyone else.
        </p>
      </aside>
    </div>
  );
}

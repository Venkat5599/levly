// Validation of a listing request (POST /shops): field rules, the owner's EIP-191 signature
// over the canonical message, and the rate limits.

import { getAddress, isAddress, isHex, parseUnits, recoverMessageAddress, sha256, type Address, type Hex } from "viem";
import { TOKEN_DECIMALS } from "../config";

export const RESERVED_LABELS: readonly string[] = ["alpha", "www", "app", "api", "admin", "levly"];
export const MAX_FILE_BYTES = 1024 * 1024;
/** issuedAt must be within this many seconds of the server clock. */
export const SIGNATURE_MAX_AGE = 600;
export const MAX_PRICE = parseUnits("1000", TOKEN_DECIMALS);
export const RATE_PER_WALLET = 3;
export const RATE_PER_IP = 40; // the hosted console reaches the service from one address, so this caps all console users together
export const RATE_WINDOW = 86_400;

export type ValidationError = { status: number; error: string; message: string };
const bad = (message: string, error = "bad_request", status = 400): ValidationError => ({ status, error, message });

/** null when `label` is a valid, unreserved shop label. */
export function labelProblem(label: unknown): string | null {
  if (typeof label !== "string") return "label must be a string";
  if (!/^[a-z0-9-]{3,20}$/.test(label)) return "label must be 3 to 20 characters of a-z, 0-9 and -";
  if (RESERVED_LABELS.includes(label)) return `label ${label} is reserved`;
  return null;
}

export function slugProblem(slug: unknown): string | null {
  if (typeof slug !== "string") return "product.slug must be a string";
  if (!/^[a-z0-9-]{3,24}$/.test(slug)) return "product.slug must be 3 to 24 characters of a-z, 0-9 and -";
  return null;
}

/** The exact text the owner wallet signs (EIP-191 personal_sign). `fileSha256` is 0x-prefixed lowercase hex. */
export function createShopMessage(m: { label: string; fileSha256: Hex; listPrice: string; floorPrice: string; issuedAt: number }): string {
  return `levly:create-shop:${m.label}:${m.fileSha256.toLowerCase()}:${m.listPrice}:${m.floorPrice}:${m.issuedAt}`;
}

export type ShopRequest = {
  ownerWallet: Address;
  ownerSignature: Hex;
  issuedAt: number;
  label: string;
  product: {
    slug: string;
    title: string;
    summary: string;
    /** as sent (also the text that was signed) */
    listPrice: string;
    floorPrice: string;
    listUnits: bigint;
    floorUnits: bigint;
    style?: string;
    contentType: string;
  };
  bytes: Uint8Array<ArrayBuffer>;
  deliverable: Hex;
  message: string;
};

function price(v: unknown, field: string): { text: string; units: bigint } | ValidationError {
  const text = typeof v === "number" ? String(v) : v;
  if (typeof text !== "string" || !/^\d+(\.\d{1,6})?$/.test(text)) return bad(`${field} must be a decimal amount with at most ${TOKEN_DECIMALS} decimals`);
  return { text, units: parseUnits(text, TOKEN_DECIMALS) };
}

const isErr = (v: unknown): v is ValidationError => typeof v === "object" && v !== null && "error" in v && "status" in v;

/** Parses and checks every field of the request body. Does not check the signature or limits. */
export function parseShopRequest(body: unknown, now: number): ShopRequest | ValidationError {
  if (!body || typeof body !== "object") return bad("body must be a JSON object");
  const b = body as Record<string, unknown>;
  if (typeof b.ownerWallet !== "string" || !isAddress(b.ownerWallet, { strict: false })) return bad("ownerWallet must be an address");
  if (typeof b.ownerSignature !== "string" || !isHex(b.ownerSignature) || b.ownerSignature.length < 132) return bad("ownerSignature must be a hex signature");
  const issuedAt = typeof b.issuedAt === "string" && /^\d+$/.test(b.issuedAt) ? Number(b.issuedAt) : b.issuedAt;
  if (typeof issuedAt !== "number" || !Number.isSafeInteger(issuedAt)) return bad("issuedAt must be unix seconds");
  if (Math.abs(now - issuedAt) > SIGNATURE_MAX_AGE) return bad(`issuedAt must be within ${SIGNATURE_MAX_AGE} seconds of the server time`, "stale_signature");
  const lp = labelProblem(b.label);
  if (lp) return bad(lp, RESERVED_LABELS.includes(String(b.label)) ? "label_reserved" : "bad_label");
  const p = b.product as Record<string, unknown> | undefined;
  if (!p || typeof p !== "object") return bad("product must be an object");
  const sp = slugProblem(p.slug);
  if (sp) return bad(sp);
  if (typeof p.title !== "string" || !p.title.trim() || p.title.length > 80) return bad("product.title must be 1 to 80 characters");
  const summary = p.summary ?? "";
  if (typeof summary !== "string" || summary.length > 280) return bad("product.summary must be at most 280 characters");
  if (p.style !== undefined && p.style !== null && (typeof p.style !== "string" || p.style.length > 200)) return bad("product.style must be at most 200 characters");
  const list = price(p.listPrice, "product.listPrice");
  if (isErr(list)) return list;
  const floor = price(p.floorPrice, "product.floorPrice");
  if (isErr(floor)) return floor;
  if (!(floor.units > 0n && floor.units <= list.units && list.units <= MAX_PRICE)) return bad("prices must satisfy 0 < floorPrice <= listPrice <= 1000");
  const contentType = p.contentType ?? "application/octet-stream";
  if (typeof contentType !== "string" || contentType.length > 100 || !/^[\w.+-]+\/[\w.+-]+(;\s*[\w-]+=[\w.-]+)?$/.test(contentType)) return bad("product.contentType must be a media type");
  if (typeof b.file !== "string" || !b.file) return bad("file must be base64");
  const b64 = b.file.replace(/^data:[^,]*;base64,/, "");
  if (b64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    return b64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4 ? bad("file is larger than 1 MB", "file_too_large", 413) : bad("file must be base64");
  }
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  if (bytes.length === 0) return bad("file is empty");
  if (bytes.length > MAX_FILE_BYTES) return bad("file is larger than 1 MB", "file_too_large", 413);
  const deliverable = sha256(bytes);
  const label = b.label as string;
  const style = typeof p.style === "string" && p.style.trim() ? p.style.trim() : undefined;
  return {
    ownerWallet: getAddress(b.ownerWallet),
    ownerSignature: b.ownerSignature as Hex,
    issuedAt,
    label,
    product: {
      slug: p.slug as string,
      title: p.title.trim(),
      summary: summary.trim(),
      listPrice: list.text,
      floorPrice: floor.text,
      listUnits: list.units,
      floorUnits: floor.units,
      style,
      contentType,
    },
    bytes,
    deliverable,
    message: createShopMessage({ label, fileSha256: deliverable, listPrice: list.text, floorPrice: floor.text, issuedAt }),
  };
}

export { isErr as isValidationError };

/** True when `ownerSignature` is the owner wallet's EIP-191 signature of the canonical message. */
export async function ownerSignatureValid(r: Pick<ShopRequest, "ownerWallet" | "ownerSignature" | "message">): Promise<boolean> {
  try {
    return getAddress(await recoverMessageAddress({ message: r.message, signature: r.ownerSignature })) === r.ownerWallet;
  } catch {
    return false;
  }
}

/** Earlier requests that count against the limits: who and when (unix seconds). */
export type RateEntry = { ownerWallet: Address; ipHash: string; createdAt: number };

/** null when allowed; otherwise a 429 error. Counts shops created in the last 24 hours. */
export function rateLimitProblem(entries: RateEntry[], who: { ownerWallet: Address; ipHash: string }, now: number): ValidationError | null {
  const recent = entries.filter((e) => e.createdAt > now - RATE_WINDOW);
  if (recent.filter((e) => getAddress(e.ownerWallet) === getAddress(who.ownerWallet)).length >= RATE_PER_WALLET) {
    return bad(`at most ${RATE_PER_WALLET} shops per wallet per day`, "rate_limited", 429);
  }
  if (recent.filter((e) => e.ipHash === who.ipHash).length >= RATE_PER_IP) return bad(`at most ${RATE_PER_IP} shops per IP address per day`, "rate_limited", 429);
  return null;
}

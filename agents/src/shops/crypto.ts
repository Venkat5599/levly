// Encryption at rest for hosted agent keys: AES-256-GCM with a key derived from
// SHOP_KEY_SECRET (scrypt, fixed salt) and the shop label as additional authenticated data,
// so a ciphertext cannot be moved to another shop. Format: v1.<iv>.<tag>.<ciphertext>
// (base64url parts).

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const SALT = "levly-shop-keys-v1";
const keyCache = new Map<string, Buffer>();

function deriveKey(secret: string): Buffer {
  let k = keyCache.get(secret);
  if (!k) {
    k = scryptSync(secret, SALT, 32);
    keyCache.set(secret, k);
  }
  return k;
}

export function encryptSecret(plain: string, secret: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", deriveKey(secret), iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptSecret(blob: string, secret: string, aad: string): string {
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("unknown key format");
  const d = createDecipheriv("aes-256-gcm", deriveKey(secret), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

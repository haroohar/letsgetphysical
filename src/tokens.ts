/** Confirmation tokens: random, returned once, stored only as a SHA-256 hash. */
import { createHash, randomBytes } from "node:crypto";

export function newConfirmationToken(): { token: string; hash: string } {
  const token = `ct_${randomBytes(24).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

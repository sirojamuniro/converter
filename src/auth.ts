import { timingSafeEqual } from "node:crypto";

// Constant-time, length-guarded string comparison to avoid leaking the secret
// via response timing.
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Minimal shared-password gate. When cfg.accessPassword is null, access is open.
// The browser sets cookie `vc_auth=<password>` after POST /api/login.
export function checkPassword(configured: string | null, cookieHeader: string | undefined): boolean {
  if (!configured) return true;
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === "vc_auth" && v !== undefined && safeEqual(v, configured)) return true;
  }
  return false;
}

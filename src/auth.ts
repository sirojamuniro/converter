// Minimal shared-password gate. When cfg.accessPassword is null, access is open.
// The browser sets cookie `vc_auth=<password>` after POST /api/login.
export function checkPassword(configured: string | null, cookieHeader: string | undefined): boolean {
  if (!configured) return true;
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === "vc_auth" && v === configured) return true;
  }
  return false;
}

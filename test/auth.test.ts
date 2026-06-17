import { describe, it, expect } from "vitest";
import { checkPassword } from "../src/auth.js";

describe("checkPassword", () => {
  it("allows any request when no password is configured", () => {
    expect(checkPassword(null, undefined)).toBe(true);
  });
  it("rejects a wrong/absent cookie when a password is set", () => {
    expect(checkPassword("secret", undefined)).toBe(false);
    expect(checkPassword("secret", "vc_auth=nope")).toBe(false);
  });
  it("accepts the matching cookie value", () => {
    expect(checkPassword("secret", "a=1; vc_auth=secret; b=2")).toBe(true);
  });
});

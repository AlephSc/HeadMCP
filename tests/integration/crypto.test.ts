import { afterEach, describe, expect, it } from "vitest";
import { resetEnvForTests } from "@/lib/env";
import { isEncrypted, openSecret, resetCryptoForTests, sealSecret } from "@/server/crypto";

const KEY = "test-secret-key-0123456789";

afterEach(() => {
  process.env.HEADMCP_SECRET_KEY = KEY;
  resetEnvForTests();
  resetCryptoForTests();
});

describe("secret sealing", () => {
  it("round-trips a secret through AES-GCM", async () => {
    const sealed = await sealSecret("super-secret-token");
    expect(sealed).toBeTruthy();
    expect(isEncrypted(sealed)).toBe(true);
    expect(sealed).not.toContain("super-secret-token");
    expect(await openSecret(sealed)).toBe("super-secret-token");
  });

  it("uses a fresh IV per seal", async () => {
    const a = await sealSecret("same-value");
    const b = await sealSecret("same-value");
    expect(a).not.toBe(b);
  });

  it("passes legacy plaintext values through", async () => {
    expect(await openSecret("plain-old-secret")).toBe("plain-old-secret");
    expect(await openSecret(null)).toBeNull();
  });

  it("returns null for ciphertext when the key is absent", async () => {
    const sealed = await sealSecret("needs-key");
    delete process.env.HEADMCP_SECRET_KEY;
    resetEnvForTests();
    resetCryptoForTests();
    expect(await openSecret(sealed)).toBeNull();
  });

  it("returns null instead of throwing on corrupted ciphertext", async () => {
    expect(await openSecret("enc:v1:not-base64:also-bad")).toBeNull();
  });

  it("stores plaintext when no key is configured", async () => {
    delete process.env.HEADMCP_SECRET_KEY;
    resetEnvForTests();
    resetCryptoForTests();
    expect(await sealSecret("dev-secret")).toBe("dev-secret");
  });
});

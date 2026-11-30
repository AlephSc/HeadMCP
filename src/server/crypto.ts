import { getEnv } from "@/lib/env";

const PREFIX = "enc:v1:";

let keyPromise: Promise<CryptoKey | null> | null = null;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function getKey(): Promise<CryptoKey | null> {
  const raw = getEnv().HEADMCP_SECRET_KEY;
  if (!raw) return null;
  if (!keyPromise) {
    keyPromise = (async () => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
    })();
  }
  return keyPromise;
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/**
 * Encrypts an upstream secret for storage.
 * Without `HEADMCP_SECRET_KEY` the value is stored as-is (MVP / local dev).
 */
export async function sealSecret(plain: string | null | undefined): Promise<string | null> {
  if (!plain) return null;
  const key = await getKey();
  if (!key) return plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  return `${PREFIX}${toBase64(iv)}:${toBase64(new Uint8Array(cipher))}`;
}

/**
 * Decrypts a stored secret. Plaintext values (legacy rows) pass through.
 * A value that cannot be decrypted (e.g. rotated key) resolves to null so the
 * upstream call fails loudly in the audit log instead of using garbage.
 */
export async function openSecret(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  if (!isEncrypted(stored)) return stored;
  const key = await getKey();
  if (!key) return null;
  try {
    const [ivPart, cipherPart] = stored.slice(PREFIX.length).split(":");
    if (!ivPart || !cipherPart) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(ivPart) },
      key,
      fromBase64(cipherPart),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** Test helper. */
export function resetCryptoForTests(): void {
  keyPromise = null;
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "server";
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function redactSecret(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  if (value.length <= 8) return "***";
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

export function safeJson(value: unknown, maxLen = 4000): string {
  try {
    const str = JSON.stringify(value);
    if (str.length <= maxLen) return str;
    return str.slice(0, maxLen) + "...[truncated]";
  } catch {
    return '"[unserializable]"';
  }
}

/**
 * Locale/timezone-independent timestamp for SSR + hydration.
 * (toLocaleString() differs between the Worker and the browser and causes
 * React hydration text mismatches.)
 */
export function formatIsoShort(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return `${parsed.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

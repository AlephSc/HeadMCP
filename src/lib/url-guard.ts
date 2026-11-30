/**
 * Upstream URL + header hardening.
 *
 * The gateway fetches URLs an operator configures, so keep the obvious SSRF
 * surfaces closed: only http(s), no embedded credentials, no cloud metadata
 * endpoints, and no private/loopback targets in production unless explicitly
 * allowed (LAN device bridges need the opt-in).
 */

const METADATA_HOSTS = new Set([
  "169.254.169.254", // AWS / GCP / Azure / OpenStack metadata
  "metadata.google.internal",
  "metadata",
  "100.100.100.200", // Alibaba Cloud metadata
  "fd00:ec2::254", // AWS IMDSv2 IPv6
  "instance-data",
]);

const FORBIDDEN_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "expect",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-authenticate",
  "cookie",
  "set-cookie",
]);

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0") {
    return true;
  }
  // IPv4 ranges
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  // IPv6 unique-local / link-local
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return true;
  return false;
}

export function validateUpstreamUrl(
  raw: string,
  options: { allowPrivate?: boolean } = {},
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "baseUrl must be a valid URL";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "baseUrl must use http or https";
  }
  if (url.username || url.password) {
    return "baseUrl must not embed credentials";
  }
  const host = url.hostname.toLowerCase();
  if (METADATA_HOSTS.has(host)) {
    return `baseUrl host '${host}' is a cloud metadata endpoint and is not allowed`;
  }
  if (!options.allowPrivate && isPrivateHost(host)) {
    return `baseUrl host '${host}' is private/loopback; set HEADMCP_ALLOW_PRIVATE_UPSTREAMS=true to allow LAN bridges`;
  }
  return null;
}

export function validateHeaderName(name: string): string | null {
  if (!HEADER_NAME_RE.test(name)) return "authHeaderName must be a valid HTTP header token";
  if (FORBIDDEN_HEADERS.has(name.toLowerCase())) {
    return `authHeaderName '${name}' is reserved by the transport`;
  }
  return null;
}

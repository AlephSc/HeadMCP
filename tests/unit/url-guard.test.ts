import { describe, expect, it } from "vitest";
import { validateHeaderName, validateUpstreamUrl } from "@/lib/url-guard";

describe("validateUpstreamUrl", () => {
  it("accepts public https and http URLs", () => {
    expect(validateUpstreamUrl("https://mcp.example.com/mcp")).toBeNull();
    expect(validateUpstreamUrl("http://mcp.example.com/mcp")).toBeNull();
  });

  it("rejects non-http protocols and embedded credentials", () => {
    expect(validateUpstreamUrl("ftp://example.com/mcp")).toMatch(/http/);
    expect(validateUpstreamUrl("https://user:pass@example.com/mcp")).toMatch(/credentials/);
  });

  it("blocks cloud metadata endpoints", () => {
    expect(validateUpstreamUrl("http://169.254.169.254/latest/meta-data")).toMatch(/metadata/);
    expect(validateUpstreamUrl("http://metadata.google.internal/")).toMatch(/metadata/);
    expect(validateUpstreamUrl("http://100.100.100.200/")).toMatch(/metadata/);
  });

  it("blocks loopback and private ranges unless allowed", () => {
    expect(validateUpstreamUrl("http://localhost:8080/mcp")).toMatch(/private/);
    expect(validateUpstreamUrl("http://127.0.0.1:9000/mcp")).toMatch(/private/);
    expect(validateUpstreamUrl("http://192.168.1.10/mcp")).toMatch(/private/);
    expect(validateUpstreamUrl("http://172.20.0.5/mcp")).toMatch(/private/);
    expect(validateUpstreamUrl("http://localhost:8080/mcp", { allowPrivate: true })).toBeNull();
  });

  it("allows public 172.32+ addresses", () => {
    expect(validateUpstreamUrl("http://172.32.0.5/mcp")).toBeNull();
  });
});

describe("validateHeaderName", () => {
  it("accepts common API key headers", () => {
    expect(validateHeaderName("X-Api-Key")).toBeNull();
    expect(validateHeaderName("Authorization")).toBeNull();
    expect(validateHeaderName("x-custom_header.1")).toBeNull();
  });

  it("rejects invalid tokens", () => {
    expect(validateHeaderName("bad header")).toMatch(/valid HTTP header/);
    expect(validateHeaderName("h".repeat(65))).toMatch(/valid HTTP header/);
    expect(validateHeaderName("X-Key: injected")).toMatch(/valid HTTP header/);
  });

  it("rejects headers owned by the transport", () => {
    expect(validateHeaderName("Host")).toMatch(/reserved/);
    expect(validateHeaderName("content-length")).toMatch(/reserved/);
    expect(validateHeaderName("Connection")).toMatch(/reserved/);
    expect(validateHeaderName("Cookie")).toMatch(/reserved/);
  });
});

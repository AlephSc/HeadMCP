import { describe, expect, it } from "vitest";
import { redactSecret, safeJson, slugify } from "@/lib/utils";

describe("slugify", () => {
  it("normalises names into url-safe slugs", () => {
    expect(slugify("Filesystem Local")).toBe("filesystem-local");
    expect(slugify("  IoT / Sensors #1  ")).toBe("iot-sensors-1");
  });

  it("falls back to 'server' for names without alphanumerics", () => {
    expect(slugify("***")).toBe("server");
    expect(slugify("")).toBe("server");
  });

  it("caps the slug length", () => {
    expect(slugify("a".repeat(80)).length).toBe(48);
  });
});

describe("redactSecret", () => {
  it("hides short secrets completely", () => {
    expect(redactSecret("short")).toBe("***");
    expect(redactSecret("")).toBeUndefined();
    expect(redactSecret(undefined)).toBeUndefined();
  });

  it("keeps two leading and trailing characters for long secrets", () => {
    expect(redactSecret("abcdefghijkl")).toBe("ab***kl");
  });
});

describe("safeJson", () => {
  it("serialises and truncates oversized payloads", () => {
    const json = safeJson({ value: "x".repeat(100) }, 20);
    expect(json.endsWith("...[truncated]")).toBe(true);
    expect(json.length).toBeLessThanOrEqual(20 + "...[truncated]".length);
  });

  it("handles circular structures", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(safeJson(circular)).toBe('"[unserializable]"');
  });
});

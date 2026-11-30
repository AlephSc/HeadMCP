import { NextRequest, NextResponse } from "next/server";

export const DEFAULT_MAX_BODY_BYTES = 256 * 1024;

export type JsonReadResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

/**
 * Reads a JSON body with a hard size cap before parsing, so an oversized
 * payload cannot exhaust worker memory (Zod only runs after parsing).
 */
export async function readJson(
  request: NextRequest,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
  options: { allowEmpty?: boolean } = {},
): Promise<JsonReadResult> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, response: payloadTooLarge(maxBytes) };
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unable to read request body" }, { status: 400 }),
    };
  }

  if (text.length > maxBytes) return { ok: false, response: payloadTooLarge(maxBytes) };
  if (!text.trim()) {
    if (options.allowEmpty) return { ok: true, value: {} };
    return { ok: false, response: NextResponse.json({ error: "Empty body" }, { status: 400 }) };
  }

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }) };
  }
}

function payloadTooLarge(maxBytes: number): NextResponse {
  return NextResponse.json(
    { error: `Payload too large (max ${maxBytes} bytes)` },
    { status: 413 },
  );
}

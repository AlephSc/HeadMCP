import { NextRequest } from "next/server";
import { isAuthError, requireAdmin } from "@/server/auth";
import { listRecentEvents, type AuditCursor } from "@/server/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POLL_MS = 2000;
const HEARTBEAT_MS = 15000;
const MAX_STREAM_MS = 5 * 60 * 1000;

function parseCursor(value: string | null): AuditCursor | null {
  if (!value) return null;
  const sep = value.lastIndexOf("|");
  if (sep <= 0) return null;
  return { createdAt: value.slice(0, sep), id: value.slice(sep + 1) };
}

/**
 * Server-Sent Events stream for live status + audit updates.
 *
 * The stream polls the shared store instead of relying on in-memory pub/sub so
 * every Worker isolate and every device sees the same state.
 */
export async function GET(req: NextRequest) {
  const auth = requireAdmin(req);
  if (isAuthError(auth)) return auth;

  const url = new URL(req.url);
  const initialCursor =
    parseCursor(req.headers.get("last-event-id")) ?? parseCursor(url.searchParams.get("since"));

  const encoder = new TextEncoder();
  const startedAt = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const push = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };

      push("retry: 3000\n\n");
      let cursor = initialCursor;
      let lastBeat = Date.now();

      while (!closed && !req.signal.aborted && Date.now() - startedAt < MAX_STREAM_MS) {
        try {
          const events = await listRecentEvents(cursor, 50);
          const ordered = cursor ? events : events.slice().reverse();
          for (const event of ordered) {
            cursor = { createdAt: event.createdAt, id: event.id };
            push(`id: ${event.createdAt}|${event.id}\n`);
            push(`event: audit\n`);
            push(`data: ${JSON.stringify(event)}\n\n`);
          }
        } catch (err) {
          push(`event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : String(err) })}\n\n`);
        }

        if (Date.now() - lastBeat > HEARTBEAT_MS) {
          push(`: keep-alive ${new Date().toISOString()}\n\n`);
          lastBeat = Date.now();
        }

        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }

      if (!closed) {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

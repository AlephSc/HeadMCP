import { z } from "zod";
import { getEnv } from "@/lib/env";
import { validateHeaderName, validateUpstreamUrl } from "@/lib/url-guard";

export const mcpTransportSchema = z.enum(["streamable-http", "sse"]);
export const authTypeSchema = z.enum(["bearer", "none", "header"]);

const serverCreateBase = z.object({
  name: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().url(),
  transport: mcpTransportSchema.default("streamable-http"),
  authType: authTypeSchema.default("none"),
  authHeaderName: z.string().trim().min(1).max(120).optional(),
  authSecret: z.string().min(1).max(4096).optional(),
  enabled: z.boolean().default(true),
  timeoutMs: z.coerce.number().int().min(1000).max(120000).optional(),
  rateLimitPerMin: z.coerce.number().int().min(0).max(100000).optional(),
});

function allowPrivateUpstreams(): boolean {
  const env = getEnv();
  if (env.HEADMCP_ALLOW_PRIVATE_UPSTREAMS) return env.HEADMCP_ALLOW_PRIVATE_UPSTREAMS === "true";
  return env.NODE_ENV !== "production";
}

export const serverCreateSchema = serverCreateBase.superRefine((val, ctx) => {
  const urlError = validateUpstreamUrl(val.baseUrl, { allowPrivate: allowPrivateUpstreams() });
  if (urlError) ctx.addIssue({ code: "custom", path: ["baseUrl"], message: urlError });
  if (val.authHeaderName) {
    const headerError = validateHeaderName(val.authHeaderName);
    if (headerError) ctx.addIssue({ code: "custom", path: ["authHeaderName"], message: headerError });
  }
  if (val.authType === "bearer" && !val.authSecret) {
    ctx.addIssue({ code: "custom", path: ["authSecret"], message: "authSecret required for bearer auth" });
  }
  if (val.authType === "header") {
    if (!val.authHeaderName) {
      ctx.addIssue({ code: "custom", path: ["authHeaderName"], message: "authHeaderName required for header auth" });
    }
    if (!val.authSecret) {
      ctx.addIssue({ code: "custom", path: ["authSecret"], message: "authSecret required for header auth" });
    }
  }
});

export const serverUpdateSchema = serverCreateBase
  .partial()
  .extend({ enabled: z.boolean().optional() })
  .superRefine((val, ctx) => {
    if (val.baseUrl) {
      const urlError = validateUpstreamUrl(val.baseUrl, { allowPrivate: allowPrivateUpstreams() });
      if (urlError) ctx.addIssue({ code: "custom", path: ["baseUrl"], message: urlError });
    }
    if (val.authHeaderName) {
      const headerError = validateHeaderName(val.authHeaderName);
      if (headerError) ctx.addIssue({ code: "custom", path: ["authHeaderName"], message: headerError });
    }
  });

export type ServerCreateInput = z.infer<typeof serverCreateSchema>;
export type ServerUpdateInput = z.infer<typeof serverUpdateSchema>;

export const toolCallSchema = z.object({
  namespacedName: z.string().min(1).max(240),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

export const deviceEventSchema = z.object({
  serverId: z.string().min(1).max(120).optional(),
  serverSlug: z.string().min(1).max(120).optional(),
  kind: z.string().trim().min(1).max(80).default("state"),
  payload: z.unknown().optional(),
});

export const logsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  after: z.string().optional(),
  serverId: z.string().optional(),
});

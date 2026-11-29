import { z } from "zod";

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
});

export const serverCreateSchema = serverCreateBase.superRefine((val, ctx) => {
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

export const serverUpdateSchema = serverCreateBase.partial().extend({
  enabled: z.boolean().optional(),
});

export type ServerCreateInput = z.infer<typeof serverCreateSchema>;
export type ServerUpdateInput = z.infer<typeof serverUpdateSchema>;

export const toolCallSchema = z.object({
  tool: z.string().min(1).max(200),
  arguments: z.record(z.unknown()).default({}),
});

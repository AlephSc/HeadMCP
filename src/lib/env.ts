import { z } from "zod";
import { getCloudflareContext } from "@opennextjs/cloudflare";

const envSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  HEADMCP_ADMIN_TOKEN: z.string().min(16).optional(),
  HEADMCP_MCP_TOKEN: z.string().min(16).optional(),
  HEADMCP_DEVICE_TOKEN: z.string().min(16).optional(),
  HEADMCP_SECRET_KEY: z.string().min(16).optional(),
  HEADMCP_ALLOW_PRIVATE_UPSTREAMS: z.enum(["true", "false"]).optional(),
  HEADMCP_DB_PATH: z.string().default("./data/headmcp.db"),
  HEADMCP_DRIVER: z.enum(["sqlite", "d1"]).optional(),
  HEADMCP_COMMAND_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

/**
 * Workers secrets/vars live on the Cloudflare context, not in `process.env`,
 * so merge both sources before validating.
 */
function envSource(): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...process.env };
  try {
    const env = getCloudflareContext()?.env as Record<string, unknown> | undefined;
    if (env) {
      for (const [key, value] of Object.entries(env)) {
        if (typeof value === "string") merged[key] = value;
      }
    }
  } catch {
    // Outside a Cloudflare context (vitest, plain node, next dev).
  }
  return merged;
}

export function getEnv(): AppEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(envSource());
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${msg}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: drop cached env so changed process.env values are re-read. */
export function resetEnvForTests(): void {
  cached = null;
}

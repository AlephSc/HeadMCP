import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll } from "vitest";

const TMP_DIR = path.resolve(__dirname, ".tmp");
mkdirSync(TMP_DIR, { recursive: true });

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.HEADMCP_DRIVER = "sqlite";
process.env.HEADMCP_DB_PATH = path.join(TMP_DIR, `headmcp-${process.pid}-${Date.now()}.db`);
process.env.HEADMCP_ADMIN_TOKEN = "test-admin-token-0123456789";
process.env.HEADMCP_MCP_TOKEN = "test-mcp-token-0123456789";
process.env.HEADMCP_DEVICE_TOKEN = "test-device-token-0123456789";
process.env.HEADMCP_SECRET_KEY = "test-secret-key-0123456789";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
process.env.HEADMCP_COMMAND_TIMEOUT_MS = "30000";

afterAll(() => {
  try {
    rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors on Windows file locks
  }
});

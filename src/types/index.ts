export type McpTransport = "streamable-http" | "sse";
export type ServerStatus = "online" | "offline" | "error" | "unknown";
export type AuthType = "bearer" | "none" | "header";

export interface McpServerConfig {
  id: string;
  name: string;
  slug: string;
  baseUrl: string;
  transport: McpTransport;
  authType: AuthType;
  authHeaderName?: string;
  authSecret?: string; // server-only; never return to client
  enabled: boolean;
  status: ServerStatus;
  lastSeenAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolDescriptor {
  serverId: string;
  serverSlug: string;
  name: string;
  namespacedName: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface CommandLogEntry {
  id: string;
  serverId: string;
  toolName: string;
  status: "pending" | "ok" | "error" | "timeout";
  durationMs?: number;
  createdAt: string;
  requestRedacted?: Record<string, unknown>;
  responseRedacted?: Record<string, unknown>;
  errorMessage?: string;
}

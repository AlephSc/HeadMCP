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
  authSecret?: string; // server-only; never returned to clients
  enabled: boolean;
  status: ServerStatus;
  lastSeenAt?: string;
  timeoutMs?: number;
  rateLimitPerMin?: number;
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

export interface PublicServer extends Omit<McpServerConfig, "authSecret"> {
  hasSecret?: boolean;
  toolCount?: number;
}

export const GATEWAY_TOOL_PREFIX = "headmcp";
export const GATEWAY_TOOLS = [
  "headmcp__list_servers",
  "headmcp__list_tools",
  "headmcp__call_tool",
  "headmcp__server_status",
] as const;

export interface AuditEvent {
  id: string;
  createdAt: string;
  kind: string;
  actor?: string;
  serverId?: string;
  serverName?: string;
  toolName?: string;
  status?: string;
  durationMs?: number;
  request?: unknown;
  response?: unknown;
  errorMessage?: string;
}

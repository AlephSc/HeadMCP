// HeadMCP demo upstream: a stateless MCP server over streamable HTTP.
// Deployed three times (TOOLSET=a|b|c) to prove multi-backend aggregation,
// tool namespacing, and cross-server name collisions.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });

const TOOLSETS = {
  a: {
    name: "demo-sensors",
    tools: [
      { name: "list_devices", description: "List demo sensor devices", handler: () => ({ devices: ["sensor-1", "sensor-2"] }) },
      { name: "read_temperature", description: "Read temperature (C)", handler: () => ({ celsius: 24.5 + Math.random() }) },
      { name: "read_humidity", description: "Read relative humidity (%)", handler: () => ({ percent: 61 }) },
      { name: "read_co2", description: "Read CO2 (ppm)", handler: () => ({ ppm: 780 }) },
      { name: "set_led", description: "Turn the demo LED on/off", handler: (args) => ({ led: args.on ?? true, source: "sensors" }) },
      { name: "device_info", description: "Firmware + uptime info", handler: () => ({ firmware: "1.4.2", uptimeS: 12345 }) },
    ],
  },
  b: {
    name: "demo-actuators",
    tools: [
      { name: "set_led", description: "Set LED colour (collides with sensors.set_led)", handler: (args) => ({ colour: args.colour ?? "teal", source: "actuators" }) },
      { name: "set_relay", description: "Switch a relay", handler: (args) => ({ relay: args.id ?? 1, on: args.on ?? false }) },
      { name: "read_state", description: "Read actuator state", handler: () => ({ relay1: false, relay2: true }) },
      { name: "calibrate", description: "Run actuator calibration", handler: () => ({ calibrated: true }) },
      { name: "reboot", description: "Reboot the demo device", handler: () => ({ rebooting: true }) },
    ],
  },
  c: {
    name: "demo-utility",
    tools: [
      { name: "echo", description: "Echo the provided payload", handler: (args) => ({ echo: args }) },
      { name: "add", description: "Add two numbers", handler: (args) => ({ sum: Number(args.a ?? 0) + Number(args.b ?? 0) }) },
      { name: "now", description: "Current UTC time", handler: () => ({ now: new Date().toISOString() }) },
      { name: "uuid", description: "Random UUID", handler: () => ({ uuid: crypto.randomUUID() }) },
      { name: "random_int", description: "Random integer in [min,max]", handler: (args) => ({ value: Math.floor(Math.random() * ((args.max ?? 100) - (args.min ?? 0) + 1)) + (args.min ?? 0) }) },
      { name: "hash", description: "SHA-256 hex digest of text", handler: async (args) => {
        const data = new TextEncoder().encode(String(args.text ?? ""));
        const digest = await crypto.subtle.digest("SHA-256", data);
        return { hex: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") };
      } },
      { name: "sleep", description: "Sleep for ms then return", handler: async (args) => {
        await new Promise((resolve) => setTimeout(resolve, Math.min(Number(args.ms ?? 100), 2000)));
        return { sleptMs: args.ms ?? 100 };
      } },
      { name: "fail_demo", description: "Always throws, to exercise error handling", handler: () => { throw new Error("demo failure"); } },
      { name: "counter", description: "Deterministic counter for idempotency checks", handler: (args) => ({ count: args.n ?? 0 }) },
    ],
  },
};

function buildServer(toolset) {
  const server = new Server(
    { name: toolset.name, version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolset.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { type: "object", properties: { text: { type: "string" }, n: { type: "number" }, ms: { type: "number" } } },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = toolset.tools.find((item) => item.name === request.params.name);
    if (!tool) return { ...text({ error: `unknown tool ${request.params.name}` }), isError: true };
    try {
      return text(await tool.handler(request.params.arguments ?? {}));
    } catch (err) {
      return { ...text({ error: err instanceof Error ? err.message : String(err) }), isError: true };
    }
  });

  return server;
}

const worker = {
  async fetch(request, env) {
    const key = (env.TOOLSET ?? "a").toLowerCase();
    const toolset = TOOLSETS[key] ?? TOOLSETS.a;

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = buildServer(toolset);
    await server.connect(transport);

    try {
      return await transport.handleRequest(request);
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  },
};

export default worker;

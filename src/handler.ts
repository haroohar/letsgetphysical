/**
 * HTTP handler shared by the Vercel function (api/mcp.js) and the local dev server.
 * Stateless Streamable HTTP with JSON responses.
 *
 * Access: the MCP URL ends in a secret, /mcp/<ACCESS_TOKEN>. Anyone with the URL can send
 * requests; change the token to cut access.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { appsScriptDrive, unconfiguredDrive, type Drive } from "./drive.js";
import { log } from "./log.js";
import { PRODIGI_SANDBOX_URL, prodigiClient, unconfiguredProdigi, type Prodigi } from "./prodigi.js";
import { createServer } from "./server.js";

export interface Env {
  accessToken: string;
  drive: Drive;
  prodigi: Prodigi;
}

export function envFromProcess(env = process.env): Env {
  if (!env.ACCESS_TOKEN) throw new Error("Missing environment variable ACCESS_TOKEN");
  return {
    accessToken: env.ACCESS_TOKEN,
    drive: env.DRIVE_BRIDGE_URL && env.DRIVE_BRIDGE_SECRET ? appsScriptDrive(env.DRIVE_BRIDGE_URL, env.DRIVE_BRIDGE_SECRET) : unconfiguredDrive,
    // Sandbox unless PRODIGI_API_URL points at https://api.prodigi.com/v4.0.
    prodigi: env.PRODIGI_API_KEY ? prodigiClient(env.PRODIGI_API_KEY.trim(), env.PRODIGI_API_URL ?? PRODIGI_SANDBOX_URL) : unconfiguredProdigi,
  };
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body !== undefined) return req.body; // Vercel has already parsed it
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1024 * 1024) throw new Error("request body too large");
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export async function handleMcp(req: IncomingMessage & { body?: unknown }, res: ServerResponse, token: string | undefined, env: Env): Promise<void> {
  if (!token || !tokenMatches(token, env.accessToken)) return sendJson(res, 404, { error: "not found" });
  if (req.method !== "POST") return sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });

  const server = createServer({ drive: env.drive, prodigi: env.prodigi });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, await readBody(req));
  } catch (err) {
    log("mcp.error", { error: String(err) });
    if (!res.headersSent) sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
  }
}

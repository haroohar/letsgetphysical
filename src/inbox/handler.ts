/**
 * HTTP handler for the print inbox, shared by the Vercel function (api/mcp.js) and the
 * local dev server. Stateless Streamable HTTP with JSON responses.
 *
 * Access: the MCP URL carries a secret path segment, /mcp/<INBOX_ACCESS_TOKEN>. Anyone you
 * give the URL to can send images; rotate the token to cut access.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { log } from "../log.js";
import { appsScriptSink, SinkError, type ImageSink } from "./drive.js";
import { createInboxServer } from "./server.js";

export interface InboxEnv {
  accessToken: string;
  sink: ImageSink;
}

export function inboxEnvFromProcess(env = process.env): InboxEnv {
  if (!env.INBOX_ACCESS_TOKEN) throw new Error("Missing environment variable INBOX_ACCESS_TOKEN");
  const sink: ImageSink =
    env.DRIVE_BRIDGE_URL && env.DRIVE_BRIDGE_SECRET
      ? appsScriptSink(env.DRIVE_BRIDGE_URL, env.DRIVE_BRIDGE_SECRET)
      : {
          async save() {
            throw new SinkError("Drive bridge not configured (set DRIVE_BRIDGE_URL and DRIVE_BRIDGE_SECRET)");
          },
        };
  return { accessToken: env.INBOX_ACCESS_TOKEN, sink };
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body !== undefined) return req.body; // already parsed (Vercel, express.json)
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1024 * 1024) throw new Error("request too large");
    chunks.push(c as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export async function handleInbox(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  token: string | undefined,
  env: InboxEnv,
): Promise<void> {
  if (!token || !tokenMatches(token, env.accessToken)) {
    return json(res, 404, { error: "not found" });
  }
  if (req.method !== "POST") {
    return json(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  }
  const server = createInboxServer({
    sink: env.sink,
    download: { mode: "live", allowedImageHosts: [], maxImageBytes: 20 * 1024 * 1024 },
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, await readBody(req));
  } catch (err) {
    log("inbox.error", { error: String(err) });
    if (!res.headersSent) json(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
  }
}

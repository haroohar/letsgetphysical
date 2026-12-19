/**
 * HTTP handler shared by the Vercel function (api/mcp.js) and the local dev server.
 * Stateless Streamable HTTP with JSON responses.
 *
 * Access: the MCP URL ends in a secret. Either the shared ACCESS_TOKEN (the original link)
 * or the token of a connector link made in /admin/links, which can be turned off one by one.
 *
 * Each request is logged to the usage table: which link, which chat app, and a scrambled
 * person ID (HMAC of ChatGPT's anonymous `openai/subject`). Never names or emails.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Db, postgresSql, SHARED_LINK_ID } from "./db.js";
import { noMailer, resendMailer, type Mailer } from "./email.js";
import { log } from "./log.js";
import { PRODIGI_SANDBOX_URL, prodigiClient, unconfiguredProdigi, type Prodigi } from "./prodigi.js";
import { createServer, type CallContext } from "./server.js";
import { blobStorage, unconfiguredStorage, type Storage } from "./storage.js";

export interface Env {
  accessToken: string;
  storage: Storage;
  prodigi: Prodigi;
  db?: Db;
  mailer?: Mailer;
  /** Secret for scrambling person IDs; defaults to the access token. */
  personSecret?: string;
  /** Public base URL of the site, e.g. https://letsgetphysical-beta.vercel.app */
  siteUrl?: string;
}

export function dbFromProcess(env = process.env): Db | undefined {
  const url = env.DATABASE_URL ?? env.POSTGRES_URL;
  return url ? new Db(postgresSql(url)) : undefined;
}

export function mailerFromProcess(env = process.env): Mailer {
  return env.RESEND_API_KEY && env.ALERT_EMAIL ? resendMailer(env.RESEND_API_KEY.trim(), env.ALERT_EMAIL.trim(), env.EMAIL_FROM) : noMailer;
}

export function siteUrlFromProcess(env = process.env): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, "");
  const host = env.VERCEL_PROJECT_PRODUCTION_URL ?? env.VERCEL_URL;
  return host ? `https://${host}` : `http://localhost:${env.PORT ?? 8787}`;
}

export function envFromProcess(env = process.env): Env {
  if (!env.ACCESS_TOKEN) throw new Error("Missing environment variable ACCESS_TOKEN");
  return {
    accessToken: env.ACCESS_TOKEN,
    storage: env.BLOB_READ_WRITE_TOKEN ? blobStorage(env.BLOB_READ_WRITE_TOKEN) : unconfiguredStorage,
    // Sandbox unless PRODIGI_API_URL points at https://api.prodigi.com/v4.0.
    prodigi: env.PRODIGI_API_KEY ? prodigiClient(env.PRODIGI_API_KEY.trim(), env.PRODIGI_API_URL ?? PRODIGI_SANDBOX_URL) : unconfiguredProdigi,
    db: dbFromProcess(env),
    mailer: mailerFromProcess(env),
    personSecret: env.PERSON_HASH_SECRET,
    siteUrl: siteUrlFromProcess(env),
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

/** Which connector link a token belongs to, or null if none (then the request gets a 404). */
async function resolveLink(token: string | undefined, env: Env): Promise<{ id: string; name: string | null } | null> {
  if (!token) return null;
  if (tokenMatches(token, env.accessToken)) return { id: SHARED_LINK_ID, name: null };
  if (!env.db) return null;
  try {
    return await env.db.linkForToken(token);
  } catch (err) {
    log("link.lookup_failed", { error: String(err) });
    return null;
  }
}

/** The chat app, from the client's name on `initialize` or its user agent. */
export function clientName(userAgent: string | undefined, clientInfoName?: string): string | null {
  const s = `${clientInfoName ?? ""} ${userAgent ?? ""}`.toLowerCase();
  if (s.includes("openai") || s.includes("chatgpt")) return "ChatGPT";
  if (s.includes("claude") || s.includes("anthropic")) return "Claude";
  if (s.includes("gemini") || s.includes("google")) return "Gemini";
  if (s.includes("cursor")) return "Cursor";
  return clientInfoName?.trim() ? clientInfoName.trim().slice(0, 40) : null;
}

export function personId(subject: unknown, secret: string): string | null {
  if (typeof subject !== "string" || !subject) return null;
  return createHmac("sha256", secret).update(subject).digest("hex").slice(0, 24);
}

interface RpcMessage {
  method?: string;
  params?: { name?: string; clientInfo?: { name?: string }; _meta?: Record<string, unknown> };
}

export async function handleMcp(req: IncomingMessage & { body?: unknown }, res: ServerResponse, token: string | undefined, env: Env): Promise<void> {
  const link = await resolveLink(token, env);
  if (!link) return sendJson(res, 404, { error: "not found" });
  if (req.method !== "POST") return sendJson(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });

  let body: unknown;
  try {
    body = await readBody(req);
  } catch (err) {
    return sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: String(err) }, id: null });
  }
  const msg: RpcMessage = (Array.isArray(body) ? body[0] : body) ?? {};
  const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;
  const ctx: CallContext = {
    linkId: link.id,
    linkName: link.name,
    client: clientName(ua, msg.params?.clientInfo?.name),
    who: personId(msg.params?._meta?.["openai/subject"], env.personSecret ?? env.accessToken),
  };
  // Tool calls are logged by the server with their outcome; here, connecting and loading tools.
  const connectEvent = msg.method === "initialize" ? "connect" : msg.method === "tools/list" ? "list_tools" : null;
  if (connectEvent && env.db) {
    await env.db.logUsage({ event: connectEvent, link_id: ctx.linkId, client: ctx.client, who: ctx.who }).catch((err) => log("usage.log_failed", { error: String(err) }));
  }

  const server = createServer({ storage: env.storage, prodigi: env.prodigi, db: env.db, mailer: env.mailer, ctx, adminUrl: `${env.siteUrl ?? ""}/admin` });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    log("mcp.error", { error: String(err) });
    if (!res.headersSent) sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
  }
}

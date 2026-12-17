import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcp } from "../src/handler.js";
import { prodigiClient } from "../src/prodigi.js";
import { fakeProdigi, RECIPIENT, recordingStorage } from "./helpers.js";

const servers: Server[] = [];
async function listen(handler: Parameters<typeof createServer>[1]) {
  const s = createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
afterAll(() => servers.forEach((s) => s.close()));

describe("HTTP endpoint", () => {
  const { storage, saved } = recordingStorage();
  let base: string;
  beforeAll(async () => {
    base = await listen((req, res) => void handleMcp(req, res, /^\/mcp\/([^/?]+)/.exec(req.url ?? "")?.[1], { accessToken: "tok", storage, prodigi: fakeProdigi().prodigi }));
  });

  it("answers 404 without the right token", async () => {
    expect((await fetch(`${base}/mcp/nope`, { method: "POST", body: "{}" })).status).toBe(404);
    expect((await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status).toBe(404);
  });

  it("serves MCP over Streamable HTTP and only downloads https links", async () => {
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/tok`)));
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["get_price", "request_print"]);
    const res = await client.callTool({
      name: "request_print",
      arguments: { image_url: "http://example.com/a.png", size: "30x40cm", frame_color: "black", recipient: RECIPIENT },
    });
    expect((res.structuredContent as { error_code: string }).error_code).toBe("download_failed");
    expect(saved).toHaveLength(0);
    await client.close();
  });
});

describe("Prodigi client", () => {
  it("sends a quote request and reads the cost summary", async () => {
    let seen: { key?: string; body?: any } = {};
    const url = await listen(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      seen = { key: req.headers["x-api-key"] as string, body: JSON.parse(Buffer.concat(chunks).toString()) };
      const m = (amount: string) => ({ amount, currency: "USD" });
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          outcome: "Created",
          issues: [{ errorCode: "destinationCountryCode.UsSalesTaxWarning" }],
          quotes: [{ shipmentMethod: "Standard", costSummary: { items: m("51.00"), shipping: m("12.50"), totalTax: m("0.00"), totalCost: m("63.50") } }],
        }),
      );
    });
    const q = await prodigiClient("k123", url).quote({ sku: "GLOBAL-CFP-12X16", copies: 1, color: "black", shippingMethod: "standard", countryCode: "US", currency: "USD" });
    expect(seen.key).toBe("k123");
    expect(seen.body).toEqual({
      shippingMethod: "standard",
      destinationCountryCode: "US",
      currencyCode: "USD",
      items: [{ sku: "GLOBAL-CFP-12X16", copies: 1, attributes: { color: "black" }, assets: [{ printArea: "default" }] }],
    });
    expect(q.total).toEqual({ amount: 63.5, currency: "USD" });
    expect(q.issues).toEqual(["destinationCountryCode.UsSalesTaxWarning"]);
  });

  it("raises on a failed quote", async () => {
    const url = await listen((_req, res) => res.writeHead(400).end(JSON.stringify({ outcome: "ValidationFailed", failures: { sku: ["invalid"] } })));
    await expect(prodigiClient("k", url).quote({ sku: "X", copies: 1, color: "black", shippingMethod: "standard", countryCode: "US", currency: "USD" })).rejects.toThrow(/ValidationFailed/);
  });
});

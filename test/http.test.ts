import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsScriptDrive } from "../src/drive.js";
import { handleMcp } from "../src/handler.js";
import { RECIPIENT, recordingDrive } from "./helpers.js";

const servers: Server[] = [];
async function listen(handler: Parameters<typeof createServer>[1]) {
  const s = createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
afterAll(() => servers.forEach((s) => s.close()));

describe("HTTP endpoint", () => {
  const { drive, saved } = recordingDrive();
  let base: string;
  beforeAll(async () => {
    base = await listen((req, res) => void handleMcp(req, res, /^\/mcp\/([^/?]+)/.exec(req.url ?? "")?.[1], { accessToken: "tok", drive }));
  });

  it("answers 404 without the right token", async () => {
    expect((await fetch(`${base}/mcp/nope`, { method: "POST", body: "{}" })).status).toBe(404);
    expect((await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status).toBe(404);
  });

  it("serves MCP over Streamable HTTP and only downloads https links", async () => {
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/tok`)));
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["request_print"]);
    const res = await client.callTool({
      name: "request_print",
      arguments: { image_url: "http://example.com/a.png", size: "30x40cm", frame_color: "black", recipient: RECIPIENT },
    });
    expect((res.structuredContent as { error_code: string }).error_code).toBe("download_failed");
    expect(saved).toHaveLength(0);
    await client.close();
  });
});

describe("Apps Script Drive bridge client", () => {
  it("follows the Apps Script redirect and sends the files", async () => {
    let posted: any;
    const url = await listen(async (req, res) => {
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        posted = JSON.parse(Buffer.concat(chunks).toString());
        res.writeHead(302, { location: "/result" }).end();
      } else {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, folderId: "f9" }));
      }
    });
    const out = await appsScriptDrive(`${url}/exec`, "s3cret").saveRequest("req 1", [{ name: "image.png", mimeType: "image/png", bytes: Buffer.from("hi") }]);
    expect(out).toEqual({ folderId: "f9" });
    expect(posted).toEqual({ secret: "s3cret", folderName: "req 1", files: [{ name: "image.png", mimeType: "image/png", data: Buffer.from("hi").toString("base64") }] });
  });

  it("raises when the bridge refuses", async () => {
    const url = await listen((_req, res) => res.writeHead(200).end(JSON.stringify({ ok: false, error: "forbidden" })));
    await expect(appsScriptDrive(url, "x").saveRequest("r", [])).rejects.toThrow(/forbidden/);
  });
});

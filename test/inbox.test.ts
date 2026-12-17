import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsScriptSink, SinkError, type SaveRequest } from "../src/inbox/drive.js";
import { handleInbox } from "../src/inbox/handler.js";

const TOKEN = "test-token-123";
const saved: SaveRequest[] = [];
const servers: Server[] = [];
let files: string;
let base: string;

async function listen(s: Server) {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  const png = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#c84" } }).png().toBuffer();
  const assets: Record<string, Buffer> = { "/art.png": png, "/notes.txt": Buffer.from("hello") };
  files = await listen(createServer((req, res) => {
    const body = assets[(req.url ?? "").split("?")[0]!];
    if (!body) return void res.writeHead(404).end();
    res.writeHead(200).end(body);
  }));
  const sink = {
    async save(r: SaveRequest) {
      saved.push(r);
      return { fileId: "drive_1", name: r.filename };
    },
  };
  base = await listen(createServer((req, res) => {
    const m = /^\/mcp\/([^/?]+)/.exec(req.url ?? "");
    void handleInbox(req, res, m?.[1], { accessToken: TOKEN, sink });
  }));
});

afterAll(() => servers.forEach((s) => s.close()));

async function client() {
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${TOKEN}`)));
  return c;
}

describe("print inbox", () => {
  it("hides the server behind the access token", async () => {
    const res = await fetch(`${base}/mcp/wrong`, { method: "POST", body: "{}" });
    expect(res.status).toBe(404);
  });

  it("exposes one tool that takes a ChatGPT file or a link", async () => {
    const c = await client();
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(["send_image_for_print"]);
    expect(tools[0]!._meta?.["openai/fileParams"]).toEqual(["image"]);
    await c.close();
  });

  it("only downloads https links", async () => {
    const c = await client();
    const res = await c.callTool({ name: "send_image_for_print", arguments: { image_url: `${files}/art.png` } });
    expect(res.isError).toBe(true);
    expect((res.structuredContent as { error_code: string }).error_code).toBe("download_failed");
    expect(saved).toHaveLength(0);
    await c.close();
  });

  it("refuses a request with no image", async () => {
    const c = await client();
    const res = await c.callTool({ name: "send_image_for_print", arguments: { note: "hi" } });
    expect(res.isError).toBe(true);
    expect((res.structuredContent as { error_code: string }).error_code).toBe("no_image");
    await c.close();
  });
});

describe("print inbox tool", async () => {
  const { createInboxServer } = await import("../src/inbox/server.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const png = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#c84" } }).png().toBuffer();

  async function call(args: Record<string, unknown>, opts: { bytes?: Buffer; fail?: boolean } = {}) {
    const got: SaveRequest[] = [];
    const server = createInboxServer({
      sink: {
        async save(r) {
          if (opts.fail) throw new SinkError("down");
          got.push(r);
          return { fileId: "f1", name: r.filename };
        },
      },
      download: { mode: "live", allowedImageHosts: [], maxImageBytes: 1e6 },
      fetchImage: async () => opts.bytes ?? png,
      now: () => new Date("2026-12-17T10:20:30Z"),
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: "t", version: "0" });
    await c.connect(b);
    const res = await c.callTool({ name: "send_image_for_print", arguments: args });
    await c.close();
    return { res, out: res.structuredContent as Record<string, any>, got };
  }

  it("saves a ChatGPT file with a timestamped name and the note", async () => {
    const { res, out, got } = await call({ image: { download_url: "https://files.example/x?sig=1" }, note: "50 × 70, black frame" });
    expect(res.isError).toBeFalsy();
    expect(out.request_id).toMatch(/^pr_20261217_[0-9a-f]{8}$/);
    expect(got[0]!.filename).toBe(`2026-12-17-10-20-30 ${out.request_id}.png`);
    expect(got[0]!.mimeType).toBe("image/png");
    expect(got[0]!.description).toContain("Note: 50 × 70, black frame");
  });

  it("accepts an image_url from other clients", async () => {
    const { out } = await call({ image_url: "https://example.com/a.png" });
    expect(out.ok).toBe(true);
  });

  it("refuses files that aren't images", async () => {
    const { res, out, got } = await call({ image_url: "https://example.com/a.txt" }, { bytes: Buffer.from("not an image") });
    expect(res.isError).toBe(true);
    expect(out.error_code).toBe("unsupported_format");
    expect(got).toHaveLength(0);
  });

  it("reports a Drive failure instead of claiming success", async () => {
    const { res, out } = await call({ image_url: "https://example.com/a.png" }, { fail: true });
    expect(res.isError).toBe(true);
    expect(out.error_code).toBe("save_failed");
  });
});

describe("Apps Script sink", () => {
  it("follows the Apps Script redirect and reads the result", async () => {
    let posted: Record<string, string> | undefined;
    const url = await listen(createServer(async (req, res) => {
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        posted = JSON.parse(Buffer.concat(chunks).toString());
        res.writeHead(302, { location: "/result" }).end();
      } else {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, id: "abc", name: "x.png" }));
      }
    }));
    const out = await appsScriptSink(`${url}/exec`, "s3cret").save({ filename: "x.png", mimeType: "image/png", bytes: Buffer.from("hi"), description: "d" });
    expect(out).toEqual({ fileId: "abc", name: "x.png" });
    expect(posted).toMatchObject({ secret: "s3cret", filename: "x.png", data: Buffer.from("hi").toString("base64") });
  });

  it("raises when the bridge refuses", async () => {
    const url = await listen(createServer((_req, res) => res.writeHead(200).end(JSON.stringify({ ok: false, error: "forbidden" }))));
    await expect(appsScriptSink(url, "x").save({ filename: "a", mimeType: "image/png", bytes: Buffer.from(""), description: "" })).rejects.toThrow(/forbidden/);
  });
});

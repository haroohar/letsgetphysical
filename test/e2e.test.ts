/**
 * Phase 1 exit check, end to end over real HTTP: an MCP client calls prepare_print with a
 * fileParams-style image whose download URL points at a local file server, then previews,
 * checks out (test mode) and reads the order status.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/store.js";
import { cleanVision, downMetrics, fakeMetrics, fakeReviewer } from "./fakes.js";

const images: Record<string, Buffer> = {};
let fileServer: Server;
let appServer: Server;
let fileBase: string;
let appBase: string;
let client: Client;
let downApp: ReturnType<typeof createApp>;

// `tag` changes one pixel value so fakes can tell test images apart by content.
async function solid(width: number, height: number, tag = 0) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 + tag } } }).png().toBuffer();
}

async function tagOf(png: Buffer): Promise<number> {
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return data[2]! - 60;
}

beforeAll(async () => {
  images["portrait.png"] = await solid(1024, 1536);
  images["tiny.png"] = await solid(400, 600);
  images["notimage.png"] = Buffer.from("hello");
  images["blocky.png"] = await solid(1024, 1536, 1);
  images["letterbox.png"] = await solid(1536, 1536, 2);
  images["watermark.png"] = await solid(1024, 1536, 3);
  fileServer = createServer((req, res) => {
    const name = (req.url ?? "").split("?")[0]!.slice(1);
    const body = images[name];
    if (!body) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "image/png", "content-length": body.length }).end(body);
  });
  await new Promise<void>((r) => fileServer.listen(0, "127.0.0.1", r));
  fileBase = `http://127.0.0.1:${(fileServer.address() as AddressInfo).port}`;

  appServer = createServer();
  await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
  appBase = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
  const config = loadConfig({ PUBLIC_BASE_URL: appBase });
  // Fake worker and reviewer keyed on each test image's tag.
  const metrics = {
    async compute(png: Buffer) {
      const tag = await tagOf(png);
      return fakeMetrics((w, h) =>
        tag === 1 ? { blockiness: 2 }
        : tag === 2 && h === 1536 ? { borders: { top: 0.125, bottom: 0.125, left: 0, right: 0, px: { top: 192, bottom: 192, left: 0, right: 0 } } }
        : {},
      ).compute(png);
    },
  };
  const watermarked = fakeReviewer(cleanVision({ watermark: { present: true, confidence: 0.9, where: "bottom right", detail: "iStock" } }));
  const clean = fakeReviewer();
  const semantic = {
    versions: clean.versions,
    async moderate(png: Buffer) { return clean.moderate(); },
    async review(png: Buffer, ctx: object) {
      return (await tagOf(png)) === 3 ? watermarked.review() : clean.review();
    },
  };
  appServer.on("request", createApp(config, new Store(), { gate: { metrics, semantic } }));
  downApp = createApp(config, new Store(), { gate: { metrics: downMetrics, semantic } });

  client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${appBase}/mcp`)));
});

afterAll(async () => {
  await client?.close();
  fileServer?.close();
  appServer?.close();
});

type Out = Record<string, any>;
async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  return { isError: Boolean(res.isError), out: res.structuredContent as Out };
}

describe("phase 1 flow", () => {
  it("exposes the five tools plus the widget-only upload tool, with the PRD annotations", async () => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(Object.keys(byName).sort()).toEqual(
      ["checkout", "list_products", "order_status", "prepare_print", "preview_print", "upload_image"],
    );
    expect(byName.prepare_print!._meta?.["openai/fileParams"]).toEqual(["image"]);
    expect(byName.prepare_print!.annotations?.readOnlyHint).toBe(true);
    expect(byName.checkout!.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true, idempotentHint: false });
    expect(byName.upload_image!._meta?.["openai/visibility"]).toBe("private");
  });

  it("serves the widget resource", async () => {
    const { contents } = await client.readResource({ uri: "ui://widget/print-v1.html" });
    expect(contents[0]!.mimeType).toBe("text/html+skybridge");
    expect(String((contents[0] as { text: string }).text)).toContain("Test mode");
  });

  it("asks for an upload when no image arrives", async () => {
    const { out } = await call("prepare_print", { intent: "framed" });
    expect(out.needs_image).toBe(true);
  });

  it("asks for an upload when the download fails", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/missing.png`, file_id: "f1" } });
    expect(out.needs_image).toBe(true);
    expect(out.error_code).toBe("download_failed");
  });

  it("returns fix_needed for an image too small for any size", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/tiny.png?sig=abc`, file_id: "f2" } });
    expect(out.verdict).toBe("fix_needed");
    expect(out.reasons[0].code).toBe("too_few_pixels");
    expect(out.regeneration_prompt).toBeTruthy();
    expect(out.allowed_sizes).toEqual([]);
  });

  it("returns fix_needed for a file that isn't an image", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/notimage.png` } });
    expect(out.verdict).toBe("fix_needed");
    expect(out.reasons[0].code).toBe("undecodable");
  });

  it("runs prepare → preview → checkout → status for a good image", async () => {
    const prep = await call("prepare_print", { image: { download_url: `${fileBase}/portrait.png?sig=abc`, file_id: "f3" } });
    expect(prep.out.verdict).toBe("pass");
    expect(prep.out.allowed_sizes).toHaveLength(3);
    expect(prep.out.environment).toBe("test");

    // Same bytes again reuse the artwork.
    const again = await call("prepare_print", { image: { download_url: `${fileBase}/portrait.png?sig=xyz` } });
    expect(again.out.artwork_id).toBe(prep.out.artwork_id);

    const products = await call("list_products", { artwork_id: prep.out.artwork_id });
    expect(products.out.sizes.every((s: Out) => s.available)).toBe(true);

    const prev = await call("preview_print", { artwork_id: prep.out.artwork_id, sku: "STUB-FRA-50x70", frame: "black" });
    expect(prev.isError).toBe(false);
    expect(prev.out.confirmation_token).toMatch(/^ct_/);
    const png = await fetch(prev.out.mockup_url);
    expect(png.status).toBe(200);
    const meta = await sharp(Buffer.from(await png.arrayBuffer())).metadata();
    expect(meta.height! > meta.width!).toBe(true);

    const zoomed = await call("preview_print", { artwork_id: prep.out.artwork_id, sku: "STUB-FRA-50x70", frame: "white", crop: { x: 0.5, y: 0.5, scale: 1.5 } });
    expect(zoomed.isError).toBe(true);

    const bad = await call("checkout", { confirmation_token: "ct_nope" });
    expect(bad.isError).toBe(true);

    const co = await call("checkout", { confirmation_token: prev.out.confirmation_token });
    expect(co.out.order_id).toMatch(/^ord_/);
    expect(co.out.environment).toBe("test");
    const co2 = await call("checkout", { confirmation_token: prev.out.confirmation_token });
    expect(co2.out.order_id).toBe(co.out.order_id);

    const st = await call("order_status", { order_id: co.out.order_id });
    expect(st.out.status).toBe("awaiting_payment");

    const pay = await fetch(`${co.out.checkout_url}/pay`, { method: "POST", redirect: "manual" });
    expect(pay.status).toBe(303);
    const st2 = await call("order_status", { order_id: co.out.order_id });
    expect(st2.out.status).toBe("paid");
  });

  it("returns fix_needed for heavy JPEG compression", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/blocky.png` } });
    expect(out.verdict).toBe("fix_needed");
    expect(out.reasons.map((r: Out) => r.code)).toEqual(["jpeg_artifacts"]);
  });

  it("rejects a watermarked image with no workaround", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/watermark.png` } });
    expect(out.verdict).toBe("reject");
    expect(out.regeneration_prompt).toBeNull();
  });

  it("offers a trimmed alternative for letterboxed images", async () => {
    const { out } = await call("prepare_print", { image: { download_url: `${fileBase}/letterbox.png` } });
    expect(out.verdict).toBe("fix_needed");
    expect(out.reasons[0].code).toBe("letterbox");
    expect(out.alternative.image).toMatchObject({ width: 1536, height: 1152 });
    expect(out.alternative.verdict).toBe("pass");
    const prev = await call("preview_print", { artwork_id: out.alternative.artwork_id, sku: "STUB-FRA-30x40", frame: "white" });
    expect(prev.isError).toBe(false);
  });

  it("refuses (does not pass) when the checks can't run", async () => {
    const s = createServer(downApp);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const c = new Client({ name: "t", version: "0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(s.address() as AddressInfo).port}/mcp`)));
    const res = await c.callTool({ name: "prepare_print", arguments: { image: { download_url: `${fileBase}/portrait.png` } } });
    expect(res.isError).toBe(true);
    expect((res.structuredContent as Out).retryable).toBe(true);
    await c.close();
    s.close();
  });

  it("refuses to preview an image that failed the gate", async () => {
    const prep = await call("prepare_print", { image: { download_url: `${fileBase}/tiny.png` } });
    const res = await call("preview_print", { artwork_id: prep.out.artwork_id ?? "art_x", sku: "STUB-FRA-30x40", frame: "black" });
    expect(res.isError).toBe(true);
  });
});

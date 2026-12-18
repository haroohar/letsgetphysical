import { describe, expect, it } from "vitest";
import { connect, fakeProdigi, PNG, RECIPIENT, recordingStorage } from "./helpers.js";

type Out = Record<string, any>;

async function request(args: Record<string, unknown>, opts: { bytes?: Buffer; fail?: boolean; priceFails?: boolean } = {}) {
  const { storage, saved } = recordingStorage(opts.fail);
  const client = await connect({ storage, prodigi: fakeProdigi(opts.priceFails).prodigi, ...(opts.bytes ? { bytes: opts.bytes } : {}) });
  const res = await client.callTool({ name: "request_print", arguments: args });
  await client.close();
  return { res, out: res.structuredContent as Out, saved };
}

const base = { image: { download_url: "https://files.example/img?sig=1" }, size: "50x70cm", frame_color: "black", recipient: RECIPIENT };

describe("request_print", () => {
  it("takes the ChatGPT file and requires size, frame and recipient", async () => {
    const client = await connect(recordingStorage());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["get_price", "request_print"]);
    const tool = tools[1]!;
    expect(tool._meta?.["openai/fileParams"]).toEqual(["image"]);
    expect(tool.inputSchema.required).toEqual(expect.arrayContaining(["size", "frame_color", "recipient"]));
    expect((tool.inputSchema.properties as Out).size.enum).toEqual(["30x40cm", "40x50cm", "50x70cm"]);
    expect(client.getInstructions()).toMatch(/^Print from chat turns digital things into physical ones\./);
    expect(client.getInstructions()).toContain("Never show an image found on the web");
    for (const t of tools) expect(t.description).toMatch(/never .*image from the web|never show a web or stock image/i);
    await client.close();
  });

  it("refuses a request without a size", async () => {
    const { size, ...noSize } = base;
    const { res, saved } = await request(noSize);
    expect(res.isError).toBe(true);
    expect(saved).toHaveLength(0);
  });

  it("saves the image and a Prodigi-ready order", async () => {
    const { res, out, saved } = await request({ ...base, note: "Gift, please" });
    expect(res.isError).toBeFalsy();
    expect(out.request_id).toMatch(/^pr_20261217_[0-9a-f]{8}$/);
    expect(out.order).toMatchObject({ size: "50x70cm", frame_color: "black", fit: "crop", copies: 1, shipping: "standard" });

    const folder = `requests/2026-12-17-10-20-30 ${out.request_id}`;
    expect(saved.map((b) => [b.path, b.contentType])).toEqual([
      [`${folder}/image.png`, "image/png"],
      [`${folder}/order.json`, "application/json"],
    ]);
    expect(saved[0]!.bytes.equals(PNG)).toBe(true);

    const order = JSON.parse(saved[1]!.bytes.toString());
    expect(order.image.url).toBe(saved[0]!.url);
    expect(order.note).toBe("Gift, please");
    expect(order.quoted_price).toEqual({ total: 75, currency: "USD", breakdown: { print: 60, shipping: 15, tax: 0 }, notes: [] });
    expect(out.price.total).toBe(75);
    expect(order.prodigi_order).toEqual({
      merchantReference: out.request_id,
      idempotencyKey: out.request_id,
      shippingMethod: "Standard",
      recipient: {
        name: "Dana Levi",
        email: "dana@example.com",
        address: { line1: "1 Main St", townOrCity: "Austin", stateOrCounty: "TX", postalOrZipCode: "78701", countryCode: "US" },
      },
      items: [
        {
          merchantReference: `${out.request_id}-1`,
          sku: "GLOBAL-CFP-20X28",
          copies: 1,
          sizing: "fillPrintArea",
          attributes: { color: "black" },
          assets: [{ printArea: "default", url: saved[0]!.url }],
        },
      ],
    });
  });

  it("maps the optional choices", async () => {
    const { saved } = await request({ ...base, size: "30x40cm", frame_color: "white", fit: "whole_image", copies: 2, shipping: "express" });
    const item = JSON.parse(saved[1]!.bytes.toString()).prodigi_order;
    expect(item.shippingMethod).toBe("Express");
    expect(item.items[0]).toMatchObject({ sku: "GLOBAL-CFP-12X16", copies: 2, sizing: "fitPrintArea", attributes: { color: "white" } });
  });

  it("accepts a link from apps that can't pass files", async () => {
    const { image, ...rest } = base;
    const { out } = await request({ ...rest, image_url: "https://example.com/a.png" });
    expect(out.ok).toBe(true);
  });

  it("asks for the image when none arrives", async () => {
    const { image, ...rest } = base;
    const { res, out } = await request(rest);
    expect(res.isError).toBe(true);
    expect(out.error_code).toBe("no_image");
  });

  it("refuses files that aren't PNG or JPEG", async () => {
    const { out, saved } = await request(base, { bytes: Buffer.from("GIF89a....") });
    expect(out.error_code).toBe("unsupported_format");
    expect(saved).toHaveLength(0);
  });

  it("still saves the request when the price can't be fetched", async () => {
    const { out, saved } = await request(base, { priceFails: true });
    expect(out.ok).toBe(true);
    expect(out.price).toBeNull();
    expect(JSON.parse(saved[1]!.bytes.toString()).quoted_price).toBeNull();
  });

  it("reports a storage failure instead of claiming success", async () => {
    const { res, out } = await request(base, { fail: true });
    expect(res.isError).toBe(true);
    expect(out.error_code).toBe("save_failed");
  });
});

describe("get_price", () => {
  it("is read-only and quotes the chosen SKU, frame, copies, shipping and country", async () => {
    const { prodigi, calls } = fakeProdigi();
    const client = await connect({ storage: recordingStorage().storage, prodigi });
    const tool = (await client.listTools()).tools.find((t) => t.name === "get_price")!;
    expect(tool.annotations?.readOnlyHint).toBe(true);
    const res = await client.callTool({ name: "get_price", arguments: { size: "40x50cm", frame_color: "white", copies: 2, country_code: "gb" } });
    expect(calls).toEqual([{ sku: "GLOBAL-CFP-16X20", copies: 2, color: "white", shippingMethod: "standard", countryCode: "GB", currency: "USD" }]);
    expect((res.structuredContent as Out).total).toBe(135);
    expect((res.content as { text: string }[])[0]!.text).toContain("$135.00 in total");
    await client.close();
  });

  it("says so when the price is unavailable", async () => {
    const client = await connect({ storage: recordingStorage().storage, prodigi: fakeProdigi(true).prodigi });
    const res = await client.callTool({ name: "get_price", arguments: { size: "30x40cm", frame_color: "black", country_code: "US" } });
    expect(res.isError).toBe(true);
    expect((res.structuredContent as Out).error_code).toBe("price_unavailable");
    await client.close();
  });
});

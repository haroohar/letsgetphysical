import { describe, expect, it } from "vitest";
import { connect, PNG, RECIPIENT, recordingDrive } from "./helpers.js";

type Out = Record<string, any>;

async function request(args: Record<string, unknown>, opts: { bytes?: Buffer; fail?: boolean } = {}) {
  const { drive, saved } = recordingDrive(opts.fail);
  const client = await connect({ drive, ...(opts.bytes ? { bytes: opts.bytes } : {}) });
  const res = await client.callTool({ name: "request_print", arguments: args });
  await client.close();
  return { res, out: res.structuredContent as Out, saved };
}

const base = { image: { download_url: "https://files.example/img?sig=1" }, size: "50x70cm", frame_color: "black", recipient: RECIPIENT };

describe("request_print", () => {
  it("is the only tool, takes the ChatGPT file and requires size, frame and recipient", async () => {
    const client = await connect(recordingDrive());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["request_print"]);
    const tool = tools[0]!;
    expect(tool._meta?.["openai/fileParams"]).toEqual(["image"]);
    expect(tool.inputSchema.required).toEqual(expect.arrayContaining(["size", "frame_color", "recipient"]));
    expect((tool.inputSchema.properties as Out).size.enum).toEqual(["30x40cm", "40x50cm", "50x70cm"]);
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

    const [req] = saved;
    expect(req!.folderName).toBe(`2026-12-17-10-20-30 ${out.request_id}`);
    expect(req!.files.map((f) => f.name)).toEqual(["image.png", "order.json"]);
    expect(req!.files[0]!.bytes.equals(PNG)).toBe(true);

    const order = JSON.parse(req!.files[1]!.bytes.toString());
    expect(order.note).toBe("Gift, please");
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
          assets: [{ printArea: "default", url: null }],
        },
      ],
    });
  });

  it("maps the optional choices", async () => {
    const { saved } = await request({ ...base, size: "30x40cm", frame_color: "white", fit: "whole_image", copies: 2, shipping: "express" });
    const item = JSON.parse(saved[0]!.files[1]!.bytes.toString()).prodigi_order;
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

  it("reports a Drive failure instead of claiming success", async () => {
    const { res, out } = await request(base, { fail: true });
    expect(res.isError).toBe(true);
    expect(out.error_code).toBe("save_failed");
  });
});

/**
 * MCP tool surface (PRD: MCP tool specification).
 * Five model-facing tools plus `upload_image`, which only the widget calls.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import sharp from "sharp";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { FRAMES, PRODUCT, SIZES, findSize } from "./catalog.js";
import type { Config } from "./config.js";
import { IntakeError, downloadImage, inspectImage, type IntakeResult } from "./intake.js";
import { log, redactUrl } from "./log.js";
import { renderMockup } from "./mockup.js";
import { GateUnavailableError } from "./metrics.js";
import { runGate, type GateDeps } from "./quality.js";
import type { ReviewContext } from "./semantic.js";
import { assessSizes } from "./resolution.js";
import { type Artwork, type Store, newId } from "./store.js";
import { hashToken, newConfirmationToken } from "./tokens.js";

export const WIDGET_URI = "ui://widget/print-v1.html";
const ARTWORK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // abandoned previews: deleted after 7 days

const widgetHtml = readFileSync(new URL("../widget/print.html", import.meta.url), "utf8");

export interface Deps {
  config: Config;
  store: Store;
  gate: GateDeps;
  /** Overridable for tests. */
  fetchImage?: (url: string) => Promise<Buffer>;
  now?: () => Date;
}

const imageFileParam = z
  .object({
    download_url: z.string().describe("Temporary download URL provided by ChatGPT"),
    file_id: z.string().optional().describe("ChatGPT file id"),
  })
  .describe("The image to print, passed as a file by ChatGPT");

const cropSchema = z.object({
  x: z.number().min(0).max(1).describe("Horizontal centre of the crop, 0 to 1"),
  y: z.number().min(0).max(1).describe("Vertical centre of the crop, 0 to 1"),
  scale: z.number().min(1).max(4).describe("Zoom; 1 is the largest crop that fills the frame"),
});

function widgetMeta(invoking: string, invoked: string) {
  return {
    "openai/outputTemplate": WIDGET_URI,
    "openai/widgetAccessible": true,
    "openai/toolInvocation/invoking": invoking,
    "openai/toolInvocation/invoked": invoked,
    ui: { resourceUri: WIDGET_URI },
  };
}

function ok(text: string, structured: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

function fail(text: string, structured: Record<string, unknown> = {}): CallToolResult {
  return { isError: true, content: [{ type: "text", text }], structuredContent: { error: text, ...structured } };
}

export function createPrintServer(deps: Deps): McpServer {
  const { config, store } = deps;
  const now = deps.now ?? (() => new Date());
  const fetchImage = deps.fetchImage ?? ((url: string) => downloadImage(url, config));
  const env = config.mode;

  const server = new McpServer({ name: "print-from-chat", version: "0.1.0" });

  server.registerResource(
    "print-widget",
    WIDGET_URI,
    { title: "Print preview", mimeType: "text/html+skybridge" },
    async () => ({
      contents: [
        {
          uri: WIDGET_URI,
          mimeType: "text/html+skybridge",
          text: widgetHtml,
          _meta: {
            "openai/widgetDescription":
              "Shows the print-quality verdict, the sizes this image supports, a framed mockup and the price.",
            "openai/widgetPrefersBorder": true,
            "openai/widgetCSP": { connect_domains: [], resource_domains: [config.publicBaseUrl] },
          },
        },
      ],
    }),
  );

  async function intakeAndEvaluate(url: string, source: Artwork["source"], ctx: ReviewContext): Promise<CallToolResult> {
    log("prepare_print.image_received", { source, url: redactUrl(url) });
    try {
      const bytes = await fetchImage(url);
      const info = await inspectImage(bytes);
      log("intake.ok", {
        format: info.format,
        width: info.width,
        height: info.height,
        bytes: info.originalBytes,
        has_alpha: info.hasAlpha,
        c2pa: info.c2pa,
      });
      const artwork = await gateArtwork(info, source, ctx, null);
      let alternative: Artwork | undefined;
      const crop = artwork.quality.suggested_crop;
      if (crop) {
        // Offer the same image with the empty bars trimmed, checked by the full gate.
        const trimmed = await sharp(info.bytes).extract(crop).png().toBuffer();
        alternative = await gateArtwork(
          { ...info, bytes: trimmed, width: crop.width, height: crop.height, contentHash: `${info.contentHash}:crop:${crop.left},${crop.top},${crop.width},${crop.height}` },
          source,
          ctx,
          artwork.id,
        );
      }
      return artworkResult(artwork, alternative);
    } catch (err) {
      if (err instanceof GateUnavailableError) {
        // Default to refusing: never pass an image whose checks didn't run.
        log("quality.unavailable", { error: err.message });
        return fail("We couldn't finish checking the image just now. Please try again in a minute.", { retryable: true });
      }
      if (err instanceof IntakeError) {
        log("intake.failed", { code: err.code, message: err.message });
        if (err.code === "download_failed" || err.code === "bad_url") {
          return ok(
            `${err.message} Ask the user to tap "Add image" in the widget to upload it directly.`,
            { needs_image: true, error_code: err.code, environment: env },
          );
        }
        return ok(`This image can't be printed yet: ${err.message}`, {
          artwork_id: null,
          verdict: "fix_needed",
          reasons: [{ code: err.code, detail: err.message }],
          regeneration_prompt:
            err.code === "animated" || err.code === "unsupported_format"
              ? "Regenerate this as a single still PNG image."
              : null,
          allowed_sizes: [],
          environment: env,
        });
      }
      throw err;
    }
  }

  async function gateArtwork(
    info: IntakeResult,
    source: Artwork["source"],
    ctx: ReviewContext,
    parentId: string | null,
  ): Promise<Artwork> {
    const ctxHash = createHash("sha256").update(JSON.stringify([ctx.sourcePrompt ?? "", ctx.intent ?? ""])).digest("hex").slice(0, 16);
    const cacheKey = `${info.contentHash}:${ctxHash}`;
    const existing = store.findArtworkByKey(cacheKey);
    if (existing) {
      log("quality.reused", { artwork_id: existing.id, verdict: existing.quality.verdict });
      return existing;
    }
    const started = Date.now();
    const outcome = await runGate(info.bytes, ctx, deps.gate);
    const artwork: Artwork = {
      id: newId("art"),
      cacheKey,
      contentHash: info.contentHash,
      parentId,
      c2pa: info.c2pa,
      source,
      bytes: info.bytes,
      format: info.format,
      width: info.width,
      height: info.height,
      createdAt: now(),
      expiresAt: new Date(now().getTime() + ARTWORK_TTL_MS),
      quality: outcome.quality,
      checks: { stages: outcome.stages, versions: outcome.versions, at: now() },
    };
    store.putArtwork(artwork);
    log("quality.verdict", {
      artwork_id: artwork.id,
      parent_id: parentId,
      width: artwork.width,
      height: artwork.height,
      verdict: artwork.quality.verdict,
      reasons: artwork.quality.reasons.map((r) => r.code),
      allowed_sizes: artwork.quality.allowed_sizes,
      checks_skipped: artwork.quality.checks_skipped,
      stage_ms: Object.fromEntries(outcome.stages.map((st) => [st.stage, st.ms])),
      total_ms: Date.now() - started,
      versions: outcome.versions,
    });
    return artwork;
  }

  function artworkResult(a: Artwork, alternative?: Artwork): CallToolResult {
    const q = a.quality;
    const structured: Record<string, unknown> = {
      artwork_id: a.id,
      verdict: q.verdict,
      reasons: q.reasons,
      regeneration_prompt: q.regeneration_prompt,
      allowed_sizes: q.allowed_sizes,
      sizes: q.sizes,
      image: { width: a.width, height: a.height, format: a.format },
      frames: FRAMES,
      checks_skipped: q.checks_skipped,
      environment: env,
    };
    const reasons = q.reasons.map((r) => r.detail).join(" ");
    const summary: Record<typeof q.verdict, string> = {
      pass: `The image passed the checks and can be printed at every size: ${q.allowed_sizes.join(", ")}.`,
      pass_with_limits: `The image can be printed at: ${q.allowed_sizes.join(", ")}. ${reasons}`,
      fix_needed: `The image needs a fix before it can be printed: ${reasons}${q.regeneration_prompt ? ` Suggested regeneration prompt: "${q.regeneration_prompt}"` : ""}`,
      reject: `We can't print this image: ${reasons}`,
    };
    let text = summary[q.verdict];
    if (alternative) {
      const alt = alternative.quality;
      structured.alternative = {
        artwork_id: alternative.id,
        description: "The same image with the empty bars trimmed off",
        verdict: alt.verdict,
        reasons: alt.reasons,
        allowed_sizes: alt.allowed_sizes,
        sizes: alt.sizes,
        image: { width: alternative.width, height: alternative.height, format: alternative.format },
      };
      text += alt.allowed_sizes.length
        ? ` Alternatively we can trim the bars off (artwork_id ${alternative.id}, verdict ${alt.verdict}, sizes ${alt.allowed_sizes.join(", ")}); offer this to the user.`
        : " Trimming the bars off would leave too little of the image to print.";
    }
    if (q.checks_skipped.length) text += ` (Not checked: ${q.checks_skipped.join(", ")}.)`;
    return ok(`${text} (artwork_id ${a.id}, ${env} mode)`, structured);
  }

  server.registerTool(
    "prepare_print",
    {
      title: "Prepare a print",
      description: [
        "Use when the user wants to print an image from this conversation as a framed poster or wall print.",
        "Pass the image as the `image` file parameter. Checks the image against our print-quality bar and returns a verdict",
        "(pass, pass_with_limits, fix_needed, reject), the sizes it can be printed at and a widget to preview it.",
        "If the verdict is fix_needed, relay the reasons in plain words and offer to regenerate the image using regeneration_prompt.",
        "If the verdict is reject, explain briefly and do not offer workarounds.",
        "If an `alternative` is returned (e.g. with empty bars trimmed), offer it; it can be previewed with its own artwork_id.",
        "If needs_image is true, ask the user to tap 'Add image' in the widget.",
        "Pass source_prompt when you generated the image in this conversation, so the text in it can be checked.",
      ].join(" "),
      inputSchema: {
        image: imageFileParam.optional(),
        intent: z.string().max(500).optional().describe('What the user asked for, e.g. "framed, big"'),
        source_prompt: z
          .string()
          .max(4000)
          .optional()
          .describe("The prompt the image was generated from, if it was generated in this conversation"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
      _meta: {
        ...widgetMeta("Checking your image…", "Image checked"),
        "openai/fileParams": ["image"],
      },
    },
    async ({ image, intent, source_prompt }) => {
      log("tool.prepare_print", { has_image: Boolean(image), has_file_id: Boolean(image?.file_id), intent_len: intent?.length ?? 0 });
      if (!image?.download_url) {
        return ok('No image arrived. Ask the user to tap "Add image" in the widget to upload it.', {
          needs_image: true,
          environment: env,
        });
      }
      return intakeAndEvaluate(image.download_url, "fileparams", {
        ...(intent ? { intent } : {}),
        ...(source_prompt ? { sourcePrompt: source_prompt } : {}),
      });
    },
  );

  server.registerTool(
    "upload_image",
    {
      title: "Upload image (widget)",
      description: "Called by the print widget after the user uploads an image. Same result as prepare_print.",
      inputSchema: {
        file_id: z.string().describe("File id from window.openai.uploadFile"),
        download_url: z.string().describe("Download URL from window.openai.getFileDownloadUrl"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
      _meta: {
        ...widgetMeta("Checking your image…", "Image checked"),
        "openai/visibility": "private",
        ui: { resourceUri: WIDGET_URI, visibility: ["app"] },
      },
    },
    async ({ download_url }) => intakeAndEvaluate(download_url, "upload", {}),
  );

  server.registerTool(
    "list_products",
    {
      title: "List print products",
      description:
        "Lists the print sizes and frame colours we sell. With an artwork_id, marks which sizes that image can't support and why.",
      inputSchema: { artwork_id: z.string().optional() },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    async ({ artwork_id }) => {
      const artwork = artwork_id ? store.artworks.get(artwork_id) : undefined;
      if (artwork_id && !artwork) return fail(`Unknown artwork_id ${artwork_id}.`);
      const assessments = artwork ? assessSizes(artwork.width, artwork.height) : undefined;
      const sizes = SIZES.map((s) => {
        const a = assessments?.find((x) => x.sku === s.sku);
        return {
          sku: s.sku,
          label: s.label,
          price_cents: s.stubPriceCents,
          ...(a ? { available: a.allowed, ...(a.reason ? { reason: a.reason } : {}) } : {}),
        };
      });
      return ok(
        sizes.map((s) => `${s.label} (${s.sku}) $${(s.price_cents / 100).toFixed(2)}${"available" in s && !s.available ? ` — not available: ${s.reason}` : ""}`).join("\n"),
        { product: PRODUCT, sizes, frames: FRAMES, prices_are_stubs: true, environment: env },
      );
    },
  );

  server.registerTool(
    "preview_print",
    {
      title: "Preview a print",
      description:
        "Renders a framed mockup of the artwork at a size, frame colour and crop, and returns the all-in price with shipping and a confirmation_token valid for 30 minutes. Call again whenever the user changes size, frame or crop.",
      inputSchema: {
        artwork_id: z.string(),
        sku: z.string().describe("A size SKU from allowed_sizes"),
        frame: z.enum(FRAMES as [string, ...string[]]),
        crop: cropSchema.optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
      _meta: widgetMeta("Rendering your print…", "Preview ready"),
    },
    async ({ artwork_id, sku, frame, crop }) => {
      const artwork = store.artworks.get(artwork_id);
      if (!artwork) return fail(`Unknown artwork_id ${artwork_id}. Call prepare_print first.`);
      if (artwork.quality.verdict === "fix_needed" || artwork.quality.verdict === "reject") {
        return fail("This image didn't pass the quality check, so it can't be previewed.");
      }
      const size = findSize(sku);
      if (!size) return fail(`Unknown SKU ${sku}.`);
      const c = crop ?? { x: 0.5, y: 0.5, scale: 1 };
      const assessment = assessSizes(artwork.width, artwork.height, c.scale).find((a) => a.sku === sku);
      if (!assessment?.allowed) {
        return fail(`${size.label} isn't available for this image${crop && crop.scale > 1 ? " at this zoom" : ""}: ${assessment?.reason}`);
      }

      const mockup = await renderMockup(artwork.bytes, artwork.width, artwork.height, size, frame as "black" | "white", c);
      const { token, hash } = newConfirmationToken();
      const id = newId("prv");
      const expiresAt = new Date(now().getTime() + config.previewTtlMs);
      store.putPreview({
        id,
        artworkId: artwork.id,
        sku,
        frame: frame as "black" | "white",
        crop: c,
        mockup,
        priceCents: size.stubPriceCents,
        currency: PRODUCT.currency,
        confirmationTokenHash: hash,
        expiresAt,
      });
      log("tool.preview_print", { artwork_id, preview_id: id, sku, frame, crop: c });

      const price = `$${(size.stubPriceCents / 100).toFixed(2)}`;
      return ok(
        `${size.label} ${frame} frame: ${price} including US shipping (stub price, ${env} mode). Show the user the mockup and ask them to confirm before ordering.`,
        {
          artwork_id,
          preview_id: id,
          sku,
          size_label: size.label,
          frame,
          crop: c,
          mockup_url: `${config.publicBaseUrl}/mockups/${id}.png`,
          price_cents: size.stubPriceCents,
          currency: PRODUCT.currency,
          price_includes_shipping: true,
          delivery_estimate: "5–9 business days (stub)",
          confirmation_token: token,
          expires_at: expiresAt.toISOString(),
          environment: env,
        },
      );
    },
  );

  server.registerTool(
    "checkout",
    {
      title: "Order the print",
      description:
        "Creates a checkout link for a previewed print. Only call this after the user has seen the preview and explicitly said to order it. The user enters the shipping address and pays on the checkout page, never in the chat.",
      inputSchema: { confirmation_token: z.string().describe("The confirmation_token from preview_print") },
      annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: false, destructiveHint: false },
      _meta: {
        "openai/widgetAccessible": true,
        "openai/toolInvocation/invoking": "Creating checkout…",
        "openai/toolInvocation/invoked": "Checkout ready",
      },
    },
    async ({ confirmation_token }) => {
      const preview = store.findPreviewByTokenHash(hashToken(confirmation_token));
      if (!preview) return fail("That confirmation token isn't valid. Preview the print again.");
      if (preview.expiresAt.getTime() <= now().getTime()) {
        return fail("The preview expired. Preview the print again to get a fresh price.");
      }
      const artwork = store.artworks.get(preview.artworkId);
      const size = findSize(preview.sku);
      if (!artwork || !size || preview.priceCents !== size.stubPriceCents) {
        return fail("The preview no longer matches the current product or price. Preview the print again.");
      }

      // One order per preview: a repeated call returns the same checkout.
      const existing = store.findOrderByPreview(preview.id);
      if (existing) return orderResult(existing.id, true);

      const id = newId("ord");
      store.putOrder({
        id,
        previewId: preview.id,
        status: "awaiting_payment",
        environment: env, // set by the server, never by the client
        checkoutUrl: `${config.publicBaseUrl}/test-checkout/${id}`,
        createdAt: now(),
        timeline: [{ at: now(), status: "awaiting_payment" }],
      });
      log("tool.checkout", { order_id: id, preview_id: preview.id, environment: env });
      return orderResult(id, false);
    },
  );

  function orderResult(orderId: string, reused: boolean): CallToolResult {
    const order = store.orders.get(orderId)!;
    const preview = store.previews.get(order.previewId)!;
    return ok(
      `${reused ? "Checkout already created" : "Checkout created"} (${order.environment} mode — no real payment). Give the user this link to pay and enter their address: ${order.checkoutUrl}`,
      {
        order_id: order.id,
        checkout_url: order.checkoutUrl,
        price_cents: preview.priceCents,
        currency: preview.currency,
        environment: order.environment,
      },
    );
  }

  server.registerTool(
    "order_status",
    {
      title: "Order status",
      description: "Returns the status, tracking link and timeline of an order.",
      inputSchema: { order_id: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    async ({ order_id }) => {
      const order = store.orders.get(order_id);
      if (!order) return fail(`Unknown order_id ${order_id}.`);
      return ok(`Order ${order.id} is ${order.status.replace(/_/g, " ")} (${order.environment} mode).`, {
        order_id: order.id,
        status: order.status,
        tracking_url: null,
        timeline: order.timeline.map((t) => ({ ...t, at: t.at.toISOString() })),
        environment: order.environment,
      });
    },
  );

  return server;
}

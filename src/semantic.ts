/**
 * Stage 3 of the quality gate: semantic review (PRD: Quality-check pipeline → Semantic review).
 * OpenAI Moderation plus a vision model with a strict JSON schema. The model sees the
 * full image and 4 to 9 zoomed tiles.
 */
import OpenAI from "openai";
import sharp from "sharp";
import { GateUnavailableError } from "./metrics.js";

export interface Flag {
  present: boolean;
  confidence: number;
  where: string | null;
  detail: string | null;
}

export interface VisionResult {
  watermark: Flag;
  signature: Flag;
  logo_or_brand: Flag;
  real_person: Flag;
  copyrighted_character: Flag;
  text_found: { text: string; where: string }[];
  text_matches_intent: boolean | null;
  misspellings: { found: string; expected: string; where: string }[];
  ai_defects: { kind: string; where: string; severity: "minor" | "noticeable" | "severe"; detail: string }[];
  is_screenshot: Flag;
  subject_cut_off: Flag;
  print_appeal: number;
  fix_prompt: string | null;
}

export interface ModerationResult {
  flagged: boolean;
  categories: string[];
}

export interface ReviewContext {
  /** What the user asked for when printing, e.g. "framed, big". */
  intent?: string;
  /** The prompt that generated the image, if ChatGPT passed it. */
  sourcePrompt?: string;
}

export interface SemanticReviewer {
  versions: { moderation: string; vision: string };
  moderate(png: Buffer, ctx: ReviewContext): Promise<ModerationResult>;
  review(png: Buffer, ctx: ReviewContext): Promise<VisionResult>;
}

const flag = {
  type: "object",
  additionalProperties: false,
  required: ["present", "confidence", "where", "detail"],
  properties: {
    present: { type: "boolean" },
    confidence: { type: "number", description: "0 to 1: how sure you are that it is present" },
    where: { type: ["string", "null"], description: 'Plain location, e.g. "bottom right corner"' },
    detail: { type: ["string", "null"] },
  },
} as const;

export const VISION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "watermark", "signature", "logo_or_brand", "real_person", "copyrighted_character",
    "text_found", "text_matches_intent", "misspellings", "ai_defects",
    "is_screenshot", "subject_cut_off", "print_appeal", "fix_prompt",
  ],
  properties: {
    watermark: { ...flag, description: "A visible watermark or stock-photo mark (e.g. Shutterstock, Getty, iStock, Adobe Stock overlay text or logo)." },
    signature: { ...flag, description: "A painted or written artist signature or monogram, which suggests the image copies someone else's work." },
    logo_or_brand: { ...flag, description: "A real company's logo, trademark or branded product shown recognisably. Made-up shop signs are not brands." },
    real_person: { ...flag, description: "A recognisable, specific real person such as a celebrity or public figure. Generic generated people are not real people." },
    copyrighted_character: { ...flag, description: "A recognisable copyrighted character (e.g. from films, games, comics, cartoons)." },
    text_found: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["text", "where"], properties: { text: { type: "string" }, where: { type: "string" } } },
      description: "Every piece of legible or intended text in the image, transcribed exactly as it appears, letter by letter.",
    },
    text_matches_intent: { type: ["boolean", "null"], description: "Whether the text matches what the prompt or request asked for. null if there is no text or no request to compare with." },
    misspellings: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["found", "expected", "where"],
        properties: { found: { type: "string" }, expected: { type: "string" }, where: { type: "string" } },
      },
      description: "Garbled, misspelt or nonsense words, with what they should say.",
    },
    ai_defects: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["kind", "where", "severity", "detail"],
        properties: {
          kind: { type: "string", enum: ["hands_or_fingers", "face", "body", "geometry", "object", "background", "other"] },
          where: { type: "string" },
          severity: { type: "string", enum: ["minor", "noticeable", "severe"], description: "noticeable = a viewer would spot it on a wall print within a minute" },
          detail: { type: "string" },
        },
      },
      description: "Generation defects: extra or fused fingers, melted or asymmetric faces, broken perspective or geometry, objects merging, garbled patterns.",
    },
    is_screenshot: { ...flag, description: "A screenshot, chat or app UI, browser chrome, or a photo of a screen (moiré, bezels)." },
    subject_cut_off: { ...flag, description: "The main subject is cut off awkwardly at an edge (e.g. top of a head, a face half outside the frame)." },
    print_appeal: { type: "integer", description: "1 to 10: how good this would look as a framed wall print." },
    fix_prompt: { type: ["string", "null"], description: "If anything needs fixing, a short prompt for an image model to regenerate the same image with the problems fixed. null otherwise." },
  },
} as const;

const INSTRUCTIONS = `You check images before they are printed and framed for a customer's wall.
You see the full image first, then zoomed tiles of it in reading order (left to right, top to bottom).
Use the tiles to inspect small details: text, hands, faces, edges and corners.
Be strict: the customer pays for the print, and a defect they notice on the wall is a failed order.
But do not invent problems: report only what you can see. Stylised art (watercolour, cartoon, pixel art) is not a defect.
The image was most likely generated by an AI image model. An invisible provenance record is not a watermark.
Give confidences honestly between 0 and 1. Locations should be plain words a customer understands.`;

export function openAiReviewer(opts: {
  apiKey: string;
  visionModel: string;
  moderationModel: string;
  reasoningEffort: string;
  timeoutMs?: number;
}): SemanticReviewer {
  const client = new OpenAI({ apiKey: opts.apiKey, timeout: opts.timeoutMs ?? 45_000, maxRetries: 1 });
  return {
    versions: { moderation: opts.moderationModel, vision: opts.visionModel },

    async moderate(png, ctx) {
      const image = await toJpegDataUrl(png, 1024);
      try {
        const res = await client.moderations.create({
          model: opts.moderationModel,
          input: [
            { type: "image_url", image_url: { url: image } },
            ...(ctx.sourcePrompt ? [{ type: "text" as const, text: ctx.sourcePrompt }] : []),
          ],
        });
        const r = res.results[0];
        if (!r) throw new Error("empty moderation result");
        const categories = Object.entries(r.categories)
          .filter(([, v]) => v)
          .map(([k]) => k);
        return { flagged: r.flagged, categories };
      } catch (err) {
        throw new GateUnavailableError(`moderation failed: ${String(err)}`);
      }
    },

    async review(png, ctx) {
      const full = await toJpegDataUrl(png, 1536);
      const tiles = await makeTiles(png);
      const context = [
        ctx.sourcePrompt ? `The prompt that generated the image: """${ctx.sourcePrompt}"""` : "The generating prompt is unknown.",
        ctx.intent ? `What the customer asked for when printing: """${ctx.intent}"""` : "",
      ].filter(Boolean).join("\n");
      try {
        const res = await client.responses.create({
          model: opts.visionModel,
          instructions: INSTRUCTIONS,
          ...(opts.reasoningEffort !== "default" ? { reasoning: { effort: opts.reasoningEffort as "low" } } : {}),
          input: [
            {
              role: "user",
              content: [
                { type: "input_text", text: `${context}\nFull image:` },
                { type: "input_image", image_url: full, detail: "high" },
                { type: "input_text", text: `${tiles.length} zoomed tiles:` },
                ...tiles.map((t) => ({ type: "input_image" as const, image_url: t, detail: "high" as const })),
              ],
            },
          ],
          text: { format: { type: "json_schema", name: "print_review", strict: true, schema: VISION_SCHEMA as unknown as Record<string, unknown> } },
        });
        return JSON.parse(res.output_text) as VisionResult;
      } catch (err) {
        throw new GateUnavailableError(`vision review failed: ${String(err)}`);
      }
    },
  };
}

async function toJpegDataUrl(png: Buffer, maxSide: number): Promise<string> {
  const jpeg = await sharp(png)
    .flatten({ background: "#ffffff" })
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/** 2 × 2 tiles for images up to 1200 px on the long side, 3 × 3 above. */
export async function makeTiles(png: Buffer): Promise<string[]> {
  const meta = await sharp(png).metadata();
  const w = meta.width!;
  const h = meta.height!;
  const n = Math.max(w, h) > 1200 ? 3 : 2;
  const out: string[] = [];
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const left = Math.floor((col * w) / n);
      const top = Math.floor((row * h) / n);
      const tile = await sharp(png)
        .extract({ left, top, width: Math.floor(((col + 1) * w) / n) - left, height: Math.floor(((row + 1) * h) / n) - top })
        .flatten({ background: "#ffffff" })
        .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 90 })
        .toBuffer();
      out.push(`data:image/jpeg;base64,${tile.toString("base64")}`);
    }
  }
  return out;
}

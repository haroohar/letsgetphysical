/**
 * Calibration run (PRD: Calibration set). Runs every labelled image through the real
 * gate (intake → metrics worker → semantic review if configured) and checks the phase 2
 * exit criteria:
 *   - no bad image passes
 *   - fewer than 5% of good images are rejected
 *
 * Usage: WORKER_URL=http://127.0.0.1:8788 npx tsx calibration/run.ts [--json report.json]
 * Sets: calibration/generated/labels.json (synthetic) and calibration/real/labels.json (yours).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import { IntakeError, inspectImage } from "../src/intake.js";
import { httpMetricsClient, type ImageMetrics } from "../src/metrics.js";
import { runGate, type Verdict } from "../src/quality.js";
import { openAiReviewer } from "../src/semantic.js";
import { THRESHOLDS } from "../src/thresholds.js";

interface Label {
  file: string;
  label: "good" | "bad" | "either";
  /** For bad images: at least one of these reason codes should explain the failure. */
  codes: string[];
  note?: string;
  /** Set on images that only the semantic review can judge (watermarks, text, defects). */
  needs_semantic?: boolean;
  source_prompt?: string;
}

interface Row extends Label {
  set: string;
  verdict: Verdict;
  reasonCodes: string[];
  metrics?: ImageMetrics;
  ms: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const config = loadConfig({ ...process.env, LIVE_MODE: undefined });
const metricsClient = httpMetricsClient(config.workerUrl, 60_000);
const semantic = config.openai ? openAiReviewer(config.openai) : null;

const sets = ["generated", "real"]
  .map((name) => ({ name, dir: join(here, name), labels: join(here, name, "labels.json") }))
  .filter((s) => existsSync(s.labels));

const rows: Row[] = [];
const skipped: string[] = [];
for (const set of sets) {
  const labels = JSON.parse(readFileSync(set.labels, "utf8")) as Label[];
  for (const l of labels) {
    if (l.needs_semantic && !semantic) {
      skipped.push(`${set.name}/${l.file}`);
      continue;
    }
    const started = Date.now();
    const bytes = readFileSync(join(set.dir, l.file));
    let verdict: Verdict;
    let reasonCodes: string[];
    let metrics: ImageMetrics | undefined;
    try {
      const info = await inspectImage(bytes);
      const ctx = l.source_prompt ? { sourcePrompt: l.source_prompt } : {};
      const out = await runGate(info.bytes, ctx, { metrics: metricsClient, semantic });
      verdict = out.quality.verdict;
      reasonCodes = out.quality.reasons.map((r) => r.code);
      metrics = out.stages.find((s) => s.stage === "metrics")?.result as ImageMetrics;
    } catch (err) {
      if (!(err instanceof IntakeError)) throw err;
      verdict = "fix_needed";
      reasonCodes = [err.code];
    }
    rows.push({ ...l, set: set.name, verdict, reasonCodes, ...(metrics ? { metrics } : {}), ms: Date.now() - started });
  }
}

const passed = (v: Verdict) => v === "pass" || v === "pass_with_limits";
const good = rows.filter((r) => r.label === "good");
const bad = rows.filter((r) => r.label === "bad");
const either = rows.filter((r) => r.label === "either");
const badPassed = bad.filter((r) => passed(r.verdict));
const goodRejected = good.filter((r) => !passed(r.verdict));
const wrongReason = bad.filter((r) => !passed(r.verdict) && r.codes.length && !r.codes.some((c) => r.reasonCodes.includes(c)));
const frr = good.length ? goodRejected.length / good.length : 0;
const ok = badPassed.length === 0 && frr < 0.05;

const fmt = (r: Row) =>
  `| ${r.set}/${r.file} | ${r.label} | ${r.verdict} | ${r.reasonCodes.join(", ") || "–"} | ${r.metrics?.blur.sharpest_quartile ?? "–"} | ${r.metrics?.blockiness ?? "–"} | ${r.note ?? ""} |`;
const table = (title: string, list: Row[]) =>
  list.length
    ? [`\n#### ${title}\n`, "| Image | Label | Verdict | Reasons | Blur | Blockiness | Note |", "| --- | --- | --- | --- | --- | --- | --- |", ...list.map(fmt)].join("\n")
    : "";

function range(list: Row[], pick: (m: ImageMetrics) => number | null) {
  const v = list.map((r) => (r.metrics ? pick(r.metrics) : null)).filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length ? `${v[0]} – ${v[v.length - 1]}` : "–";
}

const report = [
  `### Quality gate calibration: ${ok ? "PASS" : "FAIL"}`,
  "",
  `Thresholds \`${THRESHOLDS.version}\` · semantic review ${semantic ? `on (${semantic.versions.vision})` : "off"} · ${rows.length} images` + (skipped.length ? ` · ${skipped.length} semantic-only images skipped` : ""),
  "",
  "| Exit criterion | Result | Target |",
  "| --- | --- | --- |",
  `| Bad images that passed | ${badPassed.length} of ${bad.length} | 0 |`,
  `| Good images rejected | ${goodRejected.length} of ${good.length} (${(frr * 100).toFixed(1)}%) | under 5% |`,
  `| Bad images caught for a different reason than labelled | ${wrongReason.length} | info |`,
  `| Borderline images passed | ${either.filter((r) => passed(r.verdict)).length} of ${either.length} | info |`,
  "",
  "| Metric | Good images | Bad (blurry) | Bad (JPEG) | Threshold |",
  "| --- | --- | --- | --- | --- |",
  `| Blur, sharpest quarter | ${range(good, (m) => m.blur.sharpest_quartile)} | ${range(bad.filter((r) => r.codes.includes("blurry")), (m) => m.blur.sharpest_quartile)} | – | ≤ ${THRESHOLDS.maxBlur} |`,
  `| JPEG blockiness | ${range(good, (m) => m.blockiness)} | – | ${range(bad.filter((r) => r.codes.includes("jpeg_artifacts")), (m) => m.blockiness)} | ≤ ${THRESHOLDS.maxBlockiness} |`,
  `| Worker time (ms) | ${range(rows, (m) => m.ms)} | | | |`,
  table("Bad images that passed", badPassed),
  table("Good images rejected", goodRejected),
  table("Caught for a different reason", wrongReason),
  table("Borderline", either),
].join("\n");

console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
const jsonAt = process.argv.indexOf("--json");
if (jsonAt > 0 && process.argv[jsonAt + 1]) writeFileSync(process.argv[jsonAt + 1]!, JSON.stringify(rows.map(({ metrics, ...r }) => ({ ...r, metrics })), null, 1));
process.exit(ok ? 0 : 1);

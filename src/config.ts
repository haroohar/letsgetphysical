/**
 * Environment gate (PRD: Non-functional → Environment gate; Payments → Environments).
 *
 * Test mode is the default. Live mode needs LIVE_MODE=true AND live keys for every
 * provider, and the server refuses to start if any key doesn't match the mode.
 */
export type Mode = "test" | "live";

export interface Config {
  mode: Mode;
  port: number;
  publicBaseUrl: string;
  allowedImageHosts: string[];
  maxImageBytes: number;
  previewTtlMs: number;
  workerUrl: string;
  /** null = semantic review disabled (test mode only). */
  openai: {
    apiKey: string;
    visionModel: string;
    moderationModel: string;
    reasoningEffort: string;
  } | null;
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): Config {
  const live = env.LIVE_MODE === "true";
  if (env.LIVE_MODE && env.LIVE_MODE !== "true" && env.LIVE_MODE !== "false") {
    throw new ConfigError(`LIVE_MODE must be "true", "false" or unset, got "${env.LIVE_MODE}"`);
  }
  const mode: Mode = live ? "live" : "test";
  checkKeysMatchMode(mode, env);

  const semanticOff = env.SEMANTIC_REVIEW === "off";
  if (env.SEMANTIC_REVIEW && !["on", "off"].includes(env.SEMANTIC_REVIEW)) {
    throw new ConfigError(`SEMANTIC_REVIEW must be "on" or "off", got "${env.SEMANTIC_REVIEW}"`);
  }
  if (mode === "live" && semanticOff) throw new ConfigError("SEMANTIC_REVIEW can't be off in live mode");
  if ((mode === "live" || env.SEMANTIC_REVIEW === "on") && !env.OPENAI_API_KEY) {
    throw new ConfigError("OPENAI_API_KEY is required for the semantic review" + (mode === "live" ? " in live mode" : ""));
  }
  const openai =
    env.OPENAI_API_KEY && !semanticOff
      ? {
          apiKey: env.OPENAI_API_KEY,
          visionModel: env.OPENAI_VISION_MODEL ?? "gpt-5.5",
          moderationModel: env.OPENAI_MODERATION_MODEL ?? "omni-moderation-latest",
          reasoningEffort: env.OPENAI_REASONING_EFFORT ?? "low",
        }
      : null;

  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port <= 0) throw new ConfigError(`Invalid PORT "${env.PORT}"`);

  return {
    mode,
    port,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
    allowedImageHosts: (env.ALLOWED_IMAGE_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    maxImageBytes: 25 * 1024 * 1024,
    previewTtlMs: 30 * 60 * 1000,
    workerUrl: env.WORKER_URL ?? "http://127.0.0.1:8788",
    openai,
  };
}

function checkKeysMatchMode(mode: Mode, env: Env): void {
  const problems: string[] = [];
  const stripe = env.STRIPE_SECRET_KEY;
  const prodigiEnv = env.PRODIGI_ENV ?? "sandbox";

  if (mode === "test") {
    if (stripe && !/^(sk|rk)_test_/.test(stripe)) problems.push("STRIPE_SECRET_KEY is not a test key");
    if (prodigiEnv !== "sandbox") problems.push(`PRODIGI_ENV must be "sandbox" in test mode`);
  } else {
    if (!stripe) problems.push("STRIPE_SECRET_KEY is required in live mode");
    else if (!/^(sk|rk)_live_/.test(stripe)) problems.push("STRIPE_SECRET_KEY is not a live key");
    if (!env.PRODIGI_API_KEY) problems.push("PRODIGI_API_KEY is required in live mode");
    if (prodigiEnv !== "live") problems.push(`PRODIGI_ENV must be "live" in live mode`);
  }

  if (problems.length) {
    throw new ConfigError(`Refusing to start in ${mode} mode: ${problems.join("; ")}`);
  }
}

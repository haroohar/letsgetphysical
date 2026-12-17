import { createApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { log } from "./log.js";
import { httpMetricsClient } from "./metrics.js";
import { openAiReviewer } from "./semantic.js";
import { Store } from "./store.js";

let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const gate = {
  metrics: httpMetricsClient(config.workerUrl),
  semantic: config.openai ? openAiReviewer(config.openai) : null,
};
const app = createApp(config, new Store(), { gate });
app.listen(config.port, () => {
  log("server.started", { port: config.port, mode: config.mode, mcp: `${config.publicBaseUrl}/mcp` });
  if (config.mode === "test") log("server.test_mode", { note: "Prodigi sandbox and Stripe test keys only. No real orders." });
  if (!config.openai) log("server.semantic_review_off", { note: "No OPENAI_API_KEY: moderation and vision checks are skipped (test mode only)." });
  fetch(`${config.workerUrl}/healthz`)
    .then((r) => log("worker.health", { url: config.workerUrl, ok: r.ok }))
    .catch(() => log("worker.unreachable", { url: config.workerUrl, note: "Start it with `npm run worker`. Every image check will fail until it is up." }));
});

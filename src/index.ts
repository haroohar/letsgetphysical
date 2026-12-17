import { createApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { log } from "./log.js";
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

const app = createApp(config, new Store());
app.listen(config.port, () => {
  log("server.started", { port: config.port, mode: config.mode, mcp: `${config.publicBaseUrl}/mcp` });
  if (config.mode === "test") log("server.test_mode", { note: "Prodigi sandbox and Stripe test keys only. No real orders." });
});

import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("environment gate", () => {
  it("defaults to test mode", () => {
    expect(loadConfig({}).mode).toBe("test");
  });
  it("refuses a live Stripe key in test mode", () => {
    expect(() => loadConfig({ STRIPE_SECRET_KEY: "sk_live_abc" })).toThrow(ConfigError);
  });
  it("refuses live mode without live keys", () => {
    expect(() => loadConfig({ LIVE_MODE: "true" })).toThrow(/required in live mode/);
    expect(() => loadConfig({ LIVE_MODE: "true", STRIPE_SECRET_KEY: "sk_test_x", PRODIGI_API_KEY: "k", PRODIGI_ENV: "live" })).toThrow(/not a live key/);
  });
  it("refuses a production Prodigi environment in test mode", () => {
    expect(() => loadConfig({ PRODIGI_ENV: "live" })).toThrow(/sandbox/);
  });
  it("accepts a consistent live configuration", () => {
    const c = loadConfig({ LIVE_MODE: "true", STRIPE_SECRET_KEY: "sk_live_x", PRODIGI_API_KEY: "k", PRODIGI_ENV: "live" });
    expect(c.mode).toBe("live");
  });
  it("rejects typos in LIVE_MODE instead of silently staying in test", () => {
    expect(() => loadConfig({ LIVE_MODE: "yes" })).toThrow(ConfigError);
  });
});

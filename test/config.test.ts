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
    const c = loadConfig({ LIVE_MODE: "true", STRIPE_SECRET_KEY: "sk_live_x", PRODIGI_API_KEY: "k", PRODIGI_ENV: "live", OPENAI_API_KEY: "sk-x" });
    expect(c.mode).toBe("live");
    expect(c.openai?.visionModel).toBe("gpt-5.5");
  });
  it("requires the semantic review in live mode", () => {
    const live = { LIVE_MODE: "true", STRIPE_SECRET_KEY: "sk_live_x", PRODIGI_API_KEY: "k", PRODIGI_ENV: "live" };
    expect(() => loadConfig(live)).toThrow(/OPENAI_API_KEY/);
    expect(() => loadConfig({ ...live, OPENAI_API_KEY: "sk-x", SEMANTIC_REVIEW: "off" })).toThrow(/can't be off/);
  });
  it("skips the semantic review in test mode without a key, but not when it is forced on", () => {
    expect(loadConfig({}).openai).toBeNull();
    expect(() => loadConfig({ SEMANTIC_REVIEW: "on" })).toThrow(/OPENAI_API_KEY/);
    expect(loadConfig({ OPENAI_API_KEY: "sk-x", SEMANTIC_REVIEW: "off" }).openai).toBeNull();
  });
  it("rejects typos in LIVE_MODE instead of silently staying in test", () => {
    expect(() => loadConfig({ LIVE_MODE: "yes" })).toThrow(ConfigError);
  });
});

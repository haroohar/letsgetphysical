import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, describe, expect, it } from "vitest";
import { handleAdmin } from "../src/admin.js";
import { oldOrderToRow } from "../src/blob-import.js";
import { handleDaily } from "../src/cron.js";
import type { Db } from "../src/db.js";
import { ALERT_THRESHOLD, maybeAlert } from "../src/email.js";
import { clientName, handleMcp, personId } from "../src/handler.js";
import { fakeProdigi, RECIPIENT, recordingMailer, recordingStorage, testDb } from "./helpers.js";

const servers: Server[] = [];
async function listen(handler: Parameters<typeof createServer>[1]) {
  const s = createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
afterAll(() => servers.forEach((s) => s.close()));

const order = (db: Db, id: string, at: Date, extra: Partial<Parameters<Db["insertOrder"]>[0]> = {}) =>
  db.insertOrder({
    id,
    created_at: at,
    link_id: "shared",
    client: "ChatGPT",
    who: null,
    size: "50x70cm",
    frame_color: "black",
    fit: "crop",
    copies: 1,
    shipping: "standard",
    note: null,
    recipient: { ...RECIPIENT, address: { ...RECIPIENT.address, country_code: "US" } },
    quote: { total: 96, currency: "USD", breakdown: { print: 71, shipping: 25, tax: 0 } },
    image_url: "https://blob.example/a.png",
    image_mime: "image/png",
    image_bytes: 1000,
    prodigi_order: {},
    ...extra,
  });

describe("who is calling", () => {
  it("names the chat app", () => {
    expect(clientName("openai-mcp/1.0")).toBe("ChatGPT");
    expect(clientName("Claude-User", undefined)).toBe("Claude");
    expect(clientName(undefined, "my-tool")).toBe("my-tool");
    expect(clientName(undefined)).toBeNull();
  });

  it("scrambles the person ID and never keeps the raw value", () => {
    const id = personId("user_abc", "secret")!;
    expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(id).not.toContain("abc");
    expect(personId("user_abc", "secret")).toBe(id);
    expect(personId("user_abc", "other")).not.toBe(id);
    expect(personId(undefined, "secret")).toBeNull();
  });
});

describe("connector links and usage counting over HTTP", () => {
  it("accepts the shared token and per-person links, refuses turned-off links, and counts people once", async () => {
    const { db } = testDb();
    const env = { accessToken: "tok", storage: recordingStorage().storage, prodigi: fakeProdigi().prodigi, db, siteUrl: "https://site.example" };
    const base = await listen((req, res) => void handleMcp(req, res, /^\/mcp\/([^/?]+)/.exec(req.url ?? "")?.[1], env));
    const { id, token } = await db.createLink("Noa", "friend");

    for (const t of ["tok", token]) {
      const client = new Client({ name: "openai-mcp", version: "0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${t}`)));
      await client.listTools();
      // The same person three times through Noa's link.
      for (let i = 0; i < (t === token ? 3 : 1); i++) {
        await client.callTool({ name: "get_price", arguments: { size: "30x40cm", frame_color: "black", country_code: "US" }, _meta: { "openai/subject": "user-1" } });
      }
      await client.close();
    }
    expect((await fetch(`${base}/mcp/wrong`, { method: "POST", body: "{}" })).status).toBe(404);

    const s = await db.stats(7);
    // Shared link (no ID sent on connect) + Noa's link (no ID on connect) + user-1 (both links).
    expect(s.funnel.askedPrice).toBe(1);
    expect(s.tiles.usedWeek).toBe(1);
    expect(s.byClient.find((c) => c.client === "ChatGPT")).toBeTruthy();
    const noa = (await db.listLinks()).find((l) => l.id === id)!;
    expect(noa.last_seen_at).not.toBeNull();
    expect(s.byLink.map((l) => l.link).sort()).toEqual(["Noa", "Shared link"]);

    await db.setLinkEnabled(id, false);
    expect((await fetch(`${base}/mcp/${token}`, { method: "POST", body: "{}" })).status).toBe(404);
  });
});

describe("stats", () => {
  it("counts different people per day, not uses, and new people by first visit", async () => {
    const { db } = testDb();
    const now = new Date("2026-12-19T12:00:00Z");
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    for (let i = 0; i < 5; i++) await db.logUsage({ event: "tool_call", tool: "get_price", who: "a", link_id: "shared", at: at(0) });
    await db.logUsage({ event: "tool_call", tool: "get_price", who: "b", link_id: "shared", at: at(0) });
    await db.logUsage({ event: "list_tools", link_id: "lnk_1", at: at(1) }); // no ID: counted by link
    await db.logUsage({ event: "tool_call", tool: "request_print", who: "c", link_id: "shared", at: at(20) });
    await db.logUsage({ event: "tool_call", tool: "get_price", ok: false, error_code: "price_unavailable", who: "a", at: at(0) });

    const s = await db.stats(14, now);
    expect(s.daily.at(-1)).toEqual({ day: "2026-12-19", people: 2 });
    expect(s.daily.at(-2)).toEqual({ day: "2026-12-18", people: 1 });
    expect(s.daily).toHaveLength(14);
    expect(s.tiles).toEqual({ connected: 4, usedWeek: 2, newWeek: 3, requestsWeek: 0 });
    expect(s.funnel).toEqual({ connected: 3, usedTool: 2, askedPrice: 2, requested: 0 });
    expect(s.errors).toHaveLength(1);
  });
});

describe("alerts", () => {
  it("emails after 5 errors in 10 minutes, then stays quiet for an hour", async () => {
    const { db } = testDb();
    const { mailer, sent } = recordingMailer();
    const now = new Date();
    for (let i = 0; i < ALERT_THRESHOLD - 1; i++) await db.logUsage({ event: "tool_call", tool: "get_price", ok: false, error_code: "price_unavailable", who: `p${i}`, at: now });
    expect(await maybeAlert(db, mailer, "price_unavailable", "https://x/admin", now)).toBe(false);
    await db.logUsage({ event: "tool_call", tool: "get_price", ok: false, error_code: "price_unavailable", who: "p9", at: now });
    expect(await maybeAlert(db, mailer, "price_unavailable", "https://x/admin", now)).toBe(true);
    expect(sent[0]!.subject).toBe("Problem: price checks failing (5 in 10 min)");
    expect(sent[0]!.text).toContain("People affected: 5");
    expect(await maybeAlert(db, mailer, "price_unavailable", "https://x/admin", new Date(now.getTime() + 60_000))).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe("daily summary", () => {
  it("needs the cron secret, emails yesterday's numbers and skips quiet days", async () => {
    const { db } = testDb();
    const { mailer, sent } = recordingMailer();
    const now = new Date("2026-12-19T06:00:00Z");
    const env = { db, mailer, secret: "s3", adminUrl: "https://x/admin", now: () => now };
    const base = await listen((req, res) => void handleDaily(req, res, env));

    expect((await fetch(base)).status).toBe(401);
    const quiet = await (await fetch(base, { headers: { authorization: "Bearer s3" } })).json();
    expect(quiet).toMatchObject({ ok: true, day: "2026-12-18", sent: false });

    const y = new Date("2026-12-18T15:00:00Z");
    await db.logUsage({ event: "tool_call", tool: "get_price", who: "a", at: y });
    await db.logUsage({ event: "tool_call", tool: "request_print", who: "a", at: y });
    await db.logUsage({ event: "tool_call", tool: "get_price", who: "b", at: y });
    await order(db, "pr_20261218_aaaa1111", y);
    const busy = await (await fetch(base, { headers: { authorization: "Bearer s3" } })).json();
    expect(busy.sent).toBe(true);
    expect(sent[0]!.subject).toBe("Yesterday: 2 people, 1 print request");
    expect(sent[0]!.text).toContain("Asked for a price: 2");
    expect(sent[0]!.text).toContain("pr_20261218_aaaa1111");
  });
});

describe("admin", () => {
  async function setup() {
    const { db } = testDb();
    const env = { db, password: "pw-123", siteUrl: "https://site.example" };
    const base = await listen((req, res) => void handleAdmin(req, res, (req.url ?? "/").replace(/^\/admin/, "") || "/", env));
    const signIn = async (password: string) =>
      fetch(`${base}/admin/login`, { method: "POST", body: new URLSearchParams({ password }), redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" } });
    return { db, base, signIn };
  }
  const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0]!;

  it("asks for the password, then shows orders, one order, stats, links and CSV", async () => {
    const { db, base, signIn } = await setup();
    await order(db, "pr_20261218_a6313b61", new Date("2026-12-18T21:04:00Z"), { note: "<script>x</script>" });
    await db.addOrderEvent("pr_20261218_a6313b61", "Request received");

    const anon = await fetch(`${base}/admin/orders`, { redirect: "manual" });
    expect(anon.status).toBe(303);
    expect(anon.headers.get("location")).toBe("/admin/login");
    expect((await signIn("nope")).status).toBe(401);

    const ok = await signIn("pw-123");
    expect(ok.status).toBe(303);
    expect(ok.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    const headers = { cookie: cookieOf(ok) };

    const list = await (await fetch(`${base}/admin/orders`, { headers })).text();
    expect(list).toContain("pr_20261218_a6313b61");
    expect(list).toContain("Dana Levi");
    expect((await (await fetch(`${base}/admin/orders?q=nobody`, { headers })).text())).not.toContain("pr_20261218_a6313b61");

    const detail = await (await fetch(`${base}/admin/orders/pr_20261218_a6313b61`, { headers })).text();
    expect(detail).toContain("dana@example.com");
    expect(detail).toContain("$96.00");
    expect(detail).toContain("&lt;script&gt;");
    expect(detail).not.toContain("<script>x");

    const csv = await fetch(`${base}/admin/orders.csv`, { headers });
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toContain("pr_20261218_a6313b61,2026-12-18T21:04:00.000Z,received,Dana Levi,dana@example.com");

    await fetch(`${base}/admin/orders/pr_20261218_a6313b61/notes`, { method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: "notes=check+colours", redirect: "manual" });
    await fetch(`${base}/admin/orders/pr_20261218_a6313b61/cancel`, { method: "POST", headers, redirect: "manual" });
    const after = (await db.getOrder("pr_20261218_a6313b61"))!;
    expect(after.order.status).toBe("cancelled");
    expect(after.order.admin_notes).toBe("check colours");

    expect((await (await fetch(`${base}/admin/stats`, { headers })).text())).toContain("People connected");

    const made = await (await fetch(`${base}/admin/links`, { method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: "name=Shira&note=sister" })).text();
    const token = /https:\/\/site\.example\/mcp\/([A-Za-z0-9_-]+)/.exec(made)![1]!;
    expect((await db.linkForToken(token))?.name).toBe("Shira");
    const links = await (await fetch(`${base}/admin/links`, { headers })).text();
    expect(links).toContain("Shira");
    expect(links).not.toContain(token); // shown once only
  });

  it("locks sign-in after 5 wrong passwords", async () => {
    const { signIn } = await setup();
    for (let i = 0; i < 5; i++) expect((await signIn("wrong")).status).toBe(401);
    expect((await signIn("pw-123")).status).toBe(429);
  });

  it("refuses a forged cookie", async () => {
    const { base } = await setup();
    const res = await fetch(`${base}/admin/orders`, { headers: { cookie: `lgp_admin=${Date.now() + 1e6}.forged` }, redirect: "manual" });
    expect(res.status).toBe(303);
  });
});

describe("moving the old public files", () => {
  it("maps an old order.json to a database row", () => {
    const row = oldOrderToRow({
      request_id: "pr_20261218_a6313b61",
      received_at: "2026-12-18T21:04:00.000Z",
      quoted_price: { total: 96, currency: "USD", breakdown: { print: 71, shipping: 25, tax: 0 } },
      note: null,
      image: { url: "https://blob.example/i.png", mime_type: "image/png", bytes: 10 },
      prodigi_order: {
        shippingMethod: "Standard",
        recipient: { name: "Dana", email: "d@example.com", address: { line1: "1 Main", townOrCity: "Austin", stateOrCounty: "TX", postalOrZipCode: "78701", countryCode: "US" } },
        items: [{ sku: "GLOBAL-CFP-20X28", copies: 1, sizing: "fillPrintArea", attributes: { color: "black" } }],
      },
    });
    expect(row).toMatchObject({ id: "pr_20261218_a6313b61", size: "50x70cm", fit: "crop", shipping: "standard", frame_color: "black", link_id: "shared" });
    expect(row.recipient.address).toEqual({ line1: "1 Main", city: "Austin", state: "TX", postal_code: "78701", country_code: "US" });
  });
});

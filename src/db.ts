/**
 * The private database (Postgres: Neon in production, PGlite in tests).
 * Holds orders with the customer's details, the usage log, connector links and alert state.
 * Nothing in here is public; only /admin reads it.
 */
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

/** The one thing the rest of the code needs from a Postgres driver. */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export function postgresSql(url: string): Sql {
  const sql = postgres(url, { max: 1, idle_timeout: 20, prepare: false, onnotice: () => {} });
  return { query: async (text, params = []) => (await sql.unsafe(text, params as never[])) as never };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS links (
  id text PRIMARY KEY,
  name text NOT NULL,
  note text,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  last_seen_at timestamptz
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'received',
  test boolean NOT NULL DEFAULT true,
  link_id text,
  client text,
  who text,
  size text NOT NULL,
  frame_color text NOT NULL,
  fit text NOT NULL,
  copies int NOT NULL,
  shipping text NOT NULL,
  note text,
  recipient jsonb NOT NULL,
  quote jsonb,
  image_url text NOT NULL,
  image_mime text,
  image_bytes int,
  prodigi_order jsonb NOT NULL,
  admin_notes text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at DESC);
CREATE TABLE IF NOT EXISTS order_events (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  text text NOT NULL
);
CREATE TABLE IF NOT EXISTS usage (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL,
  tool text,
  ok boolean NOT NULL DEFAULT true,
  error_code text,
  link_id text,
  client text,
  who text,
  duration_ms int,
  order_id text
);
CREATE INDEX IF NOT EXISTS usage_at ON usage (at);
CREATE INDEX IF NOT EXISTS usage_who ON usage (who, at);
CREATE TABLE IF NOT EXISTS alerts (
  key text PRIMARY KEY,
  sent_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS login_failures (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key text PRIMARY KEY,
  value text NOT NULL
);`;

export const SHARED_LINK_ID = "shared";

export interface OrderRow {
  id: string;
  created_at: Date;
  status: string;
  test: boolean;
  link_id: string | null;
  link_name: string | null;
  client: string | null;
  size: string;
  frame_color: string;
  fit: string;
  copies: number;
  shipping: string;
  note: string | null;
  recipient: {
    name: string;
    email: string;
    phone?: string;
    address: { line1: string; line2?: string; city: string; state?: string; postal_code: string; country_code: string };
  };
  quote: { total: number; currency: string; breakdown: { print: number; shipping: number; tax: number } } | null;
  image_url: string;
  image_mime: string | null;
  image_bytes: number | null;
  prodigi_order: unknown;
  admin_notes: string;
}

export type NewOrder = Omit<OrderRow, "status" | "test" | "admin_notes" | "link_name"> & { who: string | null };

export interface UsageEvent {
  event: "connect" | "list_tools" | "tool_call" | "error";
  tool?: string;
  ok?: boolean;
  error_code?: string;
  link_id?: string | null;
  client?: string | null;
  who?: string | null;
  duration_ms?: number;
  order_id?: string;
  at?: Date;
}

export interface LinkRow {
  id: string;
  name: string;
  note: string | null;
  created_at: Date;
  disabled_at: Date | null;
  last_seen_at: Date | null;
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const DAY = 86_400_000;

/** A person seen in the usage log: their scrambled chat-app ID, or else their connector link. */
const WHO = `coalesce(who, 'link:' || coalesce(link_id, '?'))`;

export class Db {
  private ready: Promise<void> | undefined;
  constructor(private sql: Sql) {}

  private async q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    this.ready ??= this.sql.query(SCHEMA).then(() => undefined);
    try {
      await this.ready;
    } catch (err) {
      this.ready = undefined; // retry the schema on the next call
      throw err;
    }
    return this.sql.query<T>(text, params);
  }

  // ---------- orders ----------

  async insertOrder(o: NewOrder): Promise<void> {
    await this.q(
      `INSERT INTO orders (id, created_at, link_id, client, who, size, frame_color, fit, copies, shipping, note, recipient, quote, image_url, image_mime, image_bytes, prodigi_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT (id) DO NOTHING`,
      [o.id, o.created_at, o.link_id, o.client, o.who, o.size, o.frame_color, o.fit, o.copies, o.shipping, o.note, JSON.stringify(o.recipient), o.quote ? JSON.stringify(o.quote) : null, o.image_url, o.image_mime, o.image_bytes, JSON.stringify(o.prodigi_order)],
    );
  }

  async addOrderEvent(orderId: string, text: string, at = new Date()): Promise<void> {
    await this.q(`INSERT INTO order_events (order_id, at, text) VALUES ($1,$2,$3)`, [orderId, at, text]);
  }

  async listOrders(f: { search?: string; status?: string; link?: string; limit?: number } = {}): Promise<OrderRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (f.search) {
      params.push(`%${f.search.toLowerCase()}%`);
      where.push(`(lower(o.id) LIKE $${params.length} OR lower(o.recipient->>'name') LIKE $${params.length} OR lower(o.recipient->>'email') LIKE $${params.length})`);
    }
    if (f.status) {
      params.push(f.status);
      where.push(`o.status = $${params.length}`);
    }
    if (f.link) {
      params.push(f.link);
      where.push(`o.link_id = $${params.length}`);
    }
    params.push(f.limit ?? 500);
    return this.q<OrderRow>(
      `SELECT o.*, l.name AS link_name FROM orders o LEFT JOIN links l ON l.id = o.link_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY o.created_at DESC LIMIT $${params.length}`,
      params,
    );
  }

  async getOrder(id: string): Promise<{ order: OrderRow; events: { at: Date; text: string }[] } | null> {
    const [order] = await this.q<OrderRow>(`SELECT o.*, l.name AS link_name FROM orders o LEFT JOIN links l ON l.id = o.link_id WHERE o.id = $1`, [id]);
    if (!order) return null;
    const events = await this.q<{ at: Date; text: string }>(`SELECT at, text FROM order_events WHERE order_id = $1 ORDER BY at, id`, [id]);
    return { order, events };
  }

  async cancelOrder(id: string): Promise<boolean> {
    const rows = await this.q(`UPDATE orders SET status = 'cancelled' WHERE id = $1 AND status = 'received' RETURNING id`, [id]);
    if (rows.length) await this.addOrderEvent(id, "Cancelled in admin");
    return rows.length > 0;
  }

  async setAdminNotes(id: string, notes: string): Promise<void> {
    await this.q(`UPDATE orders SET admin_notes = $2 WHERE id = $1`, [id, notes.slice(0, 5000)]);
  }

  // ---------- connector links ----------

  /** Creates a link and returns its secret token, which is shown once and stored only as a hash. */
  async createLink(name: string, note: string | null): Promise<{ id: string; token: string }> {
    const id = `lnk_${randomBytes(4).toString("hex")}`;
    const token = randomBytes(18).toString("base64url");
    await this.q(`INSERT INTO links (id, name, note, token_hash) VALUES ($1,$2,$3,$4)`, [id, name.slice(0, 80), note?.slice(0, 200) || null, hashToken(token)]);
    return { id, token };
  }

  /** The active link a token belongs to, and records that it was seen. */
  async linkForToken(token: string): Promise<{ id: string; name: string } | null> {
    const [row] = await this.q<{ id: string; name: string }>(
      `UPDATE links SET last_seen_at = now() WHERE token_hash = $1 AND disabled_at IS NULL RETURNING id, name`,
      [hashToken(token)],
    );
    return row ?? null;
  }

  async setLinkEnabled(id: string, enabled: boolean): Promise<void> {
    await this.q(`UPDATE links SET disabled_at = ${enabled ? "NULL" : "now()"} WHERE id = $1`, [id]);
  }

  async listLinks(): Promise<(LinkRow & { people: number; requests: number })[]> {
    return this.q(
      `SELECT l.*,
        (SELECT count(DISTINCT ${WHO}) FROM usage u WHERE u.link_id = l.id)::int AS people,
        (SELECT count(*) FROM orders o WHERE o.link_id = l.id)::int AS requests
       FROM links l ORDER BY l.created_at DESC`,
    );
  }

  // ---------- usage log ----------

  async logUsage(e: UsageEvent): Promise<void> {
    await this.q(
      `INSERT INTO usage (at, event, tool, ok, error_code, link_id, client, who, duration_ms, order_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [e.at ?? new Date(), e.event, e.tool ?? null, e.ok ?? true, e.error_code ?? null, e.link_id ?? null, e.client ?? null, e.who ?? null, e.duration_ms ?? null, e.order_id ?? null],
    );
  }

  async errorsSince(since: Date): Promise<{ at: Date; tool: string | null; error_code: string | null; who: string }[]> {
    return this.q(`SELECT at, tool, error_code, ${WHO} AS who FROM usage WHERE ok = false AND at >= $1 ORDER BY at DESC LIMIT 200`, [since]);
  }

  /** Records an alert unless the same one went out within `quietMs`. True if it should be sent now. */
  async claimAlert(key: string, quietMs: number, now = new Date()): Promise<boolean> {
    const rows = await this.q(
      `INSERT INTO alerts (key, sent_at) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET sent_at = EXCLUDED.sent_at WHERE alerts.sent_at < $3 RETURNING key`,
      [key, now, new Date(now.getTime() - quietMs)],
    );
    return rows.length > 0;
  }

  /** Deletes usage older than 13 months and error details older than 30 days. */
  async applyRetention(now = new Date()): Promise<void> {
    await this.q(`DELETE FROM usage WHERE at < $1`, [new Date(now.getTime() - 396 * DAY)]);
    await this.q(`UPDATE usage SET error_code = NULL WHERE ok = false AND error_code IS NOT NULL AND at < $1`, [new Date(now.getTime() - 30 * DAY)]);
    await this.q(`DELETE FROM login_failures WHERE at < $1`, [new Date(now.getTime() - DAY)]);
  }

  // ---------- admin sign-in lockout ----------

  async recentLoginFailures(source: string, sinceMs: number): Promise<number> {
    const [r] = await this.q<{ n: number }>(`SELECT count(*)::int AS n FROM login_failures WHERE source = $1 AND at >= $2`, [source, new Date(Date.now() - sinceMs)]);
    return r?.n ?? 0;
  }

  async recordLoginFailure(source: string): Promise<void> {
    await this.q(`INSERT INTO login_failures (source) VALUES ($1)`, [source]);
  }

  // ---------- meta ----------

  async getMeta(key: string): Promise<string | null> {
    const [r] = await this.q<{ value: string }>(`SELECT value FROM meta WHERE key = $1`, [key]);
    return r?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.q(`INSERT INTO meta (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value]);
  }

  // ---------- stats ----------

  async stats(days: number, now = new Date()): Promise<Stats> {
    const from = new Date(now.getTime() - days * DAY);
    const week = new Date(now.getTime() - 7 * DAY);
    const one = async (text: string, params: unknown[]) => (await this.q<{ n: number }>(text, params))[0]?.n ?? 0;
    const distinct = (cond: string) => `SELECT count(DISTINCT ${WHO})::int AS n FROM usage WHERE ${cond}`;

    const [connected, usedWeek, newWeek, requestsWeek] = await Promise.all([
      one(distinct(`event IN ('connect','list_tools','tool_call')`), []),
      one(distinct(`event = 'tool_call' AND at >= $1`), [week]),
      one(`SELECT count(*)::int AS n FROM (SELECT ${WHO} AS w, min(at) AS first FROM usage GROUP BY 1) t WHERE first >= $1`, [week]),
      one(`SELECT count(*)::int AS n FROM orders WHERE created_at >= $1`, [week]),
    ]);
    const funnelRows = await Promise.all([
      one(distinct(`at >= $1`), [from]),
      one(distinct(`event = 'tool_call' AND at >= $1`), [from]),
      one(distinct(`event = 'tool_call' AND tool = 'get_price' AND at >= $1`), [from]),
      one(distinct(`event = 'tool_call' AND tool = 'request_print' AND ok AND at >= $1`), [from]),
    ]);
    const perDay = await this.q<{ day: string; n: number }>(
      `SELECT to_char(date_trunc('day', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, count(DISTINCT ${WHO})::int AS n
       FROM usage WHERE at >= $1 GROUP BY 1 ORDER BY 1`,
      [from],
    );
    const byLink = await this.q<{ link: string; connected: number; used: number; requests: number; last_seen: Date | null }>(
      `SELECT coalesce(l.name, CASE WHEN u.link_id = '${SHARED_LINK_ID}' THEN 'Shared link' ELSE 'Unknown' END) AS link,
        count(DISTINCT ${WHO.replace(/\b(who|link_id)\b/g, "u.$1")})::int AS connected,
        count(DISTINCT CASE WHEN u.event = 'tool_call' THEN ${WHO.replace(/\b(who|link_id)\b/g, "u.$1")} END)::int AS used,
        count(CASE WHEN u.event = 'tool_call' AND u.tool = 'request_print' AND u.ok THEN 1 END)::int AS requests,
        max(u.at) AS last_seen
       FROM usage u LEFT JOIN links l ON l.id = u.link_id WHERE u.at >= $1 GROUP BY 1 ORDER BY connected DESC`,
      [from],
    );
    const byClient = await this.q<{ client: string; n: number }>(
      `SELECT coalesce(client, 'Other') AS client, count(DISTINCT ${WHO})::int AS n FROM usage WHERE at >= $1 GROUP BY 1 ORDER BY n DESC`,
      [from],
    );
    const errors = await this.errorsSince(new Date(now.getTime() - DAY));

    // Fill in days with nobody, so the chart has no gaps.
    const counts = new Map(perDay.map((r) => [r.day, r.n]));
    const daily = Array.from({ length: days }, (_, i) => {
      const day = new Date(now.getTime() - (days - 1 - i) * DAY).toISOString().slice(0, 10);
      return { day, people: counts.get(day) ?? 0 };
    });

    return {
      tiles: { connected, usedWeek, newWeek, requestsWeek },
      funnel: { connected: funnelRows[0], usedTool: funnelRows[1], askedPrice: funnelRows[2], requested: funnelRows[3] },
      daily,
      byLink,
      byClient,
      errors,
    };
  }

  /** Yesterday's numbers (UTC day before `now`) for the daily summary email. */
  async daySummary(now = new Date()): Promise<DaySummary> {
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const start = new Date(end.getTime() - DAY);
    const weekStart = new Date(end.getTime() - 7 * DAY);
    const one = async (text: string, params: unknown[]) => (await this.q<{ n: number }>(text, params))[0]?.n ?? 0;
    const range = `at >= $1 AND at < $2`;
    const [people, newPeople, askedPrice, requested, errors, weekPeople, weekRequests] = await Promise.all([
      one(`SELECT count(DISTINCT ${WHO})::int AS n FROM usage WHERE ${range}`, [start, end]),
      one(`SELECT count(*)::int AS n FROM (SELECT ${WHO} AS w, min(at) AS first FROM usage GROUP BY 1) t WHERE first >= $1 AND first < $2`, [start, end]),
      one(`SELECT count(DISTINCT ${WHO})::int AS n FROM usage WHERE event = 'tool_call' AND tool = 'get_price' AND ${range}`, [start, end]),
      one(`SELECT count(*)::int AS n FROM orders WHERE created_at >= $1 AND created_at < $2`, [start, end]),
      one(`SELECT count(*)::int AS n FROM usage WHERE ok = false AND ${range}`, [start, end]),
      one(`SELECT count(DISTINCT ${WHO})::int AS n FROM usage WHERE ${range}`, [weekStart, end]),
      one(`SELECT count(*)::int AS n FROM orders WHERE created_at >= $1 AND created_at < $2`, [weekStart, end]),
    ]);
    const orders = await this.q<{ id: string; size: string; frame_color: string }>(
      `SELECT id, size, frame_color FROM orders WHERE created_at >= $1 AND created_at < $2 ORDER BY created_at`,
      [start, end],
    );
    const [busiest] = await this.q<{ link: string; n: number }>(
      `SELECT coalesce(l.name, CASE WHEN u.link_id = '${SHARED_LINK_ID}' THEN 'Shared link' ELSE 'Unknown' END) AS link,
        count(DISTINCT ${WHO.replace(/\b(who|link_id)\b/g, "u.$1")})::int AS n
       FROM usage u LEFT JOIN links l ON l.id = u.link_id WHERE u.at >= $1 AND u.at < $2 GROUP BY 1 ORDER BY n DESC LIMIT 1`,
      [start, end],
    );
    const errorCodes = await this.q<{ error_code: string | null; n: number }>(
      `SELECT error_code, count(*)::int AS n FROM usage WHERE ok = false AND ${range} GROUP BY 1 ORDER BY n DESC LIMIT 3`,
      [start, end],
    );
    return { day: start.toISOString().slice(0, 10), people, newPeople, askedPrice, requested, errors, errorCodes, weekPeople, weekRequests, orders, busiest: busiest ?? null };
  }
}

export interface Stats {
  tiles: { connected: number; usedWeek: number; newWeek: number; requestsWeek: number };
  funnel: { connected: number; usedTool: number; askedPrice: number; requested: number };
  daily: { day: string; people: number }[];
  byLink: { link: string; connected: number; used: number; requests: number; last_seen: Date | null }[];
  byClient: { client: string; n: number }[];
  errors: { at: Date; tool: string | null; error_code: string | null; who: string }[];
}

export interface DaySummary {
  day: string;
  people: number;
  newPeople: number;
  askedPrice: number;
  requested: number;
  errors: number;
  errorCodes: { error_code: string | null; n: number }[];
  weekPeople: number;
  weekRequests: number;
  orders: { id: string; size: string; frame_color: string }[];
  busiest: { link: string; n: number } | null;
}

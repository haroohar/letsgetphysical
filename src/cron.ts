/**
 * Daily job (Vercel Cron, see vercel.json): emails yesterday's summary and applies the
 * retention rules. Vercel sends `Authorization: Bearer <CRON_SECRET>`.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Db } from "./db.js";
import { dailySummaryEmail, sendQuietly, type Mailer } from "./email.js";
import { log } from "./log.js";

export interface CronEnv {
  db?: Db;
  mailer: Mailer;
  secret?: string;
  adminUrl: string;
  /** Send the summary on days when nobody used it. Default false. */
  sendWhenQuiet?: boolean;
  now?: () => Date;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

export async function handleDaily(req: IncomingMessage, res: ServerResponse, env: CronEnv): Promise<void> {
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const expected = Buffer.from(`Bearer ${env.secret ?? ""}`);
  if (!env.secret || given.length !== expected.length || !timingSafeEqual(given, expected)) return json(res, 401, { error: "unauthorized" });
  if (!env.db) return json(res, 503, { error: "database not configured" });
  const now = (env.now ?? (() => new Date()))();
  try {
    const s = await env.db.daySummary(now);
    const quiet = s.people === 0 && s.requested === 0 && s.errors === 0;
    const sent = quiet && !env.sendWhenQuiet ? false : await sendQuietly(env.mailer, dailySummaryEmail(s, env.adminUrl));
    await env.db.applyRetention(now);
    log("cron.daily", { day: s.day, people: s.people, requests: s.requested, sent });
    return json(res, 200, { ok: true, day: s.day, sent });
  } catch (err) {
    log("cron.failed", { error: String(err) });
    return json(res, 500, { error: "failed" });
  }
}

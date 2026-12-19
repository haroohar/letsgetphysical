// Vercel Cron: daily summary email and data retention (see vercel.json "crons").
import { handleDaily } from "../dist/cron.js";
import { dbFromProcess, mailerFromProcess, siteUrlFromProcess } from "../dist/handler.js";

let env;

export default async function handler(req, res) {
  env ??= { db: dbFromProcess(), mailer: mailerFromProcess(), secret: process.env.CRON_SECRET, adminUrl: `${siteUrlFromProcess()}/admin`, sendWhenQuiet: process.env.DAILY_SUMMARY_WHEN_QUIET === "true" };
  await handleDaily(req, res, env);
}

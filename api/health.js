// For an uptime monitor: 200 when the function runs and the database answers.
import { dbFromProcess } from "../dist/handler.js";

let db;

export default async function handler(req, res) {
  db ??= dbFromProcess();
  let database = "not configured";
  if (db) {
    try {
      await db.getMeta("health");
      database = "ok";
    } catch {
      database = "down";
    }
  }
  res.statusCode = database === "down" ? 503 : 200;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify({ ok: database !== "down", database }));
}

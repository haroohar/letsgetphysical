// Vercel function for /admin pages (see vercel.json rewrites).
import { handleAdmin } from "../dist/admin.js";
import { dbFromProcess, siteUrlFromProcess } from "../dist/handler.js";

let env;

export default async function handler(req, res) {
  env ??= { db: dbFromProcess(), password: process.env.ADMIN_PASSWORD, blobToken: process.env.BLOB_READ_WRITE_TOKEN, siteUrl: siteUrlFromProcess() };
  const path = typeof req.query?.path === "string" ? req.query.path : "";
  const qs = new URL(req.url, "http://x").searchParams;
  qs.delete("path");
  const rest = qs.toString();
  await handleAdmin(req, res, `/${path}${rest ? `?${rest}` : ""}`, env);
}

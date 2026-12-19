/** Local dev server: http://localhost:8787/mcp/<ACCESS_TOKEN> and http://localhost:8787/admin */
import { createServer } from "node:http";
import { handleAdmin } from "./admin.js";
import { envFromProcess, handleMcp } from "./handler.js";
import { log } from "./log.js";

const env = envFromProcess();
const port = Number(process.env.PORT ?? 8787);
createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/admin" || url.startsWith("/admin/") || url.startsWith("/admin?")) {
    void handleAdmin(req, res, url.slice("/admin".length) || "/", { db: env.db, password: process.env.ADMIN_PASSWORD, blobToken: process.env.BLOB_READ_WRITE_TOKEN, siteUrl: env.siteUrl ?? "" });
    return;
  }
  const token = /^\/mcp\/([^/?]+)/.exec(url)?.[1];
  void handleMcp(req, res, token, env);
}).listen(port, () => log("server.started", { url: `http://localhost:${port}/mcp/<ACCESS_TOKEN>` }));

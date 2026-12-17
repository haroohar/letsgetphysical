/** Local dev server for the print inbox: http://localhost:8787/mcp/<INBOX_ACCESS_TOKEN> */
import { createServer } from "node:http";
import { log } from "../log.js";
import { handleInbox, inboxEnvFromProcess } from "./handler.js";

const env = inboxEnvFromProcess();
const port = Number(process.env.PORT ?? 8787);
createServer((req, res) => {
  const m = /^\/mcp\/([^/?]+)/.exec(req.url ?? "");
  void handleInbox(req, res, m?.[1], env);
}).listen(port, () => log("inbox.started", { url: `http://localhost:${port}/mcp/<token>` }));

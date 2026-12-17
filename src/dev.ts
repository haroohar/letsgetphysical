/** Local dev server: http://localhost:8787/mcp/<ACCESS_TOKEN> */
import { createServer } from "node:http";
import { envFromProcess, handleMcp } from "./handler.js";
import { log } from "./log.js";

const env = envFromProcess();
const port = Number(process.env.PORT ?? 8787);
createServer((req, res) => {
  const token = /^\/mcp\/([^/?]+)/.exec(req.url ?? "")?.[1];
  void handleMcp(req, res, token, env);
}).listen(port, () => log("server.started", { url: `http://localhost:${port}/mcp/<ACCESS_TOKEN>` }));

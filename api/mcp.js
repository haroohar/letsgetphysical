// Vercel function. /mcp/<token> is rewritten here (see vercel.json).
import { envFromProcess, handleMcp } from "../dist/handler.js";

let env;

export default async function handler(req, res) {
  env ??= envFromProcess();
  const token = typeof req.query?.token === "string" ? req.query.token : undefined;
  await handleMcp(req, res, token, env);
}

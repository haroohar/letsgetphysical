// Vercel function for the print inbox. /mcp/<token> is rewritten here (see vercel.json).
import { handleInbox, inboxEnvFromProcess } from "../dist/inbox/handler.js";

let env;

export default async function handler(req, res) {
  env ??= inboxEnvFromProcess();
  const token = typeof req.query?.token === "string" ? req.query.token : undefined;
  await handleInbox(req, res, token, env);
}

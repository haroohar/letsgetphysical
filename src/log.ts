/** Structured JSON logs. Never log personal data (names, emails, addresses) or signed URLs. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === "test" && !process.env.LOG_IN_TESTS) return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

/** Drop the query string and fragment: ChatGPT download URLs carry signatures there. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const hadQuery = u.search.length > 0;
    return `${u.protocol}//${u.host}${u.pathname}${hadQuery ? "?[redacted]" : ""}`;
  } catch {
    return "[unparseable url]";
  }
}

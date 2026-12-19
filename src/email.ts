/**
 * Emails to the owner, sent through Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Until a domain is verified in Resend, mail comes from onboarding@resend.dev, which Resend
 * only delivers to the Resend account's own address: fine for alerts to the owner.
 */
import { SIZES } from "./catalog.js";
import type { DaySummary, Db, OrderRow } from "./db.js";
import { log } from "./log.js";

export interface Mailer {
  send(msg: { subject: string; html: string; text: string }): Promise<void>;
}

export function resendMailer(apiKey: string, to: string, from = "Let’s Get Physical <onboarding@resend.dev>"): Mailer {
  return {
    async send({ subject, html, text }) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

export const noMailer: Mailer = {
  async send({ subject }) {
    log("email.skipped", { reason: "RESEND_API_KEY or ALERT_EMAIL not set", subject });
  },
};

/** Never lets an email failure break the caller. */
export async function sendQuietly(mailer: Mailer, msg: { subject: string; html: string; text: string }): Promise<boolean> {
  try {
    await mailer.send(msg);
    return true;
  } catch (err) {
    log("email.failed", { subject: msg.subject, error: String(err) });
    return false;
  }
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number, cur: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
const sizeLabel = (s: string) => SIZES[s as keyof typeof SIZES]?.label ?? s;

function layout(title: string, rows: [string, string][], button?: { href: string; label: string }, footer?: string): string {
  const tr = rows.map(([k, v]) => `<tr><td style="padding:8px 16px 8px 0;color:#5E5952;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:8px 0">${v}</td></tr>`).join("");
  return `<div style="font-family:Inter,Arial,sans-serif;color:#1C1B1A;max-width:620px;font-size:15px;line-height:1.55">
<h2 style="margin:0 0 16px;font-size:20px">${esc(title)}</h2>
<table style="border-collapse:collapse;font-size:14px">${tr}</table>
${button ? `<p style="margin:22px 0"><a href="${esc(button.href)}" style="background:#1C1B1A;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">${esc(button.label)}</a></p>` : ""}
${footer ? `<p style="color:#5E5952;font-size:13px">${esc(footer)}</p>` : ""}
</div>`;
}
const plain = (title: string, rows: [string, string][], extra = "") => `${title}\n\n${rows.map(([k, v]) => `${k}: ${v.replace(/<[^>]+>/g, "")}`).join("\n")}\n${extra}`;

export function newRequestEmail(o: Pick<OrderRow, "id" | "size" | "frame_color" | "fit" | "copies" | "shipping" | "recipient" | "quote" | "note" | "client" | "image_url"> & { link_name: string | null }, adminUrl: string) {
  const a = o.recipient.address;
  const rows: [string, string][] = [
    ["Order", `<code>${esc(o.id)}</code>`],
    ["Print", esc(`${sizeLabel(o.size)}, ${o.frame_color} frame, ${o.fit === "crop" ? "crop to fit" : "whole image"}, ${o.copies} ${o.copies === 1 ? "copy" : "copies"}`)],
    ["Quote", o.quote ? esc(`${money(o.quote.total, o.quote.currency)} (Prodigi test, no margin)`) : "Price check failed; check by hand"],
    ["Customer", esc(`${o.recipient.name} · ${o.recipient.email}`)],
    ["Ship to", esc(`${a.city}${a.state ? `, ${a.state}` : ""}, ${a.country_code} · ${o.shipping}`)],
    ["Came from", esc(`${o.client ?? "Unknown app"} · link “${o.link_name ?? "Shared link"}”`)],
    ...(o.note ? ([["Note", esc(o.note)]] as [string, string][]) : []),
  ];
  const subject = `New print request · ${sizeLabel(o.size).replace(/ cm.*/, "")} ${o.frame_color} · ${o.recipient.name}`;
  const footer = "Test mode: no payment was taken and nothing was sent to the printer.";
  const link = `${adminUrl}/orders/${encodeURIComponent(o.id)}`;
  return {
    subject,
    html: `<p><img src="${esc(o.image_url)}" alt="" style="max-width:220px;max-height:260px;border-radius:8px"></p>` + layout(subject, rows, { href: link, label: "Open in admin" }, footer),
    text: plain(subject, rows, `\nOpen in admin: ${link}\n\n${footer}`),
  };
}

export function dailySummaryEmail(s: DaySummary, adminUrl: string) {
  const subject = `Yesterday: ${s.people} ${s.people === 1 ? "person" : "people"}, ${s.requested} print ${s.requested === 1 ? "request" : "requests"}`;
  const rows: [string, string][] = [
    ["Different people used it", String(s.people)],
    ["Of them new", String(s.newPeople)],
    ["Asked for a price", String(s.askedPrice)],
    ["Sent a request", String(s.requested)],
    ["Requests", s.orders.length ? esc(s.orders.map((o) => `${o.id} (${sizeLabel(o.size)}, ${o.frame_color})`).join(" · ")) : "None"],
    ["Busiest link", s.busiest ? esc(`${s.busiest.link} (${s.busiest.n} ${s.busiest.n === 1 ? "person" : "people"})`) : "None"],
    ["Errors", s.errors ? esc(`${s.errors} (${s.errorCodes.map((e) => `${e.error_code ?? "unknown"} ×${e.n}`).join(", ")})`) : "None"],
    ["Last 7 days", esc(`${s.weekPeople} different people · ${s.weekRequests} requests`)],
  ];
  return { subject, html: layout(subject, rows, { href: `${adminUrl}/stats`, label: "Open Stats" }), text: plain(subject, rows, `\nOpen Stats: ${adminUrl}/stats`) };
}

export const ALERT_THRESHOLD = 5;
export const ALERT_WINDOW_MS = 10 * 60_000;
export const ALERT_QUIET_MS = 60 * 60_000;

const WHAT: Record<string, { what: string; cause: string }> = {
  price_unavailable: { what: "price checks failing", cause: "Prodigi did not answer in time, or rejected the request." },
  download_failed: { what: "image downloads failing", cause: "The chat app’s image links expired or could not be reached." },
  save_failed: { what: "requests could not be saved", cause: "File storage or the database is not answering." },
  internal: { what: "the server is failing", cause: "An unexpected error in the server." },
};

/** After an error: email the owner if errors piled up, at most once an hour per kind of error. */
export async function maybeAlert(db: Db, mailer: Mailer, code: string, adminUrl: string, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - ALERT_WINDOW_MS);
  const recent = (await db.errorsSince(since)).filter((e) => (e.error_code ?? "internal") === code);
  if (recent.length < ALERT_THRESHOLD) return false;
  if (!(await db.claimAlert(`errors:${code}`, ALERT_QUIET_MS, now))) return false;
  const info = WHAT[code] ?? { what: `“${code}” errors`, cause: "See the errors on the Stats page." };
  const first = recent[recent.length - 1]!.at;
  const hhmm = (d: Date) => new Date(d).toISOString().slice(11, 16) + " UTC";
  const people = new Set(recent.map((e) => e.who)).size;
  const subject = `Problem: ${info.what} (${recent.length} in 10 min)`;
  const rows: [string, string][] = [
    ["What happened", esc(`${recent.length} failed between ${hhmm(first)} and ${hhmm(now)}.`)],
    ["Likely cause", esc(info.cause)],
    ["What to do", "Nothing yet. If it continues past an hour, you will get one more email."],
    ["People affected", String(people)],
    ["Error code", `<code>${esc(code)}</code>`],
  ];
  return sendQuietly(mailer, { subject, html: layout(subject, rows, { href: `${adminUrl}/stats`, label: "See errors" }), text: plain(subject, rows) });
}

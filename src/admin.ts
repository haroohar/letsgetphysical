/**
 * /admin: private pages for the owner. Orders, one order, Stats and Connector links.
 * Server-rendered HTML, one password (ADMIN_PASSWORD), a signed cookie, and a lockout after
 * 5 wrong passwords in 15 minutes.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { importOldBlobOrders } from "./blob-import.js";
import { SIZES } from "./catalog.js";
import type { Db, OrderRow, Stats } from "./db.js";
import { log } from "./log.js";

export interface AdminEnv {
  db?: Db;
  password?: string;
  blobToken?: string;
  /** Public base URL, used to show connector links. */
  siteUrl: string;
  now?: () => Date;
}

type Req = IncomingMessage & { body?: unknown };
const COOKIE = "lgp_admin";
const SESSION_MS = 7 * 86_400_000;
const LOCK_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

// ---------- helpers ----------

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number, cur = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
const shortSize = (s: string) => (SIZES[s as keyof typeof SIZES]?.label ?? s).replace(/ cm.*/, "").replace(" × ", "×");
const when = (d: Date | string | null) => {
  if (!d) return "Never";
  const x = new Date(d);
  return `${x.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${x.toISOString().slice(11, 16)}`;
};
const day = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "Never");

function sign(password: string, exp: number) {
  return createHmac("sha256", password).update(`admin-session:${exp}`).digest("base64url");
}
function sessionCookie(password: string, now: number) {
  const exp = now + SESSION_MS;
  return `${COOKIE}=${exp}.${sign(password, exp)}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`;
}
function signedIn(req: Req, password: string, now: number): boolean {
  const raw = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [expS, sig] = (raw ?? "").split(".");
  const exp = Number(expS);
  if (!sig || !Number.isFinite(exp) || exp < now) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(password, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}
function passwordMatches(given: string, expected: string) {
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(given), h(expected));
}
function source(req: Req) {
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "?").split(",")[0]!.trim();
  return createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

async function form(req: Req): Promise<Record<string, string>> {
  if (req.body && typeof req.body === "object") return Object.fromEntries(Object.entries(req.body as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  if (typeof req.body === "string") return Object.fromEntries(new URLSearchParams(req.body));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) break;
    chunks.push(c as Buffer);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

function send(res: ServerResponse, status: number, html: string, headers: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-robots-tag", "noindex");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(html);
}
const redirect = (res: ServerResponse, to: string, headers: Record<string, string> = {}) => {
  res.statusCode = 303;
  res.setHeader("location", to);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end();
};

// ---------- layout ----------

const CSS = `*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,sans-serif;color:#1C1B1A;background:#F6F4F0;font-size:14px;line-height:1.5}
a{color:#B4532A}a:hover{color:#8A3E1F}
.wrap{display:flex;flex-wrap:wrap;min-height:100vh}
nav{flex:1 1 190px;max-width:220px;background:#fff;border-right:1px solid #E6E1D8;padding:20px 14px;display:flex;flex-direction:column;gap:4px}
nav .brand{font-weight:700;margin:0 0 14px 10px}nav .brand small{display:block;font-weight:400;color:#5E5952}
nav a{padding:8px 10px;border-radius:8px;color:#3D3A36;text-decoration:none}nav a.on{background:#F6E7DF;color:#8A3E1F;font-weight:600}
main{flex:999 1 560px;min-width:0;padding:28px 32px;max-width:1200px}
h1{font-size:24px;margin:0 0 18px}.row{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:16px}
.card{background:#fff;border:1px solid #E6E1D8;border-radius:12px;padding:16px 18px}
.scroll{overflow-x:auto;background:#fff;border:1px solid #E6E1D8;border-radius:12px}
table{border-collapse:collapse;width:100%}th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#5E5952;padding:10px 12px;border-bottom:1px solid #E6E1D8;white-space:nowrap}
td{padding:10px 12px;border-bottom:1px solid #F0ECE5;vertical-align:top}
.mono{font-family:ui-monospace,Menlo,monospace;font-size:12.5px}.muted{color:#5E5952;font-size:12.5px}
.chip{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;background:#E4F1E8;color:#1F5C38;white-space:nowrap}.chip.grey{background:#EEE;color:#555}.chip.test{background:#FCEBD9;color:#8A3E1F}
button,.btn{font:inherit;font-weight:600;font-size:13px;padding:8px 14px;border-radius:9px;border:1px solid #D9D3C8;background:#fff;color:#1C1B1A;cursor:pointer;text-decoration:none;display:inline-block}
.primary{background:#1C1B1A;color:#fff;border-color:#1C1B1A}.off{color:#8A847B;background:#F3F1ED;border-style:dashed;cursor:default}
input,select,textarea{font:inherit;font-size:14px;padding:8px 11px;border:1px solid #D9D3C8;border-radius:9px;background:#fff;color:#1C1B1A}
label span{display:block;font-size:12.5px;color:#5E5952;margin-bottom:4px}
.grid{display:grid;gap:14px}.tiles{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.k{font-size:30px;font-weight:700;letter-spacing:-.02em}.lbl{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#B4532A;margin-bottom:6px}
.bar{background:#F1EEE8;border-radius:6px;height:20px;flex:1}.bar div{height:20px;background:#2F6F8F;border-radius:6px;min-width:2px}
.notice{background:#FBF8F3;border:1px solid #E6E1D8;border-radius:12px;padding:14px 16px;margin-bottom:16px}
@media (max-width:640px){nav{max-width:none;flex-basis:100%;flex-direction:row;flex-wrap:wrap;align-items:center;border-right:0;border-bottom:1px solid #E6E1D8;padding:12px}nav .brand{flex-basis:100%;margin:0 0 6px 10px}nav form{margin-top:0!important}main{padding:20px 16px}.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}`;

function page(title: string, active: string, body: string) {
  const nav = [
    ["Orders", "/admin/orders"],
    ["Stats", "/admin/stats"],
    ["Connector links", "/admin/links"],
  ]
    .map(([n, h]) => `<a href="${h}"${n === active ? ' class="on" aria-current="page"' : ""}>${n}</a>`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Let’s Get Physical admin</title><style>${CSS}</style></head>
<body><div class="wrap"><nav aria-label="Admin"><div class="brand">Let’s Get Physical<small>Admin</small></div>${nav}
<form method="post" action="/admin/logout" style="margin-top:12px"><button type="submit" style="border:0;background:none;color:#5E5952;font-weight:400;padding:8px 10px">Sign out</button></form></nav>
<main>${body}</main></div></body></html>`;
}

function loginPage(message = "", status = 200) {
  return {
    status,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Let’s Get Physical admin</title><style>${CSS}</style></head>
<body><main style="max-width:380px;margin:12vh auto"><div class="card"><h1>Admin sign-in</h1>
${message ? `<p role="alert" style="color:#8A3E1F">${esc(message)}</p>` : ""}
<form method="post" action="/admin/login" class="grid"><label><span>Password</span><input type="password" name="password" autocomplete="current-password" required style="width:100%"></label>
<button class="primary" type="submit">Sign in</button></form></div></main></body></html>`,
  };
}

// ---------- pages ----------

const statusChip = (s: string) => `<span class="chip${s === "cancelled" ? " grey" : ""}">${esc(s[0]!.toUpperCase() + s.slice(1))}</span>`;

async function ordersPage(env: AdminEnv & { db: Db }, q: URLSearchParams, imported: number) {
  const f = { search: q.get("q") ?? "", status: q.get("status") ?? "", link: q.get("link") ?? "" };
  const [orders, links] = await Promise.all([env.db.listOrders({ search: f.search || undefined, status: f.status || undefined, link: f.link || undefined }), env.db.listLinks()]);
  const opt = (v: string, label: string, cur: string) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;
  const rows = orders
    .map(
      (o) => `<tr><td class="mono"><a href="/admin/orders/${encodeURIComponent(o.id)}">${esc(o.id)}</a></td>
<td style="white-space:nowrap">${esc(day(o.created_at))}<div class="muted">${esc(new Date(o.created_at).toISOString().slice(11, 16))} UTC</div></td>
<td>${esc(o.recipient.name)}<div class="muted">${esc(o.recipient.address.city)}, ${esc(o.recipient.address.country_code)}</div></td>
<td style="white-space:nowrap">${esc(shortSize(o.size))} · ${esc(o.frame_color)}${o.copies > 1 ? ` ×${o.copies}` : ""}</td>
<td>${o.quote ? esc(money(o.quote.total, o.quote.currency)) : "—"}</td><td>${esc(o.link_name ?? (o.link_id === "shared" ? "Shared link" : "—"))}</td><td>${statusChip(o.status)}</td></tr>`,
    )
    .join("");
  return page(
    "Orders",
    "Orders",
    `<div class="row"><h1 style="margin:0">Orders</h1><a class="btn" href="/admin/orders.csv">Export CSV</a></div>
${imported ? `<div class="notice">Moved ${imported} ${imported === 1 ? "request" : "requests"} from the old public files into the private database, and deleted the files.</div>` : ""}
<form method="get" action="/admin/orders" class="row" style="justify-content:flex-start;align-items:flex-end">
<label style="flex:1;min-width:220px"><span>Search</span><input name="q" value="${esc(f.search)}" placeholder="Name, email or order number" style="width:100%"></label>
<label><span>Status</span><select name="status">${opt("", "All", f.status)}${opt("received", "Received", f.status)}${opt("cancelled", "Cancelled", f.status)}</select></label>
<label><span>Link</span><select name="link">${opt("", "All links", f.link)}${opt("shared", "Shared link", f.link)}${links.map((l) => opt(l.id, l.name, f.link)).join("")}</select></label>
<button type="submit">Filter</button></form>
<div class="scroll"><table><thead><tr><th>Order</th><th>When</th><th>Customer</th><th>Print</th><th>Quote</th><th>Link</th><th>Status</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="muted">No orders yet.</td></tr>`}</tbody></table></div>
<p class="muted">${orders.length} ${orders.length === 1 ? "order" : "orders"} · test mode: no payments yet</p>`,
  );
}

function csv(orders: OrderRow[]) {
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["order", "created_utc", "status", "name", "email", "phone", "line1", "line2", "city", "state", "postal_code", "country", "size", "frame", "fit", "copies", "shipping", "quote", "currency", "link", "note", "image_url"];
  const lines = orders.map((o) => {
    const a = o.recipient.address;
    return [o.id, new Date(o.created_at).toISOString(), o.status, o.recipient.name, o.recipient.email, o.recipient.phone, a.line1, a.line2, a.city, a.state, a.postal_code, a.country_code, o.size, o.frame_color, o.fit, o.copies, o.shipping, o.quote?.total, o.quote?.currency, o.link_name ?? o.link_id, o.note, o.image_url].map(cell).join(",");
  });
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

async function orderPage(env: AdminEnv & { db: Db }, id: string) {
  const found = await env.db.getOrder(id);
  if (!found) return null;
  const { order: o, events } = found;
  const a = o.recipient.address;
  const hist = events.map((e) => `<div style="display:flex;gap:12px"><span class="muted" style="width:110px;flex:none">${esc(when(e.at))}</span><span>${esc(e.text)}</span></div>`).join("");
  return page(
    o.id,
    "Orders",
    `<p class="muted" style="margin:0"><a href="/admin/orders">← Orders</a></p>
<div class="row" style="margin-top:6px"><h1 style="margin:0">Order <span class="mono" style="font-size:18px">${esc(o.id)}</span></h1><span>${o.test ? '<span class="chip test">Test</span> ' : ""}${statusChip(o.status)}</span></div>
<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));align-items:start">
<div><img src="${esc(o.image_url)}" alt="The customer’s picture" style="width:100%;max-height:340px;object-fit:contain;border-radius:10px;border:1px solid #E6E1D8;background:#fff">
<div class="muted">${o.image_mime ? esc(o.image_mime.replace("image/", "").toUpperCase()) : ""}${o.image_bytes ? ` · ${(o.image_bytes / 1024 / 1024).toFixed(1)} MB` : ""} · <a href="${esc(o.image_url)}" target="_blank" rel="noopener noreferrer">Open original</a></div></div>
<div class="card"><div class="lbl">Print</div>${esc(SIZES[o.size as keyof typeof SIZES]?.label ?? o.size)}<br>${esc(o.frame_color[0]!.toUpperCase() + o.frame_color.slice(1))} frame<br>${o.fit === "crop" ? "Crop to fit" : "Whole image"}<br>${o.copies} ${o.copies === 1 ? "copy" : "copies"} · ${esc(o.shipping)} shipping
${o.note ? `<br>Note: “${esc(o.note)}”` : ""}
<div class="lbl" style="margin-top:14px">Price</div>${o.quote ? `Prodigi test quote <b>${esc(money(o.quote.total, o.quote.currency))}</b><div class="muted">Print ${esc(money(o.quote.breakdown.print, o.quote.currency))} · shipping ${esc(money(o.quote.breakdown.shipping, o.quote.currency))} · tax ${esc(money(o.quote.breakdown.tax, o.quote.currency))}</div>` : "Price check failed; check by hand"}</div>
<div class="card"><div class="lbl">Customer</div>${esc(o.recipient.name)}<br><a href="mailto:${esc(o.recipient.email)}">${esc(o.recipient.email)}</a>${o.recipient.phone ? `<br>${esc(o.recipient.phone)}` : ""}<br>${esc(a.line1)}${a.line2 ? `<br>${esc(a.line2)}` : ""}<br>${esc(a.city)}${a.state ? `, ${esc(a.state)}` : ""} ${esc(a.postal_code)}<br>${esc(a.country_code)}
<div class="lbl" style="margin-top:14px">Came from</div>${esc(o.client ?? "Unknown app")} · link “${esc(o.link_name ?? (o.link_id === "shared" ? "Shared link" : "—"))}”</div></div>
<div class="row" style="justify-content:flex-start;margin:18px 0">
${o.status === "received" ? `<form method="post" action="/admin/orders/${encodeURIComponent(o.id)}/cancel"><button type="submit">Cancel request</button></form>` : ""}
<span class="btn off" title="Comes in Phase 3">Approve &amp; send to Prodigi · Phase 3</span><span class="btn off" title="Comes in Phase 2">Refund · Phase 2</span></div>
<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))"><div><div class="lbl">History</div><div class="grid" style="gap:8px">${hist || '<span class="muted">Nothing yet.</span>'}</div></div>
<form method="post" action="/admin/orders/${encodeURIComponent(o.id)}/notes"><label><span class="lbl" style="display:block">Your notes</span><textarea name="notes" rows="4" style="width:100%">${esc(o.admin_notes)}</textarea></label><button type="submit" style="margin-top:8px">Save notes</button></form></div>`,
  );
}

function statsPage(s: Stats, days: number) {
  const tile = (k: number, t: string, sub: string) => `<div class="card"><div class="k">${k}</div><div style="font-weight:600">${t}</div><div class="muted">${sub}</div></div>`;
  const max = Math.max(1, ...s.daily.map((d) => d.people));
  const bars = s.daily
    .map((d) => `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px" title="${esc(d.day)}: ${d.people}"><div style="width:100%;height:${Math.round((d.people / max) * 120)}px;min-height:${d.people ? 3 : 0}px;background:#B4532A;border-radius:4px 4px 0 0"></div><span style="font-size:10.5px;color:#5E5952">${Number(d.day.slice(8))}</span></div>`)
    .join("");
  const top = Math.max(1, s.funnel.connected);
  const step = (n: string, v: number) => `<div style="display:flex;align-items:center;gap:12px"><span style="width:150px;flex:none">${n}</span><div class="bar"><div style="width:${Math.round((v / top) * 100)}%"></div></div><span style="width:80px;text-align:right"><b>${v}</b> ${v === 1 ? "person" : "people"}</span></div>`;
  const range = [7, 14, 30].map((d) => `<a class="btn${d === days ? " primary" : ""}" href="/admin/stats?days=${d}">${d} days</a>`).join(" ");
  const links = s.byLink.map((l) => `<tr><td>${esc(l.link)}</td><td>${l.connected}</td><td>${l.used}</td><td>${l.requests}</td><td>${esc(day(l.last_seen))}</td></tr>`).join("");
  const clients = s.byClient.map((c) => `<div style="display:flex;justify-content:space-between"><span>${esc(c.client)}</span><b>${c.n}</b></div>`).join("");
  const errors = s.errors.slice(0, 8).map((e) => `<div style="display:flex;gap:10px"><span class="muted" style="width:90px;flex:none">${esc(when(e.at))}</span><span class="mono">${esc(e.error_code ?? "error")}</span><span class="muted">${esc(e.tool ?? "")}</span></div>`).join("");
  return page(
    "Stats",
    "Stats",
    `<div class="row"><h1 style="margin:0">Stats</h1><div>${range}</div></div>
<div class="grid tiles" style="margin-bottom:16px">${tile(s.tiles.connected, "People connected", "loaded the tools at least once")}${tile(s.tiles.usedWeek, "People who used it", "last 7 days, each counted once")}${tile(s.tiles.newWeek, "New this week", "first time we saw them")}${tile(s.tiles.requestsWeek, "Print requests", "last 7 days")}</div>
<div class="card" style="margin-bottom:16px"><div style="font-weight:600;margin-bottom:12px">Different people per day <span class="muted">(last ${days} days, UTC)</span></div><div style="display:flex;gap:4px;height:140px;align-items:flex-end">${bars}</div></div>
<div class="card grid" style="margin-bottom:16px;gap:10px"><div style="font-weight:600">From connecting to ordering <span class="muted">(people, last ${days} days)</span></div>
${step("Connected the app", s.funnel.connected)}${step("Used a tool", s.funnel.usedTool)}${step("Asked for a price", s.funnel.askedPrice)}${step("Sent a print request", s.funnel.requested)}
<div style="display:flex;align-items:center;gap:12px;color:#5E5952"><span style="width:150px;flex:none">Paid</span><span class="muted">Added in Phase 2 (payments)</span></div></div>
<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start">
<div class="scroll"><table><thead><tr><th>Link</th><th>Connected</th><th>Used it</th><th>Requests</th><th>Last seen</th></tr></thead><tbody>${links || '<tr><td colspan="5" class="muted">Nobody yet.</td></tr>'}</tbody></table></div>
<div class="card"><div style="font-weight:600;margin-bottom:8px">Chat app</div>${clients || '<span class="muted">Nobody yet.</span>'}
<div style="font-weight:600;margin:14px 0 6px">Errors, last 24 h</div>${errors || '<span class="muted">None</span>'}</div></div>
<p class="muted">A person is counted once however many times they use it: by a scrambled form of ChatGPT’s anonymous user ID, or by connector link when the chat app sends no ID.</p>`,
  );
}

async function linksPage(env: AdminEnv & { db: Db }, created?: { name: string; token: string }) {
  const links = await env.db.listLinks();
  const rows = links
    .map(
      (l) => `<tr><td style="font-weight:600">${esc(l.name)}${l.note ? `<div class="muted" style="font-weight:400">${esc(l.note)}</div>` : ""}</td><td>${esc(day(l.created_at))}</td><td>${esc(day(l.last_seen_at))}</td><td>${l.people}</td><td>${l.requests}</td>
<td>${l.disabled_at ? '<span class="chip grey">Off</span>' : '<span class="chip">On</span>'}</td>
<td><form method="post" action="/admin/links/${encodeURIComponent(l.id)}/${l.disabled_at ? "on" : "off"}"><button type="submit">${l.disabled_at ? "Turn on" : "Turn off"}</button></form></td></tr>`,
    )
    .join("");
  return page(
    "Connector links",
    "Connector links",
    `<h1>Connector links</h1>
<form method="post" action="/admin/links" class="card row" style="justify-content:flex-start;align-items:flex-end;margin-bottom:16px">
<label style="flex:1;min-width:160px"><span>Name</span><input name="name" required maxlength="80" placeholder="e.g. Shira" style="width:100%"></label>
<label style="flex:1.4;min-width:200px"><span>Note (only you see it)</span><input name="note" maxlength="200" placeholder="e.g. Sister, testing on phone" style="width:100%"></label>
<button class="primary" type="submit">Create link</button></form>
${created ? `<div class="notice"><div style="font-weight:600;margin-bottom:6px">New link for ${esc(created.name)}</div><input readonly class="mono" value="${esc(`${env.siteUrl}/mcp/${created.token}`)}" style="width:100%" onclick="this.select()" aria-label="New connector link"><div class="muted" style="margin-top:6px">Shown once. Copy it now and send it privately; they paste it in their chat app’s connector settings.</div></div>` : ""}
<div class="scroll"><table><thead><tr><th>Name</th><th>Created</th><th>Last seen</th><th>People</th><th>Requests</th><th>State</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="muted">No links yet. The original shared link keeps working.</td></tr>'}</tbody></table></div>
<p class="muted">The original shared link (from the setup guide) keeps working and shows as “Shared link” in Stats. Change ACCESS_TOKEN in Vercel to switch it off.</p>`,
  );
}

// ---------- router ----------

export async function handleAdmin(req: Req, res: ServerResponse, path: string, env: AdminEnv): Promise<void> {
  const now = (env.now ?? (() => new Date()))().getTime();
  if (!env.password) return send(res, 503, loginPage("Admin is not set up yet: add ADMIN_PASSWORD in Vercel.").html);
  if (!env.db) return send(res, 503, loginPage("The database is not connected yet: add DATABASE_URL in Vercel.").html);
  const db = env.db;
  const full = { ...env, db };
  const url = new URL(path.startsWith("/") ? path : `/${path}`, "http://x");
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method ?? "GET";

  try {
    if (p === "/login") {
      if (method !== "POST") return send(res, 200, loginPage().html);
      const src = source(req);
      if ((await db.recentLoginFailures(src, LOCK_WINDOW_MS)) >= MAX_FAILURES) {
        log("admin.login_locked");
        return send(res, 429, loginPage("Too many wrong passwords. Try again in 15 minutes.").html);
      }
      const { password = "" } = await form(req);
      if (!passwordMatches(password, env.password)) {
        await db.recordLoginFailure(src);
        log("admin.login_failed");
        return send(res, 401, loginPage("Wrong password.").html);
      }
      log("admin.login");
      return redirect(res, "/admin/orders", { "set-cookie": sessionCookie(env.password, now) });
    }
    if (!signedIn(req, env.password, now)) return method === "GET" ? redirect(res, "/admin/login") : send(res, 401, loginPage("Please sign in again.").html);
    if (method === "POST" && p === "/logout") return redirect(res, "/admin/login", { "set-cookie": `${COOKIE}=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });

    if (method === "GET" && (p === "/" || p === "/orders")) {
      const imported = await importOldBlobOrders(db, env.blobToken).catch((err) => (log("blob_import.failed", { error: String(err) }), 0));
      return send(res, 200, await ordersPage(full, url.searchParams, imported));
    }
    if (method === "GET" && p === "/orders.csv") {
      res.statusCode = 200;
      res.setHeader("content-type", "text/csv; charset=utf-8");
      res.setHeader("content-disposition", `attachment; filename="orders-${new Date(now).toISOString().slice(0, 10)}.csv"`);
      res.setHeader("cache-control", "no-store");
      return void res.end(csv(await db.listOrders({ limit: 100_000 })));
    }
    const om = /^\/orders\/([^/]+)(?:\/(cancel|notes))?$/.exec(p);
    if (om) {
      const id = decodeURIComponent(om[1]!);
      if (method === "GET" && !om[2]) {
        const html = await orderPage(full, id);
        return html ? send(res, 200, html) : send(res, 404, page("Not found", "Orders", "<h1>Order not found</h1>"));
      }
      if (method === "POST" && om[2] === "cancel") await db.cancelOrder(id);
      if (method === "POST" && om[2] === "notes") await db.setAdminNotes(id, (await form(req)).notes ?? "");
      return redirect(res, `/admin/orders/${encodeURIComponent(id)}`);
    }
    if (method === "GET" && p === "/stats") {
      const days = [7, 14, 30].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 14;
      return send(res, 200, statsPage(await db.stats(days, new Date(now)), days));
    }
    if (p === "/links") {
      if (method === "POST") {
        const f = await form(req);
        const name = (f.name ?? "").trim();
        if (!name) return redirect(res, "/admin/links");
        const { token } = await db.createLink(name, (f.note ?? "").trim() || null);
        log("admin.link_created");
        return send(res, 200, await linksPage(full, { name, token }));
      }
      return send(res, 200, await linksPage(full));
    }
    const lm = /^\/links\/([^/]+)\/(on|off)$/.exec(p);
    if (lm && method === "POST") {
      await db.setLinkEnabled(decodeURIComponent(lm[1]!), lm[2] === "on");
      return redirect(res, "/admin/links");
    }
    return send(res, 404, page("Not found", "", "<h1>Page not found</h1>"));
  } catch (err) {
    log("admin.error", { path: p, error: String(err) });
    return send(res, 500, page("Error", "", "<h1>Something went wrong</h1><p>Try again in a minute. The error was logged.</p>"));
  }
}

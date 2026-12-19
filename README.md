# Let’s Get Physical

An MCP server that lets someone in ChatGPT (or any MCP chat app) send an image to be printed as a framed fine-art print. It collects everything a [Prodigi](https://www.prodigi.com/print-api/docs/v4/) order needs, keeps the image in [Vercel Blob](https://vercel.com/docs/vercel-blob) and the order, with the customer's details, in a private Postgres database, and emails the owner. Orders are placed by hand for now. No payment is taken and nothing is sent to Prodigi yet.

## The tools

`get_price` (read-only) returns Prodigi's live price for a size, frame colour, number of copies, shipping speed and delivery country: print, shipping, tax and the total. The customer pays Prodigi's price with no margin for now (`customerPrice` in `src/catalog.ts`), in USD.

### `request_print`

| Input | Required | Becomes in the Prodigi order |
| --- | --- | --- |
| `image` (ChatGPT file) or `image_url` (https link) | one of them | `items[].assets[].url`: the image's Blob URL |
| `size`: `30x40cm`, `40x50cm`, `50x70cm` | yes | `items[].sku` (see `src/catalog.ts`) |
| `frame_color`: `black`, `white` | yes | `items[].attributes.color` |
| `fit`: `crop` (default), `whole_image` | no | `items[].sizing`: `fillPrintArea`, `fitPrintArea` |
| `copies`: 1–5, default 1 | no | `items[].copies` |
| `shipping`: `budget`, `standard` (default), `express` | no | `shippingMethod` |
| `recipient`: name, email, optional phone, address (line1, optional line2, city, optional state, postal code, country code) | yes | `recipient` |
| `note` | no | kept alongside the order |

The tool description tells the model to ask for every required field, show the total from `get_price`, and confirm the order with the user before calling. The quoted price is saved with the request.

Each request is split in two:
- **Blob** holds only the image, under `requests/<timestamp> <request_id>/image-<suffix>.png` (or `.jpg`). The random suffix makes the URL unguessable; it is the print file Prodigi downloads. No names, emails or addresses.
- **The database** (`orders` table) holds everything else: the customer, the choices, the quoted price, `prodigi_order` (a ready-to-send body for `POST /v4.0/orders`) and a history of changes. Only `/admin` reads it.

Older versions saved a public `order.json` next to each image. The first time `/admin` is opened, those files are moved into the database and deleted.

## Admin, stats and emails

`/admin` (password: `ADMIN_PASSWORD`) has four pages:
- **Orders**: every request, with search, filters and CSV export.
- **Order detail**: the picture, choices, customer, price and history, a notes field, and Cancel.
- **Stats**: people connected, people who used it in the last 7 days, new people, requests, a daily chart of different people, a funnel in people, and breakdowns by link and chat app.
- **Connector links**: a link per person or group (`/mcp/<token>`, token shown once and stored only as a hash), each of which can be turned off. The original `ACCESS_TOKEN` link keeps working and counts as “Shared link”.

Every MCP request is logged to the `usage` table: event, tool, outcome, link, chat app and a scrambled person ID (an HMAC of ChatGPT's anonymous `openai/subject`; by link when the app sends none). Never names, emails, addresses, images or chat text. Usage is kept 13 months; error codes 30 days.

Emails go to `ALERT_EMAIL` through [Resend](https://resend.com):
- **New print request**: on every `request_print`.
- **Daily summary**: yesterday's numbers, at 06:00 UTC (08:00 in Israel in winter), from Vercel Cron calling `/api/daily`. Skipped on days with no activity unless `DAILY_SUMMARY_WHEN_QUIET=true`.
- **Something broke**: 5 errors of one kind in 10 minutes; at most one email per kind per hour.

`/health` answers 200 while the function and database are up, for an uptime monitor.

## How it runs

| Part | Where |
| --- | --- |
| Tool | `src/server.ts`, with the order schema and the Prodigi mapping in `src/order.ts` and `src/catalog.ts` |
| HTTP | `src/handler.ts`: stateless Streamable HTTP with JSON responses, served by `api/mcp.js` on Vercel |
| Storage | `src/storage.ts`: Vercel Blob (images only) |
| Database | `src/db.ts`: Postgres via `DATABASE_URL` (Neon in production); tables are created on first use |
| Admin | `src/admin.ts`, served by `api/admin.js` at `/admin` |
| Emails | `src/email.ts` (Resend), daily job in `src/cron.ts` served by `api/daily.js` |
| Access | The MCP URL is `/mcp/<ACCESS_TOKEN>` or `/mcp/<link token>` from `/admin/links`. Change `ACCESS_TOKEN` or turn a link off to cut access |

Environment variables are listed in `.env.example`.

```bash
npm install
```

```bash
npm test
```

```bash
ACCESS_TOKEN=dev DATABASE_URL=... BLOB_READ_WRITE_TOKEN=... PRODIGI_API_KEY=... ADMIN_PASSWORD=... npm run dev
```

## Before the first real order

- US quotes carry Prodigi's sales-tax warning (tax shows as $0.00, but US sales tax may be added). Check how tax is billed before charging customers.

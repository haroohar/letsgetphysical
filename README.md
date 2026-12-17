# letsgetphysical: print from chat

An MCP server that lets someone in ChatGPT (or any MCP chat app) send an image to be printed as a framed fine-art print. It collects everything a [Prodigi](https://www.prodigi.com/print-api/docs/v4/) order needs and saves the image and the order to [Vercel Blob](https://vercel.com/docs/vercel-blob). Orders are placed by hand for now. No payment is taken and nothing is sent to Prodigi yet.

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

Each request is saved in the Blob store under `requests/<timestamp> <request_id>/`. To see the requests, open the Vercel project, then Storage, then the `letsgetphysical-prints` store. Each request holds:
- `image-<suffix>.png` or `.jpg`: the original image. Its URL is the print file Prodigi downloads.
- `order-<suffix>.json`: the request and its `quoted_price`, plus `prodigi_order`, a ready-to-send body for `POST /v4.0/orders`.

Blob adds a random suffix to each file name, so the URLs can't be guessed. They are public to anyone who has the link, and `order.json` holds the recipient's address.

## How it runs

| Part | Where |
| --- | --- |
| Tool | `src/server.ts`, with the order schema and the Prodigi mapping in `src/order.ts` and `src/catalog.ts` |
| HTTP | `src/handler.ts`: stateless Streamable HTTP with JSON responses, served by `api/mcp.js` on Vercel |
| Storage | `src/storage.ts`: Vercel Blob, using the store connected to the project |
| Access | The MCP URL is `/mcp/<ACCESS_TOKEN>`. Anyone with the URL can send requests; change the token to cut access |

Environment variables: `ACCESS_TOKEN`, `BLOB_READ_WRITE_TOKEN` (added when the store is connected), `PRODIGI_API_KEY`, and optionally `PRODIGI_API_URL` (defaults to the sandbox). See `.env.example`.

```bash
npm install
```

```bash
npm test
```

```bash
ACCESS_TOKEN=dev BLOB_READ_WRITE_TOKEN=... PRODIGI_API_KEY=... npm run dev
```

## Before the first real order

- US quotes carry Prodigi's sales-tax warning (tax shows as $0.00, but US sales tax may be added). Check how tax is billed before charging customers.

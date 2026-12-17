# letsgetphysical: print from chat

An MCP server that lets someone in ChatGPT (or any MCP chat app) send an image to be printed as a framed fine-art print. It collects everything a [Prodigi](https://www.prodigi.com/print-api/docs/v4/) order needs and saves the image and the order to a Google Drive folder. Orders are placed by hand for now. No payment is taken and nothing is sent to Prodigi yet.

## The tools

`get_price` (read-only) returns Prodigi's live price for a size, frame colour, number of copies, shipping speed and delivery country: print, shipping, tax and the total. The customer pays Prodigi's price with no margin for now (`customerPrice` in `src/catalog.ts`), in USD.

### `request_print`

| Input | Required | Becomes in the Prodigi order |
| --- | --- | --- |
| `image` (ChatGPT file) or `image_url` (https link) | one of them | `items[].assets[].url` once the print file is published |
| `size`: `30x40cm`, `40x50cm`, `50x70cm` | yes | `items[].sku` (see `src/catalog.ts`) |
| `frame_color`: `black`, `white` | yes | `items[].attributes.color` |
| `fit`: `crop` (default), `whole_image` | no | `items[].sizing`: `fillPrintArea`, `fitPrintArea` |
| `copies`: 1–5, default 1 | no | `items[].copies` |
| `shipping`: `budget`, `standard` (default), `express` | no | `shippingMethod` |
| `recipient`: name, email, optional phone, address (line1, optional line2, city, optional state, postal code, country code) | yes | `recipient` |
| `note` | no | kept alongside the order |

The tool description tells the model to ask for every required field, show the total from `get_price`, and confirm the order with the user before calling. The quoted price is saved with the request.

Each request becomes a subfolder of **Print requests** in Google Drive, named `<timestamp> <request_id>`. It holds:
- `image.png` or `image.jpg`: the original image
- `order.json`: the request and its `quoted_price`, plus `prodigi_order`, a ready-to-send body for `POST /v4.0/orders`. The asset `url` is null until a public print-file link exists.

## How it runs

| Part | Where |
| --- | --- |
| Tool | `src/server.ts`, with the order schema and the Prodigi mapping in `src/order.ts` and `src/catalog.ts` |
| HTTP | `src/handler.ts`: stateless Streamable HTTP with JSON responses, served by `api/mcp.js` on Vercel |
| Drive | `drive-bridge/Code.gs`: a Google Apps Script web app that runs as the folder owner. The server sends it each request together with a shared secret |
| Access | The MCP URL is `/mcp/<ACCESS_TOKEN>`. Anyone with the URL can send requests; change the token to cut access |

Environment variables: `ACCESS_TOKEN`, `DRIVE_BRIDGE_URL`, `DRIVE_BRIDGE_SECRET`, `PRODIGI_API_KEY`, and optionally `PRODIGI_API_URL` (defaults to the sandbox). See `.env.example`.

```bash
npm install
```

```bash
npm test
```

```bash
ACCESS_TOKEN=dev DRIVE_BRIDGE_URL=... DRIVE_BRIDGE_SECRET=... npm run dev
```

## Before the first real order

- The `40x50cm` and `50x70cm` SKUs (`GLOBAL-CFP-16X20`, `GLOBAL-CFP-20X28`) follow Prodigi's naming but aren't confirmed yet. Check them with `GET /v4.0/products/{sku}`. `GLOBAL-CFP-12X16` is confirmed.
- Prodigi needs a public link to the print file. Drive files are private, so the image must be published somewhere first.

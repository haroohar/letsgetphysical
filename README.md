# letsgetphysical: print from chat

A ChatGPT plugin (a remote MCP server with an inline widget) that turns an image made in ChatGPT into a framed print. See the PRD and technical design for the full plan.

**Test environment only.** The server starts in test mode and refuses to start if a live key is configured. No real orders are placed and no money moves.

## Status: phase 1 (skeleton)

| Part | Phase 1 state |
| --- | --- |
| MCP server | Streamable HTTP at `/mcp`, stateless, no OAuth yet (developer mode) |
| `prepare_print` | Takes the image via `openai/fileParams`, downloads it right away, logs the download (URL with the signature redacted), checks format, 25 MB limit and animation, and applies the **real resolution rule** (50 PPI source, max 4× to 150 DPI) |
| `upload_image` | Widget-only fallback (`openai/visibility: private`) for when the file doesn't arrive |
| `list_products` | The v1 catalog with sizes the artwork can't support marked and explained |
| `preview_print` | Renders a framed mockup of the real crop, stub price, `confirmation_token` valid 30 min, stored only as a hash |
| `checkout` | Validates the token, one order per preview, returns a **stub** checkout page at `/test-checkout/:id` with a "Simulate payment" button |
| `order_status` | Status and timeline from the in-memory store |
| Widget | `widget/print.html`: test-mode banner, size and frame pickers, mockup, "Add image" upload, regenerate prompt |
| Not yet | Semantic review, sharpness metrics, upscaling, Prodigi, Stripe, Postgres, R2, OAuth, crop dragging (listed in `stubbed_checks` on every verdict) |

## Run it

```bash
npm install
```

```bash
npm run dev
```

The MCP endpoint is `http://localhost:8787/mcp`. To connect ChatGPT in developer mode, expose it over HTTPS (for example with a tunnel), set `PUBLIC_BASE_URL` to that HTTPS origin so mockup links work, and add `<origin>/mcp` as a connector.

```bash
npm test
```

## Layout

```
src/config.ts      environment gate (test by default, key/mode checks at startup)
src/catalog.ts     v1 sizes and frames (placeholder SKUs and prices)
src/resolution.ts  resolution rule
src/intake.ts      download and intake checks
src/quality.ts     verdict logic (resolution only in phase 1)
src/mockup.ts      crop maths and framed mockup
src/store.ts       in-memory store shaped like the Postgres data model
src/mcp.ts         tools and widget resource
src/app.ts         HTTP routes
widget/print.html  inline widget
```

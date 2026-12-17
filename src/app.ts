import express, { type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "./config.js";
import { log } from "./log.js";
import { createPrintServer, type Deps } from "./mcp.js";
import type { Store } from "./store.js";

export function createApp(config: Config, store: Store, deps: Pick<Deps, "gate"> & Partial<Deps>) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, mode: config.mode });
  });

  // Stateless Streamable HTTP: a fresh MCP server per request, shared store.
  app.post("/mcp", async (req: Request, res: Response) => {
    const server = createPrintServer({ config, store, ...deps });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      log("mcp.error", { error: String(err) });
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });
  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  };
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  app.get("/mockups/:file", (req, res) => {
    const id = req.params.file.replace(/\.png$/, "");
    const preview = store.previews.get(id);
    if (!preview) {
      res.status(404).end();
      return;
    }
    res.type("png").set("Cache-Control", "private, max-age=1800").send(preview.mockup);
  });

  // Stand-in for Stripe Checkout until phase 4. Test mode only.
  if (config.mode === "test") {
    app.get("/test-checkout/:orderId", (req, res) => {
      const order = store.orders.get(req.params.orderId);
      if (!order) {
        res.status(404).send("Unknown order");
        return;
      }
      const preview = store.previews.get(order.previewId)!;
      res.type("html").send(`<!doctype html><meta name="viewport" content="width=device-width">
<title>Test checkout</title>
<body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<p style="background:#fff3cd;padding:.5rem .75rem;border-radius:6px"><b>Test mode.</b> No payment is taken and nothing is printed.</p>
<h1 style="font-size:1.3rem">Framed print</h1>
<img src="/mockups/${preview.id}.png" alt="Print mockup" style="max-width:100%">
<p>Total: <b>$${(preview.priceCents / 100).toFixed(2)}</b> including shipping</p>
<p>Status: <b>${order.status.replace(/_/g, " ")}</b></p>
${order.status === "awaiting_payment" ? `<form method="post" action="/test-checkout/${order.id}/pay"><button style="font-size:1rem;padding:.6rem 1rem">Simulate payment</button></form>` : ""}
</body>`);
    });
    app.post("/test-checkout/:orderId/pay", (req, res) => {
      const order = store.orders.get(req.params.orderId);
      if (!order) {
        res.status(404).send("Unknown order");
        return;
      }
      if (order.status === "awaiting_payment") {
        order.status = "paid";
        order.timeline.push({ at: new Date(), status: "paid", note: "Simulated test payment" });
        log("test_checkout.paid", { order_id: order.id });
      }
      res.redirect(303, `/test-checkout/${order.id}`);
    });
  }

  return app;
}

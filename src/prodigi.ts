/**
 * Prodigi Print API v4 client: prices (quotes) for now, orders later.
 * https://www.prodigi.com/print-api/docs/v4/#quotes
 */
import { log } from "./log.js";

export const PRODIGI_SANDBOX_URL = "https://api.sandbox.prodigi.com/v4.0";

export interface QuoteRequest {
  sku: string;
  copies: number;
  color: string;
  /** Lowercase Prodigi shipping method: budget, standard, express. */
  shippingMethod: string;
  countryCode: string;
  currency: string;
}

export interface Money {
  amount: number;
  currency: string;
}

export interface Quote {
  items: Money;
  shipping: Money;
  tax: Money;
  total: Money;
  /** Prodigi's warnings, e.g. destinationCountryCode.UsSalesTaxWarning. */
  issues: string[];
}

export interface Prodigi {
  quote(req: QuoteRequest): Promise<Quote>;
}

export class ProdigiError extends Error {}

interface RawMoney {
  amount: string;
  currency: string;
}

const money = (m: RawMoney | undefined, currency: string): Money => ({ amount: m ? Number(m.amount) : 0, currency: m?.currency ?? currency });

export function prodigiClient(apiKey: string, baseUrl = PRODIGI_SANDBOX_URL, timeoutMs = 15_000): Prodigi {
  return {
    async quote(req) {
      const body = {
        shippingMethod: req.shippingMethod,
        destinationCountryCode: req.countryCode,
        currencyCode: req.currency,
        items: [{ sku: req.sku, copies: req.copies, attributes: { color: req.color }, assets: [{ printArea: "default" }] }],
      };
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/quotes`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new ProdigiError(`Prodigi unreachable: ${String(err)}`);
      }
      const text = await res.text();
      let data: {
        outcome?: string;
        quotes?: { costSummary?: { items?: RawMoney; shipping?: RawMoney; totalTax?: RawMoney; totalCost?: RawMoney } }[];
        issues?: { errorCode?: string; description?: string }[];
        failures?: unknown;
      };
      try {
        data = JSON.parse(text);
      } catch {
        throw new ProdigiError(`Prodigi returned HTTP ${res.status} without JSON`);
      }
      log("prodigi.quote", { status: res.status, outcome: data.outcome, sku: req.sku, country: req.countryCode, issues: data.issues?.map((i) => i.errorCode) });
      const cost = data.quotes?.[0]?.costSummary;
      if (!res.ok || !cost?.totalCost) {
        throw new ProdigiError(`Prodigi quote failed (HTTP ${res.status}, ${data.outcome ?? "no outcome"}): ${JSON.stringify(data.failures ?? data.issues ?? text.slice(0, 300))}`);
      }
      return {
        items: money(cost.items, req.currency),
        shipping: money(cost.shipping, req.currency),
        tax: money(cost.totalTax, req.currency),
        total: money(cost.totalCost, req.currency),
        issues: (data.issues ?? []).map((i) => i.errorCode ?? i.description ?? "unknown"),
      };
    },
  };
}

export const unconfiguredProdigi: Prodigi = {
  async quote() {
    throw new ProdigiError("Prodigi not configured (set PRODIGI_API_KEY)");
  },
};

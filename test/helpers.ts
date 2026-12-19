import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PGlite } from "@electric-sql/pglite";
import { Db, type Sql } from "../src/db.js";
import type { Mailer } from "../src/email.js";
import { ProdigiError, type Prodigi, type QuoteRequest } from "../src/prodigi.js";
import { createServer, type CallContext } from "../src/server.js";
import { StorageError, type Storage } from "../src/storage.js";

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export const RECIPIENT = {
  name: "Dana Levi",
  email: "dana@example.com",
  address: { line1: "1 Main St", city: "Austin", state: "TX", postal_code: "78701", country_code: "us" },
};

export interface SavedBlob {
  path: string;
  bytes: Buffer;
  contentType: string;
  url: string;
}

export function recordingStorage(fail = false) {
  const saved: SavedBlob[] = [];
  const storage: Storage = {
    async save(path, bytes, contentType) {
      if (fail) throw new StorageError("down");
      const url = `https://blob.example/${path.replace(/ /g, "%20")}`;
      saved.push({ path, bytes, contentType, url });
      return url;
    },
  };
  return { storage, saved };
}

export function fakeProdigi(fail = false) {
  const calls: QuoteRequest[] = [];
  const prodigi: Prodigi = {
    async quote(req) {
      calls.push(req);
      if (fail) throw new ProdigiError("down");
      const usd = (amount: number) => ({ amount, currency: "USD" });
      return { items: usd(60 * req.copies), shipping: usd(15), tax: usd(0), total: usd(60 * req.copies + 15), issues: [] };
    },
  };
  return { prodigi, calls };
}

/** A real Postgres in memory (PGlite), fresh for each call. */
export function testDb(): { db: Db; sql: Sql } {
  const pg = new PGlite();
  const sql: Sql = {
    async query(text, params = []) {
      if (!params.length && text.includes(";")) {
        const results = await pg.exec(text);
        return (results.at(-1)?.rows ?? []) as never;
      }
      return (await pg.query(text, params)).rows as never;
    },
  };
  return { db: new Db(sql), sql };
}

export function recordingMailer(fail = false) {
  const sent: { subject: string; html: string; text: string }[] = [];
  const mailer: Mailer = {
    async send(msg) {
      if (fail) throw new Error("mail down");
      sent.push(msg);
    },
  };
  return { mailer, sent };
}

export async function connect(opts: { storage: Storage; prodigi?: Prodigi; bytes?: Buffer; db?: Db; mailer?: Mailer; ctx?: CallContext }) {
  const server = createServer({
    storage: opts.storage,
    prodigi: opts.prodigi ?? fakeProdigi().prodigi,
    db: opts.db,
    mailer: opts.mailer,
    ctx: opts.ctx,
    adminUrl: "https://site.example/admin",
    fetchImage: async () => opts.bytes ?? PNG,
    now: () => new Date("2026-12-17T10:20:30Z"),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

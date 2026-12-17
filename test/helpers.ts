import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Drive, DriveFile } from "../src/drive.js";
import { DriveError } from "../src/drive.js";
import { ProdigiError, type Prodigi, type QuoteRequest } from "../src/prodigi.js";
import { createServer } from "../src/server.js";

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export const RECIPIENT = {
  name: "Dana Levi",
  email: "dana@example.com",
  address: { line1: "1 Main St", city: "Austin", state: "TX", postal_code: "78701", country_code: "us" },
};

export function recordingDrive(fail = false) {
  const saved: { folderName: string; files: DriveFile[] }[] = [];
  const drive: Drive = {
    async saveRequest(folderName, files) {
      if (fail) throw new DriveError("down");
      saved.push({ folderName, files });
      return { folderId: "folder_1" };
    },
  };
  return { drive, saved };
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

export async function connect(opts: { drive: Drive; prodigi?: Prodigi; bytes?: Buffer }) {
  const server = createServer({
    drive: opts.drive,
    prodigi: opts.prodigi ?? fakeProdigi().prodigi,
    fetchImage: async () => opts.bytes ?? PNG,
    now: () => new Date("2026-12-17T10:20:30Z"),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

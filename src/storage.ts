/**
 * Saves each request to Vercel Blob under requests/<timestamp> <request_id>/: the image and
 * its order JSON. Blobs get a random suffix, so their URLs can't be guessed; the image URL
 * doubles as the public print-file link Prodigi needs.
 */
import { put } from "@vercel/blob";

export interface Storage {
  /** Stores bytes at `path` and returns their public URL. */
  save(path: string, bytes: Buffer, contentType: string): Promise<string>;
}

export class StorageError extends Error {}

export function blobStorage(token: string): Storage {
  return {
    async save(path, bytes, contentType) {
      try {
        const blob = await put(path, bytes, { access: "public", addRandomSuffix: true, contentType, token });
        return blob.url;
      } catch (err) {
        throw new StorageError(`Blob upload failed: ${String(err)}`);
      }
    },
  };
}

export const unconfiguredStorage: Storage = {
  async save() {
    throw new StorageError("Storage not configured (set BLOB_READ_WRITE_TOKEN)");
  },
};

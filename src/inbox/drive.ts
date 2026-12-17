/**
 * Saves files to a Google Drive folder through a small Apps Script web app
 * (drive-bridge/Code.gs) that runs as the folder's owner. This avoids a Google Cloud
 * project and works with a personal Gmail account.
 */
export interface SaveRequest {
  filename: string;
  mimeType: string;
  bytes: Buffer;
  description: string;
}

export interface SavedFile {
  fileId: string;
  name: string;
}

export interface ImageSink {
  save(req: SaveRequest): Promise<SavedFile>;
}

export class SinkError extends Error {}

export function appsScriptSink(url: string, secret: string, timeoutMs = 50_000): ImageSink {
  return {
    async save(req) {
      let res: Response;
      try {
        // Apps Script answers a POST with a redirect to the result; fetch follows it with a GET.
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            secret,
            filename: req.filename,
            mimeType: req.mimeType,
            description: req.description,
            data: req.bytes.toString("base64"),
          }),
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new SinkError(`Drive bridge unreachable: ${String(err)}`);
      }
      const text = await res.text();
      let body: { ok?: boolean; id?: string; name?: string; error?: string };
      try {
        body = JSON.parse(text);
      } catch {
        throw new SinkError(`Drive bridge returned HTTP ${res.status} without JSON (is it deployed with access "Anyone"?)`);
      }
      if (!body.ok || !body.id) throw new SinkError(`Drive bridge refused the file: ${body.error ?? "unknown error"}`);
      return { fileId: body.id, name: body.name ?? req.filename };
    },
  };
}

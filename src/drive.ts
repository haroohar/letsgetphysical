/**
 * Saves each request to Google Drive through a small Apps Script web app
 * (drive-bridge/Code.gs) that runs as the folder's owner, so no Google Cloud project
 * is needed. Each request becomes a subfolder holding the image and its order JSON.
 */
export interface DriveFile {
  name: string;
  mimeType: string;
  bytes: Buffer;
}

export interface Drive {
  saveRequest(folderName: string, files: DriveFile[]): Promise<{ folderId: string }>;
}

export class DriveError extends Error {}

export function appsScriptDrive(url: string, secret: string, timeoutMs = 50_000): Drive {
  return {
    async saveRequest(folderName, files) {
      let res: Response;
      try {
        // Apps Script answers a POST with a redirect to the result; fetch follows it with a GET.
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            secret,
            folderName,
            files: files.map((f) => ({ name: f.name, mimeType: f.mimeType, data: f.bytes.toString("base64") })),
          }),
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new DriveError(`Drive bridge unreachable: ${String(err)}`);
      }
      let body: { ok?: boolean; folderId?: string; error?: string };
      try {
        body = JSON.parse(await res.text());
      } catch {
        throw new DriveError(`Drive bridge returned HTTP ${res.status} without JSON (is it deployed with access "Anyone"?)`);
      }
      if (!body.ok || !body.folderId) throw new DriveError(`Drive bridge refused the request: ${body.error ?? "unknown error"}`);
      return { folderId: body.folderId };
    },
  };
}

export const unconfiguredDrive: Drive = {
  async saveRequest() {
    throw new DriveError("Drive bridge not configured (set DRIVE_BRIDGE_URL and DRIVE_BRIDGE_SECRET)");
  },
};

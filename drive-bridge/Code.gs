/**
 * Drive bridge for the print inbox. Runs as you, so files land in your own Drive.
 *
 * Setup: script.google.com → New project → paste this file → fill in FOLDER_ID and
 * SECRET → Deploy → New deployment → Web app, "Execute as: Me", "Who has access: Anyone"
 * → copy the web app URL into DRIVE_BRIDGE_URL on the server. SECRET must equal the
 * server's DRIVE_BRIDGE_SECRET.
 */
const FOLDER_ID = "PASTE_FOLDER_ID";
const SECRET = "PASTE_SECRET";
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.secret !== SECRET) return reply({ ok: false, error: "forbidden" });
    if (ALLOWED_TYPES.indexOf(req.mimeType) < 0) return reply({ ok: false, error: "unsupported type" });
    const name = String(req.filename || "image").replace(/[\/\\]/g, "_").slice(0, 200);
    const blob = Utilities.newBlob(Utilities.base64Decode(req.data), req.mimeType, name);
    const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);
    if (req.description) file.setDescription(String(req.description).slice(0, 2000));
    return reply({ ok: true, id: file.getId(), name: file.getName() });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function doGet() {
  return reply({ ok: true, service: "print-drive-bridge" });
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Drive bridge: saves each print request into a subfolder of your "Print requests"
 * folder. Runs as you, so the files are yours.
 *
 * Setup: script.google.com → New project → paste this file → fill in FOLDER_ID and
 * SECRET → Deploy → New deployment → Web app, "Execute as: Me", "Who has access: Anyone"
 * → put the web app URL in the server's DRIVE_BRIDGE_URL. SECRET must equal the server's
 * DRIVE_BRIDGE_SECRET.
 */
const FOLDER_ID = "PASTE_FOLDER_ID";
const SECRET = "PASTE_SECRET";
const ALLOWED_TYPES = ["image/png", "image/jpeg", "application/json"];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.secret !== SECRET) return reply({ ok: false, error: "forbidden" });
    const files = req.files || [];
    if (!files.length) return reply({ ok: false, error: "no files" });
    for (const f of files) {
      if (ALLOWED_TYPES.indexOf(f.mimeType) < 0) return reply({ ok: false, error: "unsupported type " + f.mimeType });
    }
    const folder = DriveApp.getFolderById(FOLDER_ID).createFolder(clean(req.folderName || "request"));
    for (const f of files) {
      folder.createFile(Utilities.newBlob(Utilities.base64Decode(f.data), f.mimeType, clean(f.name)));
    }
    return reply({ ok: true, folderId: folder.getId() });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function doGet() {
  return reply({ ok: true, service: "print-drive-bridge" });
}

function clean(name) {
  return String(name).replace(/[\/\\]/g, "_").slice(0, 200);
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

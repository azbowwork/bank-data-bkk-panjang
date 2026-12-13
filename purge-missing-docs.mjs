import { createClient } from "@libsql/client";
import { google } from "googleapis";
import fs from "node:fs";

if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const DRY_RUN = true; // Ubah ke false setelah daftar kandidat diverifikasi

function createDriveClient() {
  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const oauthRefreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim();

  if (oauthClientId && oauthClientSecret && oauthRefreshToken) {
    const oauth2Client = new google.auth.OAuth2(oauthClientId, oauthClientSecret);
    oauth2Client.setCredentials({ refresh_token: oauthRefreshToken });
    return google.drive({ version: "v3", auth: oauth2Client });
  }

  const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const rawKey =
    process.env.GOOGLE_PRIVATE_KEY ||
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ||
    "";

  if (!clientEmail || !rawKey) {
    throw new Error("Kredensial Google Drive tidak ditemukan di .env.local.");
  }

  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: rawKey.replace(/\\n/g, "\n").trim(),
    },
    scopes: ["https://www.googleapis.com/auth/drive"],
  });

  return google.drive({ version: "v3", auth });
}

async function fileExistsInDrive(drive, fileId) {
  if (!fileId) return false;
  try {
    const res = await drive.files.get({
      fileId,
      fields: "id, trashed",
      supportsAllDrives: true,
    });
    return Boolean(res.data?.id) && !res.data?.trashed;
  } catch (err) {
    const code = err?.code || err?.response?.status;
    if (code === 404 || code === 410) return false;
    throw err;
  }
}

async function main() {
  const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  const drive = createDriveClient();

  const docsRes = await db.execute(
    "SELECT id, title, file_name, google_drive_file_id, is_archived FROM documents"
  );

  const missingInDrive = [];
  for (const row of docsRes.rows) {
    const exists = await fileExistsInDrive(drive, row.google_drive_file_id);
    if (!exists) {
      missingInDrive.push(row);
    }
  }

  console.log(`Total dokumen di Turso: ${docsRes.rows.length}`);
  console.log(`Dokumen yang sudah tidak ada/terhapus di Drive: ${missingInDrive.length}`);

  for (const d of missingInDrive) {
    console.log(`- [${d.id}] "${d.title}" (driveId=${d.google_drive_file_id ?? "null"}, is_archived=${d.is_archived})`);
  }

  if (DRY_RUN) {
    console.log("\nMode DRY_RUN=true: belum ada data yang dihapus permanen.");
    return;
  }

  let deletedDocs = 0;
  for (const d of missingInDrive) {
    await db.execute({
      sql: "DELETE FROM document_assessment_links WHERE document_id = ?",
      args: [d.id],
    });
    await db.execute({
      sql: "DELETE FROM folder_links WHERE document_id = ?",
      args: [d.id],
    });
    const res = await db.execute({
      sql: "DELETE FROM documents WHERE id = ?",
      args: [d.id],
    });
    deletedDocs += res.rowsAffected ?? 0;
  }

  console.log(`\nHapus permanen selesai. Total baris documents terhapus: ${deletedDocs}`);
}

main().catch((err) => {
  console.error("ERROR:", err?.message || err);
  process.exit(1);
});

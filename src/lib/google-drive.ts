import { google } from "googleapis";
import { Readable } from "node:stream";

export interface DriveFolderSummary {
  id: string;
  name: string;
  parentId: string | null;
  webViewLink: string | null;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  webViewLink: string | null;
  modifiedTime: string | null;
}

export interface CreatedDriveFolder {
  id: string;
  webViewLink: string | null;
}

export interface GoogleServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

function normalizePrivateKey(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "").replace(/\\n/g, "\n").trim();
}

export function resolveGoogleServiceAccountCredentials(): GoogleServiceAccountCredentials | null {
  const jsonEnv = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (jsonEnv) {
    try {
      const parsed = JSON.parse(
        jsonEnv.startsWith("{")
          ? jsonEnv
          : Buffer.from(jsonEnv, "base64").toString("utf8")
      ) as { client_email?: unknown; private_key?: unknown };
      if (
        typeof parsed.client_email === "string" &&
        typeof parsed.private_key === "string" &&
        parsed.client_email.trim() &&
        parsed.private_key.trim()
      ) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: normalizePrivateKey(parsed.private_key),
        };
      }
    } catch {
      // Lanjut ke variabel env terpisah bila JSON tidak valid
    }
  }

  const clientEmail = (
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ||
    process.env.GOOGLE_CLIENT_EMAIL ||
    ""
  ).trim();
  const rawPrivateKey =
    process.env.GOOGLE_PRIVATE_KEY ||
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ||
    "";
  const privateKey = normalizePrivateKey(rawPrivateKey);

  if (!clientEmail || !privateKey) return null;
  return { clientEmail, privateKey };
}

export function createGoogleDriveClientFromEnv(options?: {
  allowServiceAccountWithoutOAuth?: boolean;
}) {
  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const oauthRefreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim();

  if (oauthClientId && oauthClientSecret && oauthRefreshToken) {
    const oauth2Client = new google.auth.OAuth2(oauthClientId, oauthClientSecret);
    oauth2Client.setCredentials({ refresh_token: oauthRefreshToken });
    return google.drive({ version: "v3", auth: oauth2Client });
  }

  const creds = resolveGoogleServiceAccountCredentials();
  if (!creds) return null;

  if (options?.allowServiceAccountWithoutOAuth === false) {
    return null;
  }

  const authClient = new google.auth.JWT({
    email: creds.clientEmail,
    key: creds.privateKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  return google.drive({ version: "v3", auth: authClient });
}

export interface UploadedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  webViewLink: string | null;
}

// ============================================================================
// 1. Inisialisasi Klien Google Drive (Prioritas OAuth2 Refresh Token -> Service Account)
// ============================================================================
function getDriveClient() {
  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const oauthRefreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim();

  if (oauthClientId && oauthClientSecret && oauthRefreshToken) {
    const oauth2Client = new google.auth.OAuth2(
      oauthClientId,
      oauthClientSecret
    );
    oauth2Client.setCredentials({
      refresh_token: oauthRefreshToken,
    });

    return google.drive({ version: "v3", auth: oauth2Client });
  }

  const creds = resolveGoogleServiceAccountCredentials();
  if (!creds) {
    throw new Error(
      "Kredensial Google Drive belum diatur. Isi GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, dan GOOGLE_OAUTH_REFRESH_TOKEN (atau Service Account)."
    );
  }

  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: creds.clientEmail,
      private_key: creds.privateKey,
    },
    scopes: ["https://www.googleapis.com/auth/drive"],
  });

  return google.drive({ version: "v3", auth });
}

// ============================================================================
// 2. Pembuatan Folder Baru di Google Drive
// ============================================================================
export async function createDriveFolder(params: {
  name: string;
  parentFolderId?: string | null;
}): Promise<CreatedDriveFolder> {
  const drive = getDriveClient();
  const parentId =
    params.parentFolderId?.trim() ||
    process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim() ||
    undefined;

  const res = await drive.files.create({
    requestBody: {
      name: params.name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    },
    fields: "id, webViewLink",
    supportsAllDrives: true,
  });

  if (!res.data.id) {
    throw new Error("Google Drive tidak mengembalikan ID folder baru.");
  }

  return {
    id: res.data.id,
    webViewLink: res.data.webViewLink ?? null,
  };
}

// ============================================================================
// 3. Unggah File ke Folder Google Drive Tertentu
// ============================================================================
export async function uploadFileToDrive(params: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  folderId: string;
}): Promise<UploadedDriveFile> {
  const drive = getDriveClient();

  const res = await drive.files.create({
    requestBody: {
      name: params.fileName,
      mimeType: params.mimeType,
      parents: [params.folderId],
    },
    media: {
      mimeType: params.mimeType,
      body: Readable.from(params.buffer),
    },
    fields: "id, name, mimeType, size, webViewLink",
    supportsAllDrives: true,
  });

  if (!res.data.id) {
    throw new Error("Google Drive tidak mengembalikan ID file yang diunggah.");
  }

  return {
    id: res.data.id,
    name: res.data.name ?? params.fileName,
    mimeType: res.data.mimeType ?? params.mimeType,
    size: Number(res.data.size ?? params.buffer.byteLength),
    webViewLink: res.data.webViewLink ?? null,
  };
}

// ============================================================================
// 4. Mengambil Daftar Folder & Subfolder (Opsional difilter dari Folder Induk)
// ============================================================================
export async function listDriveFolders(
  rootFolderId?: string | null
): Promise<DriveFolderSummary[]> {
  const drive = getDriveClient();
  const allFolders: Array<{
    id: string;
    name: string;
    parents?: string[];
    webViewLink?: string | null;
  }> = [];

  let pageToken: string | undefined = undefined;

  do {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await drive.files.list({
      q: "mimeType = 'application/vnd.google-apps.folder' and trashed = false",
      fields: "nextPageToken, files(id, name, parents, webViewLink)",
      pageSize: 200,
      pageToken,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
    });

    if (res.data.files) {
      for (const f of res.data.files) {
        if (f.id && f.name) {
          allFolders.push({
            id: f.id,
            name: f.name,
            parents: f.parents ?? [],
            webViewLink: f.webViewLink ?? null,
          });
        }
      }
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  const cleanRootId = rootFolderId?.trim();

  if (!cleanRootId) {
    return allFolders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parents?.[0] ?? null,
      webViewLink: f.webViewLink ?? null,
    }));
  }

  const includedIds = new Set<string>([cleanRootId]);
  let added = true;

  while (added) {
    added = false;
    for (const f of allFolders) {
      if (includedIds.has(f.id)) continue;
      const hasIncludedParent = (f.parents ?? []).some((p) =>
        includedIds.has(p)
      );
      if (hasIncludedParent) {
        includedIds.add(f.id);
        added = true;
      }
    }
  }

  return allFolders
    .filter((f) => includedIds.has(f.id))
    .map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parents?.[0] ?? null,
      webViewLink: f.webViewLink ?? null,
    }));
}

// ============================================================================
// 5. Mengambil Daftar File di Dalam Satu Folder Google Drive
// ============================================================================
export async function listDriveFilesInFolder(
  driveFolderId: string
): Promise<DriveFileSummary[]> {
  const cleanFolderId = driveFolderId.trim();
  if (!cleanFolderId) return [];

  const drive = getDriveClient();
  const files: DriveFileSummary[] = [];
  let pageToken: string | undefined = undefined;

  do {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await drive.files.list({
      q: `'${cleanFolderId.replace(/'/g, "\\'")}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
      fields:
        "nextPageToken, files(id, name, mimeType, size, webViewLink, modifiedTime)",
      pageSize: 200,
      pageToken,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
    });

    if (res.data.files) {
      for (const f of res.data.files) {
        if (f.id && f.name) {
          files.push({
            id: f.id,
            name: f.name,
            mimeType: f.mimeType ?? "application/octet-stream",
            size: Number(f.size ?? 0),
            webViewLink: f.webViewLink ?? null,
            modifiedTime: f.modifiedTime ?? null,
          });
        }
      }
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return files;
}
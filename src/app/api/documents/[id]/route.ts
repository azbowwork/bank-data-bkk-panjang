import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { google } from "googleapis";
import { auth } from "@/auth";
import { db } from "@/db";
import { documentAssessmentLinks, documents, folderLinks } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";

function getDriveClient() {
  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const oauthRefreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim();

  if (oauthClientId && oauthClientSecret && oauthRefreshToken) {
    const oauth2Client = new google.auth.OAuth2(oauthClientId, oauthClientSecret);
    oauth2Client.setCredentials({ refresh_token: oauthRefreshToken });
    return google.drive({ version: "v3", auth: oauth2Client });
  }

  const jsonEnv = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (jsonEnv) {
    try {
      const parsed = JSON.parse(
        jsonEnv.startsWith("{")
          ? jsonEnv
          : Buffer.from(jsonEnv, "base64").toString("utf8")
      );
      if (parsed.client_email && parsed.private_key) {
        const authClient = new google.auth.JWT({
          email: parsed.client_email,
          key: String(parsed.private_key).replace(/\\n/g, "\n"),
          scopes: ["https://www.googleapis.com/auth/drive"],
        });
        return google.drive({ version: "v3", auth: authClient });
      }
    } catch {
      // Lanjut ke env terpisah bila JSON tidak valid
    }
  }

  const clientEmail = (
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ||
    process.env.GOOGLE_CLIENT_EMAIL ||
    ""
  ).trim();
  const privateKey = (
    process.env.GOOGLE_PRIVATE_KEY ||
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ||
    ""
  )
    .replace(/\\n/g, "\n")
    .trim();

  if (!clientEmail || !privateKey) return null;

  const authClient = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });

  return google.drive({ version: "v3", auth: authClient });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const docId = id?.trim();
    if (!docId) {
      return NextResponse.json(
        { error: "ID dokumen tidak valid." },
        { status: 400 }
      );
    }

    const rows = await db
      .select()
      .from(documents)
      .where(eq(documents.id, docId))
      .limit(1);
    const doc = rows[0];
    if (!doc) {
      return NextResponse.json(
        { error: "Dokumen tidak ditemukan." },
        { status: 404 }
      );
    }

    const role = session.user.role;
    const isOwner =
      doc.uploadedBy === session.user.id ||
      doc.uploadedBy === session.user.email;

    if (role !== "admin" && !isOwner) {
      return NextResponse.json(
        { error: "Anda tidak memiliki izin menghapus dokumen ini." },
        { status: 403 }
      );
    }

    const linkedRows = await db
      .select()
      .from(folderLinks)
      .where(eq(folderLinks.documentId, doc.id));

    try {
      const drive = getDriveClient();
      if (drive) {
        for (const fl of linkedRows) {
          if (
            fl.googleDriveShortcutId &&
            !fl.googleDriveShortcutId.startsWith("mock-")
          ) {
            await drive.files
              .delete({
                fileId: fl.googleDriveShortcutId,
                supportsAllDrives: true,
              })
              .catch(() => null);
          }
        }
        if (
          doc.googleDriveFileId &&
          !doc.googleDriveFileId.startsWith("mock-")
        ) {
          await drive.files
            .delete({
              fileId: doc.googleDriveFileId,
              supportsAllDrives: true,
            })
            .catch(() => null);
        }
      }
    } catch {
      // Abaikan kegagalan hapus di Drive bila file sudah tidak ada
    }

    await db.delete(folderLinks).where(eq(folderLinks.documentId, doc.id));
    await db
      .delete(documentAssessmentLinks)
      .where(eq(documentAssessmentLinks.documentId, doc.id));
    await db.delete(documents).where(eq(documents.id, doc.id));

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "DELETE_DOCUMENT",
      entityType: "document",
      entityId: doc.id,
      details: `Menghapus dokumen '${doc.title}' (${doc.fileName}).`,
    });

    return NextResponse.json({
      message: `Dokumen '${doc.title}' berhasil dihapus.`,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menghapus dokumen.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
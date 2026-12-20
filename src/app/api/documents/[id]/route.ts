import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { createGoogleDriveClientFromEnv } from "@/lib/google-drive";
import { auth } from "@/auth";
import { db } from "@/db";
import { documentAssessmentLinks, documents, folderLinks } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";

function getDriveClient() {
  return createGoogleDriveClientFromEnv();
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

    const driveWarnings: string[] = [];
    try {
      const drive = getDriveClient();
      if (drive) {
        for (const fl of linkedRows) {
          if (
            fl.googleDriveShortcutId &&
            !fl.googleDriveShortcutId.startsWith("mock-")
          ) {
            try {
              await drive.files.delete({
                fileId: fl.googleDriveShortcutId,
                supportsAllDrives: true,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              driveWarnings.push(`shortcut:${fl.googleDriveShortcutId} (${msg})`);
              console.warn("[DELETE /api/documents] Gagal hapus shortcut Drive:", fl.googleDriveShortcutId, msg);
            }
          }
        }
        if (
          doc.googleDriveFileId &&
          !doc.googleDriveFileId.startsWith("mock-")
        ) {
          try {
            await drive.files.delete({
              fileId: doc.googleDriveFileId,
              supportsAllDrives: true,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            driveWarnings.push(`file:${doc.googleDriveFileId} (${msg})`);
            console.warn("[DELETE /api/documents] Gagal hapus file Drive:", doc.googleDriveFileId, msg);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      driveWarnings.push(`client (${msg})`);
      console.warn("[DELETE /api/documents] Error inisialisasi Drive:", msg);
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
  } catch {
    const msg =
      "Gagal menghapus dokumen.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
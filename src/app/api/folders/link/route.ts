import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { google } from "googleapis";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, folderLinks, folders } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const rows = await db
      .select()
      .from(folderLinks)
      .orderBy(desc(folderLinks.linkedAt));

    return NextResponse.json({
      folderLinks: rows,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memuat daftar tautan folder.",
      },
      { status: 500 }
    );
  }
}

function getDriveClient() {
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
      // Lanjut ke variabel env terpisah bila JSON tidak valid
    }
  }

  const clientEmail = (
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ||
    process.env.GOOGLE_CLIENT_EMAIL ||
    ""
  ).trim();

  const rawPrivateKey =
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ||
    process.env.GOOGLE_PRIVATE_KEY ||
    "";

  const cleanedKey = rawPrivateKey
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n");

  if (!clientEmail || !cleanedKey) {
    return null;
  }

  const authClient = new google.auth.JWT({
    email: clientEmail,
    key: cleanedKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });

  return google.drive({ version: "v3", auth: authClient });
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(session.user.role, "link_assessment");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const body = await req.json().catch(() => null);
    const targetFolderId =
      typeof body?.targetFolderId === "string" ? body.targetFolderId.trim() : "";
    const linkMode =
      body?.linkMode === "folder_shortcut" ? "folder_shortcut" : "documents";
    const sourceFolderId =
      typeof body?.sourceFolderId === "string" ? body.sourceFolderId.trim() : "";

    if (!targetFolderId) {
      return NextResponse.json(
        { error: "targetFolderId wajib diisi." },
        { status: 400 }
      );
    }

    const [targetFolder] = await db
      .select()
      .from(folders)
      .where(eq(folders.id, targetFolderId))
      .limit(1);

    if (!targetFolder) {
      return NextResponse.json(
        { error: "Folder tujuan tidak ditemukan." },
        { status: 404 }
      );
    }

    const drive = getDriveClient();
    const now = new Date().toISOString();
    const actorId = session.user.id || session.user.email;

    // ------------------------------------------------------------------------
    // MODE 1: Tautkan Foldernya Saja (Shortcut Folder di Google Drive)
    // ------------------------------------------------------------------------
    if (linkMode === "folder_shortcut") {
      if (!sourceFolderId) {
        return NextResponse.json(
          { error: "sourceFolderId wajib diisi untuk menautkan folder." },
          { status: 400 }
        );
      }

      if (sourceFolderId === targetFolderId) {
        return NextResponse.json(
          { error: "Folder sumber dan folder tujuan tidak boleh sama." },
          { status: 400 }
        );
      }

      const [sourceFolder] = await db
        .select()
        .from(folders)
        .where(eq(folders.id, sourceFolderId))
        .limit(1);

      if (!sourceFolder) {
        return NextResponse.json(
          { error: "Folder sumber tidak ditemukan." },
          { status: 404 }
        );
      }

      if (!drive) {
        return NextResponse.json(
          {
            error:
              "Kredensial Google Drive API belum terpasang di .env; shortcut folder belum dibuat di Drive asli.",
          },
          { status: 400 }
        );
      }

      if (!sourceFolder.googleDriveFolderId || !targetFolder.googleDriveFolderId) {
        return NextResponse.json(
          {
            error:
              "Folder sumber atau folder tujuan belum memiliki ID Google Drive yang valid.",
          },
          { status: 400 }
        );
      }

      const escapedTargetDriveId = targetFolder.googleDriveFolderId.replace(/'/g, "\\'");
      const escapedSourceDriveId = sourceFolder.googleDriveFolderId.replace(/'/g, "\\'");
      const existingShortcutRes = await drive.files.list({
        q: `'${escapedTargetDriveId}' in parents and mimeType = 'application/vnd.google-apps.shortcut' and trashed = false`,
        fields: "files(id, name, shortcutDetails)",
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
        pageSize: 100,
      });

      const existingShortcut = (existingShortcutRes.data.files ?? []).find((f) => {
        const targetId = f.shortcutDetails?.targetId;
        return targetId === sourceFolder.googleDriveFolderId || f.name === sourceFolder.name;
      });

      if (existingShortcut?.id) {
        await recordAuditLog({
          actorId: session.user.id || null,
          actorEmail: session.user.email ?? "",
          action: "LINK_FOLDER_SHORTCUT_REUSED",
          entityType: "folder",
          entityId: sourceFolder.id,
          details: `Menggunakan shortcut folder yang sudah ada "${existingShortcut.name ?? sourceFolder.name}" (${existingShortcut.id}) di "${targetFolder.name}".`,
        });

        return NextResponse.json(
          {
            message: `Shortcut folder "${sourceFolder.name}" sudah ada di "${targetFolder.name}".`,
            deduplicated: true,
            shortcut: {
              id: existingShortcut.id,
              name: existingShortcut.name ?? sourceFolder.name,
              sourceFolderId: sourceFolder.id,
              targetFolderId: targetFolder.id,
            },
          },
          { status: 200 }
        );
      }

      void escapedSourceDriveId;
      const createdShortcut = await drive.files.create({
        fields: "id, name, mimeType",
        supportsAllDrives: true,
        requestBody: {
          name: sourceFolder.name,
          mimeType: "application/vnd.google-apps.shortcut",
          parents: [targetFolder.googleDriveFolderId],
          shortcutDetails: {
            targetId: sourceFolder.googleDriveFolderId,
          },
        },
      });

      await recordAuditLog({
        actorId: session.user.id || null,
        actorEmail: session.user.email ?? "",
        action: "LINK_FOLDER_SHORTCUT",
        entityType: "folder",
        entityId: sourceFolder.id,
        details: `Membuat shortcut folder "${sourceFolder.name}" (${createdShortcut.data.id ?? "-"}) ke folder tujuan "${targetFolder.name}".`,
      });

      return NextResponse.json(
        {
          message: `Shortcut folder "${sourceFolder.name}" berhasil dibuat di "${targetFolder.name}".`,
          shortcut: {
            id: createdShortcut.data.id ?? null,
            name: createdShortcut.data.name ?? sourceFolder.name,
            sourceFolderId: sourceFolder.id,
            targetFolderId: targetFolder.id,
          },
        },
        { status: 201 }
      );
    }

    // ------------------------------------------------------------------------
    // MODE 2: Tautkan Seluruh File di Dalam Folder (Shortcut per Dokumen)
    // ------------------------------------------------------------------------
    const rawIds: string[] = Array.isArray(body?.documentIds)
      ? body.documentIds.filter((x: unknown): x is string => typeof x === "string")
      : typeof body?.documentId === "string"
        ? [body.documentId]
        : [];

    const docIds = Array.from(
      new Set(rawIds.map((id) => id.trim()).filter(Boolean))
    );

    if (docIds.length === 0) {
      return NextResponse.json(
        { error: "Tidak ada dokumen yang dipilih untuk ditautkan." },
        { status: 400 }
      );
    }

    const docRows = await db
      .select()
      .from(documents)
      .where(inArray(documents.id, docIds));

    const activeDocs = docRows.filter((d) => d.isArchived !== 1);
    if (activeDocs.length === 0) {
      return NextResponse.json(
        { error: "Dokumen aktif tidak ditemukan." },
        { status: 404 }
      );
    }

    const existingLinks = await db
      .select()
      .from(folderLinks)
      .where(
        and(
          eq(folderLinks.targetFolderId, targetFolderId),
          inArray(
            folderLinks.documentId,
            activeDocs.map((d) => d.id)
          )
        )
      );

    const existingDocSet = new Set(existingLinks.map((l) => l.documentId));
    const createdLinks = [];
    const warnings: string[] = [];

    for (const doc of activeDocs) {
      if (existingDocSet.has(doc.id)) {
        continue;
      }

      let shortcutId: string | null = null;

      if (!drive) {
        warnings.push(
          `Kredensial Google Drive API belum terpasang; tautan "${doc.fileName || doc.title}" dicatat di database saja.`
        );
      } else if (!doc.googleDriveFileId || !targetFolder.googleDriveFolderId) {
        warnings.push(
          `ID Google Drive tidak lengkap untuk "${doc.fileName || doc.title}"; tautan dicatat di database saja.`
        );
      } else {
        const sc = await drive.files.create({
          fields: "id",
          supportsAllDrives: true,
          requestBody: {
            name: doc.fileName || doc.title,
            mimeType: "application/vnd.google-apps.shortcut",
            parents: [targetFolder.googleDriveFolderId],
            shortcutDetails: {
              targetId: doc.googleDriveFileId,
            },
          },
        });
        shortcutId = sc.data.id ?? null;
      }

      const linkRow = {
        id: crypto.randomUUID(),
        documentId: doc.id,
        targetFolderId,
        googleDriveShortcutId: shortcutId,
        linkedBy: actorId,
        linkedAt: now,
      };

      await db.insert(folderLinks).values(linkRow);
      createdLinks.push(linkRow);
    }

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email ?? "",
      action: "LINK_FOLDER_DOCUMENTS",
      entityType: "folder",
      entityId: targetFolder.id,
      details: `Menautkan ${createdLinks.length} dokumen ke folder "${targetFolder.name}".`,
    });

    return NextResponse.json(
      {
        message: `${createdLinks.length} dokumen berhasil ditautkan ke "${targetFolder.name}".`,
        links: createdLinks,
        warnings,
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memproses penautan folder.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.email) { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }

    const body = await req.json().catch(() => ({}));
    const linkId = typeof body?.linkId === "string" ? body.linkId.trim() : "";
    const documentId =
      typeof body?.documentId === "string" ? body.documentId.trim() : "";
    const targetFolderId =
      typeof body?.targetFolderId === "string" ? body.targetFolderId.trim() : "";
    const shortcutId =
      typeof body?.shortcutId === "string" ? body.shortcutId.trim() : "";

    if (!linkId && !(documentId && targetFolderId) && !shortcutId) {
      return NextResponse.json(
        { error: "Parameter linkId, (documentId + targetFolderId), atau shortcutId wajib diisi." },
        { status: 400 }
      );
    }

    const existingRows = linkId
      ? await db.select().from(folderLinks).where(eq(folderLinks.id, linkId))
      : documentId && targetFolderId
        ? await db
            .select()
            .from(folderLinks)
            .where(
              and(
                eq(folderLinks.documentId, documentId),
                eq(folderLinks.targetFolderId, targetFolderId)
              )
            )
        : [];

    const drive = getDriveClient();
    const driveIdsToDelete = new Set<string>();
    for (const row of existingRows) {
      if (row.googleDriveShortcutId) driveIdsToDelete.add(row.googleDriveShortcutId);
    }
    if (shortcutId) driveIdsToDelete.add(shortcutId);

    if (drive) {
      for (const fileId of driveIdsToDelete) {
        try {
          await drive.files.delete({
            fileId,
            supportsAllDrives: true,
          });
        } catch {
          // Abaikan jika shortcut sudah terhapus di Drive
        }
      }
    }

    if (linkId) {
      await db.delete(folderLinks).where(eq(folderLinks.id, linkId));
    } else if (documentId && targetFolderId) {
      await db
        .delete(folderLinks)
        .where(
          and(
            eq(folderLinks.documentId, documentId),
            eq(folderLinks.targetFolderId, targetFolderId)
          )
        );
    }

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email ?? "",
      action: "UNLINK_FOLDER_TARGET",
      entityType: existingRows[0] ? "document" : "folder",
      entityId: existingRows[0]?.documentId || documentId || shortcutId || linkId,
      details: `Melepas tautan (linkId=${linkId || "-"}, targetFolderId=${targetFolderId || "-"}, driveDeleted=${[...driveIdsToDelete].join(",") || "-"}).`,
    });

    return NextResponse.json({
      message: "Tautan berhasil dilepaskan.",
      deletedDriveShortcutIds: [...driveIdsToDelete],
    });
  } catch (err) {
    console.error("DELETE /api/folders/link error:", err);
    return NextResponse.json(
      { error: "Gagal melepas tautan." },
      { status: 500 }
    );
  }
}

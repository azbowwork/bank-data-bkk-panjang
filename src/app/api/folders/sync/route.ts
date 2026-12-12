import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import crypto from "node:crypto";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, folders } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { listDriveFilesInFolder, listDriveFolders } from "@/lib/google-drive";
import { recordAuditLog } from "@/lib/audit";

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]);
    }
  }

  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runWorker()
  );
  await Promise.all(runners);
  return results;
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

    if (session.user.role !== "admin") {
      return NextResponse.json(
        {
          error:
            "Akses ditolak: sinkronisasi folder hanya diizinkan untuk role admin.",
        },
        { status: 403 }
      );
    }

    const perm = assertPermission(session.user.role, "manage_folders");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const actorUserId = session.user.id || session.user.email;
    const actorEmail = session.user.email;
    const nowIso = new Date().toISOString();

    const body = await req.json().catch(() => ({}));
    const rawRootId =
      typeof body?.rootFolderId === "string"
        ? body.rootFolderId.trim()
        : typeof body?.rootDriveFolderId === "string"
          ? body.rootDriveFolderId.trim()
          : "";
    const rootFolderId =
      rawRootId || process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim() || null;

    const categoryParam =
      typeof body?.category === "string" ? body.category.trim() : "";
    const category: "master_data" | "penilaian" =
      categoryParam === "penilaian" ? "penilaian" : "master_data";

    const driveFolders = await listDriveFolders(rootFolderId);

    // Ambil data folder & dokumen yang sudah ada sekali saja sebelum loop
    const [existingFolders, existingDocs] = await Promise.all([
      db.select().from(folders),
      db.select().from(documents),
    ]);

    const folderByDriveId = new Map<string, (typeof existingFolders)[number]>();
    for (const row of existingFolders) {
      if (row.googleDriveFolderId) {
        folderByDriveId.set(row.googleDriveFolderId, row);
      }
    }

    const driveIdToLocalId = new Map<string, string>();
    let syncedFoldersCount = 0;

    for (const df of driveFolders) {
      const existing = folderByDriveId.get(df.id);
      if (existing) {
        driveIdToLocalId.set(df.id, existing.id);
        const resolvedCategory =
          existing.category === "master_data" ||
          existing.category === "penilaian"
            ? existing.category
            : category;

        if (
          existing.name !== df.name ||
          existing.category !== resolvedCategory
        ) {
          await db
            .update(folders)
            .set({
              name: df.name,
              category: resolvedCategory,
              googleDriveFolderId: df.id,
            })
            .where(eq(folders.id, existing.id));
        }
      } else {
        const newId = crypto.randomUUID();
        driveIdToLocalId.set(df.id, newId);
        await db.insert(folders).values({
          id: newId,
          name: df.name,
          category,
          parentId: null,
          googleDriveFolderId: df.id,
          isLocked: 0,
          createdBy: actorUserId,
          createdAt: nowIso,
        });
      }
      syncedFoldersCount += 1;
    }

    // Update parentId hanya jika berubah
    for (const df of driveFolders) {
      const localId = driveIdToLocalId.get(df.id);
      if (!localId) continue;
      const mappedParentId = df.parentId
        ? (driveIdToLocalId.get(df.parentId) ?? null)
        : null;

      const currentFolder = folderByDriveId.get(df.id);
      if (!currentFolder || currentFolder.parentId !== mappedParentId) {
        await db
          .update(folders)
          .set({ parentId: mappedParentId })
          .where(eq(folders.id, localId));
      }
    }

    // Ambil daftar file lintas folder secara paralel dengan batas 6 folder sekaligus
    const folderFileBatches = await mapWithConcurrency(
      driveFolders,
      6,
      async (df) => {
        const localFolderId = driveIdToLocalId.get(df.id);
        if (!localFolderId) {
          return { localFolderId: null, files: [] };
        }
        const files = await listDriveFilesInFolder(df.id);
        return { localFolderId, files };
      }
    );

    const docByFolderAndDriveId = new Map<
      string,
      (typeof existingDocs)[number]
    >();
    for (const doc of existingDocs) {
      if (doc.googleDriveFileId) {
        docByFolderAndDriveId.set(
          `${doc.folderId}::${doc.googleDriveFileId}`,
          doc
        );
      }
    }

    let syncedFilesCount = 0;

    for (const batch of folderFileBatches) {
      if (!batch.localFolderId) continue;

      for (const file of batch.files) {
        const key = `${batch.localFolderId}::${file.id}`;
        const existingDoc = docByFolderAndDriveId.get(key);
        const cleanTitle = file.name.replace(/\.[^/.]+$/, "") || file.name;

        if (existingDoc) {
          const hasChanged =
            existingDoc.title !== cleanTitle ||
            existingDoc.fileName !== file.name ||
            existingDoc.mimeType !== file.mimeType ||
            existingDoc.fileSizeBytes !== file.size ||
            existingDoc.googleDriveViewLink !== file.webViewLink;

          if (hasChanged) {
            await db
              .update(documents)
              .set({
                title: cleanTitle,
                fileName: file.name,
                mimeType: file.mimeType,
                fileSizeBytes: file.size,
                googleDriveViewLink: file.webViewLink,
                updatedAt: nowIso,
              })
              .where(eq(documents.id, existingDoc.id));
          }
        } else {
          const newDoc = {
            id: crypto.randomUUID(),
            title: cleanTitle,
            fileName: file.name,
            mimeType: file.mimeType,
            fileSizeBytes: file.size,
            googleDriveFileId: file.id,
            googleDriveViewLink: file.webViewLink,
            folderId: batch.localFolderId,
            uploadedBy: actorUserId,
            createdByLabel: actorEmail,
            verificationStatus: "menunggu",
            verificationNotes: null,
            verifiedBy: null,
            verifiedAt: null,
            deleteRequested: 0,
            deleteRequestedBy: null,
            deleteRequestedAt: null,
            isArchived: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          await db.insert(documents).values(newDoc);
          docByFolderAndDriveId.set(key, newDoc);
        }

        syncedFilesCount += 1;
      }
    }

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail,
      action: "SYNC_DRIVE_FOLDERS",
      entityType: "folder",
      entityId: rootFolderId ?? "all-shared-folders",
      details: `Sinkronisasi ${syncedFoldersCount} folder dan ${syncedFilesCount} file dari Google Drive.`,
    });

    const [updatedFolders, updatedDocuments] = await Promise.all([
      db.select().from(folders),
      db.select().from(documents).orderBy(desc(documents.createdAt)),
    ]);

    return NextResponse.json({
      success: true,
      syncedFoldersCount,
      syncedFilesCount,
      folders: updatedFolders,
      documents: updatedDocuments,
      message: `Berhasil menyinkronkan ${syncedFoldersCount} folder/subfolder dan ${syncedFilesCount} file dari Google Drive.`,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan saat sinkronisasi folder Google Drive.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
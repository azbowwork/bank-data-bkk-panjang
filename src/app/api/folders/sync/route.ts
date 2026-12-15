import { NextRequest, NextResponse } from "next/server";
import { desc, eq, inArray, or } from "drizzle-orm";
import crypto from "node:crypto";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  documentAssessmentLinks,
  documents,
  folderLinks,
  folders,
} from "@/db/schema";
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

function collectArchivedFolderIds(
  allFolders: Array<{
    id: string;
    parentId: string | null;
    isArchived: number;
  }>,
  newlyArchivedIds: Set<string>
): Set<string> {
  const archivedIds = new Set<string>(newlyArchivedIds);
  for (const f of allFolders) {
    if (f.isArchived === 1) {
      archivedIds.add(f.id);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const f of allFolders) {
      if (f.parentId && archivedIds.has(f.parentId) && !archivedIds.has(f.id)) {
        archivedIds.add(f.id);
        changed = true;
      }
    }
  }

  return archivedIds;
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

    const allowedSyncRoles = new Set(["admin", "katim", "verifikator"]);
    if (!allowedSyncRoles.has(session.user.role)) {
      return NextResponse.json(
        {
          error:
            "Akses ditolak: sinkronisasi folder hanya diizinkan untuk role admin, katim, dan verifikator.",
        },
        { status: 403 }
      );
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
          existing.category !== resolvedCategory ||
          existing.isArchived === 1
        ) {
          await db
            .update(folders)
            .set({
              name: df.name,
              category: resolvedCategory,
              googleDriveFolderId: df.id,
              isArchived: 0,
              archivedAt: null,
              archivedBy: null,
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
          isArchived: 0,
          archivedAt: null,
          archivedBy: null,
          createdBy: actorUserId,
          createdAt: nowIso,
        });
      }
      syncedFoldersCount += 1;
    }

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

    // Arsipkan folder yang sudah tidak ada di Google Drive
    const activeDriveFolderIds = new Set(driveFolders.map((df) => df.id));
    const newlyArchivedFolderIds = new Set<string>();
    const foldersToArchiveIds: string[] = [];

    for (const row of existingFolders) {
      if (!row.googleDriveFolderId) continue;
      if (!activeDriveFolderIds.has(row.googleDriveFolderId)) {
        newlyArchivedFolderIds.add(row.id);
        if (row.isArchived !== 1) {
          foldersToArchiveIds.push(row.id);
        }
      }
    }

    if (foldersToArchiveIds.length > 0) {
      await db
        .update(folders)
        .set({
          isArchived: 1,
          archivedAt: nowIso,
          archivedBy: `gdrive-sync:${actorEmail}`,
        })
        .where(inArray(folders.id, foldersToArchiveIds));
    }

    const folderStateSnapshot = existingFolders.map((f) => ({
      id: f.id,
      parentId: f.parentId,
      isArchived: newlyArchivedFolderIds.has(f.id) ? 1 : f.isArchived,
    }));
    const archivedFolderIds = collectArchivedFolderIds(
      folderStateSnapshot,
      newlyArchivedFolderIds
    );

    // Kaskade arsip ke seluruh subfolder turunan dan seluruh dokumen di dalamnya
    const cascadeSubfolderIds = Array.from(archivedFolderIds).filter(
      (id) =>
        !foldersToArchiveIds.includes(id) &&
        existingFolders.some((f) => f.id === id && f.isArchived !== 1)
    );
    if (cascadeSubfolderIds.length > 0) {
      await db
        .update(folders)
        .set({
          isArchived: 1,
          archivedAt: nowIso,
          archivedBy: `gdrive-sync:${actorEmail}`,
        })
        .where(inArray(folders.id, cascadeSubfolderIds));
    }

    const docsInArchivedFoldersIds = existingDocs
      .filter(
        (doc) =>
          doc.folderId &&
          archivedFolderIds.has(doc.folderId) &&
          doc.isArchived !== 1
      )
      .map((doc) => doc.id);

    if (docsInArchivedFoldersIds.length > 0) {
      await db
        .update(documents)
        .set({
          isArchived: 1,
          archivedAt: nowIso,
          archivedBy: `gdrive-sync:${actorEmail}`,
          updatedAt: nowIso,
        })
        .where(inArray(documents.id, docsInArchivedFoldersIds));
    }

    // Ambil daftar file untuk folder aktif saja
    const activeDriveFolders = driveFolders.filter((df) => {
      const localId = driveIdToLocalId.get(df.id);
      return localId && !archivedFolderIds.has(localId);
    });

    const folderFileBatches = await mapWithConcurrency(
      activeDriveFolders,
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
    const activeFileIdsByFolder = new Map<string, Set<string>>();

    for (const batch of folderFileBatches) {
      if (!batch.localFolderId) continue;
      const fileIdSet = new Set<string>();
      activeFileIdsByFolder.set(batch.localFolderId, fileIdSet);

      for (const file of batch.files) {
        fileIdSet.add(file.id);

        // File bertipe shortcut di Drive adalah tautan (bukan dokumen unggahan baru yang memerlukan verifikasi)
        if (file.mimeType === "application/vnd.google-apps.shortcut") {
          const existingShortcutKey = `${batch.localFolderId}::${file.id}`;
          const existingShortcutDoc = docByFolderAndDriveId.get(existingShortcutKey);
          if (existingShortcutDoc && existingShortcutDoc.isArchived !== 1) {
            await db
              .update(documents)
              .set({
                isArchived: 1,
                archivedAt: nowIso,
                archivedBy: `gdrive-sync-shortcut:${actorEmail}`,
                updatedAt: nowIso,
              })
              .where(eq(documents.id, existingShortcutDoc.id));
          }
          continue;
        }
        const key = `${batch.localFolderId}::${file.id}`;
        const existingDoc = docByFolderAndDriveId.get(key);
        const cleanTitle = file.name.replace(/\.[^/.]+$/, "") || file.name;

        if (existingDoc) {
          const hasChanged =
            existingDoc.title !== cleanTitle ||
            existingDoc.fileName !== file.name ||
            existingDoc.mimeType !== file.mimeType ||
            existingDoc.fileSizeBytes !== file.size ||
            existingDoc.googleDriveViewLink !== file.webViewLink ||
            existingDoc.isArchived === 1;

          if (hasChanged) {
            await db
              .update(documents)
              .set({
                title: cleanTitle,
                fileName: file.name,
                mimeType: file.mimeType,
                fileSizeBytes: file.size,
                googleDriveViewLink: file.webViewLink,
                isArchived: 0,
                archivedAt: null,
                archivedBy: null,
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
            archivedAt: null,
            archivedBy: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          await db.insert(documents).values(newDoc);
          docByFolderAndDriveId.set(key, newDoc);
        }

        syncedFilesCount += 1;
      }
    }

    // Arsipkan dokumen pada folder aktif yang sudah hilang dari Drive
    const missingDocsIds = existingDocs
      .filter((doc) => {
        if (!doc.folderId || archivedFolderIds.has(doc.folderId)) return false;
        const activeIds = activeFileIdsByFolder.get(doc.folderId);
        if (!activeIds) return false;
        return (
          Boolean(doc.googleDriveFileId) &&
          !activeIds.has(doc.googleDriveFileId) &&
          doc.isArchived !== 1
        );
      })
      .map((doc) => doc.id);

    if (missingDocsIds.length > 0) {
      await db
        .update(documents)
        .set({
          isArchived: 1,
          archivedAt: nowIso,
          archivedBy: `gdrive-sync:${actorEmail}`,
          updatedAt: nowIso,
        })
        .where(inArray(documents.id, missingDocsIds));
    }

    // Bersihkan relasi tautan yatim untuk dokumen & folder yang terarsip serta shortcut Drive yang hilang
    const orphanedDocIds = Array.from(
      new Set([...docsInArchivedFoldersIds, ...missingDocsIds])
    );
    const archivedFolderIdList = Array.from(archivedFolderIds);

    const activeDriveFileIds = new Set<string>();
    for (const fileIdSet of activeFileIdsByFolder.values()) {
      for (const fid of fileIdSet) {
        activeDriveFileIds.add(fid);
      }
    }

    const allFolderLinks = await db.select().from(folderLinks);
    const staleShortcutLinkIds = allFolderLinks
      .filter((row) => {
        if (!row.googleDriveShortcutId) return false;
        const scannedFilesInTarget = activeFileIdsByFolder.get(row.targetFolderId);
        if (!scannedFilesInTarget) return false;
        return !scannedFilesInTarget.has(row.googleDriveShortcutId);
      })
      .map((row) => row.id);

    const folderLinkConditions = [];
    if (orphanedDocIds.length > 0) {
      folderLinkConditions.push(inArray(folderLinks.documentId, orphanedDocIds));
    }
    if (archivedFolderIdList.length > 0) {
      folderLinkConditions.push(
        inArray(folderLinks.targetFolderId, archivedFolderIdList)
      );
    }
    if (staleShortcutLinkIds.length > 0) {
      folderLinkConditions.push(inArray(folderLinks.id, staleShortcutLinkIds));
    }

    let cleanedFolderLinksCount = 0;
    if (folderLinkConditions.length > 0) {
      const whereClause =
        folderLinkConditions.length === 1
          ? folderLinkConditions[0]
          : or(...folderLinkConditions);
      const deletedFolderLinks = await db
        .delete(folderLinks)
        .where(whereClause)
        .returning({ id: folderLinks.id });
      cleanedFolderLinksCount = deletedFolderLinks.length;
    }

    let cleanedAssessmentLinksCount = 0;
    if (orphanedDocIds.length > 0) {
      const deletedAssessmentLinks = await db
        .delete(documentAssessmentLinks)
        .where(inArray(documentAssessmentLinks.documentId, orphanedDocIds))
        .returning({ id: documentAssessmentLinks.id });
      cleanedAssessmentLinksCount = deletedAssessmentLinks.length;
    }

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail,
      action: "SYNC_DRIVE_FOLDERS",
      entityType: "folder",
      entityId: rootFolderId ?? "all-shared-folders",
      details: `Sinkronisasi ${syncedFoldersCount} folder dan ${syncedFilesCount} file dari Google Drive; arsip folder: ${newlyArchivedFolderIds.size}; pembersihan tautan: ${cleanedFolderLinksCount} folder_links, ${cleanedAssessmentLinksCount} assessment_links.`,
    });

    const [updatedFolders, updatedDocuments, updatedFolderLinks] =
      await Promise.all([
        db.select().from(folders),
        db.select().from(documents).orderBy(desc(documents.createdAt)),
        db.select().from(folderLinks),
      ]);

    return NextResponse.json({
      success: true,
      syncedFoldersCount,
      syncedFilesCount,
      archivedFoldersCount: newlyArchivedFolderIds.size,
      cleanedFolderLinksCount,
      cleanedAssessmentLinksCount,
      folders: updatedFolders,
      documents: updatedDocuments,
      folderLinks: updatedFolderLinks,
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

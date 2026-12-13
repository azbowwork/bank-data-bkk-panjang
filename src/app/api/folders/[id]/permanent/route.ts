import { NextRequest, NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  documentAssessmentLinks,
  documents,
  folderLinks,
  folders,
} from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";

function collectSubtreeIds(
  rootId: string,
  allFolders: Array<{ id: string; parentId: string | null }>
): string[] {
  const result = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of allFolders) {
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        changed = true;
      }
    }
  }
  return Array.from(result);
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

    const role = (session.user.role ?? "").trim().toLowerCase();
    if (role !== "admin") {
      return NextResponse.json(
        {
          error:
            "Akses ditolak: penghapusan permanen hanya diizinkan untuk role admin.",
        },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const folderId = (id ?? "").trim();
    if (!folderId) {
      return NextResponse.json({ error: "ID folder tidak valid." }, { status: 400 });
    }

    const allFolders = await db.select().from(folders);
    const target = allFolders.find((f) => f.id === folderId);
    if (!target) {
      return NextResponse.json({ error: "Folder tidak ditemukan." }, { status: 404 });
    }

    const subtreeIds = collectSubtreeIds(folderId, allFolders);
    const docsInSubtree = await db
      .select()
      .from(documents)
      .where(inArray(documents.folderId, subtreeIds));
    const docIds = docsInSubtree.map((d) => d.id);

    if (docIds.length > 0) {
      await db
        .delete(documentAssessmentLinks)
        .where(inArray(documentAssessmentLinks.documentId, docIds));
      await db
        .delete(folderLinks)
        .where(inArray(folderLinks.documentId, docIds));
      await db
        .delete(documents)
        .where(inArray(documents.id, docIds));
    }

    await db
      .delete(folderLinks)
      .where(inArray(folderLinks.targetFolderId, subtreeIds));
    await db.delete(folders).where(inArray(folders.id, subtreeIds));

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "PERMANENT_DELETE_FOLDER_TREE",
      entityType: "folder",
      entityId: folderId,
      details: `Menghapus permanen folder "${target.name}" (${subtreeIds.length} folder/subfolder) dan ${docIds.length} dokumen di dalamnya.`,
    });

    return NextResponse.json({
      success: true,
      deletedFolderIds: subtreeIds,
      deletedDocumentIds: docIds,
      message: `Folder "${target.name}" (${subtreeIds.length} folder) dan ${docIds.length} dokumen di dalamnya telah dihapus secara permanen.`,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal menghapus permanen folder.",
      },
      { status: 500 }
    );
  }
}

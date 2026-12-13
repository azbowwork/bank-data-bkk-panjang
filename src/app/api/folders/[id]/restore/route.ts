import { NextRequest, NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, folders } from "@/db/schema";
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

export async function POST(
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
    if (role !== "admin" && role !== "katim") {
      return NextResponse.json(
        {
          error:
            "Akses ditolak: memulihkan arsip hanya diizinkan untuk admin dan katim.",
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
    const subtreeSet = new Set(subtreeIds);
    const nowIso = new Date().toISOString();
    const actorEmail = session.user.email;

    for (const f of allFolders) {
      if (!subtreeSet.has(f.id)) continue;
      const parentObj = f.parentId
        ? allFolders.find((p) => p.id === f.parentId)
        : null;
      const nextParentId =
        parentObj && parentObj.isArchived === 1 ? null : f.parentId;

      await db
        .update(folders)
        .set({
          parentId: nextParentId,
          isArchived: 0,
          archivedAt: null,
          archivedBy: null,
        })
        .where(eq(folders.id, f.id));
    }

    await db
      .update(documents)
      .set({
        isArchived: 0,
        archivedAt: null,
        archivedBy: null,
        updatedAt: nowIso,
      })
      .where(inArray(documents.folderId, subtreeIds));

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail,
      action: "RESTORE_FOLDER_TREE",
      entityType: "folder",
      entityId: folderId,
      details: `Memulihkan folder "${target.name}" (${subtreeIds.length} folder/subfolder) beserta seluruh dokumen di dalamnya dari Arsip.`,
    });

    return NextResponse.json({
      success: true,
      restoredFolderIds: subtreeIds,
      message: `Folder "${target.name}" beserta seluruh subfolder dan dokumen di dalamnya berhasil dipulihkan.`,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memulihkan folder dari arsip.",
      },
      { status: 500 }
    );
  }
}

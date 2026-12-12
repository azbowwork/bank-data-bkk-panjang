import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  assessmentItems,
  documentAssessmentLinks,
  documents,
} from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// POST /api/assessments/link
// Menautkan 1 dokumen yang sudah ada (`documentId`) ke satu atau banyak item penilaian (`assessmentItemIds`)
// melalui tabel `document_assessment_links` tanpa mengunggah ulang file ke Google Drive.
export async function POST(req: NextRequest) {
  const session = await auth();

  // Guard 1: pastikan sesi login aktif
  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  // Guard 2: pastikan role pengguna memiliki izin `link_assessment`
  const perm = assertPermission(session.user.role, "link_assessment");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const body = await req.json().catch(() => null);
  const documentId =
    typeof body?.documentId === "string" ? body.documentId.trim() : "";

  // Mendukung array `assessmentItemIds` (misal: ["item-1", "item-2"])
  // sekaligus memberi fallback jika klien mengirim satu ID saja lewat `assessmentItemId`
  const rawIds: unknown[] = Array.isArray(body?.assessmentItemIds)
    ? body.assessmentItemIds
    : typeof body?.assessmentItemId === "string"
      ? [body.assessmentItemId]
      : [];

  // Membersihkan spasi, membuang nilai kosong, dan menghilangkan duplikasi ID pada array input
  const targetItemIds = Array.from(
    new Set(
      rawIds
        .filter((val): val is string => typeof val === "string")
        .map((val) => val.trim())
        .filter((val) => val.length > 0)
    )
  );

  // Guard 3: pastikan `documentId` dan minimal 1 item penilaian diberikan
  if (!documentId) {
    return NextResponse.json(
      { error: "documentId wajib diisi." },
      { status: 400 }
    );
  }

  if (targetItemIds.length === 0) {
    return NextResponse.json(
      { error: "Minimal satu item penilaian (assessmentItemIds) wajib dipilih." },
      { status: 400 }
    );
  }

  // Memastikan dokumen benar-benar ada di tabel `documents`
  const docRows = await db
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);

  const doc = docRows[0];
  if (!doc) {
    return NextResponse.json(
      { error: "Dokumen dengan documentId tersebut tidak ditemukan." },
      { status: 404 }
    );
  }

  // Memastikan seluruh `assessmentItemIds` yang diminta benar-benar ada di tabel `assessment_items`
  const validItems = await db
    .select({ id: assessmentItems.id, code: assessmentItems.code, title: assessmentItems.title })
    .from(assessmentItems)
    .where(inArray(assessmentItems.id, targetItemIds));

  const validItemIdSet = new Set(validItems.map((item) => item.id));
  const missingItemIds = targetItemIds.filter((id) => !validItemIdSet.has(id));

  // Guard 4: jika ada ID item penilaian yang tidak valid/tidak ada di database, tolak dengan 404
  if (missingItemIds.length > 0) {
    return NextResponse.json(
      {
        error: "Beberapa item penilaian tidak ditemukan di database.",
        missingItemIds,
      },
      { status: 404 }
    );
  }

  // Mencari tautan yang sudah ada untuk `documentId` ini agar tidak membuat baris duplikat
  const existingLinks = await db
    .select({ assessmentItemId: documentAssessmentLinks.assessmentItemId })
    .from(documentAssessmentLinks)
    .where(
      and(
        eq(documentAssessmentLinks.documentId, documentId),
        inArray(documentAssessmentLinks.assessmentItemId, targetItemIds)
      )
    );

  const alreadyLinkedSet = new Set(
    existingLinks.map((row) => row.assessmentItemId)
  );

  // Menyaring hanya item penilaian yang belum tertaut ke dokumen ini
  const itemsToLink = targetItemIds.filter((id) => !alreadyLinkedSet.has(id));
  const linkedById = session.user.id || session.user.email;
  const now = new Date().toISOString();

  // Percabangan if: hanya insert jika ada tautan baru yang belum ada sebelumnya
  if (itemsToLink.length > 0) {
    const newLinkRows = itemsToLink.map((itemId) => ({
      id: crypto.randomUUID(),
      documentId,
      assessmentItemId: itemId,
      linkedBy: linkedById,
      linkedAt: now,
    }));

    await db.insert(documentAssessmentLinks).values(newLinkRows);

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "LINK_ASSESSMENT_ITEMS",
      entityType: "document",
      entityId: documentId,
      details: `Menautkan dokumen '${doc.title}' ke ${itemsToLink.length} item penilaian (${itemsToLink.join(", ")}).`,
    });
  }

  return NextResponse.json(
    {
      message:
        itemsToLink.length > 0
          ? `Berhasil menautkan dokumen ke ${itemsToLink.length} item penilaian baru tanpa duplikasi file.`
          : "Dokumen sudah tertaut ke seluruh item penilaian yang dipilih.",
      documentId,
      newlyLinkedItemIds: itemsToLink,
      alreadyLinkedItemIds: Array.from(alreadyLinkedSet),
    },
    { status: 201 }
  );
}
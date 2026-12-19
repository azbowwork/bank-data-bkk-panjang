import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, folders, users } from "@/db/schema";
import { assertPermission, canVerifyDocumentInTimker, normalizeRole, normalizeTimker, parseRoles } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// Daftar status verifikasi dokumen yang diperbolehkan setelah pemeriksaan
const ALLOWED_STATUSES = ["verified", "revision", "rejected"] as const;
type VerificationStatus = (typeof ALLOWED_STATUSES)[number];

// POST /api/documents/[id]/verify
// Memperbarui status verifikasi dokumen (`verified` | `revision` | `rejected`), catatan pemeriksa,
// serta mencatat identitas verifikator dan waktu verifikasi.
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  // Mengambil sesi login aktif dari backend
  const session = await auth();

  // Guard 1: pastikan pengguna sudah login
  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  // Guard 2: pastikan role memiliki izin `verify_document` (`verifikator`, `katim`, `admin`)
  const perm = assertPermission(session.user.role, "verify_document");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  // Pada Next.js App Router modern, `context.params` berupa Promise sehingga perlu di-await
  const { id } = await context.params;
  const documentId = id?.trim();

  // Guard 3: pastikan parameter ID dokumen pada URL tidak kosong
  if (!documentId) {
    return NextResponse.json(
      { error: "ID dokumen pada URL wajib disertakan." },
      { status: 400 }
    );
  }

  // Mengurai body JSON dari request
  const body = await req.json().catch(() => null);
  const rawStatus =
    typeof body?.status === "string" ? body.status.trim().toLowerCase() : "";
  const verificationNotes =
    typeof body?.notes === "string"
      ? body.notes.trim()
      : typeof body?.verificationNotes === "string"
        ? body.verificationNotes.trim()
        : null;

  // Guard 4: validasi nilai status verifikasi agar hanya menerima status yang sah
  if (!ALLOWED_STATUSES.includes(rawStatus as VerificationStatus)) {
    return NextResponse.json(
      {
        error:
          "Status verifikasi tidak valid. Gunakan 'verified', 'revision', atau 'rejected'.",
      },
      { status: 400 }
    );
  }

  const nextStatus = rawStatus as VerificationStatus;

  // Guard 5: jika dokumen diminta revisi atau ditolak, catatan pemeriksaan wajib diisi
  if (
    (nextStatus === "revision" || nextStatus === "rejected") &&
    (!verificationNotes || verificationNotes.length === 0)
  ) {
    return NextResponse.json(
      {
        error:
          "Catatan verifikasi wajib diisi apabila status dokumen 'revision' atau 'rejected'.",
      },
      { status: 400 }
    );
  }

  // Mencari dokumen target di tabel `documents` Turso
  const existingRows = await db
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);

  const existingDoc = existingRows[0];

  // Guard 6: jika dokumen tidak ditemukan, kembalikan status 404
  if (!existingDoc) {
    return NextResponse.json(
      { error: "Dokumen tidak ditemukan di database." },
      { status: 404 }
    );
  }

  const actorEmail = session.user.email.trim().toLowerCase();
  const actorRows = await db.select().from(users).where(eq(users.email, actorEmail)).limit(1);
  const actor = actorRows[0];

  const allFolders = await db.select().from(folders);
  const folderMap = new Map(allFolders.map((f) => [f.id, f]));

  let docTimker: string | undefined;
  let currentFolderId = existingDoc.folderId ?? null;
  const visited = new Set<string>();
  while (currentFolderId && !visited.has(currentFolderId)) {
    visited.add(currentFolderId);
    const folder = folderMap.get(currentFolderId);
    if (!folder) break;
    const candidate = (folder as { timker?: string | null }).timker ?? folder.name ?? null;
    const normalized = normalizeTimker(candidate);
    if (normalized) {
      docTimker = normalized;
      break;
    }
    if (!folder.parentId) break;
    currentFolderId = folder.parentId;
  }

  if (!docTimker && existingDoc.uploadedBy) {
    const uploaderRows = await db
      .select()
      .from(users)
      .where(eq(users.email, existingDoc.uploadedBy.trim().toLowerCase()))
      .limit(1);
    const uploaderTimker = uploaderRows[0]?.timker;
    if (typeof uploaderTimker === "string" && uploaderTimker.trim().length > 0) {
      docTimker = normalizeTimker(uploaderTimker) ?? undefined;
    }
  }

  const rawRoles: unknown =
    (actor as { roles?: unknown } | undefined)?.roles ?? actor?.role ?? session.user.role;
  const actorRoles = parseRoles(
    Array.isArray(rawRoles) || typeof rawRoles === "string" ? rawRoles : null
  );
  const allowedByTimker = canVerifyDocumentInTimker({
    roles: actorRoles,
    activeRole: normalizeRole(session.user.role),
    userTimker: actor?.timker ?? undefined,
    docTimker,
  });

  if (!allowedByTimker) {
    return NextResponse.json(
      {
        error:
          "Akses ditolak: verifikasi dokumen hanya diizinkan untuk tim kerja yang sama (akses lintas timker bersifat viewer-only).",
      },
      { status: 403 }
    );
  }

  const now = new Date().toISOString();
  const verifiedById = session.user.id || session.user.email;

  // Memperbarui status pemeriksaan, catatan, serta jejak verifikator di tabel `documents`
  await db
    .update(documents)
    .set({
      verificationStatus: nextStatus,
      verificationNotes,
      verifiedBy: verifiedById,
      verifiedAt: now,
      updatedAt: now,
    })
    .where(eq(documents.id, documentId));

  // Mencatat aksi verifikasi ke tabel `activity_logs`
  await recordAuditLog({
    actorId: session.user.id || null,
    actorEmail: session.user.email,
    action: "VERIFY_DOCUMENT",
    entityType: "document",
    entityId: documentId,
    details: `Memverifikasi dokumen '${existingDoc.title}' menjadi '${nextStatus}'${verificationNotes ? ` (catatan: ${verificationNotes})` : ""}.`,
  });

  return NextResponse.json({
    message: `Status dokumen berhasil diperbarui menjadi '${nextStatus}'.`,
    document: {
      ...existingDoc,
      verificationStatus: nextStatus,
      verificationNotes,
      verifiedBy: verifiedById,
      verifiedAt: now,
      updatedAt: now,
    },
  });
}
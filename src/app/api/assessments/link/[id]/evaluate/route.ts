import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { assessmentItems } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// Daftar status evaluasi item penilaian yang diperbolehkan
const ALLOWED_ASSESSMENT_STATUSES = [
  "belum_dinilai",
  "perlu_perbaikan",
  "terpenuhi",
] as const;
type AssessmentStatus = (typeof ALLOWED_ASSESSMENT_STATUSES)[number];

// POST /api/assessments/[id]/evaluate
// Mengisi atau memperbarui skor (`currentScore`), status evaluasi (`assessmentStatus`),
// dan catatan penilai (`evaluatorNotes`) pada item penilaian (LKE / SKP / IKI / LAINNYA).
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();

  // Guard 1: pastikan pengguna sudah login
  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  // Guard 2: pastikan role memiliki izin `manage_assessments` (`katim`, `admin`)
  const perm = assertPermission(session.user.role, "manage_assessments");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const { id } = await context.params;
  const itemId = id?.trim();

  // Guard 3: pastikan ID item penilaian pada URL tidak kosong
  if (!itemId) {
    return NextResponse.json(
      { error: "ID item penilaian pada URL wajib disertakan." },
      { status: 400 }
    );
  }

  // Mengambil item penilaian yang dituju dari tabel `assessment_items`
  const existingRows = await db
    .select()
    .from(assessmentItems)
    .where(eq(assessmentItems.id, itemId))
    .limit(1);

  const existingItem = existingRows[0];

  // Guard 4: jika item penilaian tidak ditemukan, kembalikan status 404
  if (!existingItem) {
    return NextResponse.json(
      { error: "Item penilaian tidak ditemukan di database." },
      { status: 404 }
    );
  }

  const body = await req.json().catch(() => null);

  // Validasi dan konversi `currentScore` menjadi angka jika dikirim
  let nextScore: number | null = existingItem.currentScore;
  if (body?.currentScore !== undefined) {
    if (body.currentScore === null || body.currentScore === "") {
      nextScore = null;
    } else {
      const parsedScore = Number(body.currentScore);
      // Guard: skor harus berupa angka finite dan tidak negatif
      if (!Number.isFinite(parsedScore) || parsedScore < 0) {
        return NextResponse.json(
          { error: "Skor penilaian (currentScore) harus berupa angka >= 0." },
          { status: 400 }
        );
      }

      // Guard: jika item memiliki `maxScore` lebih besar dari 0, cegah skor melebihi batas maksimum
      if (existingItem.maxScore > 0 && parsedScore > existingItem.maxScore) {
        return NextResponse.json(
          {
            error: `Skor (${parsedScore}) melebihi skor maksimum item (${existingItem.maxScore}).`,
          },
          { status: 400 }
        );
      }

      nextScore = parsedScore;
    }
  }

  // Validasi status penilaian (`assessmentStatus`)
  const rawStatus =
    typeof body?.assessmentStatus === "string"
      ? body.assessmentStatus.trim().toLowerCase()
      : existingItem.assessmentStatus;

  if (!ALLOWED_ASSESSMENT_STATUSES.includes(rawStatus as AssessmentStatus)) {
    return NextResponse.json(
      {
        error:
          "Status penilaian tidak valid. Gunakan 'belum_dinilai', 'perlu_perbaikan', atau 'terpenuhi'.",
      },
      { status: 400 }
    );
  }

  const nextStatus = rawStatus as AssessmentStatus;

  // Mengambil catatan penilai jika disertakan, atau mempertahankan catatan lama bila tidak dikirim
  const nextNotes =
    body?.evaluatorNotes !== undefined
      ? typeof body.evaluatorNotes === "string" && body.evaluatorNotes.trim().length > 0
        ? body.evaluatorNotes.trim()
        : null
      : existingItem.evaluatorNotes;

  const now = new Date().toISOString();
  const evaluatedById = session.user.id || session.user.email;

  // Memperbarui skor, status, catatan, serta jejak penilai di tabel `assessment_items`
  await db
    .update(assessmentItems)
    .set({
      currentScore: nextScore,
      assessmentStatus: nextStatus,
      evaluatorNotes: nextNotes,
      evaluatedBy: evaluatedById,
      evaluatedAt: now,
    })
    .where(eq(assessmentItems.id, itemId));

  // Mencatat aksi evaluasi ke tabel `activity_logs`
  await recordAuditLog({
    actorId: session.user.id || null,
    actorEmail: session.user.email,
    action: "EVALUATE_ASSESSMENT_ITEM",
    entityType: "assessment_item",
    entityId: itemId,
    details: `Mengevaluasi item [${existingItem.code}] '${existingItem.title}': status=${nextStatus}, score=${nextScore ?? "null"}/${existingItem.maxScore}.`,
  });

  return NextResponse.json({
    message: "Hasil evaluasi item penilaian berhasil disimpan.",
    assessmentItem: {
      ...existingItem,
      currentScore: nextScore,
      assessmentStatus: nextStatus,
      evaluatorNotes: nextNotes,
      evaluatedBy: evaluatedById,
      evaluatedAt: now,
    },
  });
}
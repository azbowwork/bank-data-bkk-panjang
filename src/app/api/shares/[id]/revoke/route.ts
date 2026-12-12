import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { externalShares } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// PATCH /api/shares/[id]/revoke
// Mencabut tautan berbagi (`isRevoked = 1`) berdasarkan `id` share link di tabel `external_shares`.
export async function PATCH(
  _req: NextRequest,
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

  // Guard 2: pastikan role memiliki izin `manage_shares`
  const perm = assertPermission(session.user.role, "manage_shares");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const { id } = await context.params;
  const shareId = id?.trim();

  // Guard 3: pastikan ID share link diberikan pada URL
  if (!shareId) {
    return NextResponse.json(
      { error: "ID share link pada URL wajib disertakan." },
      { status: 400 }
    );
  }

  const existingRows = await db
    .select()
    .from(externalShares)
    .where(eq(externalShares.id, shareId))
    .limit(1);

  const existingShare = existingRows[0];

  // Guard 4: jika share link tidak ditemukan, kembalikan 404
  if (!existingShare) {
    return NextResponse.json(
      { error: "Tautan berbagi tidak ditemukan." },
      { status: 404 }
    );
  }

  // Jika sudah dicabut sebelumnya, beri respons informatif tanpa menulis log duplikat
  if (existingShare.isRevoked === 1) {
    return NextResponse.json({
      message: "Tautan berbagi ini sudah dicabut sebelumnya.",
      share: existingShare,
    });
  }

  // Memperbarui status `isRevoked` menjadi 1
  await db
    .update(externalShares)
    .set({ isRevoked: 1 })
    .where(eq(externalShares.id, shareId));

  await recordAuditLog({
    actorId: session.user.id || null,
    actorEmail: session.user.email,
    action: "REVOKE_SHARE_LINK",
    entityType: existingShare.targetType,
    entityId: existingShare.targetId,
    details: `Mencabut share link (${shareId}) untuk ${existingShare.targetType} '${existingShare.targetId}'.`,
  });

  return NextResponse.json({
    message: "Tautan berbagi berhasil dicabut.",
    share: {
      ...existingShare,
      isRevoked: 1,
    },
  });
}
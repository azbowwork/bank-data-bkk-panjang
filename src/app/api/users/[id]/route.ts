import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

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

    const perm = assertPermission(session.user.role, "manage_users");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const { id } = await context.params;
    const userId = id?.trim();
    if (!userId) {
      return NextResponse.json(
        { error: "ID pengguna tidak valid." },
        { status: 400 }
      );
    }

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const target = rows[0];

    if (!target) {
      return NextResponse.json(
        { error: "Akun tidak ditemukan." },
        { status: 404 }
      );
    }

    if (
      target.email.toLowerCase() === session.user.email.toLowerCase()
    ) {
      return NextResponse.json(
        { error: "Tidak dapat menghapus akun Anda sendiri yang sedang aktif." },
        { status: 400 }
      );
    }

    await db.delete(users).where(eq(users.id, target.id));

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "DELETE_WHITELIST_USER",
      entityType: "whitelist_user",
      entityId: target.id,
      details: `Menghapus akun '${target.email}' (role: ${target.role}) dari whitelist.`,
    });

    return NextResponse.json({
      message: `Akun '${target.email}' berhasil dihapus dari whitelist.`,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menghapus akun.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
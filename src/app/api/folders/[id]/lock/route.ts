import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { folders } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";

function normalizeRoles(session: unknown): string[] {
  const s = session as { user?: { role?: string; activeRole?: string; roles?: string[] } };
  const raw = [
    ...(Array.isArray(s?.user?.roles) ? s.user.roles : []),
    s?.user?.activeRole,
    s?.user?.role,
  ];
  return raw
    .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    .map((r) => r.trim().toLowerCase());
}

export async function PATCH(
  req: NextRequest,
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

    const roles = normalizeRoles(session);
    const isAdmin = roles.includes("admin");
    const isKatim = roles.includes("katim");
    if (!isAdmin && !isKatim) {
      return NextResponse.json(
        { error: "Hanya Admin atau Katim yang dapat mengubah status kunci folder." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const folderId = id?.trim();
    if (!folderId) {
      return NextResponse.json({ error: "ID folder tidak valid." }, { status: 400 });
    }

    const body = (await req.json().catch(() => ({}))) as { locked?: unknown };
    if (typeof body.locked !== "boolean") {
      return NextResponse.json(
        { error: "Payload harus menyertakan boolean 'locked'." },
        { status: 400 }
      );
    }

    const rows = await db.select().from(folders).where(eq(folders.id, folderId)).limit(1);
    const folder = rows[0];
    if (!folder) {
      return NextResponse.json({ error: "Folder tidak ditemukan." }, { status: 404 });
    }

    // TODO: Jika sesi Katim menyimpan timker/lintas-timker di DB/session, validasi kecocokan timker folder di sini
    // sebelum mengizinkan mutasi isLocked agar Katim tidak mengunci folder timker lain via API langsung.

    const nextLocked = body.locked ? 1 : 0;
    await db.update(folders).set({ isLocked: nextLocked }).where(eq(folders.id, folder.id));

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: body.locked ? "LOCK_FOLDER" : "UNLOCK_FOLDER",
      entityType: "folder",
      entityId: folder.id,
      details: `${body.locked ? "Mengunci" : "Membuka kunci"} folder '${folder.name}' (${folder.googleDriveFolderId}).`,
    });

    return NextResponse.json({
      folderId: folder.id,
      isLocked: nextLocked,
      message: body.locked
        ? `Folder '${folder.name}' berhasil dikunci.`
        : `Kunci folder '${folder.name}' berhasil dibuka.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal mengubah status kunci folder.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

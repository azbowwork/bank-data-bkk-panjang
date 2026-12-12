import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { assertPermission, type UserRole } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

const VALID_ROLES: UserRole[] = [
  "admin",
  "katim",
  "verifikator",
  "pegawai",
  "auditor",
];

export async function GET() {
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

  const rows = await db.select().from(users);
  return NextResponse.json({ users: rows });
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

    const perm = assertPermission(session.user.role, "manage_users");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const body = await req.json().catch(() => null);
    const email =
      typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const rawRole = typeof body?.role === "string" ? body.role.trim() : "";
    const role: UserRole = VALID_ROLES.includes(rawRole as UserRole)
      ? (rawRole as UserRole)
      : "pegawai";
    const isActive = body?.isActive === 0 || body?.isActive === false ? 0 : 1;

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Alamat email wajib diisi dengan format valid." },
        { status: 400 }
      );
    }

    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const nowIso = new Date().toISOString();

    if (existingRows.length > 0) {
      const current = existingRows[0];
      const nextName = name || current.name || email.split("@")[0];
      await db
        .update(users)
        .set({
          name: nextName,
          role,
          isActive,
        })
        .where(eq(users.id, current.id));

      const updatedUser = {
        ...current,
        name: nextName,
        role,
        isActive,
      };

      await recordAuditLog({
        actorId: session.user.id || null,
        actorEmail: session.user.email,
        action: "UPDATE_USER",
        entityType: "user",
        entityId: current.id,
        details: `Memperbarui akun '${email}' (role: ${role}, aktif: ${isActive === 1 ? "ya" : "tidak"}).`,
      });

      return NextResponse.json({
        message: `Akun '${email}' berhasil diperbarui (${isActive === 1 ? "Aktif" : "Nonaktif"}).`,
        user: updatedUser,
      });
    }

    const newUser = {
      id: crypto.randomUUID(),
      email,
      name: name || email.split("@")[0],
      role,
      isActive,
      createdAt: nowIso,
      lastLoginAt: null,
    };

    await db.insert(users).values(newUser);

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "CREATE_USER",
      entityType: "user",
      entityId: newUser.id,
      details: `Menambahkan akun '${email}' (role: ${role}).`,
    });

    return NextResponse.json(
      {
        message: `Akun '${email}' berhasil ditambahkan.`,
        user: newUser,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menyimpan data akun.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { parseRoles, resolveActiveRole } from "@/lib/rbac";

export const ACTIVE_ROLE_COOKIE = "bkk_active_role";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Sesi belum aktif." }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const requestedRole =
    typeof body?.role === "string" ? body.role.trim().toLowerCase() : "";

  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, session.user.email))
    .limit(1);

  const dbUser = rows[0];
  if (!dbUser) {
    return NextResponse.json({ error: "Akun tidak ditemukan." }, { status: 404 });
  }

  const rawRolesJson =
    "rolesJson" in dbUser && typeof dbUser.rolesJson === "string"
      ? dbUser.rolesJson
      : null;

  const assignedRoles = parseRoles(rawRolesJson, dbUser.role);
  if (!assignedRoles.includes(requestedRole as (typeof assignedRoles)[number])) {
    return NextResponse.json(
      { error: "Peran tersebut tidak terdaftar pada akun Anda." },
      { status: 403 }
    );
  }

  const activeRole = resolveActiveRole(assignedRoles, requestedRole, dbUser.role);
  const res = NextResponse.json({
    ok: true,
    roles: assignedRoles,
    activeRole,
  });

  res.cookies.set(ACTIVE_ROLE_COOKIE, activeRole, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });

  return res;
}
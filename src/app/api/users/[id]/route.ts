import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  APP_ROLES,
  assertPermission,
  canAccessAllTimkers,
  normalizeTimker,
  parseRoles,
  type AppRole,
} from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

interface SessionUser {
  id?: string | null;
  email?: string | null;
  role?: string | null;
  roles?: string[] | string | null;
}

interface ActiveSession {
  user?: SessionUser | null;
}

async function resolveSession(): Promise<ActiveSession | null> {
  const result: unknown = await (auth as unknown as () => Promise<unknown>)();
  if (!result || typeof result !== "object" || !("user" in result)) {
    return null;
  }
  return result as ActiveSession;
}

function getSessionRoles(session: ActiveSession | null) {
  if (!session?.user) return undefined;
  return parseRoles(session.user.roles, session.user.role);
}

function parseCrossTeamAccess(
  rawValue: unknown,
  roles: AppRole[]
): boolean {
  if (typeof rawValue === "boolean") return rawValue;
  if (typeof rawValue === "number") return rawValue === 1;
  if (typeof rawValue === "string") {
    const normalized = rawValue.trim().toLowerCase();
    if (normalized === "true" || normalized === "1" || normalized === "ya") {
      return true;
    }
    if (normalized === "false" || normalized === "0" || normalized === "tidak") {
      return false;
    }
  }
  return roles.includes("admin") || roles.includes("auditor");
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await resolveSession();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(getSessionRoles(session), "manage_users");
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
    const current = rows[0];

    if (!current) {
      return NextResponse.json(
        { error: "Akun tidak ditemukan." },
        { status: 404 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Payload pembaruan tidak valid." },
        { status: 400 }
      );
    }

    const currentRoles = parseRoles(current.rolesJson, current.role);
    const hasRolesInput = Array.isArray(body.roles) || typeof body.role === "string";

    let nextRoles = currentRoles;
    if (hasRolesInput) {
      const rawRolesInput: unknown[] = Array.isArray(body.roles)
        ? body.roles
        : typeof body.role === "string" && body.role.trim() !== ""
          ? [body.role]
          : [];

      const parsed = Array.from(
        new Set(
          rawRolesInput
            .map((item) =>
              typeof item === "string" ? item.trim().toLowerCase() : ""
            )
            .filter((item): item is AppRole =>
              (APP_ROLES as readonly string[]).includes(item)
            )
        )
      );

      if (parsed.length === 0) {
        return NextResponse.json(
          { error: "Pilih minimal satu role yang valid." },
          { status: 400 }
        );
      }
      nextRoles = parsed;
    }

    const requestedPrimary =
      typeof body.role === "string" ? body.role.trim().toLowerCase() : "";
    const nextPrimaryRole: AppRole = nextRoles.includes(
      requestedPrimary as AppRole
    )
      ? (requestedPrimary as AppRole)
      : nextRoles.includes(current.role as AppRole)
        ? (current.role as AppRole)
        : nextRoles[0];

    const nextName =
      typeof body.name === "string"
        ? body.name.trim() || current.name
        : current.name;

    const nextIsActive =
      body.isActive === 0 || body.isActive === false
        ? 0
        : body.isActive === 1 || body.isActive === true
          ? 1
          : current.isActive;

    const nextTimker =
      "timker" in body
        ? normalizeTimker(typeof body.timker === "string" ? body.timker : null)
        : current.timker ?? null;

    const nextCrossTeamAccess =
      "crossTeamAccess" in body
        ? parseCrossTeamAccess(body.crossTeamAccess, nextRoles)
          ? 1
          : 0
        : current.crossTeamAccess ?? 0;

    await db
      .update(users)
      .set({
        name: nextName,
        role: nextPrimaryRole,
        rolesJson: JSON.stringify(nextRoles),
        timker: nextTimker,
        crossTeamAccess: nextCrossTeamAccess,
        isActive: nextIsActive,
      })
      .where(eq(users.id, current.id));

    const effectiveCrossTeamAccess = canAccessAllTimkers({
      roles: nextRoles,
      crossTeamAccess: Boolean(nextCrossTeamAccess),
    });

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "UPDATE_USER_BY_ID",
      entityType: "user",
      entityId: current.id,
      details: `Memperbarui akun '${current.email}' (roles: ${nextRoles.join(", ")}, utama: ${nextPrimaryRole}, timker: ${nextTimker ?? "-"}, lintasTimker: ${effectiveCrossTeamAccess ? "ya" : "tidak"}, aktif: ${nextIsActive === 1 ? "ya" : "tidak"}).`,
    });

    return NextResponse.json({
      message: `Akun '${current.email}' berhasil diperbarui.`,
      user: {
        ...current,
        name: nextName,
        role: nextPrimaryRole,
        rolesJson: JSON.stringify(nextRoles),
        roles: nextRoles,
        timker: nextTimker,
        crossTeamAccess: nextCrossTeamAccess,
        effectiveCrossTeamAccess,
        isActive: nextIsActive,
      },
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal memperbarui akun.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await resolveSession();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(getSessionRoles(session), "manage_users");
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
      details: `Menghapus akun '${target.email}' (role: ${target.role}, timker: ${target.timker ?? "-"}) dari whitelist.`,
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
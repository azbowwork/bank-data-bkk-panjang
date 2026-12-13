import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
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

function formatUserResponse<
  T extends {
    role: string;
    rolesJson: string | null;
    timker: string | null;
    crossTeamAccess: number;
  },
>(row: T) {
  const roles = parseRoles(row.rolesJson, row.role);
  const crossTeamEnabled = Boolean(row.crossTeamAccess);
  const effectiveCrossTeamAccess = canAccessAllTimkers({
    roles,
    crossTeamAccess: crossTeamEnabled,
  });

  return {
    ...row,
    roles,
    crossTeamAccess: crossTeamEnabled ? 1 : 0,
    effectiveCrossTeamAccess,
  };
}

export async function GET() {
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

  const rows = await db.select().from(users);
  const formattedUsers = rows.map(formatUserResponse);

  return NextResponse.json({ users: formattedUsers });
}

export async function POST(req: NextRequest) {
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

    const body = await req.json().catch(() => null);
    const email =
      typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const isActive = body?.isActive === 0 || body?.isActive === false ? 0 : 1;

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Alamat email wajib diisi dengan format valid." },
        { status: 400 }
      );
    }

    const rawRolesInput: unknown[] = Array.isArray(body?.roles)
      ? body.roles
      : typeof body?.role === "string" && body.role.trim() !== ""
        ? [body.role]
        : [];

    const normalizedRoles: AppRole[] = Array.from(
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

    if (normalizedRoles.length === 0) {
      return NextResponse.json(
        { error: "Pilih minimal satu role yang valid." },
        { status: 400 }
      );
    }

    const requestedPrimaryRole =
      typeof body?.role === "string" ? body.role.trim().toLowerCase() : "";

    const primaryRole: AppRole = normalizedRoles.includes(
      requestedPrimaryRole as AppRole
    )
      ? (requestedPrimaryRole as AppRole)
      : normalizedRoles[0];

    const rolesJsonValue = JSON.stringify(normalizedRoles);
    const normalizedTimker = normalizeTimker(
      typeof body?.timker === "string" ? body.timker : null
    );
    const crossTeamFlag = parseCrossTeamAccess(
      body?.crossTeamAccess,
      normalizedRoles
    );
    const crossTeamInt = crossTeamFlag ? 1 : 0;

    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const nowIso = new Date().toISOString();

    if (existingRows.length > 0) {
      const current = existingRows[0];
      const nextName = name || current.name || email.split("@")[0];
      const nextTimker =
        body && "timker" in body ? normalizedTimker : current.timker ?? null;
      const nextCrossTeam =
        body && "crossTeamAccess" in body
          ? crossTeamInt
          : current.crossTeamAccess ?? 0;

      await db
        .update(users)
        .set({
          name: nextName,
          role: primaryRole,
          rolesJson: rolesJsonValue,
          timker: nextTimker,
          crossTeamAccess: nextCrossTeam,
          isActive,
        })
        .where(eq(users.id, current.id));

      const updatedUser = formatUserResponse({
        ...current,
        name: nextName,
        role: primaryRole,
        rolesJson: rolesJsonValue,
        timker: nextTimker,
        crossTeamAccess: nextCrossTeam,
        isActive,
      });

      await recordAuditLog({
        actorId: session.user.id || null,
        actorEmail: session.user.email,
        action: "UPDATE_USER",
        entityType: "user",
        entityId: current.id,
        details: `Memperbarui akun '${email}' (roles: ${normalizedRoles.join(", ")}, utama: ${primaryRole}, timker: ${nextTimker ?? "-"}, lintasTimker: ${updatedUser.effectiveCrossTeamAccess ? "ya" : "tidak"}, aktif: ${isActive === 1 ? "ya" : "tidak"}).`,
      });

      return NextResponse.json({
        message: `Akun '${email}' berhasil diperbarui (${isActive === 1 ? "Aktif" : "Nonaktif"}).`,
        user: updatedUser,
      });
    }

    const newUserRow = {
      id: crypto.randomUUID(),
      email,
      name: name || email.split("@")[0],
      role: primaryRole,
      rolesJson: rolesJsonValue,
      timker: normalizedTimker,
      crossTeamAccess: crossTeamInt,
      isActive,
      createdAt: nowIso,
      lastLoginAt: null,
    };

    await db.insert(users).values(newUserRow);

    const formattedNewUser = formatUserResponse(newUserRow);

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "CREATE_USER",
      entityType: "user",
      entityId: newUserRow.id,
      details: `Menambahkan akun '${email}' (roles: ${normalizedRoles.join(", ")}, utama: ${primaryRole}, timker: ${normalizedTimker ?? "-"}, lintasTimker: ${formattedNewUser.effectiveCrossTeamAccess ? "ya" : "tidak"}).`,
    });

    return NextResponse.json(
      {
        message: `Akun '${email}' berhasil ditambahkan.`,
        user: formattedNewUser,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menyimpan data akun.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
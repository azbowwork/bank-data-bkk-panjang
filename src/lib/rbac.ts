export const APP_ROLES = [
  "admin",
  "katim",
  "arsiparis",
  "verifikator",
  "auditor",
  "pegawai",
] as const;

export type AppRole = (typeof APP_ROLES)[number];
export type UserRole = AppRole;

export type Permission =
  | "manage_users"
  | "manage_folders"
  | "upload_document"
  | "verify_document"
  | "link_assessment"
  | "manage_assessments"
  | "manage_shares"
  | "view_audit_logs";

const ROLE_PERMISSIONS: Record<AppRole, ReadonlySet<Permission>> = {
  admin: new Set<Permission>([
    "manage_users",
    "manage_folders",
    "upload_document",
    "verify_document",
    "link_assessment",
    "manage_assessments",
    "manage_shares",
    "view_audit_logs",
  ]),
  katim: new Set<Permission>([
    "manage_folders",
    "upload_document",
    "verify_document",
    "link_assessment",
    "manage_assessments",
    "view_audit_logs",
  ]),
  arsiparis: new Set<Permission>([
    "manage_folders",
    "upload_document",
    "link_assessment",
    "manage_assessments",
  ]),
  verifikator: new Set<Permission>([
    "verify_document",
    "link_assessment",
  ]),
  auditor: new Set<Permission>([
    "view_audit_logs",
  ]),
  pegawai: new Set<Permission>([
    "upload_document",
    "link_assessment",
  ]),
};

export function normalizeRole(role?: string | null): AppRole {
  const clean = (role ?? "").trim().toLowerCase();
  if ((APP_ROLES as readonly string[]).includes(clean)) {
    return clean as AppRole;
  }
  return "pegawai";
}

export function parseRoles(
  rawRoles?: string[] | string | null,
  fallbackRole?: string | null
): AppRole[] {
  const collected: string[] = [];

  if (Array.isArray(rawRoles)) {
    collected.push(...rawRoles);
  } else if (typeof rawRoles === "string" && rawRoles.trim()) {
    const trimmed = rawRoles.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          collected.push(...parsed.map(String));
        }
      } catch {
        collected.push(...trimmed.split(","));
      }
    } else {
      collected.push(...trimmed.split(","));
    }
  }

  const normalized = Array.from(
    new Set(
      collected
        .map((r) => r.trim().toLowerCase())
        .filter((r): r is AppRole => (APP_ROLES as readonly string[]).includes(r))
    )
  );

  if (normalized.length > 0) {
    return normalized;
  }

  return [normalizeRole(fallbackRole)];
}

export function resolveActiveRole(
  roles: AppRole[],
  preferredActiveRole?: string | null,
  fallbackRole?: string | null
): AppRole {
  const cleanPreferred = preferredActiveRole?.trim().toLowerCase() as AppRole;
  if (cleanPreferred && roles.includes(cleanPreferred)) {
    return cleanPreferred;
  }
  const cleanFallback = normalizeRole(fallbackRole);
  if (roles.includes(cleanFallback)) {
    return cleanFallback;
  }
  return roles[0] ?? "pegawai";
}

export function hasPermission(
  roleOrRoles: AppRole | AppRole[] | string | null | undefined,
  permission: Permission
): boolean {
  const list = Array.isArray(roleOrRoles)
    ? roleOrRoles
    : [normalizeRole(roleOrRoles)];

  return list.some((r) => ROLE_PERMISSIONS[r]?.has(permission));
}

export function assertPermission(
  roleOrRoles: AppRole | AppRole[] | string | null | undefined,
  permission: Permission
): { ok: true } | { ok: false; status: 403; message: string } {
  if (hasPermission(roleOrRoles, permission)) {
    return { ok: true };
  }
  return {
    ok: false,
    status: 403,
    message: `Akses ditolak: izin '${permission}' tidak tersedia untuk peran aktif Anda.`,
  };
}
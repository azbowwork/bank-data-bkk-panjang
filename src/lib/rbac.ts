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

export const TIMKER_OPTIONS = [
  "Timker 1",
  "Timker 2",
  "Timker 3",
  "Timker 4",
  "Timker 5",
  "Timker 6",
  "Admin",
  "Umum",
] as const;

export type TimkerOption = (typeof TIMKER_OPTIONS)[number];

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
  auditor: new Set<Permission>([]),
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

export function normalizeTimker(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const matched = TIMKER_OPTIONS.find(
    (item) => item.toLowerCase() === trimmed.toLowerCase()
  );
  return matched ?? trimmed;
}

/**
 * Akun dapat mengakses lintas timker jika:
 * 1) `crossTeamAccess` diaktifkan secara eksplisit (misal SPIP / SKI / penilai lintas tim), atau
 * 2) memiliki role `admin` atau `auditor` (baik di daftar roles maupun peran aktif).
 */
export function canAccessAllTimkers(params: {
  roles: AppRole[];
  activeRole?: AppRole | null;
  crossTeamAccess?: boolean | null;
}): boolean {
  if (params.crossTeamAccess) return true;

  const checkRoles = new Set<AppRole>(params.roles);
  if (params.activeRole) {
    checkRoles.add(params.activeRole);
  }

  return checkRoles.has("admin") || checkRoles.has("auditor");
}
/**
 * Akses lintas timker secara default bersifat viewer-only (baca/audit/pratinjau).
 * Tidak otomatis membuka hak verifikasi, unggah, arsip, atau hapus timker lain.
 */
export function canViewAllTimkers(params: {
  roles: AppRole[];
  activeRole?: AppRole | null;
  crossTeamAccess?: boolean | null;
}): boolean {
  return canAccessAllTimkers(params);
}

/**
 * Verifikasi dokumen hanya boleh dilakukan oleh role berizin `verify_document`
 * dan berada di timker yang sama dengan dokumen (kecuali `admin` global).
 * `crossTeamAccess` / `auditor` TIDAK otomatis meloloskan verifikasi lintas timker.
 */
export function canVerifyDocumentInTimker(params: {
  roles: AppRole[];
  activeRole?: AppRole | null;
  userTimker?: string | null;
  docTimker?: string | null;
}): boolean {
  const checkRoles = new Set<AppRole>(params.roles);
  if (params.activeRole) {
    checkRoles.add(params.activeRole);
  }

  const hasVerifyPerm = Array.from(checkRoles).some((r) =>
    hasPermission(r, "verify_document")
  );
  if (!hasVerifyPerm) return false;

  // Admin tetap diizinkan lintas timker jika memang dibutuhkan operasional
  if (checkRoles.has("admin")) return true;

  const userTeam = normalizeTimker(params.userTimker)?.toLowerCase() ?? null;
  const docTeam = normalizeTimker(params.docTimker)?.toLowerCase() ?? null;

  if (!userTeam || !docTeam) return false;
  return userTeam === docTeam;
}

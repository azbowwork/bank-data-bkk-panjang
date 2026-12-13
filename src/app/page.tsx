import { Suspense } from "react";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth, signOut } from "@/auth";
import { db } from "@/db";
import {
  activityLogs,
  assessmentItems,
  documentAssessmentLinks,
  documents,
  externalShares,
  folderLinks,
  folders,
  users,
} from "@/db/schema";
import {
  canAccessAllTimkers,
  hasPermission,
  normalizeRole,
  normalizeTimker,
  parseRoles,
  resolveActiveRole,
} from "@/lib/rbac";
import { BankDataDashboard } from "@/components/bank-data-dashboard";

const ACTIVE_ROLE_COOKIE = "bkk_active_role";

async function DashboardLoader() {
  await connection();

  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    redirect("/login");
  }

  const cookieStore = await cookies();
  const cookieActiveRole = cookieStore.get(ACTIVE_ROLE_COOKIE)?.value ?? null;

  const selfRows = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  const selfRow = selfRows[0] ?? null;
  const primaryRole = normalizeRole(selfRow?.role ?? session?.user?.role);
  const roles = parseRoles(selfRow?.rolesJson, primaryRole);
  const activeRole = resolveActiveRole(roles, cookieActiveRole, primaryRole);

  const effectiveTimker =
    normalizeTimker(selfRow?.timker) ??
    normalizeTimker(
      (session?.user as { timker?: string | null } | undefined)?.timker
    ) ??
    null;

  const explicitCrossTeam = Boolean(selfRow?.crossTeamAccess);
  const effectiveCrossTeam = canAccessAllTimkers({
    roles,
    activeRole,
    crossTeamAccess: explicitCrossTeam,
  });

  const [
    folderRows,
    docRows,
    folderLinkRows,
    assessmentRows,
    linkRows,
    shareRows,
    userRows,
    logRows,
  ] = await Promise.all([
    db.select().from(folders),
    db.select().from(documents),
    db.select().from(folderLinks).catch(() => []),
    db.select().from(assessmentItems),
    db.select().from(documentAssessmentLinks),
    hasPermission(roles, "manage_shares")
      ? db.select().from(externalShares)
      : Promise.resolve([]),
    hasPermission(roles, "manage_users")
      ? db.select().from(users)
      : Promise.resolve(selfRow ? [selfRow] : []),
    hasPermission(roles, "view_audit_logs")
      ? db.select().from(activityLogs)
      : Promise.resolve([]),
  ]);

  const formattedUsers = userRows.map((u) => {
    const uRoles = parseRoles(u.rolesJson, u.role);
    const uCross = Boolean(u.crossTeamAccess);
    return {
      ...u,
      roles: uRoles,
      effectiveCrossTeamAccess: canAccessAllTimkers({
        roles: uRoles,
        crossTeamAccess: uCross,
      }),
    };
  });

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <BankDataDashboard
      currentUser={{
        id: selfRow?.id || session?.user?.id || email,
        name: session?.user?.name || selfRow?.name || email,
        email,
        role: primaryRole,
        roles,
        activeRole,
        timker: effectiveTimker,
        crossTeamAccess: explicitCrossTeam,
      }}
      initialFolders={folderRows}
      initialDocuments={docRows.map((d) => ({
        ...d,
        deleteRequested: Boolean(d.deleteRequested),
      }))}
      initialFolderLinks={folderLinkRows}
      initialAssessments={assessmentRows}
      initialLinks={linkRows}
      initialUsers={formattedUsers}
      initialShares={shareRows}
      initialAuditLogs={logRows}
      onSignOut={handleSignOut}
    />
  );
}

function DashboardFallback() {
  return (
    <div className="min-h-screen bg-slate-50 p-6 flex items-center justify-center">
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-teal-900 shadow-2xs">
        Memuat data Bank Data Kantor...
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DashboardLoader />
    </Suspense>
  );
}
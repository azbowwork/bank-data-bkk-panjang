import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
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
import { hasPermission, normalizeRole } from "@/lib/rbac";
import { BankDataDashboard } from "@/components/bank-data-dashboard";

async function DashboardLoader() {
  await connection();

  const session = await auth();
  if (!session?.user?.email) {
    redirect("/login");
  }

  const role = normalizeRole(session.user.role);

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
    hasPermission(role, "manage_shares")
      ? db.select().from(externalShares)
      : Promise.resolve([]),
    hasPermission(role, "manage_users")
      ? db.select().from(users)
      : Promise.resolve([]),
    hasPermission(role, "view_audit_logs")
      ? db.select().from(activityLogs)
      : Promise.resolve([]),
  ]);

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <BankDataDashboard
      currentUser={{
        id: session.user.id || session.user.email,
        name: session.user.name || session.user.email,
        email: session.user.email,
        role,
      }}
      initialFolders={folderRows}
      initialDocuments={docRows.map((d) => ({
        ...d,
        deleteRequested: Boolean(d.deleteRequested),
      }))}
      initialFolderLinks={folderLinkRows}
      initialAssessments={assessmentRows}
      initialLinks={linkRows}
      initialUsers={userRows}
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
import { NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { folders, users } from "@/db/schema";

// GET /api/folders
// Mengambil seluruh daftar folder dari database Turso (bisa difilter opsional lewat query ?category=master_data|penilaian).
export async function GET(req: NextRequest) {
  const session = await auth();

  // Guard: pengguna harus sudah login agar bisa melihat daftar folder internal
  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  const categoryParam = req.nextUrl.searchParams.get("category")?.trim();

  const email = session.user.email.trim().toLowerCase();
  const userRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const dbUser = userRows[0];
  const sessionRole = String((session.user as { activeRole?: string; role?: string }).activeRole ?? (session.user as { role?: string }).role ?? "").toLowerCase();
  const dbRole = String(dbUser?.role ?? "").toLowerCase();
  const effectiveRole = sessionRole || dbRole;
  const isAdmin = effectiveRole === "admin" || effectiveRole === "superadmin" || dbRole === "admin" || dbRole === "superadmin";
  const isAuditor = effectiveRole === "auditor" || dbRole === "auditor";
  const isKatim = effectiveRole === "katim" || dbRole === "katim";
  const hasCrossTeam = dbUser?.crossTeamAccess === 1;
  const normalizeTimker = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const m = raw.match(/timker\s*([1-6])/i);
    return m ? `timker ${m[1]}` : null;
  };
  const myTimker = normalizeTimker(dbUser?.timker);

  const filterLocked = (rows: typeof allFolders, tree: typeof allFolders) => {
    if (isAdmin || isAuditor || hasCrossTeam) return rows;
    const folderById = new Map(tree.map((f) => [f.id, f]));
    const blocked = new Set<string>();
    for (const f of tree) if (f.isLocked === 1) blocked.add(f.id);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of tree) {
        if (!blocked.has(f.id) && f.parentId && blocked.has(f.parentId)) {
          blocked.add(f.id);
          changed = true;
        }
      }
    }
    const canViewBranch = (folderId: string): boolean => {
      if (!isKatim || !myTimker) return false;
      const visited = new Set<string>();
      let curId: string | null | undefined = folderId;
      const parts: string[] = [];
      while (curId && !visited.has(curId)) {
        visited.add(curId);
        const f = folderById.get(curId);
        if (!f) break;
        parts.push(f.name ?? "");
        curId = f.parentId ?? null;
      }
      return normalizeTimker(parts.join(" ")) === myTimker;
    };
    return rows.filter((f) => !blocked.has(f.id) || canViewBranch(f.id));
  };
  const allFolders = await db
    .select()
    .from(folders)
    .orderBy(asc(folders.category), asc(folders.name));


  if (categoryParam === "master_data" || categoryParam === "penilaian") {
    const filtered = allFolders.filter((f) => f.category === categoryParam);

    return NextResponse.json({ folders: filterLocked(filtered, allFolders) });
  }


  return NextResponse.json({ folders: filterLocked(allFolders, allFolders) });


}

// POST /api/folders
// Pembuatan folder baru dari aplikasi dinonaktifkan agar folder dibuat langsung di Google Drive lalu disinkronkan.
export async function POST() {
  const session = await auth();

  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  return NextResponse.json(
    {
      error:
        "Pembuatan folder dari aplikasi dinonaktifkan. Silakan buat folder langsung di Google Drive lalu gunakan Sinkronisasi Folder.",
    },
    { status: 403 }
  );
}

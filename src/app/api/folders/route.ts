import { NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { folders } from "@/db/schema";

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

  if (categoryParam === "master_data" || categoryParam === "penilaian") {
    const filtered = await db
      .select()
      .from(folders)
      .where(eq(folders.category, categoryParam))
      .orderBy(asc(folders.name));

    return NextResponse.json({ folders: filtered });
  }

  const allFolders = await db
    .select()
    .from(folders)
    .orderBy(asc(folders.category), asc(folders.name));

  return NextResponse.json({ folders: allFolders });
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

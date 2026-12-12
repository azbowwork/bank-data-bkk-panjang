import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { folders } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { createDriveFolder } from "@/lib/google-drive";
import { recordAuditLog } from "@/lib/audit";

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
  } else {
    const allFolders = await db
      .select()
      .from(folders)
      .orderBy(asc(folders.category), asc(folders.name));

    return NextResponse.json({ folders: allFolders });
  }
}

// POST /api/folders
// Membuat folder/subfolder di database Turso sekaligus membuat folder padanannya di Google Drive (khusus admin).
export async function POST(req: NextRequest) {
  const session = await auth();

  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  // Guard 1: hanya `admin` yang diizinkan mengelola/membuat folder
  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Akses ditolak: pembuatan folder hanya diizinkan untuk role admin." },
      { status: 403 }
    );
  }

  // Guard 2: pastikan izin `manage_folders` aktif pada konfigurasi RBAC
  const perm = assertPermission(session.user.role, "manage_folders");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const body = await req.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const category =
    typeof body?.category === "string" ? body.category.trim() : "";
  const parentId =
    typeof body?.parentId === "string" && body.parentId.trim().length > 0
      ? body.parentId.trim()
      : null;
  const isLocked =
    body?.isLocked === true || body?.isLocked === 1 || body?.isLocked === "1"
      ? 1
      : 0;

  if (!name) {
    return NextResponse.json(
      { error: "Nama folder wajib diisi." },
      { status: 400 }
    );
  }

  if (category !== "master_data" && category !== "penilaian") {
    return NextResponse.json(
      { error: "Kategori folder harus 'master_data' atau 'penilaian'." },
      { status: 400 }
    );
  }

  let driveParentFolderId: string | null = null;
  let inheritedLocked = isLocked;

  if (parentId) {
    const parentRows = await db
      .select()
      .from(folders)
      .where(eq(folders.id, parentId))
      .limit(1);

    const parentFolder = parentRows[0];

    if (!parentFolder) {
      return NextResponse.json(
        { error: "Folder induk (parentId) tidak ditemukan." },
        { status: 404 }
      );
    }

    driveParentFolderId = parentFolder.googleDriveFolderId;
    // Jika folder induk terkunci, subfolder baru otomatis ikut terkunci kecuali dibuka manual
    if (parentFolder.isLocked === 1) {
      inheritedLocked = 1;
    }
  }

  let driveResult: { id: string; webViewLink: string | null };
  try {
    driveResult = await createDriveFolder({
      name,
      parentFolderId: driveParentFolderId,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal membuat folder di Google Drive.";
    return NextResponse.json(
      { error: `Google Drive Error: ${message}` },
      { status: 502 }
    );
  }

  const newFolderId = crypto.randomUUID();
  const now = new Date().toISOString();
  const createdById = session.user.id || session.user.email;

  await db.insert(folders).values({
    id: newFolderId,
    name,
    category,
    parentId,
    googleDriveFolderId: driveResult.id,
    isLocked: inheritedLocked,
    createdBy: createdById,
    createdAt: now,
  });

  await recordAuditLog({
    actorId: session.user.id || null,
    actorEmail: session.user.email,
    action: "CREATE_FOLDER",
    entityType: "folder",
    entityId: newFolderId,
    details: `Membuat folder '${name}' (category=${category}, locked=${inheritedLocked}, driveId=${driveResult.id}).`,
  });

  return NextResponse.json(
    {
      message: "Folder berhasil dibuat di database dan Google Drive.",
      folder: {
        id: newFolderId,
        name,
        category,
        parentId,
        googleDriveFolderId: driveResult.id,
        googleDriveViewLink: driveResult.webViewLink,
        isLocked: inheritedLocked,
        createdBy: createdById,
        createdAt: now,
      },
    },
    { status: 201 }
  );
}

// PATCH /api/folders
// Mengubah status folder terkunci (`isLocked`: 0 atau 1) di database Turso (khusus admin).
export async function PATCH(req: NextRequest) {
  const session = await auth();

  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Akses ditolak: pengaturan kunci folder hanya diizinkan untuk role admin." },
      { status: 403 }
    );
  }

  const perm = assertPermission(session.user.role, "manage_folders");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const body = await req.json().catch(() => null);
  const folderId =
    typeof body?.folderId === "string" ? body.folderId.trim() : "";

  if (!folderId) {
    return NextResponse.json(
      { error: "folderId wajib diisi." },
      { status: 400 }
    );
  }

  if (body?.isLocked === undefined) {
    return NextResponse.json(
      { error: "isLocked wajib disertakan (0 atau 1 / boolean)." },
      { status: 400 }
    );
  }

  const nextLocked =
    body.isLocked === true || body.isLocked === 1 || body.isLocked === "1"
      ? 1
      : 0;

  const existingRows = await db
    .select()
    .from(folders)
    .where(eq(folders.id, folderId))
    .limit(1);

  const existingFolder = existingRows[0];
  if (!existingFolder) {
    return NextResponse.json(
      { error: "Folder tidak ditemukan di database." },
      { status: 404 }
    );
  }

  await db
    .update(folders)
    .set({ isLocked: nextLocked })
    .where(eq(folders.id, folderId));

  await recordAuditLog({
    actorId: session.user.id || null,
    actorEmail: session.user.email,
    action: nextLocked === 1 ? "LOCK_FOLDER" : "UNLOCK_FOLDER",
    entityType: "folder",
    entityId: folderId,
    details: `${nextLocked === 1 ? "Mengunci" : "Membuka kunci"} folder '${existingFolder.name}' (driveId=${existingFolder.googleDriveFolderId}).`,
  });

  return NextResponse.json({
    message:
      nextLocked === 1
        ? `Folder '${existingFolder.name}' berhasil dikunci.`
        : `Kunci folder '${existingFolder.name}' berhasil dibuka.`,
    folder: {
      ...existingFolder,
      isLocked: nextLocked,
    },
  });
}
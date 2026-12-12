import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, externalShares, folders } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// GET /api/shares
// Mengambil seluruh daftar tautan berbagi eksternal yang tercatat di tabel `external_shares`.
export async function GET(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(session.user.role, "manage_shares");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const rows = await db
      .select()
      .from(externalShares)
      .orderBy(desc(externalShares.createdAt));

    const shares = rows.map((row) => {
      const sharePath = `/share/${row.shareToken}`;
      return {
        ...row,
        sharePath,
        shareUrl: `${req.nextUrl.origin}${sharePath}`,
      };
    });

    return NextResponse.json({ shares });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal memuat daftar tautan berbagi.",
      },
      { status: 500 }
    );
  }
}

// POST /api/shares
// Membuat tautan berbagi akses terbatas baru untuk target `document` atau `folder`.
export async function POST(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(session.user.role, "manage_shares");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const body = await req.json().catch(() => null);
    const targetType =
      typeof body?.targetType === "string"
        ? body.targetType.trim().toLowerCase()
        : "";
    const targetId =
      typeof body?.targetId === "string" ? body.targetId.trim() : "";
    const rawExpiresAt =
      typeof body?.expiresAt === "string" && body.expiresAt.trim().length > 0
        ? body.expiresAt.trim()
        : null;

    if (targetType !== "document" && targetType !== "folder") {
      return NextResponse.json(
        { error: "targetType harus bernilai 'document' atau 'folder'." },
        { status: 400 }
      );
    }

    if (!targetId) {
      return NextResponse.json(
        { error: "targetId wajib diisi." },
        { status: 400 }
      );
    }

    let normalizedExpiresAt: string | null = null;
    if (rawExpiresAt) {
      const parsedDate = new Date(rawExpiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        return NextResponse.json(
          { error: "Format tanggal expiresAt tidak valid." },
          { status: 400 }
        );
      }
      normalizedExpiresAt = parsedDate.toISOString();
    }

    if (targetType === "document") {
      const docRows = await db
        .select({
          id: documents.id,
          title: documents.title,
          isArchived: documents.isArchived,
        })
        .from(documents)
        .where(eq(documents.id, targetId))
        .limit(1);

      if (docRows.length === 0) {
        return NextResponse.json(
          { error: "Dokumen target tidak ditemukan." },
          { status: 404 }
        );
      }

      if (docRows[0].isArchived === 1) {
        return NextResponse.json(
          { error: "Dokumen target sudah diarsipkan dan tidak dapat dibagikan." },
          { status: 400 }
        );
      }
    } else {
      const folderRows = await db
        .select({ id: folders.id, name: folders.name })
        .from(folders)
        .where(eq(folders.id, targetId))
        .limit(1);

      if (folderRows.length === 0) {
        return NextResponse.json(
          { error: "Folder target tidak ditemukan." },
          { status: 404 }
        );
      }
    }

    const shareId = crypto.randomUUID();
    const shareToken = crypto.randomBytes(24).toString("hex");
    const now = new Date().toISOString();
    const createdById = session.user.id || session.user.email;

    await db.insert(externalShares).values({
      id: shareId,
      targetType,
      targetId,
      shareToken,
      expiresAt: normalizedExpiresAt,
      isRevoked: 0,
      createdBy: createdById,
      createdAt: now,
    });

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "CREATE_SHARE_LINK",
      entityType: targetType,
      entityId: targetId,
      details: `Membuat share link (${shareId}) untuk ${targetType} '${targetId}'${
        normalizedExpiresAt
          ? `, berlaku sampai ${normalizedExpiresAt}`
          : ", tanpa batas waktu"
      }.`,
    });

    const sharePath = `/share/${shareToken}`;
    const shareUrl = `${req.nextUrl.origin}${sharePath}`;

    return NextResponse.json(
      {
        message: "Tautan berbagi terbatas berhasil dibuat.",
        share: {
          id: shareId,
          targetType,
          targetId,
          shareToken,
          sharePath,
          shareUrl,
          expiresAt: normalizedExpiresAt,
          isRevoked: 0,
          createdBy: createdById,
          createdAt: now,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Gagal membuat tautan berbagi.",
      },
      { status: 500 }
    );
  }
}
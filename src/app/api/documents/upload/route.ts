import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { documents, folders } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";
import { uploadFileToDrive } from "@/lib/google-drive";
import { recordAuditLog } from "@/lib/audit";

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const session = await auth();

  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  const perm = assertPermission(session.user.role, "upload_document");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json(
      { error: "Format request harus berupa multipart/form-data." },
      { status: 400 }
    );
  }

  const fileEntry = formData.get("file");
  const folderId =
    typeof formData.get("folderId") === "string"
      ? String(formData.get("folderId")).trim()
      : "";
  const rawTitle =
    typeof formData.get("title") === "string"
      ? String(formData.get("title")).trim()
      : "";
  const rawCreatedByLabel =
    typeof formData.get("createdByLabel") === "string"
      ? String(formData.get("createdByLabel")).trim()
      : "";
  const allowDuplicate = formData.get("allowDuplicate") === "1";
  const replaceTargetDocId =
    typeof formData.get("replaceTargetDocId") === "string"
      ? String(formData.get("replaceTargetDocId")).trim()
      : "";

  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "File dokumen wajib disertakan pada field 'file'." },
      { status: 400 }
    );
  }

  if (!folderId) {
    return NextResponse.json(
      { error: "Folder tujuan (folderId) wajib dipilih." },
      { status: 400 }
    );
  }

  if (fileEntry.size <= 0) {
    return NextResponse.json(
      { error: "File yang diunggah kosong (0 byte)." },
      { status: 400 }
    );
  }

  if (fileEntry.size > MAX_FILE_SIZE_BYTES) {
    return NextResponse.json(
      { error: "Ukuran file melebihi batas maksimum 25 MB." },
      { status: 400 }
    );
  }

  const folderRows = await db
    .select()
    .from(folders)
    .where(eq(folders.id, folderId))
    .limit(1);

  const targetFolder = folderRows[0];

  if (!targetFolder) {
    return NextResponse.json(
      { error: "Folder tujuan tidak ditemukan di database." },
      { status: 404 }
    );
  }

  if (!targetFolder.googleDriveFolderId?.trim()) {
    return NextResponse.json(
      {
        error:
          "Folder tujuan belum terhubung ke Google Drive (googleDriveFolderId kosong). Silakan sinkronkan folder terlebih dahulu.",
      },
      { status: 400 }
    );
  }

  try {
    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const cleanFileName = fileEntry.name.trim() || "dokumen";
    const mimeType = fileEntry.type?.trim() || "application/octet-stream";
    const fileSha256 = crypto
      .createHash("sha256")
      .update(buffer)
      .digest("hex");

    if (!allowDuplicate && !replaceTargetDocId) {
      const existingDocs = await db
        .select({
          id: documents.id,
          title: documents.title,
          fileName: documents.fileName,
          fileSizeBytes: documents.fileSizeBytes,
          googleDriveViewLink: documents.googleDriveViewLink,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(
          and(
            eq(documents.folderId, targetFolder.id),
            eq(documents.fileName, cleanFileName),
            eq(documents.fileSizeBytes, fileEntry.size),
            eq(documents.isArchived, 0)
          )
        )
        .limit(1);

      const duplicateDoc = existingDocs[0];
      if (duplicateDoc) {
        return NextResponse.json(
          {
            code: "DUPLICATE_DOCUMENT",
            error: `Dokumen serupa sudah ada di folder '${targetFolder.name}' (${duplicateDoc.fileName}, ${duplicateDoc.fileSizeBytes} byte).`,
            duplicateOf: duplicateDoc,
            sha256: fileSha256,
          },
          { status: 409 }
        );
      }
    }

    const driveUpload = await uploadFileToDrive({
      fileName: cleanFileName,
      mimeType,
      buffer,
      folderId: targetFolder.googleDriveFolderId,
    });

    const newDocId = crypto.randomUUID();
    const now = new Date().toISOString();
    const uploadedById = session.user.id || session.user.email;
    const createdByLabel =
      rawCreatedByLabel || session.user.name?.trim() || session.user.email;
    const finalTitle =
      rawTitle || cleanFileName.replace(/\.[^/.]+$/, "") || cleanFileName;

    await db.insert(documents).values({
      id: newDocId,
      title: finalTitle,
      fileName: cleanFileName,
      mimeType,
      fileSizeBytes: fileEntry.size,
      googleDriveFileId: driveUpload.id,
      googleDriveViewLink: driveUpload.webViewLink,
      folderId: targetFolder.id,
      uploadedBy: uploadedById,
      createdByLabel,
      verificationStatus: "menunggu",
      verificationNotes: null,
      verifiedBy: null,
      verifiedAt: null,
      isArchived: 0,
      createdAt: now,
      updatedAt: now,
    });

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "UPLOAD_DOCUMENT",
      entityType: "document",
      entityId: newDocId,
      details: `Mengunggah '${finalTitle}' (${cleanFileName}, sha256=${fileSha256.slice(0, 12)}) ke folder '${targetFolder.name}' (driveFileId=${driveUpload.id}).`,
    });

    return NextResponse.json(
      {
        message:
          "Dokumen berhasil diunggah ke Google Drive dan tercatat di database.",
        sha256: fileSha256,
        document: {
          id: newDocId,
          title: finalTitle,
          fileName: cleanFileName,
          mimeType,
          fileSizeBytes: fileEntry.size,
          googleDriveFileId: driveUpload.id,
          googleDriveViewLink: driveUpload.webViewLink,
          folderId: targetFolder.id,
          uploadedBy: uploadedById,
          createdByLabel,
          verificationStatus: "menunggu",
          createdAt: now,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    const gaxiosMessage =
      typeof err === "object" &&
      err !== null &&
      "response" in err &&
      typeof (err as { response?: { data?: { error?: { message?: string } } } })
        .response?.data?.error?.message === "string"
        ? (err as { response: { data: { error: { message: string } } } }).response
            .data.error.message
        : null;

    const detail =
      gaxiosMessage ||
      (err instanceof Error
        ? err.message
        : "Kesalahan internal saat mengunggah dokumen.");

    console.error("[POST /api/documents/upload] Error:", detail, err);

    return NextResponse.json(
      {
        error: "Gagal mengunggah dokumen.",
        detail,
      },
      { status: 500 }
    );
  }
}

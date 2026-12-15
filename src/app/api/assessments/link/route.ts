import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  assessmentItems,
  documentAssessmentLinks,
  documents,
  folders,
} from "@/db/schema";
import { listDriveFolders } from "@/lib/google-drive";
import { assertPermission } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

export interface LinkedDocPayload {
  linkId: string;
  documentId: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  googleDriveFileId: string;
  googleDriveViewLink: string | null;
  verificationStatus: string;
  linkedBy: string;
  linkedAt: string;
}

export interface DriveSubfolderNode {
  id: string;
  name: string;
  parentId: string | null;
  webViewLink: string | null;
  linkedDocuments: LinkedDocPayload[];
  children: DriveSubfolderNode[];
}

type AppRole =
  | "pegawai"
  | "admin"
  | "katim"
  | "arsiparis"
  | "verifikator"
  | "auditor";

type RoleInput = string | AppRole | (string | AppRole)[] | null | undefined;

interface SessionUser {
  id?: string | null;
  email?: string | null;
  role?: RoleInput;
  roles?: RoleInput;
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

function getSessionRoles(
  session: ActiveSession | null
): Parameters<typeof assertPermission>[0] {
  if (!session?.user) return undefined;
  const raw = session.user.roles ?? session.user.role;
  if (!raw) return undefined;

  const list = Array.isArray(raw) ? raw : [raw];
  const validRoles: AppRole[] = [];

  for (const entry of list) {
    if (typeof entry !== "string") continue;
    const normalized = entry.trim().toLowerCase() as AppRole;
    if (
      normalized === "pegawai" ||
      normalized === "admin" ||
      normalized === "katim" ||
      normalized === "arsiparis" ||
      normalized === "verifikator" ||
      normalized === "auditor"
    ) {
      validRoles.push(normalized);
    }
  }

  return validRoles.length > 0 ? validRoles : undefined;
}

// GET /api/assessments/link
export async function GET(req: NextRequest) {
  try {
    const session = await resolveSession();
    if (!session?.user?.email) {
      return NextResponse.json(
        { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const perm = assertPermission(getSessionRoles(session), "link_assessment");
    if (!perm.ok) {
      return NextResponse.json({ error: perm.message }, { status: perm.status });
    }

    const subfolderParam = (req.nextUrl.searchParams.get("subfolder") ?? "")
      .trim()
      .toLowerCase();

    const [driveFolders, dbFolders, items, links, docs] = await Promise.all([
      listDriveFolders(process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || undefined).catch(
        () => []
      ),
      db.select().from(folders),
      db.select().from(assessmentItems).orderBy(asc(assessmentItems.code)),
      db
        .select()
        .from(documentAssessmentLinks)
        .orderBy(desc(documentAssessmentLinks.linkedAt)),
      db.select().from(documents),
    ]);

    const docById = new Map(docs.map((d) => [d.id, d]));
    const dbFolderById = new Map(dbFolders.map((f) => [f.id, f]));
    const itemById = new Map(items.map((i) => [i.id, i]));

    // Petakan dokumen tertaut berdasarkan googleDriveFolderId maupun folderId/assessmentItem
    const docsByDriveFolderId = new Map<string, LinkedDocPayload[]>();

    for (const link of links) {
      const doc = docById.get(link.documentId);
      if (!doc) continue;

      const payload: LinkedDocPayload = {
        linkId: link.id,
        documentId: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSizeBytes: doc.fileSizeBytes,
        googleDriveFileId: doc.googleDriveFileId,
        googleDriveViewLink: doc.googleDriveViewLink,
        verificationStatus: doc.verificationStatus,
        linkedBy: link.linkedBy,
        linkedAt: link.linkedAt,
      };

      const targetKeys = new Set<string>();
      if (doc.folderId) {
        targetKeys.add(doc.folderId);
        const mappedFolder = dbFolderById.get(doc.folderId);
        if (mappedFolder?.googleDriveFolderId) {
          targetKeys.add(mappedFolder.googleDriveFolderId);
        }
      }

      const assessItem = itemById.get(link.assessmentItemId);
      if (assessItem) {
        const matchedDriveByName = driveFolders.find(
          (df) =>
            df.name.toLowerCase() === assessItem.code.toLowerCase() ||
            df.name.toLowerCase() === assessItem.category.toLowerCase()
        );
        if (matchedDriveByName) {
          targetKeys.add(matchedDriveByName.id);
        }
      }

      for (const key of targetKeys) {
        const current = docsByDriveFolderId.get(key) ?? [];
        if (!current.some((x) => x.linkId === payload.linkId)) {
          current.push(payload);
          docsByDriveFolderId.set(key, current);
        }
      }
    }

    // Cari folder "PENILAIAN" di Google Drive
    const penilaianRoot =
      driveFolders.find((f) => f.name.trim().toUpperCase() === "PENILAIAN") ??
      null;

    const topLevelSubfolders = penilaianRoot
      ? driveFolders
          .filter((f) => f.parentId === penilaianRoot.id)
          .sort((a, b) => a.name.localeCompare(b.name, "id"))
      : [];

    const childrenByParent = new Map<string, typeof driveFolders>();
    for (const f of driveFolders) {
      if (!f.parentId) continue;
      const list = childrenByParent.get(f.parentId) ?? [];
      list.push(f);
      childrenByParent.set(f.parentId, list);
    }

    const buildTree = (folderId: string): DriveSubfolderNode[] => {
      const directChildren = (childrenByParent.get(folderId) ?? []).sort(
        (a, b) => a.name.localeCompare(b.name, "id")
      );
      return directChildren.map((child) => ({
        id: child.id,
        name: child.name,
        parentId: child.parentId,
        webViewLink: child.webViewLink,
        linkedDocuments: docsByDriveFolderId.get(child.id) ?? [],
        children: buildTree(child.id),
      }));
    };

    const availableSubfolders = topLevelSubfolders.map((f) => f.name);

    const selectedTopFolder = subfolderParam
      ? topLevelSubfolders.find(
          (f) => f.name.trim().toLowerCase() === subfolderParam
        ) ?? null
      : null;

    const tree: DriveSubfolderNode[] = selectedTopFolder
      ? [
          {
            id: selectedTopFolder.id,
            name: selectedTopFolder.name,
            parentId: selectedTopFolder.parentId,
            webViewLink: selectedTopFolder.webViewLink,
            linkedDocuments: docsByDriveFolderId.get(selectedTopFolder.id) ?? [],
            children: buildTree(selectedTopFolder.id),
          },
        ]
      : [];

    return NextResponse.json({
      hasPenilaianFolder: Boolean(penilaianRoot),
      subfolders: availableSubfolders,
      tree,
    });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Gagal memuat struktur subfolder penilaian.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// POST /api/assessments/link
export async function POST(req: NextRequest) {
  const session = await resolveSession();

  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  const perm = assertPermission(getSessionRoles(session), "link_assessment");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const body = await req.json().catch(() => null);
  const documentId =
    typeof body?.documentId === "string" ? body.documentId.trim() : "";

  const rawIds: unknown[] = Array.isArray(body?.assessmentItemIds)
    ? body.assessmentItemIds
    : typeof body?.assessmentItemId === "string"
      ? [body.assessmentItemId]
      : [];

  const targetItemIds = Array.from(
    new Set(
      rawIds
        .filter((val): val is string => typeof val === "string")
        .map((val) => val.trim())
        .filter((val) => val.length > 0)
    )
  );

  if (!documentId) {
    return NextResponse.json(
      { error: "documentId wajib diisi." },
      { status: 400 }
    );
  }

  if (targetItemIds.length === 0) {
    return NextResponse.json(
      { error: "Minimal satu item penilaian (assessmentItemIds) wajib dipilih." },
      { status: 400 }
    );
  }

  const docRows = await db
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);

  const doc = docRows[0];
  if (!doc) {
    return NextResponse.json(
      { error: "Dokumen dengan documentId tersebut tidak ditemukan." },
      { status: 404 }
    );
  }

  const validItems = await db
    .select({
      id: assessmentItems.id,
      code: assessmentItems.code,
      title: assessmentItems.title,
    })
    .from(assessmentItems)
    .where(inArray(assessmentItems.id, targetItemIds));

  const validItemIdSet = new Set(validItems.map((item) => item.id));
  const missingItemIds = targetItemIds.filter((id) => !validItemIdSet.has(id));

  if (missingItemIds.length > 0) {
    return NextResponse.json(
      {
        error: "Beberapa item penilaian tidak ditemukan di database.",
        missingItemIds,
      },
      { status: 404 }
    );
  }

  const existingLinks = await db
    .select({ assessmentItemId: documentAssessmentLinks.assessmentItemId })
    .from(documentAssessmentLinks)
    .where(
      and(
        eq(documentAssessmentLinks.documentId, documentId),
        inArray(documentAssessmentLinks.assessmentItemId, targetItemIds)
      )
    );

  const alreadyLinkedSet = new Set(
    existingLinks.map((row) => row.assessmentItemId)
  );

  const itemsToLink = targetItemIds.filter((id) => !alreadyLinkedSet.has(id));
  const linkedById = session.user.id || session.user.email;
  const now = new Date().toISOString();

  if (itemsToLink.length > 0) {
    const newLinkRows = itemsToLink.map((itemId) => ({
      id: crypto.randomUUID(),
      documentId,
      assessmentItemId: itemId,
      linkedBy: linkedById,
      linkedAt: now,
    }));

    await db.insert(documentAssessmentLinks).values(newLinkRows);

    await recordAuditLog({
      actorId: session.user.id || null,
      actorEmail: session.user.email,
      action: "LINK_ASSESSMENT_ITEMS",
      entityType: "document",
      entityId: documentId,
      details: `Menautkan dokumen '${doc.title}' ke ${itemsToLink.length} item penilaian (${itemsToLink.join(", ")}).`,
    });
  }

  return NextResponse.json(
    {
      message:
        itemsToLink.length > 0
          ? `Berhasil menautkan dokumen ke ${itemsToLink.length} item penilaian baru tanpa duplikasi file.`
          : "Dokumen sudah tertaut ke seluruh item penilaian yang dipilih.",
      documentId,
      newlyLinkedItemIds: itemsToLink,
      alreadyLinkedItemIds: Array.from(alreadyLinkedSet),
    },
    { status: 201 }
  );
}

export async function DELETE(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim() || "";
    const all = url.searchParams.get("all") === "true";

    if (!all && !id) {
      return NextResponse.json(
        { error: "Parameter id atau all=true wajib disertakan." },
        { status: 400 }
      );
    }

    const delegate = (db as unknown as Record<string, {
      deleteMany?: (args?: unknown) => Promise<{ count: number }>;
      delete?: (args: unknown) => Promise<unknown>;
    }>).assessmentLink;

    if (!delegate) {
      return NextResponse.json(
        { error: "Model database tautan (assessmentLink) tidak ditemukan pada route ini." },
        { status: 500 }
      );
    }

    if (all) {
      const res = delegate.deleteMany ? await delegate.deleteMany({}) : { count: 0 };
      return NextResponse.json({
        ok: true,
        deletedAll: true,
        deletedCount: res.count ?? 0,
      });
    }

    if (delegate.delete) {
      await delegate.delete({ where: { id } });
    } else if (delegate.deleteMany) {
      await delegate.deleteMany({ where: { id } });
    }

    return NextResponse.json({
      ok: true,
      deletedId: id,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Gagal menghapus tautan.",
      },
      { status: 500 }
    );
  }
}
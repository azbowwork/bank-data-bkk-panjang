"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  APP_ROLES,
  TIMKER_OPTIONS,
  canAccessAllTimkers,
  hasPermission,
  normalizeTimker,
  type AppRole,
  type UserRole,
  canVerifyDocumentInTimker,
} from "@/lib/rbac";
import { ActiveRoleSwitcher } from "@/components/active-role-switcher";
import { RegisterExportPanel } from "@/components/register-export-panel";
import {
  OperationPopup,
  type OperationCategory,
  type OperationNotice,
  type OperationVariant,
} from "@/components/operation-popup";

export type VerificationStatus = "MENUNGGU" | "VERIFIED" | "REVISION" | "REJECTED";

export interface FolderItem {
  id: string;
  name: string;
  category: string;
  parentId: string | null;
  googleDriveFolderId: string;
  isLocked?: number;
  isArchived?: number;
  archivedAt?: string | null;
  archivedBy?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  googleDriveFileId: string;
  googleDriveViewLink: string | null;
  folderId: string;
  uploadedBy: string;
  uploadedByEmail?: string | null;
  createdByLabel: string;
  assignedVerifiers?: string[];
  timkerCode?: string | null;
  verificationStatus: string;
  verificationNotes: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  isShortcut?: boolean;
  targetDocumentId?: string | null;
  isArchived: number;
  archivedAt?: string | null;
  archivedBy?: string | null;
  createdAt: string;
  deleteRequested?: boolean;
  deleteRequestedBy?: string | null;
  deleteRequestedAt?: string | null;
  googleDriveShortcutId?: string | null;
  assessmentId?: string | null;
}

export interface ResolvedDocumentItem extends DocumentItem {
  effectiveStatus: string;
  effectiveSizeBytes: number;
  effectiveNotes: string | null;
  isDuplicateCopy: boolean;
}

export interface FolderLinkItem {
  id: string;
  documentId: string;
  targetFolderId: string;
  googleDriveShortcutId?: string | null;
  linkedBy: string;
  linkedAt: string;
}

export interface AssessmentItem {
  id: string;
  code: string;
  title: string;
  category: string;
  component?: string;
  subComponent?: string;
  maxScore: number;
  currentScore: number | null;
  assessmentStatus: string;
  evaluatorNotes: string | null;
  evaluatedBy: string | null;
  evaluatedAt: string | null;
}

export interface AssessmentLinkItem {
  id: string;
  documentId: string;
  assessmentItemId: string;
  linkedBy: string;
  linkedAt: string;
}

export interface WhitelistUserItem {
  id: string;
  email: string;
  name: string;
  role: string;
  rolesJson?: string | null;
  timker?: string | null;
  crossTeamAccess?: number | boolean | null;
  effectiveCrossTeamAccess?: boolean;
  isActive: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ExternalShareItem {
  id: string;
  targetType: string;
  targetId: string;
  shareToken: string;
  expiresAt: string | null;
  isRevoked: number;
  createdBy: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  actorId: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string | null;
  createdAt: string;
}

export interface EvaluatorAlertItem {
  id: string;
  documentTitle: string;
  targetLabel: string;
  eventType: "delete_requested" | "deleted" | "unlinked";
  message: string;
  createdAt: string;
  read: boolean;
}

interface DashboardProps {
  currentUser: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    roles?: AppRole[];
    activeRole?: AppRole;
    timker?: string | null;
    crossTeamAccess?: number | boolean | null;
  };
  initialFolders: FolderItem[];
  initialDocuments: DocumentItem[];
  initialFolderLinks?: FolderLinkItem[];
  initialAssessments: AssessmentItem[];
  initialLinks: AssessmentLinkItem[];
  initialUsers: WhitelistUserItem[];
  initialShares: ExternalShareItem[];
  initialAuditLogs: AuditLogItem[];
  onSignOut: () => Promise<void>;
}

type ActiveTab =
  | "documents"
  | "folder_explorer"
  | "register"
  | "locked_folders"
  | "archived"
  | "assessments"
  | "shares"
  | "users"
  | "audit";

interface FolderOption {
  id: string;
  name: string;
  category: string;
  parentId: string | null;
  isLocked: boolean;
  depth: number;
  pathLabel: string;
}

const MAIN_PENILAIAN_CATEGORIES = [
  "COI",
  "GPG",
  "PEKPPP",
  "PIPK",
  "PPID",
  "SPIP",
  "UPG",
  "WBK",
];

const RECOMMENDED_SAFE_UPLOAD_BYTES = 4 * 1024 * 1024;

function normalizeStatusCode(status: string | null | undefined): string {
  const s = (status ?? "").trim().toLowerCase();
  if (!s || s === "menunggu" || s === "pending" || s === "unverified") {
    return "menunggu";
  }
  if (s === "verified" || s === "terverifikasi" || s === "disetujui") {
    return "verified";
  }
  if (s === "revision" || s === "revisi") return "revision";
  if (s === "rejected" || s === "ditolak") return "rejected";
  return s;
}

function isPendingVerificationStatus(status: string | null | undefined): boolean {
  return normalizeStatusCode(status) === "menunggu";
}

function isApprovedDocumentStatus(status: string | null | undefined): boolean {
  return normalizeStatusCode(status) === "verified";
}

function extractTimkerKeyFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(/timker\s*([1-6])/i);
  return match ? `timker ${match[1]}` : null;
}

function canAccessLockedFolderBranch(params: {
  folderId: string | null | undefined;
  lockedBranchIds: ReadonlySet<string>;
  folderById: ReadonlyMap<string, FolderItem>;
  isAdmin: boolean;
  isAuditor: boolean;
  currentUserCrossTeam: boolean;
  isKatim: boolean;
  currentUserTimker: string | null | undefined;
  cache?: Map<string, boolean>;
}): boolean {
  const {
    folderId,
    lockedBranchIds,
    folderById,
    isAdmin,
    isAuditor,
    currentUserCrossTeam,
    isKatim,
    currentUserTimker,
    cache,
  } = params;

  if (isAdmin || isAuditor || currentUserCrossTeam) return true;
  if (!folderId || !lockedBranchIds.has(folderId)) return true;

  const myTimker = isKatim ? extractTimkerKeyFromText(currentUserTimker) : null;
  if (!myTimker) return false;

  if (cache && cache.has(folderId)) return cache.get(folderId)!;

  const visited = new Set<string>();
  let curId: string | null | undefined = folderId;
  const names: string[] = [];
  let allowed = false;

  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const cur = folderById.get(curId);
    if (!cur) break;
    if (cur.name) names.push(cur.name);
    const directKey = extractTimkerKeyFromText(cur.name);
    if (directKey) {
      allowed = directKey === myTimker;
      break;
    }
    curId = cur.parentId ?? null;
  }

  if (!allowed && names.length > 0) {
    allowed = extractTimkerKeyFromText(names.join(" ")) === myTimker;
  }

  cache?.set(folderId, allowed);
  return allowed;
}

function parseRolesFromRowData(u: {
  role?: string | null;
  rolesJson?: string | null;
}): AppRole[] {
  const fallback =
    ((u.role ?? "pegawai").trim().toLowerCase() as AppRole) || "pegawai";
  if (!u.rolesJson) return [fallback];
  try {
    const parsed = JSON.parse(u.rolesJson);
    if (Array.isArray(parsed)) {
      const valid = parsed
        .map((r) => String(r).trim().toLowerCase())
        .filter((r): r is AppRole =>
          (APP_ROLES as readonly string[]).includes(r)
        );
      if (valid.length > 0) return Array.from(new Set(valid));
    }
  } catch {
    // Abaikan format rolesJson tidak valid
  }
  return [fallback];
}

function buildHierarchicalFolders(items: FolderItem[]): FolderOption[] {
  const byId = new Map<string, FolderItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const childrenByParent = new Map<string | null, FolderItem[]>();
  for (const item of items) {
    const validParentKey =
      item.parentId && byId.has(item.parentId) ? item.parentId : null;
    const list = childrenByParent.get(validParentKey) ?? [];
    list.push(item);
    childrenByParent.set(validParentKey, list);
  }

  const sortByName = (a: FolderItem, b: FolderItem) =>
    a.name.localeCompare(b.name, "id", { sensitivity: "base" });

  for (const list of childrenByParent.values()) {
    list.sort(sortByName);
  }

  const result: FolderOption[] = [];
  const visited = new Set<string>();

  function walk(
    parentKey: string | null,
    depth: number,
    ancestorNames: string[]
  ) {
    const kids = childrenByParent.get(parentKey) ?? [];
    for (const kid of kids) {
      if (visited.has(kid.id)) continue;
      visited.add(kid.id);
      const nextAncestors = [...ancestorNames, kid.name];
      result.push({
        id: kid.id,
        name: kid.name,
        category: kid.category,
        parentId: kid.parentId,
        isLocked: kid.isLocked === 1,
        depth,
        pathLabel: nextAncestors.join(" / "),
      });
      walk(kid.id, depth + 1, nextAncestors);
    }
  }

  walk(null, 0, []);

  for (const item of items) {
    if (!visited.has(item.id)) {
      result.push({
        id: item.id,
        name: item.name,
        category: item.category,
        parentId: item.parentId,
        isLocked: item.isLocked === 1,
        depth: 0,
        pathLabel: item.name,
      });
    }
  }

  return result;
}

function getDriveDocPreviewHref(doc: DocumentItem): string | null {
  if (doc.googleDriveFileId && doc.googleDriveFileId.trim()) {
    return `https://drive.google.com/file/d/${encodeURIComponent(doc.googleDriveFileId.trim())}/preview`;
  }
  if (doc.googleDriveViewLink && doc.googleDriveViewLink.trim()) {
    return doc.googleDriveViewLink.trim();
  }
  return null;
}

function getDriveDocFolderHref(
  doc: DocumentItem,
  folderMap: Map<string, FolderItem>
): string | null {
  const folder = folderMap.get(doc.folderId);
  return getDriveFolderUrl(folder?.googleDriveFolderId);
}

function getDriveFolderUrl(
  driveFolderId: string | null | undefined
): string | null {
  if (!driveFolderId || !driveFolderId.trim()) return null;
  return `https://drive.google.com/drive/folders/${encodeURIComponent(driveFolderId.trim())}`;
}

function getLkeShortcutPreviewHref(doc: DocumentItem): string | null {
  if (doc.googleDriveShortcutId && doc.googleDriveShortcutId.trim()) {
    return `https://drive.google.com/file/d/${encodeURIComponent(doc.googleDriveShortcutId.trim())}/preview`;
  }
  return getDriveDocPreviewHref(doc);
}

function formatCompactFolderPath(path: string): string {
  if (!path) return "";
  return path
    .replace(/^Project Bank Data\s*\/\s*MASTER DATA\s*\/\s*/i, "")
    .replace(/^Project Bank Data\s*\/\s*/i, "")
    .replace(/^MASTER DATA\s*\/\s*/i, "");
}

function resolveSourceMasterDocument(
  doc: DocumentItem,
  rawDocById?: Map<string, DocumentItem>,
  allDocs?: DocumentItem[],
  folderMap?: Map<string, FolderItem>
): DocumentItem {
  if (doc.targetDocumentId && rawDocById?.has(doc.targetDocumentId)) {
    return rawDocById.get(doc.targetDocumentId)!;
  }
  const currentFolder = folderMap?.get(doc.folderId);
  const inPenilaian =
    (currentFolder?.category ?? "").trim().toLowerCase() === "penilaian" ||
    Boolean(doc.isShortcut);
  if (inPenilaian && doc.googleDriveFileId && allDocs) {
    const candidate = allDocs.find(
      (d) =>
        d.id !== doc.id &&
        d.googleDriveFileId === doc.googleDriveFileId &&
        (folderMap?.get(d.folderId)?.category ?? "").trim().toLowerCase() !==
          "penilaian"
    );
    if (candidate) return candidate;
  }
  return doc;
}

function getActualMasterDataFolderPath(
  doc: DocumentItem,
  folderPathById: Map<string, string>,
  folderById: Map<string, FolderItem>,
  rawDocById?: Map<string, DocumentItem>,
  allDocs?: DocumentItem[]
): string {
  const sourceDoc = resolveSourceMasterDocument(
    doc,
    rawDocById,
    allDocs,
    folderById
  );
  const rawPath =
    folderPathById.get(sourceDoc.folderId) ??
    folderById.get(sourceDoc.folderId)?.name ??
    sourceDoc.folderId;
  return formatCompactFolderPath(rawPath);
}

function getDocumentTimkerBadge(
  doc: DocumentItem,
  actualFolderPath: string,
  folderMap: Map<string, FolderItem>,
  rawDocById?: Map<string, DocumentItem>,
  allDocs?: DocumentItem[]
): string | null {
  const sourceDoc = resolveSourceMasterDocument(
    doc,
    rawDocById,
    allDocs,
    folderMap
  );
  if (sourceDoc.timkerCode && sourceDoc.timkerCode.trim()) {
    const m = sourceDoc.timkerCode.match(/timker\s*([1-6])/i);
    if (m) return `Timker ${m[1]}`;
  }
  const fromPath = extractTimkerKeyFromText(actualFolderPath);
  if (fromPath) {
    const m = fromPath.match(/timker\s*([1-6])/i);
    if (m) return `Timker ${m[1]}`;
  }
  const folder = folderMap.get(sourceDoc.folderId);
  const fromFolder = extractTimkerKeyFromText(folder?.name);
  if (fromFolder) {
    const m = fromFolder.match(/timker\s*([1-6])/i);
    if (m) return `Timker ${m[1]}`;
  }
  const fromLabel = extractTimkerKeyFromText(sourceDoc.createdByLabel);
  if (fromLabel) {
    const m = fromLabel.match(/timker\s*([1-6])/i);
    if (m) return `Timker ${m[1]}`;
  }
  return null;
}

function getLkeShortcutFolderHref(
  doc: DocumentItem,
  selectedFolder: FolderItem | null | undefined,
  folderMap: Map<string, FolderItem>
): string | null {
  if (selectedFolder?.googleDriveFolderId) {
    return getDriveFolderUrl(selectedFolder.googleDriveFolderId);
  }
  if (doc.assessmentId) {
    const assessFolder = Array.from(folderMap.values()).find(
      (f) => f.id === doc.assessmentId || f.parentId === doc.assessmentId
    );
    if (assessFolder?.googleDriveFolderId) {
      return getDriveFolderUrl(assessFolder.googleDriveFolderId);
    }
  }
  return getDriveDocFolderHref(doc, folderMap);
}


function CascadingFolderSelect({
  folders,
  value,
  onChange,
  label,
  allowEmpty = false,
  emptyLabel = "-- Pilih Folder --",
  emptyStateText = "Belum ada folder tersedia.",
  accentRingClass = "focus:border-teal-600 focus:ring-teal-600/20",
}: {
  folders: FolderItem[];
  value: string;
  onChange: (nextId: string) => void;
  label: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  emptyStateText?: string;
  accentRingClass?: string;
}) {
  const folderMap = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, FolderItem[]>();
    for (const f of folders) {
      const parentKey =
        f.parentId && folderMap.has(f.parentId) ? f.parentId : null;
      const list = map.get(parentKey) ?? [];
      list.push(f);
      map.set(parentKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.name.localeCompare(b.name, "id", { sensitivity: "base" })
      );
    }
    return map;
  }, [folders, folderMap]);

  const startParentKey = useMemo<string | null>(() => {
    const topNodes = childrenByParent.get(null) ?? [];
    if (topNodes.length === 1) {
      const soleRoot = topNodes[0];
      const norm = soleRoot.name.trim().toLowerCase();
      if (norm === "project bank data" || norm === "bank data") {
        const kids = childrenByParent.get(soleRoot.id) ?? [];
        if (kids.length > 0) return soleRoot.id;
      }
    }
    return null;
  }, [childrenByParent]);

  const selectedChain = useMemo(() => {
    if (!value || !folderMap.has(value)) return [];
    const chain: string[] = [];
    const seen = new Set<string>();
    let curr: string | null = value;
    while (curr && folderMap.has(curr) && !seen.has(curr)) {
      if (curr === startParentKey) break;
      seen.add(curr);
      chain.unshift(curr);
      const nextParent: string | null = folderMap.get(curr)?.parentId ?? null;
      curr = nextParent && folderMap.has(nextParent) ? nextParent : null;
    }
    return chain;
  }, [value, folderMap, startParentKey]);

  const levels = useMemo(() => {
    const list: Array<{
      parentId: string | null;
      selectedId: string;
      options: FolderItem[];
    }> = [];

    let parentKey: string | null = startParentKey;
    let depth = 0;

    while (true) {
      const options = childrenByParent.get(parentKey) ?? [];
      if (options.length === 0) break;

      const selectedId = selectedChain[depth] ?? "";
      list.push({ parentId: parentKey, selectedId, options });

      if (!selectedId) break;
      const nextKids = childrenByParent.get(selectedId) ?? [];
      if (nextKids.length === 0) break;

      parentKey = selectedId;
      depth += 1;
    }

    return list;
  }, [childrenByParent, selectedChain, startParentKey]);

  const handleSelectLevel = (levelIdx: number, nextId: string) => {
    if (!nextId) {
      onChange(levelIdx === 0 ? "" : (selectedChain[levelIdx - 1] ?? ""));
      return;
    }
    onChange(nextId);
  };

  const pathSegments = selectedChain
    .map((id) => folderMap.get(id)?.name)
    .filter((n): n is string => Boolean(n));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        {value && allowEmpty ? (
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-[11px] font-medium text-slate-500 underline hover:text-slate-800 cursor-pointer"
          >
            Reset
          </button>
        ) : null}
      </div>

      {levels.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white/80 px-3 py-2 text-xs text-slate-500">
          {emptyStateText}
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {levels.map((lvl, idx) => (
            <div key={`${lvl.parentId ?? "root"}-${idx}`} data-folder-tree-root="true" className="space-y-1">
              <span className="block text-[11px] text-slate-500">
                {idx === 0 ? "Kategori / Folder" : `Subfolder Level ${idx + 1}`}
              </span>
              <select
                value={lvl.selectedId}
                onChange={(e) => handleSelectLevel(idx, e.target.value)}
                className={`w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:ring-2 ${accentRingClass}`}
              >
                <option value="">
                  {idx === 0 ? emptyLabel : "-- Gunakan Folder di Atas --"}
                </option>
                {lvl.options.map((opt) => {
                  const hasSub =
                    (childrenByParent.get(opt.id) ?? []).length > 0;
                  return (
                    <option key={opt.id} value={opt.id}>
                      {opt.isLocked === 1 ? "🔒 " : ""}
                      {opt.name}
                      {hasSub ? " ›" : ""}
                    </option>
                  );
                })}
              </select>
            </div>
          ))}
        </div>
      )}

      {pathSegments.length > 0 ? (
        <p className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] text-slate-600 border border-slate-200/80">
          Jalur:{" "}
          <span className="font-semibold text-slate-900">
            {pathSegments.join(" / ")}
          </span>
        </p>
      ) : null}
    </div>
  );
}

function FolderTreeBranch({
  parentId,
  childrenByParent,
  selectedFolderId,
  onSelectFolder,
  docCountByFolder,
  expandedIds,
  onToggleExpand,
  depth = 0,
  parentById,
}: {
  parentId: string | null;
  childrenByParent: Map<string | null, FolderItem[]>;
  selectedFolderId: string;
  onSelectFolder: (id: string) => void;
  docCountByFolder: Map<string, number>;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  depth?: number;
  parentById?: Map<string, string | null>;
}) {
  const kids = childrenByParent.get(parentId) ?? [];
  if (kids.length === 0) return null;

  return (
    <ul data-folder-tree-root="true" className="space-y-1">
      {kids.map((node) => {
        const isSelected = selectedFolderId === node.id;
        const count = docCountByFolder.get(node.id) ?? 0;
        const hasKids = (childrenByParent.get(node.id) ?? []).length > 0;
        const isExpanded = hasKids && expandedIds.has(node.id);

        return (
          <li key={node.id}>
            <div
              style={{ paddingLeft: `${depth * 14 + 6}px` }}
              className={`flex items-center gap-1 rounded-lg pr-2 py-1 text-xs transition ${
                isSelected
                  ? "bg-teal-700 text-white font-semibold"
                  : "hover:bg-slate-100 text-slate-800"
              }`}
            >
              {hasKids ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpand(node.id);
                  }}
                  aria-label={
                    isExpanded
                      ? `Tutup subfolder ${node.name}`
                      : `Buka subfolder ${node.name}`
                  }
                  title={isExpanded ? "Tutup subfolder (<)" : "Buka subfolder (>)"}
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold transition cursor-pointer ${
                    isSelected
                      ? "bg-white/20 text-white hover:bg-white/30"
                      : "bg-slate-200/80 text-slate-700 hover:bg-slate-300"
                  }`}
                >
                  {isExpanded ? "<" : ">"}
                </button>
              ) : (
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-[10px] opacity-40">
                  •
                </span>
              )}

              <button
                type="button"
                data-folder-id={node.id}
                onClick={() => {
                  onSelectFolder(node.id);
                }}
                onKeyDown={(e) => {
                  const visibleIds: string[] = [];
                  const collectVisible = (pKey: string | null) => {
                    const list = childrenByParent.get(pKey) ?? [];
                    for (const item of list) {
                      visibleIds.push(item.id);
                      const itemKids = childrenByParent.get(item.id) ?? [];
                      if (itemKids.length > 0 && expandedIds.has(item.id)) {
                        collectVisible(item.id);
                      }
                    }
                  };
                  collectVisible(depth === 0 ? parentId : (parentById?.get(node.id) ?? null));

                  const curIdx = visibleIds.indexOf(node.id);
                  const focusAfterRender = (targetId: string) => {
                    window.setTimeout(() => {
                      const targetEl = document.querySelector<HTMLButtonElement>(
                        `button[data-folder-id="${targetId}"]`
                      );
                      targetEl?.focus({ preventScroll: true });
                    }, 10);
                  };

                  const findAncestorId = (): string | null => {
                    const mappedParent = parentById?.get(node.id) ?? null;
                    if (mappedParent) return mappedParent;
                    if (depth > 0 && parentId) return parentId;
                    for (let i = curIdx - 1; i >= 0; i--) {
                      const candId = visibleIds[i];
                      const candKids = childrenByParent.get(candId) ?? [];
                      if (candKids.some((k) => k.id === node.id)) {
                        return candId;
                      }
                    }
                    return null;
                  };

                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    if (curIdx >= 0 && curIdx < visibleIds.length - 1) {
                      const nextId = visibleIds[curIdx + 1];
                      onSelectFolder(nextId);
                      focusAfterRender(nextId);
                    }
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    if (curIdx > 0) {
                      const prevId = visibleIds[curIdx - 1];
                      onSelectFolder(prevId);
                      focusAfterRender(prevId);
                    }
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    if (hasKids) {
                      if (!expandedIds.has(node.id)) {
                        onToggleExpand(node.id);
                        focusAfterRender(node.id);
                      } else {
                        const firstKid = (childrenByParent.get(node.id) ?? [])[0];
                        if (firstKid) {
                          onSelectFolder(firstKid.id);
                          focusAfterRender(firstKid.id);
                        }
                      }
                    }
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    if (hasKids && expandedIds.has(node.id)) {
                      onToggleExpand(node.id);
                      focusAfterRender(node.id);
                    } else {
                      const ancestorId = findAncestorId();
                      if (ancestorId) {
                        onSelectFolder(ancestorId);
                        focusAfterRender(ancestorId);
                      }
                    }
                  }
                }}
                className="flex-1 min-w-0 flex items-center justify-between gap-2 py-0.5 text-left cursor-pointer"
              >
                <span className="truncate">
                  {node.isLocked === 1 ? "🔒 " : hasKids ? "📂 " : "📄 "}
                  {node.name}
                </span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {count}
                </span>
              </button>
            </div>

            {hasKids && isExpanded ? (
              <div className="mt-0.5">
                <FolderTreeBranch
                  parentId={node.id}
                  childrenByParent={childrenByParent}
                  selectedFolderId={selectedFolderId}
                  onSelectFolder={onSelectFolder}
                  docCountByFolder={docCountByFolder}
                  expandedIds={expandedIds}
                  onToggleExpand={onToggleExpand}
                  depth={depth + 1}
                  parentById={parentById}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function BankDataDashboard({
  currentUser,
  initialFolders,
  initialDocuments,
  initialFolderLinks = [],
  initialAssessments,
  initialLinks,
  initialUsers,
  initialShares,
  initialAuditLogs,
  onSignOut,
}: DashboardProps) {
  const [folders, setFolders] = useState<FolderItem[]>(initialFolders);
  const [documents, setDocuments] = useState<DocumentItem[]>(initialDocuments);
  const [folderLinksState, setFolderLinksState] =
    useState<FolderLinkItem[]>(initialFolderLinks);
  const [openLinkLocationsDocId, setOpenLinkLocationsDocId] = useState<string | null>(null);
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);
  const [linkedFolderShortcuts, setLinkedFolderShortcuts] = useState<
    Array<{
      id: string;
      sourceFolderId: string;
      targetFolderId: string;
      name: string;
      linkedAt: string;
    }>
  >([]);
  const [assessments, setAssessments] =
    useState<AssessmentItem[]>(initialAssessments);
  const [links, setLinks] = useState<AssessmentLinkItem[]>(initialLinks);
  const [users, setUsers] = useState<WhitelistUserItem[]>(initialUsers);
  const [shares, setShares] = useState<ExternalShareItem[]>(initialShares);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(initialAuditLogs);

  const matchedSelfWhitelist = useMemo(
    () =>
      users.find(
        (u) =>
          u.email.trim().toLowerCase() === currentUser.email.trim().toLowerCase()
      ) ?? null,
    [users, currentUser.email]
  );

  const userRolesList = useMemo<AppRole[]>(() => {
    const baseRoles: AppRole[] =
      currentUser.roles && currentUser.roles.length > 0
        ? currentUser.roles
        : [currentUser.activeRole ?? currentUser.role ?? "pegawai"];

    const wlRoles = matchedSelfWhitelist
      ? parseRolesFromRowData(matchedSelfWhitelist)
      : [];

    const merged = Array.from(
      new Set<AppRole>([
        ...(currentUser.activeRole ? [currentUser.activeRole] : []),
        ...baseRoles,
        ...wlRoles,
      ])
    );
    return merged.length > 0 ? merged : ["pegawai"];
  }, [
    currentUser.roles,
    currentUser.activeRole,
    currentUser.role,
    matchedSelfWhitelist,
  ]);

  const effectiveRole: UserRole = useMemo(() => {
    if (
      currentUser.activeRole &&
      userRolesList.includes(currentUser.activeRole)
    ) {
      return currentUser.activeRole;
    }
    if (matchedSelfWhitelist?.role) {
      const wlPrimary = matchedSelfWhitelist.role.trim().toLowerCase() as AppRole;
      if (userRolesList.includes(wlPrimary)) return wlPrimary;
    }
    return userRolesList[0] ?? currentUser.role ?? "pegawai";
  }, [
    currentUser.activeRole,
    currentUser.role,
    userRolesList,
    matchedSelfWhitelist,
  ]);

  const currentUserTimker = useMemo(
    () =>
      normalizeTimker(matchedSelfWhitelist?.timker) ??
      normalizeTimker(currentUser.timker),
    [matchedSelfWhitelist?.timker, currentUser.timker]
  );

  const currentUserCrossTeam = useMemo(() => {
    const whitelistCross =
      typeof matchedSelfWhitelist?.effectiveCrossTeamAccess === "boolean"
        ? matchedSelfWhitelist.effectiveCrossTeamAccess
        : typeof matchedSelfWhitelist?.crossTeamAccess === "boolean"
          ? matchedSelfWhitelist.crossTeamAccess
          : matchedSelfWhitelist?.crossTeamAccess === 1;

    return canAccessAllTimkers({
      roles: userRolesList,
      activeRole: effectiveRole,
      crossTeamAccess: Boolean(currentUser.crossTeamAccess) || whitelistCross,
    });
  }, [
    userRolesList,
    effectiveRole,
    currentUser.crossTeamAccess,
    matchedSelfWhitelist,
  ]);

  const [activeTab, setActiveTab] = useState<ActiveTab>(
    currentUser.activeRole === "auditor" || currentUser.role === "auditor"
      ? "assessments"
      : "documents"
  );
  const [showAllDocumentsInQueue, setShowAllDocumentsInQueue] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [logoMissing, setLogoMissing] = useState(false);

  const [evaluatorAlerts, setEvaluatorAlerts] = useState<EvaluatorAlertItem[]>(
    []
  );
  const [showEvaluatorAlerts, setShowEvaluatorAlerts] = useState(false);
  const [showVerificationBellPanel, setShowVerificationBellPanel] =
    useState(false);

  const [reviewingDocId, setReviewingDocId] = useState<string | null>(null);
  const [reviewModalNotes, setReviewModalNotes] = useState<string>("");

  const [busyAction, setBusyAction] = useState(false);
  const [notices, setNotices] = useState<OperationNotice[]>([]);
  const [expandedExplorerLinkDocId, setExpandedExplorerLinkDocId] = useState<
    string | null
  >(null);

  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedArchivedFolderIds, setSelectedArchivedFolderIds] = useState<string[]>([]);
  const [confirmBulkPermanentDelete, setConfirmBulkPermanentDelete] = useState(false);
  const [bulkLinkingDocs, setBulkLinkingDocs] = useState<DocumentItem[]>([]);
  const [bulkLinkTargetFolderId, setBulkLinkTargetFolderId] =
    useState<string>("");

  const [folderLinkSourceId, setFolderLinkSourceId] = useState<string>("");
  const [folderLinkTargetId, setFolderLinkTargetId] = useState<string>("");
  const [folderLinkMode, setFolderLinkMode] = useState<
    "folder_shortcut" | "documents"
  >("folder_shortcut");
  const [folderLinkIncludeSubfolders, setFolderLinkIncludeSubfolders] =
    useState<boolean>(true);

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushNotice = useCallback(
    (
      variant: OperationVariant,
      title: string,
      message: string,
      category: OperationCategory = "general",
      durationMs?: number
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setNotices((prev) => [
        ...prev.slice(-4),
        { id, variant, title, message, category, durationMs },
      ]);
    },
    []
  );

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const verificationPanelRef = useRef<HTMLElement | null>(null);
  const evaluatorAlertsRef = useRef<HTMLElement | null>(null);
  const uploadSectionRef = useRef<HTMLElement | null>(null);
  const folderManageSectionRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeFolders = useMemo(
    () => folders.filter((f) => f.isArchived !== 1),
    [folders]
  );

  const archivedFoldersList = useMemo(
    () => folders.filter((f) => f.isArchived === 1),
    [folders]
  );

  const lockedBranchIds = useMemo(() => {
    const blocked = new Set<string>();
    for (const f of activeFolders) {
      if (f.isLocked === 1) {
        blocked.add(f.id);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of activeFolders) {
        if (!blocked.has(f.id) && f.parentId && blocked.has(f.parentId)) {
          blocked.add(f.id);
          changed = true;
        }
      }
    }
    return blocked;
  }, [activeFolders]);

  const handleCopyDocumentLink = useCallback(
    async (doc: {
      id: string;
      folderId?: string | null;
      fileName?: string | null;
      title?: string | null;
      isShortcut?: boolean;
      targetDocumentId?: string | null;
    }) => {
      if (typeof window === "undefined") return;
      const url = new URL(window.location.origin);
      const targetDocId =
        doc.isShortcut && doc.targetDocumentId ? doc.targetDocumentId : doc.id;
      if (doc.folderId) url.searchParams.set("folderId", doc.folderId);
      url.searchParams.set("docId", targetDocId);
      const linkText = url.toString();
      const label = doc.fileName || doc.title || doc.id;

      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(linkText);
          copied = true;
        }
      } catch {
        copied = false;
      }

      if (!copied) {
        window.prompt("Salin link dokumen ini:", linkText);
      }

      pushNotice(
        copied ? "success" : "info",
        "Link Dokumen Disalin",
        `Link dokumen "${label}" siap disalin.`
      );
    },
    [pushNotice]
  );
  const [searchKeyword, setSearchKeyword] = useState("");
  const [syncRootDriveId, setSyncRootDriveId] = useState("");
  const [syncCategory, setSyncCategory] = useState<"master_data" | "penilaian">(
    "master_data"
  );

  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadFolderId, setUploadFolderId] = useState<string>("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadCreatedByLabel, setUploadCreatedByLabel] = useState("");
  const [replaceTargetDocId, setReplaceTargetDocId] = useState<string>("");
  const [selectedVerifierEmails, setSelectedVerifierEmails] = useState<string[]>(
    []
  );



  const [linkingDoc, setLinkingDoc] = useState<DocumentItem | null>(null);
  const [linkTargetFolderId, setLinkTargetFolderId] = useState<string>("");
  const [lockTargetFolderId, setLockTargetFolderId] = useState<string>("");

  const [selectedTimkerId, setSelectedTimkerId] = useState<string>("");
  const [explorerFolderId, setExplorerFolderId] = useState<string>("");
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setSelectedTimkerId("");
      setExplorerFolderId("");
      setExpandedFolderIds(new Set());
      setExpandedExplorerLinkDocId(null);
    });
    return () => {
      active = false;
    };
  }, [currentUserTimker, matchedSelfWhitelist?.timker, currentUser.timker]);

  const [activePenilaianSubfolder, setActivePenilaianSubfolder] = useState<
    string | null
  >(null);
  const [selectedPenilaianNodeId, setSelectedPenilaianNodeId] =
    useState<string>("");
  const [expandedPenilaianFolderIds, setExpandedPenilaianFolderIds] = useState<
    Set<string>
  >(() => new Set());

  const [selectedDocForLink, setSelectedDocForLink] = useState(
    initialDocuments[0]?.id ?? ""
  );
  const [lkeKategoriFilter, setLkeKategoriFilter] = useState<string>("");
  const [lkeKomponenFilter, setLkeKomponenFilter] = useState<string>("");
  const [lkeSubKomponenFilter, setLkeSubKomponenFilter] = useState<string>("");
  const [lkeSearchQuery, setLkeSearchQuery] = useState<string>("");
  const [selectedAssessmentIds, setSelectedAssessmentIds] = useState<string[]>(
    []
  );

  const [verifyNotesMap, setVerifyNotesMap] = useState<Record<string, string>>(
    {}
  );
  const [evalScoreMap, setEvalScoreMap] = useState<Record<string, string>>({});
  const [evalStatusMap, setEvalStatusMap] = useState<Record<string, string>>(
    {}
  );
  const [evalNotesMap, setEvalNotesMap] = useState<Record<string, string>>({});

  const [shareTargetType, setShareTargetType] = useState<
    "document" | "folder"
  >("document");
  const [shareTargetId, setShareTargetId] = useState(
    initialDocuments[0]?.id ?? ""
  );
  const [shareExpiresAt, setShareExpiresAt] = useState("");

  const [userEmail, setUserEmail] = useState("");
  const [userName, setUserName] = useState("");
  const [userRoles, setUserRoles] = useState<AppRole[]>(["pegawai"]);
  const [userTimker, setUserTimker] = useState<string>("Timker 1");
  const [userCrossTeamAccess, setUserCrossTeamAccess] = useState<boolean>(false);
  const [userActive, setUserActive] = useState(true);

  const roleLower = (effectiveRole ?? "").toLowerCase();
  const isAdmin =
    roleLower === "admin" || userRolesList.includes("admin");

  const folderById = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const isKatim =
    roleLower === "katim" || userRolesList.includes("katim");
  const isArsiparis =
    roleLower === "arsiparis" || userRolesList.includes("arsiparis");
  const isVerifikator =
    roleLower === "verifikator" || userRolesList.includes("verifikator");
  const isAuditor =
    roleLower === "auditor" || userRolesList.includes("auditor");

  const visibleFolders = useMemo(() => {
    const cache = new Map<string, boolean>();
    return activeFolders.filter((f) =>
      canAccessLockedFolderBranch({
        folderId: f.id,
        lockedBranchIds,
        folderById,
        isAdmin,
        isAuditor,
        currentUserCrossTeam,
        isKatim,
        currentUserTimker,
        cache,
      })
    );
  }, [activeFolders, isAdmin, isAuditor, currentUserCrossTeam, isKatim, currentUserTimker, lockedBranchIds, folderById]);

  const hierarchicalFolders = useMemo(
    () => buildHierarchicalFolders(visibleFolders),
    [visibleFolders]
  );

  const penilaianBranchIds = useMemo(() => {
    const blocked = new Set<string>();
    for (const f of activeFolders) {
      const cat = (f.category ?? "").trim().toLowerCase();
      const name = (f.name ?? "").trim().toLowerCase();
      if (cat === "penilaian" || name === "penilaian") {
        blocked.add(f.id);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of activeFolders) {
        if (!blocked.has(f.id) && f.parentId && blocked.has(f.parentId)) {
          blocked.add(f.id);
          changed = true;
        }
      }
    }
    return blocked;
  }, [folders]);

  const uploadableFolders = useMemo(
    () => visibleFolders.filter((f) => !penilaianBranchIds.has(f.id)),
    [visibleFolders, penilaianBranchIds]
  );

  const hierarchicalUploadFolders = useMemo(
    () => buildHierarchicalFolders(uploadableFolders),
    [uploadableFolders]
  );

  const penilaianTargetFolders = useMemo(
    () =>
      visibleFolders.filter((f) => {
        if (!penilaianBranchIds.has(f.id)) return false;
        const isRootPenilaian =
          (f.name ?? "").trim().toLowerCase() === "penilaian";
        return !isRootPenilaian;
      }),
    [folders, penilaianBranchIds]
  );

    roleLower === "auditor" || userRolesList.includes("auditor");
  const isEvaluatorRole =
    isAdmin ||
    isKatim ||
    isVerifikator ||
    isAuditor ||
    roleLower.includes("penilai");

  const canPreviewDoc = true;

  const canViewPenilaianDriveShortcut =
    isAdmin ||
    isKatim ||
    isAuditor ||
    roleLower.includes("penilai") ||
    currentUserCrossTeam;

  const canViewVerificationBell =
    isAdmin || isKatim || isVerifikator;
  const canViewEvaluatorNotif = isEvaluatorRole || currentUserCrossTeam;
  const canViewAssessmentMenu =
    isAdmin ||
    isKatim ||
    isAuditor ||
    isArsiparis ||
    isVerifikator ||
    roleLower === "pegawai" ||
    roleLower.includes("penilai") ||
    currentUserCrossTeam;

  const canViewLockedFolders = isAdmin || isKatim;
  const canViewArchived = isAdmin || isKatim;
  const canPermanentDelete = isAdmin;
  const canManageFolders =
    isAdmin ||
    isArsiparis ||
    userRolesList.some((r) => hasPermission(r, "manage_folders"));
  const canSyncFolders = isAdmin || isKatim || isVerifikator;
  const canUploadDoc =
    isAdmin ||
    isKatim ||
    isArsiparis ||
    roleLower === "pegawai" ||
    userRolesList.some((r) => hasPermission(r, "upload_document"));
  const canVerifyDoc =
    isAdmin ||
    isKatim ||
    isVerifikator ||
    userRolesList.some((r) => hasPermission(r, "verify_document"));
  const isAuditorOnlyActive = effectiveRole === "auditor" && !isAdmin;
  const canManageAssessments =
    !isAuditorOnlyActive &&
    (isAdmin ||
      isKatim ||
      isArsiparis ||
      userRolesList.some((r) => hasPermission(r, "manage_assessments")));
  const canLinkAssessment =
    !isAuditorOnlyActive &&
    (isAdmin ||
      isKatim ||
      isArsiparis ||
      isVerifikator ||
      roleLower === "pegawai" ||
      userRolesList.some((r) => hasPermission(r, "link_assessment")));
  const canManageShares =
    isAdmin || userRolesList.some((r) => hasPermission(r, "manage_shares"));
  const canManageUsers =
    isAdmin || userRolesList.some((r) => hasPermission(r, "manage_users"));
  const canViewAuditLogs =
    isAdmin || userRolesList.some((r) => hasPermission(r, "view_audit_logs"));

  const folderParentById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const f of folders) map.set(f.id, f.parentId ?? null);
    return map;
  }, [folders]);


  const hierarchicalFoldersMemoPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of hierarchicalFolders) map.set(f.id, f.pathLabel);
    return map;
  }, [hierarchicalFolders]);

  const collectDescendantFolderIds = useCallback(
    (rootFolderId: string): string[] => {
      const result = new Set<string>([rootFolderId]);
      let added = true;
      while (added) {
        added = false;
        for (const f of folders) {
          if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
            result.add(f.id);
            added = true;
          }
        }
      }
      return Array.from(result);
    },
    [folders]
  );

  const allowedTimkerFolderIds = useMemo<Set<string> | null>(() => {
    if (isAdmin || isAuditor || currentUserCrossTeam) return null;
    const tkKey = extractTimkerKeyFromText(currentUserTimker);
    if (!tkKey) return null;

    const matchedRoots = folders.filter((f) => {
      if (penilaianBranchIds.has(f.id)) return false;
      const pathStr = hierarchicalFoldersMemoPath.get(f.id) ?? f.name;
      return (
        extractTimkerKeyFromText(f.name) === tkKey ||
        extractTimkerKeyFromText(pathStr) === tkKey
      );
    });

    const allowed = new Set<string>();
    for (const root of matchedRoots) {
      for (const id of collectDescendantFolderIds(root.id)) {
        allowed.add(id);
      }
    }
    return allowed;
  }, [
    isAdmin,
    isAuditor,
    currentUserCrossTeam,
    currentUserTimker,
    folders,
    penilaianBranchIds,
    hierarchicalFoldersMemoPath,
    collectDescendantFolderIds,
  ]);

  const penilaianRootDriveUrl = useMemo<string | null>(() => {
    const penilaianRoot = folders.find(
      (f) =>
        (f.name ?? "").trim().toLowerCase() === "penilaian" &&
        f.googleDriveFolderId?.trim()
    );
    if (penilaianRoot) {
      return getDriveFolderUrl(penilaianRoot.googleDriveFolderId);
    }
    const firstPenilaianWithId = folders.find(
      (f) =>
        penilaianBranchIds.has(f.id) && f.googleDriveFolderId?.trim()
    );
    return getDriveFolderUrl(firstPenilaianWithId?.googleDriveFolderId);
  }, [folders, penilaianBranchIds]);

  const assessmentById = useMemo(() => {
    const map = new Map<string, AssessmentItem>();
    for (const a of assessments) map.set(a.id, a);
    return map;
  }, [assessments]);

  const rawDocById = useMemo(() => {
    const map = new Map<string, DocumentItem>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

  const resolvedDocuments = useMemo<ResolvedDocumentItem[]>(() => {
    const baseResolved = documents.map((doc) => {
      const parent =
        doc.isShortcut && doc.targetDocumentId
          ? rawDocById.get(doc.targetDocumentId)
          : undefined;
      const effectiveStatus = parent
        ? parent.verificationStatus
        : doc.verificationStatus;
      const effectiveSizeBytes =
        doc.fileSizeBytes && doc.fileSizeBytes > 0
          ? doc.fileSizeBytes
          : (parent?.fileSizeBytes ?? 0);
      const effectiveNotes = parent
        ? (parent.verificationNotes ?? doc.verificationNotes)
        : doc.verificationNotes;

      return {
        ...doc,
        effectiveStatus,
        effectiveSizeBytes,
        effectiveNotes,
        isDuplicateCopy: false,
      };
    });

    const getDocSig = (item: (typeof baseResolved)[number]) => {
      const folderKey = (item.folderId ?? "").trim().toLowerCase();
      const displayName = (item.fileName || item.title).trim().toLowerCase();
      return `${folderKey}::${displayName}::${item.effectiveSizeBytes}`;
    };

    const sigCounts = new Map<string, number>();
    for (const item of baseResolved) {
      if (item.isShortcut) continue;
      const sig = getDocSig(item);
      sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
    }

    return baseResolved.map((item) => {
      const sig = getDocSig(item);
      return {
        ...item,
        isDuplicateCopy: !item.isShortcut && (sigCounts.get(sig) ?? 0) > 1,
      };
    });
  }, [documents, rawDocById]);

  const docById = useMemo(() => {
    const map = new Map<string, ResolvedDocumentItem>();
    for (const d of resolvedDocuments) map.set(d.id, d);
    return map;
  }, [resolvedDocuments]);

  const eligibleVerifierUsers = useMemo(() => {
    return users.filter((u) => {
      if (u.isActive !== 1) return false;
      const rList = parseRolesFromRowData(u).map((r) => r.toLowerCase());
      return rList.some(
        (r) => r === "pegawai" || r === "katim" || r === "admin"
      );
    });
  }, [users]);

  const detectedTimkerKey = useMemo<string | null>(() => {
    const folderPath = uploadFolderId
      ? (hierarchicalFoldersMemoPath.get(uploadFolderId) ??
        folderById.get(uploadFolderId)?.name ??
        "")
      : "";
    return (
      extractTimkerKeyFromText(folderPath) ??
      extractTimkerKeyFromText(uploadCreatedByLabel) ??
      extractTimkerKeyFromText(currentUserTimker)
    );
  }, [
    uploadFolderId,
    uploadCreatedByLabel,
    currentUserTimker,
    hierarchicalFoldersMemoPath,
    folderById,
  ]);

  const autoMatchedVerifiers = useMemo(() => {
    const katimOrAdmin = eligibleVerifierUsers.filter((u) => {
      const rList = parseRolesFromRowData(u).map((r) => r.toLowerCase());
      return rList.includes("katim") || rList.includes("admin");
    });

    if (detectedTimkerKey) {
      const matchedByTimker = katimOrAdmin.filter((u) => {
        const hay = `${u.name} ${u.email} ${u.timker ?? ""}`.toLowerCase();
        return hay.includes(detectedTimkerKey);
      });
      if (matchedByTimker.length > 0) return matchedByTimker;
    }

    return katimOrAdmin.slice(0, 2);
  }, [eligibleVerifierUsers, detectedTimkerKey]);

  useEffect(() => {
    let active = true;
    const nextEmails = autoMatchedVerifiers.map((u) => u.email);
    queueMicrotask(() => {
      if (!active) return;
      setSelectedVerifierEmails(nextEmails);
    });
    return () => {
      active = false;
    };
  }, [autoMatchedVerifiers]);

  const visibleDocuments = useMemo<ResolvedDocumentItem[]>(() => {
    const docLockCache = new Map<string, boolean>();
    return resolvedDocuments.filter((doc) => {
      if (doc.isArchived === 1) return false;
      const docFolder = folderById.get(doc.folderId);
      if (docFolder?.isArchived === 1) return false;
      if (isAdmin || isAuditor || currentUserCrossTeam) return true;
      if (
        !canAccessLockedFolderBranch({
          folderId: doc.folderId,
          lockedBranchIds,
          folderById,
          isAdmin,
          isAuditor,
          currentUserCrossTeam,
          isKatim,
          currentUserTimker,
          cache: docLockCache,
        })
      ) {
        return false;
      }

      if (allowedTimkerFolderIds && allowedTimkerFolderIds.size > 0) {
        const canAccessTarget = (targetFolderId: string | null | undefined) =>
          canAccessLockedFolderBranch({
            folderId: targetFolderId,
            lockedBranchIds,
            folderById,
            isAdmin,
            isAuditor,
            currentUserCrossTeam,
            isKatim,
            currentUserTimker,
            cache: docLockCache,
          });

        if (allowedTimkerFolderIds.has(doc.folderId) && canAccessTarget(doc.folderId)) {
          return true;
        }
        const parentFolderId = rawDocById.get(
          doc.targetDocumentId ?? ""
        )?.folderId;
        if (
          parentFolderId &&
          allowedTimkerFolderIds.has(parentFolderId) &&
          canAccessTarget(parentFolderId)
        ) {
          return true;
        }
        const linkedInAllowed = folderLinksState.some(
          (fl) =>
            fl.documentId === doc.id &&
            allowedTimkerFolderIds.has(fl.targetFolderId) &&
            canAccessTarget(fl.targetFolderId)
        );
        if (linkedInAllowed) return true;
      }

      const tkKey = extractTimkerKeyFromText(currentUserTimker);
      const docTimker =
        doc.timkerCode ||
        extractTimkerKeyFromText(
          (() => {
            const parts: string[] = [];
            const seen = new Set<string>();
            let cur: string | null | undefined = doc.folderId;
            while (cur && !seen.has(cur)) {
              seen.add(cur);
              const f = folderById.get(cur);
              if (!f) break;
              if (f.name) parts.unshift(f.name);
              cur = f.parentId ?? null;
            }
            return parts.join("/");
          })()
        ) ||
        extractTimkerKeyFromText(doc.createdByLabel);

      if (tkKey && docTimker && tkKey === docTimker) return true;

      if (
        doc.uploadedBy === currentUser.id ||
        (doc.uploadedByEmail &&
          doc.uploadedByEmail.toLowerCase() === currentUser.email.toLowerCase())
      ) {
        return true;
      }

      return false;
    });
  }, [

    resolvedDocuments,
    isAdmin,
    isAuditor,
    currentUserCrossTeam,
    allowedTimkerFolderIds,
    rawDocById,
    folderLinksState,
    currentUserTimker,
    lockedBranchIds,
    folderById,
    currentUser.id,
    currentUser.email,
  ]);


  const sortedDocuments = useMemo<ResolvedDocumentItem[]>(() => {
    return [...visibleDocuments].sort((a, b) => {
      const aPending = isPendingVerificationStatus(a.effectiveStatus) ? 0 : 1;
      const bPending = isPendingVerificationStatus(b.effectiveStatus) ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return (
        new Date(b.createdAt || 0).getTime() -
        new Date(a.createdAt || 0).getTime()
      );
    });
  }, [visibleDocuments]);

  const resolveDocTimkerKey = useCallback(
    (doc: DocumentItem): string | null => {
      const direct = extractTimkerKeyFromText(doc.timkerCode);
      if (direct) return direct;
      const rawPath =
        hierarchicalFoldersMemoPath.get(doc.folderId) ??
        folderById.get(doc.folderId)?.name ??
        doc.folderId ??
        "";
      return extractTimkerKeyFromText(rawPath) || extractTimkerKeyFromText(doc.createdByLabel);
    },
    [hierarchicalFoldersMemoPath, folderById]
  );

  const canUserVerifySpecificDoc = useCallback(
    (doc: DocumentItem): boolean => {
      if (!canVerifyDoc) return false;
      if (isAdmin) return true;
      const docTimker = resolveDocTimkerKey(doc) ?? undefined;
      return canVerifyDocumentInTimker({
        roles: userRolesList,
        activeRole: effectiveRole,
        userTimker: currentUserTimker ?? undefined,
        docTimker,
      });
    },
    [canVerifyDoc, isAdmin, resolveDocTimkerKey, userRolesList, effectiveRole, currentUserTimker]
  );

  const scopedVerificationDocuments = useMemo<ResolvedDocumentItem[]>(() => {
    if (isAdmin) return sortedDocuments;
    return sortedDocuments.filter((doc) => canUserVerifySpecificDoc(doc));
  }, [sortedDocuments, isAdmin, canUserVerifySpecificDoc]);
  const pendingUploadVerificationDocs = useMemo(
    () =>
      scopedVerificationDocuments.filter((d) =>
        isPendingVerificationStatus(d.effectiveStatus)
      ),
    [scopedVerificationDocuments]
  );

  const pendingDeleteVerificationDocs = useMemo(
    () =>
      scopedVerificationDocuments.filter((d) => Boolean(d.deleteRequested)),
    [scopedVerificationDocuments]
  );

  const totalPendingVerificationCount =
    pendingUploadVerificationDocs.length + pendingDeleteVerificationDocs.length;

  const [deletingActionDocId, setDeletingActionDocId] = useState<string | null>(null);
  const handleDeleteMyActionDoc = async (doc: DocumentItem) => {
    const ok = window.confirm(
      `Hapus dokumen "${doc.title}" beserta file/tautan terkait di Google Drive?`
    );
    if (!ok) return;
    setDeletingActionDocId(doc.id);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        window.alert(data?.error || "Gagal menghapus dokumen.");
        return;
      }
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      window.alert(data?.message || "Dokumen berhasil dihapus.");
    } catch {
      window.alert("Terjadi kesalahan jaringan saat menghapus dokumen.");
    } finally {
      setDeletingActionDocId(null);
    }
  };
  const myActionDocs = useMemo(() => {
    const uid = (currentUser.id || "").toLowerCase();
    const email = (currentUser.email || "").toLowerCase();
    const seen = new Set<string>();
    return documents.filter((d) => {
      if (d.isShortcut) return false;
      const st = (d.verificationStatus || "").toLowerCase();
      if (st !== "revision" && st !== "rejected") return false;
      const byUid = uid && (d.uploadedBy || "").toLowerCase() === uid;
      const byEmail = email && (d.uploadedByEmail || "").toLowerCase() === email;
      if (!byUid && !byEmail) return false;
      if (seen.has(d.id)) return false;
      seen.add(d.id);
      return true;
    });
  }, [documents, currentUser.id, currentUser.email]);

  const activeReviewDoc = useMemo<ResolvedDocumentItem | null>(
    () => (reviewingDocId ? (docById.get(reviewingDocId) ?? null) : null),
    [reviewingDocId, docById]
  );

  const openVerificationModalForDoc = useCallback(
    (doc: DocumentItem) => {
      setShowVerificationBellPanel(false);
      setReviewingDocId(doc.id);
      setReviewModalNotes(verifyNotesMap[doc.id] ?? doc.verificationNotes ?? "");
    },
    [verifyNotesMap]
  );

  const handleToggleExpandFolder = useCallback((folderId: string) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const handleToggleExpandPenilaianFolder = useCallback((folderId: string) => {
    setExpandedPenilaianFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const appendEvaluatorAlert = useCallback(
    (
      doc: DocumentItem,
      eventType: EvaluatorAlertItem["eventType"],
      customTargets?: string[]
    ) => {
      const folderTargets = folderLinksState
        .filter((fl) => fl.documentId === doc.id)
        .map(
          (fl) =>
            hierarchicalFoldersMemoPath.get(fl.targetFolderId) ??
            folderById.get(fl.targetFolderId)?.name ??
            fl.targetFolderId
        );

      const itemTargets = links
        .filter((al) => al.documentId === doc.id)
        .map((al) => {
          const item = assessmentById.get(al.assessmentItemId);
          return item ? `${item.code} (${item.title})` : al.assessmentItemId;
        });

      const targetList =
        customTargets && customTargets.length > 0
          ? customTargets
          : [...new Set([...folderTargets, ...itemTargets])];

      if (targetList.length === 0) return;

      const label = targetList.join(", ");
      const docName = doc.fileName || doc.title;
      const msg =
        eventType === "delete_requested"
          ? `Dokumen tertaut "${docName}" diajukan untuk dihapus dan menunggu verifikasi. Area terkait: ${label}.`
          : eventType === "deleted"
            ? `Dokumen tertaut "${docName}" telah dihapus dari sistem. Area terkait: ${label}.`
            : `Tautan dokumen "${docName}" pada area penilaian telah ditarik (${label}).`;

      const alertItem: EvaluatorAlertItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        documentTitle: docName,
        targetLabel: label,
        eventType,
        message: msg,
        createdAt: new Date().toISOString(),
        read: false,
      };

      setEvaluatorAlerts((prev) => [alertItem, ...prev.slice(0, 29)]);
      if (canViewEvaluatorNotif) {
        pushNotice("info", "Notifikasi Tim Penilai", msg, "link", 7000);
      }
    },
    [
      folderLinksState,
      links,
      hierarchicalFoldersMemoPath,
      folderById,
      assessmentById,
      canViewEvaluatorNotif,
      pushNotice,
    ]
  );

  const notifyUploaderOnVerificationChange = useCallback(
    async (
      doc: DocumentItem,
      status: "revision" | "rejected",
      notes: string
    ) => {
      const recipientEmail = doc.uploadedByEmail || null;
      const recipientUserId = doc.uploadedBy || null;
      const docName = doc.fileName || doc.title;
      const isRev = status === "revision";

      pushNotice(
        "error",
        isRev
          ? `Notifikasi Revisi: ${docName}`
          : `Notifikasi Penolakan: ${docName}`,
        `Status tercatat untuk pengunggah (${recipientEmail || recipientUserId || "akun terkait"} — cek di dashboard): ${
          notes.trim() ||
          (isRev
            ? "Dokumen perlu diperbaiki sesuai catatan verifikator."
            : "Dokumen ditolak oleh verifikator.")
        }`,
        "general",
        8000
      );

      if (!recipientEmail && !recipientUserId) return;

      // Endpoint /api/notifications belum tersedia; notifikasi in-app mengandalkan status & catatan dokumen.
    },
    [pushNotice]
  );

  function getLinkedTargetsForDoc(docId: string): string[] {
    const folderNames = folderLinksState
      .filter((fl) => fl.documentId === docId)
      .map(
        (fl) =>
          hierarchicalFoldersMemoPath.get(fl.targetFolderId) ??
          folderById.get(fl.targetFolderId)?.name ??
          fl.targetFolderId
      );
    const itemNames = links
      .filter((al) => al.documentId === docId)
      .map((al) => {
        const item = assessmentById.get(al.assessmentItemId);
        return item ? `${item.code}` : al.assessmentItemId;
      });
    return [...new Set([...folderNames, ...itemNames])];
  }

  useEffect(() => {
    if (
      !uploadFolderId ||
      uploadableFolders.some((f) => f.id === uploadFolderId)
    ) {
      return;
    }
    let active = true;
    queueMicrotask(() => {
      if (active) setUploadFolderId("");
    });
    return () => {
      active = false;
    };
  }, [uploadableFolders, uploadFolderId]);

  const replaceableDocs = useMemo(
    () =>
      documents.filter((d) => {
        if (d.isArchived === 1) return false;
        const st = normalizeStatusCode(d.verificationStatus);
        return st === "revision" || st === "rejected";
      }),
    [documents]
  );

  function handleSelectUploadFiles(filesList: FileList | null) {
    if (!filesList || filesList.length === 0) {
      setUploadFiles([]);
      return;
    }
    const incoming = Array.from(filesList);
    setUploadFiles((prev) => {
      const merged = [...prev];
      for (const f of incoming) {
        const dup = merged.some(
          (m) =>
            m.name === f.name &&
            m.size === f.size &&
            m.lastModified === f.lastModified
        );
        if (!dup) merged.push(f);
      }
      return merged;
    });
  }

  function handleRemoveUploadFileAt(index: number) {
    setUploadFiles((prev) => prev.filter((_, idx) => idx !== index));
    if (uploadFiles.length <= 1 && fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleClearUploadFiles() {
    setUploadFiles([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  const oversizedUploadFiles = useMemo(
    () => uploadFiles.filter((f) => f.size > RECOMMENDED_SAFE_UPLOAD_BYTES),
    [uploadFiles]
  );

  async function refreshDocumentsList() {
    const res = await fetch("/api/documents", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.documents)) {
        setDocuments(data.documents);
      }
    }
  }

  async function refreshFolderLinksList() {
    const res = await fetch("/api/folders/link", { cache: "no-store" });
    if (res.status === 404) return;
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data.folderLinks)
        ? data.folderLinks
        : Array.isArray(data.links)
          ? data.links
          : null;
      if (list) {
        setFolderLinksState(list);
      }
      if (Array.isArray(data.documents)) {
        setDocuments(data.documents);
      }
      if (Array.isArray(data.folders)) {
        setFolders(data.folders);
      }
    }
  }

  async function refreshUsersList() {
    try {
      const res = await fetch("/api/users", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (Array.isArray(data.users)) {
          setUsers(data.users);
        }
      }
    } catch {
      // Abaikan kegagalan refresh whitelist
    }
  }

  async function handleRefreshPenilaianFromDrive() {
    if (busyAction) return;
    setBusyAction(true);
    try {
      const syncPenilaian = await fetch("/api/folders/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "penilaian",
          includeFiles: true,
          includeShortcuts: true,
        }),
      }).catch(() => null);

      const syncMaster = await fetch("/api/folders/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "master_data",
          includeFiles: true,
          includeShortcuts: true,
        }),
      }).catch(() => null);

      let latestFolders: FolderItem[] | null = null;
      let latestDocs: DocumentItem[] | null = null;
      let latestLinks: FolderLinkItem[] | null = null;

      for (const resp of [syncPenilaian, syncMaster]) {
        if (resp && resp.ok) {
          const data = await resp.json().catch(() => ({}));
          if (Array.isArray(data.folders)) latestFolders = data.folders;
          if (Array.isArray(data.documents)) latestDocs = data.documents;
          if (Array.isArray(data.folderLinks)) latestLinks = data.folderLinks;
        }
      }

      if (latestFolders) setFolders(latestFolders);
      if (latestDocs) {
        setDocuments(latestDocs);
      } else {
        await refreshDocumentsList();
      }
      if (latestLinks) {
        setFolderLinksState(latestLinks);
      } else {
        await refreshFolderLinksList();
      }

      pushNotice(
        "success",
        "Sinkronisasi GDrive Selesai",
        "Struktur folder, subfolder, file, dan tautan/shortcut diselaraskan dengan Google Drive.",
        "sync"
      );
      await refreshAuditLogs();
    } catch {
      await refreshFolderLinksList();
      await refreshDocumentsList();
    } finally {
      setBusyAction(false);
    }
  }

  async function refreshAuditLogs() {
    if (!canViewAuditLogs) return;
    try {
      const res = await fetch("/api/audit-logs?limit=100", {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs ?? []);
      }
    } catch {
      // Abaikan kegagalan penyegaran log audit
    }
  }

  function openLinkFolderModal(doc: DocumentItem) {
    setLinkingDoc(doc);
    setLinkTargetFolderId(penilaianTargetFolders[0]?.id ?? "");
  }

  function jumpToSearch() {
    setActiveTab("documents");
    requestAnimationFrame(() => {
      searchInputRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      searchInputRef.current?.focus();
    });
  }

  function jumpToUpload() {
    setActiveTab("documents");
    requestAnimationFrame(() => {
      uploadSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }

  function jumpToManageFolders() {
    setActiveTab("documents");
    requestAnimationFrame(() => {
      folderManageSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }

  async function handleLinkFolderAction(e: React.FormEvent) {
    e.preventDefault();
    if (!folderLinkSourceId || !folderLinkTargetId || busyAction) return;

    const sourcePath =
      hierarchicalFoldersMemoPath.get(folderLinkSourceId) ??
      folderById.get(folderLinkSourceId)?.name ??
      folderLinkSourceId;
    const targetPath =
      hierarchicalFoldersMemoPath.get(folderLinkTargetId) ??
      folderById.get(folderLinkTargetId)?.name ??
      folderLinkTargetId;

    if (folderLinkMode === "folder_shortcut") {
      setBusyAction(true);
      try {
        const res = await fetch("/api/folders/link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            linkMode: "folder_shortcut",
            sourceFolderId: folderLinkSourceId,
            targetFolderId: folderLinkTargetId,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          pushNotice(
            "error",
            "Tautan Folder Gagal",
            data.error ||
              `Gagal membuat shortcut folder (HTTP ${res.status}).`,
            "link"
          );
          return;
        }

        setLinkedFolderShortcuts((prev) => {
          const nextItem = {
            id: data.shortcut?.id || `${folderLinkSourceId}::${folderLinkTargetId}`,
            sourceFolderId: folderLinkSourceId,
            targetFolderId: folderLinkTargetId,
            name: data.shortcut?.name || folderById.get(folderLinkSourceId)?.name || folderLinkSourceId,
            linkedAt: new Date().toISOString(),
          };
          const filtered = prev.filter(
            (item) => !(item.sourceFolderId === nextItem.sourceFolderId && item.targetFolderId === nextItem.targetFolderId)
          );
          return [...filtered, nextItem];
        });
        setFolderLinkSourceId("");
        setFolderLinkTargetId("");
        await refreshFolderLinksList();
        pushNotice(
          "success",
          "Shortcut Folder Dibuat",
          data.message ||
            `Folder "${sourcePath}" berhasil ditautkan ke "${targetPath}".`,
          "link"
        );
        await refreshAuditLogs();
      } catch {
        pushNotice(
          "error",
          "Tautan Folder Gagal",
          "Terjadi kesalahan jaringan saat membuat shortcut folder.",
          "link"
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    const allowedFolderIds = new Set(
      folderLinkIncludeSubfolders
        ? collectDescendantFolderIds(folderLinkSourceId)
        : [folderLinkSourceId]
    );

    const docsInSourceFolder = documents.filter(
      (d) => d.isArchived !== 1 && allowedFolderIds.has(d.folderId)
    );

    if (docsInSourceFolder.length === 0) {
      pushNotice(
        "error",
        "Tidak Ada Dokumen",
        "Tidak ada dokumen aktif pada folder sumber yang dipilih.",
        "link"
      );
      return;
    }

    setBusyAction(true);
    try {
      const res = await fetch("/api/folders/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          linkMode: "documents",
          documentIds: docsInSourceFolder.map((d) => d.id),
          targetFolderId: folderLinkTargetId,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Penautan Isi Folder Gagal",
          data.error || `Gagal menautkan isi folder (HTTP ${res.status}).`,
          "link"
        );
        return;
      }

      const addedRows: FolderLinkItem[] = Array.isArray(data.links)
        ? data.links
        : docsInSourceFolder.map((d) => ({
            id: `${d.id}-${folderLinkTargetId}-${Date.now()}`,
            documentId: d.id,
            targetFolderId: folderLinkTargetId,
            linkedBy: currentUser.id,
            linkedAt: new Date().toISOString(),
          }));

      setFolderLinksState((prev) => {
        const existingKeys = new Set(
          prev.map((x) => `${x.documentId}::${x.targetFolderId}`)
        );
        const fresh = addedRows.filter(
          (r) => !existingKeys.has(`${r.documentId}::${r.targetFolderId}`)
        );
        return [...prev, ...fresh];
      });

      setFolderLinkSourceId("");
      setFolderLinkTargetId("");
      pushNotice(
        "success",
        "Penautan Isi Folder Berhasil",
        data.message ||
          `${docsInSourceFolder.length} dokumen terverifikasi dari "${sourcePath}" berhasil ditautkan ke "${targetPath}".`,
        "link"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Penautan Isi Folder Gagal",
        "Terjadi kesalahan jaringan saat menautkan isi folder.",
        "link"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSyncDriveFolders(e?: React.FormEvent) {
    e?.preventDefault();
    setBusyAction(true);

    try {
      const res = await fetch("/api/folders/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rootDriveFolderId: syncRootDriveId.trim() || null,
          category: syncCategory,
          includeFiles: true,
          includeShortcuts: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushNotice(
          "error",
          "Sinkronisasi Drive Gagal",
          data.error || "Gagal menyinkronkan folder dari Google Drive.",
          "sync"
        );
      } else {
        if (Array.isArray(data.folders)) {
          setFolders(data.folders);
        }
        if (Array.isArray(data.documents)) {
          setDocuments(data.documents);
        } else {
          await refreshDocumentsList();
        }
        if (Array.isArray(data.folderLinks)) {
          setFolderLinksState(data.folderLinks);
        } else {
          await refreshFolderLinksList();
        }
        pushNotice(
          "success",
          "Sinkronisasi Drive Berhasil",
          data.message || "Sinkronisasi folder & file selesai.",
          "sync"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Sinkronisasi Drive Gagal",
        "Terjadi kesalahan jaringan saat sinkronisasi folder Drive.",
        "sync"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleLockFolder(folder: FolderItem) {
    setBusyAction(true);
    const nextLocked = folder.isLocked === 1 ? 0 : 1;

    try {
      const res = await fetch("/api/folders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderId: folder.id, isLocked: nextLocked }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushNotice(
          "error",
          "Ubah Kunci Gagal",
          data.error || "Gagal mengubah status kunci folder.",
          "folder"
        );
      } else {
        setFolders((prev) =>
          prev.map((f) =>
            f.id === folder.id ? { ...f, isLocked: nextLocked } : f
          )
        );
        pushNotice(
          "success",
          "Status Folder Diperbarui",
          data.message || "Status kunci folder diperbarui.",
          "folder"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Ubah Kunci Gagal",
        "Terjadi kesalahan jaringan saat mengubah status folder.",
        "folder"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUploadDocument(e: React.FormEvent) {
    e.preventDefault();
    if (uploadFiles.length === 0 || !uploadFolderId) {
      pushNotice(
        "error",
        "Upload Dokumen Gagal",
        "Pilih folder/subfolder TIMKER (MASTER DATA) serta minimal satu berkas terlebih dahulu.",
        "upload"
      );
      return;
    }

    setBusyAction(true);
    const queue = [...uploadFiles];
    const successNames: string[] = [];
    const failedItems: Array<{ name: string; reason: string }> = [];
    const duplicateItems: Array<{ name: string; reason: string }> = [];
    const createdDocs: DocumentItem[] = [];

    try {
      if (replaceTargetDocId) {
        await fetch(
          `/api/documents/${encodeURIComponent(replaceTargetDocId)}?confirmLinked=1&verifyDelete=1`,
          { method: "DELETE" }
        ).catch(() => null);
        setDocuments((prev) =>
          prev.filter((d) => d.id !== replaceTargetDocId)
        );
      }

      const createdEntries: Array<{ index: number; doc: DocumentItem }> = [];
      const concurrency = Math.min(4, queue.length);
      let nextIndex = 0;

      const uploadOne = async (index: number) => {
        const file = queue[index];
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folderId", uploadFolderId);

        const baseTitle = uploadTitle.trim();
        if (baseTitle) {
          formData.append(
            "title",
            queue.length > 1 ? `${baseTitle} (${index + 1})` : baseTitle
          );
        }
        if (uploadCreatedByLabel.trim()) {
          formData.append("createdByLabel", uploadCreatedByLabel.trim());
        }
        if (detectedTimkerKey) {
          formData.append("timkerCode", detectedTimkerKey);
        }
        if (selectedVerifierEmails.length > 0) {
          formData.append(
            "assignedVerifiers",
            JSON.stringify(selectedVerifierEmails)
          );
        }

        try {
          const res = await fetch("/api/documents/upload", {
            method: "POST",
            body: formData,
          });

          if (res.status === 413) {
            failedItems.push({
              name: file.name,
              reason:
                "Ukuran berkas melebihi batas unggah langsung (~4 MB). Hubungi admin atau tim verifikator Timker masing-masing.",
            });
            return;
          }

          if (res.status === 409) {
            const dupData = await res.json().catch(() => ({}));
            duplicateItems.push({
              name: file.name,
              reason:
                dupData.error ||
                "Dokumen yang sama sudah ada di folder tujuan.",
            });
            return;
          }

          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            failedItems.push({
              name: file.name,
              reason: data.error || `Gagal unggah (HTTP ${res.status}).`,
            });
            return;
          }

          const createdDoc: DocumentItem = {
            ...data.document,
            verificationStatus: "menunggu",
            uploadedByEmail:
              data.document?.uploadedByEmail ?? currentUser.email,
            assignedVerifiers:
              data.document?.assignedVerifiers ?? selectedVerifierEmails,
            timkerCode: data.document?.timkerCode ?? detectedTimkerKey,
          };
          createdEntries.push({ index, doc: createdDoc });
          successNames.push(file.name);
        } catch {
          failedItems.push({
            name: file.name,
            reason: "Terjadi kesalahan jaringan saat mengunggah.",
          });
        }
      };

      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (true) {
            const current = nextIndex++;
            if (current >= queue.length) break;
            await uploadOne(current);
          }
        })
      );

      createdEntries.sort((a, b) => a.index - b.index);
      createdDocs.push(...createdEntries.map((item) => item.doc));

      if (createdDocs.length > 0) {
        setDocuments((prev) => [...createdDocs.reverse(), ...prev]);
        if (!selectedDocForLink) setSelectedDocForLink(createdDocs[0].id);
        await refreshAuditLogs();
      }

      const remainingQueueFiles = queue.filter((f) => {
        const isFailed = failedItems.some((item) => item.name === f.name);
        const isDup = duplicateItems.some((item) => item.name === f.name);
        return isFailed || isDup;
      });

      const dupSummary =
        duplicateItems.length > 0
          ? `Dilewati (${duplicateItems.length} dokumen sama): ${duplicateItems
              .map((item) => `${item.name} (${item.reason})`)
              .join(" | ")}`
          : "";

      if (failedItems.length === 0 && duplicateItems.length === 0) {
        handleClearUploadFiles();
        setUploadTitle("");
        setReplaceTargetDocId("");
        setUploadCreatedByLabel("");
        pushNotice(
          "success",
          "Upload Dokumen Berhasil",
          successNames.length === 1
            ? `Dokumen "${successNames[0]}" berhasil diunggah & dikirim ke verifikator.`
            : `${successNames.length} dokumen berhasil diunggah & dikirim ke verifikator.`,
          "upload"
        );
      } else if (failedItems.length === 0 && duplicateItems.length > 0) {
        setUploadFiles(remainingQueueFiles);
        if (successNames.length === 0) {
          pushNotice(
            "info",
            "0 dokumen terunggah (sudah ada dokumen sama)",
            dupSummary,
            "upload",
            9000
          );
        } else {
          pushNotice(
            "success",
            `${successNames.length} terunggah, ${duplicateItems.length} dilewati (sudah ada dokumen sama)`,
            dupSummary,
            "upload",
            9000
          );
        }
      } else {
        setUploadFiles(remainingQueueFiles);
        const failureSummary = failedItems
          .map((item) => `${item.name}: ${item.reason}`)
          .join(" | ");
        const combinedMessage = dupSummary
          ? `${failureSummary} || ${dupSummary}`
          : failureSummary;

        pushNotice(
          "error",
          successNames.length > 0
            ? `Sebagian Gagal (${successNames.length} berhasil, ${failedItems.length} gagal${duplicateItems.length > 0 ? `, ${duplicateItems.length} duplikat` : ""})`
            : "Upload Dokumen Gagal",
          combinedMessage,
          "upload",
          9000
        );
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUnlinkTarget(params: {
    key: string;
    linkId?: string;
    documentId?: string;
    targetFolderId: string;
    shortcutId?: string;
    label: string;
  }) {
    setUnlinkingKey(params.key);
    try {
      const res = await fetch("/api/folders/link", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          linkId: params.linkId,
          documentId: params.documentId,
          targetFolderId: params.targetFolderId,
          shortcutId: params.shortcutId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice("error", "Gagal Melepas Tautan", data.error || "Tidak dapat melepas tautan.", "link");
        return;
      }
      if (params.documentId) {
        setFolderLinksState((prev) =>
          prev.filter(
            (fl) =>
              !(fl.documentId === params.documentId && fl.targetFolderId === params.targetFolderId) &&
              (!params.linkId || fl.id !== params.linkId)
          )
        );
      }
      if (typeof setLinkedFolderShortcuts === "function") {
        setLinkedFolderShortcuts((prev) =>
          prev.filter(
            (sc) =>
              !(sc.targetFolderId === params.targetFolderId && (!params.shortcutId || sc.id === params.shortcutId))
          )
        );
      }
      pushNotice("success", "Tautan Dilepaskan", `Tautan "${params.label}" berhasil dilepaskan.`, "link");
      await refreshAuditLogs();
    } catch {
      pushNotice("error", "Gagal Melepas Tautan", "Terjadi kesalahan jaringan saat melepas tautan.", "link");
    } finally {
      setUnlinkingKey(null);
    }
  }

  function canDeleteDocumentItem(doc: Pick<DocumentItem, "uploadedBy">) {
    if (isAdmin) return true;
    const actorEmail = (currentUser.email || "").trim().toLowerCase();
    const actorId = (currentUser.id || "").trim().toLowerCase();
    const owner = (doc.uploadedBy || "").trim().toLowerCase();
    return Boolean(owner && (owner === actorEmail || (actorId && owner === actorId)));
  }
  async function handleDeleteDocument(
    doc: DocumentItem,
    options?: { forceConfirmDelete?: boolean }
  ) {
    setBusyAction(true);
    const linkedTargets = getLinkedTargetsForDoc(doc.id);
    const isLinkedToAssessment = linkedTargets.length > 0;

    try {
      const querySuffix = options?.forceConfirmDelete
        ? "?confirmLinked=1&verifyDelete=1"
        : "";
      const res = await fetch(
        `/api/documents/${encodeURIComponent(doc.id)}${querySuffix}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmLinked: Boolean(options?.forceConfirmDelete),
            verifyDelete: Boolean(options?.forceConfirmDelete),
          }),
        }
      );
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        pushNotice(
          "error",
          "Hapus Dokumen Gagal",
          data.error || "Gagal memproses penghapusan dokumen.",
          "delete"
        );
        return;
      }

      if (
        data.pendingDeleteVerification ||
        (isLinkedToAssessment && !options?.forceConfirmDelete && !isAdmin)
      ) {
        setDocuments((prev) =>
          prev.map((item) =>
            item.id === doc.id
              ? {
                  ...item,
                  deleteRequested: true,
                  deleteRequestedBy: currentUser.email,
                  deleteRequestedAt: new Date().toISOString(),
                }
              : item
          )
        );
        appendEvaluatorAlert(doc, "delete_requested", linkedTargets);
        pushNotice(
          "info",
          "Verifikasi Hapus Diperlukan",
          `Dokumen tertaut ke penilaian (${linkedTargets.join(", ")}). Pengajuan hapus menunggu verifikasi & tim penilai telah diberi notifikasi.`,
          "delete"
        );
        await refreshAuditLogs();
        return;
      }

      if (isLinkedToAssessment) {
        appendEvaluatorAlert(doc, "deleted", linkedTargets);
      }
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      setFolderLinksState((prev) =>
        prev.filter((fl) => fl.documentId !== doc.id)
      );
      setLinks((prev) => prev.filter((al) => al.documentId !== doc.id));
      setSelectedDocIds((prev) => prev.filter((id) => id !== doc.id));
      if (linkingDoc?.id === doc.id) setLinkingDoc(null);
      if (reviewingDocId === doc.id) setReviewingDocId(null);

      pushNotice(
        "success",
        "Dokumen Dihapus",
        data.message || "Dokumen berhasil dihapus.",
        "delete"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Hapus Dokumen Gagal",
        "Terjadi kesalahan jaringan saat menghapus dokumen.",
        "delete"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCancelDeleteRequest(doc: DocumentItem) {
    setBusyAction(true);
    try {
      await fetch(
        `/api/documents/${encodeURIComponent(doc.id)}/verify-delete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "cancel" }),
        }
      ).catch(() => null);

      setDocuments((prev) =>
        prev.map((item) =>
          item.id === doc.id
            ? {
                ...item,
                deleteRequested: false,
                deleteRequestedBy: null,
                deleteRequestedAt: null,
              }
            : item
        )
      );
      pushNotice(
        "info",
        "Pengajuan Hapus Dibatalkan",
        `Status pengajuan hapus pada "${doc.fileName || doc.title}" dibatalkan.`,
        "delete"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleLinkToPenilaianFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!linkingDoc || !linkTargetFolderId) return;

    setBusyAction(true);
    const targetFolderObj = folderById.get(linkTargetFolderId);
    const targetPath =
      hierarchicalFoldersMemoPath.get(linkTargetFolderId) ??
      targetFolderObj?.name ??
      linkTargetFolderId;

    try {
      const res = await fetch("/api/folders/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: linkingDoc.id,
          targetFolderId: linkTargetFolderId,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        pushNotice(
          "error",
          "Penautan Gagal",
          data.error ||
            data.message ||
            `Gagal menautkan dokumen ke subfolder penilaian (HTTP ${res.status}).`,
          "link"
        );
      } else {
        const fallbackStamp = new Date().toISOString();
        const createdLink: FolderLinkItem = data.link ?? {
          id: `${linkingDoc.id}-${linkTargetFolderId}-${fallbackStamp}`,
          documentId: linkingDoc.id,
          targetFolderId: linkTargetFolderId,
          linkedBy: currentUser.id,
          linkedAt: fallbackStamp,
        };
        setFolderLinksState((prev) => {
          const filtered = prev.filter(
            (x) =>
              !(
                x.documentId === createdLink.documentId &&
                x.targetFolderId === createdLink.targetFolderId
              )
          );
          return [...filtered, createdLink];
        });
        setLinkingDoc(null);
        setLinkTargetFolderId("");
        await refreshFolderLinksList();
        pushNotice(
          "success",
          "Penautan Berhasil",
          data.message || `Shortcut berhasil dibuat di "${targetPath}".`,
          "link"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Penautan Gagal",
        "Terjadi kesalahan jaringan saat menautkan dokumen.",
        "link"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleVerifyDocument(
    docId: string,
    status: "verified" | "revision" | "rejected",
    overrideNotes?: string
  ) {
    const docObj = docById.get(docId);
    if (docObj && !canUserVerifySpecificDoc(docObj)) {
      pushNotice(
        "error",
        "Akses Verifikasi Ditolak",
        "Peran Anda tidak memiliki hak memverifikasi dokumen.",
        "general"
      );
      return;
    }

    setBusyAction(true);
    const notes = (
      overrideNotes !== undefined ? overrideNotes : (verifyNotesMap[docId] ?? "")
    ).trim();
    setVerifyNotesMap((prev) => ({ ...prev, [docId]: notes }));

    const targetIndukId =
      docObj?.isShortcut && docObj.targetDocumentId
        ? docObj.targetDocumentId
        : docId;
    const indukObj = rawDocById.get(targetIndukId) ?? docObj;

    try {
      const res = await fetch(`/api/documents/${targetIndukId}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, notes }),
      });
      const data = await res.json();

      if (!res.ok) {
        pushNotice(
          "error",
          "Verifikasi Gagal",
          data.error || "Gagal memverifikasi dokumen.",
          "general"
        );
      } else {
        const nowIso = new Date().toISOString();
        setDocuments((prev) =>
          prev.map((item) => {
            const isTargetOrShortcutOfTarget =
              item.id === targetIndukId ||
              (item.isShortcut && item.targetDocumentId === targetIndukId);
            if (!isTargetOrShortcutOfTarget) return item;
            return {
              ...item,
              verificationStatus: status,
              verificationNotes: notes || item.verificationNotes || null,
              verifiedBy: currentUser.email,
              verifiedAt: nowIso,
            };
          })
        );

        if ((status === "revision" || status === "rejected") && indukObj) {
          await notifyUploaderOnVerificationChange(indukObj, status, notes);
        }

        if (reviewingDocId === docId || reviewingDocId === targetIndukId) {
          setReviewingDocId(null);
        }

        pushNotice(
          "success",
          "Verifikasi Berhasil",
          data.message ||
            (status === "revision" || status === "rejected"
              ? `Status ${status.toUpperCase()} disimpan (ditandai merah & belum dapat digunakan), catatan tersimpan untuk dilihat pengunggah di dashboard.`
              : "Dokumen disetujui (VERIFIED) dan siap digunakan/ditautkan."),
          "general"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Verifikasi Gagal",
        "Terjadi kesalahan jaringan saat memverifikasi dokumen.",
        "general"
      );
    } finally {
      setBusyAction(false);
    }
  }

  const lkeKategoriOptions = useMemo(
    () =>
      Array.from(
        new Set(
          assessments.map((a) => (a.category ?? "").trim()).filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" })),
    [assessments]
  );

  const lkeKomponenOptions = useMemo(() => {
    const base = lkeKategoriFilter
      ? assessments.filter((a) => a.category === lkeKategoriFilter)
      : assessments;
    return Array.from(
      new Set(base.map((a) => (a.component ?? "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
  }, [assessments, lkeKategoriFilter]);

  const lkeSubKomponenOptions = useMemo(() => {
    const base = assessments.filter(
      (a) =>
        (!lkeKategoriFilter || a.category === lkeKategoriFilter) &&
        (!lkeKomponenFilter || (a.component ?? "") === lkeKomponenFilter)
    );
    return Array.from(
      new Set(base.map((a) => (a.subComponent ?? "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
  }, [assessments, lkeKategoriFilter, lkeKomponenFilter]);

  const filteredLkeAssessments = useMemo(() => {
    const q = lkeSearchQuery.trim().toLowerCase();
    return assessments.filter((item) => {
      if (lkeKategoriFilter && item.category !== lkeKategoriFilter) return false;
      if (lkeKomponenFilter && (item.component ?? "") !== lkeKomponenFilter)
        return false;
      if (
        lkeSubKomponenFilter &&
        (item.subComponent ?? "") !== lkeSubKomponenFilter
      )
        return false;
      if (!q) return true;
      const hay = `${item.code} ${item.title} ${item.category} ${item.component ?? ""} ${item.subComponent ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [
    assessments,
    lkeKategoriFilter,
    lkeKomponenFilter,
    lkeSubKomponenFilter,
    lkeSearchQuery,
  ]);

  const __currentUserObj = (
    typeof currentUser !== "undefined" && currentUser && typeof currentUser === "object"
      ? currentUser
      : {}
  ) as Record<string, unknown>;

  const __unlinkRoleText = String(
    __currentUserObj.activeRole ??
      __currentUserObj.role ??
      __currentUserObj.roleName ??
      __currentUserObj.userRole ??
      ""
  ).toLowerCase();

  const isPrivilegedUnlinker = [
    "admin",
    "katim",
    "verifikator",
  ].some((r) => __unlinkRoleText.includes(r));

  function canUnlinkAssessmentItem(linkItem?: {
    createdById?: string | null;
    createdByEmail?: string | null;
    createdByName?: string | null;
    linkedById?: string | null;
    linkedByEmail?: string | null;
    linkedByName?: string | null;
    userId?: string | null;
    actorId?: string | null;
  } | null): boolean {
    if (isPrivilegedUnlinker) return true;
    if (!linkItem) return false;

    const actorSet = new Set(
      [
        __currentUserObj.id,
        __currentUserObj.userId,
        __currentUserObj.email,
        __currentUserObj.name,
        __currentUserObj.fullName,
        __currentUserObj.username,
      ]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim().toLowerCase())
    );

    const ownerList = [
      linkItem.createdById,
      linkItem.createdByEmail,
      linkItem.createdByName,
      linkItem.linkedById,
      linkItem.linkedByEmail,
      linkItem.linkedByName,
      linkItem.userId,
      linkItem.actorId,
    ]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim().toLowerCase());

    if (actorSet.size === 0 || ownerList.length === 0) return false;
    return ownerList.some((o) => actorSet.has(o));
  }

  async function handleUnlinkAssessment(
    linkId: string,
    linkItem?: {
      createdById?: string | null;
      createdByEmail?: string | null;
      createdByName?: string | null;
      linkedById?: string | null;
      linkedByEmail?: string | null;
      linkedByName?: string | null;
      userId?: string | null;
      actorId?: string | null;
    } | null
  ) {
    if (!canUnlinkAssessmentItem(linkItem)) {
      window.alert(
        "Anda hanya dapat melepaskan tautan yang dibuat oleh akun Anda sendiri (kecuali Admin, Katim, atau Verifikator)."
      );
      return;
    }
    if (!linkId) return;

    const okConfirm = window.confirm(
      "Lepaskan tautan dokumen ini dari penilaian/folder? Dokumen sumber tidak akan dihapus."
    );
    if (!okConfirm) return;

    try {
      let res = await fetch(
        `/api/assessments/link?id=${encodeURIComponent(linkId)}`,
        { method: "DELETE" }
      );
      if (!res.ok && res.status === 404) {
        res = await fetch(
          `/api/assessments/link/${encodeURIComponent(linkId)}`,
          { method: "DELETE" }
        );
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(
          (errData as { error?: string; message?: string }).error ||
            (errData as { error?: string; message?: string }).message ||
            "Gagal melepaskan tautan."
        );
      }

      window.location.reload();
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : "Terjadi kesalahan saat melepas tautan."
      );
    }
  }

  async function handleLinkAssessments(
    eventOrLinked?: unknown,
    message?: string
  ) {
    if (
      eventOrLinked &&
      typeof eventOrLinked === "object" &&
      "preventDefault" in eventOrLinked &&
      typeof (eventOrLinked as { preventDefault?: unknown }).preventDefault === "function"
    ) {
      (eventOrLinked as { preventDefault: () => void }).preventDefault();
    }
    const newlyLinked: string[] = Array.isArray(eventOrLinked)
      ? (eventOrLinked as string[])
      : [];
    try {
      if (newlyLinked.length > 0) {
        const addedRows: AssessmentLinkItem[] = newlyLinked.map((itemId) => ({
          id: `${selectedDocForLink}-${itemId}-${Date.now()}`,
          documentId: selectedDocForLink,
          assessmentItemId: itemId,
          linkedBy: String(__currentUserObj.id ?? ""),
          linkedAt: new Date().toISOString(),
        }));
        setLinks((prev) => [...prev, ...addedRows]);
      }
      setSelectedAssessmentIds([]);
      pushNotice(
        "success",
        "Penautan LKE Berhasil",
        message || "Tautan item penilaian LKE tersimpan.",
        "link"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Penautan Gagal",
        "Terjadi kesalahan jaringan saat menautkan penilaian LKE.",
        "link"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleEvaluateAssessment(item: AssessmentItem) {
    setBusyAction(true);

    const rawScore =
      evalScoreMap[item.id] !== undefined
        ? evalScoreMap[item.id]
        : item.currentScore !== null
          ? String(item.currentScore)
          : "";
    const nextStatus = evalStatusMap[item.id] ?? item.assessmentStatus;
    const nextNotes =
      evalNotesMap[item.id] !== undefined
        ? evalNotesMap[item.id]
        : (item.evaluatorNotes ?? "");

    try {
      const res = await fetch(`/api/assessments/${item.id}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentScore: rawScore === "" ? null : Number(rawScore),
          assessmentStatus: nextStatus,
          evaluatorNotes: nextNotes,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        pushNotice(
          "error",
          "Evaluasi Gagal",
          data.error || "Gagal menyimpan evaluasi penilaian LKE.",
          "general"
        );
      } else {
        setAssessments((prev) =>
          prev.map((row) => (row.id === item.id ? data.assessmentItem : row))
        );
        pushNotice(
          "success",
          "Evaluasi Tersimpan",
          data.message || "Evaluasi item penilaian LKE disimpan.",
          "general"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Evaluasi Gagal",
        "Terjadi kesalahan jaringan saat menyimpan evaluasi.",
        "general"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCreateShare(e: React.FormEvent) {
    e.preventDefault();
    if (!shareTargetId) return;
    setBusyAction(true);

    try {
      const res = await fetch("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType: shareTargetType,
          targetId: shareTargetId,
          expiresAt: shareExpiresAt
            ? new Date(shareExpiresAt).toISOString()
            : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushNotice(
          "error",
          "Buat Tautan Gagal",
          data.error || "Gagal membuat tautan berbagi.",
          "general"
        );
      } else {
        setShares((prev) => [data.share, ...prev]);
        setShareExpiresAt("");
        pushNotice(
          "success",
          "Tautan Berbagi Dibuat",
          `Tautan berbagi dibuat: ${data.share.sharePath}`,
          "general"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Buat Tautan Gagal",
        "Terjadi kesalahan jaringan saat membuat share link.",
        "general"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRevokeShare(shareId: string) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/shares/${shareId}/revoke`, {
        method: "PATCH",
      });
      const data = await res.json();
      if (!res.ok) {
        pushNotice(
          "error",
          "Cabut Tautan Gagal",
          data.error || "Gagal mencabut tautan berbagi.",
          "general"
        );
      } else {
        setShares((prev) =>
          prev.map((s) => (s.id === shareId ? { ...s, isRevoked: 1 } : s))
        );
        pushNotice(
          "success",
          "Tautan Dicabut",
          data.message || "Tautan berbagi dicabut.",
          "general"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Cabut Tautan Gagal",
        "Terjadi kesalahan jaringan saat mencabut share link.",
        "general"
      );
    } finally {
      setBusyAction(false);
    }
  }

  function parseUserRolesFromRow(u: WhitelistUserItem): AppRole[] {
    return parseRolesFromRowData(u);
  }

  function hasEffectiveCrossTeam(u: WhitelistUserItem): boolean {
    if (typeof u.effectiveCrossTeamAccess === "boolean") {
      return u.effectiveCrossTeamAccess;
    }
    const roles = parseUserRolesFromRow(u);
    const flag =
      typeof u.crossTeamAccess === "boolean"
        ? u.crossTeamAccess
        : u.crossTeamAccess === 1;
    return canAccessAllTimkers({
      roles,
      crossTeamAccess: flag,
    });
  }

  function startEditWhitelistUser(u: WhitelistUserItem) {
    const roles = parseUserRolesFromRow(u);
    const explicitFlag =
      typeof u.crossTeamAccess === "boolean"
        ? u.crossTeamAccess
        : u.crossTeamAccess === 1;
    setUserEmail(u.email);
    setUserName(u.name);
    setUserRoles(roles.length > 0 ? roles : ["pegawai"]);
    setUserTimker(normalizeTimker(u.timker) ?? "Timker 1");
    setUserCrossTeamAccess(explicitFlag);
    setUserActive(u.isActive === 1);
    pushNotice(
      "info",
      "Mode Edit Akun",
      `Memuat data ${u.email} ke form edit peran, Timker, & akses lintas timker.`,
      "user"
    );
  }

  async function handleToggleUserActive(u: WhitelistUserItem) {
    setBusyAction(true);
    const nextActive = u.isActive === 1 ? 0 : 1;
    const roles = parseUserRolesFromRow(u);
    const explicitFlag =
      typeof u.crossTeamAccess === "boolean"
        ? u.crossTeamAccess
        : u.crossTeamAccess === 1;

    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: u.email,
          name: u.name,
          role: u.role,
          roles,
          rolesJson: JSON.stringify(roles),
          timker: normalizeTimker(u.timker),
          crossTeamAccess: explicitFlag,
          isActive: nextActive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Ubah Status Gagal",
          data.error || "Gagal mengubah status akun.",
          "user"
        );
      } else {
        const saved: WhitelistUserItem = data.user ?? {
          ...u,
          isActive: nextActive,
        };
        setUsers((prev) =>
          prev.map((item) => (item.id === u.id ? saved : item))
        );
        await refreshUsersList();
        pushNotice(
          "success",
          "Status Akun Diperbarui",
          data.message ||
            `Akun ${u.email} ${nextActive === 1 ? "diaktifkan" : "dinonaktifkan"}.`,
          "user"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Ubah Status Gagal",
        "Terjadi kesalahan jaringan saat mengubah status akun.",
        "user"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteUser(u: WhitelistUserItem) {
    setBusyAction(true);

    try {
      const res = await fetch(`/api/users/${encodeURIComponent(u.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Hapus Akun Gagal",
          data.error || "Gagal menghapus akun.",
          "user"
        );
      } else {
        setUsers((prev) => prev.filter((item) => item.id !== u.id));
        pushNotice(
          "success",
          "Akun Dihapus",
          data.message || `Akun '${u.email}' dihapus.`,
          "user"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Hapus Akun Gagal",
        "Terjadi kesalahan jaringan saat menghapus akun.",
        "user"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    if (!userEmail.trim()) return;
    if (userRoles.length === 0) {
      pushNotice(
        "error",
        "Role Belum Dipilih",
        "Pilih minimal satu role untuk akun ini.",
        "user"
      );
      return;
    }

    setBusyAction(true);
    const normalizedRoles: AppRole[] = Array.from(new Set<AppRole>(userRoles));
    const primaryRole: UserRole = normalizedRoles[0];
    const normalizedTimker = normalizeTimker(userTimker);
    const effectiveFlag = canAccessAllTimkers({
      roles: normalizedRoles,
      crossTeamAccess: userCrossTeamAccess,
    });

    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmail.trim(),
          name: userName.trim(),
          role: primaryRole,
          roles: normalizedRoles,
          rolesJson: JSON.stringify(normalizedRoles),
          timker: normalizedTimker,
          crossTeamAccess: Boolean(userCrossTeamAccess),
          isActive: userActive ? 1 : 0,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        pushNotice(
          "error",
          "Simpan Akun Gagal",
          data.error || "Gagal menyimpan data whitelist.",
          "user"
        );
      } else {
        const savedUser: WhitelistUserItem = data.user;
        setUsers((prev) => {
          const exists = prev.some((u) => u.email === savedUser.email);
          return exists
            ? prev.map((u) => (u.email === savedUser.email ? savedUser : u))
            : [...prev, savedUser];
        });
        await refreshUsersList();
        setUserEmail("");
        setUserName("");
        setUserRoles(["pegawai"]);
        setUserTimker("Timker 1");
        setUserCrossTeamAccess(false);
        setUserActive(true);
        pushNotice(
          "success",
          "Akun Tersimpan",
          data.message || "Whitelist pengguna diperbarui.",
          "user"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Simpan Akun Gagal",
        "Terjadi kesalahan jaringan saat menyimpan pengguna.",
        "user"
      );
    } finally {
      setBusyAction(false);
    }
  }

  const [confirmPermanentFolder, setConfirmPermanentFolder] =
    useState<FolderItem | null>(null);

  const collectClientSubtreeIds = useCallback(
    (rootFolderId: string): string[] => {
      const result = new Set<string>([rootFolderId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const f of folders) {
          if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
            result.add(f.id);
            changed = true;
          }
        }
      }
      return Array.from(result);
    },
    [folders]
  );

  function canToggleFolderLock(folder: { id: string; name: string; pathLabel?: string }) {
    if (isAdmin || currentUserCrossTeam) return true;
    if (!isKatim) return false;
    const myTimker = extractTimkerKeyFromText(currentUserTimker);
    if (!myTimker) return false;
    const pathLabel = folder.pathLabel ?? folderPathById.get(folder.id) ?? folder.name;
    const key = extractTimkerKeyFromText(`${pathLabel} ${folder.name}`);
    return key === myTimker;
  }

  async function handleToggleFolderLock(
    folder: { id: string; name: string; pathLabel?: string },
    nextLocked: boolean
  ) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/folders/${encodeURIComponent(folder.id)}/lock`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locked: nextLocked }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          nextLocked ? "Gagal Mengunci Folder" : "Gagal Membuka Kunci",
          data.error || "Gagal mengubah status kunci folder.",
          "folder"
        );
        return;
      }
      const updatedVal = typeof data.isLocked === "number" ? data.isLocked : nextLocked ? 1 : 0;
      setFolders((prev) =>
        prev.map((item) => (item.id === folder.id ? { ...item, isLocked: updatedVal } : item))
      );
      await refreshAuditLogs();
      pushNotice(
        "success",
        nextLocked ? "Folder Dikunci" : "Kunci Folder Dibuka",
        data.message || `Status kunci '${folder.name}' diperbarui.`,
        "folder"
      );
    } catch {
      pushNotice(
        "error",
        "Kesalahan Jaringan",
        "Gagal menghubungi server saat mengubah status kunci folder.",
        "folder"
      );
    } finally {
      setBusyAction(false);
    }
  }
  async function handleArchiveFolderTree(folder: FolderItem) {
    if (!canViewArchived || busyAction) return;
    setBusyAction(true);
    const nowIso = new Date().toISOString();
    const subtreeIds = collectClientSubtreeIds(folder.id);
    const subtreeSet = new Set(subtreeIds);

    try {
      const res = await fetch(`/api/folders/${encodeURIComponent(folder.id)}/archive`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Arsipkan Folder Gagal",
          data.error || "Gagal memindahkan folder beserta isinya ke Arsip.",
          "folder"
        );
        return;
      }

      setFolders((prev) =>
        prev.map((f) =>
          subtreeSet.has(f.id)
            ? { ...f, isArchived: 1, archivedAt: nowIso, archivedBy: currentUser.email }
            : f
        )
      );
      setDocuments((prev) =>
        prev.map((d) =>
          subtreeSet.has(d.folderId)
            ? { ...d, isArchived: 1, archivedAt: nowIso, archivedBy: currentUser.email }
            : d
        )
      );
      if (explorerFolderId && subtreeSet.has(explorerFolderId)) {
        setExplorerFolderId("");
      }
      pushNotice(
        "success",
        "Folder Dipindahkan ke Arsip",
        data.message ||
          `Folder "${folder.name}" beserta seluruh isinya masuk ke daftar Arsip.`,
        "folder"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Arsipkan Folder Gagal",
        "Terjadi kesalahan jaringan saat mengarsipkan folder.",
        "folder"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRestoreFolderTree(folder: FolderItem) {
    if (!canViewArchived || busyAction) return;
    setBusyAction(true);
    const subtreeIds = collectClientSubtreeIds(folder.id);
    const subtreeSet = new Set(subtreeIds);

    try {
      const res = await fetch(`/api/folders/${encodeURIComponent(folder.id)}/restore`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Pulihkan Arsip Gagal",
          data.error || "Gagal memulihkan folder dari Arsip.",
          "folder"
        );
        return;
      }

      setFolders((prev) =>
        prev.map((f) => {
          if (!subtreeSet.has(f.id)) return f;
          const parentObj = f.parentId
            ? prev.find((p) => p.id === f.parentId)
            : null;
          return {
            ...f,
            parentId: parentObj && parentObj.isArchived === 1 ? null : f.parentId,
            isArchived: 0,
            archivedAt: null,
            archivedBy: null,
          };
        })
      );
      setDocuments((prev) =>
        prev.map((d) =>
          subtreeSet.has(d.folderId)
            ? { ...d, isArchived: 0, archivedAt: null, archivedBy: null }
            : d
        )
      );
      pushNotice(
        "success",
        "Arsip Dipulihkan",
        data.message ||
          `Folder "${folder.name}" beserta seluruh isinya berhasil dipulihkan.`,
        "folder"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Pulihkan Arsip Gagal",
        "Terjadi kesalahan jaringan saat memulihkan folder.",
        "folder"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handlePermanentDeleteFolderTree(folder: FolderItem) {
    if (!canPermanentDelete || busyAction) return;
    setBusyAction(true);
    const subtreeIds = collectClientSubtreeIds(folder.id);
    const subtreeSet = new Set(subtreeIds);

    try {
      const res = await fetch(
        `/api/folders/${encodeURIComponent(folder.id)}/permanent`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Hapus Permanen Gagal",
          data.error || "Gagal menghapus permanen folder.",
          "delete"
        );
        return;
      }

      setFolders((prev) => prev.filter((f) => !subtreeSet.has(f.id)));
      setDocuments((prev) => prev.filter((d) => !subtreeSet.has(d.folderId)));
      setConfirmPermanentFolder(null);
      pushNotice(
        "success",
        "Dihapus Permanen",
        data.message ||
          `Folder "${folder.name}" beserta seluruh isinya dihapus permanen.`,
        "delete"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Hapus Permanen Gagal",
        "Terjadi kesalahan jaringan saat menghapus permanen folder.",
        "delete"
      );
    } finally {
      setBusyAction(false);
    }
  }

  const toggleSelectArchivedFolder = useCallback((folderId: string) => {
    setSelectedArchivedFolderIds((prev) =>
      prev.includes(folderId)
        ? prev.filter((id) => id !== folderId)
        : [...prev, folderId]
    );
  }, []);

  const toggleSelectAllArchivedFolders = useCallback(() => {
    setSelectedArchivedFolderIds((prev) => {
      const allIds = archivedFoldersList.map((f) => f.id);
      if (allIds.length === 0) return [];
      const allSelected = allIds.every((id) => prev.includes(id));
      return allSelected ? [] : allIds;
    });
  }, [archivedFoldersList]);

  async function handleBulkRestoreArchivedFolders() {
    if (!canViewArchived || busyAction || selectedArchivedFolderIds.length === 0) return;
    setBusyAction(true);

    const targets = archivedFoldersList.filter((f) =>
      selectedArchivedFolderIds.includes(f.id)
    );
    let successCount = 0;
    let failCount = 0;

    try {
      for (const folder of targets) {
        const subtreeIds = collectClientSubtreeIds(folder.id);
        const subtreeSet = new Set(subtreeIds);
        try {
                    const res = await fetch(
            `/api/folders/${encodeURIComponent(folder.id)}/restore`,
            { method: "POST" }
          );
          if (!res.ok) {
            failCount += 1;
            continue;
          }
          successCount += 1;
          setFolders((prev) =>
            prev.map((f) => {
              if (!subtreeSet.has(f.id)) return f;
              const parentObj = f.parentId
                ? prev.find((p) => p.id === f.parentId)
                : null;
              return {
                ...f,
                parentId: parentObj && parentObj.isArchived === 1 ? null : f.parentId,
                isArchived: 0,
                archivedAt: null,
                archivedBy: null,
              };
            })
          );
          setDocuments((prev) =>
            prev.map((d) =>
              subtreeSet.has(d.folderId)
                ? { ...d, isArchived: 0, archivedAt: null, archivedBy: null }
                : d
            )
          );
        } catch {
          failCount += 1;
        }
      }

      setSelectedArchivedFolderIds((prev) =>
        prev.filter((id) => !targets.some((t) => t.id === id))
      );

      if (successCount > 0 && failCount === 0) {
        pushNotice(
          "success",
          "Arsip Dipulihkan",
          `${successCount} folder arsip beserta isinya berhasil dipulihkan.`,
          "folder"
        );
      } else if (successCount > 0) {
        pushNotice(
          "info",
          "Pemulihan Sebagian",
          `${successCount} folder berhasil dipulihkan, ${failCount} folder gagal dipulihkan.`,
          "folder"
        );
      } else {
        pushNotice(
          "error",
          "Pulihkan Arsip Gagal",
          "Gagal memulihkan folder arsip yang dipilih.",
          "folder"
        );
      }

      if (successCount > 0) {
        await refreshAuditLogs();
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleBulkPermanentDeleteArchivedFolders() {
    if (!canPermanentDelete || busyAction || selectedArchivedFolderIds.length === 0) return;
    setBusyAction(true);

    const targets = archivedFoldersList.filter((f) =>
      selectedArchivedFolderIds.includes(f.id)
    );
    let successCount = 0;
    let failCount = 0;

    try {
      for (const folder of targets) {
        const subtreeIds = collectClientSubtreeIds(folder.id);
        const subtreeSet = new Set(subtreeIds);
        try {
                    const res = await fetch(
            `/api/folders/${encodeURIComponent(folder.id)}/permanent`,
            { method: "DELETE" }
          );
          if (!res.ok) {
            failCount += 1;
            continue;
          }
          successCount += 1;
          setFolders((prev) => prev.filter((f) => !subtreeSet.has(f.id)));
          setDocuments((prev) => prev.filter((d) => !subtreeSet.has(d.folderId)));
        } catch {
          failCount += 1;
        }
      }

      setSelectedArchivedFolderIds((prev) =>
        prev.filter((id) => !targets.some((t) => t.id === id))
      );
      setConfirmBulkPermanentDelete(false);

      if (successCount > 0 && failCount === 0) {
        pushNotice(
          "success",
          "Dihapus Permanen",
          `${successCount} folder arsip beserta isinya dihapus permanen.`,
          "delete"
        );
      } else if (successCount > 0) {
        pushNotice(
          "info",
          "Penghapusan Sebagian",
          `${successCount} folder dihapus permanen, ${failCount} folder gagal dihapus.`,
          "delete"
        );
      } else {
        pushNotice(
          "error",
          "Hapus Permanen Gagal",
          "Gagal menghapus permanen folder arsip yang dipilih.",
          "delete"
        );
      }

      if (successCount > 0) {
        await refreshAuditLogs();
      }
    } finally {
      setBusyAction(false);
    }
  }

  const toggleSelectDoc = useCallback((docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }, []);

  const selectAllDocs = useCallback((docs: DocumentItem[]) => {
    setSelectedDocIds(docs.map((d) => d.id));
  }, []);

  const clearSelectedDocs = useCallback(() => {
    setSelectedDocIds([]);
  }, []);

  function openBulkLinkModal(docsToLink: DocumentItem[]) {
    if (docsToLink.length === 0) return;
    setBulkLinkingDocs(docsToLink);
    setBulkLinkTargetFolderId(penilaianTargetFolders[0]?.id ?? "");
  }

  async function handleConfirmBulkLink(e: React.FormEvent) {
    e.preventDefault();
    if (bulkLinkingDocs.length === 0 || !bulkLinkTargetFolderId) return;

    setBusyAction(true);
    const targetFolderObj = folderById.get(bulkLinkTargetFolderId);
    const targetPath =
      hierarchicalFoldersMemoPath.get(bulkLinkTargetFolderId) ??
      targetFolderObj?.name ??
      bulkLinkTargetFolderId;

    try {
      const res = await fetch("/api/folders/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentIds: bulkLinkingDocs.map((d) => d.id),
          targetFolderId: bulkLinkTargetFolderId,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushNotice(
          "error",
          "Penautan Massal Gagal",
          data.error || `Gagal menautkan dokumen (HTTP ${res.status}).`,
          "link"
        );
        return;
      }

      const addedRows: FolderLinkItem[] = Array.isArray(data.links)
        ? data.links
        : bulkLinkingDocs.map((d) => ({
            id: `${d.id}-${bulkLinkTargetFolderId}-${Date.now()}`,
            documentId: d.id,
            targetFolderId: bulkLinkTargetFolderId,
            linkedBy: currentUser.id,
            linkedAt: new Date().toISOString(),
          }));

      setFolderLinksState((prev) => {
        const existingKeys = new Set(
          prev.map((x) => `${x.documentId}::${x.targetFolderId}`)
        );
        const fresh = addedRows.filter(
          (r) => !existingKeys.has(`${r.documentId}::${r.targetFolderId}`)
        );
        return [...prev, ...fresh];
      });

      setBulkLinkingDocs([]);
      setBulkLinkTargetFolderId("");
      clearSelectedDocs();
      await refreshFolderLinksList();
      pushNotice(
        "success",
        "Penautan Massal Berhasil",
        data.message ||
          `${bulkLinkingDocs.length} shortcut berhasil dibuat di "${targetPath}".`,
        "link"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Penautan Massal Gagal",
        "Terjadi kesalahan jaringan saat menautkan dokumen.",
        "link"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleBulkDeleteSelected(docsToDelete: DocumentItem[]) {
    if (docsToDelete.length === 0 || busyAction) return;
    const permittedDocs = docsToDelete.filter((doc) => canDeleteDocumentItem(doc));
    for (const doc of permittedDocs) {
      await handleDeleteDocument(doc);
    }
    clearSelectedDocs();
  }

  async function handleBulkVerifySelected(
    docsToVerify: DocumentItem[],
    status: "verified" | "revision" | "rejected"
  ) {
    if (docsToVerify.length === 0 || busyAction) return;
    for (const doc of docsToVerify) {
      await handleVerifyDocument(doc.id, status);
    }
    clearSelectedDocs();
  }

  const folderPathById = hierarchicalFoldersMemoPath;

  const deepLinkHandledRef = useRef(false);
  const [deepLinkDocId, setDeepLinkDocId] = useState<string | null>(null);
  const [deepLinkModalOpen, setDeepLinkModalOpen] = useState(false);
  const [deepLinkEmbedPreview, setDeepLinkEmbedPreview] = useState(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetFolderId = params.get("folderId");
    const targetDocId = params.get("docId");
    if (!targetFolderId && !targetDocId) return;

    const matchedDoc =
      documents.find((d) => d.id === targetDocId) ??
      visibleDocuments.find((d) => d.id === targetDocId);

    if (!matchedDoc && documents.length === 0) return;

    deepLinkHandledRef.current = true;
    const resolvedFolderId = targetFolderId || matchedDoc?.folderId || "";
    const folderPath = resolvedFolderId ? (folderPathById.get(resolvedFolderId) ?? "") : "";
    const timkerMatch = folderPath.match(/TIMKER\s*([1-6])/i);
    queueMicrotask(() => {
      setActiveTab("folder_explorer");
      if (resolvedFolderId) {
        setExplorerFolderId(resolvedFolderId);
        if (timkerMatch) {
          setSelectedTimkerId(timkerMatch[1]);
        }
      }
    });

    if (!matchedDoc) {
      queueMicrotask(() => {
        pushNotice(
          "error",
          "Dokumen Tidak Ditemukan",
          "Dokumen pada tautan tidak tersedia atau tidak memiliki akses."
        );
      });
      return;
    }

    const isVisible = visibleDocuments.some((d) => d.id === matchedDoc.id);
    if (!isVisible) {
      queueMicrotask(() => {
        pushNotice(
          "error",
          "Akses Dibatasi",
          "Dokumen berada di cabang terkunci atau di luar hak akses timker Anda."
        );
      });
      return;
    }

    const matchedDocId = matchedDoc.id;
    const previewHref = getDriveDocPreviewHref(matchedDoc);
    queueMicrotask(() => {
      setDeepLinkDocId(matchedDocId);
      setDeepLinkModalOpen(true);
      setDeepLinkEmbedPreview(false);
    });
    if (previewHref) {
      let opened: Window | null = null;
      try {
        opened = window.open(previewHref, "_blank", "noopener,noreferrer");
      } catch {
        opened = null;
      }
      if (!opened) {
        queueMicrotask(() => {
          pushNotice(
            "info",
            "Preview Menunggu Klik",
            "Popup diblokir browser. Gunakan tombol Buka Preview pada banner dokumen target."
          );
        });
      }
    }
  }, [documents, visibleDocuments, folderPathById, pushNotice]);

  const childrenByParentAll = useMemo(() => {
    const map = new Map<string | null, FolderItem[]>();
    for (const f of folders) {
      const pKey = f.parentId && folderById.has(f.parentId) ? f.parentId : null;
      const list = map.get(pKey) ?? [];
      list.push(f);
      map.set(pKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.name.localeCompare(b.name, "id", { sensitivity: "base" })
      );
    }
    return map;
  }, [folders, folderById]);

  const docCountByFolder = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of visibleDocuments) {
      if (d.isArchived === 1) continue;
      map.set(d.folderId, (map.get(d.folderId) ?? 0) + 1);
    }
    for (const fl of folderLinksState) {
      const doc = docById.get(fl.documentId);
      if (doc && doc.isArchived !== 1) {
        map.set(fl.targetFolderId, (map.get(fl.targetFolderId) ?? 0) + 1);
      }
    }
    return map;
  }, [visibleDocuments, folderLinksState, docById]);

  const timkerCards = useMemo(() => {
    const matched = folders.filter((f) =>
      /^timker\s*[1-6]\b/i.test(f.name.trim())
    );
    matched.sort((a, b) =>
      a.name.localeCompare(b.name, "id", { sensitivity: "base" })
    );
    return matched;
  }, [folders]);

  const lockedFolders = useMemo(() => {
    const base = hierarchicalFolders.filter((f) => f.isLocked);
    if (isAdmin || currentUserCrossTeam) return base;
    const myTimker = extractTimkerKeyFromText(currentUserTimker);
    if (!myTimker) return [];
    return base.filter((f) => {
      const key = extractTimkerKeyFromText(f.name);
      return key === myTimker;
    });
  }, [hierarchicalFolders, isAdmin, currentUserCrossTeam, currentUserTimker]);

  const searchedDocuments = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    if (!kw) return [];
    return sortedDocuments.filter(
      (d) =>
        d.title.toLowerCase().includes(kw) ||
        d.fileName.toLowerCase().includes(kw)
    );
  }, [sortedDocuments, searchKeyword]);

  const explorerDocs = useMemo<ResolvedDocumentItem[]>(() => {
    if (!explorerFolderId) return [];

    if (penilaianBranchIds.has(explorerFolderId)) {
      const seen = new Set<string>();
      const linkedList: ResolvedDocumentItem[] = [];
      for (const fl of folderLinksState) {
        if (fl.targetFolderId !== explorerFolderId) continue;
        const doc = docById.get(fl.documentId);
        if (doc && doc.isArchived !== 1 && !seen.has(doc.id)) {
          seen.add(doc.id);
          linkedList.push(doc);
        }
      }
      for (const doc of sortedDocuments) {
        if (
          doc.folderId === explorerFolderId &&
          doc.isArchived !== 1 &&
          !seen.has(doc.id)
        ) {
          seen.add(doc.id);
          linkedList.push(doc);
        }
      }
      return linkedList;
    }

    const subtreeIds = new Set(collectDescendantFolderIds(explorerFolderId));
    return sortedDocuments.filter(
      (d) => subtreeIds.has(d.folderId) && d.isArchived !== 1
    );
  }, [
    explorerFolderId,
    penilaianBranchIds,
    folderLinksState,
    docById,
    sortedDocuments,
    collectDescendantFolderIds,
  ]);

  const linkedDocsByAssessment = useMemo(() => {
    const map = new Map<string, ResolvedDocumentItem[]>();
    for (const l of links) {
      const doc = docById.get(l.documentId);
      if (!doc) continue;
      const list = map.get(l.assessmentItemId) ?? [];
      if (!list.some((x) => x.id === doc.id)) list.push(doc);
      map.set(l.assessmentItemId, list);
    }
    return map;
  }, [links, docById]);

  const mainPenilaianButtons = useMemo(() => {
    const topPenilaianFolders = penilaianTargetFolders.filter(
      (f) =>
        !f.parentId || !penilaianTargetFolders.some((p) => p.id === f.parentId)
    );

    const seen = new Set<string>();
    const result: string[] = [];

    for (const f of topPenilaianFolders) {
      const trimmed = f.name.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    }

    for (const cat of MAIN_PENILAIAN_CATEGORIES) {
      const key = cat.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(cat);
      }
    }

    return result;
  }, [penilaianTargetFolders]);

  const selectedPenilaianCategoryRoot = useMemo<FolderItem | null>(() => {
    if (!activePenilaianSubfolder) return null;
    const target = activePenilaianSubfolder.trim().toLowerCase();
    return (
      penilaianTargetFolders.find(
        (f) => f.name.trim().toLowerCase() === target
      ) ?? null
    );
  }, [activePenilaianSubfolder, penilaianTargetFolders]);

  const activePenilaianFolderDocs = useMemo<ResolvedDocumentItem[]>(() => {
    if (
      !selectedPenilaianNodeId ||
      !penilaianBranchIds.has(selectedPenilaianNodeId)
    ) {
      return [];
    }

    const targetSubtreeIds = new Set(
      collectDescendantFolderIds(selectedPenilaianNodeId)
    );
    const seen = new Set<string>();
    const list: ResolvedDocumentItem[] = [];

    for (const fl of folderLinksState) {
      if (!targetSubtreeIds.has(fl.targetFolderId)) continue;
      const doc = docById.get(fl.documentId);
      if (doc && doc.isArchived !== 1 && !seen.has(doc.id)) {
        seen.add(doc.id);
        list.push({
          ...doc,
          effectiveStatus: doc.isShortcut ? "verified" : doc.effectiveStatus,
        });
      }
    }

    for (const doc of sortedDocuments) {
      if (
        targetSubtreeIds.has(doc.folderId) &&
        penilaianBranchIds.has(doc.folderId) &&
        doc.isArchived !== 1 &&
        !seen.has(doc.id)
      ) {
        seen.add(doc.id);
        list.push({
          ...doc,
          effectiveStatus: doc.isShortcut ? "verified" : doc.effectiveStatus,
        });
      }
    }

    for (const sc of linkedFolderShortcuts) {
      if (!targetSubtreeIds.has(sc.targetFolderId)) continue;
      const virtualId = `folder-shortcut-${sc.id}`;
      if (seen.has(virtualId)) continue;
      seen.add(virtualId);
      const srcFolder = folderById.get(sc.sourceFolderId);
      list.push({
        id: virtualId,
        title: sc.name || srcFolder?.name || "Folder Tertaut",
        fileName: `[Folder] ${sc.name || srcFolder?.name || sc.sourceFolderId}`,
        mimeType: "application/vnd.google-apps.shortcut",
        fileSizeBytes: 0,
        googleDriveFileId: sc.id,
        googleDriveViewLink: srcFolder?.googleDriveFolderId ? `https://drive.google.com/drive/folders/${srcFolder.googleDriveFolderId}` : null,
        folderId: sc.targetFolderId,
        uploadedBy: currentUser.email,
        createdByLabel: "Tautan Folder",
        verificationStatus: "verified",
        verificationNotes: null,
        verifiedBy: null,
        verifiedAt: null,
        deleteRequested: false,
        deleteRequestedBy: null,
        deleteRequestedAt: null,
        isArchived: 0,
        archivedAt: null,
        archivedBy: null,
        createdAt: sc.linkedAt,
        updatedAt: sc.linkedAt,
        isShortcut: true,
        targetDocumentId: null,
        effectiveStatus: "verified",
        effectiveSizeBytes: 0,
        effectiveNotes: null,
        isDuplicateCopy: false,
      } as ResolvedDocumentItem);
    }

    return list;
  }, [
    selectedPenilaianNodeId,
    penilaianBranchIds,
    collectDescendantFolderIds,
    folderLinksState,
    docById,
    sortedDocuments,
  ]);

  const handleSelectMainPenilaian = useCallback(
    (categoryName: string) => {
      const isSame =
        activePenilaianSubfolder?.toLowerCase() === categoryName.toLowerCase();
      if (isSame) {
        setActivePenilaianSubfolder(null);
        setSelectedPenilaianNodeId("");
        return;
      }

      const target = categoryName.trim().toLowerCase();
      const matchedRoot = penilaianTargetFolders.find(
        (f) => f.name.trim().toLowerCase() === target
      );

      setActivePenilaianSubfolder(categoryName);
      setLkeKategoriFilter(categoryName);
      setLkeKomponenFilter("");
      setLkeSubKomponenFilter("");

      if (matchedRoot) {
        setSelectedPenilaianNodeId(matchedRoot.id);
      } else {
        setSelectedPenilaianNodeId("");
      }
    },
    [activePenilaianSubfolder, penilaianTargetFolders]
  );

  const unreadEvaluatorAlertCount = useMemo(
    () => evaluatorAlerts.filter((a) => !a.read).length,
    [evaluatorAlerts]
  );

  const sidebarMenu: Array<{
    id: ActiveTab;
    label: string;
    visible: boolean;
  }> = [
    { id: "documents", label: "Dokumen & Upload", visible: !isAuditorOnlyActive },
{ id: "folder_explorer", label: "Isi Folder", visible: !isAuditorOnlyActive },
{
  id: "assessments",
  label: "Penilaian & Tautan",
  visible: canViewAssessmentMenu,
},
{ id: "register", label: "Register & Export", visible: !isAuditorOnlyActive },
{
  id: "locked_folders",
  label: "Folder Terkunci",
  visible: !isAuditorOnlyActive && canViewLockedFolders,
},
{ id: "shares", label: "Berbagi Terbatas", visible: !isAuditorOnlyActive && canManageShares },
{ id: "users", label: "Whitelist & Role", visible: !isAuditorOnlyActive && canManageUsers },
{ id: "audit", label: "Log Aktivitas", visible: !isAuditorOnlyActive && canViewAuditLogs },
{
  id: "archived",
  label: "Arsip",
  visible: !isAuditorOnlyActive && canViewArchived,
},
  ];

  function handleSelectTimkerCard(timkerId: string) {
    setSelectedTimkerId(timkerId);
    setExplorerFolderId(timkerId);
    setExpandedExplorerLinkDocId(null);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {activeReviewDoc ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-teal-200 bg-white p-5 shadow-2xl space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <span className="inline-block rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-900">
                  {activeReviewDoc.deleteRequested
                    ? "VERIFIKASI HAPUS"
                    : "VERIFIKASI DOKUMEN"}
                </span>
                <h3 className="mt-1 text-sm font-bold text-teal-950 truncate">
                  {activeReviewDoc.fileName || activeReviewDoc.title}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {getActualMasterDataFolderPath(
                    activeReviewDoc,
                    folderPathById,
                    folderById,
                    rawDocById,
                    documents
                  )}{" "}
                  • {(activeReviewDoc.effectiveSizeBytes / 1024).toFixed(1)} KB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewingDocId(null)}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
              <span>
                Status saat ini:{" "}
                <strong className="uppercase text-teal-900">
                  {activeReviewDoc.effectiveStatus}
                </strong>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {getDriveDocPreviewHref(activeReviewDoc) ? (
                  <a
                    href={getDriveDocPreviewHref(activeReviewDoc) ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Preview Drive
                  </a>
                ) : null}
                {getDriveDocFolderHref(activeReviewDoc, folderById) ? (
                  <a
                    href={getDriveDocFolderHref(activeReviewDoc, folderById) ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Folder Drive
                  </a>
                ) : null}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Catatan pemeriksaan / alasan revisi / penolakan
              </label>
              <input
                type="text"
                value={reviewModalNotes}
                onChange={(e) => setReviewModalNotes(e.target.value)}
                placeholder="Catatan pemeriksaan / alasan revisi / penolakan"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setReviewingDocId(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Tutup
              </button>

              {canUserVerifySpecificDoc(activeReviewDoc) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handleVerifyDocument(
                        activeReviewDoc.id,
                        "verified",
                        reviewModalNotes
                      )
                    }
                    className="rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                  >
                    Setujui (Verifikasi)
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handleVerifyDocument(
                        activeReviewDoc.id,
                        "revision",
                        reviewModalNotes
                      )
                    }
                    className="rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    Revisi
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handleVerifyDocument(
                        activeReviewDoc.id,
                        "rejected",
                        reviewModalNotes
                      )
                    }
                    className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                  >
                    Tolak
                  </button>
                </div>
              ) : (
                <span className="text-xs text-slate-500">
                  Hanya verifikator/katim/admin yang dapat memproses aksi.
                </span>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {linkingDoc ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-teal-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-teal-950">
                  Tautkan Dokumen ke Subfolder PENILAIAN (Shortcut)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  Dokumen:{" "}
                  <span className="font-semibold text-slate-800">
                    {linkingDoc.fileName || linkingDoc.title}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkingDoc(null)}
                className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-slate-800">
                  Lokasi Tautan Aktif
                </p>
                <span className="text-[10px] text-slate-500">
                  Melepas tautan tidak menghapus dokumen master
                </span>
              </div>
              {(() => {
                const activeLinks = (Array.isArray(folderLinksState) ? folderLinksState : []).filter(
                  (lnk: { documentId?: string; docId?: string }) =>
                    (lnk.documentId || lnk.docId) === linkingDoc.id
                );
                if (activeLinks.length === 0) {
                  return (
                    <p className="text-[11px] text-slate-500">
                      Belum ada tautan shortcut aktif untuk dokumen ini.
                    </p>
                  );
                }
                return (
                  <ol className="space-y-1.5 text-xs">
                    {activeLinks.map(
                      (
                        lnk: {
                          id?: string;
                          linkId?: string;
                          shortcutId?: string;
                          targetFolderId?: string;
                          folderId?: string;
                          targetPath?: string;
                          folderName?: string;
                        },
                        idx: number
                      ) => {
                        const targetFolderId = lnk.targetFolderId || lnk.folderId || "";
                        const label =
                          lnk.targetPath ||
                          hierarchicalFoldersMemoPath.get(targetFolderId) ||
                          lnk.folderName ||
                          folderById.get(targetFolderId)?.name ||
                          "Folder Penilaian";
                        const rowKey = `modal-unlink-${linkingDoc.id}-${lnk.id || lnk.linkId || targetFolderId}-${idx}`;
                        const isBusy = unlinkingKey === rowKey || busyAction;
                        return (
                          <li
                            key={rowKey}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                          >
                            <span className="min-w-0 truncate text-[11px] text-slate-700">
                              <strong className="font-semibold text-slate-900 mr-1">
                                {idx + 1}.
                              </strong>
                              {label}
                            </span>
                            <button
                              type="button"
                              disabled={isBusy || !targetFolderId}
                              onClick={() =>
                                handleUnlinkTarget({
                                  key: rowKey,
                                  linkId: lnk.linkId || lnk.id,
                                  documentId: linkingDoc.id,
                                  targetFolderId,
                                  shortcutId: lnk.shortcutId,
                                  label,
                                })
                              }
                              className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {unlinkingKey === rowKey ? "Melepas..." : "Lepas"}
                            </button>
                          </li>
                        );
                      }
                    )}
                  </ol>
                );
              })()}
            </div>
            <form onSubmit={handleLinkToPenilaianFolder} className="space-y-4">
              <CascadingFolderSelect
                folders={penilaianTargetFolders}
                value={linkTargetFolderId}
                onChange={setLinkTargetFolderId}
                label="Pilih Subfolder Penilaian (COI, GPG, PEKPPP, PIPK, PPID, SPIP, WBK, dll.)"
                allowEmpty
                emptyLabel="-- Pilih Subfolder Penilaian --"
                emptyStateText="Belum ada subfolder di dalam folder PENILAIAN."
              />

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLinkingDoc(null)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyAction || !linkTargetFolderId}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  Tautkan Sekarang
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {bulkLinkingDocs.length > 0 ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-teal-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-teal-950">
                  Tautkan {bulkLinkingDocs.length} Dokumen ke Subfolder PENILAIAN
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {bulkLinkingDocs.map((d) => d.fileName || d.title).join(", ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkLinkingDocs([])}
                className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmBulkLink} className="space-y-4">
              <CascadingFolderSelect
                folders={penilaianTargetFolders}
                value={bulkLinkTargetFolderId}
                onChange={setBulkLinkTargetFolderId}
                label="Pilih Subfolder Penilaian Tujuan"
                allowEmpty
                emptyLabel="-- Pilih Subfolder Penilaian --"
                emptyStateText="Belum ada subfolder di dalam folder PENILAIAN."
              />

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBulkLinkingDocs([])}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyAction || !bulkLinkTargetFolderId}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  Tautkan ({bulkLinkingDocs.length})
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {sidebarOpen ? (
        <div
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-slate-950/45 md:hidden"
        />
      ) : null}

      {sidebarOpen ? (
        <aside
          aria-label="Navigasi Utama"
          className="fixed inset-y-0 left-0 z-40 w-56 border-r border-teal-900/15 bg-gradient-to-b from-teal-900 via-teal-800 to-emerald-900 text-white flex flex-col justify-between shadow-xl overflow-y-auto"
        >
          <div className="p-3 flex-1 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-1.5 border-b border-white/15 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                {!logoMissing ? (
                  <img
                    src="/logo.png"
                    alt="Logo Bank Data"
                    onError={() => setLogoMissing(true)}
                    className="h-9 w-9 shrink-0 rounded-xl bg-white p-1 object-contain shadow-xs"
                  />
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-xs font-extrabold text-teal-900 shadow-xs">
                    BKK
                  </div>
                )}
                <div className="min-w-0">
                  <div
                    title="Bank Data Kantor"
                    className="text-xs font-bold leading-tight truncate text-white"
                  >
                    Bank Data Kantor
                  </div>
                  <div
                    title="BKK Panjang"
                    className="text-[10px] leading-tight truncate text-emerald-100/90"
                  >
                    BKK Panjang
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Tutup Sidebar"
                title="Sembunyikan sidebar"
                className="shrink-0 rounded-md bg-white/10 px-1.5 py-1 text-[10px] font-semibold text-teal-100 hover:bg-white/20 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <nav aria-label="Menu Modul" className="space-y-1 pt-1">
              <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-emerald-200/80">
                Menu
              </p>
              <div className="mt-1.5 space-y-0.5">
                {sidebarMenu
                  .filter((item) => item.visible)
                  .map((item) => {
                    const isActive = activeTab === item.id;
                    const badgeCount =
                      item.id === "documents"
                        ? sortedDocuments.length
                        : item.id === "locked_folders"
                          ? lockedFolders.length
                          : item.id === "assessments"
                            ? penilaianTargetFolders.length + assessments.length
                            : null;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          if (
                            typeof window !== "undefined" &&
                            window.innerWidth < 768
                          ) {
                            setSidebarOpen(false);
                          }
                        }}
                        aria-current={isActive ? "page" : undefined}
                        title={item.label}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold transition cursor-pointer ${
                          isActive
                            ? "bg-white text-teal-950 shadow-2xs"
                            : "text-teal-50 hover:bg-white/10"
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        {badgeCount !== null ? (
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              isActive
                                ? "bg-teal-100 text-teal-900"
                                : "bg-white/15 text-emerald-100"
                            }`}
                          >
                            {badgeCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
              </div>
            </nav>
            <div className="mt-auto pt-3">
              <div className="rounded-xl border border-white/15 bg-black/15 p-2.5 space-y-2">
                <div className="text-[11px] space-y-0.5">
                  {currentUser.name ? (
                    <div
                      title={currentUser.name}
                      className="font-bold truncate text-white"
                    >
                      {currentUser.name}
                    </div>
                  ) : null}
                  <div
                    title={currentUser.email}
                    className="text-[10px] truncate text-emerald-100/90"
                  >
                    {currentUser.email}
                  </div>
                  <div className="pt-1">
                    <ActiveRoleSwitcher
                      roles={userRolesList}
                      activeRole={effectiveRole}
                      variant="sidebar"
                    />
                  </div>
                  <div className="pt-1 flex flex-wrap items-center gap-1">
                    {currentUserTimker ? (
                      <span className="inline-block rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {currentUserTimker}
                      </span>
                    ) : null}
                    {currentUserCrossTeam ? (
                      <span className="inline-block rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100">
                        Lintas Timker
                      </span>
                    ) : null}
                  </div>
                </div>

                <form action={onSignOut}>
                  <button
                    type="submit"
                    className="w-full rounded-lg border border-white/25 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-red-600 hover:border-red-500 cursor-pointer"
                  >
                    Keluar
                  </button>
                </form>
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      <div
        className={`min-w-0 flex flex-col transition-[padding] duration-150 ${
          sidebarOpen ? "md:pl-56" : "md:pl-0"
        }`}
      >
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {!sidebarOpen ? (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                Menu
              </button>
            ) : null}
            <div>
              <h1 className="text-base font-bold text-teal-950">
                {sidebarMenu.find((m) => m.id === activeTab)?.label ??
                  "Bank Data Kantor"}
              </h1>
              <p className="text-[11px] text-slate-500">
                Master Data (Timker 1–6) &amp; Penilaian
                {currentUserTimker ? ` • ${currentUserTimker}` : ""}
                {currentUserCrossTeam ? " • Akses Lintas Timker" : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">

{(() => {
              const badgeCount =
                (canViewVerificationBell ? totalPendingVerificationCount : 0) +
                myActionDocs.length +
                (canViewEvaluatorNotif ? unreadEvaluatorAlertCount : 0);
              const isOpen = showVerificationBellPanel || showEvaluatorAlerts;
              return (
                <button
                  type="button"
                  onClick={() => {
                    const nextOpen = !isOpen;
                    setShowVerificationBellPanel(nextOpen);
                    if (canViewEvaluatorNotif) {
                      setShowEvaluatorAlerts(nextOpen && evaluatorAlerts.length > 0);
                      if (nextOpen) {
                        setEvaluatorAlerts((prev) =>
                          prev.map((item) => ({ ...item, read: true }))
                        );
                      }
                    }
                    if (nextOpen) {
                      requestAnimationFrame(() => {
                        verificationPanelRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        });
                      });
                    }
                  }}
                  aria-label="Notifikasi"
                  title="Notifikasi"
                  className={
                    badgeCount > 0
                      ? "relative rounded-xl border border-amber-300 bg-gradient-to-br from-amber-50 via-orange-50 to-rose-100 px-3 py-1.5 text-amber-800 shadow-sm ring-2 ring-amber-400/30 hover:from-amber-100 hover:to-rose-200 hover:border-rose-300 cursor-pointer flex items-center gap-1.5 transition-all"
                      : "relative rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50 via-indigo-50 to-violet-100 px-3 py-1.5 text-indigo-700 hover:from-sky-100 hover:to-violet-200 cursor-pointer flex items-center gap-1.5 transition-all"
                  }
                >
                  <span className="relative flex items-center justify-center">
                    <svg
                      className={
                        badgeCount > 0
                          ? "h-4 w-4 text-amber-600 drop-shadow-[0_1px_1px_rgba(217,119,6,0.25)]"
                          : "h-4 w-4 text-indigo-600"
                      }
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M12 2a7 7 0 0 0-7 7v4.29l-1.71 1.7A1 1 0 0 0 4 17h16a1 1 0 0 0 .71-1.71L19 13.29V9a7 7 0 0 0-7-7Zm0 20a3 3 0 0 0 2.83-2H9.17A3 3 0 0 0 12 22Z" />
                    </svg>
                    {badgeCount > 0 ? (
                      <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" />
                    ) : null}
                  </span>
                  {badgeCount > 0 ? (
                    <span className="rounded-full bg-gradient-to-r from-rose-600 to-amber-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-xs">
                      {badgeCount}
                    </span>
                  ) : null}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={jumpToSearch}
              className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 cursor-pointer"
            >
              Cari File
            </button>
            {canUploadDoc ? (
              <button
                type="button"
                onClick={jumpToUpload}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                Upload File
              </button>
            ) : null}
            {canSyncFolders ? (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  void handleSyncDriveFolders(); window.scrollTo({ top: 0, behavior: "smooth" });
                  requestAnimationFrame(() => {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  });
                }}
                className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
              >
                {busyAction ? "Menyinkronkan..." : "Sinkronisasi Folder"}
              </button>
            ) : null}
          </div>
        </header>

        <main className="w-full max-w-7xl mx-auto p-4 sm:p-5 space-y-5">
          {showVerificationBellPanel ? (
            <section ref={verificationPanelRef} className="rounded-xl border border-amber-200 bg-white p-4 shadow-sm space-y-3 scroll-mt-20">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h2 className="text-xs font-bold text-slate-900">
                    Pusat Notifikasi & Antrean Dokumen
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Pantau status revisi/penolakan dokumen Anda serta antrean verifikasi sesuai hak akses.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowVerificationBellPanel(false)}
                  className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Tutup
                </button>
              </div>

              <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded bg-rose-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                    <span>Dokumen Saya</span>
                    <span>Revisi / Ditolak</span>
                  </span>
                  <span className="text-xs font-bold text-rose-950">
                    {myActionDocs.length} dokumen
                  </span>
                </div>
                {myActionDocs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Tidak ada dokumen milik Anda yang berstatus revisi atau ditolak.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                    {myActionDocs.map((doc) => {
                      const isRev = (doc.verificationStatus || "").toLowerCase() === "revision";
                      return (
                        <li
                          key={doc.id}
                          className="rounded border border-rose-200/80 bg-white px-2.5 py-2 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 truncate">
                              {doc.title}
                            </span>
                            <span
                              className={
                                isRev
                                  ? "shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900"
                                  : "shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900"
                              }
                            >
                              {isRev ? "REVISI" : "DITOLAK"}
                            </span>
                          </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>Folder: {doc.folderId || "-"}</span>
                        <span>&middot;</span>
                        <span className="font-mono">ID: {doc.id.slice(0, 8)}</span>
                        <button
                          type="button"
                          disabled={deletingActionDocId === doc.id}
                          onClick={() => void handleDeleteMyActionDoc(doc)}
                          className="ml-auto rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer transition-colors"
                        >
                          {deletingActionDocId === doc.id ? "Menghapus..." : "Hapus"}
                        </button>
                      </div>
                          <p className="text-[11px] text-rose-800">
                            Catatan: {doc.verificationNotes || "Perlu perbaikan sesuai arahan verifikator."}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {canViewVerificationBell ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded bg-sky-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      <span>📥</span>
                      <span>Verifikasi Upload</span>
                    </span>
                    <span className="text-xs font-bold text-sky-950">
                      {pendingUploadVerificationDocs.length} dokumen
                    </span>
                  </div>

                  {pendingUploadVerificationDocs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Tidak ada dokumen baru yang menunggu verifikasi upload.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                      {pendingUploadVerificationDocs.map((doc) => (
                        <li
                          key={doc.id}
                          className="rounded border border-sky-200/80 bg-white px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="truncate font-medium text-slate-800">
                            {doc.fileName || doc.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => openVerificationModalForDoc(doc)}
                            className="shrink-0 rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900 hover:bg-sky-200 cursor-pointer"
                          >
                            Periksa
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded bg-rose-700 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      <span>🗑️</span>
                      <span>Verifikasi Hapus</span>
                    </span>
                    <span className="text-xs font-bold text-rose-950">
                      {pendingDeleteVerificationDocs.length} dokumen
                    </span>
                  </div>

                  {pendingDeleteVerificationDocs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Tidak ada pengajuan penghapusan dokumen tertaut yang
                      menunggu verifikasi.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                      {pendingDeleteVerificationDocs.map((doc) => (
                        <li
                          key={doc.id}
                          className="rounded border border-rose-200/80 bg-white px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="truncate font-medium text-slate-800">
                            {doc.fileName || doc.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => openVerificationModalForDoc(doc)}
                            className="shrink-0 rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-900 hover:bg-rose-200 cursor-pointer"
                          >
                            Tinjau Hapus
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              ) : null}
            </section>
          ) : null}

          {canViewEvaluatorNotif && showEvaluatorAlerts ? (
            <section ref={evaluatorAlertsRef} className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2.5 scroll-mt-20">
              <div className="flex items-center justify-between gap-2 border-b border-indigo-200/70 pb-2">
                <div>
                  <h2 className="text-xs font-bold text-indigo-950">
                    Notifikasi Perubahan Dokumen Tertaut untuk Tim Penilai (
                    {evaluatorAlerts.length})
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Informasi otomatis saat dokumen tertaut diajukan/dihapus atau
                    ditarik tautannya pada folder penilaian.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEvaluatorAlerts(false)}
                  className="rounded border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100 cursor-pointer"
                >
                  Tutup
                </button>
              </div>

              {evaluatorAlerts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Belum ada notifikasi penghapusan atau penarikan tautan pada
                  folder penilaian.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {evaluatorAlerts.map((al) => (
                    <div
                      key={al.id}
                      className="rounded-lg border border-indigo-200/80 bg-white px-3 py-2 text-xs flex items-start justify-between gap-2"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {al.message}
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          {new Date(al.createdAt).toLocaleString("id-ID")}
                        </p>
                      </div>
                      <span className="shrink-0 rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-900">
                        INFO
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

                    {activeTab === "documents" ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="lg:col-span-5 rounded-xl border border-sky-200 border-t-4 border-t-sky-600 bg-sky-50/50 p-4 shadow-2xs space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-sky-200/70 pb-2">
                    <div>
                      <h2 className="text-sm font-bold text-sky-950">
                        Cari File
                      </h2>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Cari dokumen sesuai cakupan akses berdasarkan nama berkas.
                      </p>
                    </div>
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                      CARI
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchKeyword}
                      onChange={(e) => setSearchKeyword(e.target.value)}
                      placeholder="Ketik nama berkas..."
                      className="w-full rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/20"
                    />
                    {searchKeyword ? (
                      <button
                        type="button"
                        onClick={() => setSearchKeyword("")}
                        className="shrink-0 rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>

                  {searchKeyword.trim() ? (
                    <div className="rounded-lg border border-sky-200/80 bg-white p-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold text-sky-950">
                        Hasil ({searchedDocuments.length})
                      </p>
                      <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                        {searchedDocuments.length === 0 ? (
                          <p className="py-2 text-xs text-slate-500">
                            Tidak ada file yang cocok.
                          </p>
                        ) : (
                          searchedDocuments.map((doc) => {
                            const approved = isApprovedDocumentStatus(
                              doc.effectiveStatus
                            );
                            return (
                              <div
                                key={doc.id}
                                className="py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 truncate">
                                    {doc.fileName || doc.title}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {getActualMasterDataFolderPath(
                                      doc,
                                      folderPathById,
                                      folderById,
                                      rawDocById,
                                      documents
                                    )}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {getDriveDocPreviewHref(doc) ? (
                                    <a
                                      href={getDriveDocPreviewHref(doc) ?? "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded-md bg-sky-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-800"
                                    >
                                      Preview
                                    </a>
                                  ) : null}
                                  {getDriveDocFolderHref(doc, folderById) ? (
                                    <a
                                      href={getDriveDocFolderHref(doc, folderById) ?? "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      Folder
                                    </a>
                                  ) : null}
                                  {canLinkAssessment ? (
                                    <button
                                      type="button"
                                      onClick={() => openLinkFolderModal(doc)}
                                      className="rounded-md border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                                    >
                                      Tautkan
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : null}
                </section>

                {canUploadDoc ? (
                  <section
                    ref={uploadSectionRef}
                    className="lg:col-span-7 rounded-xl border border-emerald-200 border-t-4 border-t-emerald-600 bg-emerald-50/50 p-4 shadow-2xs space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-emerald-200/70 pb-2">
                      <div>
                        <h2 className="text-sm font-bold text-emerald-950">
                          Upload Dokumen (MASTER DATA)
                        </h2>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Upload dokumen ke folder TIMKER &amp; pilih verifikator
                          (pegawai, katim, admin). Dokumen berlaku setelah
                          disetujui verifikator.
                        </p>
                      </div>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                        UNGGAH
                      </span>
                    </div>

                    <form onSubmit={handleUploadDocument} className="space-y-3">
                      <CascadingFolderSelect
                        folders={uploadableFolders}
                        value={uploadFolderId}
                        onChange={setUploadFolderId}
                        label={`Folder TIMKER (${hierarchicalUploadFolders.length} tersedia)`}
                        allowEmpty
                        emptyLabel="-- Pilih Folder TIMKER --"
                        emptyStateText="Belum ada folder MASTER DATA untuk upload."
                        accentRingClass="focus:border-emerald-600 focus:ring-emerald-600/20"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Judul Dokumen (Opsional)
                          </label>
                          <input
                            type="text"
                            value={uploadTitle}
                            onChange={(e) => setUploadTitle(e.target.value)}
                            placeholder="Judul ringkas dokumen"
                            className="mt-1 w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Pembuat / Timker (Opsional)
                          </label>
                          <input
                            type="text"
                            value={uploadCreatedByLabel}
                            onChange={(e) =>
                              setUploadCreatedByLabel(e.target.value)
                            }
                            placeholder={
                              currentUserTimker
                                ? `Contoh: ${currentUserTimker}`
                                : "Contoh: Timker 5"
                            }
                            className="mt-1 w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      {replaceableDocs.length > 0 ? (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Timpa Dokumen Revisi / Ditolak (Opsional)
                          </label>
                          <select
                            value={replaceTargetDocId}
                            onChange={(e) =>
                              setReplaceTargetDocId(e.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-amber-300 bg-amber-50/50 px-3 py-1.5 text-xs text-slate-800"
                          >
                            <option value="">
                              -- Upload sebagai dokumen baru --
                            </option>
                            {replaceableDocs.map((rd) => (
                              <option key={rd.id} value={rd.id}>
                                Ganti: {rd.fileName || rd.title} (
                                {rd.verificationStatus.toUpperCase()})
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}

                      <div className="rounded-lg border border-emerald-200/90 bg-white/90 px-3 py-2 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-700">
                            Verifikator (Otomatis Timker + Bisa Pilih Lain:
                            Pegawai / Katim / Admin)
                          </span>
                          <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-900">
                            {detectedTimkerKey ?? "Timker Terkait"} •{" "}
                            {selectedVerifierEmails.length} dipilih
                          </span>
                        </div>

                        {eligibleVerifierUsers.length > 0 ? (
                          <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
                            {eligibleVerifierUsers.map((vu) => {
                              const checked = selectedVerifierEmails.includes(
                                vu.email
                              );
                              const vRoles = parseUserRolesFromRow(vu).join(
                                "/"
                              );
                              return (
                                <label
                                  key={vu.id}
                                  className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedVerifierEmails((prev) =>
                                          Array.from(new Set([...prev, vu.email]))
                                        );
                                      } else {
                                        setSelectedVerifierEmails((prev) =>
                                          prev.filter((em) => em !== vu.email)
                                        );
                                      }
                                    }}
                                  />
                                  <span className="truncate">
                                    <strong>{vu.name || vu.email}</strong> (
                                    {vRoles}
                                    {vu.timker ? ` • ${vu.timker}` : ""})
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500">
                            Akan diarahkan otomatis ke Katim/Verifikator sesuai
                            Timker dokumen.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[200px]">
                          <label className="block text-xs font-semibold text-slate-700">
                            Pilih Berkas (Bisa banyak • Aman disarankan &le; 4
                            MB)
                          </label>
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            onChange={(e) =>
                              handleSelectUploadFiles(e.target.files)
                            }
                            className="mt-1 w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs"
                            required={uploadFiles.length === 0}
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={
                            busyAction ||
                            hierarchicalUploadFolders.length === 0 ||
                            uploadFiles.length === 0
                          }
                          className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          {busyAction
                            ? "Mengunggah..."
                            : uploadFiles.length > 1
                              ? `Unggah (${uploadFiles.length} Berkas)`
                              : "Unggah Dokumen"}
                        </button>
                      </div>

                      {uploadFiles.length > 0 ? (
                        <div className="rounded-lg border border-emerald-200 bg-white p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-emerald-950">
                              Berkas Terpilih ({uploadFiles.length})
                            </span>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={handleClearUploadFiles}
                              className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                            >
                              Hapus Semua
                            </button>
                          </div>

                          <ul className="max-h-36 overflow-y-auto divide-y divide-slate-100 text-xs">
                            {uploadFiles.map((f, idx) => {
                              const sizeMb = f.size / (1024 * 1024);
                              const isOverSafe =
                                f.size > RECOMMENDED_SAFE_UPLOAD_BYTES;
                              return (
                                <li
                                  key={`${f.name}-${f.size}-${idx}`}
                                  className="py-1.5 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1 flex items-center gap-2">
                                    <span className="font-medium text-slate-800 truncate">
                                      {f.name}
                                    </span>
                                    <span className="shrink-0 text-[10px] text-slate-500">
                                      {sizeMb >= 1
                                        ? `${sizeMb.toFixed(2)} MB`
                                        : `${(f.size / 1024).toFixed(1)} KB`}
                                    </span>
                                    {isOverSafe ? (
                                      <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                        &gt; 4 MB
                                      </span>
                                    ) : null}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() => handleRemoveUploadFileAt(idx)}
                                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                                    title="Keluarkan dari daftar"
                                  >
                                    ×
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}

                      {oversizedUploadFiles.length > 0 ? (
                        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                          Terdapat{" "}
                          <strong>{oversizedUploadFiles.length} berkas</strong>{" "}
                          dengan ukuran di atas batas aman unggah langsung (~4
                          MB) dan berpotensi gagal (413). Jika berkas lebih
                          besar, silakan hubungi <strong>admin</strong> atau{" "}
                          <strong>tim verifikator Timker masing-masing</strong>.
                        </p>
                      ) : null}
                    </form>
                  </section>
                ) : null}
              </div>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Daftar Dokumen ({sortedDocuments.length})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Dokumen berstatus menunggu verifikasi diprioritaskan di
                      bagian atas.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAllDocumentsInQueue((prev) => !prev)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {showAllDocumentsInQueue ? "Antrean Verifikasi" : "Tampilkan Semua"}
                    </button>
                    {selectedDocIds.length > 0 ? (
                      <>
                        <span className="rounded-full bg-teal-100 px-2.5 py-1 text-[11px] font-bold text-teal-900">
                          {selectedDocIds.length} dipilih
                        </span>
                        {canLinkAssessment ? (
                          <button
                            type="button"
                            onClick={() => {
                              const picked = sortedDocuments.filter((d) =>
                                selectedDocIds.includes(d.id)
                              );
                              openBulkLinkModal(picked);
                            }}
                            className="rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                          >
                            Tautkan Terpilih
                          </button>
                        ) : null}
                        {canVerifyDoc ? (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => {
                                const picked = sortedDocuments.filter((d) =>
                                  selectedDocIds.includes(d.id)
                                );
                                handleBulkVerifySelected(picked, "verified");
                              }}
                              className="rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                            >
                              Setujui Terpilih
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => {
                                const picked = sortedDocuments.filter((d) =>
                                  selectedDocIds.includes(d.id)
                                );
                                handleBulkVerifySelected(picked, "revision");
                              }}
                              className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                            >
                              Revisi Terpilih
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => {
                            const picked = sortedDocuments.filter((d) =>
                              selectedDocIds.includes(d.id)
                            );
                            handleBulkDeleteSelected(picked);
                          }}
                          className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                        >
                          Hapus Terpilih
                        </button>
                        <button
                          type="button"
                          onClick={clearSelectedDocs}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Batal Pilih
                        </button>
                      </>
                    ) : sortedDocuments.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => selectAllDocs(sortedDocuments)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Pilih Semua
                      </button>
                    ) : null}
                  </div>
                </div>

                {sortedDocuments.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Belum ada dokumen yang dapat ditampilkan pada cakupan akses
                    ini.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-600">
                          <th className="py-2 px-2 w-8">
                            <input
                              type="checkbox"
                              checked={
                                sortedDocuments.length > 0 &&
                                sortedDocuments.every((d) =>
                                  selectedDocIds.includes(d.id)
                                )
                              }
                              onChange={(e) =>
                                e.target.checked
                                  ? selectAllDocs(sortedDocuments)
                                  : clearSelectedDocs()
                              }
                              aria-label="Pilih semua dokumen"
                            />
                          </th>
                          <th className="py-2 px-2.5">Berkas / Judul</th>
                          <th className="py-2 px-2.5">Folder</th>
                          <th className="py-2 px-2.5">Status</th>
                          <th className="py-2 px-2.5">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sortedDocuments.filter((doc) => showAllDocumentsInQueue || doc.deleteRequested || String(doc.verificationStatus || "").toUpperCase() !== "VERIFIED").map((doc) => {
                          const stCode = normalizeStatusCode(
                            doc.effectiveStatus
                          );
                          const isFlaggedBad =
                            stCode === "revision" || stCode === "rejected";
                          const isVerified = stCode === "verified";
                          const linkedTargets = getLinkedTargetsForDoc(doc.id);

                          return (
                            <tr
                              key={doc.id}
                              className={
                                isFlaggedBad
                                  ? "bg-red-50/70 hover:bg-red-50"
                                  : "hover:bg-slate-50/80"
                              }
                            >
                              <td className="py-2 px-2 align-top">
                                <input
                                  type="checkbox"
                                  checked={selectedDocIds.includes(doc.id)}
                                  onChange={() => toggleSelectDoc(doc.id)}
                                  aria-label={`Pilih ${doc.fileName || doc.title}`}
                                />
                              </td>
                              <td className="py-2 px-2.5 align-top">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`font-semibold ${
                                      isFlaggedBad
                                        ? "text-red-900"
                                        : "text-slate-900"
                                    }`}
                                  >
                                    {doc.fileName || doc.title}
                                  </span>
                                  {doc.isShortcut ? (
                                    <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                                      SHORTCUT
                                    </span>
                                  ) : null}
                                  {doc.isDuplicateCopy ? (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                      DUPLIKAT
                                    </span>
                                  ) : null}
                                  {doc.deleteRequested ? (
                                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                                      MENUNGGU HAPUS
                                    </span>
                                  ) : null}
                                </div>
                                {(() => {
                                  const cleanFile = String(doc.fileName || "").replace(/\.[^.]+$/, "").trim().toLowerCase();
                                  const cleanTitle = String(doc.title || "").trim().toLowerCase();
                                  const isDuplicateStem = Boolean(cleanFile && cleanTitle && cleanFile === cleanTitle);
                                  if (!doc.title || doc.title === doc.fileName || isDuplicateStem) {
                                    return null;
                                  }
                                  return (
                                    <p className="text-[11px] text-slate-500">
                                      {doc.title}
                                    </p>
                                  );
                                })()}
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                  {linkedTargets.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => openLinkFolderModal(doc)}
                                      title="Lihat lokasi tautan & kelola lepas tautan"
                                      className="rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      Tertaut ({linkedTargets.length})
                                    </button>
                                  ) : (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                      Belum tertaut
                                    </span>
                                  )}
                                  {linkedTargets.length > 0 && !isVerified ? (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                      Tertaut • Belum Diverifikasi
                                    </span>
                                  ) : null}
                                </div>
                                {doc.effectiveNotes ? (
                                  <p
                                    className={`text-[10px] mt-0.5 ${
                                      isFlaggedBad
                                        ? "font-medium text-red-700"
                                        : "text-slate-500"
                                    }`}
                                  >
                                    Catatan: {doc.effectiveNotes}
                                  </p>
                                ) : null}
                              </td>
                              <td className="py-2 px-2.5 align-top text-slate-600">
                                {(() => {
                                  const actualPath =
                                    getActualMasterDataFolderPath(
                                      doc,
                                      folderPathById,
                                      folderById,
                                      rawDocById,
                                      documents
                                    );
                                  const timkerBadge = getDocumentTimkerBadge(
                                    doc,
                                    actualPath,
                                    folderById,
                                    rawDocById,
                                    documents
                                  );
                                  return (
                                    <div className="space-y-0.5">
                                      {timkerBadge ? (
                                        <span className="inline-block rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-900">
                                          {timkerBadge}
                                        </span>
                                      ) : null}
                                      <span
                                        title={actualPath}
                                        className="block max-w-[240px] truncate text-slate-700"
                                      >
                                        {actualPath}
                                      </span>
                                      <span className="block text-[10px] text-slate-400">
                                        {(
                                          doc.effectiveSizeBytes / 1024
                                        ).toFixed(1)}{" "}
                                        KB
                                      </span>
                                    </div>
                                  );
                                })()}
                              </td>
                              <td className="py-2 px-2.5 align-top">
                                <span
                                  className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    isVerified
                                      ? "bg-emerald-100 text-emerald-900"
                                      : isFlaggedBad
                                        ? "bg-red-600 text-white"
                                        : "bg-amber-100 text-amber-900"
                                  }`}
                                >
                                  {doc.effectiveStatus}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 align-top">
                                <div className="flex items-center gap-1 whitespace-nowrap shrink-0">
                                  {getDriveDocPreviewHref(doc) ? (
                                    <a
                                      href={getDriveDocPreviewHref(doc) ?? "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      Preview
                                    </a>
                                  ) : null}
                                  {!isVerified ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyDocumentLink(doc)}
                                      className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                                    >
                                      Salin Link
                                    </button>
                                  ) : null}
                                  {getDriveDocFolderHref(doc, folderById) ? (
                                    <a
                                      href={getDriveDocFolderHref(doc, folderById) ?? "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      Folder
                                    </a>
                                  ) : null}
                                  {canUserVerifySpecificDoc(doc) && !isVerified ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openVerificationModalForDoc(doc)
                                      }
                                      className="rounded bg-sky-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-800 cursor-pointer"
                                    >
                                      Verifikasi
                                    </button>
                                  ) : null}
                                  {doc.deleteRequested ? (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() =>
                                        handleCancelDeleteRequest(doc)
                                      }
                                      className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                                    >
                                      Batal Hapus
                                    </button>
                                  ) : canDeleteDocumentItem(doc) ? (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => handleDeleteDocument(doc)}
                                      className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      Hapus
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === "folder_explorer" ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Pilih Timker (1–6)
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Klik kartu Timker untuk membuka pohon folder &amp;
                      subfolder SOP beserta isinya.
                    </p>
                  </div>
                  {selectedTimkerId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTimkerId("");
                        setExplorerFolderId("");
                      }}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Reset Pilihan Timker
                    </button>
                  ) : null}
                </div>

                {timkerCards.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Folder Timker belum tersinkronkan. Gunakan menu Kelola
                    Folder / Sinkronkan Drive.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {timkerCards.map((tk) => {
                      const active = selectedTimkerId === tk.id;
                      const count = docCountByFolder.get(tk.id) ?? 0;
                      return (
                        <button
                          key={tk.id}
                          type="button"
                          onClick={() => handleSelectTimkerCard(tk.id)}
                          className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                            active
                              ? "border-teal-700 bg-teal-50 ring-2 ring-teal-600/20"
                              : "border-slate-200 bg-slate-50/60 hover:border-teal-400 hover:bg-white"
                          }`}
                        >
                          <div className="text-xs font-bold text-teal-950 truncate">
                            {tk.name}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {count} item terkait
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Struktur Folder
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      {folders.length} folder
                    </span>
                  </div>

                  <div className="max-h-[480px] overflow-y-auto pr-1">
                    <FolderTreeBranch
                      parentId={selectedTimkerId || null}
                      childrenByParent={childrenByParentAll}
                      selectedFolderId={explorerFolderId}
                      onSelectFolder={(id) => {
                        setExplorerFolderId(id);
                        setExpandedExplorerLinkDocId(null);
                      }}
                      docCountByFolder={docCountByFolder}
                      expandedIds={expandedFolderIds}
                      parentById={folderParentById}
                      onToggleExpand={handleToggleExpandFolder}
                    />
                  </div>
                </section>

                <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900 truncate">
                        {explorerFolderId
                          ? (folderPathById.get(explorerFolderId) ??
                            folderById.get(explorerFolderId)?.name ??
                            "Folder")
                          : "Pilih folder di sebelah kiri"}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {explorerDocs.length} dokumen ditemukan (termasuk
                        subfolder)
                      </p>
                    </div>

                    {explorerFolderId &&
                    getDriveFolderUrl(
                      folderById.get(explorerFolderId)?.googleDriveFolderId
                    ) ? (
                      <a
                        href={
                          getDriveFolderUrl(
                            folderById.get(explorerFolderId)
                              ?.googleDriveFolderId
                          ) ?? "#"
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900 hover:bg-teal-100"
                      >
                        Buka Folder di Drive
                      </a>
                    ) : null}
                  </div>

                  {(() => {
                    const deepLinkDoc = deepLinkDocId
                      ? explorerDocs.find((d) => d.id === deepLinkDocId) ??
                        visibleDocuments.find((d) => d.id === deepLinkDocId) ??
                        documents.find((d) => d.id === deepLinkDocId) ??
                        null
                      : null;
                    if (!deepLinkDoc) return null;
                    const deepLinkPreviewHref = getDriveDocPreviewHref(deepLinkDoc);
                    return (
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-300 bg-teal-50/90 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-teal-800">
                            Dokumen Target dari Tautan
                          </p>
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {deepLinkDoc.fileName || deepLinkDoc.title || deepLinkDoc.id}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {deepLinkPreviewHref ? (
                            <a
                              href={deepLinkPreviewHref}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                            >
                              Buka Preview
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setDeepLinkDocId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            Tutup
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {!explorerFolderId ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      Pilih kartu Timker atau klik salah satu folder pada pohon
                      folder untuk melihat dokumen di dalamnya.
                    </p>
                  ) : explorerDocs.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      Tidak ada dokumen di dalam folder atau subfolder ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
                      {explorerDocs.map((doc) => {
                        const isApproved = isApprovedDocumentStatus(
                          doc.effectiveStatus
                        );
                        const isLinkExpanded =
                          expandedExplorerLinkDocId === doc.id;
                        const docFolderPath =
                          folderPathById.get(doc.folderId) ??
                          folderById.get(doc.folderId)?.name ??
                          doc.folderId;

                        return (
                          <div
                            key={doc.id}
                            className={`py-2.5 space-y-2 ${
                              deepLinkDocId === doc.id
                                ? "rounded-xl border border-teal-400 bg-teal-50/70 px-2.5"
                                : ""
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1 flex items-start gap-2">
                                {canLinkAssessment ? (
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih ${doc.fileName || doc.title}`}
                                    checked={selectedDocIds.includes(doc.id)}
                                    onChange={() =>
                                      setSelectedDocIds((prev) =>
                                        prev.includes(doc.id)
                                          ? prev.filter((id) => id !== doc.id)
                                          : [...prev, doc.id]
                                      )
                                    }
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer shrink-0"
                                  />
                                ) : null}
                                <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {doc.fileName || doc.title}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {docFolderPath} •{" "}
                                  {(doc.effectiveSizeBytes / 1024).toFixed(1)}{" "}
                                  KB
                                </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {getDriveDocPreviewHref(doc) ? (
                                  <a
                                    href={getDriveDocPreviewHref(doc) ?? "#"}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                                  >
                                    Preview
                                  </a>
                                ) : null}
                                {getDriveDocFolderHref(doc, folderById) ? (
                                  <a
                                    href={getDriveDocFolderHref(doc, folderById) ?? "#"}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                  >
                                    Folder
                                  </a>
                                ) : null}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyDocumentLink(doc)}
                                    title="Salin link kanonis dokumen"
                                    className="rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Salin Link
                                  </button>
                                {canLinkAssessment ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {(() => {
                                      const explorerLinkCount = (Array.isArray(folderLinksState) ? folderLinksState : []).filter(
                                        (lnk: { documentId?: string; docId?: string }) => (lnk.documentId || lnk.docId) === doc.id
                                      ).length;
                                      if (explorerLinkCount === 0) return null;
                                      return (
                                        <button
                                          type="button"
                                          onClick={() => openLinkFolderModal(doc)}
                                          title="Lihat lokasi tautan & kelola lepas tautan"
                                          className="rounded-lg border border-teal-200 bg-white px-2 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer whitespace-nowrap shrink-0"
                                        >
                                          Tertaut ({explorerLinkCount})
                                        </button>
                                      );
                                    })()}
                                    <button
                                      type="button"
                                      onClick={() => setExpandedExplorerLinkDocId(isLinkExpanded ? null : doc.id)}
                                      className="rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      {isLinkExpanded ? "Tutup Tautan" : "Tautkan"}
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            </div>

                            {isLinkExpanded ? (
                              <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-2.5 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-teal-950">
                                  Tautkan shortcut dokumen ini ke subfolder
                                  penilaian:
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openLinkFolderModal(doc)}
                                  className="rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                                >
                                  Pilih Subfolder Penilaian
                                </button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : null}

          {activeTab === "register" ? (
            <RegisterExportPanel
              folders={folders}
              documents={visibleDocuments}
              folderPathById={folderPathById}
            />
          ) : null}

          {activeTab === "locked_folders" && canViewLockedFolders ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                            <div className="flex flex-wrap items-end justify-between gap-3">
<div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Folder Terkunci ({lockedFolders.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Folder yang ditandai terkunci untuk menjaga kestabilan arsip
                    atau struktur penilaian.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={lockTargetFolderId}
                    onChange={(e) => setLockTargetFolderId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="">Pilih folder untuk dikunci...</option>
                    {hierarchicalFolders
                      .filter((f) => !f.isLocked && canToggleFolderLock(f))
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.pathLabel}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction || !lockTargetFolderId}
                    onClick={() => {
                      const target = hierarchicalFolders.find((f) => f.id === lockTargetFolderId);
                      if (target) {
                        void handleToggleFolderLock(
                          { id: target.id, name: target.name, pathLabel: target.pathLabel },
                          true
                        );
                        setLockTargetFolderId("");
                      }
                    }}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    Kunci Folder
                  </button>
                </div>
              </div>

              {lockedFolders.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Tidak ada folder yang terkunci saat ini.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {lockedFolders.map((lf) => (
                    <div
                      key={lf.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          🔒 {lf.pathLabel}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Kategori: {lf.category}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {canToggleFolderLock(lf) ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleToggleFolderLock(lf, false)}
                            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                          >
                            Buka Kunci
                          </button>
                        ) : null}
                        {canViewArchived ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              handleArchiveFolderTree({
                                id: lf.id,
                                name: lf.name,
                                category: lf.category,
                                parentId: lf.parentId,
                                googleDriveFolderId: "",
                                isLocked: 1,
                                createdBy: "",
                                createdAt: "",
                              })
                            }
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                          >
                            Arsipkan
                          </button>
                        ) : null}
                                              </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {confirmPermanentFolder && canPermanentDelete ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
                <div data-folder-tree-root="true" className="space-y-1">
                  <span className="inline-block rounded bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase text-red-900">
                    KONFIRMASI HAPUS PERMANEN (KHUSUS ADMIN)
                  </span>
                  <h3 className="text-sm font-bold text-slate-950">
                    Hapus permanen folder &ldquo;{confirmPermanentFolder.name}&rdquo;?
                  </h3>
                  <p className="text-xs text-slate-600">
                    Seluruh subfolder turunan dan dokumen di dalam folder ini
                    akan dihapus permanen dari database dan tidak dapat
                    dikembalikan.
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => setConfirmPermanentFolder(null)}
                    className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      handlePermanentDeleteFolderTree(confirmPermanentFolder)
                    }
                    className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction ? "Menghapus..." : "Ya, Hapus Permanen"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {activeTab === "archived" && canViewArchived ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-2.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Arsip Folder &amp; Dokumen ({archivedFoldersList.length} folder)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Dapat dilihat oleh <strong>Admin</strong> dan{" "}
                    <strong>Katim</strong>. Penghapusan permanen hanya tersedia
                    untuk <strong>Admin</strong>.
                  </p>
                </div>

                {archivedFoldersList.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={toggleSelectAllArchivedFolders}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {archivedFoldersList.every((f) =>
                        selectedArchivedFolderIds.includes(f.id)
                      )
                        ? "Batal Pilih Semua"
                        : "Pilih Semua"}
                    </button>

                    {selectedArchivedFolderIds.length > 0 ? (
                      <>
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                          {selectedArchivedFolderIds.length} dipilih
                        </span>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => {
                            void handleBulkRestoreArchivedFolders();
                          }}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          Pulihkan ({selectedArchivedFolderIds.length})
                        </button>
                        {canPermanentDelete ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setConfirmBulkPermanentDelete(true)}
                            className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                          >
                            Hapus Permanen ({selectedArchivedFolderIds.length})
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {confirmBulkPermanentDelete && canPermanentDelete ? (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-2 text-xs">
                  <p className="font-bold text-red-900">
                    Konfirmasi Hapus Permanen Massal ({selectedArchivedFolderIds.length} folder)
                  </p>
                  <p className="text-[11px] text-red-800">
                    Folder terpilih beserta seluruh subfolder dan dokumen di dalamnya akan dihapus permanen dari database dan tidak dapat dikembalikan.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => {
                        void handleBulkPermanentDeleteArchivedFolders();
                      }}
                      className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                    >
                      {busyAction ? "Menghapus..." : "Ya, Hapus Permanen Terpilih"}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmBulkPermanentDelete(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : null}

              {archivedFoldersList.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Belum ada folder yang masuk ke daftar Arsip.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 text-xs">
                  {archivedFoldersList.map((af) => {
                    const subtreeIds = collectClientSubtreeIds(af.id);
                    const subtreeSet = new Set(subtreeIds);
                    const docsInside = documents.filter((d) =>
                      subtreeSet.has(d.folderId)
                    );
                    const subfoldersInside = folders.filter(
                      (f) => f.id !== af.id && subtreeSet.has(f.id)
                    );
                    const isChecked = selectedArchivedFolderIds.includes(af.id);

                    return (
                      <div key={af.id} className="py-3 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={busyAction}
                              onChange={() => toggleSelectArchivedFolder(af.id)}
                              aria-label={`Pilih folder arsip ${af.name}`}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                            />
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-slate-900">
                                  📦 {af.name}
                                </span>
                                <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                  ARSIP
                                </span>
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                  {subfoldersInside.length} subfolder •{" "}
                                  {docsInside.length} dokumen
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                Jalur asal:{" "}
                                {folderPathById.get(af.id) ?? af.name}
                                {af.archivedBy ? ` • Diarsipkan oleh: ${af.archivedBy}` : ""}
                                {af.archivedAt
                                  ? ` • ${new Date(af.archivedAt).toLocaleString("id-ID")}`
                                  : ""}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleRestoreFolderTree(af)}
                              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                            >
                              Pulihkan
                            </button>
                            {canPermanentDelete ? (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => setConfirmPermanentFolder(af)}
                                className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                              >
                                Hapus Permanen
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {docsInside.length > 0 ? (
                          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 space-y-1">
                            <p className="text-[11px] font-semibold text-slate-700">
                              Isi dokumen terarsip ({docsInside.length}):
                            </p>
                            <ul className="space-y-1 text-[11px] text-slate-600 max-h-40 overflow-y-auto">
                              {docsInside.map((doc) => (
                                <li
                                  key={doc.id}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate">
                                    📄 {doc.fileName || doc.title}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-slate-400">
                                    {(doc.folderId === af.id
                                      ? af.name
                                      : folderById.get(doc.folderId)?.name) ??
                                      ""}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}
          {activeTab === "assessments" && canViewAssessmentMenu ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-teal-200 bg-white p-4 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h2 className="text-sm font-bold text-teal-950">
                      Penautan Folder / Dokumen ke Subfolder PENILAIAN
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Buat shortcut folder penuh atau tautkan dokumen
                      terverifikasi dari folder MASTER DATA ke subfolder
                      PENILAIAN.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleRefreshPenilaianFromDrive}
                    className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction ? "Menyinkronkan..." : "Sinkronkan Drive"}
                  </button>
                </div>

                {/* Unverified Linked Evidence Banner (non-blocking) */}
                {(() => {
                  const unverifiedLinkedCount = (
                    Array.isArray(folderLinksState) ? folderLinksState : []
                  ).filter((lnk: { documentId?: string; docId?: string }) => {
                    const docId = lnk.documentId || lnk.docId;
                    if (!docId) return false;
                    const doc = docById.get(docId);
                    if (!doc) return false;
                    return (
                      String(doc.verificationStatus || "").toUpperCase() !==
                      "VERIFIED"
                    );
                  }).length;

                  if (unverifiedLinkedCount === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                      <p className="font-medium">
                        Peringatan: terdapat{" "}
                        <span className="font-bold">
                          {unverifiedLinkedCount} tautan bukti
                        </span>{" "}
                        yang belum berstatus{" "}
                        <span className="font-semibold">VERIFIED</span>.
                        Penilaian tetap dapat dilanjutkan.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab("documents")}
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Buka Antrean Verifikasi
                      </button>
                    </div>
                  );
                })()}
                <form onSubmit={handleLinkFolderAction} className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setFolderLinkMode("folder_shortcut")}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        folderLinkMode === "folder_shortcut"
                          ? "bg-teal-700 text-white"
                          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Shortcut Folder Penuh
                    </button>
                    <button
                      type="button"
                      onClick={() => setFolderLinkMode("documents")}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        folderLinkMode === "documents"
                          ? "bg-teal-700 text-white"
                          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      Tautkan Isi Dokumen
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <CascadingFolderSelect
                      folders={uploadableFolders}
                      value={folderLinkSourceId}
                      onChange={setFolderLinkSourceId}
                      label="Folder Sumber (MASTER DATA)"
                      allowEmpty
                      emptyLabel="-- Pilih Folder Sumber --"
                      emptyStateText="Belum ada folder sumber tersedia."
                    />

                    <CascadingFolderSelect
                      folders={penilaianTargetFolders}
                      value={folderLinkTargetId}
                      onChange={setFolderLinkTargetId}
                      label="Subfolder Tujuan (PENILAIAN)"
                      allowEmpty
                      emptyLabel="-- Pilih Subfolder Penilaian --"
                      emptyStateText="Belum ada subfolder penilaian tersedia."
                    />
                  </div>

                  {folderLinkMode === "documents" ? (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={folderLinkIncludeSubfolders}
                        onChange={(e) =>
                          setFolderLinkIncludeSubfolders(e.target.checked)
                        }
                      />
                      <span>
                        Sertakan dokumen terverifikasi di seluruh subfolder
                        sumber
                      </span>
                    </label>
                  ) : null}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={
                        busyAction ||
                        !folderLinkSourceId ||
                        !folderLinkTargetId
                      }
                      className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      {folderLinkMode === "folder_shortcut"
                        ? "Buat Shortcut Folder"
                        : "Tautkan Dokumen"}
                    </button>
                  </div>
                </form>

                <div className="pt-2 border-t border-slate-100 space-y-3">
                  <p className="text-xs font-bold text-slate-800">
                    Kategori Penilaian Cepat
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {mainPenilaianButtons.map((catName) => {
                      const active =
                        activePenilaianSubfolder?.toLowerCase() ===
                        catName.toLowerCase();
                      return (
                        <button
                          key={catName}
                          type="button"
                          onClick={() => handleSelectMainPenilaian(catName)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                            active
                              ? "bg-teal-800 text-white"
                              : "border border-slate-300 bg-slate-50 text-slate-800 hover:bg-teal-50"
                          }`}
                        >
                          {catName}
                        </button>
                      );
                    })}
                  </div>

                  {activePenilaianSubfolder ? (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-12 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="md:col-span-5 space-y-1.5">
                        <p className="text-xs font-bold text-slate-800">
                          Struktur {activePenilaianSubfolder}
                        </p>
                        {selectedPenilaianCategoryRoot ? (
                          <FolderTreeBranch
                            parentId={selectedPenilaianCategoryRoot.id}
                            childrenByParent={childrenByParentAll}
                            selectedFolderId={selectedPenilaianNodeId}
                            onSelectFolder={(id) => setSelectedPenilaianNodeId(id)}
                            docCountByFolder={docCountByFolder}
                            expandedIds={expandedPenilaianFolderIds}
                            parentById={folderParentById}
                            onToggleExpand={handleToggleExpandPenilaianFolder}
                          />
                        ) : (
                          <p className="text-xs text-slate-500">
                            Folder kategori {activePenilaianSubfolder} belum
                            tersedia di struktur Drive.
                          </p>
                        )}
                      </div>

                      <div className="md:col-span-7 space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-xs font-bold text-slate-900">
                          Dokumen Tertaut ({activePenilaianFolderDocs.length})
                        </p>
                        {activePenilaianFolderDocs.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Belum ada dokumen tertaut pada folder penilaian yang
                            dipilih.
                          </p>
                        ) : (
                          <ul className="divide-y divide-slate-100 text-xs">
                            {activePenilaianFolderDocs.map((d) => (
                              <li
                                key={d.id}
                                className="py-1.5 flex items-center justify-between gap-2"
                              >
                                <span className="truncate font-medium text-slate-800">
                                  {d.fileName || d.title}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                  {getLkeShortcutPreviewHref(d) ? (
                                    <a
                                      href={getLkeShortcutPreviewHref(d) ?? "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded bg-teal-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-teal-800"
                                      title="Preview file shortcut di Google Drive"
                                    >
                                      Preview
                                    </a>
                                  ) : null}
                                  {getLkeShortcutFolderHref(
                                    d,
                                    selectedPenilaianNodeId
                                      ? folderById.get(selectedPenilaianNodeId)
                                      : selectedPenilaianCategoryRoot,
                                    folderById
                                  ) ? (
                                    <a
                                      href={
                                        getLkeShortcutFolderHref(
                                          d,
                                          selectedPenilaianNodeId
                                            ? folderById.get(selectedPenilaianNodeId)
                                            : selectedPenilaianCategoryRoot,
                                          folderById
                                        ) ?? "#"
                                      }
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                      title="Buka folder tempat shortcut berada"
                                    >
                                      Folder
                                    </a>
                                  ) : null}
                                    <button
                                      type="button"
                                      disabled={unlinkingKey === `penilaian-${d.id}`}
                                      onClick={() => {
                                        const isFolderShortcut = d.id.startsWith("folder-shortcut-");
                                        const matchedLink = folderLinksState.find(
                                          (fl) => fl.documentId === d.id && fl.targetFolderId === (selectedPenilaianNodeId || d.folderId)
                                        );
                                        void handleUnlinkTarget({
                                          key: `penilaian-${d.id}`,
                                          linkId: matchedLink?.id,
                                          documentId: isFolderShortcut ? undefined : d.id,
                                          targetFolderId: matchedLink?.targetFolderId || selectedPenilaianNodeId || d.folderId,
                                          shortcutId: isFolderShortcut ? d.googleDriveFileId || undefined : matchedLink?.googleDriveShortcutId || undefined,
                                          label: d.title,
                                        });
                                      }}
                                      className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                      title="Lepaskan tautan dari folder penilaian"
                                    >
                                      {unlinkingKey === `penilaian-${d.id}` ? "Melepas..." : "Lepas"}
                                    </button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  ) : null}

                                  </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
                <div className="border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900">
                    Butir Penilaian LKE ({filteredLkeAssessments.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Tautkan dokumen terverifikasi ke butir LKE atau catat
                    evaluasi skor/status.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <select
                    value={lkeKategoriFilter}
                    onChange={(e) => {
                      setLkeKategoriFilter(e.target.value);
                      setLkeKomponenFilter("");
                      setLkeSubKomponenFilter("");
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Semua Kategori LKE --</option>
                    {lkeKategoriOptions.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>

                  <select
                    value={lkeKomponenFilter}
                    onChange={(e) => {
                      setLkeKomponenFilter(e.target.value);
                      setLkeSubKomponenFilter("");
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Semua Komponen --</option>
                    {lkeKomponenOptions.map((comp) => (
                      <option key={comp} value={comp}>
                        {comp}
                      </option>
                    ))}
                  </select>

                  <select
                    value={lkeSubKomponenFilter}
                    onChange={(e) => setLkeSubKomponenFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Semua Subkomponen --</option>
                    {lkeSubKomponenOptions.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={lkeSearchQuery}
                    onChange={(e) => setLkeSearchQuery(e.target.value)}
                    placeholder="Cari kode / uraian butir..."
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                </div>

                {canLinkAssessment ? (
                  <form
                    onSubmit={handleLinkAssessments}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div className="flex-1 min-w-[220px]">
                        <label className="block text-xs font-semibold text-slate-700">
                          Dokumen Terverifikasi untuk Ditautkan ke Butir LKE
                        </label>
                        <select
                          value={selectedDocForLink}
                          onChange={(e) =>
                            setSelectedDocForLink(e.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">-- Pilih Dokumen --</option>
                          {sortedDocuments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.fileName || d.title}
                              </option>
                            ))}
                        </select>
                      </div>

                      <button
                        type="submit"
                        disabled={
                          busyAction ||
                          !selectedDocForLink ||
                          selectedAssessmentIds.length === 0
                        }
                        className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                      >
                        Tautkan ({selectedAssessmentIds.length} Butir)
                      </button>
                    </div>
                  </form>
                ) : null}

                {filteredLkeAssessments.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Tidak ada butir penilaian LKE yang sesuai filter.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredLkeAssessments.map((item) => {
                      const checked = selectedAssessmentIds.includes(item.id);
                      const attachedDocs =
                        linkedDocsByAssessment.get(item.id) ?? [];

                      return (
                        <div key={item.id} className="py-3 space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-3">
                            <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                              {canLinkAssessment ? (
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedAssessmentIds((prev) =>
                                        Array.from(new Set([...prev, item.id]))
                                      );
                                    } else {
                                      setSelectedAssessmentIds((prev) =>
                                        prev.filter((id) => id !== item.id)
                                      );
                                    }
                                  }}
                                  className="mt-0.5"
                                />
                              ) : null}
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                    {item.code}
                                  </span>
                                  <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-900">
                                    {item.category}
                                  </span>
                                  <span className="font-semibold text-slate-900">
                                    {item.title}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  {item.component
                                    ? `Komponen: ${item.component}`
                                    : ""}
                                  {item.subComponent
                                    ? ` • Subkomponen: ${item.subComponent}`
                                    : ""}{" "}
                                  • Skor Maks: {item.maxScore}
                                </p>
                                {attachedDocs.length > 0 ? (
                                  <div className="mt-0.5 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="text-[11px] text-teal-800">
                                        Bukti tertaut:{" "}
                                        {attachedDocs
                                          .map((ad) => ad.fileName || ad.title)
                                          .join(", ")}
                                      </p>
                                      {attachedDocs.some(
                                        (ad: { verificationStatus?: string }) =>
                                          String(
                                            ad.verificationStatus || ""
                                          ).toUpperCase() !== "VERIFIED"
                                      ) ? (
                                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                          Ada bukti belum diverifikasi
                                        </span>
                                      ) : null}
                                    </div>
                                    <p className="text-[10px] text-slate-500">
                                      Asal:{" "}
                                      {attachedDocs
                                        .map((ad) => {
                                          const originPath =
                                            getActualMasterDataFolderPath(
                                              ad,
                                              folderPathById,
                                              folderById,
                                              rawDocById,
                                              documents
                                            );
                                          return originPath || ad.folderId || "Master Data";
                                        })
                                        .join(" • ")}
                                    </p>
                                  </div>
                                ) : null}
                              </div>
                            </label>
                          </div>

                          {canManageAssessments ? (
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pl-6">
                              <input
                                type="number"
                                step="any"
                                value={
                                  evalScoreMap[item.id] !== undefined
                                    ? evalScoreMap[item.id]
                                    : item.currentScore !== null
                                      ? String(item.currentScore)
                                      : ""
                                }
                                onChange={(e) =>
                                  setEvalScoreMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Skor"
                                className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                              />
                              <select
                                value={
                                  evalStatusMap[item.id] ??
                                  item.assessmentStatus
                                }
                                onChange={(e) =>
                                  setEvalStatusMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                              >
                                <option value="BELUM_DINILAI">
                                  BELUM_DINILAI
                                </option>
                                <option value="TERPENUHI">TERPENUHI</option>
                                <option value="SEBAGIAN">SEBAGIAN</option>
                                <option value="TIDAK_TERPENUHI">
                                  TIDAK_TERPENUHI
                                </option>
                              </select>
                              <input
                                type="text"
                                value={
                                  evalNotesMap[item.id] !== undefined
                                    ? evalNotesMap[item.id]
                                    : (item.evaluatorNotes ?? "")
                                }
                                onChange={(e) =>
                                  setEvalNotesMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Catatan penilai"
                                className="sm:col-span-5 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                              />
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => handleEvaluateAssessment(item)}
                                className="sm:col-span-2 rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50 cursor-pointer"
                              >
                                Simpan
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === "shares" && canManageShares ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Buat Tautan Berbagi Terbatas
                </h2>
                <form
                  onSubmit={handleCreateShare}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-4"
                >
                  <select
                    value={shareTargetType}
                    onChange={(e) => {
                      const nextType = e.target.value as
                        | "document"
                        | "folder";
                      setShareTargetType(nextType);
                      setShareTargetId(
                        nextType === "document"
                          ? (documents[0]?.id ?? "")
                          : (folders[0]?.id ?? "")
                      );
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="document">Dokumen</option>
                    <option value="folder">Folder</option>
                  </select>

                  <select
                    value={shareTargetId}
                    onChange={(e) => setShareTargetId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Pilih Target --</option>
                    {shareTargetType === "document"
                      ? documents.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fileName || d.title}
                          </option>
                        ))
                      : hierarchicalFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.pathLabel}
                          </option>
                        ))}
                  </select>

                  <input
                    type="datetime-local"
                    value={shareExpiresAt}
                    onChange={(e) => setShareExpiresAt(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />

                  <button
                    type="submit"
                    disabled={busyAction || !shareTargetId}
                    className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    Buat Tautan
                  </button>
                </form>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  Daftar Tautan Berbagi ({shares.length})
                </h3>
                {shares.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada tautan berbagi yang dibuat.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {shares.map((s) => (
                      <div
                        key={s.id}
                        className="py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            [{s.targetType}] {s.shareToken}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Status:{" "}
                            {s.isRevoked === 1 ? "Dicabut" : "Aktif"}
                            {s.expiresAt
                              ? ` • Kedaluwarsa: ${new Date(s.expiresAt).toLocaleString("id-ID")}`
                              : ""}
                          </p>
                        </div>
                        {s.isRevoked === 0 ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleRevokeShare(s.id)}
                            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                          >
                            Cabut
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === "users" && canManageUsers ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Kelola Whitelist Pengguna, Peran &amp; Timker
                </h2>
                <form onSubmit={handleSaveUser} className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="email"
                      value={userEmail}
                      onChange={(e) => setUserEmail(e.target.value)}
                      placeholder="Email pengguna"
                      className="rounded-lg border border-slate-300 px-3 py-1.5"
                      required
                    />
                    <input
                      type="text"
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      placeholder="Nama lengkap"
                      className="rounded-lg border border-slate-300 px-3 py-1.5"
                    />
                    <select
                      value={userTimker}
                      onChange={(e) => setUserTimker(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      {TIMKER_OPTIONS.map((tk) => (
                        <option key={tk} value={tk}>
                          {tk}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <span className="font-semibold text-slate-700">
                      Peran:
                    </span>
                    {APP_ROLES.map((r) => {
                      const active = userRoles.includes(r);
                      return (
                        <label
                          key={r}
                          className="flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setUserRoles((prev) =>
                                  Array.from(new Set([...prev, r]))
                                );
                              } else {
                                setUserRoles((prev) =>
                                  prev.filter((item) => item !== r)
                                );
                              }
                            }}
                          />
                          <span className="uppercase font-medium">{r}</span>
                        </label>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={userCrossTeamAccess}
                          onChange={(e) =>
                            setUserCrossTeamAccess(e.target.checked)
                          }
                        />
                        <span>Akses Lintas Timker</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={userActive}
                          onChange={(e) => setUserActive(e.target.checked)}
                        />
                        <span>Akun Aktif</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={busyAction || !userEmail.trim()}
                      className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      Simpan Pengguna
                    </button>
                  </div>
                </form>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  Daftar Pengguna Whitelist ({users.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-600">
                        <th className="py-2 px-2.5">Pengguna</th>
                        <th className="py-2 px-2.5">Peran</th>
                        <th className="py-2 px-2.5">Timker</th>
                        <th className="py-2 px-2.5">Status</th>
                        <th className="py-2 px-2.5">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {users.map((u) => {
                        const roles = parseUserRolesFromRow(u);
                        const cross = hasEffectiveCrossTeam(u);
                        return (
                          <tr key={u.id}>
                            <td className="py-2 px-2.5">
                              <p className="font-semibold text-slate-900">
                                {u.name || u.email}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {u.email}
                              </p>
                            </td>
                            <td className="py-2 px-2.5 uppercase font-medium">
                              {roles.join(", ")}
                            </td>
                            <td className="py-2 px-2.5">
                              {u.timker || "-"}
                              {cross ? " (Lintas)" : ""}
                            </td>
                            <td className="py-2 px-2.5">
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                  u.isActive === 1
                                    ? "bg-emerald-100 text-emerald-900"
                                    : "bg-slate-200 text-slate-700"
                                }`}
                              >
                                {u.isActive === 1 ? "AKTIF" : "NONAKTIF"}
                              </span>
                            </td>
                            <td className="py-2 px-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditWhitelistUser(u)}
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleToggleUserActive(u)}
                                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                                >
                                  {u.isActive === 1 ? "Nonaktifkan" : "Aktifkan"}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleDeleteUser(u)}
                                  className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                >
                                  Hapus
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : null}

          {activeTab === "audit" && canViewAuditLogs ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
              <h2 className="text-sm font-bold text-slate-900">
                Log Aktivitas ({auditLogs.length})
              </h2>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Belum ada log aktivitas tercatat.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs max-h-[540px] overflow-y-auto">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="py-2 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {log.action} •{" "}
                          <span className="text-teal-800">{log.entityType}</span>{" "}
                          ({log.entityId})
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {new Date(log.createdAt).toLocaleString("id-ID")}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Oleh: {log.actorEmail}
                        {log.details ? ` — ${log.details}` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        
      <footer className="mt-10 border-t border-slate-200/80 pt-5 pb-7 text-center text-xs text-slate-500 space-y-1">
        <p className="font-medium text-slate-600">
          Balai Kekarantinaan Kesehatan Kelas I Panjang &middot; Kementerian Kesehatan RI &middot; 2026
        </p>
        <p>
          Dikembangkan oleh Aziz Ari Wibowo
        </p>
      </footer>
      </main>
      {deepLinkModalOpen && deepLinkDocId ? (() => {
        const targetDoc =
          documents.find((d) => d.id === deepLinkDocId) ??
          visibleDocuments.find((d) => d.id === deepLinkDocId) ??
          null;
        if (!targetDoc) return null;
        const previewHref = getDriveDocPreviewHref(targetDoc);
        const folderHref = getDriveDocFolderHref(targetDoc, folderById);
        const targetPath = folderPathById.get(targetDoc.folderId ?? "") ?? "Folder Dokumen";
        return (
          <div
            data-testid="deeplink-center-modal"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
            onClick={() => setDeepLinkModalOpen(false)}
          >
            <div
              className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-teal-50/80 px-5 py-4">
                <div className="min-w-0">
                  <span className="inline-block rounded-md bg-teal-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                    Dokumen Target dari Tautan
                  </span>
                  <h3 className="mt-1.5 text-sm font-bold text-slate-900 break-words">
                    {targetDoc.fileName || targetDoc.title || targetDoc.id}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600 truncate">{targetPath}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeepLinkModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  Tutup
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs text-slate-600">
                  Konteks folder sudah diarahkan di latar belakang. Anda bisa membuka preview langsung di tab baru atau mencoba memuatnya di dalam popup ini.
                </p>

                {deepLinkEmbedPreview && previewHref ? (
                  <div className="h-[360px] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                    <iframe
                      src={previewHref}
                      title={targetDoc.fileName || targetDoc.title || "Preview Dokumen"}
                      className="h-full w-full border-0"
                    />
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {previewHref ? (
                    <button
                      type="button"
                      onClick={() => setDeepLinkEmbedPreview((v) => !v)}
                      className="rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                    >
                      {deepLinkEmbedPreview ? "Sembunyikan Frame" : "Preview di Sini"}
                    </button>
                  ) : null}
                  {previewHref ? (
                    <a
                      href={previewHref}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      Buka Preview Tab Baru
                    </a>
                  ) : null}
                  {folderHref ? (
                    <a
                      href={folderHref}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Buka Folder Drive
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        );
      })() : null}

      </div>

      <OperationPopup notices={notices} onDismiss={dismissNotice} />
    </div>

  );
}

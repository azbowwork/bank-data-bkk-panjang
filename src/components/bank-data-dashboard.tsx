"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { APP_ROLES, hasPermission, type AppRole, type UserRole } from "@/lib/rbac";
import { ActiveRoleSwitcher } from "@/components/active-role-switcher";
import { RegisterExportPanel } from "@/components/register-export-panel";
import {
  OperationPopup,
  type OperationCategory,
  type OperationNotice,
  type OperationVariant,
} from "@/components/operation-popup";

export interface FolderItem {
  id: string;
  name: string;
  category: string;
  parentId: string | null;
  googleDriveFolderId: string;
  isLocked?: number;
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
  createdByLabel: string;
  verificationStatus: string;
  verificationNotes: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  isArchived: number;
  createdAt: string;
  deleteRequested?: boolean;
  deleteRequestedBy?: string | null;
  deleteRequestedAt?: string | null;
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

function getDrivePreviewUrl(driveFileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/preview`;
}

function getDriveFolderUrl(
  driveFolderId: string | null | undefined
): string | null {
  if (!driveFolderId) return null;
  return `https://drive.google.com/drive/folders/${encodeURIComponent(driveFolderId)}`;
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
            <div key={`${lvl.parentId ?? "root"}-${idx}`} className="space-y-1">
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
}: {
  parentId: string | null;
  childrenByParent: Map<string | null, FolderItem[]>;
  selectedFolderId: string;
  onSelectFolder: (id: string) => void;
  docCountByFolder: Map<string, number>;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  depth?: number;
}) {
  const kids = childrenByParent.get(parentId) ?? [];
  if (kids.length === 0) return null;

  return (
    <ul className="space-y-1">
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
                onClick={() => {
                  onSelectFolder(node.id);
                  if (hasKids && !expandedIds.has(node.id)) {
                    onToggleExpand(node.id);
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
  const effectiveRole: UserRole =
    currentUser.activeRole ?? currentUser.role ?? "pegawai";
  const userRolesList: AppRole[] =
    currentUser.roles && currentUser.roles.length > 0
      ? currentUser.roles
      : [effectiveRole];

  const [activeTab, setActiveTab] = useState<ActiveTab>("documents");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [logoMissing, setLogoMissing] = useState(false);

  const [folders, setFolders] = useState<FolderItem[]>(initialFolders);
  const [documents, setDocuments] = useState<DocumentItem[]>(initialDocuments);
  const [folderLinksState, setFolderLinksState] =
    useState<FolderLinkItem[]>(initialFolderLinks);
  const [assessments, setAssessments] =
    useState<AssessmentItem[]>(initialAssessments);
  const [links, setLinks] = useState<AssessmentLinkItem[]>(initialLinks);
  const [users, setUsers] = useState<WhitelistUserItem[]>(initialUsers);
  const [shares, setShares] = useState<ExternalShareItem[]>(initialShares);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(initialAuditLogs);

  const [evaluatorAlerts, setEvaluatorAlerts] = useState<EvaluatorAlertItem[]>(
    []
  );
  const [showEvaluatorAlerts, setShowEvaluatorAlerts] = useState(false);
  const [showVerificationBellPanel, setShowVerificationBellPanel] =
    useState(false);

  const [busyAction, setBusyAction] = useState(false);
  const [notices, setNotices] = useState<OperationNotice[]>([]);
  const [expandedLinkDocId, setExpandedLinkDocId] = useState<string | null>(
    null
  );

  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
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
  const uploadSectionRef = useRef<HTMLElement | null>(null);
  const folderManageSectionRef = useRef<HTMLElement | null>(null);

  const hierarchicalFolders = useMemo(
    () => buildHierarchicalFolders(folders),
    [folders]
  );

  const penilaianBranchIds = useMemo(() => {
    const blocked = new Set<string>();
    for (const f of folders) {
      const cat = (f.category ?? "").trim().toLowerCase();
      const name = (f.name ?? "").trim().toLowerCase();
      if (cat === "penilaian" || name === "penilaian") {
        blocked.add(f.id);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folders) {
        if (!blocked.has(f.id) && f.parentId && blocked.has(f.parentId)) {
          blocked.add(f.id);
          changed = true;
        }
      }
    }
    return blocked;
  }, [folders]);

  const uploadableFolders = useMemo(
    () => folders.filter((f) => !penilaianBranchIds.has(f.id)),
    [folders, penilaianBranchIds]
  );

  const hierarchicalUploadFolders = useMemo(
    () => buildHierarchicalFolders(uploadableFolders),
    [uploadableFolders]
  );

  const penilaianTargetFolders = useMemo(
    () =>
      folders.filter((f) => {
        if (!penilaianBranchIds.has(f.id)) return false;
        const isRootPenilaian =
          (f.name ?? "").trim().toLowerCase() === "penilaian";
        return !isRootPenilaian;
      }),
    [folders, penilaianBranchIds]
  );

  const [searchKeyword, setSearchKeyword] = useState("");

  const [folderName, setFolderName] = useState("");
  const [folderCategory, setFolderCategory] = useState<
    "master_data" | "penilaian"
  >("master_data");
  const [folderParentId, setFolderParentId] = useState("");
  const [folderIsLocked, setFolderIsLocked] = useState(false);
  const [syncRootDriveId, setSyncRootDriveId] = useState("");
  const [syncCategory, setSyncCategory] = useState<"master_data" | "penilaian">(
    "master_data"
  );

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [preUploadUrl, setPreUploadUrl] = useState<string | null>(null);
  const [preUploadText, setPreUploadText] = useState<string | null>(null);
  const [uploadFolderId, setUploadFolderId] = useState<string>("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadCreatedByLabel, setUploadCreatedByLabel] = useState("");

  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);

  const [linkingDoc, setLinkingDoc] = useState<DocumentItem | null>(null);
  const [linkTargetFolderId, setLinkTargetFolderId] = useState<string>("");

  const [selectedTimkerId, setSelectedTimkerId] = useState<string>("");
  const [explorerFolderId, setExplorerFolderId] = useState<string>("");
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set()
  );

  const [selectedDocForLink, setSelectedDocForLink] = useState(
    initialDocuments[0]?.id ?? ""
  );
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
  const [userActive, setUserActive] = useState(true);

  const roleLower = (effectiveRole ?? "").toLowerCase();
  const isAdmin = roleLower === "admin";
  const isKatim = roleLower === "katim";
  const isArsiparis = roleLower === "arsiparis";
  const isVerifikator = roleLower === "verifikator";
  const isEvaluatorRole =
    isAdmin ||
    isKatim ||
    isVerifikator ||
    roleLower === "auditor" ||
    roleLower.includes("penilai");

  const canViewVerificationBell = isAdmin || isKatim || isVerifikator;
  const canViewEvaluatorNotif = isEvaluatorRole;
  const canViewAssessmentMenu =
    isAdmin || isKatim || roleLower === "auditor" || roleLower.includes("penilai");

  const canViewLockedFolders =
    isAdmin || isKatim || isArsiparis || roleLower === "auditor";
  const canManageFolders =
    isAdmin || isArsiparis || hasPermission(effectiveRole, "manage_folders");
  const canUploadDoc =
    isAdmin ||
    isKatim ||
    isArsiparis ||
    roleLower === "pegawai" ||
    hasPermission(effectiveRole, "upload_document");
  const canVerifyDoc =
    isAdmin ||
    isKatim ||
    isVerifikator ||
    hasPermission(effectiveRole, "verify_document");
  const canManageAssessments =
    isAdmin ||
    isKatim ||
    isArsiparis ||
    roleLower === "auditor" ||
    hasPermission(effectiveRole, "manage_assessments");
  const canLinkAssessment =
    isAdmin ||
    isKatim ||
    isArsiparis ||
    isVerifikator ||
    roleLower === "pegawai" ||
    hasPermission(effectiveRole, "link_assessment");
  const canManageShares =
    isAdmin || hasPermission(effectiveRole, "manage_shares");
  const canManageUsers =
    isAdmin || hasPermission(effectiveRole, "manage_users");
  const canViewAuditLogs =
    isAdmin || hasPermission(effectiveRole, "view_audit_logs");

  const folderById = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const hierarchicalFoldersMemoPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of hierarchicalFolders) map.set(f.id, f.pathLabel);
    return map;
  }, [hierarchicalFolders]);

  const assessmentById = useMemo(() => {
    const map = new Map<string, AssessmentItem>();
    for (const a of assessments) map.set(a.id, a);
    return map;
  }, [assessments]);

  const docById = useMemo(() => {
    const map = new Map<string, DocumentItem>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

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

  const pendingUploadVerificationDocs = useMemo(
    () =>
      documents.filter(
        (d) =>
          (d.verificationStatus ?? "").toLowerCase() === "menunggu" ||
          (d.verificationStatus ?? "").toLowerCase() === "pending"
      ),
    [documents]
  );

  const pendingDeleteVerificationDocs = useMemo(
    () => documents.filter((d) => Boolean(d.deleteRequested)),
    [documents]
  );

  const totalPendingVerificationCount =
    pendingUploadVerificationDocs.length + pendingDeleteVerificationDocs.length;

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
      uploadFolderId &&
      !uploadableFolders.some((f) => f.id === uploadFolderId)
    ) {
      setUploadFolderId("");
    }
  }, [uploadableFolders, uploadFolderId]);

  useEffect(() => {
    return () => {
      if (preUploadUrl) URL.revokeObjectURL(preUploadUrl);
    };
  }, [preUploadUrl]);

  function handleSelectUploadFile(file: File | null) {
    if (preUploadUrl) {
      URL.revokeObjectURL(preUploadUrl);
      setPreUploadUrl(null);
    }
    setPreUploadText(null);
    setUploadFile(file);

    if (!file) return;

    if (file.type.startsWith("image/") || file.type === "application/pdf") {
      setPreUploadUrl(URL.createObjectURL(file));
    } else if (
      file.type.startsWith("text/") ||
      /\.(txt|csv|md|json|log)$/i.test(file.name)
    ) {
      file
        .slice(0, 12000)
        .text()
        .then((txt) => setPreUploadText(txt))
        .catch(() => setPreUploadText(null));
    }
  }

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
      if (Array.isArray(data.links)) {
        setFolderLinksState(data.links);
      }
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

        setFolderLinkSourceId("");
        setFolderLinkTargetId("");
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
        "Folder Kosong",
        "Tidak ditemukan dokumen aktif di folder sumber yang dipilih.",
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
          `${docsInSourceFolder.length} dokumen dari "${sourcePath}" berhasil ditautkan ke "${targetPath}".`,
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

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    setBusyAction(true);

    const targetName = folderName.trim();

    try {
      const res = await fetch("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: targetName,
          category: folderCategory,
          parentId: folderParentId || null,
          isLocked: folderIsLocked ? 1 : 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushNotice(
          "error",
          "Gagal Membuat Folder",
          data.error || "Gagal membuat folder.",
          "folder"
        );
      } else {
        const created: FolderItem = data.folder;
        setFolders((prev) => [...prev, created]);
        setFolderName("");
        setFolderParentId("");
        setFolderIsLocked(false);
        pushNotice(
          "success",
          "Folder Berhasil Dibuat",
          data.message || `Folder "${targetName}" berhasil dibuat.`,
          "folder"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Gagal Membuat Folder",
        "Terjadi kesalahan jaringan saat membuat folder.",
        "folder"
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSyncDriveFolders(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction(true);

    try {
      const res = await fetch("/api/folders/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rootDriveFolderId: syncRootDriveId.trim() || null,
          category: syncCategory,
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
        await refreshFolderLinksList();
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
    if (!uploadFile || !uploadFolderId) {
      pushNotice(
        "error",
        "Upload Dokumen Gagal",
        "Pilih folder/subfolder TIMKER (MASTER DATA) serta berkas terlebih dahulu.",
        "upload"
      );
      return;
    }

    setBusyAction(true);
    const uploadedFileName = uploadFile.name;

    try {
      const formData = new FormData();
      formData.append("file", uploadFile);
      formData.append("folderId", uploadFolderId);
      if (uploadTitle.trim()) formData.append("title", uploadTitle.trim());
      if (uploadCreatedByLabel.trim()) {
        formData.append("createdByLabel", uploadCreatedByLabel.trim());
      }

      const res = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        pushNotice(
          "error",
          "Upload Dokumen Gagal",
          data.error || "Gagal mengunggah dokumen.",
          "upload"
        );
      } else {
        const createdDoc: DocumentItem = data.document;
        setDocuments((prev) => [createdDoc, ...prev]);
        if (!selectedDocForLink) setSelectedDocForLink(createdDoc.id);
        handleSelectUploadFile(null);
        setUploadTitle("");
        setUploadCreatedByLabel("");
        pushNotice(
          "success",
          "Upload Dokumen Berhasil",
          data.message || `Dokumen "${uploadedFileName}" berhasil diunggah.`,
          "upload"
        );
        await refreshAuditLogs();
      }
    } catch {
      pushNotice(
        "error",
        "Upload Dokumen Gagal",
        "Terjadi kesalahan jaringan saat mengunggah dokumen.",
        "upload"
      );
    } finally {
      setBusyAction(false);
    }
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
      if (previewDoc?.id === doc.id) setPreviewDoc(null);
      if (linkingDoc?.id === doc.id) setLinkingDoc(null);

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

  async function handleUnlinkFolderLink(linkItem: FolderLinkItem) {
    setBusyAction(true);
    const doc = docById.get(linkItem.documentId);
    const targetName =
      hierarchicalFoldersMemoPath.get(linkItem.targetFolderId) ??
      folderById.get(linkItem.targetFolderId)?.name ??
      linkItem.targetFolderId;

    try {
      const res = await fetch(
        `/api/folders/link?id=${encodeURIComponent(linkItem.id)}`,
        { method: "DELETE" }
      );
      if (!res.ok && res.status !== 404) {
        const data = await res.json().catch(() => ({}));
        pushNotice(
          "error",
          "Penarikan Tautan Gagal",
          data.error || "Gagal menarik tautan folder penilaian.",
          "link"
        );
        return;
      }

      setFolderLinksState((prev) =>
        prev.filter((item) => item.id !== linkItem.id)
      );
      if (doc) {
        appendEvaluatorAlert(doc, "unlinked", [targetName]);
      }
      pushNotice(
        "success",
        "Tautan Ditarik",
        `Tautan ke subfolder "${targetName}" berhasil ditarik.`,
        "link"
      );
      await refreshAuditLogs();
    } catch {
      pushNotice(
        "error",
        "Penarikan Tautan Gagal",
        "Terjadi kesalahan jaringan saat menarik tautan.",
        "link"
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
        const createdLink: FolderLinkItem = data.link ?? {
          id: `${linkingDoc.id}-${linkTargetFolderId}-${Date.now()}`,
          documentId: linkingDoc.id,
          targetFolderId: linkTargetFolderId,
          linkedBy: currentUser.id,
          linkedAt: new Date().toISOString(),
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
    status: "verified" | "revision" | "rejected"
  ) {
    setBusyAction(true);
    const notes = verifyNotesMap[docId] ?? "";

    try {
      const res = await fetch(`/api/documents/${docId}/verify`, {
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
        setDocuments((prev) =>
          prev.map((item) =>
            item.id === docId
              ? {
                  ...item,
                  verificationStatus: status,
                  verificationNotes: notes || null,
                  verifiedBy: currentUser.email,
                  verifiedAt: new Date().toISOString(),
                }
              : item
          )
        );
        pushNotice(
          "success",
          "Verifikasi Berhasil",
          data.message || "Status dokumen diperbarui.",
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

  async function handleLinkAssessments(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDocForLink || selectedAssessmentIds.length === 0) {
      pushNotice(
        "error",
        "Penautan Gagal",
        "Pilih dokumen dan minimal satu item penilaian LKE.",
        "link"
      );
      return;
    }

    setBusyAction(true);

    try {
      const res = await fetch("/api/assessments/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: selectedDocForLink,
          assessmentItemIds: selectedAssessmentIds,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        pushNotice(
          "error",
          "Penautan Gagal",
          data.error || "Gagal menautkan item penilaian LKE.",
          "link"
        );
      } else {
        const newlyLinked: string[] = data.newlyLinkedItemIds ?? [];
        if (newlyLinked.length > 0) {
          const addedRows: AssessmentLinkItem[] = newlyLinked.map((itemId) => ({
            id: `${selectedDocForLink}-${itemId}-${Date.now()}`,
            documentId: selectedDocForLink,
            assessmentItemId: itemId,
            linkedBy: currentUser.id,
            linkedAt: new Date().toISOString(),
          }));
          setLinks((prev) => [...prev, ...addedRows]);
        }
        setSelectedAssessmentIds([]);
        pushNotice(
          "success",
          "Penautan LKE Berhasil",
          data.message || "Tautan item penilaian LKE tersimpan.",
          "link"
        );
        await refreshAuditLogs();
      }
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
    const fallback = (u.role as AppRole) || "pegawai";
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

  function startEditWhitelistUser(u: WhitelistUserItem) {
    const roles = parseUserRolesFromRow(u);
    setUserEmail(u.email);
    setUserName(u.name);
    setUserRoles(roles.length > 0 ? roles : ["pegawai"]);
    setUserActive(u.isActive === 1);
    pushNotice(
      "info",
      "Mode Edit Akun",
      `Memuat data ${u.email} ke form edit peran & status aktif.`,
      "user"
    );
  }

  async function handleToggleUserActive(u: WhitelistUserItem) {
    setBusyAction(true);
    const nextActive = u.isActive === 1 ? 0 : 1;
    const roles = parseUserRolesFromRow(u);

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
        setUserEmail("");
        setUserName("");
        setUserRoles(["pegawai"]);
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
    for (const doc of docsToDelete) {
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
    for (const d of documents) {
      map.set(d.folderId, (map.get(d.folderId) ?? 0) + 1);
    }
    for (const fl of folderLinksState) {
      map.set(fl.targetFolderId, (map.get(fl.targetFolderId) ?? 0) + 1);
    }
    return map;
  }, [documents, folderLinksState]);

  const timkerCards = useMemo(() => {
    const matched = folders.filter((f) =>
      /^timker\s*[1-6]\b/i.test(f.name.trim())
    );
    matched.sort((a, b) =>
      a.name.localeCompare(b.name, "id", { sensitivity: "base" })
    );
    return matched;
  }, [folders]);

  const lockedFolders = useMemo(
    () => hierarchicalFolders.filter((f) => f.isLocked),
    [hierarchicalFolders]
  );

  const searchedDocuments = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    if (!kw) return [];
    return documents.filter(
      (d) =>
        d.title.toLowerCase().includes(kw) ||
        d.fileName.toLowerCase().includes(kw)
    );
  }, [documents, searchKeyword]);

  const folderLinksByDocId = useMemo(() => {
    const map = new Map<string, FolderLinkItem[]>();
    for (const fl of folderLinksState) {
      const list = map.get(fl.documentId) ?? [];
      list.push(fl);
      map.set(fl.documentId, list);
    }
    return map;
  }, [folderLinksState]);

  const explorerDocs = useMemo(() => {
    if (!explorerFolderId) return [];

    if (penilaianBranchIds.has(explorerFolderId)) {
      const seen = new Set<string>();
      const linkedList: DocumentItem[] = [];
      for (const fl of folderLinksState) {
        if (fl.targetFolderId !== explorerFolderId) continue;
        const doc = docById.get(fl.documentId);
        if (doc && !seen.has(doc.id)) {
          seen.add(doc.id);
          linkedList.push(doc);
        }
      }
      return linkedList;
    }

    return documents.filter((d) => d.folderId === explorerFolderId);
  }, [
    explorerFolderId,
    penilaianBranchIds,
    folderLinksState,
    docById,
    documents,
  ]);

  const linkedDocsByAssessment = useMemo(() => {
    const map = new Map<string, DocumentItem[]>();
    for (const l of links) {
      const doc = docById.get(l.documentId);
      if (!doc) continue;
      const list = map.get(l.assessmentItemId) ?? [];
      if (!list.some((x) => x.id === doc.id)) list.push(doc);
      map.set(l.assessmentItemId, list);
    }
    return map;
  }, [links, docById]);

  const unreadEvaluatorAlertCount = useMemo(
    () => evaluatorAlerts.filter((a) => !a.read).length,
    [evaluatorAlerts]
  );

  const sidebarMenu: Array<{
    id: ActiveTab;
    label: string;
    visible: boolean;
  }> = [
    { id: "documents", label: "Dokumen & Upload", visible: true },
    { id: "folder_explorer", label: "Isi Folder (Preview)", visible: true },
    { id: "register", label: "Register & Export", visible: true },
    {
      id: "locked_folders",
      label: "Folder Terkunci",
      visible: canViewLockedFolders,
    },
    {
      id: "assessments",
      label: "Penilaian & Tautan (LKE)",
      visible: canViewAssessmentMenu,
    },
    { id: "shares", label: "Berbagi Terbatas", visible: canManageShares },
    { id: "users", label: "Whitelist & Role", visible: canManageUsers },
    { id: "audit", label: "Log Aktivitas", visible: canViewAuditLogs },
  ];

  function handleSelectTimkerCard(timkerId: string) {
    setSelectedTimkerId(timkerId);
    setExplorerFolderId(timkerId);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      next.add(timkerId);
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {linkingDoc ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-teal-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-teal-950">
                  Tautkan Dokumen ke Subfolder PENILAIAN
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
          className="fixed inset-y-0 left-0 z-40 w-56 shrink-0 border-r border-teal-900/15 bg-gradient-to-b from-teal-900 via-teal-800 to-emerald-900 text-white flex flex-col justify-between shadow-xl md:static md:shadow-none"
        >
          <div className="p-3 space-y-4 overflow-y-auto">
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

            <nav aria-label="Menu Modul" className="space-y-1">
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
                        ? documents.length
                        : item.id === "locked_folders"
                          ? lockedFolders.length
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
          </div>

          <div className="border-t border-white/15 p-3 space-y-2.5 bg-black/15">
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
              <div className="pt-1 flex items-center justify-between gap-1">
                <span className="inline-block rounded bg-emerald-400/25 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-100">
                  {effectiveRole}
                </span>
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
        </aside>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col">
        <div className="border-b border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ActiveRoleSwitcher
              roles={userRolesList}
              activeRole={effectiveRole}
            />

            {canViewVerificationBell ? (
              <button
                type="button"
                onClick={() => {
                  setShowVerificationBellPanel((prev) => !prev);
                  setShowEvaluatorAlerts(false);
                }}
                aria-label="Lonceng Verifikasi Dokumen"
                title="Antrean Verifikasi Upload & Verifikasi Hapus"
                className="relative rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer flex items-center gap-1.5"
              >
                <span aria-hidden="true">🔔</span>
                <span>Verifikasi</span>
                <span className="rounded-full bg-amber-700 px-1.5 py-0.2 text-[10px] font-bold text-white">
                  {totalPendingVerificationCount}
                </span>
              </button>
            ) : null}

            {canViewEvaluatorNotif ? (
              <button
                type="button"
                onClick={() => {
                  setShowEvaluatorAlerts((prev) => !prev);
                  setShowVerificationBellPanel(false);
                  setEvaluatorAlerts((prev) =>
                    prev.map((item) => ({ ...item, read: true }))
                  );
                }}
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 cursor-pointer flex items-center gap-1.5"
              >
                <span>Notif Penilai</span>
                {unreadEvaluatorAlertCount > 0 ? (
                  <span className="rounded-full bg-indigo-700 px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {unreadEvaluatorAlertCount}
                  </span>
                ) : null}
              </button>
            ) : null}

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
            {(isAdmin || isArsiparis) && canManageFolders ? (
              <button
                type="button"
                onClick={jumpToManageFolders}
                className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 cursor-pointer"
              >
                Kelola Folder
              </button>
            ) : null}
          </div>
        </div>

        <main className="p-4 sm:p-5 space-y-5">
          {canViewVerificationBell && showVerificationBellPanel ? (
            <section className="rounded-xl border border-amber-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h2 className="text-xs font-bold text-slate-900">
                    Pusat Antrean Verifikasi Dokumen
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Dipisahkan antara <strong>Verifikasi Upload</strong>{" "}
                    (pemeriksaan dokumen masuk) dan{" "}
                    <strong>Verifikasi Hapus</strong> (pengajuan hapus dokumen
                    tertaut).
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
                    <ul className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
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
                            onClick={() => {
                              setActiveTab("documents");
                              setShowVerificationBellPanel(false);
                            }}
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
                    <ul className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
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
                            onClick={() => {
                              setActiveTab("documents");
                              setShowVerificationBellPanel(false);
                            }}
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
            </section>
          ) : null}

          {canViewEvaluatorNotif && showEvaluatorAlerts ? (
            <section className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2.5">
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

          {previewDoc ? (
            <section className="rounded-xl border border-teal-200 bg-white p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h2 className="text-sm font-bold text-teal-950">
                    Preview: {previewDoc.fileName || previewDoc.title}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Folder Asal:{" "}
                    {folderPathById.get(previewDoc.folderId) ??
                      previewDoc.folderId}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {previewDoc.googleDriveViewLink ? (
                    <a
                      href={previewDoc.googleDriveViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      Buka di Drive
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </div>

              <iframe
                src={getDrivePreviewUrl(previewDoc.googleDriveFileId)}
                title={`Preview ${previewDoc.fileName}`}
                className="h-96 w-full rounded-lg border border-slate-200 bg-slate-50"
                allow="autoplay"
              />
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
                        Cari dokumen lintas Timker berdasarkan nama berkas.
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
                          searchedDocuments.map((doc) => (
                            <div
                              key={doc.id}
                              className="py-1.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {doc.fileName || doc.title}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {folderPathById.get(doc.folderId) ??
                                    doc.folderId}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPreviewDoc(doc)}
                                  className="rounded-md bg-sky-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-800 cursor-pointer"
                                >
                                  Preview
                                </button>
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
                          ))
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
                          Upload hanya pada folder TIMKER (MASTER DATA). Folder
                          PENILAIAN hanya menerima tautan.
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
                            placeholder="Contoh: Timker 1"
                            className="mt-1 w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[200px]">
                          <label className="block text-xs font-semibold text-slate-700">
                            Pilih Berkas (Maks. 25 MB)
                          </label>
                          <input
                            type="file"
                            onChange={(e) =>
                              handleSelectUploadFile(e.target.files?.[0] ?? null)
                            }
                            className="mt-1 w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs"
                            required
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={
                            busyAction || hierarchicalUploadFolders.length === 0
                          }
                          className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          Unggah Dokumen
                        </button>
                      </div>

                      {uploadFile ? (
                        <div className="rounded-lg border border-emerald-200 bg-white p-2.5 space-y-2">
                          <div className="text-xs font-semibold text-emerald-950">
                            Preview: {uploadFile.name} (
                            {(uploadFile.size / 1024).toFixed(1)} KB)
                          </div>
                          {preUploadUrl &&
                          uploadFile.type.startsWith("image/") ? (
                            <img
                              src={preUploadUrl}
                              alt="Preview berkas sebelum upload"
                              className="max-h-36 rounded-lg object-contain border border-slate-200"
                            />
                          ) : null}
                          {preUploadUrl &&
                          uploadFile.type === "application/pdf" ? (
                            <iframe
                              src={preUploadUrl}
                              title="Preview PDF sebelum upload"
                              className="h-36 w-full rounded-lg border border-slate-200"
                            />
                          ) : null}
                          {preUploadText ? (
                            <pre className="max-h-28 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-700 whitespace-pre-wrap">
                              {preUploadText}
                            </pre>
                          ) : null}
                        </div>
                      ) : null}
                    </form>
                  </section>
                ) : null}
              </div>

              {(isAdmin || isArsiparis) && canManageFolders ? (
                <section
                  ref={folderManageSectionRef}
                  className="rounded-xl border border-amber-200 border-t-4 border-t-amber-600 bg-amber-50/50 p-4 shadow-2xs space-y-4"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-amber-200/70 pb-2">
                    <div>
                      <h2 className="text-sm font-bold text-amber-950">
                        Kelola Folder
                      </h2>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Buat folder/subfolder baru atau sinkronkan folder &amp;
                        file dari Google Drive.
                      </p>
                    </div>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      FOLDER
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <form
                      onSubmit={handleCreateFolder}
                      className="space-y-2.5 rounded-lg border border-amber-200/80 bg-white/80 p-3"
                    >
                      <p className="text-xs font-bold text-amber-950">
                        Buat Folder / Subfolder Baru
                      </p>
                      <input
                        type="text"
                        value={folderName}
                        onChange={(e) => setFolderName(e.target.value)}
                        placeholder="Nama folder atau subfolder"
                        className="w-full rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs"
                        required
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={folderCategory}
                          onChange={(e) =>
                            setFolderCategory(
                              e.target.value as "master_data" | "penilaian"
                            )
                          }
                          className="rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                        >
                          <option value="master_data">master_data</option>
                          <option value="penilaian">penilaian</option>
                        </select>
                        <select
                          value={folderParentId}
                          onChange={(e) => setFolderParentId(e.target.value)}
                          className="rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                        >
                          <option value="">-- Folder Induk (Root) --</option>
                          {hierarchicalFolders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.pathLabel}
                            </option>
                          ))}
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={folderIsLocked}
                          onChange={(e) => setFolderIsLocked(e.target.checked)}
                        />
                        <span>Kunci folder sejak dibuat</span>
                      </label>
                      <button
                        type="submit"
                        disabled={busyAction || !folderName.trim()}
                        className="w-full rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                      >
                        Simpan Folder
                      </button>
                    </form>

                    <form
                      onSubmit={handleSyncDriveFolders}
                      className="space-y-2.5 rounded-lg border border-amber-200/80 bg-white/80 p-3"
                    >
                      <p className="text-xs font-bold text-amber-950">
                        Sinkronkan dari Google Drive
                      </p>
                      <input
                        type="text"
                        value={syncRootDriveId}
                        onChange={(e) => setSyncRootDriveId(e.target.value)}
                        placeholder="ID Folder Induk Drive (opsional)"
                        className="w-full rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <select
                          value={syncCategory}
                          onChange={(e) =>
                            setSyncCategory(
                              e.target.value as "master_data" | "penilaian"
                            )
                          }
                          className="rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                        >
                          <option value="master_data">master_data</option>
                          <option value="penilaian">penilaian</option>
                        </select>
                        <button
                          type="submit"
                          disabled={busyAction}
                          className="flex-1 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900 disabled:opacity-50 cursor-pointer"
                        >
                          Sinkronkan Drive
                        </button>
                      </div>
                    </form>
                  </div>
                </section>
              ) : null}

              {canLinkAssessment ? (
                <section className="rounded-xl border border-teal-200 border-t-4 border-t-teal-600 bg-teal-50/40 p-4 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-200/70 pb-2">
                    <div>
                      <h2 className="text-sm font-bold text-teal-950">
                        Tautkan Folder ke Penilaian
                      </h2>
                      <p className="text-[11px] text-slate-600">
                        Pilih apakah ingin menautkan{" "}
                        <strong>foldernya saja</strong> (shortcut folder di Drive)
                        atau <strong>seluruh file di dalamnya</strong>.
                      </p>
                    </div>
                    <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-[10px] font-bold text-teal-900">
                      TAUTAN FOLDER
                    </span>
                  </div>

                  <form onSubmit={handleLinkFolderAction} className="space-y-3">
                    <div className="flex flex-wrap gap-3 text-xs font-medium text-slate-700">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="folderLinkMode"
                          checked={folderLinkMode === "folder_shortcut"}
                          onChange={() => setFolderLinkMode("folder_shortcut")}
                        />
                        <span>Foldernya saja (Shortcut Folder di Drive)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="folderLinkMode"
                          checked={folderLinkMode === "documents"}
                          onChange={() => setFolderLinkMode("documents")}
                        />
                        <span>Seluruh file di dalam folder</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <CascadingFolderSelect
                        folders={uploadableFolders}
                        value={folderLinkSourceId}
                        onChange={setFolderLinkSourceId}
                        label="1. Folder Sumber (Master Data)"
                        allowEmpty
                        emptyLabel="-- Pilih Folder Sumber --"
                        accentRingClass="focus:border-teal-600 focus:ring-teal-600/20"
                      />

                      <CascadingFolderSelect
                        folders={penilaianTargetFolders}
                        value={folderLinkTargetId}
                        onChange={setFolderLinkTargetId}
                        label="2. Subfolder Penilaian Tujuan"
                        allowEmpty
                        emptyLabel="-- Pilih Subfolder Penilaian --"
                        accentRingClass="focus:border-teal-600 focus:ring-teal-600/20"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {folderLinkMode === "documents" ? (
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={folderLinkIncludeSubfolders}
                            onChange={(e) =>
                              setFolderLinkIncludeSubfolders(e.target.checked)
                            }
                          />
                          <span>Sertakan subfolder di dalamnya</span>
                        </label>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Membuat shortcut objek folder langsung di folder tujuan
                          Drive.
                        </span>
                      )}

                      <button
                        type="submit"
                        disabled={
                          busyAction || !folderLinkSourceId || !folderLinkTargetId
                        }
                        className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                      >
                        {folderLinkMode === "folder_shortcut"
                          ? "Tautkan Foldernya"
                          : "Tautkan Semua File di Folder"}
                      </button>
                    </div>
                  </form>
                </section>
              ) : null}

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-teal-950">
                    Daftar Dokumen Terbaru ({documents.length})
                  </h2>
                </div>

                {documents.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => selectAllDocs(documents)}
                        className="rounded border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                      >
                        Pilih Semua ({documents.length})
                      </button>
                      <span className="font-semibold text-teal-950">
                        {selectedDocIds.length} dipilih
                      </span>
                      {selectedDocIds.length > 0 ? (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={clearSelectedDocs}
                          className="text-[11px] font-semibold text-slate-600 underline hover:text-slate-900 cursor-pointer"
                        >
                          Bersihkan
                        </button>
                      ) : null}
                    </div>

                    {selectedDocIds.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canLinkAssessment ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              openBulkLinkModal(
                                documents.filter((d) =>
                                  selectedDocIds.includes(d.id)
                                )
                              )
                            }
                            className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                          >
                            Tautkan ({selectedDocIds.length})
                          </button>
                        ) : null}

                        {canVerifyDoc ? (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() =>
                                handleBulkVerifySelected(
                                  documents.filter((d) =>
                                    selectedDocIds.includes(d.id)
                                  ),
                                  "verified"
                                )
                              }
                              className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                            >
                              Verifikasi ({selectedDocIds.length})
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() =>
                                handleBulkVerifySelected(
                                  documents.filter((d) =>
                                    selectedDocIds.includes(d.id)
                                  ),
                                  "revision"
                                )
                              }
                              className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
                            >
                              Revisi ({selectedDocIds.length})
                            </button>
                          </>
                        ) : null}

                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            handleBulkDeleteSelected(
                              documents.filter((d) =>
                                selectedDocIds.includes(d.id)
                              )
                            )
                          }
                          className="rounded border border-red-300 bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                        >
                          Hapus ({selectedDocIds.length})
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {documents.length === 0 ? (
                  <p className="py-2 text-xs text-slate-500">
                    Belum ada dokumen yang tercatat.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {documents.map((doc) => {
                      const parentFolder = folderById.get(doc.folderId);
                      const driveFolderHref = getDriveFolderUrl(
                        parentFolder?.googleDriveFolderId
                      );
                      const linkedTargets = getLinkedTargetsForDoc(doc.id);
                      const docLinks = folderLinksByDocId.get(doc.id) ?? [];
                      const isPendingUpload =
                        (doc.verificationStatus ?? "").toLowerCase() ===
                          "menunggu" ||
                        (doc.verificationStatus ?? "").toLowerCase() ===
                          "pending";
                      const canDeleteThisDoc =
                        isAdmin ||
                        isKatim ||
                        isArsiparis ||
                        roleLower === "pegawai" ||
                        doc.uploadedBy === currentUser.id ||
                        doc.uploadedBy === currentUser.email;

                      return (
                        <div
                          key={doc.id}
                          className="rounded-lg border border-slate-200 px-3 py-2 space-y-1.5 hover:border-teal-300"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1 flex items-start gap-2.5">
                              <input
                                type="checkbox"
                                checked={selectedDocIds.includes(doc.id)}
                                onChange={() => toggleSelectDoc(doc.id)}
                                aria-label={`Pilih ${doc.fileName || doc.title}`}
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-slate-900 truncate">
                                    {doc.fileName || doc.title}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-slate-400">
                                    {(doc.fileSizeBytes / 1024).toFixed(1)} KB
                                  </span>
                                  {isPendingUpload ? (
                                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-900">
                                      VERIFIKASI UPLOAD
                                    </span>
                                  ) : null}
                                  {linkedTargets.length > 0 ? (
                                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                      Tertaut: {linkedTargets.join(", ")}
                                    </span>
                                  ) : null}
                                  {doc.deleteRequested ? (
                                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-900">
                                      VERIFIKASI HAPUS
                                    </span>
                                  ) : null}
                                </div>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {folderPathById.get(doc.folderId) ??
                                    doc.folderId}{" "}
                                  • {doc.createdByLabel}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  doc.verificationStatus === "verified"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : doc.verificationStatus === "revision"
                                      ? "bg-amber-100 text-amber-800"
                                      : doc.verificationStatus === "rejected"
                                        ? "bg-red-100 text-red-800"
                                        : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {doc.verificationStatus}
                              </span>
                              <button
                                type="button"
                                onClick={() => setPreviewDoc(doc)}
                                className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                Preview
                              </button>
                              {canLinkAssessment ? (
                                <button
                                  type="button"
                                  onClick={() => openLinkFolderModal(doc)}
                                  className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                                >
                                  Tautkan
                                </button>
                              ) : null}
                              {isAdmin && driveFolderHref ? (
                                <a
                                  href={driveFolderHref}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Drive
                                </a>
                              ) : null}
                              {canDeleteThisDoc ? (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleDeleteDocument(doc)}
                                  className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                >
                                  {linkedTargets.length > 0 && !isAdmin
                                    ? "Ajukan Hapus"
                                    : "Hapus"}
                                </button>
                              ) : null}
                            </div>
                          </div>

                          {docLinks.length > 0 && canLinkAssessment ? (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedLinkDocId((prev) =>
                                    prev === doc.id ? null : doc.id
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100 cursor-pointer"
                              >
                                <span>Tautan ({docLinks.length})</span>
                                <span>
                                  {expandedLinkDocId === doc.id ? "▴" : "▾"}
                                </span>
                              </button>

                              {expandedLinkDocId === doc.id ? (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]">
                                  {docLinks.map((fl) => (
                                    <span
                                      key={fl.id}
                                      className="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-2 py-0.5 text-slate-800"
                                    >
                                      <span>
                                        {folderPathById.get(fl.targetFolderId) ??
                                          fl.targetFolderId}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => handleUnlinkFolderLink(fl)}
                                        className="font-bold text-red-600 hover:text-red-800 cursor-pointer"
                                        title="Tarik tautan"
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          {doc.deleteRequested && (isAdmin || isKatim) ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px]">
                              <span className="font-medium text-rose-950">
                                [Verifikasi Hapus] Dokumen tertaut (
                                {linkedTargets.join(", ")}) diajukan oleh{" "}
                                {doc.deleteRequestedBy || "pengguna"}.
                              </span>
                              <div className="flex items-center gap-1.5">
                                {isAdmin ? (
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() =>
                                      handleDeleteDocument(doc, {
                                        forceConfirmDelete: true,
                                      })
                                    }
                                    className="rounded bg-red-700 px-2.5 py-1 font-semibold text-white hover:bg-red-800 cursor-pointer"
                                  >
                                    Verifikasi &amp; Hapus
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleCancelDeleteRequest(doc)}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  Batalkan Hapus
                                </button>
                              </div>
                            </div>
                          ) : null}

                          {canVerifyDoc ? (
                            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-1.5">
                              <input
                                type="text"
                                value={verifyNotesMap[doc.id] ?? ""}
                                onChange={(e) =>
                                  setVerifyNotesMap((prev) => ({
                                    ...prev,
                                    [doc.id]: e.target.value,
                                  }))
                                }
                                placeholder="Catatan pemeriksaan upload"
                                className="min-w-[160px] flex-1 rounded border border-slate-300 px-2 py-1 text-[11px]"
                              />
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() =>
                                  handleVerifyDocument(doc.id, "verified")
                                }
                                className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                              >
                                Verifikasi
                              </button>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() =>
                                  handleVerifyDocument(doc.id, "revision")
                                }
                                className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
                              >
                                Revisi
                              </button>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() =>
                                  handleVerifyDocument(doc.id, "rejected")
                                }
                                className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                              >
                                Tolak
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

          {activeTab === "folder_explorer" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {timkerCards.map((tk, index) => {
                  const isActiveCard = selectedTimkerId === tk.id;
                  const numMatch = tk.name.match(/\b([1-6])\b/);
                  const badgeNum = numMatch ? numMatch[1] : String(index + 1);

                  const subtree = new Set<string>([tk.id]);
                  let growing = true;
                  while (growing) {
                    growing = false;
                    for (const f of folders) {
                      if (
                        !subtree.has(f.id) &&
                        f.parentId &&
                        subtree.has(f.parentId)
                      ) {
                        subtree.add(f.id);
                        growing = true;
                      }
                    }
                  }
                  const totalDocsInTimker = documents.filter((d) =>
                    subtree.has(d.folderId)
                  ).length;

                  return (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => handleSelectTimkerCard(tk.id)}
                      className={`rounded-xl border p-3.5 text-left transition cursor-pointer shadow-2xs flex flex-col justify-between min-h-[124px] ${
                        isActiveCard
                          ? "border-teal-700 bg-teal-700 text-white"
                          : "border-slate-200 bg-white text-slate-900 hover:border-teal-400"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold truncate">
                          {tk.name}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold tracking-tight ${
                            isActiveCard
                              ? "bg-white/20 text-white ring-1 ring-white/40"
                              : "bg-teal-50 text-teal-800 ring-1 ring-teal-200"
                          }`}
                        >
                          {badgeNum}
                        </span>
                      </div>

                      <div className="my-2 text-center">
                        <div
                          className={`text-2xl font-extrabold leading-none ${
                            isActiveCard ? "text-white" : "text-teal-800"
                          }`}
                        >
                          {totalDocsInTimker}
                        </div>
                        <div
                          className={`mt-1 text-[11px] font-medium ${
                            isActiveCard ? "text-teal-100" : "text-slate-500"
                          }`}
                        >
                          dokumen / file
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedTimkerId ? (
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div>
                      <h2 className="text-sm font-bold text-teal-950">
                        Jelajah Folder —{" "}
                        {folderById.get(selectedTimkerId)?.name ?? ""}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Folder aktif:{" "}
                        <span className="font-semibold text-slate-800">
                          {folderPathById.get(explorerFolderId) ?? ""}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTimkerId("");
                        setExplorerFolderId("");
                      }}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Tutup Jelajah
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-teal-950">
                          Struktur Folder &amp; Subfolder
                        </span>
                        <span className="text-[10px] text-slate-500">
                          Klik &gt; / &lt;
                        </span>
                      </div>
                      <FolderTreeBranch
                        parentId={selectedTimkerId}
                        childrenByParent={childrenByParentAll}
                        selectedFolderId={explorerFolderId}
                        onSelectFolder={setExplorerFolderId}
                        docCountByFolder={docCountByFolder}
                        expandedIds={expandedFolderIds}
                        onToggleExpand={handleToggleExpandFolder}
                      />
                    </div>

                    <div className="lg:col-span-8 space-y-2.5">
                      <div className="text-xs font-bold text-teal-950">
                        Dokumen di Folder Terpilih ({explorerDocs.length})
                      </div>

                      {explorerDocs.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => selectAllDocs(explorerDocs)}
                              className="rounded border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                            >
                              Pilih Semua ({explorerDocs.length})
                            </button>
                            <span className="font-semibold text-teal-950">
                              {selectedDocIds.length} dipilih
                            </span>
                            {selectedDocIds.length > 0 ? (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={clearSelectedDocs}
                                className="text-[11px] font-semibold text-slate-600 underline hover:text-slate-900 cursor-pointer"
                              >
                                Bersihkan
                              </button>
                            ) : null}
                          </div>

                          {selectedDocIds.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {canLinkAssessment ? (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() =>
                                    openBulkLinkModal(
                                      explorerDocs.filter((d) =>
                                        selectedDocIds.includes(d.id)
                                      )
                                    )
                                  }
                                  className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                                >
                                  Tautkan ({selectedDocIds.length})
                                </button>
                              ) : null}

                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() =>
                                  handleBulkDeleteSelected(
                                    explorerDocs.filter((d) =>
                                      selectedDocIds.includes(d.id)
                                    )
                                  )
                                }
                                className="rounded border border-red-300 bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
                              >
                                Hapus ({selectedDocIds.length})
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {explorerDocs.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                          Tidak ada dokumen pada folder/subfolder ini.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {explorerDocs.map((doc) => {
                            const parentFolder = folderById.get(doc.folderId);
                            const driveFolderHref = getDriveFolderUrl(
                              parentFolder?.googleDriveFolderId
                            );
                            const linkedTargets = getLinkedTargetsForDoc(doc.id);
                            const canDeleteThisDoc =
                              isAdmin ||
                              isKatim ||
                              isArsiparis ||
                              roleLower === "pegawai" ||
                              doc.uploadedBy === currentUser.id ||
                              doc.uploadedBy === currentUser.email;

                            return (
                              <div
                                key={doc.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-teal-300"
                              >
                                <div className="min-w-0 flex-1 flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={selectedDocIds.includes(doc.id)}
                                    onChange={() => toggleSelectDoc(doc.id)}
                                    aria-label={`Pilih ${doc.fileName || doc.title}`}
                                    className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                                  />
                                  <span className="shrink-0 rounded bg-teal-50 px-2 py-0.5 text-[10px] font-bold uppercase text-teal-900">
                                    {doc.verificationStatus}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-900 truncate">
                                    {doc.fileName || doc.title}
                                  </span>
                                  <span className="shrink-0 text-[11px] text-slate-400">
                                    {(doc.fileSizeBytes / 1024).toFixed(1)} KB
                                  </span>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewDoc(doc)}
                                    className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                                  >
                                    Preview
                                  </button>
                                  {canLinkAssessment ? (
                                    <button
                                      type="button"
                                      onClick={() => openLinkFolderModal(doc)}
                                      className="rounded-md border border-teal-300 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                                    >
                                      Tautkan
                                    </button>
                                  ) : null}
                                  {isAdmin && driveFolderHref ? (
                                    <a
                                      href={driveFolderHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      Drive
                                    </a>
                                  ) : null}
                                  {canDeleteThisDoc ? (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => handleDeleteDocument(doc)}
                                      className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                    >
                                      {linkedTargets.length > 0 && !isAdmin
                                        ? "Ajukan Hapus"
                                        : "Hapus"}
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {activeTab === "register" ? (
            <RegisterExportPanel
              documents={documents}
              folders={folders}
              folderPathById={folderPathById}
              onPreviewDoc={(doc) => setPreviewDoc(doc)}
              onLinkDoc={(doc) => openLinkFolderModal(doc)}
              canLink={canLinkAssessment}
            />
          ) : null}

          {activeTab === "locked_folders" && canViewLockedFolders ? (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
              <div className="border-b border-slate-100 pb-2.5">
                <h2 className="text-sm font-bold text-teal-950">
                  Folder Terkunci / Rahasia ({lockedFolders.length})
                </h2>
              </div>

              <div className="space-y-1.5">
                {hierarchicalFolders.map((f) => {
                  const rawFolder = folderById.get(f.id);
                  return (
                    <div
                      key={f.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3.5 py-2"
                    >
                      <div className="text-xs">
                        <span className="font-bold text-slate-900">
                          {f.isLocked ? "🔒 " : "📂 "}
                          {f.pathLabel}
                        </span>
                        <span className="ml-2 text-[11px] text-slate-500">
                          ({f.isLocked ? "TERKUNCI" : "TERBUKA"})
                        </span>
                      </div>

                      {isAdmin && rawFolder ? (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleToggleLockFolder(rawFolder)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold text-white cursor-pointer ${
                            f.isLocked
                              ? "bg-emerald-700 hover:bg-emerald-800"
                              : "bg-amber-600 hover:bg-amber-700"
                          }`}
                        >
                          {f.isLocked ? "Buka Kunci" : "Kunci"}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {activeTab === "assessments" && canViewAssessmentMenu ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-xs text-indigo-950">
                <span className="font-bold">Modul LKE (Pengembangan):</span>{" "}
                Khusus pemetaan bukti dukung ke butir Lembar Kerja Evaluasi
                (LKE) dan pencatatan skor/catatan evaluator. Untuk penautan ke
                subfolder penilaian (WBK, SPIP, dll.), gunakan tombol{" "}
                <span className="font-semibold">Tautkan</span> pada daftar
                dokumen.
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                {canManageAssessments ? (
                  <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <h2 className="text-sm font-bold text-teal-950">
                      Pemetaan Dokumen ke Butir LKE
                    </h2>
                    <form
                      onSubmit={handleLinkAssessments}
                      className="mt-3 space-y-2.5"
                    >
                      <select
                        value={selectedDocForLink}
                        onChange={(e) => setSelectedDocForLink(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                      >
                        {documents.length === 0 ? (
                          <option value="">Belum ada dokumen</option>
                        ) : (
                          documents.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.fileName || d.title}
                            </option>
                          ))
                        )}
                      </select>

                      <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 p-2 space-y-1">
                        {assessments.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Belum ada butir LKE terdaftar.
                          </p>
                        ) : (
                          assessments.map((item) => (
                            <label
                              key={item.id}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={selectedAssessmentIds.includes(item.id)}
                                onChange={(e) => {
                                  setSelectedAssessmentIds((prev) =>
                                    e.target.checked
                                      ? [...prev, item.id]
                                      : prev.filter((id) => id !== item.id)
                                  );
                                }}
                              />
                              <span>
                                [{item.category}] {item.code} — {item.title}
                              </span>
                            </label>
                          ))
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={
                          busyAction ||
                          !selectedDocForLink ||
                          selectedAssessmentIds.length === 0
                        }
                        className="w-full rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 cursor-pointer"
                      >
                        Simpan Pemetaan LKE ({selectedAssessmentIds.length})
                      </button>
                    </form>
                  </section>
                ) : null}

                <section
                  className={`rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5 ${
                    canManageAssessments ? "lg:col-span-2" : "lg:col-span-3"
                  }`}
                >
                  <h2 className="text-sm font-bold text-teal-950">
                    Rekap Butir &amp; Skor LKE ({assessments.length})
                  </h2>

                  {assessments.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Butir LKE belum tersedia pada database.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {assessments.map((item) => {
                        const linkedDocs =
                          linkedDocsByAssessment.get(item.id) ?? [];
                        const scoreVal =
                          evalScoreMap[item.id] !== undefined
                            ? evalScoreMap[item.id]
                            : item.currentScore !== null
                              ? String(item.currentScore)
                              : "";
                        const statusVal =
                          evalStatusMap[item.id] ?? item.assessmentStatus;
                        const notesVal =
                          evalNotesMap[item.id] !== undefined
                            ? evalNotesMap[item.id]
                            : (item.evaluatorNotes ?? "");

                        return (
                          <div
                            key={item.id}
                            className="rounded-lg border border-slate-200 p-3 space-y-2"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-900">
                                  {item.code} • {item.category}
                                </span>
                                <h3 className="mt-1 text-xs font-bold text-slate-900">
                                  {item.title}
                                </h3>
                              </div>
                              <div className="text-xs font-semibold text-slate-600">
                                Skor: {item.currentScore ?? "-"} /{" "}
                                {item.maxScore}
                              </div>
                            </div>

                            <div className="rounded bg-slate-50 px-2.5 py-1.5 text-xs">
                              <span className="font-semibold text-slate-700">
                                Bukti Dukung ({linkedDocs.length}):
                              </span>{" "}
                              {linkedDocs.length > 0
                                ? linkedDocs
                                    .map((d) => d.fileName || d.title)
                                    .join(", ")
                                : "-"}
                            </div>

                            <div className="grid grid-cols-1 gap-2 pt-1.5 border-t border-slate-100 sm:grid-cols-4">
                              <input
                                type="number"
                                step="0.01"
                                value={scoreVal}
                                onChange={(e) =>
                                  setEvalScoreMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder={`Skor (maks ${item.maxScore})`}
                                className="rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                              <select
                                value={statusVal}
                                onChange={(e) =>
                                  setEvalStatusMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="belum_dinilai">
                                  belum_dinilai
                                </option>
                                <option value="perlu_perbaikan">
                                  perlu_perbaikan
                                </option>
                                <option value="terpenuhi">terpenuhi</option>
                              </select>
                              <input
                                type="text"
                                value={notesVal}
                                onChange={(e) =>
                                  setEvalNotesMap((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Catatan evaluator LKE"
                                className="rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => handleEvaluateAssessment(item)}
                                className="rounded bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                Simpan Nilai
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : null}

          {activeTab === "shares" && canManageShares ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <h2 className="text-sm font-bold text-teal-950">
                  Buat Tautan Berbagi Terbatas
                </h2>
                <form onSubmit={handleCreateShare} className="mt-3 space-y-2.5">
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
                          : (hierarchicalFolders[0]?.id ?? "")
                      );
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                  >
                    <option value="document">document</option>
                    <option value="folder">folder</option>
                  </select>

                  <select
                    value={shareTargetId}
                    onChange={(e) => setShareTargetId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                  >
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
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />

                  <button
                    type="submit"
                    disabled={busyAction || !shareTargetId}
                    className="w-full rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    Buat Tautan
                  </button>
                </form>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs lg:col-span-2 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-teal-950">
                    Daftar Token &amp; Tautan Berbagi Eksternal ({shares.length})
                  </h2>
                  <span className="text-[11px] text-slate-500">
                    Akses baca-saja untuk Auditor / Penilai
                  </span>
                </div>

                {shares.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                    Belum ada tautan berbagi eksternal. Buat token akses auditor
                    pada panel di sebelah kiri.
                  </p>
                ) : (
                  shares.map((s) => {
                    const targetName =
                      s.targetType === "folder"
                        ? (hierarchicalFoldersMemoPath.get(s.targetId) ??
                          folderById.get(s.targetId)?.name ??
                          s.targetId)
                        : (documents.find((d) => d.id === s.targetId)
                            ?.fileName ??
                          documents.find((d) => d.id === s.targetId)?.title ??
                          s.targetId);

                    const fullShareUrl =
                      typeof window !== "undefined"
                        ? `${window.location.origin}/share/${s.shareToken}`
                        : `/share/${s.shareToken}`;

                    const isExpired =
                      Boolean(s.expiresAt) &&
                      !Number.isNaN(new Date(s.expiresAt as string).getTime()) &&
                      Date.now() > new Date(s.expiresAt as string).getTime();

                    return (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                s.isRevoked === 1
                                  ? "bg-red-100 text-red-800"
                                  : isExpired
                                    ? "bg-amber-100 text-amber-900"
                                    : "bg-emerald-100 text-emerald-900"
                              }`}
                            >
                              {s.isRevoked === 1
                                ? "DICABUT"
                                : isExpired
                                  ? "KEDALUWARSA"
                                  : "AKTIF"}
                            </span>
                            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                              {s.targetType}
                            </span>
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {targetName}
                            </span>
                          </div>

                          <p className="text-[11px] font-mono text-teal-800 break-all">
                            {fullShareUrl}
                          </p>

                          <p className="text-[10px] text-slate-500">
                            {s.expiresAt
                              ? `Berlaku s.d. ${new Date(s.expiresAt).toLocaleString("id-ID")}`
                              : "Tanpa batas waktu (sampai dicabut)"}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {s.isRevoked === 0 && !isExpired ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(
                                      fullShareUrl
                                    );
                                    pushNotice(
                                      "success",
                                      "Tautan Disalin",
                                      "Link akses auditor berhasil disalin ke clipboard.",
                                      "link"
                                    );
                                  } catch {
                                    pushNotice(
                                      "error",
                                      "Gagal Menyalin",
                                      "Salin manual tautan pada kartu.",
                                      "link"
                                    );
                                  }
                                }}
                                className="rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                Salin Link
                              </button>
                              <a
                                href={`/share/${s.shareToken}`}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                Preview
                              </a>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => handleRevokeShare(s.id)}
                                className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                              >
                                Cabut
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </section>
            </div>
          ) : null}

          {activeTab === "users" && canManageUsers ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <h2 className="text-sm font-bold text-teal-950">
                  Tambah / Edit Role &amp; Status Akun
                </h2>
                <form onSubmit={handleSaveUser} className="mt-3 space-y-2.5">
                  <input
                    type="email"
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    placeholder="email@gmail.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    required
                  />
                  <input
                    type="text"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="Nama pegawai"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />

                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-700">
                        Pilih Role Akun (bisa lebih dari satu)
                      </span>
                      <span className="text-[10px] font-medium text-teal-800">
                        {userRoles.length} dipilih
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      {APP_ROLES.map((roleOpt) => {
                        const checked = userRoles.includes(roleOpt);
                        return (
                          <label
                            key={roleOpt}
                            className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setUserRoles((prev) =>
                                    Array.from(new Set([...prev, roleOpt]))
                                  );
                                } else {
                                  const remaining = userRoles.filter(
                                    (r) => r !== roleOpt
                                  );
                                  if (remaining.length === 0) {
                                    pushNotice(
                                      "info",
                                      "Minimal 1 Role",
                                      "Centang role pengganti terlebih dahulu sebelum menghapus role terakhir.",
                                      "user"
                                    );
                                    return;
                                  }
                                  setUserRoles(remaining);
                                }
                              }}
                            />
                            <span className="capitalize">{roleOpt}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={userActive}
                      onChange={(e) => setUserActive(e.target.checked)}
                    />
                    <span>Akun Aktif</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busyAction || userRoles.length === 0}
                    className="w-full rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    Simpan Akun
                  </button>
                </form>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs lg:col-span-2">
                <h2 className="text-sm font-bold text-teal-950">
                  Daftar Akun Whitelist ({users.length})
                </h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 pr-2">Email</th>
                        <th className="py-1.5 pr-2">Nama</th>
                        <th className="py-1.5 pr-2">Role</th>
                        <th className="py-1.5 pr-2">Status</th>
                        <th className="py-1.5">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => {
                        const isSelf =
                          u.email.toLowerCase() ===
                          currentUser.email.toLowerCase();
                        const rowRoles = parseUserRolesFromRow(u);

                        return (
                          <tr key={u.id} className="border-b border-slate-100">
                            <td className="py-2 pr-2 font-medium">{u.email}</td>
                            <td className="py-2 pr-2">{u.name}</td>
                            <td className="py-2 pr-2">
                              <span className="uppercase font-bold text-teal-800">
                                {u.role}
                              </span>
                              {rowRoles.length > 1 ? (
                                <span className="ml-1.5 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-900">
                                  +{rowRoles.length - 1} peran
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2 pr-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  u.isActive === 1
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {u.isActive === 1 ? "Aktif" : "Nonaktif"}
                              </span>
                            </td>
                            <td className="py-2">
                              <div className="flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditWhitelistUser(u)}
                                  className="rounded border border-teal-700 px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer"
                                >
                                  Edit
                                </button>
                                {!isSelf ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => handleToggleUserActive(u)}
                                      className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                                    >
                                      {u.isActive === 1
                                        ? "Nonaktifkan"
                                        : "Aktifkan"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => handleDeleteUser(u)}
                                      className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                                    >
                                      Hapus
                                    </button>
                                  </>
                                ) : null}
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
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2">
              <h2 className="text-sm font-bold text-teal-950">
                Jejak Audit Aktivitas ({auditLogs.length})
              </h2>
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-teal-950">
                      {log.action}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {new Date(log.createdAt).toLocaleString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-0.5 text-slate-700">
                    {log.actorEmail} • {log.entityType} ({log.entityId})
                  </p>
                  {log.details ? (
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      {log.details}
                    </p>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}
        </main>
      </div>

      <OperationPopup
        notices={notices}
        onDismiss={dismissNotice}
        centeredModal={false}
      />
    </div>
  );
}
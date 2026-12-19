"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

interface LinkedDocPayload {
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

interface DriveSubfolderNode {
  id: string;
  name: string;
  parentId: string | null;
  webViewLink: string | null;
  linkedDocuments: LinkedDocPayload[];
  children: DriveSubfolderNode[];
}

const FALLBACK_SUBFOLDERS = [
  "COI",
  "GPG",
  "PEKPPP",
  "PIPK",
  "PPID",
  "SPIP",
  "UPG",
  "WBK",
];

function countSubfoldersRecursive(node: DriveSubfolderNode): number {
  return node.children.reduce(
    (acc, child) => acc + 1 + countSubfoldersRecursive(child),
    0
  );
}

function countDocsRecursive(node: DriveSubfolderNode): number {
  return (
    node.linkedDocuments.length +
    node.children.reduce((acc, child) => acc + countDocsRecursive(child), 0)
  );
}

function TreeBranch({
  node,
  depth = 0,
  openMap,
  onToggle,
}: {
  node: DriveSubfolderNode;
  depth?: number;
  openMap: Record<string, boolean>;
  onToggle: (id: string) => void;
}) {
  const isOpen = openMap[node.id] ?? true;
  const hasChildren = node.children.length > 0;
  const hasDocs = node.linkedDocuments.length > 0;
  const totalDocs = countDocsRecursive(node);

  return (
    <div className={depth > 0 ? "mt-2 ml-4 border-l border-slate-200/90 pl-3.5" : ""}>
      <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-2xs">
        <button
          type="button"
          onClick={() => onToggle(node.id)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="w-3.5 text-xs text-slate-400">
            {hasChildren || hasDocs ? (isOpen ? "▾" : "▸") : "•"}
          </span>
          <span className="text-sm">📁</span>
          <span className="truncate text-sm font-semibold text-slate-800">
            {node.name}
          </span>
          {hasChildren && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
              {node.children.length} subfolder
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
            {totalDocs} dokumen
          </span>
          {node.webViewLink && (
            <a
              href={node.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
            >
              Drive
            </a>
          )}
        </div>
      </div>

      {isOpen && (
        <div className="mt-2 space-y-2">
          {hasDocs && (
            <ul className="ml-5 divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-slate-50/70">
              {node.linkedDocuments.map((doc) => (
                <li
                  key={doc.linkId}
                  className="flex flex-col justify-between gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-800">
                      📄 {doc.title}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {doc.fileName} · {doc.verificationStatus}
                    </p>
                  </div>
                  {doc.googleDriveViewLink && (
                    <a
                      href={doc.googleDriveViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-200 hover:text-indigo-700"
                    >
                      Buka
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}

          {node.children.map((child) => (
            <TreeBranch
              key={child.id}
              node={child}
              depth={depth + 1}
              openMap={openMap}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function FolderPenilaianPage() {
  const pathname = usePathname();
  const isFolderPenilaianActive = pathname?.startsWith("/folder-penilaian");

  const [subfolders, setSubfolders] = useState<string[]>(FALLBACK_SUBFOLDERS);
  const [selectedSubfolder, setSelectedSubfolder] = useState<string | null>(
    null
  );
  const [tree, setTree] = useState<DriveSubfolderNode[]>([]);
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchSubfolderTree = useCallback(async (subfolderName?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = subfolderName
        ? `?subfolder=${encodeURIComponent(subfolderName)}`
        : "";
      const res = await fetch(`/api/assessments/link${qs}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Gagal memuat folder penilaian.");
      }

      if (Array.isArray(data?.subfolders) && data.subfolders.length > 0) {
        setSubfolders(data.subfolders);
      }

      const nextTree: DriveSubfolderNode[] = Array.isArray(data?.tree)
        ? data.tree
        : [];
      setTree(nextTree);

      // Buka node level awal secara otomatis
      const initialOpen: Record<string, boolean> = {};
      const walkOpen = (nodes: DriveSubfolderNode[], level: number) => {
        for (const n of nodes) {
          initialOpen[n.id] = level <= 1;
          walkOpen(n.children, level + 1);
        }
      };
      walkOpen(nextTree, 0);
      setOpenMap(initialOpen);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Terjadi kesalahan memuat data."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void fetchSubfolderTree(null);
      }
    });
    return () => {
      active = false;
    };
  }, [fetchSubfolderTree]);

  const buttons = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const name of subfolders) {
      const clean = name.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(clean);
    }
    return list;
  }, [subfolders]);

  function handleClickButton(name: string) {
    if (selectedSubfolder?.toLowerCase() === name.toLowerCase()) {
      setSelectedSubfolder(null);
      setTree([]);
      return;
    }
    setSelectedSubfolder(name);
    void fetchSubfolderTree(name);
  }

  function handleToggleNode(id: string) {
    setOpenMap((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  }

  const rootNode = tree[0] ?? null;

  return (
    <div className="min-h-screen bg-slate-50/90 text-slate-900">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {/* Navigasi */}
        <div className="mb-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              Beranda
            </Link>
            <Link
              href="/folder-penilaian"
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                isFolderPenilaianActive
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              }`}
            >
              Folder Penilaian
            </Link>
          </div>

          <button
            type="button"
            onClick={() => void fetchSubfolderTree(selectedSubfolder)}
            disabled={loading}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            {loading ? "Memuat..." : "Muat Ulang"}
          </button>
        </div>

        {/* Kartu Tombol Subfolder Penilaian */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-2xs">
          <span className="inline-block rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
            Project Bank Data · Penilaian
          </span>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            Folder Penilaian
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Klik tombol subfolder penilaian untuk melihat struktur subfolder dan
            dokumen tertaut di bawahnya.
          </p>

          <div className="mt-5 flex flex-wrap gap-2.5">
            {buttons.map((name) => {
              const active =
                selectedSubfolder?.toLowerCase() === name.toLowerCase();
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => handleClickButton(name)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
                    active
                      ? "border-indigo-600 bg-indigo-600 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/60 hover:text-indigo-900"
                  }`}
                >
                  <span>📂</span>
                  <span>{name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {errorMsg}
          </div>
        )}

        {/* Tree Subfolder & Dokumen Tertaut di Bawah Tombol */}
        <div className="mt-5">
          {!selectedSubfolder ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center text-sm text-slate-400">
              Pilih salah satu tombol subfolder di atas untuk menampilkan tree
              folder penilaian.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Folder {selectedSubfolder}
                  </h2>
                  {rootNode && (
                    <p className="text-xs text-slate-500">
                      {countSubfoldersRecursive(rootNode)} subfolder ·{" "}
                      {countDocsRecursive(rootNode)} dokumen tertaut
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubfolder(null);
                    setTree([]);
                  }}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Tutup
                </button>
              </div>

              {loading ? (
                <p className="py-10 text-center text-sm text-slate-400">
                  Memuat tree subfolder dari Google Drive...
                </p>
              ) : !rootNode ? (
                <p className="py-10 text-center text-sm text-slate-400">
                  Subfolder <span className="font-semibold">{selectedSubfolder}</span>{" "}
                  belum ditemukan di dalam folder PENILAIAN.
                </p>
              ) : (
                <div className="mt-4 space-y-2 rounded-xl bg-slate-50/60 p-4">
                  {rootNode.children.length === 0 &&
                  rootNode.linkedDocuments.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      Belum ada subfolder atau dokumen tertaut di dalam{" "}
                      {rootNode.name}.
                    </p>
                  ) : (
                    <>
                      {rootNode.linkedDocuments.length > 0 && (
                        <TreeBranch
                          node={{ ...rootNode, children: [] }}
                          openMap={openMap}
                          onToggle={handleToggleNode}
                        />
                      )}
                      {rootNode.children.map((child) => (
                        <TreeBranch
                          key={child.id}
                          node={child}
                          openMap={openMap}
                          onToggle={handleToggleNode}
                        />
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
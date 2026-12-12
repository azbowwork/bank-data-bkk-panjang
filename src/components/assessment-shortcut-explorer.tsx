"use client";

import React, { useEffect, useMemo, useState } from "react";
import type {
  DocumentItem,
  FolderItem,
  FolderLinkItem,
} from "@/components/bank-data-dashboard";

interface AssessmentShortcutExplorerProps {
  folders: FolderItem[];
  documents: DocumentItem[];
  folderLinks: FolderLinkItem[];
  folderPathById: Map<string, string>;
  onPreviewDoc: (doc: DocumentItem) => void;
  onLinkDocToFolder: (docId: string, targetFolderId: string) => Promise<void>;
  onUnlinkLink: (link: FolderLinkItem) => Promise<void>;
  canLink: boolean;
  busyAction: boolean;
}

export function AssessmentShortcutExplorer({
  folders,
  documents,
  folderLinks,
  folderPathById,
  onPreviewDoc,
  onLinkDocToFolder,
  onUnlinkLink,
  canLink,
  busyAction,
}: AssessmentShortcutExplorerProps) {
  const penilaianRootIds = useMemo(() => {
    const ids = new Set<string>();
    for (const f of folders) {
      if (
        (f.category ?? "").toLowerCase() === "penilaian" ||
        (f.name ?? "").trim().toLowerCase() === "penilaian"
      ) {
        ids.add(f.id);
      }
    }
    return ids;
  }, [folders]);

  const assessmentGroups = useMemo(() => {
    return folders
      .filter(
        (f) =>
          f.parentId &&
          penilaianRootIds.has(f.parentId) &&
          (f.name ?? "").trim().toLowerCase() !== "penilaian"
      )
      .sort((a, b) =>
        a.name.localeCompare(b.name, "id", { sensitivity: "base" })
      );
  }, [folders, penilaianRootIds]);

  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    () => assessmentGroups[0]?.id ?? ""
  );
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");

  useEffect(() => {
    if (assessmentGroups.length === 0) {
      setSelectedGroupId("");
      setSelectedBranchId("");
      return;
    }
    if (!assessmentGroups.some((g) => g.id === selectedGroupId)) {
      const firstId = assessmentGroups[0].id;
      setSelectedGroupId(firstId);
      setSelectedBranchId(firstId);
    }
  }, [assessmentGroups, selectedGroupId]);

  const branchOptions = useMemo(() => {
    if (!selectedGroupId) return [];
    const allowed = new Set<string>([selectedGroupId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folders) {
        if (!allowed.has(f.id) && f.parentId && allowed.has(f.parentId)) {
          allowed.add(f.id);
          changed = true;
        }
      }
    }
    return folders
      .filter((f) => allowed.has(f.id))
      .map((f) => ({
        id: f.id,
        label: folderPathById.get(f.id) ?? f.name,
        driveFolderId: f.googleDriveFolderId,
      }))
      .sort((a, b) =>
        a.label.localeCompare(b.label, "id", { sensitivity: "base" })
      );
  }, [folders, selectedGroupId, folderPathById]);

  useEffect(() => {
    if (branchOptions.length === 0) {
      setSelectedBranchId("");
      return;
    }
    if (!branchOptions.some((b) => b.id === selectedBranchId)) {
      setSelectedBranchId(selectedGroupId || branchOptions[0].id);
    }
  }, [branchOptions, selectedBranchId, selectedGroupId]);

  const activeBranchId = selectedBranchId || selectedGroupId;

  const [masterSearch, setMasterSearch] = useState("");
  const [selectedMasterDocId, setSelectedMasterDocId] = useState<string>(
    () => documents[0]?.id ?? ""
  );

  const docById = useMemo(() => {
    const map = new Map<string, DocumentItem>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

  const filteredMasterDocs = useMemo(() => {
    const q = masterSearch.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (d) =>
        (d.title ?? "").toLowerCase().includes(q) ||
        (d.fileName ?? "").toLowerCase().includes(q)
    );
  }, [documents, masterSearch]);

  useEffect(() => {
    if (filteredMasterDocs.length === 0) {
      setSelectedMasterDocId("");
      return;
    }
    if (!filteredMasterDocs.some((d) => d.id === selectedMasterDocId)) {
      setSelectedMasterDocId(filteredMasterDocs[0].id);
    }
  }, [filteredMasterDocs, selectedMasterDocId]);

  const linkedDocIdsInBranch = useMemo(() => {
    const set = new Set<string>();
    for (const fl of folderLinks) {
      if (fl.targetFolderId === activeBranchId) {
        set.add(fl.documentId);
      }
    }
    return set;
  }, [folderLinks, activeBranchId]);

  const linkedShortcutsInBranch = useMemo(() => {
    if (!activeBranchId) return [];
    return folderLinks
      .filter((fl) => fl.targetFolderId === activeBranchId)
      .map((fl) => ({
        link: fl,
        doc: docById.get(fl.documentId) ?? null,
      }))
      .filter(
        (entry): entry is { link: FolderLinkItem; doc: DocumentItem } =>
          Boolean(entry.doc)
      );
  }, [folderLinks, activeBranchId, docById]);

  const activeBranchFolder = useMemo(
    () => folders.find((f) => f.id === activeBranchId) ?? null,
    [folders, activeBranchId]
  );

  const alreadyLinkedSelected =
    Boolean(selectedMasterDocId) && linkedDocIdsInBranch.has(selectedMasterDocId);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-bold text-teal-950">
            Kelompok Penilaian &amp; Penautan Shortcut Ranting
          </h2>
          <p className="text-[11px] text-slate-500">
            Menampilkan dokumen tertaut (shortcut) pada folder/ranting
            penilaian. File master asli tetap tersimpan di folder Timker 1–6.
          </p>
        </div>
      </div>

      {/* PILIHAN KELOMPOK PENILAIAN */}
      <div className="flex flex-wrap gap-1.5">
        {assessmentGroups.length === 0 ? (
          <p className="text-xs text-slate-500">
            Belum ada kelompok penilaian (subfolder di bawah folder PENILAIAN).
          </p>
        ) : (
          assessmentGroups.map((grp) => {
            const isSelected = grp.id === selectedGroupId;
            const count = folderLinks.filter(
              (fl) => fl.targetFolderId === grp.id
            ).length;
            return (
              <button
                key={grp.id}
                type="button"
                onClick={() => {
                  setSelectedGroupId(grp.id);
                  setSelectedBranchId(grp.id);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  isSelected
                    ? "bg-teal-700 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {grp.name} ({count})
              </button>
            );
          })
        )}
      </div>

      {/* PILIH RANTING & TAUTKAN DOKUMEN MASTER */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-1.5">
          <label className="block text-xs font-semibold text-slate-700">
            Ranting / Folder Penilaian
          </label>
          <select
            value={activeBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
          >
            {branchOptions.length === 0 ? (
              <option value="">Tidak ada ranting tersedia</option>
            ) : (
              branchOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))
            )}
          </select>
        </div>

        {canLink ? (
          <div className="lg:col-span-7 space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <span className="block text-xs font-semibold text-slate-700">
              Tautkan Dokumen Master (Timker 1–6) sebagai Shortcut
            </span>
            <input
              type="text"
              value={masterSearch}
              onChange={(e) => setMasterSearch(e.target.value)}
              placeholder="Cari dokumen master berdasarkan judul atau nama file..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedMasterDocId}
                onChange={(e) => setSelectedMasterDocId(e.target.value)}
                className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {filteredMasterDocs.length === 0 ? (
                  <option value="">Tidak ada dokumen cocok</option>
                ) : (
                  filteredMasterDocs.map((d) => {
                    const isAlready = linkedDocIdsInBranch.has(d.id);
                    return (
                      <option key={d.id} value={d.id}>
                        {d.fileName || d.title}
                        {isAlready ? " (Sudah tertaut)" : ""}
                      </option>
                    );
                  })
                )}
              </select>
              <button
                type="button"
                disabled={
                  busyAction ||
                  !selectedMasterDocId ||
                  !activeBranchId ||
                  alreadyLinkedSelected
                }
                onClick={() =>
                  onLinkDocToFolder(selectedMasterDocId, activeBranchId)
                }
                className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                {alreadyLinkedSelected ? "Sudah Tertaut" : "Tautkan Shortcut"}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* DAFTAR DOKUMEN TERTAUT / SHORTCUT PADA RANTING TERPILIH */}
      <div className="space-y-2.5 pt-2 border-t border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-teal-900 px-3.5 py-2.5 text-white">
          <div className="text-xs font-bold">
            {activeBranchFolder
              ? folderPathById.get(activeBranchFolder.id) ??
                activeBranchFolder.name
              : "Pilih Ranting Penilaian"}
          </div>
          <div className="flex items-center gap-2">
            {activeBranchFolder?.googleDriveFolderId ? (
              <a
                href={`https://drive.google.com/drive/folders/${encodeURIComponent(activeBranchFolder.googleDriveFolderId)}`}
                target="_blank"
                rel="noreferrer"
                className="rounded bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25"
              >
                Buka Folder di Drive
              </a>
            ) : null}
            <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-bold">
              {linkedShortcutsInBranch.length} shortcut
            </span>
          </div>
        </div>

        {linkedShortcutsInBranch.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
            Belum ada dokumen shortcut yang ditautkan ke ranting penilaian ini.
          </p>
        ) : (
          <div className="space-y-2">
            {linkedShortcutsInBranch.map(({ link, doc }) => {
              const masterFolderLabel =
                folderPathById.get(doc.folderId) ?? doc.folderId;
              return (
                <div
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {doc.title || doc.fileName}
                      </span>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                        Shortcut Tertaut
                      </span>
                      {link.googleDriveShortcutId ? (
                        <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                          Drive Shortcut Aktif
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Berkas: {doc.fileName} • Lokasi file master:{" "}
                      <span className="font-semibold text-slate-800">
                        {masterFolderLabel}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onPreviewDoc(doc)}
                      className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                    >
                      Preview
                    </button>
                    {canLink ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => onUnlinkLink(link)}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                      >
                        Tarik
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
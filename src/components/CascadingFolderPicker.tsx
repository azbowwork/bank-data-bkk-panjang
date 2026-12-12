"use client";

import React, { useMemo } from "react";

export interface FolderNodeItem {
  id: string;
  name: string;
  category: string;
  parentId: string | null;
  googleDriveFolderId?: string | null;
  isLocked?: boolean | number;
}

interface CascadingFolderPickerProps {
  folders: FolderNodeItem[];
  value: string;
  onChange: (folderId: string) => void;
  label?: string;
  allowRootOption?: boolean;
  rootOptionLabel?: string;
  focusRingClass?: string;
}

export function CascadingFolderPicker({
  folders,
  value,
  onChange,
  label = "Pilih Folder & Subfolder",
  allowRootOption = false,
  rootOptionLabel = "-- Folder Utama (Tanpa Induk) --",
  focusRingClass = "focus:border-sky-500 focus:ring-sky-500/20",
}: CascadingFolderPickerProps) {
  // ==========================================================================
  // 1. Indeks Folder & Pengelompokan Anak per Induk
  // ==========================================================================
  const folderById = useMemo(() => {
    const map = new Map<string, FolderNodeItem>();
    for (const f of folders) {
      map.set(f.id, f);
    }
    return map;
  }, [folders]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, FolderNodeItem[]>();
    for (const f of folders) {
      const validParent =
        f.parentId && folderById.has(f.parentId) ? f.parentId : null;
      const bucket = map.get(validParent) ?? [];
      bucket.push(f);
      map.set(validParent, bucket);
    }
    for (const [, bucket] of map) {
      bucket.sort((a, b) => a.name.localeCompare(b.name, "id"));
    }
    return map;
  }, [folders, folderById]);

  // ==========================================================================
  // 2. Susun Rantai Folder Terpilih & Level Dropdown yang Ditampilkan
  // ==========================================================================
  const selectedChain = useMemo(() => {
    if (!value || !folderById.has(value)) return [];
    const chain: string[] = [];
    const seen = new Set<string>();
    let current: string | null = value;

    while (current && folderById.has(current) && !seen.has(current)) {
      seen.add(current);
      chain.unshift(current);
      const nextParent: string | null =
        folderById.get(current)?.parentId ?? null;
      current = nextParent && folderById.has(nextParent) ? nextParent : null;
    }

    return chain;
  }, [value, folderById]);

  const dropdownLevels = useMemo(() => {
    const levels: Array<{
      parentId: string | null;
      selectedId: string;
      options: FolderNodeItem[];
    }> = [];

    let parentKey: string | null = null;
    let depth = 0;

    while (true) {
      const options = childrenByParent.get(parentKey) ?? [];
      if (options.length === 0) break;

      const selectedId = selectedChain[depth] ?? "";
      levels.push({
        parentId: parentKey,
        selectedId,
        options,
      });

      // Hanya buka level berikutnya jika folder di level ini sudah dipilih & punya subfolder
      if (!selectedId) break;
      const nextChildren = childrenByParent.get(selectedId) ?? [];
      if (nextChildren.length === 0) break;

      parentKey = selectedId;
      depth += 1;
    }

    return levels;
  }, [childrenByParent, selectedChain]);

  // ==========================================================================
  // 3. Handler Perubahan Level & Breadcrumb Jalur
  // ==========================================================================
  const handleSelectAtLevel = (levelIndex: number, nextFolderId: string) => {
    if (!nextFolderId) {
      if (levelIndex === 0) {
        onChange("");
      } else {
        onChange(selectedChain[levelIndex - 1] ?? "");
      }
      return;
    }
    onChange(nextFolderId);
  };

  const breadcrumbPath = selectedChain
    .map((id) => folderById.get(id)?.name)
    .filter((name): name is string => Boolean(name));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          {label}
        </span>
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-xs font-medium text-slate-500 underline hover:text-slate-800 cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>

      {dropdownLevels.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
          Belum ada folder tersedia. Sinkronkan dari Google Drive atau buat
          folder baru.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {dropdownLevels.map((lvl, idx) => (
            <div key={`${lvl.parentId ?? "root"}-${idx}`} className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-500">
                {idx === 0 ? "Folder Utama" : `Subfolder Level ${idx + 1}`}
              </label>
              <select
                value={lvl.selectedId}
                onChange={(e) => handleSelectAtLevel(idx, e.target.value)}
                className={`w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:ring-2 ${focusRingClass}`}
              >
                <option value="">
                  {idx === 0 && allowRootOption
                    ? rootOptionLabel
                    : idx === 0
                    ? "-- Pilih Folder Utama --"
                    : "-- Gunakan Folder Level Ini --"}
                </option>
                {lvl.options.map((opt) => {
                  const hasChildren =
                    (childrenByParent.get(opt.id) ?? []).length > 0;
                  return (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                      {hasChildren ? " ›" : ""}
                    </option>
                  );
                })}
              </select>
            </div>
          ))}
        </div>
      )}

      {breadcrumbPath.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-slate-100 px-3 py-1.5 text-xs text-slate-700">
          <span className="font-semibold text-slate-500">Jalur aktif:</span>
          {breadcrumbPath.map((segment, i) => (
            <React.Fragment key={`${segment}-${i}`}>
              {i > 0 && <span className="text-slate-400">/</span>}
              <span
                className={
                  i === breadcrumbPath.length - 1
                    ? "font-semibold text-slate-900"
                    : "text-slate-600"
                }
              >
                {segment}
              </span>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
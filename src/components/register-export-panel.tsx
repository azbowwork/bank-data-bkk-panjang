"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { DocumentItem, FolderItem } from "@/components/bank-data-dashboard";

interface RegisterExportPanelProps {
  documents?: DocumentItem[];
  folders?: FolderItem[];
  folderPathById?: Map<string, string> | Record<string, string>;
  onLinkDoc?: (doc: DocumentItem) => void;
  canLink?: boolean;
}

interface RegisterPreset {
  id: string;
  label: string;
  query: string;
  excludeTokens?: string[];
  isCustom?: boolean;
}

const DEFAULT_PRESETS: RegisterPreset[] = [
  { id: "all", label: "Semua Dokumen", query: "" },
  { id: "sk", label: "Daftar SK", query: "sk" },
  { id: "sop", label: "Daftar SOP", query: "sop" },
  { id: "kuitansi", label: "Kuitansi", query: "kuitansi" },
  { id: "pedoman", label: "Pedoman / Panduan", query: "pedoman" },
  { id: "kak", label: "MOU", query: "MOU" },
  { id: "bast", label: "BAST / Berita Acara", query: "bast" },
  { id: "surat_masuk", label: "Surat Masuk", query: "surat masuk" },
  { id: "surat_keluar", label: "Surat Keluar", query: "surat keluar" },
  {
    id: "laporan",
    label: "Laporan",
    query: "laporan",
    excludeTokens: ["sop", "sk", "surat keputusan", "kuitansi"],
  },
];

const CUSTOM_PRESETS_STORAGE_KEY = "bank_data_custom_register_presets_v1";

function csvEscape(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function htmlEscape(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hasWordOrToken(haystack: string, needle: string): boolean {
  const clean = needle.trim().toLowerCase();
  if (!clean) return false;
  if (/^[a-z0-9]{2,5}$/i.test(clean)) {
    return new RegExp(`(^|[^a-z0-9])${clean}([^a-z0-9]|$)`, "i").test(
      haystack
    );
  }
  return haystack.includes(clean);
}

function toFileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "register-dokumen";
}

function getDrivePreviewHref(doc: DocumentItem): string | null {
  if (doc.googleDriveFileId && doc.googleDriveFileId.trim()) {
    return `https://drive.google.com/file/d/${encodeURIComponent(doc.googleDriveFileId.trim())}/preview`;
  }
  if (doc.googleDriveViewLink && doc.googleDriveViewLink.trim()) {
    return doc.googleDriveViewLink.trim();
  }
  return null;
}

export function RegisterExportPanel({
  documents,
  folders,
  folderPathById,
  onLinkDoc,
  canLink = false,
}: RegisterExportPanelProps) {
  const [customPresets, setCustomPresets] = useState<RegisterPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string>("all");
  const [keyword, setKeyword] = useState("");
  const [registerTitle, setRegisterTitle] = useState("Register Dokumen");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | "master_data" | "penilaian"
  >("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [exportFormat, setExportFormat] = useState<"excel" | "csv">("excel");
  const [newPresetLabel, setNewPresetLabel] = useState("");
  const [newPresetQuery, setNewPresetQuery] = useState("");

  const safeDocuments = useMemo(
    () => (Array.isArray(documents) ? documents : []),
    [documents]
  );

  const safeFolders = useMemo(
    () => (Array.isArray(folders) ? folders : []),
    [folders]
  );

  const safeFolderPathById = useMemo(() => {
    if (folderPathById instanceof Map) {
      return folderPathById;
    }
    if (folderPathById && typeof folderPathById === "object") {
      return new Map<string, string>(Object.entries(folderPathById));
    }
    return new Map<string, string>();
  }, [folderPathById]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is RegisterPreset =>
            item &&
            typeof item.id === "string" &&
            typeof item.label === "string" &&
            typeof item.query === "string"
        );
        setCustomPresets(valid.map((v) => ({ ...v, isCustom: true })));
      }
    } catch {
      // Abaikan error storage
    }
  }, []);

  function saveCustomPresets(next: RegisterPreset[]) {
    setCustomPresets(next);
    try {
      window.localStorage.setItem(
        CUSTOM_PRESETS_STORAGE_KEY,
        JSON.stringify(next)
      );
    } catch {
      // Abaikan error storage
    }
  }

  const allPresets = useMemo(
    () => [...DEFAULT_PRESETS, ...customPresets],
    [customPresets]
  );

  const activePreset = useMemo(
    () => allPresets.find((p) => p.id === activePresetId) ?? null,
    [allPresets, activePresetId]
  );

  const folderById = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of safeFolders) map.set(f.id, f);
    return map;
  }, [safeFolders]);

  const filteredRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();

    return safeDocuments
      .filter((doc) => {
        const folder = folderById.get(doc.folderId);
        if (categoryFilter !== "all") {
          const cat = (folder?.category ?? "").trim().toLowerCase();
          if (cat !== categoryFilter) return false;
        }
        if (statusFilter !== "all" && doc.verificationStatus !== statusFilter) {
          return false;
        }

        const pathLabel = (
          safeFolderPathById.get(doc.folderId) ??
          folder?.name ??
          ""
        ).toLowerCase();
        const titleAndFile = `${doc.title ?? ""} ${doc.fileName ?? ""}`
          .trim()
          .toLowerCase();
        const createdBy = (doc.createdByLabel ?? "").toLowerCase();
        const fullHaystack = `${titleAndFile} ${pathLabel} ${createdBy}`;

        if (activePreset?.excludeTokens?.length) {
          const excluded = activePreset.excludeTokens.some((tok) =>
            hasWordOrToken(titleAndFile, tok)
          );
          if (excluded) return false;
        }

        if (!kw) return true;
        return hasWordOrToken(fullHaystack, kw);
      })
      .sort((a, b) =>
        (a.fileName || a.title || "").localeCompare(
          b.fileName || b.title || "",
          "id",
          {
            sensitivity: "base",
          }
        )
      );
  }, [
    safeDocuments,
    folderById,
    safeFolderPathById,
    categoryFilter,
    statusFilter,
    activePreset,
    keyword,
  ]);

  function handleApplyPreset(preset: RegisterPreset) {
    setActivePresetId(preset.id);
    setKeyword(preset.query);
    setRegisterTitle(
      preset.query
        ? `Register ${preset.label.replace(/^Daftar\s+/i, "")}`
        : "Register Dokumen"
    );
  }

  function handleKeywordChange(nextVal: string) {
    setKeyword(nextVal);
    const matched = allPresets.find(
      (p) => p.query.toLowerCase() === nextVal.trim().toLowerCase()
    );
    setActivePresetId(matched ? matched.id : "custom");
  }

  function handleAddPreset(e: React.FormEvent) {
    e.preventDefault();
    const label = newPresetLabel.trim();
    const query = newPresetQuery.trim() || label;
    if (!label || !query) return;

    const id = `custom-${Date.now()}`;
    const created: RegisterPreset = {
      id,
      label,
      query,
      isCustom: true,
    };
    const next = [...customPresets, created];
    saveCustomPresets(next);
    setNewPresetLabel("");
    setNewPresetQuery("");
    handleApplyPreset(created);
  }

  function handleRemoveCustomPreset(presetId: string) {
    const next = customPresets.filter((p) => p.id !== presetId);
    saveCustomPresets(next);
    if (activePresetId === presetId) {
      handleApplyPreset(DEFAULT_PRESETS[0]);
    }
  }

  function triggerDownload(content: string, mimeType: string, extension: string) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const slug = toFileSlug(registerTitle);
    link.href = url;
    link.download = `${slug}-${new Date().toISOString().slice(0, 10)}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handleExport() {
    if (filteredRows.length === 0) return;

    const headers = [
      "No",
      "Nama Dokumen / File",
      "Judul Dokumen",
      "Lokasi Folder",
      "Pembuat / Timker",
      "Status Verifikasi",
      "Ukuran (KB)",
      "Tanggal Input",
    ];

    const rowsData = filteredRows.map((doc, idx) => [
      idx + 1,
      doc.fileName || doc.title,
      doc.title,
      safeFolderPathById.get(doc.folderId) ??
        folderById.get(doc.folderId)?.name ??
        doc.folderId,
      doc.createdByLabel,
      doc.verificationStatus,
      ((doc.fileSizeBytes ?? 0) / 1024).toFixed(1),
      doc.createdAt ? new Date(doc.createdAt).toLocaleDateString("id-ID") : "",
    ]);

    if (exportFormat === "csv") {
      const lines = [
        headers.map(csvEscape).join(","),
        ...rowsData.map((r) => r.map(csvEscape).join(",")),
      ];
      triggerDownload(
        "\uFEFF" + lines.join("\n"),
        "text/csv;charset=utf-8;",
        "csv"
      );
      return;
    }

    const htmlTable = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8" />
        <style>
          table { border-collapse: collapse; width: 100%; font-family: Arial, sans-serif; font-size: 11pt; }
          th { background-color: #0f766e; color: #ffffff; border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
          td { border: 1px solid #cbd5e1; padding: 5px 8px; vertical-align: top; }
          h2 { font-family: Arial, sans-serif; margin-bottom: 8px; }
        </style>
      </head>
      <body>
        <h2>${htmlEscape(registerTitle || "Register Dokumen")}</h2>
        <table>
          <thead>
            <tr>${headers.map((h) => `<th>${htmlEscape(h)}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${rowsData
              .map(
                (r) =>
                  `<tr>${r.map((cell) => `<td>${htmlEscape(cell)}</td>`).join("")}</tr>`
              )
              .join("")}
          </tbody>
        </table>
      </body>
      </html>
    `;

    triggerDownload(
      "\uFEFF" + htmlTable,
      "application/vnd.ms-excel;charset=utf-8;",
      "xls"
    );
  }

  function handlePrintFilteredRegister() {
    if (filteredRows.length === 0) return;

    const printWin = window.open("", "_blank", "width=960,height=700");
    if (!printWin) return;

    const filterSummary = [
      keyword.trim() ? `Kata kunci: "${keyword.trim()}"` : "Semua kata kunci",
      categoryFilter === "all"
        ? "Semua folder"
        : categoryFilter === "master_data"
          ? "MASTER DATA"
          : "PENILAIAN",
      statusFilter === "all" ? "Semua status" : `Status: ${statusFilter}`,
      `Total: ${filteredRows.length} dokumen`,
    ].join(" • ");

    const tableRowsHtml = filteredRows
      .map((doc, idx) => {
        const folderPath =
          safeFolderPathById.get(doc.folderId) ??
          folderById.get(doc.folderId)?.name ??
          doc.folderId;
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td><strong>${htmlEscape(doc.fileName || doc.title)}</strong></td>
            <td>${htmlEscape(folderPath)}</td>
            <td>${htmlEscape(doc.createdByLabel)}</td>
            <td style="text-transform:uppercase;">${htmlEscape(doc.verificationStatus)}</td>
          </tr>
        `;
      })
      .join("");

    printWin.document.open();
    printWin.document.write(`
      <!doctype html>
      <html lang="id">
      <head>
        <meta charset="utf-8" />
        <title>${htmlEscape(registerTitle || "Register Dokumen")}</title>
        <style>
          body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 11px; }
          h1 { font-size: 16px; margin: 0 0 4px 0; color: #042f2e; }
          .meta { font-size: 11px; color: #475569; margin-bottom: 14px; }
          table { width: 100%; border-collapse: collapse; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
          th { background: #f1f5f9; font-weight: bold; }
          @media print {
            body { margin: 12px; }
          }
        </style>
      </head>
      <body>
        <h1>${htmlEscape(registerTitle || "Register Dokumen")}</h1>
        <div class="meta">${htmlEscape(filterSummary)}</div>
        <table>
          <thead>
            <tr>
              <th style="width:36px;text-align:center;">No</th>
              <th>Nama Dokumen / File</th>
              <th>Lokasi Folder</th>
              <th>Pembuat / Timker</th>
              <th style="width:90px;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${tableRowsHtml}
          </tbody>
        </table>
        <script>
          window.onload = function () {
            window.print();
          };
        </script>
      </body>
      </html>
    `);
    printWin.document.close();
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-bold text-teal-950">
            Pintasan Pencarian Lintas Folder &amp; Export Register
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Menyisir seluruh folder &amp; subfolder untuk menyusun daftar register
            (SK, SOP, Kuitansi, Pedoman, dll.) dan mengekspornya ke Excel, CSV,
            atau PDF.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Format Export"
            value={exportFormat}
            onChange={(e) =>
              setExportFormat(e.target.value as "excel" | "csv")
            }
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
          >
            <option value="excel">Excel (.xls)</option>
            <option value="csv">CSV (.csv)</option>
          </select>

          <button
            type="button"
            onClick={handleExport}
            disabled={filteredRows.length === 0}
            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
          >
            Export ({filteredRows.length})
          </button>

          <button
            type="button"
            onClick={handlePrintFilteredRegister}
            disabled={filteredRows.length === 0}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            Print / PDF
          </button>
        </div>
      </div>

      {/* Pintasan Cepat */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-slate-500 mr-1">
          Pintasan:
        </span>
        {allPresets.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <div key={preset.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => handleApplyPreset(preset)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                  active
                    ? "bg-teal-700 text-white"
                    : "bg-teal-50 text-teal-900 hover:bg-teal-100 border border-teal-200/70"
                } ${preset.isCustom ? "pr-2" : ""}`}
              >
                <span>{preset.label}</span>
                {preset.isCustom ? (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Hapus pintasan ${preset.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveCustomPreset(preset.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        handleRemoveCustomPreset(preset.id);
                      }
                    }}
                    className={`ml-1.5 inline-block rounded-full px-1 text-[10px] ${
                      active
                        ? "hover:bg-white/20 text-white"
                        : "hover:bg-red-100 text-slate-500 hover:text-red-700"
                    }`}
                  >
                    ✕
                  </span>
                ) : null}
              </button>
            </div>
          );
        })}
      </div>

      {/* Tambah Pintasan Kategori Baru */}
      <form
        onSubmit={handleAddPreset}
        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
      >
        <span className="text-[11px] font-semibold text-slate-600">
          Tambah Pintasan:
        </span>
        <input
          type="text"
          value={newPresetLabel}
          onChange={(e) => setNewPresetLabel(e.target.value)}
          placeholder="Label (mis. Kuitansi / BAST)"
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
        />
        <input
          type="text"
          value={newPresetQuery}
          onChange={(e) => setNewPresetQuery(e.target.value)}
          placeholder="Kata kunci (opsional, default = label)"
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
        />
        <button
          type="submit"
          className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
        >
          + Tambah
        </button>
      </form>

      {/* Filter & Judul Register */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600">
            Kata Kunci Pencarian
          </label>
          <input
            type="text"
            value={keyword}
            onChange={(e) => handleKeywordChange(e.target.value)}
            placeholder="Contoh: SK, SOP, Kuitansi..."
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600">
            Judul Register Export
          </label>
          <input
            type="text"
            value={registerTitle}
            onChange={(e) => setRegisterTitle(e.target.value)}
            placeholder="Nama register"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600">
            Cabang Folder
          </label>
          <select
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(
                e.target.value as "all" | "master_data" | "penilaian"
              )
            }
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="all">Semua Folder</option>
            <option value="master_data">MASTER DATA (Timker 1–6)</option>
            <option value="penilaian">PENILAIAN</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-600">
            Status Verifikasi
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="all">Semua Status</option>
            <option value="menunggu">menunggu</option>
            <option value="verified">verified</option>
            <option value="revision">revision</option>
            <option value="rejected">rejected</option>
          </select>
        </div>
      </div>

      {/* Tabel Register */}
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800">
            {registerTitle || "Register Dokumen"}
          </span>
          <span className="text-[11px] font-semibold text-slate-500">
            Total: {filteredRows.length} dokumen
          </span>
        </div>

        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-600">
              <th className="py-2 px-3 w-10">No</th>
              <th className="py-2 px-3">Nama Dokumen / File</th>
              <th className="py-2 px-3">Lokasi Folder</th>
              <th className="py-2 px-3">Pembuat / Timker</th>
              <th className="py-2 px-3">Status</th>
              <th className="py-2 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="py-6 px-3 text-center text-slate-500"
                >
                  Tidak ada dokumen yang sesuai dengan filter/kata kunci.
                </td>
              </tr>
            ) : (
              filteredRows.map((doc, idx) => {
                const previewHref = getDrivePreviewHref(doc);
                return (
                  <tr key={doc.id} className="hover:bg-slate-50/80">
                    <td className="py-2 px-3 text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-3 font-semibold text-slate-900">
                      {doc.fileName || doc.title}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {safeFolderPathById.get(doc.folderId) ??
                        folderById.get(doc.folderId)?.name ??
                        doc.folderId}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {doc.createdByLabel}
                    </td>
                    <td className="py-2 px-3">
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
                    </td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {previewHref ? (
                          <a
                            href={previewHref}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded bg-teal-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                          >
                            Preview
                          </a>
                        ) : (
                          <span className="rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-400">
                            Preview
                          </span>
                        )}
                        {canLink && onLinkDoc ? (
                          <button
                            type="button"
                            onClick={() => onLinkDoc(doc)}
                            className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                          >
                            Tautkan
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
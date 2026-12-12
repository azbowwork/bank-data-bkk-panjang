"use client";

import React, { useMemo, useState } from "react";
import type { DocumentItem, FolderItem } from "@/components/bank-data-dashboard";

interface CrossFolderRegisterPreviewProps {
  documents: DocumentItem[];
  folders: FolderItem[];
  folderPathById: Map<string, string>;
  canLink?: boolean;
  onLinkDoc?: (doc: DocumentItem) => void;
}

function getDrivePreviewUrl(driveFileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/preview`;
}

export function CrossFolderRegisterPreview({
  documents,
  folders,
  folderPathById,
  canLink = false,
  onLinkDoc,
}: CrossFolderRegisterPreviewProps) {
  const [keyword, setKeyword] = useState("");
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [activePreviewDoc, setActivePreviewDoc] = useState<DocumentItem | null>(
    null
  );

  const folderById = useMemo(() => {
    const map = new Map<string, FolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const folderOptions = useMemo(() => {
    const usedFolderIds = new Set(documents.map((d) => d.folderId));
    return Array.from(usedFolderIds)
      .map((id) => ({
        id,
        label: folderPathById.get(id) ?? folderById.get(id)?.name ?? id,
      }))
      .sort((a, b) =>
        a.label.localeCompare(b.label, "id", { sensitivity: "base" })
      );
  }, [documents, folderPathById, folderById]);

  const filteredDocuments = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return documents.filter((doc) => {
      if (selectedFolderId && doc.folderId !== selectedFolderId) {
        return false;
      }
      if (
        statusFilter !== "all" &&
        (doc.verificationStatus ?? "").toLowerCase() !== statusFilter
      ) {
        return false;
      }
      if (!kw) return true;

      const folderLabel = (
        folderPathById.get(doc.folderId) ??
        folderById.get(doc.folderId)?.name ??
        ""
      ).toLowerCase();

      return (
        (doc.title ?? "").toLowerCase().includes(kw) ||
        (doc.fileName ?? "").toLowerCase().includes(kw) ||
        (doc.createdByLabel ?? "").toLowerCase().includes(kw) ||
        folderLabel.includes(kw)
      );
    });
  }, [documents, keyword, selectedFolderId, statusFilter, folderPathById, folderById]);

  return (
    <div className="space-y-4">
      {/* PANEL PREVIEW AKTIF SAAT DIKLIK */}
      {activePreviewDoc ? (
        <section className="rounded-xl border border-teal-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-teal-950 truncate">
                Preview: {activePreviewDoc.fileName || activePreviewDoc.title}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Folder / Timker:{" "}
                <span className="font-semibold text-slate-800">
                  {folderPathById.get(activePreviewDoc.folderId) ??
                    activePreviewDoc.folderId}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              {activePreviewDoc.googleDriveViewLink ? (
                <a
                  href={activePreviewDoc.googleDriveViewLink}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Buka di Drive
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => setActivePreviewDoc(null)}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Tutup Preview
              </button>
            </div>
          </div>

          <iframe
            src={getDrivePreviewUrl(activePreviewDoc.googleDriveFileId)}
            title={`Preview ${activePreviewDoc.fileName || activePreviewDoc.title}`}
            className="h-[70vh] w-full rounded-lg border border-slate-200 bg-slate-50"
            allow="autoplay"
          />
        </section>
      ) : null}

      {/* FILTER & TABEL REGISTER LINTAS FOLDER / TIMKER */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-bold text-teal-950">
              Register Dokumen Lintas Folder / Timker ({filteredDocuments.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Klik tombol <strong>Preview</strong> pada baris manapun untuk
              menampilkan dokumen langsung di halaman ini.
            </p>
          </div>

          {(keyword || selectedFolderId || statusFilter !== "all") && (
            <button
              type="button"
              onClick={() => {
                setKeyword("");
                setSelectedFolderId("");
                setStatusFilter("all");
              }}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Reset Filter
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Cari judul, nama file, Timker, atau folder..."
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-teal-600"
          />

          <select
            value={selectedFolderId}
            onChange={(e) => setSelectedFolderId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-teal-600"
          >
            <option value="">Semua Folder / Timker</option>
            {folderOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-teal-600"
          >
            <option value="all">Semua Status Verifikasi</option>
            <option value="verified">verified</option>
            <option value="revision">revision</option>
            <option value="rejected">rejected</option>
            <option value="menunggu">menunggu</option>
          </select>
        </div>

        {filteredDocuments.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
            Tidak ada dokumen yang sesuai dengan filter saat ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">No</th>
                  <th className="py-2 pr-3 font-semibold">Dokumen / Berkas</th>
                  <th className="py-2 pr-3 font-semibold">Folder / Timker</th>
                  <th className="py-2 pr-3 font-semibold">Pembuat</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDocuments.map((doc, idx) => {
                  const isSelected = activePreviewDoc?.id === doc.id;
                  return (
                    <tr
                      key={doc.id}
                      className={isSelected ? "bg-teal-50/60" : "hover:bg-slate-50"}
                    >
                      <td className="py-2.5 pr-3 text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900">
                          {doc.fileName || doc.title}
                        </div>
                        {doc.title && doc.fileName && doc.title !== doc.fileName ? (
                          <div className="text-[11px] text-slate-500">
                            {doc.title}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">
                        {folderPathById.get(doc.folderId) ??
                          folderById.get(doc.folderId)?.name ??
                          doc.folderId}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        {doc.createdByLabel || "-"}
                      </td>
                      <td className="py-2.5 pr-3">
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
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActivePreviewDoc(doc)}
                            className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                          >
                            {isSelected ? "Sedang Dipreview" : "Preview"}
                          </button>
                          {canLink && onLinkDoc ? (
                            <button
                              type="button"
                              onClick={() => onLinkDoc(doc)}
                              className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                            >
                              Tautkan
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
  );
}
"use client";

import React, { useEffect } from "react";

export type OperationCategory =
  | "sync"
  | "upload"
  | "folder"
  | "link"
  | "delete"
  | "user"
  | "export"
  | "general";

export type OperationVariant = "success" | "error" | "info";

export interface OperationNotice {
  id: string;
  variant: OperationVariant;
  category?: OperationCategory;
  title: string;
  message: string;
  durationMs?: number;
}

interface OperationPopupProps {
  notices: OperationNotice[];
  onDismiss: (id: string) => void;
  /** Jika true, tampilkan di tengah layar sebagai modal pop-up; default false (toast pojok kanan atas) */
  centeredModal?: boolean;
}

const CATEGORY_LABELS: Record<OperationCategory, string> = {
  sync: "Sinkronisasi",
  upload: "Upload Dokumen",
  folder: "Folder",
  link: "Tautan Subfolder",
  delete: "Penghapusan",
  user: "Akun & Role",
  export: "Export Register",
  general: "Sistem",
};

function NoticeCard({
  notice,
  onDismiss,
}: {
  notice: OperationNotice;
  onDismiss: (id: string) => void;
}) {
  const duration = notice.durationMs ?? (notice.variant === "error" ? 6500 : 4200);

  useEffect(() => {
    if (duration <= 0) return;
    const timer = window.setTimeout(() => {
      onDismiss(notice.id);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [notice.id, duration, onDismiss]);

  const isSuccess = notice.variant === "success";
  const isError = notice.variant === "error";

  const containerStyle = isSuccess
    ? "border-emerald-300 bg-white text-slate-900 shadow-lg ring-1 ring-emerald-500/15"
    : isError
      ? "border-red-300 bg-white text-slate-900 shadow-lg ring-1 ring-red-500/15"
      : "border-teal-300 bg-white text-slate-900 shadow-lg ring-1 ring-teal-500/15";

  const badgeStyle = isSuccess
    ? "bg-emerald-100 text-emerald-800 border-emerald-200"
    : isError
      ? "bg-red-100 text-red-800 border-red-200"
      : "bg-teal-100 text-teal-800 border-teal-200";

  const iconBg = isSuccess
    ? "bg-emerald-600 text-white"
    : isError
      ? "bg-red-600 text-white"
      : "bg-teal-700 text-white";

  const statusText = isSuccess ? "BERHASIL" : isError ? "GAGAL" : "INFO";
  const categoryLabel = notice.category
    ? CATEGORY_LABELS[notice.category]
    : CATEGORY_LABELS.general;

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={`w-full max-w-sm rounded-xl border p-3.5 transition-all ${containerStyle}`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${iconBg}`}
        >
          {isSuccess ? "✓" : isError ? "✕" : "i"}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${badgeStyle}`}
            >
              {statusText}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
              {categoryLabel}
            </span>
          </div>

          <div className="mt-1 text-xs font-bold text-slate-950">
            {notice.title}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 break-words">
            {notice.message}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onDismiss(notice.id)}
          aria-label="Tutup pemberitahuan"
          className="rounded-md px-1.5 py-0.5 text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

export function OperationPopup({
  notices,
  onDismiss,
  centeredModal = false,
}: OperationPopupProps) {
  if (notices.length === 0) return null;

  if (centeredModal) {
    const latest = notices[notices.length - 1];
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
        <div className="w-full max-w-sm space-y-2">
          <NoticeCard notice={latest} onDismiss={onDismiss} />
          {notices.length > 1 ? (
            <div className="flex items-center justify-between rounded-lg bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow">
              <span>+{notices.length - 1} pemberitahuan lainnya</span>
              <button
                type="button"
                onClick={() => notices.forEach((n) => onDismiss(n.id))}
                className="font-semibold text-teal-800 hover:underline cursor-pointer"
              >
                Tutup semua
              </button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed top-4 right-4 z-50 flex flex-col items-end gap-2.5">
      {notices.map((notice) => (
        <div key={notice.id} className="pointer-events-auto w-full max-w-sm">
          <NoticeCard notice={notice} onDismiss={onDismiss} />
        </div>
      ))}
    </div>
  );
}
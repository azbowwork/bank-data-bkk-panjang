"use client";

import React from "react";

interface MultiDocSelectionBarProps {
  selectedCount: number;
  totalVisibleCount: number;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onBulkLink?: () => void;
  onBulkDelete?: () => void;
  onBulkVerify?: (status: "verified" | "revision" | "rejected") => void;
  canLink?: boolean;
  canDelete?: boolean;
  canVerify?: boolean;
  busyAction?: boolean;
}

export function MultiDocSelectionBar({
  selectedCount,
  totalVisibleCount,
  onSelectAllVisible,
  onClearSelection,
  onBulkLink,
  onBulkDelete,
  onBulkVerify,
  canLink = false,
  canDelete = false,
  canVerify = false,
  busyAction = false,
}: MultiDocSelectionBarProps) {
  if (totalVisibleCount === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busyAction}
          onClick={onSelectAllVisible}
          className="rounded border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
        >
          Pilih Semua ({totalVisibleCount})
        </button>

        <span className="font-semibold text-teal-950">
          {selectedCount} dokumen dipilih
        </span>

        {selectedCount > 0 ? (
          <button
            type="button"
            disabled={busyAction}
            onClick={onClearSelection}
            className="text-[11px] font-semibold text-slate-600 underline hover:text-slate-900 cursor-pointer"
          >
            Bersihkan
          </button>
        ) : null}
      </div>

      {selectedCount > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {canLink && onBulkLink ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={onBulkLink}
              className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
            >
              Tautkan ({selectedCount})
            </button>
          ) : null}

          {canVerify && onBulkVerify ? (
            <>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onBulkVerify("verified")}
                className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                Verifikasi ({selectedCount})
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onBulkVerify("revision")}
                className="rounded bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
              >
                Revisi ({selectedCount})
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onBulkVerify("rejected")}
                className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
              >
                Tolak ({selectedCount})
              </button>
            </>
          ) : null}

          {canDelete && onBulkDelete ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={onBulkDelete}
              className="rounded border border-red-300 bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 cursor-pointer"
            >
              Hapus ({selectedCount})
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
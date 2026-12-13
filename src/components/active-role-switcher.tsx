"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AppRole } from "@/lib/rbac";

const ROLE_LABELS: Record<AppRole, string> = {
  admin: "Admin",
  katim: "Katim",
  arsiparis: "Arsiparis",
  verifikator: "Verifikator",
  auditor: "Auditor",
  pegawai: "Pegawai",
};

export function ActiveRoleSwitcher({
  roles,
  activeRole,
  variant = "header",
}: {
  roles: AppRole[];
  activeRole: AppRole;
  variant?: "header" | "sidebar";
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<AppRole>(activeRole);
  const [isPending, startTransition] = useTransition();

  function handleChange(nextRole: AppRole) {
    setSelected(nextRole);
    startTransition(async () => {
      const res = await fetch("/api/session/active-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.ok) {
        router.refresh();
      } else {
        setSelected(activeRole);
      }
    });
  }

  if (variant === "sidebar") {
    const additionalRoles = roles.filter((r) => r !== activeRole);
    return (
      <div className="space-y-1.5 rounded-lg border border-white/15 bg-white/10 p-2 text-[11px] text-white">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold text-emerald-100">
            Peran: <strong className="text-white">{ROLE_LABELS[activeRole]}</strong>
          </span>
          {roles.length > 1 ? (
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-100">
              +{roles.length - 1}
            </span>
          ) : null}
        </div>

        {additionalRoles.length > 0 ? (
          <div className="text-[10px] text-emerald-100/90 leading-snug">
            Peran tambahan:{" "}
            <span className="font-semibold text-white">
              {additionalRoles.map((r) => ROLE_LABELS[r]).join(", ")}
            </span>
          </div>
        ) : null}

        {roles.length > 1 ? (
          <div className="pt-0.5">
            <label className="block text-[9px] uppercase tracking-wider text-emerald-200/80 mb-1">
              Ganti Peran Aktif
            </label>
            <select
              value={selected}
              disabled={isPending}
              onChange={(e) => handleChange(e.target.value as AppRole)}
              className="w-full rounded border border-white/25 bg-teal-950/90 px-2 py-1 text-[11px] font-semibold text-white focus:border-emerald-300 focus:outline-none cursor-pointer"
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
    );
  }

  if (roles.length <= 1) {
    return (
      <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
        Peran: {ROLE_LABELS[activeRole]}
      </span>
    );
  }

  return (
    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
      <span className="font-medium">Peran Aktif:</span>
      <select
        value={selected}
        disabled={isPending}
        onChange={(e) => handleChange(e.target.value as AppRole)}
        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:border-teal-700 focus:outline-none"
      >
        {roles.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
          </option>
        ))}
      </select>
    </label>
  );
}
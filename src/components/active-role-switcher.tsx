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
}: {
  roles: AppRole[];
  activeRole: AppRole;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<AppRole>(activeRole);
  const [isPending, startTransition] = useTransition();

  if (roles.length <= 1) {
    return (
      <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
        Peran: {ROLE_LABELS[activeRole]}
      </span>
    );
  }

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
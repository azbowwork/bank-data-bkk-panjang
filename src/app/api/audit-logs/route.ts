import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { activityLogs } from "@/db/schema";
import { assertPermission } from "@/lib/rbac";

// GET /api/audit-logs
// Mengambil riwayat log aktivitas dari tabel `activity_logs` (mendukung filter opsional ?limit=50 dan ?action=...).
export async function GET(req: NextRequest) {
  const session = await auth();

  // Guard 1: pastikan sesi login aktif
  if (!session?.user?.email) {
    return NextResponse.json(
      { error: "Sesi belum aktif. Silakan login terlebih dahulu." },
      { status: 401 }
    );
  }

  // Guard 2: pastikan role memiliki izin `view_audit_logs` (`admin`, `katim`, `auditor`)
  const perm = assertPermission(session.user.role, "view_audit_logs");
  if (!perm.ok) {
    return NextResponse.json({ error: perm.message }, { status: perm.status });
  }

  const rawLimit = Number(req.nextUrl.searchParams.get("limit") || "100");
  // Membatasi jumlah baris maksimum agar respons tetap cepat (antara 1 s.d. 500 baris)
  const safeLimit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 500)
      : 100;

  const actionFilter = req.nextUrl.searchParams.get("action")?.trim();

  // Percabangan if/else: filter berdasarkan jenis aksi (`action`) jika diisi, atau ambil semua log terbaru
  if (actionFilter) {
    const filteredLogs = await db
      .select()
      .from(activityLogs)
      .where(eq(activityLogs.action, actionFilter))
      .orderBy(desc(activityLogs.createdAt))
      .limit(safeLimit);

    return NextResponse.json({ logs: filteredLogs });
  } else {
    const recentLogs = await db
      .select()
      .from(activityLogs)
      .orderBy(desc(activityLogs.createdAt))
      .limit(safeLimit);

    return NextResponse.json({ logs: recentLogs });
  }
}

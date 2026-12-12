import crypto from "node:crypto";
import { db } from "@/db";
import { activityLogs } from "@/db/schema";

export interface AuditLogInput {
  actorId?: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string | null;
}

// Mencatat aktivitas ke tabel activity_logs di Turso.
// Dibungkus try/catch agar kegagalan mencatat log tidak mematikan alur utama aplikasi,
// namun tetap mencetak peringatan di server log.
export async function recordAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await db.insert(activityLogs).values({
      id: crypto.randomUUID(),
      actorId: input.actorId ?? null,
      actorEmail: input.actorEmail.trim().toLowerCase(),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      details: input.details ?? null,
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Gagal mencatat activity_logs:", error);
  }
}
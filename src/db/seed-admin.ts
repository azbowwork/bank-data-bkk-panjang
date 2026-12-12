import { config } from "dotenv";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";

// Memuat variabel dari .env.local SEBELUM mengimpor modul koneksi database (`./index`)
config({ path: ".env.local" });

async function seedAdmin() {
  // Mengimpor db dan schema secara dinamis setelah process.env terisi dari .env.local
  const { db } = await import("./index");
  const { users } = await import("./schema");

  // Mengambil email admin dari argumen CLI (process.argv[2]) atau fallback ke env
  const rawEmail = process.argv[2] || process.env.INITIAL_ADMIN_EMAIL;
  const email = rawEmail?.trim().toLowerCase();

  // Guard: hentikan lebih awal jika email kosong atau tidak diberikan
  if (!email) {
    throw new Error(
      'Masukkan email admin. Contoh: npx.cmd tsx src/db/seed-admin.ts "azbowwork@gmail.com"'
    );
  }

  // Mencari apakah email sudah terdaftar di tabel `users` Turso
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  // Kondisional if/else: perbarui jika sudah ada, atau insert jika belum ada
  if (existing.length > 0) {
    await db
      .update(users)
      .set({
        role: "admin",
        isActive: 1,
      })
      .where(eq(users.id, existing[0].id));

    console.log(`Akun '${email}' sudah ada -> diperbarui menjadi 'admin' aktif.`);
  } else {
    await db.insert(users).values({
      id: crypto.randomUUID(),
      email,
      name: email.split("@")[0],
      role: "admin",
      isActive: 1,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    });

    console.log(`Berhasil mendaftarkan '${email}' sebagai 'admin' awal di whitelist.`);
  }
}

seedAdmin().catch((err) => {
  console.error("Gagal menjalankan seed-admin:", err);
  process.exit(1);
});
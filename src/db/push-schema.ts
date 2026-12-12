import { config } from "dotenv";
import { createClient } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";

// Memuat variabel dari .env.local ke process.env
config({ path: ".env.local" });

// Mengambil URL dan Auth Token Turso serta membersihkan spasi di awal/akhir
const url = process.env.TURSO_DATABASE_URL?.trim();
const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

// Guard: hentikan lebih awal jika kredensial database belum tersedia
if (!url) {
  throw new Error("TURSO_DATABASE_URL kosong atau tidak ditemukan di .env.local");
}

if (!authToken) {
  throw new Error("TURSO_AUTH_TOKEN kosong atau tidak ditemukan di .env.local");
}

async function runPush() {
  // Membuka koneksi langsung ke database Turso
  const client = createClient({ url: url!, authToken });
  const drizzleDir = path.resolve(process.cwd(), "drizzle");

  // Guard: pastikan folder ./drizzle sudah dibuat oleh perintah `drizzle-kit generate`
  if (!fs.existsSync(drizzleDir)) {
    throw new Error("Folder ./drizzle belum ada. Jalankan `npx.cmd drizzle-kit generate` terlebih dahulu.");
  }

  // Mencari seluruh file migrasi .sql dan mengurutkannya berdasarkan nama file
  const sqlFiles = fs
    .readdirSync(drizzleDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  // Guard: jika belum ada file .sql, beri tahu pengguna
  if (sqlFiles.length === 0) {
    throw new Error("Tidak ada file migrasi .sql di folder ./drizzle.");
  }

  for (const file of sqlFiles) {
    const fullPath = path.join(drizzleDir, file);
    const content = fs.readFileSync(fullPath, "utf8");

    // Drizzle memisahkan beberapa statement SQL menggunakan penanda komentar khusus
    const statements = content
      .split("--> statement-breakpoint")
      .map((stmt) => stmt.trim())
      .filter((stmt) => stmt.length > 0);

    console.log(`Menjalankan migrasi: ${file} (${statements.length} perintah SQL)...`);

    for (const stmt of statements) {
      const safeStmt = stmt.replace(
        /^CREATE TABLE\s+/i,
        "CREATE TABLE IF NOT EXISTS "
      );

      try {
        await client.execute(safeStmt);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.toLowerCase().includes("already exists") ||
          msg.toLowerCase().includes("duplicate column name")
        ) {
          console.warn(`Lewati (sudah ada): ${safeStmt.slice(0, 80)}...`);
          continue;
        }
        throw err;
      }
    }
  }

  // Mengecek daftar tabel yang sekarang ada di database Turso sebagai bukti keberhasilan
  const tablesResult = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
  );

  console.log("Berhasil! Daftar tabel di database Turso:");
  console.log(tablesResult.rows.map((r) => r.name));
}

runPush().catch((err) => {
  console.error("Gagal mendorong skema ke Turso:", err);
  process.exit(1);
});
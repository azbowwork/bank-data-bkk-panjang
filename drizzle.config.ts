import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Memuat variabel secara eksplisit dari file .env.local
config({ path: ".env.local" });

// Mengambil nilai URL dan token dari environment setelah .env.local dimuat
const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

// Validasi awal agar langsung terlihat jika ada variabel yang kosong atau salah nama
if (!url) {
  throw new Error("TURSO_DATABASE_URL tidak terbaca. Periksa isi .env.local.");
}

if (!authToken) {
  throw new Error("TURSO_AUTH_TOKEN tidak terbaca. Periksa isi .env.local.");
}

export default defineConfig({
  // Lokasi file definisi skema tabel
  schema: "./src/db/schema.ts",
  // Folder penyimpanan file migrasi
  out: "./drizzle",
  // Dialek database Turso (libSQL / SQLite)
  dialect: "turso",
  // Kredensial koneksi ke database Turso
  dbCredentials: {
    url,
    authToken,
  },
});
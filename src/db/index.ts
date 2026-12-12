import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

// Mengambil URL dan Auth Token Turso dari .env.local lalu menghapus spasi/newline berlebih
const url = process.env.TURSO_DATABASE_URL?.trim();
const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

// Pengecekan guard: menghentikan proses lebih awal jika salah satu kredensial kosong
if (!url) {
  throw new Error("TURSO_DATABASE_URL belum diatur di .env.local");
}

if (!authToken) {
  throw new Error("TURSO_AUTH_TOKEN belum diatur di .env.local");
}

// Membuat client koneksi ke database Turso
const client = createClient({
  url,
  authToken,
});

// Membungkus client dengan Drizzle ORM serta definisi skema dari schema.ts
export const db = drizzle(client, { schema });
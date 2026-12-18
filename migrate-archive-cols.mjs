import { createClient } from "@libsql/client";
import "dotenv/config";

const url = process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL;
const authToken =
  process.env.DATABASE_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN;

if (!url) {
  throw new Error("URL database tidak ditemukan di environment (.env.local).");
}

const client = createClient({ url, authToken });

const statements = [
  "ALTER TABLE folders ADD COLUMN is_archived integer NOT NULL DEFAULT 0;",
  "ALTER TABLE folders ADD COLUMN archived_at text;",
  "ALTER TABLE folders ADD COLUMN archived_by text;",
  "ALTER TABLE documents ADD COLUMN archived_at text;",
  "ALTER TABLE documents ADD COLUMN archived_by text;",
];

for (const sql of statements) {
  try {
    await client.execute(sql);
    console.log("OK:", sql);
  } catch (err) {
    console.log("SKIP/INFO:", sql, "->", err?.message || err);
  }
}

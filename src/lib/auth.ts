import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { normalizeRole, type UserRole } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

// Memperluas tipe bawaan Session & JWT Auth.js agar menyertakan userId dan role
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
      role: UserRole;
    };
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID?.trim(),
      clientSecret: process.env.AUTH_GOOGLE_SECRET?.trim(),
    }),
  ],
  // Menggunakan strategi JWT agar sesi ringan dan cepat diverifikasi di server
  session: {
    strategy: "jwt",
  },
  callbacks: {
    // Dijalankan setiap kali pengguna mencoba login lewat Google:
    // di sinilah sistem WHITELIST bekerja.
    async signIn({ user }) {
      const email = user.email?.trim().toLowerCase();

      // Jika Google tidak mengembalikan email, tolak akses
      if (!email) {
        return false;
      }

      // Cari email di tabel `users` (whitelist) pada database Turso
      const existingUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      const dbUser = existingUsers[0];

      // Jika email belum terdaftar di tabel `users`, blokir login (tidak auto-register)
      if (!dbUser) {
        await recordAuditLog({
          actorEmail: email,
          action: "LOGIN_REJECTED_NOT_WHITELISTED",
          entityType: "user",
          entityId: email,
          details: "Percobaan login Google oleh email yang tidak ada di whitelist.",
        });
        return false;
      }

      // Jika akun ada di whitelist tetapi dinonaktifkan (isActive !== 1), blokir login
      if (dbUser.isActive !== 1) {
        await recordAuditLog({
          actorId: dbUser.id,
          actorEmail: email,
          action: "LOGIN_REJECTED_INACTIVE",
          entityType: "user",
          entityId: dbUser.id,
          details: "Akun terdaftar namun status isActive nonaktif.",
        });
        return false;
      }

      // Perbarui waktu login terakhir (lastLoginAt) dan nama jika tersedia
      await db
        .update(users)
        .set({
          name: user.name?.trim() || dbUser.name,
          lastLoginAt: new Date().toISOString(),
        })
        .where(eq(users.id, dbUser.id));

      await recordAuditLog({
        actorId: dbUser.id,
        actorEmail: email,
        action: "LOGIN_SUCCESS",
        entityType: "user",
        entityId: dbUser.id,
        details: `Login berhasil dengan role '${normalizeRole(dbUser.role)}'.`,
      });

      return true;
    },

    // Dijalankan saat token JWT dibuat/diperbarui:
    // mengambil id & role terbaru dari tabel `users` agar perubahan role langsung terbaca
    async jwt({ token, user }) {
      const email = (user?.email ?? token.email)?.trim().toLowerCase();

      if (email) {
        const rows = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        const dbUser = rows[0];
        if (dbUser && dbUser.isActive === 1) {
          token.userId = dbUser.id;
          token.role = normalizeRole(dbUser.role);
        } else {
          // Jika akun dicabut/dinonaktifkan saat sesi berjalan, kosongkan hak akses
          token.userId = undefined;
          token.role = undefined;
        }
      }

      return token;
    },

    // Dijalankan saat aplikasi memanggil `auth()` / membaca sesi:
    // meneruskan userId dan role dari JWT ke objek `session.user`
    async session({ session, token }) {
      if (session.user) {
        session.user.id = typeof token.userId === "string" ? token.userId : "";
        session.user.role = normalizeRole(
          typeof token.role === "string" ? token.role : undefined
        );
      }
      return session;
    },
  },
});
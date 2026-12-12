import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { normalizeRole, type UserRole } from "@/lib/rbac";
import { recordAuditLog } from "@/lib/audit";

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
  session: {
    strategy: "jwt",
  },
  callbacks: {
    async signIn({ user }) {
      const email = user.email?.trim().toLowerCase();
      if (!email) return false;

      const existingUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      const dbUser = existingUsers[0];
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
          token.userId = undefined;
          token.role = undefined;
        }
      }
      return token;
    },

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
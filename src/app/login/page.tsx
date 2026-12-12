import { Suspense } from "react";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

async function LoginContent({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const session = await auth();
  if (session?.user?.email) {
    redirect("/");
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const authError = resolvedParams?.error;

  async function handleGoogleSignIn() {
    "use server";
    await signIn("google", { redirectTo: "/" });
  }

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">
            Bank Data Kantor
          </h1>
          <p className="text-xs text-slate-600">
            Masuk menggunakan akun Google terdaftar untuk mengakses ruang arsip.
          </p>
        </div>

        {authError ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            Akses ditolak atau terjadi kendala autentikasi ({authError}).
          </div>
        ) : null}

        <form action={handleGoogleSignIn}>
          <button
            type="submit"
            className="w-full rounded-xl bg-teal-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-900 transition"
          >
            Masuk dengan Google
          </button>
        </form>
      </div>
    </main>
  );
}

function LoginFallback() {
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-teal-900">
        Memuat halaman login...
      </div>
    </main>
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
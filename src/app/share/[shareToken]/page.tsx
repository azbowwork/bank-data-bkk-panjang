import { Suspense } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { documents, externalShares, folders } from "@/db/schema";

async function ShareContent({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;
  const cleanToken = shareToken?.trim();

  if (!cleanToken) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-xs text-slate-700">
          Tautan berbagi tidak valid.
        </div>
      </main>
    );
  }

  const shareRows = await db
    .select()
    .from(externalShares)
    .where(eq(externalShares.shareToken, cleanToken))
    .limit(1);

  const share = shareRows[0];
  const now = new Date();
  const isExpired = share?.expiresAt ? new Date(share.expiresAt) <= now : false;

  if (!share || share.isRevoked === 1 || isExpired) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-2 text-xs text-slate-700">
          <h1 className="text-sm font-bold text-slate-900">
            Tautan Tidak Tersedia
          </h1>
          <p>
            Tautan berbagi sudah dicabut, kedaluwarsa, atau tidak ditemukan.
          </p>
        </div>
      </main>
    );
  }

  if (share.targetType === "document") {
    const docRows = await db
      .select()
      .from(documents)
      .where(eq(documents.id, share.targetId))
      .limit(1);
    const doc = docRows[0];

    if (!doc || doc.isArchived === 1) {
      return (
        <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-xs text-slate-700">
            Dokumen tidak tersedia atau sudah diarsipkan.
          </div>
        </main>
      );
    }

    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 space-y-3">
          <h1 className="text-base font-bold text-slate-900">{doc.title}</h1>
          <p className="text-xs text-slate-600">Nama file: {doc.fileName}</p>
          {doc.googleDriveViewLink ? (
            <a
              href={doc.googleDriveViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block rounded-xl bg-teal-800 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-900"
            >
              Buka Dokumen di Google Drive
            </a>
          ) : (
            <p className="text-xs text-slate-500">
              Tautan pratinjau Google Drive belum tersedia.
            </p>
          )}
        </div>
      </main>
    );
  }

  const folderRows = await db
    .select()
    .from(folders)
    .where(eq(folders.id, share.targetId))
    .limit(1);
  const folder = folderRows[0];

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 space-y-2">
        <h1 className="text-base font-bold text-slate-900">
          {folder ? folder.name : "Folder Berbagi"}
        </h1>
        <p className="text-xs text-slate-600">
          Akses folder berbagi aktif untuk token ini.
        </p>
      </div>
    </main>
  );
}

function ShareFallback() {
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-teal-900">
        Memuat tautan berbagi...
      </div>
    </main>
  );
}

export default function SharePage({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}) {
  return (
    <Suspense fallback={<ShareFallback />}>
      <ShareContent params={params} />
    </Suspense>
  );
}
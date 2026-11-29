// Page d'un document : titre, date, origine et aperçu (PDF dans un cadre, image affichée, sinon lien de téléchargement).
// Le fichier est servi par /api/documents/<id>/fichier ; Paperless n'apparaît jamais à l'écran.
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document } from "@/lib/db/schema";
import { formaterDateParis } from "@/lib/dates";

const ORIGINES = { piece_jointe: "Pièce jointe d'un mail", drive: "Google Drive", depot: "Ajouté depuis l'appli" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PageDocument({ params }: { params: Promise<{ id: string }> }) {
  await exigerSession();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [d] = await db.select().from(document).where(eq(document.id, id));
  if (!d) notFound();
  const src = `/api/documents/${d.id}/fichier`;
  const type = d.typeMime.toLowerCase();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold break-words">{d.titre}</h1>
      <p className="text-base text-muted-foreground">
        {formaterDateParis(d.dateDocument ?? d.creeAt)} · {ORIGINES[d.origine]}
      </p>
      {d.remplacePar ? (
        <p role="status" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-base">
          Une version plus récente de ce document existe.{" "}
          <a href={`/documents/${d.remplacePar}`} className="underline underline-offset-4">
            Ouvrir la nouvelle version
          </a>
        </p>
      ) : null}
      {d.remplacePar ? null : type === "application/pdf" ? (
        <iframe title={`Aperçu de ${d.titre}`} src={src} className="h-[75vh] w-full rounded-xl border" />
      ) : ["image/jpeg", "image/png", "image/webp"].includes(type) ? (
        // eslint-disable-next-line @next/next/no-img-element -- fichier authentifié servi par notre API, pas d'optimisation possible
        <img src={src} alt={`Aperçu de ${d.titre}`} className="max-h-[75vh] w-fit max-w-full rounded-xl border object-contain" />
      ) : null}
      {d.remplacePar ? null : (
        <a href={`${src}?telecharger=1`} className="inline-flex min-h-11 w-fit items-center text-base underline underline-offset-4">
          Télécharger le fichier
        </a>
      )}
    </div>
  );
}

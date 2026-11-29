// Écran « Documents » : bouton d'ajout, nombre de documents en cours d'envoi et liste des documents récents.
import { count, desc, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document, televersement } from "@/lib/db/schema";
import { formaterDateParis } from "@/lib/dates";
import { AjoutDocument } from "./ajout-document";

export default async function PageDocuments() {
  await exigerSession();
  const [docs, [attente]] = await Promise.all([
    db
      .select({ id: document.id, titre: document.titre, date: document.dateDocument, creeAt: document.creeAt })
      .from(document)
      .where(isNull(document.remplacePar))
      .orderBy(desc(document.creeAt))
      .limit(50),
    db.select({ n: count() }).from(televersement).where(inArray(televersement.statut, ["a_envoyer", "en_cours"])),
  ]);
  const enAttente = attente?.n ?? 0;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Documents</h1>
      <AjoutDocument />
      {enAttente > 0 ? (
        <p className="text-base text-muted-foreground">
          {enAttente === 1 ? "1 document est en cours d'ajout." : `${enAttente} documents sont en cours d'ajout.`}
        </p>
      ) : null}
      {docs.length === 0 ? (
        <p className="text-base text-muted-foreground">Aucun document pour le moment.</p>
      ) : (
        <ul className="flex flex-col">
          {docs.map((d) => (
            <li key={d.id}>
              <Link href={`/documents/${d.id}`} className="flex min-h-11 flex-col justify-center py-1 text-base underline-offset-4 hover:underline">
                <span className="font-medium">{d.titre}</span>
                <span className="text-sm text-muted-foreground">{formaterDateParis(d.date ?? d.creeAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

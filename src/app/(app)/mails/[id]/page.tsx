// Page d'un mail : en-tête, décision de tri en un geste (Écarter un mail gardé à tort, Repêcher un mail écarté, Garder /
// Écarter un mail à vérifier), texte brut et pièces jointes avec leur état réel (lien vers le document, en cours
// d'ajout, en attente du tri, mail écarté, ignorée, non prise en charge, échec). Le HTML d'origine n'est jamais affiché :
// seul le texte est montré, comme du texte simple (React l'échappe), avec les retours à la ligne conservés.
import { asc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document, mail, pieceJointe, televersement, type STATUTS_MAIL } from "@/lib/db/schema";
import { formaterDateHeureParis } from "@/lib/dates";
import { etatPieceJointe } from "@/lib/mails/pieces";
import { DecisionMail } from "../../documents/decision-mail";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Décision proposée selon le statut du mail (aucune pour un mail à classer ou en erreur). */
const DECISIONS: Partial<
  Record<(typeof STATUTS_MAIL)[number], { texte: string | null; boutons: { decision: "foyer" | "ecarte"; libelle: string }[] }>
> = {
  foyer: { texte: null, boutons: [{ decision: "ecarte", libelle: "Écarter ce mail" }] },
  ecarte: { texte: "Ce mail est écarté (publicité, newsletter).", boutons: [{ decision: "foyer", libelle: "Repêcher ce mail" }] },
  a_verifier: {
    texte: "Le tri hésite sur ce mail.",
    boutons: [
      { decision: "foyer", libelle: "Garder" },
      { decision: "ecarte", libelle: "Écarter" },
    ],
  },
};

export default async function PageMail({ params }: { params: Promise<{ id: string }> }) {
  await exigerSession();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [m] = await db.select().from(mail).where(eq(mail.id, id));
  if (!m) notFound();
  const lignes = await db
    .select({
      id: pieceJointe.id,
      nom: pieceJointe.nom,
      typeMime: pieceJointe.typeMime,
      taille: pieceJointe.taille,
      statut: pieceJointe.statut,
      statutTeleversement: televersement.statut,
      erreurTeleversement: televersement.erreur,
      documentId: document.id,
    })
    .from(pieceJointe)
    .leftJoin(televersement, sql`${televersement.id}::text = ${pieceJointe.televersementId}`)
    .leftJoin(document, eq(document.id, televersement.documentId))
    .where(eq(pieceJointe.mailId, m.id))
    .orderBy(asc(pieceJointe.nom));
  const pieces = lignes.map((p) => ({ id: p.id, nom: p.nom, ...etatPieceJointe({ ...p, statutMail: m.statut }) }));
  const decision = DECISIONS[m.statut];
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold break-words">{m.objet || "(sans objet)"}</h1>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
        <dt className="text-muted-foreground">De</dt>
        <dd className="break-words">{m.expediteur}</dd>
        {m.destinataires.length > 0 ? (
          <>
            <dt className="text-muted-foreground">À</dt>
            <dd className="break-words">{m.destinataires.join(", ")}</dd>
          </>
        ) : null}
        {m.dateMail ? (
          <>
            <dt className="text-muted-foreground">Le</dt>
            <dd>{formaterDateHeureParis(m.dateMail)}</dd>
          </>
        ) : null}
      </dl>
      {decision ? (
        <section aria-label="Tri du mail" className="flex flex-col gap-2">
          {decision.texte ? <p className="text-base text-muted-foreground">{decision.texte}</p> : null}
          <DecisionMail mailId={m.id} boutons={decision.boutons} />
        </section>
      ) : null}
      <div data-testid="texte-mail" className="rounded-xl border bg-card p-4 text-base break-words whitespace-pre-wrap">
        {m.texte}
      </div>
      {pieces.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Pièces jointes</h2>
          <ul>
            {pieces.map((p) => (
              <li key={p.id} data-etat={p.etat} className="min-h-11 py-1 text-base">
                {p.documentId ? (
                  <Link href={`/documents/${p.documentId}`} className="underline underline-offset-4">
                    {p.nom}
                  </Link>
                ) : (
                  <span>
                    {p.nom} <span className="text-sm text-muted-foreground">({p.libelle})</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

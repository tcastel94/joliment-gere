// Page d'un mail (maquette `Mail`, direction A), en deux colonnes sur grand écran (une seule sur téléphone) :
//  - à gauche, le mail : avatar d'initiale, expéditeur, adresse et date, étiquette d'état, objet, destinataires et texte ;
//  - à droite, les pièces jointes avec leur état réel (lien vers le document, en cours d'ajout, en attente du tri, mail
//    écarté, ignorée, non prise en charge, échec), la carte « Classement » (décision de tri en un geste : Écarter un mail
//    gardé à tort, Repêcher un mail écarté, Garder / Écarter un mail à vérifier) et « Cité dans une réponse » (questions
//    répondues qui citent ce mail, quand il y en a).
// Le HTML d'origine n'est jamais affiché : seul le texte est montré, comme du texte simple (React l'échappe), avec les
// retours à la ligne conservés. Le passage cité n'est pas surligné (le moteur ne transmet pas encore sa position).
import { asc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { Etiquette } from "@/components/jg/etiquette";
import { Initiale } from "@/components/jg/initiale";
import { LienRetour } from "@/components/jg/lien-retour";
import { questionsCitant } from "@/lib/assistant/citations";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document, mail, pieceJointe, televersement, type STATUTS_MAIL } from "@/lib/db/schema";
import { formaterDateHeureLongueParis } from "@/lib/dates";
import { adresseExpediteur, nomExpediteur } from "@/lib/mails/expediteur";
import { etatPieceJointe } from "@/lib/mails/pieces";
import { cn } from "@/lib/utils";
import { DecisionMail, type BoutonDecision } from "../../documents/decision-mail";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StatutMail = (typeof STATUTS_MAIL)[number];

/** Étiquette d'état affichée à côté de l'expéditeur. */
const ETIQUETTES: Record<StatutMail, { texte: string; ton: "neutre" | "ok" | "attention" }> = {
  foyer: { texte: "Foyer", ton: "ok" },
  ecarte: { texte: "Écarté", ton: "neutre" },
  a_verifier: { texte: "À vérifier", ton: "attention" },
  a_classer: { texte: "En attente de tri", ton: "neutre" },
  erreur: { texte: "Erreur", ton: "attention" },
};

/** Décision proposée selon le statut du mail (aucune pour un mail à classer ou en erreur). */
const DECISIONS: Partial<Record<StatutMail, BoutonDecision[]>> = {
  foyer: [{ decision: "ecarte", libelle: "Écarter ce mail", variante: "secondaire" }],
  ecarte: [{ decision: "foyer", libelle: "Repêcher ce mail", variante: "primaire" }],
  a_verifier: [
    { decision: "foyer", libelle: "Garder", variante: "primaire" },
    { decision: "ecarte", libelle: "Écarter", variante: "secondaire" },
  ],
};

/** Onglet de l'écran Documents où l'on retrouve ce mail. */
const RETOUR: Partial<Record<StatutMail, string>> = { a_verifier: "/documents?onglet=a-verifier", ecarte: "/documents?onglet=ecartes" };

/** Phrase de la carte « Classement », d'après l'état réel du mail. */
function texteClassement(m: { statut: StatutMail; indexeAt: Date | null; erreurIndex: string | null }): string {
  switch (m.statut) {
    case "foyer":
      if (m.indexeAt) return "Gardé pour le foyer : ce mail est consultable par l'assistant.";
      if (m.erreurIndex) return "Gardé pour le foyer, mais l'assistant n'a pas pu le lire.";
      return "Gardé pour le foyer : il sera bientôt consultable par l'assistant.";
    case "ecarte":
      return "Ce mail est écarté (publicité, newsletter). L'assistant ne le consulte pas ; vous pouvez le repêcher.";
    case "a_verifier":
      return "Le tri hésite sur ce mail.";
    case "a_classer":
      return "Ce mail attend son tri automatique.";
    case "erreur":
      return "Ce mail n'a pas pu être trié automatiquement.";
  }
}

/** Vignette d'une pièce jointe : « PDF » sur fond rosé, sinon l'extension du fichier (4 lettres au plus). */
function vignette(nom: string, typeMime: string): { texte: string; pdf: boolean } {
  if (typeMime.toLowerCase().startsWith("application/pdf")) return { texte: "PDF", pdf: true };
  if (typeMime.toLowerCase().startsWith("image/")) return { texte: "IMG", pdf: false };
  const ext = /\.([a-z0-9]{1,4})$/i.exec(nom)?.[1];
  return { texte: ext ? ext.toUpperCase() : "FIC", pdf: false };
}

export default async function PageMail({ params }: { params: Promise<{ id: string }> }) {
  await exigerSession();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [m] = await db.select().from(mail).where(eq(mail.id, id));
  if (!m) notFound();
  const [lignes, citations] = await Promise.all([
    db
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
      .orderBy(asc(pieceJointe.nom)),
    questionsCitant("mail", m.id),
  ]);
  const pieces = lignes.map((p) => ({ id: p.id, nom: p.nom, vignette: vignette(p.nom, p.typeMime), ...etatPieceJointe({ ...p, statutMail: m.statut }) }));
  const boutons = DECISIONS[m.statut];
  const nom = nomExpediteur(m.expediteur);
  const adresse = adresseExpediteur(m.expediteur);
  const etiquette = ETIQUETTES[m.statut];
  const sousTitre = [adresse && adresse !== nom ? adresse : null, m.dateMail ? formaterDateHeureLongueParis(m.dateMail) : null].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-[18px] sm:gap-[22px]">
      <div className="jg-entree flex items-center justify-between gap-3">
        <LienRetour href={RETOUR[m.statut] ?? "/documents"}>Retour aux documents</LienRetour>
        <BoutonTheme className="flex-none rounded-[14px] sm:size-12 sm:rounded-2xl [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-[22px]" />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <article
          className="jg-entree flex min-w-0 flex-col gap-5 rounded-[26px] bg-card p-5 text-card-foreground shadow-carte sm:p-[30px]"
          style={{ animationDelay: "60ms" }}
        >
          <div className="flex items-center gap-3.5">
            <Initiale nom={nom} taille="grande" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[15px] font-extrabold wrap-anywhere">{nom}</span>
              {sousTitre ? <span className="text-[13px] wrap-anywhere text-muted-foreground">{sousTitre}</span> : null}
            </div>
            <span className="flex-none">
              <Etiquette ton={etiquette.ton}>{etiquette.texte}</Etiquette>
            </span>
          </div>
          <h1 className="text-2xl leading-[1.25] font-extrabold tracking-[-0.02em] break-words sm:text-[28px]">{m.objet || "(sans objet)"}</h1>
          {m.destinataires.length > 0 ? (
            <p className="-mt-2 text-[13px] wrap-anywhere text-muted-foreground">À : {m.destinataires.join(", ")}</p>
          ) : null}
          <div data-testid="texte-mail" className="text-base leading-[1.75] break-words whitespace-pre-wrap">
            {m.texte}
          </div>
        </article>

        <aside className="flex min-w-0 flex-col gap-4">
          {pieces.length > 0 ? (
            <Carte delai={120} className="gap-3 rounded-[22px] p-[22px]">
              <h2 className="text-[15px] font-extrabold">{pieces.length > 1 ? "Pièces jointes" : "Pièce jointe"}</h2>
              <ul className="flex flex-col gap-2">
                {pieces.map((p) => {
                  const contenu = (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-12 w-10 flex-none items-center justify-center rounded-[10px] text-[11px] font-extrabold",
                          p.vignette.pdf ? "bg-[#ffe1e1] text-[#8a1c1c]" : "bg-card text-lien",
                        )}
                      >
                        {p.vignette.texte}
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-bold wrap-anywhere">{p.nom}</span>
                        <span className="text-xs text-muted-foreground">{p.documentId ? "Archivé" : p.libelle}</span>
                      </span>
                    </>
                  );
                  const classe = "flex min-h-11 items-center gap-3 rounded-2xl bg-douce p-3";
                  return (
                    <li key={p.id} data-etat={p.etat}>
                      {p.documentId ? (
                        <Link
                          href={`/documents/${p.documentId}`}
                          className={cn(classe, "text-foreground outline-none hover:brightness-[.98] focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:brightness-110")}
                        >
                          {contenu}
                        </Link>
                      ) : (
                        <div className={classe}>{contenu}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Carte>
          ) : null}

          <Carte delai={180} className="gap-3 rounded-[22px] p-[22px]">
            <h2 className="text-[15px] font-extrabold">Classement</h2>
            <p className="text-sm leading-normal text-muted-foreground">{texteClassement(m)}</p>
            {boutons ? <DecisionMail mailId={m.id} boutons={boutons} disposition="carte" /> : null}
          </Carte>

          {citations.length > 0 ? (
            <Carte variante="douce" delai={240} className="gap-2 rounded-[22px] p-[22px]">
              <h2 className="text-[15px] font-extrabold">Cité dans une réponse</h2>
              <ul className="flex flex-col gap-1">
                {citations.map((q) => (
                  <li key={q.id}>
                    <Link
                      href={`/questions?q=${encodeURIComponent(q.texte)}`}
                      className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold break-words text-lien outline-none hover:underline hover:underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      « {q.texte} »
                    </Link>
                  </li>
                ))}
              </ul>
            </Carte>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

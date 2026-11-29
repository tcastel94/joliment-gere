// Écran « Documents » : trois onglets (liens, rendus côté serveur) — Progression (compteurs qui prouvent que rien
// n'est perdu, « À regarder » : erreurs, fichiers qui n'ont pas pu être ajoutés avec un lien vers leur mail, pièces
// jointes non prises en charge ; documents récents, ajout), À vérifier (mails dont le tri doute) et Écartés
// (publicités, repêchage en un geste).
import { desc, isNull } from "drizzle-orm";
import Link from "next/link";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document } from "@/lib/db/schema";
import { formaterDateParis } from "@/lib/dates";
import { compterEtat, listerErreurs, listerMails, TAILLE_PAGE, type LigneMail } from "@/lib/documents/etat";
import { cn } from "@/lib/utils";
import { AjoutDocument } from "./ajout-document";
import { DecisionMail } from "./decision-mail";

type Onglet = "progression" | "a-verifier" | "ecartes";
const ONGLETS: { id: Onglet; libelle: string }[] = [
  { id: "progression", libelle: "Progression" },
  { id: "a-verifier", libelle: "À vérifier" },
  { id: "ecartes", libelle: "Écartés" },
];

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/** Provenance d'un fichier qui n'a pas pu être ajouté, en mots simples. */
const ORIGINE_TELEVERSEMENT = {
  piece_jointe: "Pièce jointe d'un mail",
  drive: "Fichier du Drive",
  depot: "Document ajouté depuis l'appli",
} as const;

export default async function PageDocuments({ searchParams }: { searchParams: Promise<{ onglet?: string; page?: string }> }) {
  await exigerSession();
  const { onglet: o, page: p } = await searchParams;
  const onglet: Onglet = ONGLETS.find((x) => x.id === o)?.id ?? "progression";
  const page = Math.max(1, Number.parseInt(p ?? "1", 10) || 1);
  const etat = await compterEtat();
  const aVerifier = etat.mails.aVerifier;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Documents</h1>
      <nav aria-label="Sections des documents" className="flex gap-2 overflow-x-auto">
        {ONGLETS.map((x) => (
          <Link
            key={x.id}
            href={x.id === "progression" ? "/documents" : `/documents?onglet=${x.id}`}
            aria-current={x.id === onglet ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border px-4 text-base",
              x.id === onglet ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {x.libelle}
            {x.id === "a-verifier" && aVerifier > 0 ? ` (${aVerifier})` : ""}
          </Link>
        ))}
      </nav>
      {onglet === "progression" ? <Progression etat={etat} /> : null}
      {onglet === "a-verifier" ? <ListeMails statut="a_verifier" page={page} /> : null}
      {onglet === "ecartes" ? <ListeMails statut="ecarte" page={page} /> : null}
    </div>
  );
}

async function Progression({ etat }: { etat: Awaited<ReturnType<typeof compterEtat>> }) {
  const [docs, erreurs] = await Promise.all([
    db
      .select({ id: document.id, titre: document.titre, date: document.dateDocument, creeAt: document.creeAt })
      .from(document)
      .where(isNull(document.remplacePar))
      .orderBy(desc(document.creeAt))
      .limit(50),
    listerErreurs(),
  ]);
  const { mails, drive, televersements, piecesJointes } = etat;
  const lignes: { cle: string; texte: string }[] = [
    { cle: "indexes", texte: mails.boite !== null ? `${mails.indexes} mails sur ${mails.boite} indexés` : `${mails.indexes} mails indexés` },
    { cle: "recus", texte: `${pluriel(mails.recus, "mail reçu", "mails reçus")} jusqu'ici` },
    { cle: "attente", texte: `${pluriel(mails.aClasser, "mail en attente de tri", "mails en attente de tri")}` },
    { cle: "ecartes", texte: `${pluriel(mails.ecartes, "mail écarté", "mails écartés")}` },
    { cle: "verifier", texte: `${pluriel(mails.aVerifier, "mail à vérifier", "mails à vérifier")}` },
    { cle: "erreurs", texte: `${pluriel(mails.erreurs + mails.erreursIndex, "mail en erreur", "mails en erreur")}` },
    { cle: "drive", texte: `${drive.indexes} fichiers du Drive indexés sur ${drive.vus} vus` },
    { cle: "televersements", texte: `${pluriel(televersements.enAttente, "document en cours d'ajout", "documents en cours d'ajout")}` },
    ...(piecesJointes.nonPrisesEnCharge > 0
      ? [{ cle: "pieces", texte: pluriel(piecesJointes.nonPrisesEnCharge, "pièce jointe non prise en charge", "pièces jointes non prises en charge") }]
      : []),
  ];
  const problemes =
    erreurs.mailsEnErreur.length +
    erreurs.mailsIndexation.length +
    erreurs.documentsIndexation.length +
    erreurs.driveProbleme.length +
    erreurs.televersementsEchec.length +
    erreurs.piecesNonPrises.length +
    televersements.echecs;
  return (
    <>
      <AjoutDocument />
      <ul data-testid="compteurs" className="flex flex-col gap-1 text-base">
        {lignes.map((l) => (
          <li key={l.cle}>{l.texte}</li>
        ))}
      </ul>
      {problemes > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">À regarder</h2>
          {televersements.echecs > 0 ? (
            <p className="text-base">{pluriel(televersements.echecs, "document n'a pas pu être ajouté.", "documents n'ont pas pu être ajoutés.")}</p>
          ) : null}
          <ul data-testid="a-regarder" className="flex flex-col gap-2 text-base">
            {erreurs.televersementsEchec.map((t) => (
              <li key={t.id}>
                {t.mailId ? (
                  <Link href={`/mails/${t.mailId}`} className="underline-offset-4 hover:underline">
                    {t.nom}
                  </Link>
                ) : (
                  t.nom
                )}
                <span className="block text-sm text-muted-foreground">
                  {ORIGINE_TELEVERSEMENT[t.origine]} : {t.message}
                </span>
              </li>
            ))}
            {erreurs.piecesNonPrises.map((p) => (
              <li key={p.id}>
                <Link href={`/mails/${p.mailId}`} className="underline-offset-4 hover:underline">
                  {p.nom}
                </Link>
                <span className="block text-sm text-muted-foreground">{`Pièce jointe d'un mail, non prise en charge : ${p.raison}`}</span>
              </li>
            ))}
            {[...erreurs.mailsEnErreur, ...erreurs.mailsIndexation].map((m) => (
              <li key={m.id}>
                <Link href={`/mails/${m.id}`} className="underline-offset-4 hover:underline">
                  {m.objet || "(sans objet)"}
                </Link>
                <span className="block text-sm text-muted-foreground">{m.message}</span>
              </li>
            ))}
            {erreurs.documentsIndexation.map((d) => (
              <li key={d.id}>
                <Link href={`/documents/${d.id}`} className="underline-offset-4 hover:underline">
                  {d.titre}
                </Link>
                <span className="block text-sm text-muted-foreground">{d.message}</span>
              </li>
            ))}
            {erreurs.driveProbleme.map((f) => (
              <li key={`${f.statut}-${f.nom}`}>
                {f.nom}
                <span className="block text-sm text-muted-foreground">
                  {f.statut === "non_pris_en_charge" ? "Ce type de fichier du Drive n'est pas pris en charge." : (f.message ?? "Ce fichier du Drive n'a pas pu être lu.")}
                </span>
              </li>
            ))}
          </ul>
        </section>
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
    </>
  );
}

/** Nom affiché de l'expéditeur : « Nom <adresse> » → « Nom » ; sans nom, l'adresse. */
function nomExpediteur(brut: string): string {
  const nom = brut.replace(/<[^<>]*>/, "").replace(/^"|"$/g, "").trim();
  return nom || brut.replace(/[<>]/g, "").trim() || "(expéditeur inconnu)";
}

async function ListeMails({ statut, page }: { statut: "a_verifier" | "ecarte"; page: number }) {
  const { lignes, total } = await listerMails(statut, page);
  const aVerifier = statut === "a_verifier";
  const pages = Math.max(1, Math.ceil(total / TAILLE_PAGE));
  const base = aVerifier ? "/documents?onglet=a-verifier" : "/documents?onglet=ecartes";
  if (total === 0) {
    return <p className="text-base text-muted-foreground">{aVerifier ? "Rien à vérifier pour le moment." : "Aucun mail écarté."}</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-base text-muted-foreground">
        {aVerifier
          ? "Le tri hésite sur ces mails : gardez ceux qui concernent le foyer, écartez les autres."
          : "Ces mails ont été écartés (publicités, newsletters). Repêchez ceux qui comptent."}
      </p>
      <ul className="flex flex-col divide-y">
        {lignes.map((m: LigneMail) => (
          <li key={m.id} className="flex flex-col gap-2 py-3">
            <Link href={`/mails/${m.id}`} className="flex flex-col text-base underline-offset-4 hover:underline">
              <span className="font-medium break-words">{m.objet || "(sans objet)"}</span>
              <span className="text-sm text-muted-foreground break-words">
                {nomExpediteur(m.expediteur)} · {formaterDateParis(m.dateMail ?? m.creeAt)}
              </span>
            </Link>
            <DecisionMail
              mailId={m.id}
              boutons={aVerifier ? [{ decision: "foyer", libelle: "Garder" }, { decision: "ecarte", libelle: "Écarter" }] : [{ decision: "foyer", libelle: "Repêcher" }]}
            />
          </li>
        ))}
      </ul>
      {pages > 1 ? (
        <div className="flex items-center gap-4 text-base">
          {page > 1 ? <Link href={`${base}&page=${page - 1}`} className="inline-flex min-h-11 items-center underline">Précédent</Link> : null}
          <span>Page {page} sur {pages}</span>
          {page < pages ? <Link href={`${base}&page=${page + 1}`} className="inline-flex min-h-11 items-center underline">Suivant</Link> : null}
        </div>
      ) : null}
    </div>
  );
}

// Écran « Documents » (maquette `Documents`, direction A). En-tête avec « Ajouter un document » (bouton accent, dépôt
// existant) et le bouton de thème, puis trois onglets pilotés par `?onglet=` (liens rendus côté serveur) :
//  - Progression (par défaut) : relève de la boîte mail (barre d'avancement, mails relevés, en attente de tri), quatre
//    tuiles de compteurs (mails gardés et déjà consultables, documents archivés, fichiers du Drive, dépôts), « À regarder »
//    (totaux exacts : documents non ajoutés, mails en erreur de tri ou d'indexation, pièces jointes non prises en charge ;
//    puis le détail, limité à 50 lignes par type, avec un lien vers le mail ou le document) et les derniers documents.
//    Rien n'est perdu de vue : relevés = en attente de tri + gardés + écartés + à vérifier + en erreur, les écartés et
//    les à vérifier étant comptés dans les onglets, les autres ici.
//  - À vérifier (`a-verifier`, alias `verifier`) : mails dont le tri doute, Garder / Écarter en un geste.
//  - Écartés (`ecartes`) : publicités et newsletters, Repêcher en un geste.
// Tous les chiffres viennent du SQL (`compterEtat`, `listerErreurs`, `resumeDocuments`, `listerMails`).
import { desc, isNull } from "drizzle-orm";
import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import Link from "next/link";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Barre } from "@/components/jg/barre";
import { Bouton } from "@/components/jg/bouton";
import { Carte } from "@/components/jg/carte";
import { Compteur } from "@/components/jg/compteur";
import { EntetePage } from "@/components/jg/entete-page";
import { Initiale } from "@/components/jg/initiale";
import { Onglets } from "@/components/jg/onglets";
import { Pastille } from "@/components/jg/pastille";
import { branche, dureeRelative } from "@/lib/accueil/donnees";
import { exigerSession } from "@/lib/auth/cookie";
import { configDrive } from "@/lib/connecteurs/config";
import { db } from "@/lib/db";
import { document } from "@/lib/db/schema";
import { formaterDateCourteParis } from "@/lib/dates";
import { compterEtat, listerErreurs, listerMails, resumeDocuments, TAILLE_PAGE, type EtatCollecte, type LigneMail, type ResumeDocuments } from "@/lib/documents/etat";
import { nomExpediteur } from "@/lib/mails/expediteur";
import { cn } from "@/lib/utils";
import { AjoutDocument } from "./ajout-document";
import { DecisionMail } from "./decision-mail";

type Onglet = "progression" | "a-verifier" | "ecartes";
const ONGLETS: { id: Onglet; libelle: string; href: string }[] = [
  { id: "progression", libelle: "Progression", href: "/documents" },
  { id: "a-verifier", libelle: "À vérifier", href: "/documents?onglet=a-verifier" },
  { id: "ecartes", libelle: "Écartés", href: "/documents?onglet=ecartes" },
];
/** Identifiants acceptés dans l'URL (la spec parle de `verifier`, l'accueil et l'historique utilisent `a-verifier`). */
const ALIAS: Record<string, Onglet> = { progression: "progression", "a-verifier": "a-verifier", verifier: "a-verifier", ecartes: "ecartes" };

const nombre = (n: number) => n.toLocaleString("fr-FR");
const pluriel = (n: number, un: string, plusieurs: string) => `${nombre(n)} ${n > 1 ? plusieurs : un}`;

/** Provenance d'un fichier qui n'a pas pu être ajouté, en mots simples. */
const ORIGINE_TELEVERSEMENT = {
  piece_jointe: "Pièce jointe d'un mail",
  drive: "Fichier du Drive",
  depot: "Document ajouté depuis l'appli",
} as const;

export default async function PageDocuments({ searchParams }: { searchParams: Promise<{ onglet?: string; page?: string }> }) {
  await exigerSession();
  const { onglet: o, page: p } = await searchParams;
  const onglet: Onglet = (typeof o === "string" ? ALIAS[o] : undefined) ?? "progression";
  const page = Math.max(1, Number.parseInt(p ?? "1", 10) || 1);
  const etat = await compterEtat();
  const { aVerifier, ecartes } = etat.mails;
  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree">
        <EntetePage
          titre="Documents"
          sousTitre="Tout ce qui arrive de vos mails, du Drive et de vos photos."
          actions={
            <>
              <AjoutDocument />
              <BoutonTheme className="flex-none rounded-[14px] sm:size-12 sm:rounded-2xl [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-[22px]" />
            </>
          }
        />
      </div>
      <Onglets
        libelle="Vues des documents"
        actif={onglet}
        onglets={ONGLETS.map((x) => ({
          ...x,
          nombre: x.id === "a-verifier" && aVerifier > 0 ? aVerifier : x.id === "ecartes" && ecartes > 0 ? ecartes : undefined,
          attention: x.id === "a-verifier",
        }))}
      />
      {onglet === "progression" ? <Progression etat={etat} /> : null}
      {onglet === "a-verifier" ? <ListeMails statut="a_verifier" page={page} /> : null}
      {onglet === "ecartes" ? <ListeMails statut="ecarte" page={page} /> : null}
    </div>
  );
}

// ── Progression ───────────────────────────────────────────────────────────────────────────────────────────────────

async function Progression({ etat }: { etat: EtatCollecte }) {
  const maintenant = new Date();
  const [docs, erreurs, resume, driveBranche] = await Promise.all([
    db
      .select({ id: document.id, titre: document.titre, date: document.dateDocument, creeAt: document.creeAt })
      .from(document)
      .where(isNull(document.remplacePar))
      .orderBy(desc(document.creeAt))
      .limit(50),
    listerErreurs(),
    resumeDocuments(),
    branche(configDrive),
  ]);
  const { mails, drive, televersements, piecesJointes } = etat;
  // Drive jamais branché (secret absent ou illisible) et aucun fichier vu : on le dit au lieu d'afficher « 0 ».
  const driveAbsent = !driveBranche && drive.vus === 0;
  const tuiles: { cle: string; libelle: string; valeur: number | null; detail: string }[] = [
    { cle: "mails", libelle: "Gardés pour le foyer", valeur: mails.foyer, detail: pluriel(mails.indexes, "mail déjà consultable", "mails déjà consultables") },
    { cle: "documents", libelle: "Documents archivés", valeur: resume.archives, detail: `${nombre(televersements.enAttente)} en cours d'arrivée` },
    {
      cle: "drive",
      libelle: "Fichiers du Drive",
      valeur: driveAbsent ? null : drive.vus,
      detail: driveAbsent
        ? "Ses fichiers apparaîtront ici une fois branché."
        : `${nombre(drive.indexes)} consultables${drive.nonPrisEnCharge > 0 ? `, ${nombre(drive.nonPrisEnCharge)} mis de côté` : ""}`,
    },
    {
      cle: "depots",
      libelle: "Déposés depuis l'appli",
      valeur: resume.deposes,
      detail: resume.dernierDepot ? `dernier ajout : ${dureeRelative(resume.dernierDepot, maintenant)}` : "photos et PDF ajoutés ici",
    },
  ];
  // Totaux exacts (les listes de détail sont limitées à 50 lignes par type).
  const mailsEnErreur = mails.erreurs + mails.erreursIndex;
  const totaux = [
    televersements.echecs > 0 ? pluriel(televersements.echecs, "document n'a pas pu être ajouté", "documents n'ont pas pu être ajoutés") : null,
    mailsEnErreur > 0 ? pluriel(mailsEnErreur, "mail en erreur", "mails en erreur") : null,
    piecesJointes.nonPrisesEnCharge > 0
      ? pluriel(piecesJointes.nonPrisesEnCharge, "pièce jointe non prise en charge", "pièces jointes non prises en charge")
      : null,
  ].filter((x): x is string => x !== null);
  const problemes =
    totaux.length +
    erreurs.mailsEnErreur.length +
    erreurs.mailsIndexation.length +
    erreurs.documentsIndexation.length +
    erreurs.driveProbleme.length +
    erreurs.televersementsEchec.length +
    erreurs.piecesNonPrises.length;
  return (
    <div className="flex flex-col gap-5">
      <Releve mails={mails} resume={resume} />

      <ul data-testid="compteurs" className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 sm:gap-4 min-[1100px]:grid-cols-4">
        {tuiles.map((t, i) => (
          <li
            key={t.cle}
            className="jg-entree flex flex-col gap-1.5 rounded-[22px] bg-card p-5 text-card-foreground shadow-carte"
            style={{ animationDelay: `${80 + i * 60}ms` }}
          >
            <span className="text-[13px] font-bold text-muted-foreground">{t.libelle}</span>
            {t.valeur === null ? (
              <span className="text-lg leading-[38px] font-extrabold text-muted-foreground">Pas encore branché</span>
            ) : (
              <span className="text-[32px] leading-tight font-extrabold tracking-[-0.03em]">
                <Compteur valeur={t.valeur} />
              </span>
            )}
            <span className="text-[13px] text-muted-foreground">{t.detail}</span>
          </li>
        ))}
      </ul>

      {problemes > 0 ? (
        <Carte delai={300} className="gap-2.5">
          <h2 className="mb-1 text-[17px] font-extrabold">À regarder</h2>
          {totaux.length > 0 ? (
            <p data-testid="totaux-a-regarder" className="text-sm text-muted-foreground">
              {totaux.join(" · ")}
            </p>
          ) : null}
          <ul data-testid="a-regarder" className="flex flex-col gap-2.5">
            {erreurs.televersementsEchec.map((t) => (
              <LigneARegarder
                key={t.id}
                href={t.mailId ? `/mails/${t.mailId}` : undefined}
                puce="orange"
                titre={t.nom}
                texte={`${ORIGINE_TELEVERSEMENT[t.origine]} : ${t.message}`}
              />
            ))}
            {erreurs.piecesNonPrises.map((p) => (
              <LigneARegarder key={p.id} href={`/mails/${p.mailId}`} puce="accent" titre={p.nom} texte={`Pièce jointe d'un mail, non prise en charge : ${p.raison}`} />
            ))}
            {[...erreurs.mailsEnErreur, ...erreurs.mailsIndexation].map((m) => (
              <LigneARegarder key={m.id} href={`/mails/${m.id}`} puce="orange" titre={m.objet || "(sans objet)"} texte={m.message ?? ""} />
            ))}
            {erreurs.documentsIndexation.map((d) => (
              <LigneARegarder key={d.id} href={`/documents/${d.id}`} puce="orange" titre={d.titre} texte={d.message ?? ""} />
            ))}
            {erreurs.driveProbleme.map((f) => (
              <LigneARegarder
                key={`${f.statut}-${f.nom}`}
                puce={f.statut === "non_pris_en_charge" ? "gris" : "orange"}
                titre={f.nom}
                texte={f.statut === "non_pris_en_charge" ? "Ce type de fichier du Drive n'est pas pris en charge." : (f.message ?? "Ce fichier du Drive n'a pas pu être lu.")}
              />
            ))}
          </ul>
        </Carte>
      ) : null}

      <Carte delai={360} titre="Derniers documents" className="gap-3">
        {docs.length === 0 ? (
          <p className="text-muted-foreground">Aucun document pour le moment.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {docs.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/documents/${d.id}`}
                  className="-mx-2 flex min-h-11 items-center gap-3 rounded-2xl px-2 py-2 outline-none hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Pastille icone={<FileText />} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[15px] font-bold break-words">{d.titre}</span>
                    <span className="text-[13px] text-muted-foreground">{formaterDateCourteParis(d.date ?? d.creeAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Carte>
    </div>
  );
}

/** Carte de relève de la boîte mail : barre d'avancement (relevés / boîte), ou état « pas branchée » / « à jour ». */
function Releve({ mails, resume }: { mails: EtatCollecte["mails"]; resume: ResumeDocuments }) {
  // Les mails en erreur sont comptés dans « À regarder » (avec les erreurs d'indexation).
  const enAttente = mails.aClasser > 0 ? pluriel(mails.aClasser, "mail en attente de tri", "mails en attente de tri") : null;
  // Même règle que l'accueil : sans boîte relevée (ou boîte vide), rien à faire avancer.
  if (mails.boite === null || mails.boite <= 0 || resume.releveTerminee === null) {
    return (
      <Carte className="gap-2">
        <h2 className="text-[19px] font-extrabold">Boîte mail</h2>
        <p className="text-sm text-muted-foreground">La boîte mail n&apos;est pas encore branchée.</p>
      </Carte>
    );
  }
  const terminee = resume.releveTerminee;
  const part = Math.min(1, mails.recus / mails.boite);
  // Jamais 100 % tant que l'historique n'est pas entièrement relevé.
  const pct = terminee ? 100 : Math.min(99, Math.floor(part * 100));
  return (
    <Carte className="gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[19px] font-extrabold">{terminee ? "Boîte mail relevée" : "Installation de la boîte mail"}</h2>
        <span className="text-sm text-muted-foreground">{terminee ? "À jour" : `${pct} %`}</span>
      </div>
      <Barre
        valeur={terminee ? 1 : pct / 100}
        ton={terminee ? "vert" : "accent"}
        libelle={terminee ? "Boîte mail entièrement relevée" : "Avancement de la relève de la boîte mail"}
        className="h-3.5"
      />
      <p className="text-sm text-muted-foreground">
        {`${pluriel(mails.recus, "mail relevé", "mails relevés")} sur ${nombre(mails.boite)}.`}
        {terminee ? " Les nouveaux mails arrivent tout seuls." : " Les plus récents passent en premier."}
      </p>
      {enAttente ? <p className="text-sm text-muted-foreground">{enAttente}</p> : null}
    </Carte>
  );
}

const PUCES = { orange: "bg-orange", accent: "bg-primary", gris: "bg-muted-foreground/50" } as const;

/** Ligne de « À regarder » : puce de couleur, titre et explication ; toute la ligne mène au mail ou au document. */
function LigneARegarder({ href, puce, titre, texte }: { href?: string; puce: keyof typeof PUCES; titre: string; texte: string }) {
  const contenu = (
    <>
      <span aria-hidden="true" className={cn("size-2.5 flex-none rounded-full", PUCES[puce])} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[15px] font-bold break-words">{titre}</span>
        <span className="text-[13px] break-words text-muted-foreground">{texte}</span>
      </span>
    </>
  );
  const classe = "flex min-h-11 items-center gap-3.5 rounded-2xl bg-douce px-3.5 py-3";
  return (
    <li>
      {href ? (
        <Link href={href} className={cn(classe, "outline-none hover:brightness-[.98] focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:brightness-110")}>
          {contenu}
        </Link>
      ) : (
        <div className={classe}>{contenu}</div>
      )}
    </li>
  );
}

// ── À vérifier / Écartés ──────────────────────────────────────────────────────────────────────────────────────────

async function ListeMails({ statut, page }: { statut: "a_verifier" | "ecarte"; page: number }) {
  const { lignes, total } = await listerMails(statut, page);
  const aVerifier = statut === "a_verifier";
  const pages = Math.max(1, Math.ceil(total / TAILLE_PAGE));
  const base = aVerifier ? "/documents?onglet=a-verifier" : "/documents?onglet=ecartes";
  if (total === 0) {
    return (
      <div className="jg-entree rounded-3xl bg-card p-8 text-center text-[17px] font-bold shadow-carte">
        {aVerifier ? "Tout est trié. Merci !" : "Aucun mail écarté."}
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-3">
      <p className="jg-entree text-[15px] text-muted-foreground">
        {aVerifier
          ? "Le tri automatique hésite pour ces mails. Gardez ceux qui concernent le foyer, écartez les publicités. Cochez « toujours » pour que l'assistant retienne l'expéditeur."
          : "Publicités et newsletters, mises de côté. Rien n'est supprimé : repêchez un mail en un geste."}
      </p>
      <ul className="flex flex-col gap-2.5">
        {lignes.map((m: LigneMail, i) => {
          const nom = nomExpediteur(m.expediteur);
          return (
            <li
              key={m.id}
              className="jg-entree flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[20px] bg-card px-[18px] py-4 text-card-foreground shadow-carte"
              style={{ animationDelay: `${Math.min(i, 10) * 50}ms` }}
            >
              <Initiale nom={nom} ton={aVerifier ? "couleur" : "neutre"} />
              <Link
                href={`/mails/${m.id}`}
                className="flex min-w-0 flex-[1_1_220px] flex-col gap-[3px] rounded-lg text-foreground outline-none hover:underline hover:underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className={cn("text-[15px] break-words", aVerifier ? "font-extrabold" : "font-bold")}>{m.objet || "(sans objet)"}</span>
                <span className="text-[13px] break-words text-muted-foreground">
                  {nom} · {formaterDateCourteParis(m.dateMail ?? m.creeAt)}
                </span>
              </Link>
              <DecisionMail
                mailId={m.id}
                boutons={
                  aVerifier
                    ? [
                        { decision: "foyer", libelle: "Garder", variante: "primaire" },
                        { decision: "ecarte", libelle: "Écarter", variante: "secondaire" },
                      ]
                    : [{ decision: "foyer", libelle: "Repêcher", variante: "lien" }]
                }
              />
            </li>
          );
        })}
      </ul>
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-[15px]">
          {page > 1 ? (
            <Bouton variante="secondaire" asChild className="rounded-[14px]">
              <Link href={`${base}&page=${page - 1}`}>
                <ChevronLeft aria-hidden="true" />
                Précédent
              </Link>
            </Bouton>
          ) : null}
          <span className="text-muted-foreground">
            Page {page} sur {pages}
          </span>
          {page < pages ? (
            <Bouton variante="secondaire" asChild className="rounded-[14px]">
              <Link href={`${base}&page=${page + 1}`}>
                Suivant
                <ChevronRight aria-hidden="true" />
              </Link>
            </Bouton>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}

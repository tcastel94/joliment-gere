// Cartes du tableau de bord de l'accueil (maquettes `Main` et `Telephone`, direction A), en composants serveur.
// Toutes les valeurs viennent de `donneesAccueil` (SQL) : aucune n'est calculée ni inventée ici, hormis le pourcentage
// de l'anneau (relevés / total, arrondi vers le bas et plafonné à 99 % tant que la relève est en cours, comme l'écran
// Documents). « À vérifier » à zéro dit simplement « Rien à vérifier. », sans invitation à trier.
// Sur téléphone (< 640 px), « Installation » et « À vérifier » prennent la forme compacte de la maquette `Telephone`
// (deux petites cartes côte à côte) ; la version complète est masquée par CSS, donc absente de l'accessibilité.
import { CheckIcon, MailIcon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { Anneau } from "@/components/jg/anneau";
import { Carte } from "@/components/jg/carte";
import { Compteur } from "@/components/jg/compteur";
import { Etiquette } from "@/components/jg/etiquette";
import { Pastille } from "@/components/jg/pastille";
import { PointEtat } from "@/components/jg/point-etat";
import { dureeRelative, type DonneesAccueil, type EtatConnexion } from "@/lib/accueil/donnees";
import { cn } from "@/lib/utils";

/** Lien vers l'onglet « À vérifier » de l'écran Documents (identifiant d'onglet existant). */
export const LIEN_A_VERIFIER = "/documents?onglet=a-verifier";

const pluriel = (n: number, un: string, plusieurs: string) => (n > 1 ? plusieurs : un);
const nombre = (n: number) => n.toLocaleString("fr-FR");

/** Carte qui se soulève légèrement au survol (comme `.jg-carte` de la maquette). */
const SOULEVEE = "transition-[translate] duration-[250ms] ease-out hover:-translate-y-[3px]";
/** Petite carte du téléphone (maquette `Telephone`). */
const COMPACTE = "jg-entree flex flex-col gap-1.5 rounded-[20px] bg-card p-4 text-card-foreground shadow-carte sm:hidden";
/** Version complète, à partir de 640 px. */
const COMPLETE = cn("hidden sm:flex", SOULEVEE);
const delai = (ms: number) => ({ animationDelay: `${ms}ms` });

const TITRE_CARTE = "text-base font-bold";
const TITRE_COMPACT = "text-xs font-bold text-muted-foreground";
const GRAND_COMPACT = "text-[28px] leading-tight font-extrabold tracking-[-0.03em]";

// ── Installation ──────────────────────────────────────────────────────────────────────────────────────────────────

export function CarteInstallation({ installation, delaiMs }: { installation: DonneesAccueil["installation"]; delaiMs: number }) {
  if (installation.etat === "en_cours") {
    // Jamais 100 % tant que l'historique n'est pas entièrement relevé (même règle que l'écran Documents).
    const pct = Math.min(99, Math.floor(installation.part * 100));
    return (
      <>
        <section className={COMPACTE} style={delai(delaiMs)}>
          <h2 className={TITRE_COMPACT}>Installation</h2>
          <span className={GRAND_COMPACT}>
            <Compteur valeur={pct} />
            &nbsp;%
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PointEtat etat="ok" pulse />
            en cours
          </span>
        </section>
        <Carte delai={delaiMs} className={COMPLETE}>
          <h2 className={TITRE_CARTE}>Installation de vos documents</h2>
          <div className="flex items-center gap-5">
            <Anneau valeur={pct / 100} libelle={`${pct} % de la boîte relevée`}>
              <Compteur valeur={pct} />
              &nbsp;%
            </Anneau>
            <div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">
              <span>
                <strong className="text-lg font-extrabold text-foreground">
                  <Compteur valeur={installation.releves} />
                </strong>{" "}
                {pluriel(installation.releves, "mail relevé", "mails relevés")}
              </span>
              <span>sur {nombre(installation.total)}</span>
              <span className="flex items-center gap-1.5">
                <PointEtat etat="ok" pulse />
                En cours
              </span>
            </div>
          </div>
        </Carte>
      </>
    );
  }

  if (installation.etat === "terminee") {
    return (
      <>
        <section className={COMPACTE} style={delai(delaiMs)}>
          <h2 className={TITRE_COMPACT}>Mails gardés</h2>
          <span className={GRAND_COMPACT}>
            <Compteur valeur={installation.gardes} />
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PointEtat etat="ok" />à jour
          </span>
        </section>
        <Carte delai={delaiMs} className={COMPLETE}>
          <h2 className={TITRE_CARTE}>Vos documents</h2>
          <div className="flex items-center gap-5">
            <Anneau valeur={1} ton="vert" libelle="Boîte mail entièrement relevée">
              <CheckIcon className="size-9 text-vert" strokeWidth={2.4} />
            </Anneau>
            <div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">
              <span>
                <strong className="text-lg font-extrabold text-foreground">
                  <Compteur valeur={installation.gardes} />
                </strong>{" "}
                {pluriel(installation.gardes, "mail gardé", "mails gardés")}
              </span>
              <span>
                {nombre(installation.documents)} {pluriel(installation.documents, "document archivé", "documents archivés")}
              </span>
              <span>
                {nombre(installation.consultables)} {pluriel(installation.consultables, "élément consultable", "éléments consultables")} par
                l&apos;assistant
              </span>
              <span className="flex items-center gap-1.5">
                <PointEtat etat="ok" />À jour
              </span>
            </div>
          </div>
        </Carte>
      </>
    );
  }

  // Pas encore de relève : seuls les documents du Drive et des dépôts sont connus. La boîte peut être configurée et
  // attendre sa première relève (`boiteBranchee`) : on ne dit alors pas qu'elle n'est pas branchée.
  const n = installation.documents;
  const { boiteBranchee } = installation;
  return (
    <>
      <section className={COMPACTE} style={delai(delaiMs)}>
        <h2 className={TITRE_COMPACT}>Vos documents</h2>
        <span className={GRAND_COMPACT}>
          <Compteur valeur={n} />
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <PointEtat etat={boiteBranchee ? "ok" : "inactif"} />
          {boiteBranchee ? "première relève à venir" : "boîte mail non branchée"}
        </span>
      </section>
      <Carte delai={delaiMs} className={cn(COMPLETE, "gap-3.5")}>
        <h2 className={TITRE_CARTE}>Vos documents</h2>
        <span className="text-[44px] leading-none font-extrabold tracking-[-0.03em]">
          <Compteur valeur={n} />
        </span>
        <p className="text-sm text-muted-foreground">{pluriel(n, "document venu du Drive ou déposé.", "documents venus du Drive ou déposés.")}</p>
        <p className="mt-auto flex items-center gap-2 text-sm text-muted-foreground">
          <PointEtat etat={boiteBranchee ? "ok" : "inactif"} />
          {boiteBranchee ? "La boîte mail est branchée, la première relève arrive." : "La boîte mail n'est pas encore branchée."}
        </p>
      </Carte>
    </>
  );
}

// ── À vérifier ────────────────────────────────────────────────────────────────────────────────────────────────────

export function CarteAVerifier({ aVerifier, delaiMs }: { aVerifier: number; delaiMs: number }) {
  // Rien à trier : même message court que l'onglet « À vérifier » vide de l'écran Documents, sans lien ni bouton.
  if (aVerifier === 0) {
    return (
      <>
        <section className={COMPACTE} style={delai(delaiMs)}>
          <h2 className={TITRE_COMPACT}>À vérifier</h2>
          <span data-testid="compteur-a-verifier" className={GRAND_COMPACT}>
            <Compteur valeur={0} />
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <PointEtat etat="ok" />
            Rien à vérifier.
          </span>
        </section>
        <Carte delai={delaiMs} className={cn(COMPLETE, "gap-3.5")}>
          <h2 className={TITRE_CARTE}>À vérifier</h2>
          <span data-testid="compteur-a-verifier" className="text-[44px] leading-none font-extrabold tracking-[-0.03em]">
            <Compteur valeur={0} />
          </span>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <PointEtat etat="ok" />
            Rien à vérifier.
          </p>
        </Carte>
      </>
    );
  }
  return (
    <>
      {/* Téléphone : toute la petite carte est le lien (maquette `Telephone`). */}
      <Link
        href={LIEN_A_VERIFIER}
        className={cn(COMPACTE, "outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50")}
        style={delai(delaiMs)}
      >
        <h2 className={TITRE_COMPACT}>À vérifier</h2>
        <span data-testid="compteur-a-verifier" className={GRAND_COMPACT}>
          <Compteur valeur={aVerifier} />
        </span>
        <span className="text-xs font-bold text-lien">Trier maintenant →</span>
      </Link>
      <Carte delai={delaiMs} className={cn(COMPLETE, "gap-3.5")}>
        <h2 className={TITRE_CARTE}>À vérifier</h2>
        <span data-testid="compteur-a-verifier" className="text-[44px] leading-none font-extrabold tracking-[-0.03em]">
          <Compteur valeur={aVerifier} />
        </span>
        <p className="text-sm text-muted-foreground">
          {pluriel(aVerifier, "mail dont le tri n'est pas certain.", "mails dont le tri n'est pas certain.")} Un geste suffit&nbsp;: garder
          ou écarter.
        </p>
        <Link
          href={LIEN_A_VERIFIER}
          className="mt-auto inline-flex h-11 items-center self-start rounded-[14px] bg-douce px-[18px] text-[15px] font-bold text-lien transition-[filter,scale] duration-150 outline-hidden hover:brightness-[.96] focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[.97]"
        >
          Trier maintenant
        </Link>
      </Carte>
    </>
  );
}

// ── Connexions ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Libellés de la maquette ; les autres noms s'affichent tels quels. */
const LIBELLES: Partial<Record<EtatConnexion["nom"], string>> = { Archive: "Archive des documents" };

export function CarteConnexions({ connexions, delaiMs }: { connexions: EtatConnexion[]; delaiMs: number }) {
  // « Tout est connecté » seulement si c'est vrai (Claude, secours facultatif, n'entre pas en compte) ; sinon « Connexions ».
  const toutVa = connexions.every((c) => c.etat === "ok" || (c.nom === "Claude (secours)" && c.etat === "inactif"));
  return (
    <Carte
      delai={delaiMs}
      className={cn("col-span-2 gap-3.5 rounded-[20px] p-4 sm:rounded-3xl sm:p-6 xl:col-span-1", SOULEVEE)}
    >
      <h2 className={TITRE_CARTE}>{toutVa ? "Tout est connecté" : "Connexions"}</h2>
      {/* Carte pleine largeur entre 640 et 1280 px : liste sur deux colonnes pour ne pas étirer chaque ligne. */}
      <ul data-testid="connexions" className="flex flex-col gap-2.5 sm:grid sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-3 sm:gap-x-10 xl:flex">
        {connexions.map((c) => (
          <li key={c.nom} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm">
            <span className="flex items-center gap-2.5">
              <PointEtat etat={c.etat} />
              {LIBELLES[c.nom] ?? c.nom}
            </span>
            <span className={c.etat === "attention" ? "font-semibold text-foreground" : "text-muted-foreground"}>{c.texte}</span>
          </li>
        ))}
      </ul>
    </Carte>
  );
}

// ── Arrivés récemment ─────────────────────────────────────────────────────────────────────────────────────────────

/** Icône « Drive » de la maquette (pas d'équivalent dans lucide). */
function IconeDrive() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3h8l6 10-4 7H6l-4-7zM8 3l6 10M16 3l-6 10M2 13h20" />
    </svg>
  );
}

const ICONES = { Mail: <MailIcon strokeWidth={1.8} />, Drive: <IconeDrive />, Dépôt: <UploadIcon strokeWidth={1.8} /> } as const;

export function CarteRecents({ recents, maintenant, delaiMs }: { recents: DonneesAccueil["recents"]; maintenant: Date; delaiMs: number }) {
  return (
    <Carte delai={delaiMs} className="min-w-0 gap-1 rounded-[22px] p-4 sm:gap-1.5 sm:rounded-3xl sm:p-6">
      <h2 className="mb-1.5 text-base font-extrabold sm:mb-2 sm:text-lg sm:font-bold">Arrivés récemment</h2>
      {recents.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Rien n&apos;est encore arrivé.</p>
      ) : (
        <ul data-testid="recents" className="flex flex-col gap-0.5 sm:gap-1.5">
          {recents.map((r) => (
            <li key={`${r.type}-${r.id}`}>
              <Link
                href={r.type === "mail" ? `/mails/${r.id}` : `/documents/${r.id}`}
                className="-mx-2.5 flex min-h-11 items-center gap-3 rounded-[14px] p-2 text-foreground transition-colors outline-hidden hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50 sm:gap-3.5 sm:p-2.5"
              >
                <Pastille icone={ICONES[r.origine]} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span data-testid="titre-recent" className="truncate text-sm font-bold sm:text-[15px] sm:font-semibold">
                    {r.titre}
                  </span>
                  <span className="text-xs text-muted-foreground sm:text-[13px]">
                    {r.origine} · {dureeRelative(r.arriveLe, maintenant)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Carte>
  );
}

// ── Vos dernières questions ───────────────────────────────────────────────────────────────────────────────────────

/** Courte phrase d'une question sans réponse affichable, selon son état réel. */
const SANS_REPONSE: Partial<Record<DonneesAccueil["questions"][number]["etat"], string>> = {
  rien_trouve: "Rien trouvé",
  secours_propose: "En attente de votre accord",
  erreur: "Pas de réponse pour l'instant",
};

export function CarteQuestions({ questions, maintenant, delaiMs }: { questions: DonneesAccueil["questions"]; maintenant: Date; delaiMs: number }) {
  return (
    <Carte delai={delaiMs} className="min-w-0 gap-3 rounded-[22px] p-4 sm:rounded-3xl sm:p-6">
      <h2 className="mb-1 text-base font-extrabold sm:text-lg sm:font-bold">Vos dernières questions</h2>
      {questions.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Aucune question pour l&apos;instant. Essayez une suggestion ci-dessus.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {questions.map((q) => (
            <li key={q.id}>
              <Link
                href="/questions"
                className="flex flex-col gap-1.5 rounded-2xl bg-douce px-4 py-3.5 text-foreground transition-[filter] outline-hidden hover:brightness-[.97] focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="line-clamp-2 text-[15px] font-semibold break-words">{q.texte}</span>
                <span className="text-sm break-words text-muted-foreground">{q.reponse ?? SANS_REPONSE[q.etat] ?? "Pas de réponse sûre"}</span>
                <span className="text-xs text-muted-foreground">
                  {q.qui} · {dureeRelative(q.poseeLe, maintenant)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Carte>
  );
}

// ── Bientôt ici ───────────────────────────────────────────────────────────────────────────────────────────────────

const BIENTOT = ["Factures à récupérer", "Échéances du mois", "Alertes de prélèvement"] as const;

export function CarteBientot({ delaiMs }: { delaiMs: number }) {
  return (
    <Carte variante="pointillee" delai={delaiMs} className="flex-row flex-wrap items-center gap-3 rounded-[22px] p-4 sm:gap-4 sm:rounded-3xl sm:px-6 sm:py-[22px]">
      <h2 className="text-[15px] font-bold">Bientôt ici</h2>
      <ul className="flex flex-wrap gap-2 sm:gap-3">
        {BIENTOT.map((b) => (
          <li key={b}>
            <Etiquette taille="moyenne">{b}</Etiquette>
          </li>
        ))}
      </ul>
    </Carte>
  );
}

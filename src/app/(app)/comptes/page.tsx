// Écran « Comptes » (spec Bloc 2 §10, maquette `2026-12-03-comptes.html`, livraison 2a) : ce qui entre et ce qui sort
// du foyer, mois par mois. Tout l'état est dans l'adresse, rendue côté serveur (liens partageables, sans état client) :
//   /comptes?vue=foyer|maison|locatif&bien=<id>&mois=AAAA-MM&detail=<sens>:<categorieId|a_classer|non_reparti>
// (défaut : tout le foyer, mois en cours à Paris). Une valeur invalide est ignorée (retour au défaut), jamais une erreur.
// Contenu : sélecteur de mois (précédent / suivant, jamais au-delà du mois en cours), onglets de vue, filtre par bien
// en vue locatif ; cartes « Résultat du mois », « Entrées », « Sorties » et, en vue foyer pour le mois en cours
// seulement, « Solde des comptes au JJ/MM/AAAA », ou « entre le JJ/MM/AAAA et le JJ/MM/AAAA » quand les soldes ne
// sont pas tous du même jour (solde de fin du dernier relevé de chaque compte ouvert, comptable ou à défaut disponible ; les comptes sans relevé portant un solde sont nommés à part, « Sans <comptes> : pas de solde
// connu. », non comptés) ; en vue foyer, quel que soit le mois, une ligne par compte ouvert dont le dernier relevé
// contrôlé a été importé malgré un écart de solde (« <compte> : écart de solde accepté le JJ/MM/AAAA
// (<montant signé>). ») ; bandeau « Mois en cours : chiffres provisoires. » ou, pour un mois passé,
// « Mois incomplet : il manque <comptes> » ; listes des entrées et des sorties par catégorie (chaque
// ligne ouvre ses opérations, reclassables, crédit compris) ; liens « À classer (N) » (N : toutes les opérations à classer, tous mois et vues confondus, comme
// l'écran « À classer »), « Classé par l'IA, à relire (N) » (seulement s'il y en a ; N : opérations classées par l'IA et pas encore relues), « Année par année » et
// « Crédits » ; bouton « Ajouter un relevé ». « Reste du mois », « À venir » et « À regarder » appartiennent à la livraison 2b : absents ici.
// Chaque chiffre vient du SQL (`chiffresDuMois`, `operationsDe`) ; les montants s'écrivent avec `formaterEuros`.
import { TZDate } from "@date-fns/tz";
import { addMonths, format } from "date-fns";
import { fr } from "date-fns/locale";
import { asc } from "drizzle-orm";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { Barre } from "@/components/jg/barre";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { EtatVide } from "@/components/jg/etat-vide";
import { Onglets } from "@/components/jg/onglets";
import { exigerSession } from "@/lib/auth/cookie";
import { libelleSolde, lireVue, montantSigne, VUES, type TypeVue } from "@/lib/comptes/affichage";
import { nombreARelire } from "@/lib/comptes/classement-ia";
import { comptesARattacher, TAILLE_MAX_RELEVE } from "@/lib/comptes/import-ofx";
import { chiffresDuMois, ecartsAcceptes, NOM_NON_REPARTI, operationsDe, type LigneCategorie, type Vue } from "@/lib/comptes/totaux";
import { db } from "@/lib/db";
import { bien, categorie, credit } from "@/lib/db/schema";
import { formaterDateParis, ZONE_PARIS } from "@/lib/dates";
import { formaterEuros } from "@/lib/montants";
import { cn } from "@/lib/utils";
import { AjoutReleve } from "./ajout-releve";
import { DetailCategorie, type OperationDetail } from "./detail-categorie";

type Sens = "entree" | "sortie";
/** Ligne ouverte : sens et clé (identifiant de catégorie, ou ligne « À classer » / « Non réparti »). */
type Detail = { sens: Sens; cle: string };
type Etat = { vue: TypeVue; bienId: string | null; mois: string; detail: Detail | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOIS = /^(\d{4})-(0[1-9]|1[0-2])$/;
const CLE_A_CLASSER = "a_classer";
const CLE_NON_REPARTI = "non_reparti";

type Parametres = { vue?: string | string[]; bien?: string | string[]; mois?: string | string[]; detail?: string | string[] };
const un = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");

/** "2025-03" → "2025-04" (décalage de `n` mois). */
function decaler(mois: string, n: number): string {
  const [a, m] = mois.split("-").map(Number);
  return format(addMonths(new Date(a!, m! - 1, 1), n), "yyyy-MM");
}

/** "2025-03" → "Mars 2025". */
function nomDuMois(mois: string): string {
  const [a, m] = mois.split("-").map(Number);
  const texte = format(new Date(a!, m! - 1, 1), "LLLL yyyy", { locale: fr });
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

/** Lit l'adresse ; toute valeur invalide est remplacée par le défaut. */
function lireEtat(p: Parametres, moisCourant: string): Etat {
  const vue = lireVue(un(p.vue));
  const bienId = vue === "locatif" && UUID.test(un(p.bien)) ? un(p.bien) : null;
  const m = MOIS.exec(un(p.mois));
  const mois = m && Number(m[1]) >= 1900 && un(p.mois) <= moisCourant ? un(p.mois) : moisCourant;
  const [sens, cle] = un(p.detail).split(":");
  const detail: Detail | null =
    (sens === "entree" || sens === "sortie") && cle !== undefined && (cle === CLE_A_CLASSER || cle === CLE_NON_REPARTI || UUID.test(cle))
      ? { sens: sens as Sens, cle }
      : null;
  return { vue, bienId, mois, detail };
}

/** Adresse de l'écran pour un état (les valeurs par défaut sont omises, sauf le mois, toujours écrit). */
function adresse(e: Etat): string {
  const q = new URLSearchParams();
  if (e.vue !== "foyer") q.set("vue", e.vue);
  if (e.bienId) q.set("bien", e.bienId);
  q.set("mois", e.mois);
  if (e.detail) q.set("detail", `${e.detail.sens}:${e.detail.cle}`);
  return `/comptes?${q.toString()}`;
}

const cleDeLigne = (l: LigneCategorie) => l.categorieId ?? (l.nom === NOM_NON_REPARTI ? CLE_NON_REPARTI : CLE_A_CLASSER);

export default async function PageComptes({ searchParams }: { searchParams: Promise<Parametres> }) {
  await exigerSession();
  const moisCourant = format(new TZDate(new Date(), ZONE_PARIS), "yyyy-MM");
  const etat = lireEtat(await searchParams, moisCourant);
  const [annee, numeroMois] = etat.mois.split("-").map(Number) as [number, number];

  const [biens, categories, comptesSansNumero, credits] = await Promise.all([
    db.select({ id: bien.id, nom: bien.nom, type: bien.type }).from(bien).orderBy(asc(bien.nom)),
    db.select({ id: categorie.id, nom: categorie.nom }).from(categorie).orderBy(asc(categorie.nom)),
    comptesARattacher(),
    db.select({ id: credit.id, nom: credit.libelle }).from(credit).orderBy(asc(credit.libelle)),
  ]);
  const locatifs = biens.filter((b) => b.type === "locatif");
  // Un bien inconnu ou qui n'est pas locatif est ignoré (tout le locatif).
  if (etat.bienId && !locatifs.some((b) => b.id === etat.bienId)) etat.bienId = null;
  const vue: Vue = etat.vue === "locatif" ? { type: "locatif", ...(etat.bienId ? { bienId: etat.bienId } : {}) } : { type: etat.vue };

  const [chiffres, ecarts, aRelire] = await Promise.all([chiffresDuMois(vue, annee, numeroMois), etat.vue === "foyer" ? ecartsAcceptes() : [], nombreARelire()]);
  const enCours = etat.mois === moisCourant;
  const avec = (changement: Partial<Etat>) => adresse({ ...etat, detail: null, ...changement });

  // Ligne ouverte : elle doit exister dans les lignes du mois (sinon rien n'est ouvert).
  const lignesDuSens = etat.detail ? (etat.detail.sens === "entree" ? chiffres.entrees : chiffres.sorties) : [];
  const ouverte = etat.detail ? lignesDuSens.find((l) => cleDeLigne(l) === etat.detail!.cle) : undefined;
  let operations: OperationDetail[] = [];
  if (etat.detail && ouverte) {
    const idCategorie = new Map(categories.map((c) => [c.nom, c.id]));
    const idBien = new Map(biens.map((b) => [b.nom, b.id]));
    const ops = await operationsDe(
      vue,
      annee,
      numeroMois,
      etat.detail.sens,
      ouverte.categorieId,
      etat.detail.cle === CLE_NON_REPARTI ? "non_reparti" : "a_classer",
    );
    operations = ops.map((o) => ({
      id: o.id,
      quand: o.precisionDate === "mois" ? nomDuMois(format(new TZDate(o.date, ZONE_PARIS), "yyyy-MM")) : formaterDateParis(o.date),
      libelle: o.libelle,
      montant: montantSigne(o.montantCentimes),
      compte: o.compte,
      categorieId: o.etat === "sur" && o.categorie ? (idCategorie.get(o.categorie) ?? null) : null,
      bienId: o.bien ? (idBien.get(o.bien) ?? null) : null,
      bien: o.bien,
      aClasser: o.etat === "a_classer",
    }));
  }

  const listes: { sens: Sens; titre: string; testid: string; lignes: LigneCategorie[]; vide: string }[] = [
    { sens: "entree", titre: "Entrées par catégorie", testid: "liste-entrees", lignes: chiffres.entrees, vide: "Aucune entrée ce mois-ci." },
    { sens: "sortie", titre: "Sorties par catégorie", testid: "liste-sorties", lignes: chiffres.sorties, vide: "Aucune sortie ce mois-ci." },
  ];

  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree">
        <EntetePage
          titre="Comptes"
          sousTitre="Ce qui entre et ce qui sort, mois par mois."
          actions={
            <>
              <AjoutReleve comptes={comptesSansNumero} tailleMax={TAILLE_MAX_RELEVE} />
              <BoutonTheme />
            </>
          }
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Onglets libelle="Vues des comptes" actif={etat.vue} onglets={VUES.map((v) => ({ id: v.id, libelle: v.libelle, href: avec({ vue: v.id, bienId: null }) }))} />
        <nav aria-label="Choix du mois" className="flex items-center gap-1 rounded-[18px] bg-card p-1.5 shadow-carte">
          <LienMois href={avec({ mois: decaler(etat.mois, -1) })} libelle="Mois précédent">
            <ChevronLeft aria-hidden="true" />
          </LienMois>
          <span data-testid="mois-affiche" className="min-w-36 px-2 text-center text-[15px] font-extrabold">
            {nomDuMois(etat.mois)}
          </span>
          {enCours ? (
            <span aria-hidden="true" className="size-11" />
          ) : (
            <LienMois href={avec({ mois: decaler(etat.mois, 1) })} libelle="Mois suivant">
              <ChevronRight aria-hidden="true" />
            </LienMois>
          )}
        </nav>
      </div>

      {etat.vue === "locatif" ? (
        <nav aria-label="Filtrer par bien" className="flex flex-wrap gap-2">
          {[{ id: null, nom: "Tous les biens" }, ...locatifs].map((b) => {
            const choisi = etat.bienId === b.id;
            return (
              <Link
                key={b.id ?? "tous"}
                href={avec({ bienId: b.id })}
                aria-current={choisi ? "true" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full px-4 text-sm font-bold outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50",
                  choisi ? "bg-card text-foreground shadow-carte" : "bg-douce text-muted-foreground hover:text-foreground",
                )}
              >
                {b.nom}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {enCours ? (
        <p className="jg-entree rounded-2xl bg-douce px-4 py-3 text-sm text-muted-foreground">Mois en cours : chiffres provisoires.</p>
      ) : chiffres.incomplet.length > 0 ? (
        <p data-testid="mois-incomplet" className="jg-entree flex items-center gap-2.5 rounded-2xl bg-douce px-4 py-3 text-sm">
          <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-orange" />
          Mois incomplet : il manque {chiffres.incomplet.join(", ")}.
        </p>
      ) : null}

      <ul className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 sm:gap-4 min-[1100px]:grid-cols-4">
        <li className="jg-entree flex flex-col gap-1.5 rounded-[22px] bg-vedette p-5 text-white shadow-vedette">
          <span className="text-[13px] font-bold">Résultat du mois</span>
          <span data-testid="chiffre-resultat" className="text-[28px] leading-tight font-extrabold tracking-[-0.02em] tabular-nums">
            {montantSigne(chiffres.resultatCentimes)}
          </span>
          <span className="text-[13px]">Entrées moins sorties</span>
        </li>
        <Tuile libelle="Entrées" testid="chiffre-entrees" valeur={`+ ${formaterEuros(chiffres.entreesCentimes)}`} detail={nomDuMois(etat.mois)} delai={60} />
        <Tuile libelle="Sorties" testid="chiffre-sorties" valeur={`− ${formaterEuros(chiffres.sortiesCentimes)}`} detail={nomDuMois(etat.mois)} delai={120} />
        {etat.vue === "foyer" && enCours && chiffres.solde ? (
          <Tuile
            libelle={libelleSolde(chiffres.solde)}
            testid="chiffre-solde"
            valeur={formaterEuros(chiffres.solde.centimes)}
            detail="D'après les derniers relevés"
            delai={180}
          >
            {chiffres.solde.sansReleve.length > 0 ? (
              <span data-testid="solde-sans-releve" className="text-[13px] text-muted-foreground">
                Sans {chiffres.solde.sansReleve.join(", ")} : pas de solde connu.
              </span>
            ) : null}
          </Tuile>
        ) : null}
      </ul>

      {ecarts.length > 0 ? (
        <ul data-testid="ecarts-acceptes" className="flex flex-col gap-1 text-[13px] text-muted-foreground">
          {ecarts.map((e) => (
            <li key={e.compte} className="break-words">
              {e.compte} : écart de solde accepté le {formaterDateParis(e.accepteLe)} ({montantSigne(e.ecartCentimes)}).
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-2">
        {listes.map((liste, n) => {
          const max = Math.max(1, ...liste.lignes.map((l) => l.totalCentimes));
          return (
            <Carte key={liste.sens} titre={liste.titre} delai={200 + n * 60} className="gap-2">
              {liste.lignes.length === 0 ? (
                <EtatVide titre={liste.vide} className="py-4" />
              ) : (
                <ul data-testid={liste.testid} className="flex flex-col">
                  {liste.lignes.map((l) => {
                    const cle = cleDeLigne(l);
                    const ouvert = etat.detail?.sens === liste.sens && etat.detail.cle === cle;
                    return (
                      <li key={cle} data-testid="ligne" className="border-b border-border last:border-b-0">
                        <Link
                          href={ouvert ? avec({}) : adresse({ ...etat, detail: { sens: liste.sens, cle } })}
                          aria-expanded={ouvert}
                          scroll={false}
                          className="-mx-2 flex min-h-11 items-center gap-3 rounded-2xl px-2 py-3 outline-hidden hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <span className="flex items-baseline justify-between gap-3">
                              <span data-testid="nom-ligne" className="text-[15px] font-bold break-words">{l.nom}</span>
                              <span className="text-[15px] font-extrabold whitespace-nowrap tabular-nums">{formaterEuros(l.totalCentimes)}</span>
                            </span>
                            <Barre valeur={l.totalCentimes / max} className="h-1.5" />
                            <span className="text-[13px] text-muted-foreground">
                              {l.nombre.toLocaleString("fr-FR")} {l.nombre > 1 ? "opérations" : "opération"}
                            </span>
                          </span>
                          <ChevronRight aria-hidden="true" className={cn("size-[18px] flex-none text-muted-foreground transition-transform", ouvert && "rotate-90")} />
                        </Link>
                        {l.decoupage ? (
                          <p className="pb-2 text-[13px] text-muted-foreground">
                            dont capital {formaterEuros(l.decoupage.capitalCentimes)} · intérêts {formaterEuros(l.decoupage.interetsCentimes)} · assurance{" "}
                            {formaterEuros(l.decoupage.assuranceCentimes)}
                          </p>
                        ) : null}
                        {ouvert ? (
                          <DetailCategorie
                            operations={operations}
                            categories={categories}
                            biens={biens.map((b) => ({ id: b.id, nom: b.nom }))}
                            credits={credits}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Carte>
          );
        })}
      </div>

      <nav aria-label="Autres vues des comptes" className="flex flex-wrap gap-2.5">
        <LienSecondaire href="/comptes/a-classer">À classer ({chiffres.aClasserTotal.toLocaleString("fr-FR")})</LienSecondaire>
        {aRelire > 0 ? <LienSecondaire href="/comptes/classe-par-ia">Classé par l&apos;IA, à relire ({aRelire.toLocaleString("fr-FR")})</LienSecondaire> : null}
        <LienSecondaire href={etat.vue === "foyer" ? "/comptes/annees" : `/comptes/annees?vue=${etat.vue}`}>Année par année</LienSecondaire>
        <LienSecondaire href="/credits">Crédits</LienSecondaire>
      </nav>
    </div>
  );
}

function Tuile({
  libelle,
  testid,
  valeur,
  detail,
  delai,
  children,
}: {
  libelle: string;
  testid: string;
  valeur: string;
  detail: string;
  delai: number;
  children?: React.ReactNode;
}) {
  return (
    <li className="jg-entree flex flex-col gap-1.5 rounded-[22px] bg-card p-5 text-card-foreground shadow-carte" style={{ animationDelay: `${delai}ms` }}>
      <span className="text-[13px] font-bold text-muted-foreground">{libelle}</span>
      <span data-testid={testid} className="text-[28px] leading-tight font-extrabold tracking-[-0.02em] tabular-nums">
        {valeur}
      </span>
      <span className="text-[13px] text-muted-foreground">{detail}</span>
      {children}
    </li>
  );
}

function LienMois({ href, libelle, children }: { href: string; libelle: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-label={libelle}
      className="inline-flex size-11 items-center justify-center rounded-[14px] text-foreground outline-hidden hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-5"
    >
      {children}
    </Link>
  );
}

function LienSecondaire({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center rounded-2xl bg-card px-5 text-[15px] font-bold text-lien shadow-carte outline-hidden hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {children}
    </Link>
  );
}

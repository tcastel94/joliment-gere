// Import du grand livre du classeur (spec Bloc 2 §7), une fois, par Jeff, en ligne de commande (`jg:import-classeur`).
// À blanc (`appliquer = false`) : rien n'est écrit, seul le compte rendu est calculé. Avec `appliquer` : refus tant
// qu'une décision reste à prendre dans la correspondance, sinon import en UNE transaction :
//  - comptes retrouvés par (banque, libellé) ou créés, catégories et biens retrouvés par nom ou créés ; une catégorie
//    nommée par la correspondance prend la nature qui y est écrite (même déjà existante : relancer corrige une nature),
//    un bien de la section `biens` le type qui y est écrit (revue finale I-4) ;
//  - refus si des opérations de relevés bancaires d'avant 2024 sont déjà en base (revue finale I-3), sauf option
//    explicite `malgreRelevesAvantBascule` (`--malgre-releves-avant-2024`) ;
//  - chaque ligne devient une opération datée du 1er du mois (Paris), précision « mois », libellé d'origine = la
//    sous-catégorie ; empreinte `classeur:` + empreinteOperation(compte, "AAAA-MM-01", montant, rang), où le rang
//    départage les lignes identiques (même compte, mois, montant) dans l'ordre du classeur ;
//  - idempotence : les empreintes nouvelles sont insérées (`ON CONFLICT DO NOTHING`), les opérations de source
//    « classeur » dont l'empreinte n'est plus produite sont supprimées sauf si elles ont été classées à la main, et
//    une opération qui existe déjà n'est modifiée que si elle n'a pas été classée à la main (catégorie, bien et état
//    suivent alors la correspondance, pour qu'une erreur de correspondance se corrige en relançant). Les opérations
//    d'autres sources ne sont jamais touchées.
// Le classeur fait foi jusqu'à décembre 2023 inclus (bascule) : une ligne postérieure est écartée (`apres_bascule`).
// Le journal d'audit ne reçoit que des compteurs : ni libellé, ni montant, ni nom de compte.
import { createHash } from "node:crypto";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { ErreurClasseur, lireGrandLivre, type LigneClasseur } from "@/lib/classeur/lecture";
import type { Correspondance, EntreeCompte, Nature } from "@/lib/classeur/correspondance";
import { empreinteOperation } from "@/lib/comptes/empreinte";
import { instantDuJour, jourDeParis, normaliserLibelle } from "@/lib/comptes/libelle";
import { appliquerRegles } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { BASCULE, bien, categorie, compteBancaire, importFichier, operation, type TYPES_BIEN } from "@/lib/db/schema";

export type CompteRenduClasseur = {
  /** Par année du classeur ; l'année 0 regroupe les lignes dont l'année est illisible. */
  parAnnee: Record<
    number,
    {
      lues: number;
      importees: number;
      aClasser: number;
      /** Par motif : previsionnel, statut_divers, total, sans_montant, date_illisible, compte_exclu,
       * compte_a_decider (import à blanc), sans_compte, apres_bascule. */
      ecartees: Record<string, number>;
      entreesCentimes: number;
      sortiesCentimes: number;
    }
  >;
  /** Décisions encore à prendre dans la correspondance (comptes, écritures de catégories, lignes de statut divers). */
  aDecider: number;
  /**
   * Opérations de relevés bancaires (source `fichier`) déjà en base et datées d'avant la bascule, et nombre de comptes
   * qui les portent (revue finale I-3) : non nul, le classeur compterait ces mois une seconde fois.
   */
  relevesAvantBascule: { operations: number; comptes: number };
  /** Seulement après un import réel : ce que l'écriture en base a fait. */
  application?: BilanApplication;
};

/**
 * Bilan d'un import réel. `conservees` : opérations du classeur corrigées à la main dont la ligne d'origine n'est plus
 * produite (ligne retirée ou modifiée) ; elles sont gardées et comptent en plus des lignes du classeur.
 */
export type BilanApplication = {
  nouvelles: number;
  misesAJour: number;
  supprimees: number;
  conservees: number;
  /** Catégories nommées par la correspondance dont la nature a été corrigée (revue finale I-4). */
  categoriesModifiees: number;
  /** Biens de la section `biens` dont le type a été corrigé. */
  biensModifies: number;
};

export type OptionsImportClasseur = {
  /** Importer malgré des opérations de relevés d'avant 2024 déjà en base (`--malgre-releves-avant-2024`). */
  malgreRelevesAvantBascule?: boolean;
};

/** Premier jour couvert par les fichiers bancaires ("2024-01-01") : une ligne du classeur à partir de ce mois est écartée. */
const JOUR_BASCULE = jourDeParis(BASCULE);

/** Catégorie des virements confirmés (src/lib/comptes/virements.ts) : sa nature ne change jamais. */
const CATEGORIE_TRANSFERT = "Transfert interne";

/** Nombre d'opérations par requête d'insertion ou de suppression. */
const TAILLE_LOT = 500;

type CompteChoisi = Required<Pick<EntreeCompte, "banque" | "libelle" | "titulaire" | "type">> & Pick<EntreeCompte, "closLe">;

/** Ligne à importer, avec sa destination décidée. */
type LignePlanifiee = {
  ligne: LigneClasseur & { montantCentimes: number };
  /** "AAAA-MM-01". */
  jour: string;
  compte: CompteChoisi;
  /** null : opération à classer. */
  categorie: { nom: string; nature: Nature; bien: string | null } | null;
};

type Plan = { aImporter: LignePlanifiee[]; compteRendu: Omit<CompteRenduClasseur, "relevesAvantBascule">; lues: number; ecartees: number };

const deuxChiffres = (n: number) => String(n).padStart(2, "0");
/** Clé d'un compte de l'appli (banque, libellé). */
const cleCompte = (c: { banque: string; libelle: string }) => `${c.banque}\u0000${c.libelle}`;

/** Répartit les lignes lues entre importées et écartées, sans rien écrire ; compte les décisions restantes. */
function planifier(lecture: Awaited<ReturnType<typeof lireGrandLivre>>, c: Correspondance): Plan {
  const parAnnee: CompteRenduClasseur["parAnnee"] = {};
  const annee = (a: number | null) =>
    (parAnnee[a ?? 0] ??= { lues: 0, importees: 0, aClasser: 0, ecartees: {}, entreesCentimes: 0, sortiesCentimes: 0 });
  let nbEcartees = 0;
  const ecarter = (a: number | null, motif: string) => {
    const e = annee(a).ecartees;
    e[motif] = (e[motif] ?? 0) + 1;
    nbEcartees += 1;
  };
  const aDecider = new Set<string>();

  // Lignes de statut divers : importées comme « passé » si Jeff l'a décidé, sinon écartées (et à décider si besoin).
  const diversesImportees = new Map<number, LigneClasseur>();
  for (const l of lecture.diverses) {
    const decision = c.lignesDiverses[String(l.numero)];
    if (decision === "importer") diversesImportees.set(l.numero, l);
    else if (decision !== "ignorer") aDecider.add(`ligne:${l.numero}`);
  }
  for (const e of lecture.ecartees) {
    annee(e.annee).lues += 1;
    if (!diversesImportees.has(e.numero)) ecarter(e.annee, e.motif);
  }

  const candidates = [...lecture.lignes, ...diversesImportees.values()].sort((x, y) => x.numero - y.numero);
  const aImporter: LignePlanifiee[] = [];
  for (const l of candidates) {
    const stats = annee(l.annee);
    if (!diversesImportees.has(l.numero)) stats.lues += 1; // une ligne divers est déjà comptée parmi les écartées lues
    const entree = l.compte === "" ? undefined : c.comptes[l.compte];
    if (l.compte === "") {
      ecarter(l.annee, "sans_compte");
      continue;
    }
    if (entree?.decision === "exclu") {
      ecarter(l.annee, "compte_exclu");
      continue;
    }
    const jour = `${l.annee}-${deuxChiffres(l.mois)}-01`;
    if (jour >= JOUR_BASCULE) {
      ecarter(l.annee, "apres_bascule");
      continue;
    }
    // Écritures de catégorie : une décision n'est demandée que pour une ligne qui sera importée (compte non exclu,
    // avant la bascule).
    const ecriture = l.categorie === "" ? undefined : c.categories[l.categorie];
    if (l.categorie !== "" && ecriture?.decision !== "valide") aDecider.add(`categorie:${l.categorie}`);
    if (!entree || entree.decision !== "compte") {
      aDecider.add(`compte:${l.compte}`);
      ecarter(l.annee, "compte_a_decider");
      continue;
    }
    const categorieChoisie =
      ecriture?.decision === "valide" && ecriture.categorie !== ""
        ? { nom: ecriture.categorie, nature: ecriture.nature, bien: ecriture.bien }
        : null;
    const montant = l.montantCentimes!;
    stats.importees += 1;
    if (categorieChoisie === null) stats.aClasser += 1;
    if (montant > 0) stats.entreesCentimes += montant;
    else stats.sortiesCentimes += montant;
    aImporter.push({
      ligne: { ...l, montantCentimes: montant },
      jour,
      compte: { banque: entree.banque!, libelle: entree.libelle!, titulaire: entree.titulaire!, type: entree.type!, closLe: entree.closLe },
      categorie: categorieChoisie,
    });
  }

  // Années dans l'ordre croissant (les clés numériques d'un objet le sont déjà, l'année 0 en tête).
  return {
    aImporter,
    compteRendu: { parAnnee, aDecider: aDecider.size },
    lues: lecture.lignes.length + lecture.ecartees.length,
    ecartees: nbEcartees,
  };
}

/** "2021-06" → "2021-07-01" : premier jour du mois suivant. */
function moisSuivant(aaaaMm: string): string {
  const [a, m] = aaaaMm.split("-").map(Number);
  return m === 12 ? `${a! + 1}-01-01` : `${a}-${deuxChiffres(m! + 1)}-01`;
}

/** "2023-02-01" → "2023-02-28" : dernier jour du même mois. */
function dernierJourDuMois(jour: string): string {
  const [a, m] = jour.split("-").map(Number);
  return `${jour.slice(0, 7)}-${deuxChiffres(new Date(Date.UTC(a!, m!, 0)).getUTCDate())}`;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Comptes de l'appli retrouvés par (banque, libellé) ou créés ; renvoie leurs ids par clé. */
async function resoudreComptes(tx: Tx, plan: LignePlanifiee[]): Promise<Map<string, string>> {
  const premiers = new Map<string, { compte: CompteChoisi; jour: string }>();
  for (const p of plan) {
    const cle = cleCompte(p.compte);
    const deja = premiers.get(cle);
    if (!deja) premiers.set(cle, { compte: p.compte, jour: p.jour });
    else {
      if (p.jour < deja.jour) deja.jour = p.jour;
      // Plusieurs libellés du classeur pour un même compte : la clôture la plus tardive l'emporte.
      if (p.compte.closLe && (!deja.compte.closLe || p.compte.closLe > deja.compte.closLe)) deja.compte = { ...deja.compte, closLe: p.compte.closLe };
    }
  }
  const ids = new Map<string, string>();
  for (const [cle, { compte, jour }] of premiers) {
    const suiviDepuis = instantDuJour(jour);
    // Fermé « depuis la fin du mois closLe » : minuit, heure de Paris, le 1er du mois suivant.
    const closAt = compte.closLe ? instantDuJour(moisSuivant(compte.closLe)) : null;
    const [existant] = await tx
      .select()
      .from(compteBancaire)
      .where(and(eq(compteBancaire.banque, compte.banque), eq(compteBancaire.libelle, compte.libelle)))
      .for("update");
    if (existant) {
      await tx
        .update(compteBancaire)
        .set({
          suiviDepuis: existant.suiviDepuis < suiviDepuis ? existant.suiviDepuis : suiviDepuis,
          ...(closAt ? { closAt } : {}),
        })
        .where(eq(compteBancaire.id, existant.id));
      ids.set(cle, existant.id);
    } else {
      const [cree] = await tx
        .insert(compteBancaire)
        .values({ banque: compte.banque, libelle: compte.libelle, titulaire: compte.titulaire, type: compte.type, suiviDepuis, closAt })
        .returning({ id: compteBancaire.id });
      ids.set(cle, cree!.id);
    }
  }
  return ids;
}

/**
 * Nature de chaque catégorie nommée par une écriture validée de la correspondance. Refuse (en nommant la catégorie)
 * une correspondance qui donne deux natures à un même nom, ou une autre nature que « transfert interne » à la catégorie
 * « Transfert interne » (celle que les virements confirmés utilisent).
 */
function naturesDesCategories(c: Correspondance): Map<string, Nature> {
  const natures = new Map<string, Nature>();
  for (const e of Object.values(c.categories)) {
    if (e.decision !== "valide" || e.categorie === "") continue;
    const deja = natures.get(e.categorie);
    if (deja !== undefined && deja !== e.nature) {
      throw new ErreurClasseur(
        `La catégorie « ${e.categorie} » reçoit deux natures différentes dans le fichier de correspondance : une seule est permise.`,
      );
    }
    if (e.categorie === CATEGORIE_TRANSFERT && e.nature !== "transfert_interne") {
      throw new ErreurClasseur(`La catégorie « ${CATEGORIE_TRANSFERT} » garde sa nature (transfert_interne) : corrigez le fichier de correspondance.`);
    }
    natures.set(e.categorie, e.nature);
  }
  return natures;
}

/**
 * Biens et catégories retrouvés par nom ou créés ; renvoie leurs ids par nom et ce qui a été corrigé (revue finale
 * I-4). Une catégorie nommée par la correspondance prend la nature que celle-ci lui donne, même si elle existait déjà
 * (créée par un import précédent ou dans l'appli) : relancer l'import corrige une nature. Un bien de la section
 * `biens` prend le type qui y est écrit ; un autre bien inconnu est créé « locatif », un bien existant garde son type.
 */
async function resoudreReferentiels(
  tx: Tx,
  plan: LignePlanifiee[],
  natures: Map<string, Nature>,
  typesBiens: Record<string, (typeof TYPES_BIEN)[number]>,
): Promise<{ biens: Map<string, string>; categories: Map<string, string>; categoriesModifiees: number; biensModifies: number }> {
  const nomsBiens = [...new Set(plan.flatMap((p) => (p.categorie?.bien ? [p.categorie.bien] : [])))];
  const biens = new Map<string, string>();
  let biensModifies = 0;
  const avecType = Object.entries(typesBiens);
  if (avecType.length > 0) {
    const ecrits = await tx
      .insert(bien)
      .values(avecType.map(([nom, type]) => ({ nom, type })))
      .onConflictDoUpdate({ target: bien.nom, set: { type: sql`excluded.type` }, setWhere: sql`${bien.type} is distinct from excluded.type` })
      .returning({ modifie: sql<boolean>`xmax <> 0` });
    biensModifies = ecrits.filter((e) => e.modifie).length;
  }
  const sansType = nomsBiens.filter((nom) => !(nom in typesBiens));
  if (sansType.length > 0) {
    // Type inconnu du classeur : « locatif » par défaut (les biens du classeur sont des biens en location).
    await tx
      .insert(bien)
      .values(sansType.map((nom) => ({ nom, type: "locatif" as const })))
      .onConflictDoNothing({ target: bien.nom });
  }
  if (nomsBiens.length > 0) {
    for (const b of await tx.select({ id: bien.id, nom: bien.nom }).from(bien).where(inArray(bien.nom, nomsBiens))) biens.set(b.nom, b.id);
  }
  const categories = new Map<string, string>();
  let categoriesModifiees = 0;
  if (natures.size > 0) {
    const ecrites = await tx
      .insert(categorie)
      .values([...natures].map(([nom, nature]) => ({ nom, nature })))
      .onConflictDoUpdate({ target: categorie.nom, set: { nature: sql`excluded.nature` }, setWhere: sql`${categorie.nature} is distinct from excluded.nature` })
      .returning({ modifiee: sql<boolean>`xmax <> 0` });
    categoriesModifiees = ecrites.filter((e) => e.modifiee).length;
    const lues = await tx.select({ id: categorie.id, nom: categorie.nom }).from(categorie).where(inArray(categorie.nom, [...natures.keys()]));
    for (const c of lues) categories.set(c.nom, c.id);
  }
  return { biens, categories, categoriesModifiees, biensModifies };
}

type Bilan = BilanApplication & { importId: string; dejaConnues: number };

/** Écrit tout l'import dans une transaction. */
async function ecrire(tx: Tx, plan: Plan, sha256: string, c: Correspondance): Promise<Bilan> {
  const lignes = plan.aImporter;
  const comptes = await resoudreComptes(tx, lignes);
  const { biens, categories, categoriesModifiees, biensModifies } = await resoudreReferentiels(tx, lignes, naturesDesCategories(c), c.biens ?? {});

  const jours = lignes.map((p) => p.jour).sort();
  const dernier = jours.at(-1)!;
  const valeursImport = {
    sha256,
    type: "classeur" as const,
    compteId: null,
    debutAt: instantDuJour(jours[0]!),
    // Le dernier mois est couvert en entier : minuit de son dernier jour (même convention que les imports OFX).
    finAt: instantDuJour(dernierJourDuMois(dernier)),
    lues: plan.lues,
    importees: 0,
    dejaConnues: 0,
    ecartees: plan.ecartees,
    controle: "non_controle" as const,
  };
  const [ligneImport] = await tx
    .insert(importFichier)
    .values(valeursImport)
    .onConflictDoUpdate({ target: importFichier.sha256, set: { ...valeursImport, creeAt: new Date() } })
    .returning({ id: importFichier.id });
  const importId = ligneImport!.id;

  // Opérations produites, avec leur empreinte ; le rang départage (compte, mois, montant) dans l'ordre du classeur.
  const rangs = new Map<string, number>();
  const produites = new Map<string, typeof operation.$inferInsert>();
  for (const p of lignes) {
    const compteId = comptes.get(cleCompte(p.compte))!;
    const cle = `${compteId}|${p.jour}|${p.ligne.montantCentimes}`;
    const rang = (rangs.get(cle) ?? 0) + 1;
    rangs.set(cle, rang);
    const empreinte = `classeur:${empreinteOperation(compteId, p.jour, p.ligne.montantCentimes, rang)}`;
    produites.set(empreinte, {
      compteId,
      dateOperation: instantDuJour(p.jour),
      precisionDate: "mois",
      montantCentimes: p.ligne.montantCentimes,
      libelleOrigine: p.ligne.sousCategorie,
      libelleNormalise: normaliserLibelle(p.ligne.sousCategorie),
      categorieId: p.categorie ? categories.get(p.categorie.nom)! : null,
      bienId: p.categorie?.bien ? biens.get(p.categorie.bien)! : null,
      etat: p.categorie ? "sur" : "a_classer",
      classeeManuellement: false,
      source: "classeur",
      importId,
      empreinte,
    });
  }

  const existantes = await tx
    .select({
      id: operation.id,
      empreinte: operation.empreinte,
      manuelle: operation.classeeManuellement,
      categorieId: operation.categorieId,
      bienId: operation.bienId,
      etat: operation.etat,
    })
    .from(operation)
    .where(eq(operation.source, "classeur"))
    .for("update");
  const connues = new Set(existantes.map((e) => e.empreinte));

  // Lignes disparues du classeur : supprimées, sauf corrigées à la main.
  const aSupprimer = existantes.filter((e) => !produites.has(e.empreinte) && !e.manuelle).map((e) => e.id);
  const conservees = existantes.filter((e) => !produites.has(e.empreinte) && e.manuelle).length;
  for (let i = 0; i < aSupprimer.length; i += TAILLE_LOT) {
    await tx.delete(operation).where(inArray(operation.id, aSupprimer.slice(i, i + TAILLE_LOT)));
  }

  // Lignes déjà importées et non corrigées à la main : catégorie, bien et état suivent la correspondance actuelle,
  // regroupées par destination (une requête par destination différente). Jamais de retour en arrière : une ligne
  // sans catégorie dans la correspondance ne remet pas « à classer » une opération classée depuis dans l'appli
  // (classement par groupe, règle) ; elle est alors laissée telle quelle.
  const parDestination = new Map<string, { set: Pick<typeof operation.$inferInsert, "categorieId" | "bienId" | "etat">; ids: string[] }>();
  for (const e of existantes) {
    const p = produites.get(e.empreinte);
    if (!p || e.manuelle) continue;
    if (p.etat === "a_classer" && e.etat === "sur") continue;
    if (e.categorieId === p.categorieId && e.bienId === p.bienId && e.etat === p.etat) continue;
    const cle = `${p.categorieId}|${p.bienId}|${p.etat}`;
    const groupe = parDestination.get(cle) ?? { set: { categorieId: p.categorieId, bienId: p.bienId, etat: p.etat }, ids: [] };
    groupe.ids.push(e.id);
    parDestination.set(cle, groupe);
  }
  let misesAJour = 0;
  for (const { set, ids } of parDestination.values()) {
    for (let i = 0; i < ids.length; i += TAILLE_LOT) {
      await tx.update(operation).set(set).where(inArray(operation.id, ids.slice(i, i + TAILLE_LOT)));
    }
    misesAJour += ids.length;
  }

  const nouvelles = [...produites.entries()].filter(([e]) => !connues.has(e)).map(([, v]) => v);
  let inserees = 0;
  for (let i = 0; i < nouvelles.length; i += TAILLE_LOT) {
    const r = await tx
      .insert(operation)
      .values(nouvelles.slice(i, i + TAILLE_LOT))
      .onConflictDoNothing({ target: operation.empreinte })
      .returning({ id: operation.id });
    inserees += r.length;
  }

  // Toutes les opérations du classeur pointent vers ce dernier import.
  await tx.update(operation).set({ importId }).where(and(eq(operation.source, "classeur"), sql`${operation.importId} <> ${importId}`));
  const dejaConnues = lignes.length - inserees;
  await tx.update(importFichier).set({ importees: inserees, dejaConnues }).where(eq(importFichier.id, importId));
  return { importId, nouvelles: inserees, dejaConnues, supprimees: aSupprimer.length, misesAJour, conservees, categoriesModifiees, biensModifies };
}

/** Opérations de relevés (source `fichier`) datées d'avant la bascule, et nombre de comptes qui les portent. */
async function relevesAvantBascule(): Promise<CompteRenduClasseur["relevesAvantBascule"]> {
  const [r] = await db
    .select({ operations: sql<number>`count(*)::int`, comptes: sql<number>`count(distinct ${operation.compteId})::int` })
    .from(operation)
    .where(and(eq(operation.source, "fichier"), lt(operation.dateOperation, BASCULE)));
  return { operations: r?.operations ?? 0, comptes: r?.comptes ?? 0 };
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Importe (ou, sans `appliquer`, simule l'import) du grand livre selon la correspondance. Lève `ErreurClasseur` pour
 * un classeur illisible, une correspondance qui donne deux natures à une même catégorie, ou, avec `appliquer`, s'il
 * reste une décision à prendre, s'il n'y a rien à importer, ou si des opérations de relevés bancaires d'avant 2024 sont
 * déjà en base (revue finale I-3 : elles seraient comptées deux fois) sans `options.malgreRelevesAvantBascule`. À blanc,
 * ce dernier constat figure dans le compte rendu (`relevesAvantBascule`).
 */
export async function importerClasseur(
  octets: Buffer,
  correspondance: Correspondance,
  appliquer: boolean,
  options: OptionsImportClasseur = {},
): Promise<CompteRenduClasseur> {
  const lecture = await lireGrandLivre(octets);
  const plan = planifier(lecture, correspondance);
  naturesDesCategories(correspondance);
  const releves = await relevesAvantBascule();
  if (!appliquer) return { ...plan.compteRendu, relevesAvantBascule: releves };

  const n = plan.compteRendu.aDecider;
  if (n > 0) {
    throw new ErreurClasseur(
      `${n === 1 ? "Il reste 1 décision à prendre" : `Il reste ${n} décisions à prendre`} dans le fichier de correspondance (« a_decider »).`,
    );
  }
  if (plan.aImporter.length === 0) throw new ErreurClasseur("Aucune ligne à importer.");
  if (releves.operations > 0 && !options.malgreRelevesAvantBascule) {
    throw new ErreurClasseur(
      `Refusé : ${pluriel(releves.operations, "opération", "opérations")} de relevés bancaires ${releves.operations > 1 ? "sont datées" : "est datée"} ` +
        `d'avant 2024, sur ${pluriel(releves.comptes, "compte", "comptes")} : le classeur compterait ces mois une seconde fois. ` +
        "Réparez d'abord le rattachement (docs/exploitation.md, « Réparer un rattachement de relevé »), ou, si ces comptes " +
        "ne sont pas dans le classeur, relancez avec --malgre-releves-avant-2024.",
    );
  }

  const sha256 = createHash("sha256").update(octets).digest("hex");
  const bilan = await db.transaction((tx) => ecrire(tx, plan, sha256, correspondance));
  // Les opérations du classeur restées à classer passent par les règles de classement (hors de la transaction
  // d'import : `appliquerRegles` ouvre la sienne et ne touche que des opérations encore « a_classer »).
  const aClasser = await db
    .select({ id: operation.id })
    .from(operation)
    .where(and(eq(operation.source, "classeur"), eq(operation.etat, "a_classer")));
  const classeesParRegles = await appliquerRegles(aClasser.map((o) => o.id));
  const totaux = Object.values(plan.compteRendu.parAnnee);
  await journaliser({
    utilisateurId: null,
    action: "comptes.import_classeur",
    cible: bilan.importId,
    details: {
      lues: plan.lues,
      importees: plan.aImporter.length,
      nouvelles: bilan.nouvelles,
      dejaConnues: bilan.dejaConnues,
      misesAJour: bilan.misesAJour,
      supprimees: bilan.supprimees,
      conservees: bilan.conservees,
      categoriesModifiees: bilan.categoriesModifiees,
      biensModifies: bilan.biensModifies,
      relevesAvantBascule: releves.operations,
      classeesParRegles,
      ecartees: plan.ecartees,
      aClasser: totaux.reduce((s, a) => s + a.aClasser, 0),
    },
  });
  const { nouvelles, misesAJour, supprimees, conservees, categoriesModifiees, biensModifies } = bilan;
  return {
    ...plan.compteRendu,
    relevesAvantBascule: releves,
    application: { nouvelles, misesAJour, supprimees, conservees, categoriesModifiees, biensModifies },
  };
}

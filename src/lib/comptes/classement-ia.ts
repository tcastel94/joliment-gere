// Classement automatique des opérations par l'IA locale (Ollama), amendement du 09/12/2026 au Bloc 2 (spec §7.3 :
// « règles déterministes d'abord, IA locale ensuite, validation humaine pour les cas incertains »).
//
// Principe : l'IA ne classe pas des opérations mais des GROUPES (libellé normalisé + sens), ceux de l'écran « À
// classer ». Sa décision devient une règle générale d'origine `ia` (voir src/lib/comptes/regles.ts), appliquée aux
// opérations du groupe, qui sont marquées `classeeParIa` : elles comptent tout de suite dans les totaux, et restent
// listées dans l'écran « Classé par l'IA » jusqu'à ce qu'un utilisateur valide ou corrige le groupe. Les prochains
// relevés réutilisent la règle sans rappeler l'IA.
//
// Garde-fous :
// - l'IA choisit une catégorie DANS LA LISTE de la base (jamais « Transfert interne », réservé aux virements
//   confirmés) et un bien dans la liste ou « aucun » ; la sortie est contrainte par un schéma JSON, puis revérifiée ;
// - elle ne voit que des libellés et un sens : aucun montant ne lui est envoyé, et elle n'en produit aucun ;
// - elle apprend du foyer (amendement du 11/12/2026) : la consigne cite, pour chaque catégorie, des libellés que le
//   foyer y a rangés (sous-catégories du classeur, règles posées à la main), et chaque ligne à classer est suivie des
//   décisions du foyer pour des libellés qui partagent un mot significatif avec elle. Ces exemples sont réservés à
//   l'IA LOCALE : ils contiennent des libellés saisis à la main (classeur) et des motifs de virements, que la décision
//   du 13/12/2026 interdit d'envoyer à Claude. `consigneIa` ne les cite donc que sur demande explicite
//   (`exemplesFoyer: true`), ce que seul l'appel à Ollama fait ;
// - une règle existante n'est jamais écrasée ; un groupe concerné par un virement entre comptes proposé est laissé à
//   l'utilisateur (le classer ferait disparaître la proposition) ;
// - réponse illisible pour un lot : chaque groupe est redemandé seul ; encore illisible : catégorie « Divers »,
//   certitude basse (le choix du 09/12/2026 est de tout classer et de signaler le doute, pas de laisser en attente) ;
//   ces replis sont comptés (`repli`), pour distinguer un « Divers » choisi par l'IA d'une réponse illisible ;
// - Ollama indisponible (`ErreurIaIndisponible`) : l'erreur remonte, rien n'est écrit pour le lot en cours.
//
// Depuis le 13/12/2026, les groupes dont le libellé est un paiement par carte ou un prélèvement peuvent être classés
// par Claude à la place d'Ollama (src/lib/comptes/classement-claude.ts, si JG_CLASSEMENT_CLAUDE=1). Ce fichier fournit
// ce que les deux moteurs partagent : la consigne, le schéma de la réponse, sa traduction en identifiants de la base,
// l'enregistrement des décisions et le bilan d'un essai à blanc.
// Aucun libellé ni montant n'est écrit dans les logs ni dans le journal d'audit (compteurs et identifiants seulement).
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { journaliser } from "@/lib/audit";
import { normaliserLibelle } from "@/lib/comptes/libelle";
import { poserRegleIa, reprendreOperationsIa, type Cible } from "@/lib/comptes/regles";
import { propositionsVirements } from "@/lib/comptes/virements";
import { db } from "@/lib/db";
import { bien, categorie, CONFIANCES_IA, operation, regleCategorisation } from "@/lib/db/schema";
import { ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";

type Sens = "entree" | "sortie";
export type Confiance = (typeof CONFIANCES_IA)[number];

/** Groupe d'opérations `a_classer` proposé à l'IA. */
export type GroupePourIa = {
  libelleNormalise: string;
  sens: Sens;
  exemple: string;
  /**
   * Vrai si une opération du groupe ne vient pas d'un relevé bancaire (ligne du classeur historique, dont le libellé a
   * été saisi à la main). Un tel groupe n'est jamais envoyé à Claude : la liste blanche suppose un libellé de banque.
   */
  horsReleve?: boolean;
};

/** Décision de l'IA pour un groupe, déjà traduite en identifiants de la base. */
export type DecisionIa = GroupePourIa & {
  categorieId: string;
  bienId: string | null;
  confiance: Confiance;
  /** Vrai si l'IA n'a donné aucune réponse lisible pour ce groupe : « Divers » a été posé par le code, pas choisi par elle. */
  repli: boolean;
  /** Vrai si la décision vient de Claude (carte ou prélèvement) et non de l'IA locale ; sert aux compteurs du journal. */
  parClaude?: boolean;
};

/** Réponse attendue de l'IA (Ollama comme Claude) pour un lot : un classement par ligne numérotée. */
export type ReponseClassements = { classements: { n: number; categorie: string; bien: string; confiance: Confiance }[] };

/**
 * Une décision déjà prise par le foyer : une ligne du classeur (son libellé est la sous-catégorie saisie à la main,
 * « Booking », « EDF »…) ou une règle posée par un utilisateur (son libellé est le motif normalisé). Sert d'exemple à
 * l'IA : c'est la façon dont CE foyer classe, plus parlante qu'un nom de catégorie seul.
 */
export type ExempleFoyer = { libelle: string; categorie: string; bien: string | null; poids: number };

/** Listes dans lesquelles l'IA choisit. */
export type ReferentielIa = {
  categories: { id: string; nom: string; nature: string }[];
  biens: { id: string; nom: string; type: string }[];
  /** Décisions du foyer (classeur et règles humaines), les plus fréquentes d'abord ; vide sur une base neuve. */
  exemples?: ExempleFoyer[];
  /** Catégorie de repli quand la réponse de l'IA est inutilisable. */
  diversId: string;
};

/** Groupes envoyés à l'IA en un appel : assez peu pour que la réponse reste courte et fiable. */
export const TAILLE_LOT_IA = 15;
/** Nom de la catégorie de repli (créée par la migration 0020, recréée ici si elle a disparu). */
export const CATEGORIE_REPLI = "Divers";
const AUCUN_BIEN = "aucun";
const DELAI_IA_MS = 120_000;
/** Délai d'un appel quand le modèle réfléchit avant de répondre (essai à blanc seulement, pour l'instant). */
const DELAI_IA_REFLEXION_MS = 600_000;

/** Réglages d'un appel à l'IA : la tâche du worker garde les valeurs par défaut, l'essai à blanc peut les changer. */
export type ReglagesIa = { reflexion?: boolean };
/** Longueur maximale d'un libellé envoyé à l'IA (les libellés bancaires réels sont bien plus courts). */
const LONGUEUR_MAX_LIBELLE = 200;

const NATURES_EN_CLAIR: Record<string, string> = {
  revenu: "revenu",
  charge: "charge d'un bien immobilier",
  travaux: "travaux",
  acquisition: "achat d'un bien immobilier",
  vie_courante: "vie courante du foyer",
  confort: "loisirs et confort",
  epargne: "épargne",
  regularisation: "remboursement ou correction",
  divers: "autre",
};

/**
 * Groupes `a_classer` que l'IA peut classer, du plus fourni au moins fourni, `limite` au plus : libellé non vide,
 * montant non nul, aucune règle générale déjà posée pour ce motif et ce sens (elle ne serait pas écrasée), et aucun
 * virement entre comptes proposé sur une de leurs opérations.
 */
export async function groupesPourIa(limite: number): Promise<GroupePourIa[]> {
  const sens = sql<Sens>`case when ${operation.montantCentimes} > 0 then 'entree' else 'sortie' end`;
  const r = regleCategorisation;
  const lignes = await db
    .select({
      libelleNormalise: operation.libelleNormalise,
      sens,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
      horsReleve: sql<boolean>`bool_or(${operation.source} <> 'fichier')`,
    })
    .from(operation)
    .where(
      and(
        eq(operation.etat, "a_classer"),
        ne(operation.libelleNormalise, ""),
        sql`${operation.montantCentimes} <> 0`,
        sql`not exists (
          select 1 from ${r}
          where ${r.motif} = ${operation.libelleNormalise}
            and ${r.compteId} is null and ${r.montantMinCentimes} is null and ${r.montantMaxCentimes} is null
            and ${r.sens} = case when ${operation.montantCentimes} > 0 then 'entree' else 'sortie' end
        )`,
      ),
    )
    .groupBy(operation.libelleNormalise, sens)
    .orderBy(sql`count(*) desc`, operation.libelleNormalise, sens);
  if (lignes.length === 0) return [];

  // Groupes touchés par un virement proposé : laissés à l'utilisateur.
  const propositions = await propositionsVirements();
  const idsVirements = propositions.flatMap((p) => [p.sortieId, p.entreeId]);
  const reserves = new Set<string>();
  for (let i = 0; i < idsVirements.length; i += 5_000) {
    const ops = await db
      .select({ libelleNormalise: operation.libelleNormalise, montantCentimes: operation.montantCentimes })
      .from(operation)
      .where(inArray(operation.id, idsVirements.slice(i, i + 5_000)));
    for (const o of ops) reserves.add(`${o.montantCentimes > 0 ? "entree" : "sortie"}|${o.libelleNormalise}`);
  }
  return lignes.filter((g) => !reserves.has(`${g.sens}|${g.libelleNormalise}`)).slice(0, limite);
}

/** Catégories (hors « transfert interne ») et biens proposés à l'IA ; crée la catégorie de repli si elle manque. */
export async function chargerReferentielIa(): Promise<ReferentielIa> {
  await db.insert(categorie).values({ nom: CATEGORIE_REPLI, nature: "divers" }).onConflictDoNothing({ target: categorie.nom });
  const categories = await db
    .select({ id: categorie.id, nom: categorie.nom, nature: categorie.nature })
    .from(categorie)
    .where(ne(categorie.nature, "transfert_interne"))
    .orderBy(categorie.nom);
  const biens = await db.select({ id: bien.id, nom: bien.nom, type: bien.type }).from(bien).orderBy(bien.nom);
  const divers = categories.find((c) => c.nom === CATEGORIE_REPLI);
  if (!divers) throw new Error("Catégorie de repli introuvable.");
  return { categories, biens, exemples: await chargerExemplesFoyer(), diversId: divers.id };
}

/** Nombre maximal d'exemples du foyer chargés (les plus fréquents) : borne la taille de la consigne. */
const EXEMPLES_MAX = 3_000;

/**
 * Décisions du foyer qui servent d'exemples à l'IA : lignes classées du classeur (regroupées par sous-catégorie,
 * catégorie et bien, pondérées par leur nombre) et règles posées par un utilisateur (jamais celles de l'IA : elle
 * n'apprend pas de ses propres devinettes). Les transferts internes en sont exclus, comme de la liste des catégories.
 */
export async function chargerExemplesFoyer(): Promise<ExempleFoyer[]> {
  const historique = await db
    .select({ libelle: sql<string>`min(${operation.libelleOrigine})`, categorie: categorie.nom, bien: bien.nom, poids: sql<number>`count(*)::int` })
    .from(operation)
    .innerJoin(categorie, eq(categorie.id, operation.categorieId))
    .leftJoin(bien, eq(bien.id, operation.bienId))
    .where(and(eq(operation.source, "classeur"), eq(operation.etat, "sur"), ne(operation.libelleNormalise, ""), ne(categorie.nature, "transfert_interne")))
    .groupBy(operation.libelleNormalise, categorie.nom, bien.nom)
    .orderBy(sql`count(*) desc`, operation.libelleNormalise)
    .limit(EXEMPLES_MAX);
  const r = regleCategorisation;
  const decisions = await db
    .select({ libelle: r.motif, categorie: categorie.nom, bien: bien.nom })
    .from(r)
    .innerJoin(categorie, eq(categorie.id, r.categorieId))
    .leftJoin(bien, eq(bien.id, r.bienId))
    .where(and(ne(r.origine, "ia"), ne(r.motif, ""), ne(categorie.nature, "transfert_interne")))
    .orderBy(r.motif)
    .limit(EXEMPLES_MAX);
  // Une règle humaine est une décision explicite et récente : elle pèse autant que dix lignes du classeur.
  return [...decisions.map((d) => ({ ...d, poids: 10 })), ...historique].sort((a, b) => b.poids - a.poids || a.libelle.localeCompare(b.libelle));
}

/**
 * Mots qui ne désignent pas un commerçant ou un organisme : type d'opération, formes juridiques, mots de liaison.
 * Ils ne servent jamais à rapprocher deux libellés.
 */
const MOTS_VIDES = new Set(
  (
    "CARTE CB PAIEMENT ACHAT PRLV PRELEVEMENT PRELEVMT SEPA VIR VIREMENT VIRT INST INSTANTANE RECU EMIS EMIT DE DU DES LA LE LES " +
    "ET EN AU AUX POUR PAR SUR AVEC REF REFERENCE MOTIF DATE ECHEANCE FACTURE NUM NO NUMERO ICS RUM MANDAT CLIENT " +
    "SAS SARL SA SASU EURL SCI SNC GMBH LTD BV INC COM WWW HTTP HTTPS FR EU EUR EUROS FRANCE PARIS RETRAIT DAB REMISE CHEQUE CHQ " +
    "AVOIR REMBOURSEMENT REMB FRAIS DIVERS AUTRE AUTRES MONSIEUR MADAME MME MR M"
  ).split(" "),
);

/** Mots significatifs d'un libellé (normalisé : majuscules, sans accent ni chiffre), 3 lettres au moins. */
export function motsSignificatifs(libelle: string): string[] {
  return [...new Set(normaliserLibelle(libelle).split(" ").filter((m) => m.length >= 3 && !MOTS_VIDES.has(m)))];
}

/** Exemples du foyer montrés au plus par catégorie dans la consigne, et longueur maximale de chacun. */
const EXEMPLES_PAR_CATEGORIE = 8;
const LONGUEUR_MAX_EXEMPLE = 40;
/** Décisions proches montrées au plus sous chaque ligne à classer. */
const PROCHES_PAR_LIGNE = 3;
/** Un mot présent dans plus d'exemples que cela est trop courant pour rapprocher deux libellés (ville, banque…). */
const FREQUENCE_MAX_MOT = 25;

const court = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, LONGUEUR_MAX_EXEMPLE);

/**
 * Décisions du foyer proches d'un libellé : celles qui partagent avec lui un mot significatif et assez rare
 * (« BOOKING » rapproche « PRLV SEPA Booking.com B.V. » de la sous-catégorie « Booking » du classeur). Les plus
 * proches d'abord (le plus de mots communs, puis le plus de poids), `PROCHES_PAR_LIGNE` au plus, une par catégorie
 * et bien. Ce n'est qu'une indication donnée à l'IA : aucune décision n'est prise sur cette seule base.
 */
export function decisionsProches(libelle: string, exemples: ExempleFoyer[], index = indexerExemples(exemples)): ExempleFoyer[] {
  const scores = new Map<ExempleFoyer, number>();
  for (const mot of motsSignificatifs(libelle)) {
    const avecCeMot = index.get(mot);
    if (!avecCeMot || avecCeMot.length > FREQUENCE_MAX_MOT) continue;
    for (const e of avecCeMot) scores.set(e, (scores.get(e) ?? 0) + 1);
  }
  const vus = new Set<string>();
  const proches: ExempleFoyer[] = [];
  for (const [e] of [...scores].sort((a, b) => b[1] - a[1] || b[0].poids - a[0].poids || a[0].libelle.localeCompare(b[0].libelle))) {
    const cle = `${e.categorie}|${e.bien ?? ""}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    proches.push(e);
    if (proches.length === PROCHES_PAR_LIGNE) break;
  }
  return proches;
}

/** Index mot significatif → exemples qui le contiennent (construit une fois par lot). */
export function indexerExemples(exemples: ExempleFoyer[]): Map<string, ExempleFoyer[]> {
  const index = new Map<string, ExempleFoyer[]>();
  for (const e of exemples) {
    for (const mot of motsSignificatifs(e.libelle)) {
      const liste = index.get(mot) ?? [];
      liste.push(e);
      index.set(mot, liste);
    }
  }
  return index;
}

/** Paragraphe de la consigne qui explique les exemples du foyer ; absent quand ils ne sont pas cités. */
const CONSIGNE_EXEMPLES = `Les exemples cités après une catégorie, et les « décisions du foyer pour des libellés proches » données sous une ligne, viennent de ce foyer lui-même : ce sont les meilleures indications. Si un libellé désigne le même commerçant ou organisme qu'une décision du foyer, reprends sa catégorie et son bien, confiance "haute". Entre deux catégories voisines, préfère celle où le foyer range déjà ce genre d'opération.

`;

/**
 * Consigne donnée à l'IA : le foyer, les listes permises et la façon de répondre. C'est la consigne commune aux deux
 * moteurs. Les exemples du foyer n'y figurent que si `exemplesFoyer` vaut `true` : par défaut, rien de ce que le foyer
 * a classé lui-même n'est cité, pour qu'un nouvel appelant (Claude aujourd'hui) ne puisse pas les faire sortir du
 * réseau local par simple oubli.
 */
export function consigneIa(ref: ReferentielIa, opts: { exemplesFoyer?: boolean } = {}): string {
  const avecExemples = opts.exemplesFoyer === true;
  // Pour chaque catégorie, les libellés que le foyer y a lui-même rangés (les plus fréquents d'abord).
  const exemplesDe = new Map<string, string[]>();
  for (const e of avecExemples ? (ref.exemples ?? []) : []) {
    const liste = exemplesDe.get(e.categorie) ?? [];
    const texte = court(e.libelle);
    if (liste.length < EXEMPLES_PAR_CATEGORIE && texte !== "" && !liste.includes(texte)) liste.push(texte);
    exemplesDe.set(e.categorie, liste);
  }
  const categories = ref.categories
    .map((c) => {
      const exemples = exemplesDe.get(c.nom);
      return `- ${c.nom} (${NATURES_EN_CLAIR[c.nature] ?? "autre"})${exemples?.length ? ` ; ce foyer y range par exemple : ${exemples.join(", ")}` : ""}`;
    })
    .join("\n");
  const biens = ref.biens.map((b) => `- ${b.nom} (${b.type === "residence_principale" ? "résidence principale du foyer" : "bien loué"})`).join("\n");
  return `Tu classes les opérations bancaires d'un foyer français (un couple avec enfant) qui possède sa résidence principale et plusieurs biens loués.
Pour chaque ligne numérotée, on te donne le sens (« sortie » = dépense, « entrée » = recette) et le libellé bancaire. Réponds uniquement par un objet JSON : {"classements": [{"n": numéro de la ligne, "categorie": ..., "bien": ..., "confiance": ...}]}, avec exactement un classement par ligne.

"categorie" : exactement l'un de ces noms, celui qui convient le mieux :
${categories}

"bien" : exactement l'un de ces noms, ou "${AUCUN_BIEN}" :
${biens}
Ne choisis un bien que si le libellé le désigne clairement (son nom ou sa ville y figure). Dans le doute, réponds "${AUCUN_BIEN}" : ne répartis jamais au hasard. Exception : si un bien de la liste porte « non réparti » dans son nom, utilise-le pour un revenu ou une charge de location (plateforme de réservation, agence, syndic) dont le libellé ne désigne aucun bien précis.

${avecExemples ? CONSIGNE_EXEMPLES : ""}"confiance" : "haute" si le libellé ne laisse aucun doute (enseigne ou organisme connu), "moyenne" si c'est probable, "basse" si tu devines (libellé obscur, nom de personne, virement sans motif).
Un virement sans motif clair, un chèque ou un libellé incompréhensible : catégorie "${CATEGORIE_REPLI}", confiance "basse".`;
}

const ligne = (g: GroupePourIa, n: number) =>
  `${n}. [${g.sens === "entree" ? "entrée" : "sortie"}] ${g.exemple.replace(/\s+/g, " ").trim().slice(0, LONGUEUR_MAX_LIBELLE)}`;

/** Ligne à classer, suivie (en retrait) des décisions du foyer pour des libellés proches, s'il y en a. */
function ligneAvecProches(g: GroupePourIa, n: number, exemples: ExempleFoyer[], index: Map<string, ExempleFoyer[]>): string {
  const proches = decisionsProches(g.exemple, exemples, index);
  if (proches.length === 0) return ligne(g, n);
  const decisions = proches.map((e) => `« ${court(e.libelle)} » → ${e.categorie}${e.bien ? `, bien ${e.bien}` : ""}`).join(" ; ");
  return `${ligne(g, n)}\n   décisions du foyer pour des libellés proches : ${decisions}`;
}

/**
 * Message d'un lot : une ligne numérotée par groupe, avec son sens et un libellé. `libelle` choisit ce qui est montré
 * du groupe : le libellé d'origine pour l'IA locale (défaut), le libellé normalisé (sans chiffres) pour Claude.
 */
export function messageLot(lot: GroupePourIa[], libelle: (g: GroupePourIa) => string = (g) => g.exemple): string {
  return `Opérations à classer :\n${lot.map((g, i) => ligne({ ...g, exemple: libelle(g) }, i + 1)).join("\n")}`;
}

/** Schéma de la réponse d'un lot : catégorie et bien pris dans les listes de la base, certitude parmi les trois permises. */
export function schemaClassements(ref: ReferentielIa): z.ZodType<ReponseClassements> {
  const nomsCategories = ref.categories.map((c) => c.nom) as [string, ...string[]];
  const nomsBiens = [AUCUN_BIEN, ...ref.biens.map((b) => b.nom)] as [string, ...string[]];
  return z.object({
    classements: z.array(
      z.object({ n: z.number().int(), categorie: z.enum(nomsCategories), bien: z.enum(nomsBiens), confiance: z.enum(CONFIANCES_IA) }),
    ),
  });
}

/**
 * Traduit la réponse d'un lot en décisions (identifiants de la base), dans l'ordre du lot. Lève
 * `ErreurIaReponseInvalide` si une ligne du lot n'a pas de classement ou si sa catégorie n'est pas dans la liste.
 */
export function traduireClassements(reponse: ReponseClassements, lot: GroupePourIa[], ref: ReferentielIa): DecisionIa[] {
  const parNumero = new Map(reponse.classements.map((c) => [c.n, c]));
  return lot.map((g, i) => {
    const c = parNumero.get(i + 1);
    const cat = c ? ref.categories.find((x) => x.nom === c.categorie) : undefined;
    if (!c || !cat) throw new ErreurIaReponseInvalide("La réponse de l'IA ne couvre pas tout le lot.");
    const b = c.bien === AUCUN_BIEN ? null : (ref.biens.find((x) => x.nom === c.bien) ?? null);
    return { ...g, categorieId: cat.id, bienId: b?.id ?? null, confiance: c.confiance, repli: false };
  });
}

/**
 * Demande à l'IA locale le classement d'un lot, exemples du foyer compris (consigne et décisions proches sous chaque
 * ligne : tout reste sur le réseau local) ; lève `ErreurIaReponseInvalide` si la réponse ne couvre pas tout le lot.
 */
async function demander(ia: ClientIa, lot: GroupePourIa[], ref: ReferentielIa, signal?: AbortSignal, reglages: ReglagesIa = {}): Promise<DecisionIa[]> {
  const exemples = ref.exemples ?? [];
  const index = indexerExemples(exemples);
  const reponse = await ia.discuterJson({
    systeme: consigneIa(ref, { exemplesFoyer: true }),
    utilisateur: `Opérations à classer :\n${lot.map((g, i) => ligneAvecProches(g, i + 1, exemples, index)).join("\n")}`,
    schema: schemaClassements(ref),
    signal,
    delaiMs: reglages.reflexion ? DELAI_IA_REFLEXION_MS : DELAI_IA_MS,
    reflexion: reglages.reflexion === true,
  });
  return traduireClassements(reponse, lot, ref);
}

/**
 * Décisions de l'IA pour un lot de groupes (`TAILLE_LOT_IA` au plus). Réponse illisible pour le lot : chaque groupe
 * est redemandé seul ; encore illisible : repli sur « Divers », certitude basse. `ErreurIaIndisponible` remonte.
 */
export async function deciderLot(ia: ClientIa, lot: GroupePourIa[], ref: ReferentielIa, signal?: AbortSignal, reglages: ReglagesIa = {}): Promise<DecisionIa[]> {
  if (lot.length === 0) return [];
  try {
    return await demander(ia, lot, ref, signal, reglages);
  } catch (e) {
    if (!(e instanceof ErreurIaReponseInvalide)) throw e;
  }
  const decisions: DecisionIa[] = [];
  for (const g of lot) {
    signal?.throwIfAborted();
    try {
      decisions.push(...(await demander(ia, [g], ref, signal, reglages)));
    } catch (e) {
      if (!(e instanceof ErreurIaReponseInvalide)) throw e;
      decisions.push({ ...g, categorieId: ref.diversId, bienId: null, confiance: "basse", repli: true });
    }
  }
  return decisions;
}

/**
 * Enregistre les décisions d'un lot en une transaction : une règle d'origine `ia` par groupe, appliquée aux opérations
 * encore `a_classer`. Un groupe classé entre-temps par un utilisateur n'est pas touché. Renvoie le nombre de groupes
 * réellement classés, le nombre d'opérations classées, et parmi ces groupes ceux rangés en « Divers » faute de réponse
 * lisible (`replis`) et ceux classés par Claude (`parClaude`).
 */
export async function enregistrerDecisions(decisions: DecisionIa[]): Promise<{ groupes: number; operations: number; replis: number; parClaude: number }> {
  return db.transaction(async (tx) => {
    let groupes = 0;
    let operations = 0;
    let replis = 0;
    let parClaude = 0;
    for (const d of decisions) {
      const classees = await poserRegleIa(tx, { motif: d.libelleNormalise, sens: d.sens, categorieId: d.categorieId, bienId: d.bienId, confiance: d.confiance });
      if (classees > 0) {
        groupes += 1;
        if (d.repli) replis += 1;
        if (d.parClaude) parClaude += 1;
      }
      operations += classees;
    }
    return { groupes, operations, replis, parClaude };
  });
}

/** Groupe classé par l'IA et pas encore relu (écran « Classé par l'IA »). */
export type GroupeClasseParIa = {
  regleId: string;
  sens: Sens;
  confiance: Confiance;
  categorieId: string;
  bienId: string | null;
  nombre: number;
  totalCentimes: number;
  premier: Date;
  dernier: Date;
  /** Un libellé d'origine du groupe, pour que l'utilisateur reconnaisse la ligne. */
  exemple: string;
};

const sensOperation = sql`case when ${operation.montantCentimes} > 0 then 'entree' else 'sortie' end`;
/** Opérations encore marquées « classée par l'IA » qui relèvent de la règle jointe (même libellé, même sens). */
const releveDeLaRegle = and(
  eq(operation.classeeParIa, true),
  eq(operation.libelleNormalise, regleCategorisation.motif),
  sql`${regleCategorisation.sens} = ${sensOperation}`,
);

/** Bilan d'un essai à blanc : des compteurs et des noms de catégories seulement (jamais un libellé ni un montant). */
export type BilanEssaiIa = {
  /** Groupes rejoués. */
  groupes: number;
  /** Groupes pour lesquels l'IA redonne la même catégorie et le même bien qu'en base. */
  inchanges: number;
  /** Groupes sans réponse lisible de l'IA (« Divers » posé par le code). */
  replis: number;
  /** Ce que l'IA répond aujourd'hui, par catégorie. */
  parCategorie: { categorie: string; haute: number; moyenne: number; basse: number }[];
  /** Groupes qui changeraient de catégorie : de celle en base vers celle de l'essai. */
  deplacements: { de: string; vers: string; groupes: number }[];
  /**
   * Groupes pour lesquels au moins une décision du foyer proche a été donnée à l'IA. Absent quand le moteur de
   * l'essai ne reçoit pas les exemples du foyer (Claude), comme `diversParType`.
   */
  avecProches?: number;
  /**
   * Groupes rangés en « Divers » par l'essai, par type d'opération (carte, prélèvement, virement…), selon qu'une
   * décision proche du foyer était donnée ou non : dit si l'IA ignore des exemples, ou s'il n'y en avait aucun.
   */
  diversParType?: { type: string; avecProches: number; sansProches: number }[];
};


/** Type d'opération d'après le premier mot du libellé : seulement pour les compteurs de l'essai à blanc. */
export function typeOperation(libelle: string): string {
  const premier = normaliserLibelle(libelle).split(" ")[0] ?? "";
  if (["CARTE", "CB", "PAIEMENT", "ACHAT"].includes(premier)) return "carte";
  if (["PRLV", "PRELEVEMENT", "PRELEVMT", "ECHEANCE"].includes(premier)) return "prélèvement";
  if (["VIR", "VIREMENT", "VIRT", "VRT"].includes(premier)) return "virement";
  if (["CHEQUE", "CHQ", "REMISE"].includes(premier)) return "chèque";
  if (["RETRAIT", "DAB"].includes(premier)) return "retrait";
  return "autre";
}

/** Réglages communs aux essais à blanc (IA locale ou Claude). */
export type OptionsEssai = {
  /** Nombre de groupes rejoués au plus (les plus fournis d'abord). */
  limite?: number;
  signal?: AbortSignal;
  /** Appelé avant chaque lot (le script y attend que l'assistant soit libre). */
  avantAppel?: () => Promise<void>;
  /** Groupes par appel. */
  tailleLot?: number;
};

/**
 * Cœur d'un essai à blanc, commun aux deux moteurs : relit les groupes classés par l'IA et pas encore relus (règles
 * d'origine `ia`, les plus fournis d'abord), ne garde que ceux que `garder` accepte, puis `limite` au plus, les fait
 * décider par `decider` lot par lot, et compare avec ce qui est en base. N'ÉCRIT RIEN. `exemplesFoyer` dit si
 * `decider` donne les exemples du foyer à son moteur : les compteurs « décision proche » ne sont tenus que dans ce cas.
 */
export async function rejouerEssai(
  decider: (lot: GroupePourIa[], ref: ReferentielIa) => Promise<DecisionIa[]>,
  opts: OptionsEssai & { tailleLot: number; garder?: (g: GroupePourIa) => boolean; exemplesFoyer?: boolean },
): Promise<BilanEssaiIa> {
  const r = regleCategorisation;
  const toutes = await db
    .select({
      libelleNormalise: r.motif,
      sens: sql<Sens>`${r.sens}`,
      categorieId: r.categorieId,
      bienId: r.bienId,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
      horsReleve: sql<boolean>`bool_or(${operation.source} <> 'fichier')`,
    })
    .from(r)
    .innerJoin(operation, releveDeLaRegle)
    .where(eq(r.origine, "ia"))
    .groupBy(r.id)
    .orderBy(sql`count(*) desc`, r.motif, r.sens);
  const garder = opts.garder;
  const lignes = (garder ? toutes.filter((l) => garder(l)) : toutes).slice(0, opts.limite ?? 100_000);
  const ref = await chargerReferentielIa();
  const nom = new Map(ref.categories.map((c) => [c.id, c.nom]));
  const nomDe = (id: string | null) => (id ? (nom.get(id) ?? "(catégorie hors liste)") : "(sans catégorie)");

  const avecExemples = opts.exemplesFoyer === true;
  const bilan: BilanEssaiIa = { groupes: 0, inchanges: 0, replis: 0, parCategorie: [], deplacements: [], ...(avecExemples ? { avecProches: 0, diversParType: [] } : {}) };
  const index = indexerExemples(avecExemples ? (ref.exemples ?? []) : []);
  const diversParType = new Map<string, { type: string; avecProches: number; sansProches: number }>();
  const parCategorie = new Map<string, { haute: number; moyenne: number; basse: number }>();
  const deplacements = new Map<string, { de: string; vers: string; groupes: number }>();
  for (let i = 0; i < lignes.length; i += opts.tailleLot) {
    opts.signal?.throwIfAborted();
    const lot = lignes.slice(i, i + opts.tailleLot);
    await opts.avantAppel?.();
    const groupes = lot.map((l) => ({ libelleNormalise: l.libelleNormalise, sens: l.sens, exemple: l.exemple, horsReleve: l.horsReleve }));
    const decisions = await decider(groupes, ref);
    decisions.forEach((d, j) => {
      const avant = lot[j]!;
      bilan.groupes += 1;
      if (d.repli) bilan.replis += 1;
      const aDesProches = avecExemples && decisionsProches(d.exemple, ref.exemples ?? [], index).length > 0;
      if (aDesProches) bilan.avecProches = (bilan.avecProches ?? 0) + 1;
      if (avecExemples && d.categorieId === ref.diversId) {
        const type = typeOperation(d.exemple);
        const c = diversParType.get(type) ?? { type, avecProches: 0, sansProches: 0 };
        if (aDesProches) c.avecProches += 1;
        else c.sansProches += 1;
        diversParType.set(type, c);
      }
      const vers = nomDe(d.categorieId);
      const compteur = parCategorie.get(vers) ?? { haute: 0, moyenne: 0, basse: 0 };
      compteur[d.confiance] += 1;
      parCategorie.set(vers, compteur);
      if (avant.categorieId === d.categorieId) {
        if (avant.bienId === d.bienId) bilan.inchanges += 1;
        return;
      }
      const de = nomDe(avant.categorieId);
      const cle = `${de}\u0000${vers}`;
      const dep = deplacements.get(cle) ?? { de, vers, groupes: 0 };
      dep.groupes += 1;
      deplacements.set(cle, dep);
    });
  }
  const total = (c: { haute: number; moyenne: number; basse: number }) => c.haute + c.moyenne + c.basse;
  bilan.parCategorie = [...parCategorie].map(([categorie, c]) => ({ categorie, ...c })).sort((a, b) => total(b) - total(a) || a.categorie.localeCompare(b.categorie));
  if (avecExemples) bilan.diversParType = [...diversParType.values()].sort((a, b) => b.avecProches + b.sansProches - (a.avecProches + a.sansProches) || a.type.localeCompare(b.type));
  bilan.deplacements = [...deplacements.values()].sort((a, b) => b.groupes - a.groupes || a.de.localeCompare(b.de) || a.vers.localeCompare(b.vers));
  return bilan;
}

/**
 * Essai à blanc de la consigne avec l'IA locale : redemande à Ollama les groupes qu'elle a déjà classés et qui ne sont
 * pas encore relus, compare avec ce qui est en base et N'ÉCRIT RIEN. Sert à mesurer l'effet d'un changement de consigne
 * ou de modèle avant de reclasser pour de bon. `tailleLot` et `reflexion` servent à comparer d'autres réglages que
 * ceux de la tâche (lots de 15, sans réflexion). Pour l'essai avec Claude : `essayerClassementClaude`.
 */
export async function essayerClassementIa(ia: ClientIa, opts: OptionsEssai & { reflexion?: boolean } = {}): Promise<BilanEssaiIa> {
  return rejouerEssai((lot, ref) => deciderLot(ia, lot, ref, opts.signal, { reflexion: opts.reflexion }), { ...opts, tailleLot: opts.tailleLot ?? TAILLE_LOT_IA, exemplesFoyer: true });
}

/** Ordre de la liste de relecture : par certitude (les moins sûrs d'abord), ou par nombre d'opérations. */
export const TRIS_GROUPES_IA = ["certitude", "volume"] as const;
export type TriGroupesIa = (typeof TRIS_GROUPES_IA)[number];

/**
 * Groupes classés par l'IA à relire. `certitude` (défaut) : les moins sûrs d'abord, puis les plus fournis.
 * `volume` : les plus fournis d'abord, toutes certitudes confondues (à nombre égal, les moins sûrs d'abord), pour
 * relire en premier ce qui pèse le plus dans les totaux.
 */
export async function groupesClassesParIa(tri: TriGroupesIa = "certitude"): Promise<GroupeClasseParIa[]> {
  const parCertitude = sql`case ${regleCategorisation.confiance} when 'basse' then 0 when 'moyenne' then 1 else 2 end`;
  const parVolume = sql`count(*) desc`;
  const r = regleCategorisation;
  const lignes = await db
    .select({
      regleId: r.id,
      sens: r.sens,
      confiance: r.confiance,
      categorieId: r.categorieId,
      bienId: r.bienId,
      nombre: sql<number>`count(*)::int`,
      totalCentimes: sql<string>`sum(${operation.montantCentimes})::bigint`,
      premier: sql<Date>`min(${operation.dateOperation})`,
      dernier: sql<Date>`max(${operation.dateOperation})`,
      exemple: sql<string>`min(${operation.libelleOrigine})`,
    })
    .from(r)
    .innerJoin(operation, releveDeLaRegle)
    .where(eq(r.origine, "ia"))
    .groupBy(r.id)
    .orderBy(...(tri === "volume" ? [parVolume, parCertitude] : [parCertitude, parVolume]), r.motif, r.sens);
  return lignes.map((l) => {
    const totalCentimes = Number(l.totalCentimes);
    if (!Number.isSafeInteger(totalCentimes)) throw new Error("Total d'un groupe hors des entiers sûrs.");
    return {
      ...l,
      sens: l.sens as Sens,
      confiance: l.confiance ?? "basse",
      totalCentimes,
      premier: new Date(l.premier),
      dernier: new Date(l.dernier),
    };
  });
}

/** Nombre d'opérations classées par l'IA et pas encore relues (lien de l'écran Comptes). */
export async function nombreARelire(): Promise<number> {
  const [l] = await db.select({ n: sql<number>`count(*)::int` }).from(operation).where(eq(operation.classeeParIa, true));
  return l?.n ?? 0;
}

type TxIa = Parameters<typeof reprendreOperationsIa>[0];

/** Valide (sans `cible`) ou corrige (avec `cible`) une règle de l'IA dans la transaction ; renvoie les opérations reprises, ou null. */
async function reprendreRegle(tx: TxIa, regleId: string, cible: Cible | null): Promise<number | null> {
  const r = regleCategorisation;
  const [regle] = await tx.select().from(r).where(and(eq(r.id, regleId), eq(r.origine, "ia"))).for("update");
  if (!regle || regle.sens === null) return null;
  const choisie: Cible = cible ?? { categorieId: regle.categorieId, bienId: regle.bienId };
  const corrigee = choisie.categorieId !== regle.categorieId || choisie.bienId !== regle.bienId;
  await tx
    .update(r)
    .set({ categorieId: choisie.categorieId, bienId: choisie.bienId, origine: corrigee ? "correction" : "classement", confiance: null })
    .where(eq(r.id, regleId));
  return reprendreOperationsIa(tx, regle.motif, regle.sens, choisie);
}

/**
 * Relecture d'un groupe classé par l'IA : la règle devient celle de l'utilisateur (validée telle quelle, ou corrigée
 * avec `cible`) et ses opérations ne sont plus « à relire ». Renvoie le nombre d'opérations concernées ; null si la
 * règle n'existe plus ou n'est plus une règle de l'IA (déjà relue).
 */
export async function relireGroupeIa(regleId: string, cible: Cible | null, utilisateurId: string): Promise<number | null> {
  const operations = await db.transaction((tx) => reprendreRegle(tx, regleId, cible));
  if (operations === null) return null;
  await journaliser({
    utilisateurId,
    action: "comptes.classement",
    cible: cible?.categorieId ?? regleId,
    details: { operations, reglesCreees: 0, reglesMisesAJour: 1, relectureIa: true },
  });
  return operations;
}

/** Valide d'un geste tous les groupes que l'IA a classés avec une certitude haute. Renvoie groupes et opérations validés. */
export async function validerGroupesSurs(utilisateurId: string): Promise<{ groupes: number; operations: number }> {
  const r = regleCategorisation;
  const resultat = await db.transaction(async (tx) => {
    const regles = await tx.select({ id: r.id }).from(r).where(and(eq(r.origine, "ia"), eq(r.confiance, "haute")));
    let groupes = 0;
    let operations = 0;
    for (const { id } of regles) {
      const n = await reprendreRegle(tx, id, null);
      if (n === null) continue;
      groupes += 1;
      operations += n;
    }
    return { groupes, operations };
  });
  if (resultat.groupes > 0) {
    await journaliser({
      utilisateurId,
      action: "comptes.classement",
      details: { operations: resultat.operations, reglesCreees: 0, reglesMisesAJour: resultat.groupes, relectureIa: true },
    });
  }
  return resultat;
}

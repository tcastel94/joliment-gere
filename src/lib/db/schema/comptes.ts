// Comptes bancaires, biens, catégories, imports, opérations et règles de catégorisation (Bloc 2a).
// Montants en centimes entiers signés (négatif = sortie) ; toutes les dates en timestamptz.
// Dépendance circulaire avec credits.ts (`operation.creditId`, `credit.bienId`) : la référence vers `credit`
// est paresseuse (`(): AnyPgColumn => credit.id`), donc sans effet à l'import.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { utilisateur } from "./utilisateurs";
import { credit } from "./credits";

/** Bascule classeur → OFX : minuit le 1er janvier 2024, heure de Paris (= 23 h UTC la veille). */
export const BASCULE = new Date("2023-12-31T23:00:00.000Z");

export const TITULAIRES_COMPTE = ["commun", "jeff", "morgane"] as const;
export const TYPES_COMPTE = ["courant", "epargne"] as const;
export const TYPES_BIEN = ["residence_principale", "locatif"] as const;
export const NATURES = [
  "revenu",
  "charge",
  "travaux",
  "acquisition",
  "vie_courante",
  "confort",
  "epargne",
  "transfert_interne",
  "regularisation",
  "divers",
] as const;
export const TYPES_IMPORT = ["ofx", "classeur"] as const;
export const TYPES_SOLDE = ["comptable", "disponible"] as const;
/** `echec` : écart refusé (rien d'importé) ; `ecart_accepte` : importé malgré l'écart, sur confirmation explicite. */
export const CONTROLES_IMPORT = ["ok", "premier_import", "non_controle", "echec", "ecart_accepte"] as const;
export const PRECISIONS_DATE = ["jour", "mois"] as const;
export const ETATS_OPERATION = ["sur", "a_classer"] as const;
export const SOURCES_OPERATION = ["classeur", "fichier"] as const;
export const SENS_REGLE = ["entree", "sortie"] as const;
/** `ia` : règle posée par le classement automatique (IA locale), tant qu'un utilisateur ne l'a ni validée ni corrigée. */
export const ORIGINES_REGLE = ["classement", "correction", "ia"] as const;
/** Certitude annoncée par l'IA pour un classement automatique. */
export const CONFIANCES_IA = ["haute", "moyenne", "basse"] as const;

export const compteBancaire = pgTable("compte_bancaire", {
  id: uuid("id").primaryKey().defaultRandom(),
  banque: text("banque").notNull(),
  libelle: text("libelle").notNull(),
  titulaire: text("titulaire", { enum: TITULAIRES_COMPTE }).notNull(),
  type: text("type", { enum: TYPES_COMPTE }).notNull(),
  /** `"<BANKID>:<ACCTID>"` lu dans le fichier OFX ; null tant que le compte n'a pas été rattaché. */
  identifiantOfx: text("identifiant_ofx").unique(),
  suiviDepuis: timestamp("suivi_depuis", { withTimezone: true }).notNull(),
  closAt: timestamp("clos_at", { withTimezone: true }),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bien = pgTable("bien", {
  id: uuid("id").primaryKey().defaultRandom(),
  nom: text("nom").notNull().unique(),
  type: text("type", { enum: TYPES_BIEN }).notNull(),
});

export const categorie = pgTable("categorie", {
  id: uuid("id").primaryKey().defaultRandom(),
  nom: text("nom").notNull().unique(),
  nature: text("nature", { enum: NATURES }).notNull(),
  natureFiscale: text("nature_fiscale"),
});

export const importFichier = pgTable("import_fichier", {
  id: uuid("id").primaryKey().defaultRandom(),
  sha256: text("sha256").notNull().unique(),
  type: text("type", { enum: TYPES_IMPORT }).notNull(),
  compteId: uuid("compte_id").references(() => compteBancaire.id),
  debutAt: timestamp("debut_at", { withTimezone: true }).notNull(),
  finAt: timestamp("fin_at", { withTimezone: true }).notNull(),
  lues: integer("lues").notNull(),
  importees: integer("importees").notNull(),
  dejaConnues: integer("deja_connues").notNull(),
  ecartees: integer("ecartees").notNull(),
  soldeFinCentimes: integer("solde_fin_centimes"),
  soldeFinAt: timestamp("solde_fin_at", { withTimezone: true }),
  typeSolde: text("type_solde", { enum: TYPES_SOLDE }),
  controle: text("controle", { enum: CONTROLES_IMPORT }).notNull(),
  /** Écart du contrôle des soldes (`echec`, `ecart_accepte`), signé : solde annoncé − solde attendu. */
  ecartCentimes: integer("ecart_centimes"),
  utilisateurId: uuid("utilisateur_id").references(() => utilisateur.id),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
});

export const operation = pgTable(
  "operation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    compteId: uuid("compte_id")
      .notNull()
      .references(() => compteBancaire.id),
    dateOperation: timestamp("date_operation", { withTimezone: true }).notNull(),
    precisionDate: text("precision_date", { enum: PRECISIONS_DATE }).notNull(),
    montantCentimes: integer("montant_centimes").notNull(),
    libelleOrigine: text("libelle_origine").notNull(),
    libelleNormalise: text("libelle_normalise").notNull(),
    categorieId: uuid("categorie_id").references(() => categorie.id),
    bienId: uuid("bien_id").references(() => bien.id),
    creditId: uuid("credit_id").references((): AnyPgColumn => credit.id),
    etat: text("etat", { enum: ETATS_OPERATION }).notNull(),
    classeeManuellement: boolean("classee_manuellement").notNull().default(false),
    /** Classée par une règle d'origine `ia`, pas encore relue ; remise à faux par une validation ou une correction. */
    classeeParIa: boolean("classee_par_ia").notNull().default(false),
    source: text("source", { enum: SOURCES_OPERATION }).notNull(),
    importId: uuid("import_id")
      .notNull()
      .references(() => importFichier.id),
    /** Empreinte unique de l'opération : garantit qu'une même ligne n'est jamais importée deux fois. */
    empreinte: text("empreinte").notNull().unique(),
    identifiantBancaire: text("identifiant_bancaire"),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("operation_compte_date_idx").on(t.compteId, t.dateOperation),
    index("operation_etat_libelle_idx").on(t.etat, t.libelleNormalise),
    // Écran « Classé par l'IA » : seules les opérations à relire sont indexées.
    index("operation_classee_par_ia_idx").on(t.libelleNormalise).where(sql`${t.classeeParIa}`),
  ],
);

export const regleCategorisation = pgTable(
  "regle_categorisation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Libellé normalisé de l'opération, jamais vide : la règle s'applique aux libellés normalisés ÉGAUX à ce motif. */
    motif: text("motif").notNull(),
    /** Conditions facultatives (null = toutes) : compte, sens, fourchette de montant (valeur absolue, bornes incluses). */
    compteId: uuid("compte_id").references(() => compteBancaire.id),
    sens: text("sens", { enum: SENS_REGLE }),
    montantMinCentimes: integer("montant_min_centimes"),
    montantMaxCentimes: integer("montant_max_centimes"),
    categorieId: uuid("categorie_id")
      .notNull()
      .references(() => categorie.id),
    bienId: uuid("bien_id").references(() => bien.id),
    creditId: uuid("credit_id").references((): AnyPgColumn => credit.id),
    origine: text("origine", { enum: ORIGINES_REGLE }).notNull(),
    /** Certitude de l'IA, seulement pour une règle d'origine `ia`. */
    confiance: text("confiance", { enum: CONFIANCES_IA }),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Identité d'une règle : une seule règle par (motif, compte, sens, fourchette), conditions absentes comprises
    // (`NULLS NOT DISTINCT` : deux « tous les comptes » sont la même condition). Cible d'`ON CONFLICT` de `poserRegle`.
    unique("regle_categorisation_identite")
      .on(t.motif, t.compteId, t.sens, t.montantMinCentimes, t.montantMaxCentimes)
      .nullsNotDistinct(),
    // Un motif vide correspondrait à toutes les opérations sans libellé : jamais de règle sur un libellé vide.
    check("regle_categorisation_motif_non_vide", sql`${t.motif} <> ''`),
  ],
);

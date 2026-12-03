// Mails relevés dans la boîte du foyer (lecture seule), leurs pièces jointes et le curseur de reprise IMAP.
// Les mails sont dédoublonnés sur X-GM-MSGID (`gm_msgid`) : un même mail présent sous plusieurs libellés n'est stocké qu'une fois.
import { sql } from "drizzle-orm";
import { utilisateur } from "./utilisateurs";
import { bigint, boolean, check, customType, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/** Colonne bytea lue et écrite sous forme de Buffer. */
const octets = customType<{ data: Buffer }>({
  dataType: () => "bytea",
});

export const STATUTS_MAIL = ["a_classer", "foyer", "ecarte", "a_verifier", "erreur"] as const;
export const AUTEURS_STATUT_MAIL = ["regle", "ia", "humain"] as const;
export const TYPES_REGLE_TRI = ["expediteur", "domaine"] as const;
export const DECISIONS_REGLE_TRI = ["foyer", "ecarte"] as const;
export const STATUTS_PIECE_JOINTE = ["en_attente_tri", "a_envoyer", "envoyee", "ignoree", "non_pris_en_charge"] as const;

export const mail = pgTable("mail", {
  id: uuid("id").primaryKey().defaultRandom(),
  gmMsgid: text("gm_msgid").notNull().unique(),
  uid: integer("uid").notNull(),
  filId: text("fil_id").notNull(),
  libelles: text("libelles").array().notNull().default(sql`'{}'::text[]`),
  expediteur: text("expediteur").notNull().default(""),
  destinataires: text("destinataires").array().notNull().default(sql`'{}'::text[]`),
  objet: text("objet").notNull().default(""),
  dateMail: timestamp("date_mail", { withTimezone: true }),
  texte: text("texte").notNull().default(""),
  entetes: jsonb("entetes").$type<{ listUnsubscribe: boolean; precedence: string | null }>(),
  statut: text("statut", { enum: STATUTS_MAIL }).notNull().default("a_classer"),
  statutPar: text("statut_par", { enum: AUTEURS_STATUT_MAIL }),
  erreur: text("erreur"),
  /** Essais de tri automatique échoués (3 → « à vérifier »). */
  essaisTri: integer("essais_tri").notNull().default(0),
  indexeAt: timestamp("indexe_at", { withTimezone: true }),
  /** Essais d'indexation échoués (3 → `erreur_index` posée, le mail n'est plus sélectionné). */
  essaisIndex: integer("essais_index").notNull().default(0),
  erreurIndex: text("erreur_index"),
  creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  majAt: timestamp("maj_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Accueil : derniers mails d'un statut par date d'arrivée, sans balayer toute la table.
  index("mail_statut_cree").on(t.statut, t.creeAt.desc()),
]);

export const pieceJointe = pgTable(
  "piece_jointe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mailId: uuid("mail_id")
      .notNull()
      .references(() => mail.id, { onDelete: "cascade" }),
    nom: text("nom").notNull(),
    typeMime: text("type_mime").notNull(),
    taille: integer("taille").notNull(),
    sha256: text("sha256").notNull(),
    /** Pièce intégrée au corps du mail (inline ou « related ») ; null = inconnu (lignes antérieures au ménage des images). */
    enLigne: boolean("en_ligne"),
    contenu: octets("contenu"),
    statut: text("statut", { enum: STATUTS_PIECE_JOINTE }).notNull().default("en_attente_tri"),
    televersementId: text("televersement_id"),
  },
  (t) => [unique("piece_jointe_mail_sha256_unique").on(t.mailId, t.sha256)],
);

export const curseurImap = pgTable("curseur_imap", {
  boite: text("boite").primaryKey(),
  uidValidity: bigint("uid_validity", { mode: "number" }).notNull(),
  uidHaut: integer("uid_haut").notNull(),
  uidBas: integer("uid_bas").notNull(),
  totalBoite: integer("total_boite").notNull(),
  majAt: timestamp("maj_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Règle de tri apprise des corrections humaines : un expéditeur ou un domaine (en minuscules) toujours « foyer » ou
 * toujours « écarté ». Une règle de domaine couvre aussi ses sous-domaines. Unique par (type, valeur).
 */
export const regleTri = pgTable(
  "regle_tri",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type", { enum: TYPES_REGLE_TRI }).notNull(),
    valeur: text("valeur").notNull(),
    decision: text("decision", { enum: DECISIONS_REGLE_TRI }).notNull(),
    creePar: uuid("cree_par").references(() => utilisateur.id),
    creeAt: timestamp("cree_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("regle_tri_type_valeur_unique").on(t.type, t.valeur),
    check("regle_tri_valeur_minuscules", sql`${t.valeur} = lower(${t.valeur})`),
  ],
);

export type RegleTri = typeof regleTri.$inferSelect;

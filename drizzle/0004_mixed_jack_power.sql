CREATE TABLE "curseur_imap" (
	"boite" text PRIMARY KEY NOT NULL,
	"uid_validity" bigint NOT NULL,
	"uid_haut" integer NOT NULL,
	"uid_bas" integer NOT NULL,
	"total_boite" integer NOT NULL,
	"maj_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gm_msgid" text NOT NULL,
	"uid" integer NOT NULL,
	"fil_id" text NOT NULL,
	"libelles" text[] DEFAULT '{}'::text[] NOT NULL,
	"expediteur" text DEFAULT '' NOT NULL,
	"destinataires" text[] DEFAULT '{}'::text[] NOT NULL,
	"objet" text DEFAULT '' NOT NULL,
	"date_mail" timestamp with time zone,
	"texte" text DEFAULT '' NOT NULL,
	"entetes" jsonb,
	"statut" text DEFAULT 'a_classer' NOT NULL,
	"statut_par" text,
	"erreur" text,
	"indexe_at" timestamp with time zone,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"maj_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_gm_msgid_unique" UNIQUE("gm_msgid")
);
--> statement-breakpoint
CREATE TABLE "piece_jointe" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mail_id" uuid NOT NULL,
	"nom" text NOT NULL,
	"type_mime" text NOT NULL,
	"taille" integer NOT NULL,
	"sha256" text NOT NULL,
	"contenu" "bytea",
	"statut" text DEFAULT 'en_attente_tri' NOT NULL,
	"televersement_id" text,
	CONSTRAINT "piece_jointe_mail_sha256_unique" UNIQUE("mail_id","sha256")
);
--> statement-breakpoint
ALTER TABLE "piece_jointe" ADD CONSTRAINT "piece_jointe_mail_id_mail_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."mail"("id") ON DELETE cascade ON UPDATE no action;
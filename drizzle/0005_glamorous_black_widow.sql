CREATE TABLE "document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paperless_id" integer NOT NULL,
	"titre" text NOT NULL,
	"type_mime" text NOT NULL,
	"origine" text NOT NULL,
	"date_document" timestamp with time zone,
	"remplace_par" uuid,
	"indexe_at" timestamp with time zone,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_paperless_id_unique" UNIQUE("paperless_id")
);
--> statement-breakpoint
CREATE TABLE "televersement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"origine" text NOT NULL,
	"origine_id" text NOT NULL,
	"nom" text NOT NULL,
	"type_mime" text NOT NULL,
	"contenu" "bytea",
	"tache_paperless" text,
	"statut" text DEFAULT 'a_envoyer' NOT NULL,
	"essais" integer DEFAULT 0 NOT NULL,
	"erreur" text,
	"document_id" uuid,
	"cree_par" uuid,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"maj_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "televersement_origine_unique" UNIQUE("origine","origine_id")
);
--> statement-breakpoint
ALTER TABLE "televersement" ADD CONSTRAINT "televersement_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "televersement" ADD CONSTRAINT "televersement_cree_par_utilisateur_id_fk" FOREIGN KEY ("cree_par") REFERENCES "public"."utilisateur"("id") ON DELETE no action ON UPDATE no action;
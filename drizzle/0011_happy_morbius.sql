CREATE TABLE "consommation_claude" (
	"mois" text PRIMARY KEY NOT NULL,
	"cout_microdollars" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"texte" text NOT NULL,
	"etat" text DEFAULT 'erreur' NOT NULL,
	"reponse" text,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"modele" text,
	"envoi_externe" boolean DEFAULT false NOT NULL,
	"cout_microdollars" integer DEFAULT 0 NOT NULL,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"repondue_at" timestamp with time zone,
	CONSTRAINT "question_etat_valide" CHECK ("question"."etat" in ('repondue','rien_trouve','secours_propose','secours_refuse','erreur'))
);
--> statement-breakpoint
ALTER TABLE "utilisateur" ADD COLUMN "secours_claude_auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_utilisateur_id_utilisateur_id_fk" FOREIGN KEY ("utilisateur_id") REFERENCES "public"."utilisateur"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "question_utilisateur_cree" ON "question" USING btree ("utilisateur_id","cree_at");
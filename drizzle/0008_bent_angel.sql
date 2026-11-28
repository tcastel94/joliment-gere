CREATE TABLE "regle_tri" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"valeur" text NOT NULL,
	"decision" text NOT NULL,
	"cree_par" uuid,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regle_tri_type_valeur_unique" UNIQUE("type","valeur"),
	CONSTRAINT "regle_tri_valeur_minuscules" CHECK ("regle_tri"."valeur" = lower("regle_tri"."valeur"))
);
--> statement-breakpoint
ALTER TABLE "regle_tri" ADD CONSTRAINT "regle_tri_cree_par_utilisateur_id_fk" FOREIGN KEY ("cree_par") REFERENCES "public"."utilisateur"("id") ON DELETE no action ON UPDATE no action;
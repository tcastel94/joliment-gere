CREATE TABLE "utilisateur" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"nom_affiche" text NOT NULL,
	"hash_mdp" text NOT NULL,
	"theme" text DEFAULT 'systeme' NOT NULL,
	"echecs_consecutifs" integer DEFAULT 0 NOT NULL,
	"verrouille_jusqua" timestamp with time zone,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"maj_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "utilisateur_email_unique" UNIQUE("email"),
	CONSTRAINT "utilisateur_theme_valide" CHECK ("utilisateur"."theme" in ('clair','sombre','systeme')),
	CONSTRAINT "utilisateur_email_minuscules" CHECK ("utilisateur"."email" = lower("utilisateur"."email"))
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"utilisateur_id" uuid NOT NULL,
	"appareil" text NOT NULL,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"derniere_activite_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expire_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_audit" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	"utilisateur_id" uuid,
	"action" text NOT NULL,
	"cible" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "secret" (
	"nom" text PRIMARY KEY NOT NULL,
	"valeur_chiffree" text NOT NULL,
	"maj_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "execution_tache" (
	"nom" text PRIMARY KEY NOT NULL,
	"intervalle_minutes" integer NOT NULL,
	"derniere_reussite_at" timestamp with time zone,
	"derniere_erreur" text,
	"derniere_erreur_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_utilisateur_id_utilisateur_id_fk" FOREIGN KEY ("utilisateur_id") REFERENCES "public"."utilisateur"("id") ON DELETE cascade ON UPDATE no action;
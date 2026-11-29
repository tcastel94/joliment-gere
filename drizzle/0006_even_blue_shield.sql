CREATE TABLE "fichier_drive" (
	"drive_id" text PRIMARY KEY NOT NULL,
	"nom" text NOT NULL,
	"chemin" text NOT NULL,
	"type_mime" text NOT NULL,
	"md5" text,
	"version" text NOT NULL,
	"modifie_at" timestamp with time zone NOT NULL,
	"taille" bigint,
	"statut" text NOT NULL,
	"erreur" text,
	"televersement_id" uuid,
	"document_id" uuid,
	"vu_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fichier_drive" ADD CONSTRAINT "fichier_drive_televersement_id_televersement_id_fk" FOREIGN KEY ("televersement_id") REFERENCES "public"."televersement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fichier_drive" ADD CONSTRAINT "fichier_drive_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;
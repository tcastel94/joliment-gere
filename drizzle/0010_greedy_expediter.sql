CREATE TABLE "fragment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"mail_id" uuid,
	"document_id" uuid,
	"position" integer NOT NULL,
	"texte" text NOT NULL,
	"vecteur" vector(1024) NOT NULL,
	"recherche" "tsvector" GENERATED ALWAYS AS (to_tsvector('french', texte)) STORED,
	"date_source" timestamp with time zone,
	CONSTRAINT "fragment_source_position_unique" UNIQUE NULLS NOT DISTINCT("source_type","mail_id","document_id","position"),
	CONSTRAINT "fragment_source_coherente" CHECK (("fragment"."source_type" = 'mail' and "fragment"."mail_id" is not null and "fragment"."document_id" is null)
        or ("fragment"."source_type" = 'document' and "fragment"."document_id" is not null and "fragment"."mail_id" is null))
);
--> statement-breakpoint
ALTER TABLE "mail" ADD COLUMN "essais_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mail" ADD COLUMN "erreur_index" text;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "essais_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "erreur_index" text;--> statement-breakpoint
ALTER TABLE "fragment" ADD CONSTRAINT "fragment_mail_id_mail_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."mail"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fragment" ADD CONSTRAINT "fragment_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fragment_vecteur_hnsw" ON "fragment" USING hnsw ("vecteur" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "fragment_recherche_gin" ON "fragment" USING gin ("recherche");
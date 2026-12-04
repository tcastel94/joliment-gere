CREATE TABLE "bien" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nom" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "bien_nom_unique" UNIQUE("nom")
);
--> statement-breakpoint
CREATE TABLE "categorie" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nom" text NOT NULL,
	"nature" text NOT NULL,
	"nature_fiscale" text,
	CONSTRAINT "categorie_nom_unique" UNIQUE("nom")
);
--> statement-breakpoint
CREATE TABLE "compte_bancaire" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"banque" text NOT NULL,
	"libelle" text NOT NULL,
	"titulaire" text NOT NULL,
	"type" text NOT NULL,
	"identifiant_ofx" text,
	"suivi_depuis" timestamp with time zone NOT NULL,
	"clos_at" timestamp with time zone,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compte_bancaire_identifiant_ofx_unique" UNIQUE("identifiant_ofx")
);
--> statement-breakpoint
CREATE TABLE "import_fichier" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sha256" text NOT NULL,
	"type" text NOT NULL,
	"compte_id" uuid,
	"debut_at" timestamp with time zone NOT NULL,
	"fin_at" timestamp with time zone NOT NULL,
	"lues" integer NOT NULL,
	"importees" integer NOT NULL,
	"deja_connues" integer NOT NULL,
	"ecartees" integer NOT NULL,
	"solde_fin_centimes" integer,
	"solde_fin_at" timestamp with time zone,
	"type_solde" text,
	"controle" text NOT NULL,
	"utilisateur_id" uuid,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_fichier_sha256_unique" UNIQUE("sha256")
);
--> statement-breakpoint
CREATE TABLE "operation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"compte_id" uuid NOT NULL,
	"date_operation" timestamp with time zone NOT NULL,
	"precision_date" text NOT NULL,
	"montant_centimes" integer NOT NULL,
	"libelle_origine" text NOT NULL,
	"libelle_normalise" text NOT NULL,
	"categorie_id" uuid,
	"bien_id" uuid,
	"credit_id" uuid,
	"etat" text NOT NULL,
	"classee_manuellement" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"import_id" uuid NOT NULL,
	"empreinte" text NOT NULL,
	"identifiant_bancaire" text,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operation_empreinte_unique" UNIQUE("empreinte")
);
--> statement-breakpoint
CREATE TABLE "regle_categorisation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"motif" text NOT NULL,
	"compte_id" uuid NOT NULL,
	"sens" text NOT NULL,
	"montant_min_centimes" integer,
	"montant_max_centimes" integer,
	"categorie_id" uuid NOT NULL,
	"bien_id" uuid,
	"credit_id" uuid,
	"origine" text NOT NULL,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"libelle" text NOT NULL,
	"bien_id" uuid,
	"banque" text NOT NULL,
	"capital_centimes" integer NOT NULL,
	"taux_pcm" integer NOT NULL,
	"duree_mois" integer NOT NULL,
	"debut_at" timestamp with time zone NOT NULL,
	"differe_mois" integer DEFAULT 0 NOT NULL,
	"differe_type" text DEFAULT 'aucun' NOT NULL,
	"mensualite_centimes" integer NOT NULL,
	"assurance_centimes" integer DEFAULT 0 NOT NULL,
	"repere_crd_centimes" integer,
	"repere_at" timestamp with time zone,
	"etat" text NOT NULL,
	"document_id" uuid,
	"cree_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "echeance_credit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"credit_id" uuid NOT NULL,
	"mois" timestamp with time zone NOT NULL,
	"capital_centimes" integer NOT NULL,
	"interets_centimes" integer NOT NULL,
	"assurance_centimes" integer NOT NULL,
	"restant_du_centimes" integer NOT NULL,
	"origine" text NOT NULL,
	CONSTRAINT "echeance_credit_credit_mois_unique" UNIQUE("credit_id","mois")
);
--> statement-breakpoint
ALTER TABLE "import_fichier" ADD CONSTRAINT "import_fichier_compte_id_compte_bancaire_id_fk" FOREIGN KEY ("compte_id") REFERENCES "public"."compte_bancaire"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_fichier" ADD CONSTRAINT "import_fichier_utilisateur_id_utilisateur_id_fk" FOREIGN KEY ("utilisateur_id") REFERENCES "public"."utilisateur"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_compte_id_compte_bancaire_id_fk" FOREIGN KEY ("compte_id") REFERENCES "public"."compte_bancaire"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_categorie_id_categorie_id_fk" FOREIGN KEY ("categorie_id") REFERENCES "public"."categorie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_bien_id_bien_id_fk" FOREIGN KEY ("bien_id") REFERENCES "public"."bien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_credit_id_credit_id_fk" FOREIGN KEY ("credit_id") REFERENCES "public"."credit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operation" ADD CONSTRAINT "operation_import_id_import_fichier_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_fichier"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_compte_id_compte_bancaire_id_fk" FOREIGN KEY ("compte_id") REFERENCES "public"."compte_bancaire"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_categorie_id_categorie_id_fk" FOREIGN KEY ("categorie_id") REFERENCES "public"."categorie"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_bien_id_bien_id_fk" FOREIGN KEY ("bien_id") REFERENCES "public"."bien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_credit_id_credit_id_fk" FOREIGN KEY ("credit_id") REFERENCES "public"."credit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit" ADD CONSTRAINT "credit_bien_id_bien_id_fk" FOREIGN KEY ("bien_id") REFERENCES "public"."bien"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit" ADD CONSTRAINT "credit_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "echeance_credit" ADD CONSTRAINT "echeance_credit_credit_id_credit_id_fk" FOREIGN KEY ("credit_id") REFERENCES "public"."credit"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operation_compte_date_idx" ON "operation" USING btree ("compte_id","date_operation");--> statement-breakpoint
CREATE INDEX "operation_etat_libelle_idx" ON "operation" USING btree ("etat","libelle_normalise");
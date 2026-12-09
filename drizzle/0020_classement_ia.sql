-- Classement automatique par l'IA locale (amendement du 09/12/2026 au Bloc 2) : marque des opérations classées par
-- l'IA et pas encore relues, certitude de l'IA sur ses règles, et liste type de catégories dans laquelle l'IA choisit
-- (elle n'en invente jamais). Une catégorie qui existe déjà sous le même nom n'est pas touchée.
ALTER TABLE "operation" ADD COLUMN "classee_par_ia" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD COLUMN "confiance" text;--> statement-breakpoint
CREATE INDEX "operation_classee_par_ia_idx" ON "operation" USING btree ("libelle_normalise") WHERE "operation"."classee_par_ia";--> statement-breakpoint
INSERT INTO "categorie" ("nom", "nature") VALUES
  ('Courses', 'vie_courante'),
  ('Énergie et eau', 'vie_courante'),
  ('Téléphone et internet', 'vie_courante'),
  ('Assurances', 'vie_courante'),
  ('Santé', 'vie_courante'),
  ('Transports et carburant', 'vie_courante'),
  ('Enfants et scolarité', 'vie_courante'),
  ('Impôts et taxes du foyer', 'vie_courante'),
  ('Frais bancaires', 'vie_courante'),
  ('Retraits d''espèces', 'vie_courante'),
  ('Habillement', 'vie_courante'),
  ('Maison et équipement', 'vie_courante'),
  ('Restaurants et sorties', 'confort'),
  ('Loisirs et vacances', 'confort'),
  ('Abonnements', 'confort'),
  ('Achats divers', 'confort'),
  ('Cadeaux et dons', 'confort'),
  ('Salaires', 'revenu'),
  ('Allocations et aides', 'revenu'),
  ('Loyers reçus', 'revenu'),
  ('Revenus LCD', 'revenu'),
  ('Copropriété et syndic', 'charge'),
  ('Taxe foncière', 'charge'),
  ('Frais d''agence et de gestion', 'charge'),
  ('Mensualités de crédit', 'charge'),
  ('Charges des locations', 'charge'),
  ('Travaux', 'travaux'),
  ('Épargne et placements', 'epargne'),
  ('Remboursements', 'regularisation'),
  ('Divers', 'divers')
ON CONFLICT ("nom") DO NOTHING;

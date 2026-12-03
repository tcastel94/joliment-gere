-- Référentiel du Bloc 2a : catégorie « Transfert interne » et les 10 biens (BCR en résidence principale).
INSERT INTO "categorie" ("nom", "nature") VALUES ('Transfert interne', 'transfert_interne')
ON CONFLICT ("nom") DO NOTHING;--> statement-breakpoint
INSERT INTO "bien" ("nom", "type") VALUES
  ('BCR', 'residence_principale'),
  ('Chessy', 'locatif'),
  ('Chessy G1', 'locatif'),
  ('Magny', 'locatif'),
  ('Beaumont', 'locatif'),
  ('Tonnerre', 'locatif'),
  ('Louvroil F1', 'locatif'),
  ('Louvroil F2', 'locatif'),
  ('Rugny', 'locatif'),
  ('Chevilly', 'locatif')
ON CONFLICT ("nom") DO NOTHING;

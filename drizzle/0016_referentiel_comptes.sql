-- Référentiel du Bloc 2a : catégorie « Transfert interne » et les 8 biens du foyer (BCR en résidence principale ; Magny, vendu, reste pour l'historique).
INSERT INTO "categorie" ("nom", "nature") VALUES ('Transfert interne', 'transfert_interne')
ON CONFLICT ("nom") DO NOTHING;--> statement-breakpoint
INSERT INTO "bien" ("nom", "type") VALUES
  ('BCR', 'residence_principale'),
  ('Chessy', 'locatif'),
  ('Magny', 'locatif'),
  ('Beaumont', 'locatif'),
  ('Tonnerre', 'locatif'),
  ('Louvroil F1', 'locatif'),
  ('Louvroil F2', 'locatif'),
  ('Rugny', 'locatif')
ON CONFLICT ("nom") DO NOTHING;

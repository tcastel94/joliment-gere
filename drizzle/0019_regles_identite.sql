-- Identité des règles de classement (revue finale du Bloc 2a, constats I-1 et mineur 5) : une seule règle par
-- (motif, compte, sens, fourchette de montant), conditions absentes comprises, et jamais de motif vide.
-- Sans risque sur une base qui contient déjà des doublons : on garde d'abord, pour chaque identité, la règle la plus
-- récente (plus grand `cree_at`, puis plus grand `id` à égalité : choix déterministe), puis on supprime les règles au
-- motif vide (le code n'en a jamais posé ; une telle règle s'appliquerait à toutes les opérations sans libellé).
-- Aucune opération n'est modifiée : les opérations déjà classées le restent.
DELETE FROM "regle_categorisation" r
USING "regle_categorisation" plus_recente
WHERE plus_recente."motif" = r."motif"
  AND plus_recente."compte_id" IS NOT DISTINCT FROM r."compte_id"
  AND plus_recente."sens" IS NOT DISTINCT FROM r."sens"
  AND plus_recente."montant_min_centimes" IS NOT DISTINCT FROM r."montant_min_centimes"
  AND plus_recente."montant_max_centimes" IS NOT DISTINCT FROM r."montant_max_centimes"
  AND (plus_recente."cree_at", plus_recente."id") > (r."cree_at", r."id");--> statement-breakpoint
DELETE FROM "regle_categorisation" WHERE "motif" = '';--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_identite" UNIQUE NULLS NOT DISTINCT("motif","compte_id","sens","montant_min_centimes","montant_max_centimes");--> statement-breakpoint
ALTER TABLE "regle_categorisation" ADD CONSTRAINT "regle_categorisation_motif_non_vide" CHECK ("regle_categorisation"."motif" <> '');

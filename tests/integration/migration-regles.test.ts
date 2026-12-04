// Migration 0019 (identité des règles, revue finale I-1 et mineur 5) : elle doit passer sur une base qui contient déjà
// des règles en double et des règles au motif vide. On retire les contraintes posées par la migration, on recrée cet
// état, puis on rejoue le fichier SQL de la migration tel qu'il sera appliqué en production.
// Données fabriquées : banque « Banque Exemple », libellés inventés.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { asc, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "@/lib/db";
import { categorie, compteBancaire, regleCategorisation } from "@/lib/db/schema";

const FICHIER = fileURLToPath(new URL("../../drizzle/0019_regles_identite.sql", import.meta.url));

test("rejouée sur des doublons : garde la plus récente de chaque identité, supprime les motifs vides, pose les contraintes", async () => {
  await db.execute(sql`alter table regle_categorisation drop constraint regle_categorisation_identite`);
  await db.execute(sql`alter table regle_categorisation drop constraint regle_categorisation_motif_non_vide`);
  const [x, y] = (
    await db.insert(categorie).values([{ nom: "Migration X", nature: "charge" }, { nom: "Migration Y", nature: "charge" }]).returning({ id: categorie.id })
  ).map((c) => c.id);
  const [compte] = await db
    .insert(compteBancaire)
    .values({ banque: "Banque Exemple", libelle: "Compte migration", titulaire: "commun", type: "courant", suiviDepuis: new Date("2024-01-01T00:00:00Z") })
    .returning({ id: compteBancaire.id });
  const base = { origine: "classement" as const };
  const t = (iso: string) => new Date(iso);
  await db.insert(regleCategorisation).values([
    // Deux règles générales de même identité (conditions absentes comprises) : la plus récente (Y) reste.
    { ...base, motif: "LOYER EXEMPLE", compteId: null, sens: "sortie", categorieId: x!, creeAt: t("2026-01-01T10:00:00Z") },
    { ...base, motif: "LOYER EXEMPLE", compteId: null, sens: "sortie", categorieId: y!, creeAt: t("2026-01-02T10:00:00Z") },
    // Même motif, autre identité (compte) : gardée.
    { ...base, motif: "LOYER EXEMPLE", compteId: compte!.id, sens: "sortie", categorieId: x!, creeAt: t("2026-01-01T10:00:00Z") },
    // Trois règles au montant exact identiques : la plus récente (X) reste.
    { ...base, motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", montantMinCentimes: 100, montantMaxCentimes: 100, categorieId: y!, creeAt: t("2026-01-01T10:00:00Z") },
    { ...base, motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", montantMinCentimes: 100, montantMaxCentimes: 100, categorieId: y!, creeAt: t("2026-01-02T10:00:00Z") },
    { ...base, motif: "ECH PRET EXEMPLE", compteId: null, sens: "sortie", montantMinCentimes: 100, montantMaxCentimes: 100, categorieId: x!, creeAt: t("2026-01-03T10:00:00Z") },
    // Motif vide : supprimée.
    { ...base, motif: "", compteId: null, sens: "sortie", categorieId: x!, creeAt: t("2026-01-01T10:00:00Z") },
  ]);

  for (const instruction of readFileSync(FICHIER, "utf8").split("--> statement-breakpoint")) {
    await db.execute(sql.raw(instruction));
  }

  const restantes = await db
    .select({ motif: regleCategorisation.motif, compteId: regleCategorisation.compteId, categorieId: regleCategorisation.categorieId })
    .from(regleCategorisation)
    .orderBy(asc(regleCategorisation.motif), asc(regleCategorisation.creeAt));
  expect(restantes).toEqual([
    { motif: "ECH PRET EXEMPLE", compteId: null, categorieId: x },
    { motif: "LOYER EXEMPLE", compteId: compte!.id, categorieId: x },
    { motif: "LOYER EXEMPLE", compteId: null, categorieId: y },
  ]);
  // Les contraintes sont en place.
  await expect(db.insert(regleCategorisation).values({ ...base, motif: "LOYER EXEMPLE", compteId: null, sens: "sortie", categorieId: x! })).rejects.toThrow();
  await expect(db.insert(regleCategorisation).values({ ...base, motif: "", compteId: null, sens: "sortie", categorieId: x! })).rejects.toThrow();
});

// Tests d'intégration de la couverture des comptes (spec §7, « Trous », Review Focus 5) : export commençant le 4,
// compte sans export sur une année, compte clos avant la période, compte couvert par le classeur, imports contigus,
// import en échec. Données fabriquées : banque « Banque Exemple », libellés inventés.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { chiffresDuMois } from "@/lib/comptes/totaux";
import { comptesNonCouverts } from "@/lib/comptes/couverture";
import { instantDuJour } from "@/lib/comptes/libelle";
import { db } from "@/lib/db";
import { compteBancaire, importFichier, operation } from "@/lib/db/schema";

/** [1er du mois, 1er du mois suivant) en heure de Paris. */
function mois(annee: number, m: number): [Date, Date] {
  const deux = (n: number) => String(n).padStart(2, "0");
  const suivant = m === 12 ? `${annee + 1}-01-01` : `${annee}-${deux(m + 1)}-01`;
  return [instantDuJour(`${annee}-${deux(m)}-01`), instantDuJour(suivant)];
}

async function compte(libelle: string, suiviDepuis: string, closAt: string | null = null): Promise<string> {
  const [c] = await db
    .insert(compteBancaire)
    .values({
      banque: "Banque Exemple",
      libelle,
      titulaire: "commun",
      type: "courant",
      suiviDepuis: instantDuJour(suiviDepuis),
      closAt: closAt ? instantDuJour(closAt) : null,
    })
    .returning({ id: compteBancaire.id });
  return c!.id;
}

async function importOfx(compteId: string, debut: string, fin: string, controle: "ok" | "echec" | "ecart_accepte" = "ok"): Promise<string> {
  const [i] = await db
    .insert(importFichier)
    .values({
      sha256: randomUUID(),
      type: "ofx",
      compteId,
      debutAt: instantDuJour(debut),
      finAt: instantDuJour(fin),
      lues: 0,
      importees: 0,
      dejaConnues: 0,
      ecartees: 0,
      controle,
    })
    .returning({ id: importFichier.id });
  return i!.id;
}

let courant: string;
let livret: string;
let classeur: string;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  courant = await compte("Courant Exemple", "2024-01-01");
  livret = await compte("Livret Exemple", "2024-01-01");
  await compte("Ancien Exemple", "2024-01-01", "2024-07-01");
  classeur = await compte("Classeur Exemple", "2022-05-01");

  // Courant : export du 4 mars au 31 mars 2025, puis un autre du 1er avril au 31 décembre 2025 (contigu).
  await importOfx(courant, "2025-03-04", "2025-03-31");
  await importOfx(courant, "2025-04-01", "2025-12-31");
  // Livret : couvert en 2024 seulement.
  await importOfx(livret, "2024-01-01", "2024-12-31");
  // Classeur : opérations de mai 2022 à décembre 2023 (date au mois), aucun export ensuite.
  const [imp] = await db
    .insert(importFichier)
    .values({ sha256: randomUUID(), type: "classeur", compteId: null, debutAt: instantDuJour("2022-05-01"), finAt: instantDuJour("2023-12-31"), lues: 0, importees: 0, dejaConnues: 0, ecartees: 0, controle: "non_controle" })
    .returning({ id: importFichier.id });
  for (const jour of ["2022-05-01", "2023-12-01"]) {
    await db.insert(operation).values({
      compteId: classeur,
      dateOperation: instantDuJour(jour),
      precisionDate: "mois",
      montantCentimes: -1000,
      libelleOrigine: "Dépense inventée",
      libelleNormalise: "DEPENSE INVENTEE",
      etat: "a_classer",
      source: "classeur",
      importId: imp!.id,
      empreinte: randomUUID(),
    });
  }
});

describe("comptes non couverts", () => {
  test("export commençant le 4 : mars incomplet avec le libellé du compte, avril complet (imports contigus)", async () => {
    expect(await comptesNonCouverts(...mois(2025, 3))).toContain("Courant Exemple");
    expect(await comptesNonCouverts(...mois(2025, 4))).not.toContain("Courant Exemple");
    // Du 10 mars au 9 avril : à cheval sur deux imports qui se suivent (31 mars puis 1er avril) → couvert.
    expect(await comptesNonCouverts(instantDuJour("2025-03-10"), instantDuJour("2025-04-10"))).not.toContain("Courant Exemple");
    // Du 3 mars au 9 mars : le 3 manque.
    expect(await comptesNonCouverts(instantDuJour("2025-03-03"), instantDuJour("2025-03-10"))).toContain("Courant Exemple");
  });

  test("la ligne « incomplet » de l'écran reprend ces comptes, triés", async () => {
    const chiffres = await chiffresDuMois({ type: "foyer" }, 2025, 3);
    expect(chiffres.incomplet).toEqual(["Classeur Exemple", "Courant Exemple", "Livret Exemple"]);
  });

  test("compte sans export sur 2025 : les 12 mois sont incomplets", async () => {
    for (let m = 1; m <= 12; m++) {
      expect(await comptesNonCouverts(...mois(2025, m))).toContain("Livret Exemple");
    }
    expect(await comptesNonCouverts(...mois(2024, 6))).not.toContain("Livret Exemple");
  });

  test("compte clos avant la période : pas signalé ; signalé tant qu'il était ouvert", async () => {
    expect(await comptesNonCouverts(...mois(2025, 1))).not.toContain("Ancien Exemple");
    expect(await comptesNonCouverts(...mois(2024, 7))).not.toContain("Ancien Exemple");
    expect(await comptesNonCouverts(...mois(2024, 6))).toContain("Ancien Exemple");
  });

  test("période avant le début du suivi : pas signalé (et le classeur couvre juin 2023)", async () => {
    expect(await comptesNonCouverts(...mois(2023, 6))).toEqual([]);
  });

  test("compte du classeur : 2022 et 2023 complets, janvier 2024 incomplet", async () => {
    expect(await comptesNonCouverts(instantDuJour("2022-01-01"), instantDuJour("2023-01-01"))).not.toContain("Classeur Exemple");
    expect(await comptesNonCouverts(...mois(2023, 12))).not.toContain("Classeur Exemple");
    expect(await comptesNonCouverts(...mois(2024, 1))).toContain("Classeur Exemple");
  });

  test("un import en échec ne couvre rien ; un écart accepté couvre", async () => {
    const autre = await compte("Autre Exemple", "2025-01-01");
    await importOfx(autre, "2025-01-01", "2025-12-31", "echec");
    expect(await comptesNonCouverts(...mois(2025, 6))).toContain("Autre Exemple");
    await importOfx(autre, "2025-01-01", "2025-12-31", "ecart_accepte");
    expect(await comptesNonCouverts(...mois(2025, 6))).not.toContain("Autre Exemple");
  });

  test("période vide ou inversée : aucun compte", async () => {
    const [debut] = mois(2025, 3);
    expect(await comptesNonCouverts(debut, debut)).toEqual([]);
  });
});

// Tests d'intégration de l'import d'un export OFX : reconnaissance du compte, bascule classeur → fichiers,
// dédoublonnage par (jour, montant, rang), contrôle par les soldes d'un import au suivant, fichiers refusés et volume.
// Les relevés sont les fixtures fabriquées de tests/fixtures/ofx ou des OFX construits ici par `genererOfx`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asc, eq, isNotNull, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { comptesARattacher, importerOfx, TAILLE_MAX_RELEVE, type IssueImport, type NouveauCompte } from "@/lib/comptes/import-ofx";
import { instantDuJour, jourDeParis } from "@/lib/comptes/libelle";
import { db } from "@/lib/db";
import { compteBancaire, importFichier, journalAudit, operation, utilisateur } from "@/lib/db/schema";

const lire = (nom: string) => readFileSync(join(__dirname, "../fixtures/ofx", nom));
const NOUVEAU: NouveauCompte = { banque: "Banque Exemple", libelle: "Compte joint", titulaire: "commun", type: "courant" };

type OpGeneree = { jour: string; montant: string; libelle?: string };
/** Petit générateur d'OFX 2.x : jours "AAAA-MM-JJ", montants décimaux ("-12.34"). */
function genererOfx(p: {
  acctid?: string;
  debut?: string;
  fin?: string;
  ops: OpGeneree[];
  solde?: { montant: string; jour: string; balise?: "LEDGERBAL" | "AVAILBAL" };
}): Buffer {
  const d = (jour: string) => jour.replace(/-/g, "");
  const ops = p.ops
    .map(
      (o, i) =>
        `<STMTTRN><TRNTYPE>OTHER</TRNTYPE><DTPOSTED>${d(o.jour)}</DTPOSTED><TRNAMT>${o.montant}</TRNAMT>` +
        `<FITID>F${i}</FITID><NAME>${o.libelle ?? "CB Commerce Exemple"}</NAME></STMTTRN>`,
    )
    .join("\n");
  const balise = p.solde?.balise ?? "LEDGERBAL";
  const solde = p.solde ? `<${balise}><BALAMT>${p.solde.montant}</BALAMT><DTASOF>${d(p.solde.jour)}</DTASOF></${balise}>` : "";
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF>` +
      `<BANKACCTFROM><BANKID>20000</BANKID><ACCTID>${p.acctid ?? "00000000009"}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>` +
      `<BANKTRANLIST>${p.debut ? `<DTSTART>${d(p.debut)}</DTSTART>` : ""}${p.fin ? `<DTEND>${d(p.fin)}</DTEND>` : ""}\n${ops}\n</BANKTRANLIST>` +
      `${solde}</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
  );
}

/** "2024-05-07" pour (2024, 5, 7). */
const jour = (a: number, m: number, j: number) => `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;

let uid: string;

beforeEach(async () => {
  await db.delete(operation);
  await db.delete(importFichier);
  await db.delete(compteBancaire);
  await db.delete(utilisateur).where(eq(utilisateur.email, "import@exemple.test"));
  const [u] = await db.insert(utilisateur).values({ email: "import@exemple.test", nomAffiche: "Import", hashMdp: "x" }).returning({ id: utilisateur.id });
  uid = u!.id;
});

const compter = async () => ({
  comptes: (await db.select().from(compteBancaire)).length,
  operations: (await db.select().from(operation)).length,
  imports: (await db.select().from(importFichier)).length,
});

function importe(r: IssueImport) {
  if (r.etat !== "importe") throw new Error(`import attendu, obtenu : ${JSON.stringify(r)}`);
  return r;
}

describe("reconnaissance du compte", () => {
  test("compte inconnu → compte_inconnu sans rien écrire ; avec nouveauCompte → 6 opérations, premier import", async () => {
    const r1 = await importerOfx(lire("sgml-1252.ofx"), uid);
    expect(r1).toEqual({ etat: "compte_inconnu", finNumero: "0001", avantBascule: false });
    expect(await compter()).toEqual({ comptes: 0, operations: 0, imports: 0 });

    const r2 = importe(await importerOfx(lire("sgml-1252.ofx"), uid, { nouveauCompte: NOUVEAU }));
    expect(r2).toEqual({
      etat: "importe",
      compte: "Compte joint",
      debut: "2024-01-01",
      fin: "2024-01-31",
      ajoutees: 6,
      dejaConnues: 0,
      ecartees: 0,
      aClasser: 6,
      controle: "premier_import",
      typeSolde: "comptable",
    });
    const [c] = await db.select().from(compteBancaire);
    expect(c).toMatchObject({ identifiantOfx: "10001:00000000001", banque: "Banque Exemple", titulaire: "commun", type: "courant" });
    expect(c!.suiviDepuis).toEqual(instantDuJour("2024-01-03"));

    const ops = await db.select().from(operation).orderBy(asc(operation.dateOperation), asc(operation.identifiantBancaire));
    expect(ops).toHaveLength(6);
    expect(ops[2]).toMatchObject({
      compteId: c!.id,
      dateOperation: instantDuJour("2024-01-08"),
      precisionDate: "jour",
      montantCentimes: -4500,
      libelleOrigine: "PRLV SEPA Énergie Exemple réf 889123",
      libelleNormalise: "PRLV SEPA ENERGIE EXEMPLE REF",
      etat: "a_classer",
      source: "fichier",
      identifiantBancaire: "A3",
    });

    const [imp] = await db.select().from(importFichier);
    expect(imp).toMatchObject({
      type: "ofx",
      compteId: c!.id,
      debutAt: instantDuJour("2024-01-01"),
      finAt: instantDuJour("2024-01-31"),
      lues: 6,
      importees: 6,
      dejaConnues: 0,
      ecartees: 0,
      soldeFinCentimes: 135891,
      soldeFinAt: instantDuJour("2024-01-31"),
      typeSolde: "comptable",
      controle: "premier_import",
      utilisateurId: uid,
    });

    // Journal : les seuls compteurs, ni libellé, ni montant, ni numéro de compte.
    const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.import"));
    expect(audit.length).toBeGreaterThan(0);
    const texte = JSON.stringify(audit.at(-1));
    expect(texte).not.toMatch(/BOULANGERIE|00000000001|1358|135891/);
  });

  test("le même fichier une seconde fois → ajoutees 0, rien de nouveau en base", async () => {
    importe(await importerOfx(lire("sgml-1252.ofx"), uid, { nouveauCompte: NOUVEAU }));
    const r = importe(await importerOfx(lire("sgml-1252.ofx"), uid));
    expect(r).toMatchObject({ ajoutees: 0, dejaConnues: 6, aClasser: 0, debut: "2024-01-01", fin: "2024-01-31", compte: "Compte joint", typeSolde: "comptable" });
    expect(await compter()).toEqual({ comptes: 1, operations: 6, imports: 1 });
  });

  test("cinq imports simultanés du même fichier : une seule fois en base", async () => {
    importe(await importerOfx(lire("sgml-utf8.ofx"), uid, { nouveauCompte: NOUVEAU }));
    await db.delete(operation);
    await db.delete(importFichier);
    const issues = await Promise.all(Array.from({ length: 5 }, () => importerOfx(lire("sgml-utf8.ofx"), uid)));
    expect(issues.map((r) => importe(r).ajoutees).sort()).toEqual([0, 0, 0, 0, 6]);
    expect(await compter()).toEqual({ comptes: 1, operations: 6, imports: 1 });
  });

  test("imports simultanés d'un même nouveau compte : un seul compte, opérations une seule fois", async () => {
    const issues = await Promise.all(Array.from({ length: 5 }, () => importerOfx(lire("sgml-utf8.ofx"), uid, { nouveauCompte: NOUVEAU })));
    expect(issues.map((r) => importe(r).ajoutees).sort()).toEqual([0, 0, 0, 0, 6]);
    expect(await compter()).toEqual({ comptes: 1, operations: 6, imports: 1 });
  });

  test("imports simultanés rattachant le même compte par compteId : aucun refus, opérations une seule fois", async () => {
    const [c] = await db
      .insert(compteBancaire)
      .values({ ...NOUVEAU, suiviDepuis: instantDuJour("2020-01-01") })
      .returning({ id: compteBancaire.id });
    const issues = await Promise.all(Array.from({ length: 5 }, () => importerOfx(lire("xml-202.ofx"), uid, { compteId: c!.id })));
    expect(issues.map((r) => importe(r).ajoutees).sort()).toEqual([0, 0, 0, 0, 6]);
    expect(await compter()).toEqual({ comptes: 1, operations: 6, imports: 1 });
  });

  test("compteId : le compte reçoit l'identifiant du fichier", async () => {
    const [c] = await db
      .insert(compteBancaire)
      .values({ ...NOUVEAU, suiviDepuis: instantDuJour("2020-01-01") })
      .returning({ id: compteBancaire.id });
    importe(await importerOfx(lire("xml-202.ofx"), uid, { compteId: c!.id }));
    const [lu] = await db.select().from(compteBancaire).where(eq(compteBancaire.id, c!.id));
    expect(lu!.identifiantOfx).toBe("10003:00000000003");
    expect(lu!.suiviDepuis).toEqual(instantDuJour("2020-01-01"));
  });

  test("fichier d'un autre compte déposé avec compteId → refusé, rien d'écrit", async () => {
    const [b] = await db
      .insert(compteBancaire)
      .values({ ...NOUVEAU, identifiantOfx: "99999:00000000099", suiviDepuis: instantDuJour("2020-01-01") })
      .returning({ id: compteBancaire.id });
    // Compte choisi déjà associé à un autre numéro : refusé avec un message qui le dit.
    const r = await importerOfx(lire("sgml-1252.ofx"), uid, { compteId: b!.id });
    expect(r).toEqual({ etat: "refuse", message: "Ce compte est déjà associé à un autre numéro." });

    // Fichier déjà rattaché à un compte A, déposé sur B.
    importe(await importerOfx(lire("xml-202.ofx"), uid, { nouveauCompte: NOUVEAU }));
    const avant = await compter();
    expect(await importerOfx(lire("xml-202.ofx").subarray(0, -1), uid, { compteId: b!.id })).toEqual({
      etat: "refuse",
      message: "Ce fichier vient d'un autre compte.",
    });
    // Même fichier, à l'identique (déjà importé sur A), déposé sur B : refusé aussi.
    expect(await importerOfx(lire("xml-202.ofx"), uid, { compteId: b!.id })).toEqual({
      etat: "refuse",
      message: "Ce fichier vient d'un autre compte.",
    });
    expect(await compter()).toEqual(avant);
    const [lu] = await db.select().from(compteBancaire).where(eq(compteBancaire.id, b!.id));
    expect(lu!.identifiantOfx).toBe("99999:00000000099");
  });
});

describe("dédoublonnage", () => {
  test("deux exports qui se chevauchent de 3 jours : aucun doublon, solde contrôlé", async () => {
    // Premier export : du 1er au 10 mai, une sortie de d euros le jour d ; solde 1 000,00 € le 10.
    const premier = Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 5, i + 1), montant: `-${i + 1}.00` }));
    importe(
      await importerOfx(genererOfx({ ops: premier, solde: { montant: "1000.00", jour: "2024-05-10" } }), uid, { nouveauCompte: NOUVEAU }),
    );
    // Second export : du 8 au 20 mai (libellés différents : ils ne comptent pas dans l'identité).
    const second = Array.from({ length: 13 }, (_, i) => ({ jour: jour(2024, 5, i + 8), montant: `-${i + 8}.00`, libelle: "AUTRE LIBELLE" }));
    // 1 000,00 − (11 + … + 20) = 845,00
    const r = importe(await importerOfx(genererOfx({ ops: second, solde: { montant: "845.00", jour: "2024-05-20" } }), uid));
    expect(r).toMatchObject({ ajoutees: 10, dejaConnues: 3, ecartees: 0, controle: "ok", debut: "2024-05-08", fin: "2024-05-20" });
    expect((await compter()).operations).toBe(20);
    const [{ n }] = (await db.execute(sql`select count(distinct (date_operation, montant_centimes))::int as n from operation`)).rows as [
      { n: number },
    ];
    expect(n).toBe(20);
  });

  test("Review Focus 3 : 2 paiements identiques en base, ré-export qui en montre 3 → exactement 3, ajoutees 1", async () => {
    const meme = { jour: "2024-06-05", montant: "-9.99" };
    importe(await importerOfx(genererOfx({ ops: [{ jour: "2024-06-04", montant: "-1.00" }, meme, meme] }), uid, { nouveauCompte: NOUVEAU }));
    const r = importe(
      await importerOfx(genererOfx({ ops: [meme, { jour: "2024-06-04", montant: "-1.00" }, meme, meme] }), uid),
    );
    expect(r).toMatchObject({ ajoutees: 1, dejaConnues: 3, controle: "non_controle" });
    expect((await compter()).operations).toBe(4);
    const memes = await db.select().from(operation).where(eq(operation.montantCentimes, -999));
    expect(memes).toHaveLength(3);
    expect(new Set(memes.map((o) => o.empreinte)).size).toBe(3);
  });
});

describe("contrôle par les soldes", () => {
  test("Review Focus 1 : trou entre deux exports → écart, rien d'importé, échec enregistré ; un export corrigé passe", async () => {
    const premier = Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 7, i + 1), montant: "-10.00" }));
    importe(
      await importerOfx(genererOfx({ ops: premier, solde: { montant: "500.00", jour: "2024-07-10" } }), uid, { nouveauCompte: NOUVEAU }),
    );
    // Opération du 12 juillet (-12,34 €) absente du second export, qui commence le 15.
    const second = Array.from({ length: 6 }, (_, i) => ({ jour: jour(2024, 7, i + 15), montant: "-5.00" }));
    const fichier2 = genererOfx({ debut: "2024-07-15", fin: "2024-07-20", ops: second, solde: { montant: "457.66", jour: "2024-07-20" } });
    const r = await importerOfx(fichier2, uid);
    // Solde annoncé 457,66 − solde attendu 470,00 = −12,34 (une sortie de 12,34 € manque dans la base).
    expect(r).toEqual({
      etat: "ecart",
      ecartCentimes: -1234,
      message:
        "Le solde ne raccorde pas avec le relevé précédent. Le solde annoncé par la banque est inférieur de 12,34\u00a0€ à " +
        "celui que donnent les opérations connues. Refaites un export dont la période recouvre celle du précédent, ou " +
        "importez quand même : l'écart restera signalé.",
    });
    expect((await compter()).operations).toBe(10);
    const echecs = await db.select().from(importFichier).where(eq(importFichier.controle, "echec"));
    expect(echecs).toHaveLength(1);
    expect(echecs[0]).toMatchObject({ importees: 0, lues: 6, soldeFinCentimes: 45766, ecartCentimes: -1234 });

    // Export corrigé, du 8 au 20 juillet, avec l'opération du 12.
    const corrige = [
      ...Array.from({ length: 3 }, (_, i) => ({ jour: jour(2024, 7, i + 8), montant: "-10.00" })),
      { jour: "2024-07-12", montant: "-12.34" },
      ...second,
    ];
    const r3 = importe(await importerOfx(genererOfx({ ops: corrige, solde: { montant: "457.66", jour: "2024-07-20" } }), uid));
    expect(r3).toMatchObject({ ajoutees: 7, dejaConnues: 3, controle: "ok" });

    // Le fichier refusé, redéposé maintenant que le trou est comblé, passe : sa ligne d'échec est remplacée.
    const r4 = importe(await importerOfx(fichier2, uid));
    expect(r4).toMatchObject({ ajoutees: 0, dejaConnues: 6, controle: "ok" });
    expect(await db.select().from(importFichier).where(eq(importFichier.controle, "echec"))).toHaveLength(0);
    expect(await db.select().from(importFichier).where(isNotNull(importFichier.ecartCentimes))).toHaveLength(0);
    expect(await compter()).toMatchObject({ operations: 17, imports: 3 });
  });

  test("écart accepté explicitement : importé, écart enregistré, son solde sert de référence au relevé suivant", async () => {
    const premier = Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 7, i + 1), montant: "-10.00" }));
    importe(
      await importerOfx(genererOfx({ ops: premier, solde: { montant: "500.00", jour: "2024-07-10" } }), uid, { nouveauCompte: NOUVEAU }),
    );
    const second = Array.from({ length: 6 }, (_, i) => ({ jour: jour(2024, 7, i + 15), montant: "-5.00" }));
    const fichier2 = genererOfx({ ops: second, solde: { montant: "457.66", jour: "2024-07-20" } });
    expect(await importerOfx(fichier2, uid)).toMatchObject({ etat: "ecart", ecartCentimes: -1234 });
    expect((await compter()).operations).toBe(10);

    const r = importe(await importerOfx(fichier2, uid, { accepterEcart: true }));
    expect(r).toMatchObject({ ajoutees: 6, dejaConnues: 0, controle: "ecart_accepte" });
    expect((await compter()).operations).toBe(16);
    const lignes = await db.select().from(importFichier).where(isNotNull(importFichier.ecartCentimes));
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ controle: "ecart_accepte", ecartCentimes: -1234, importees: 6, soldeFinCentimes: 45766 });
    expect(await db.select().from(importFichier).where(eq(importFichier.controle, "echec"))).toHaveLength(0);

    // Relevé suivant, qui recouvre le précédent du 18 au 20 : contrôlé contre le solde accepté (457,66 − 5 × 5,00).
    const suivant = Array.from({ length: 8 }, (_, i) => ({ jour: jour(2024, 7, i + 18), montant: "-5.00" }));
    const r3 = importe(
      await importerOfx(genererOfx({ ops: suivant, solde: { montant: "432.66", jour: "2024-07-25" } }), uid, { accepterEcart: true }),
    );
    expect(r3).toMatchObject({ ajoutees: 5, dejaConnues: 3, controle: "ok" });

    // Journal : le résultat « ecart_accepte » y figure, jamais le montant de l'écart.
    const audit = await db.select().from(journalAudit).where(eq(journalAudit.action, "comptes.import"));
    expect(audit.some((a) => JSON.stringify(a.details).includes("ecart_accepte"))).toBe(true);
    expect(JSON.stringify(audit)).not.toMatch(/1234|12,34|12\.34|45766/);
  });

  test("I-6 : une opération inscrite après coup le jour du solde de référence ne crée plus d'écart", async () => {
    // Premier export : du 1er au 10 mai, solde 1 000,00 € le 10 (pris à l'export, avant une sortie de 7,00 € inscrite
    // plus tard ce jour-là).
    const premier = Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 5, i + 1), montant: "-10.00" }));
    importe(await importerOfx(genererOfx({ ops: premier, solde: { montant: "1000.00", jour: "2024-05-10" } }), uid, { nouveauCompte: NOUVEAU }));
    // Second export, du 10 au 20 : il montre la sortie tardive du 10 (-7,00), puis une sortie de 5,00 € par jour.
    const second = [
      { jour: "2024-05-10", montant: "-10.00" },
      { jour: "2024-05-10", montant: "-7.00" },
      ...Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 5, i + 11), montant: "-5.00" })),
    ];
    // 1 000,00 − 7,00 − 50,00 = 943,00
    const r = importe(await importerOfx(genererOfx({ ops: second, solde: { montant: "943.00", jour: "2024-05-20" } }), uid));
    expect(r).toMatchObject({ ajoutees: 11, dejaConnues: 1, controle: "ok" });
  });

  test("I-6 : avec une opération tardive le jour A, un vrai trou après A reste un écart", async () => {
    const premier = Array.from({ length: 10 }, (_, i) => ({ jour: jour(2024, 5, i + 1), montant: "-10.00" }));
    importe(await importerOfx(genererOfx({ ops: premier, solde: { montant: "1000.00", jour: "2024-05-10" } }), uid, { nouveauCompte: NOUVEAU }));
    // Le second export montre la sortie tardive du 10 mais commence ensuite au 15 : la sortie du 12 (-12,34) manque.
    const second = [
      { jour: "2024-05-10", montant: "-7.00" },
      ...Array.from({ length: 6 }, (_, i) => ({ jour: jour(2024, 5, i + 15), montant: "-5.00" })),
    ];
    // Banque : 1 000,00 − 7,00 − 12,34 − 30,00 = 950,66 ; la base n'a pas les 12,34.
    const r = await importerOfx(genererOfx({ ops: second, solde: { montant: "950.66", jour: "2024-05-20" } }), uid);
    expect(r).toMatchObject({ etat: "ecart", ecartCentimes: -1234 });
  });

  test("I-6 : un export qui commence avant le précédent (passé comblé) ne crée pas d'écart", async () => {
    // Premier export du 10 au 15 mai, solde le 15 ; le second, plus long, reprend aussi du 1er au 9 (absents de la base,
    // mais déjà dans le solde du 15) : ils ne sont pas « inscrits après coup ».
    const premier = Array.from({ length: 6 }, (_, i) => ({ jour: jour(2024, 5, i + 10), montant: "-10.00" }));
    importe(
      await importerOfx(genererOfx({ debut: "2024-05-10", fin: "2024-05-15", ops: premier, solde: { montant: "1000.00", jour: "2024-05-15" } }), uid, {
        nouveauCompte: NOUVEAU,
      }),
    );
    const second = [
      ...Array.from({ length: 9 }, (_, i) => ({ jour: jour(2024, 5, i + 1), montant: "-3.00" })),
      ...premier,
      ...Array.from({ length: 5 }, (_, i) => ({ jour: jour(2024, 5, i + 16), montant: "-5.00" })),
    ];
    const r = importe(await importerOfx(genererOfx({ ops: second, solde: { montant: "975.00", jour: "2024-05-20" } }), uid));
    expect(r).toMatchObject({ ajoutees: 14, dejaConnues: 6, controle: "ok" });
  });

  test("solde annoncé plus haut que prévu → écart positif, « supérieur »", async () => {
    const premier = [{ jour: "2024-08-01", montant: "-10.00" }];
    importe(
      await importerOfx(genererOfx({ ops: premier, solde: { montant: "100.00", jour: "2024-08-01" } }), uid, { nouveauCompte: NOUVEAU }),
    );
    const r = await importerOfx(genererOfx({ ops: [{ jour: "2024-08-02", montant: "-5.00" }], solde: { montant: "105.00", jour: "2024-08-02" } }), uid);
    expect(r).toMatchObject({ etat: "ecart", ecartCentimes: 1000 });
    if (r.etat === "ecart") expect(r.message).toContain("est supérieur de 10,00\u00a0€ à celui que donnent les opérations connues");
    if (r.etat === "ecart") expect(r.message).toContain("recouvre");
    expect((await compter()).operations).toBe(1);
  });

  test("solde disponible seul (xml-220) → non contrôlé, opérations importées", async () => {
    const r = importe(await importerOfx(lire("xml-220.ofx"), uid, { nouveauCompte: NOUVEAU }));
    expect(r).toMatchObject({ ajoutees: 6, controle: "non_controle", typeSolde: "disponible" });
    expect((await compter()).operations).toBe(6);
  });
});

describe("I-3 et mineur 6 : question « À quel compte appartient ce relevé ? »", () => {
  test("compte inconnu : l'issue dit si le fichier contient des opérations d'avant la bascule", async () => {
    const avant = genererOfx({ ops: [{ jour: "2023-12-30", montant: "-1.00" }, { jour: "2024-01-02", montant: "-2.00" }] });
    expect(await importerOfx(avant, uid)).toEqual({ etat: "compte_inconnu", finNumero: "0009", avantBascule: true });
    const apres = genererOfx({ ops: [{ jour: "2024-01-02", montant: "-2.00" }] });
    expect(await importerOfx(apres, uid)).toEqual({ etat: "compte_inconnu", finNumero: "0009", avantBascule: false });
  });

  test("comptes proposés : encore sans numéro et ouverts (un compte fermé n'est pas proposé), avec « vient du classeur »", async () => {
    const valeurs = (libelle: string, extra: Partial<typeof compteBancaire.$inferInsert> = {}) => ({
      banque: "Banque Exemple",
      libelle,
      titulaire: "commun" as const,
      type: "courant" as const,
      suiviDepuis: instantDuJour("2019-01-01"),
      ...extra,
    });
    const crees = await db
      .insert(compteBancaire)
      .values([
        valeurs("Compte du classeur"),
        valeurs("Compte sans opération"),
        valeurs("Compte fermé", { closAt: instantDuJour("2022-01-01") }),
        valeurs("Compte fermé plus tard", { closAt: new Date(Date.now() + 86_400_000 * 30) }),
        valeurs("Compte déjà rattaché", { identifiantOfx: "20000:00000000077" }),
      ])
      .returning({ id: compteBancaire.id, libelle: compteBancaire.libelle });
    const id = (l: string) => crees.find((c) => c.libelle === l)!.id;
    const [imp] = await db
      .insert(importFichier)
      .values({ sha256: "classeur-question", type: "classeur", debutAt: instantDuJour("2019-01-01"), finAt: instantDuJour("2023-12-31"), lues: 1, importees: 1, dejaConnues: 0, ecartees: 0, controle: "non_controle" })
      .returning({ id: importFichier.id });
    await db.insert(operation).values({
      compteId: id("Compte du classeur"),
      dateOperation: instantDuJour("2019-01-01"),
      precisionDate: "mois",
      montantCentimes: -100,
      libelleOrigine: "Divers",
      libelleNormalise: "DIVERS",
      etat: "a_classer",
      source: "classeur",
      importId: imp!.id,
      empreinte: "classeur:question",
    });
    expect(await comptesARattacher()).toEqual([
      { id: id("Compte du classeur"), libelle: "Compte du classeur", banque: "Banque Exemple", classeur: true },
      { id: id("Compte fermé plus tard"), libelle: "Compte fermé plus tard", banque: "Banque Exemple", classeur: false },
      { id: id("Compte sans opération"), libelle: "Compte sans opération", banque: "Banque Exemple", classeur: false },
    ]);
  });
});

describe("I-5 : couverture d'un relevé", () => {
  test("le jour du dépôt n'est jamais compté couvert : fin = veille du dépôt (heure de Paris)", async () => {
    const aujourdhui = jourDeParis(new Date());
    const veille = jourDeParis(new Date(instantDuJour(aujourdhui).getTime() - 12 * 3600 * 1000));
    const r = importe(
      await importerOfx(
        genererOfx({ debut: "2024-05-01", fin: aujourdhui, ops: [{ jour: "2024-05-02", montant: "-1.00" }, { jour: aujourdhui, montant: "-2.00" }] }),
        uid,
        { nouveauCompte: NOUVEAU },
      ),
    );
    expect(r.fin).toBe(veille);
    const [ligne] = await db.select().from(importFichier);
    expect(ligne!.finAt).toEqual(instantDuJour(veille));
    // L'opération du jour est bien importée : seule la couverture s'arrête à la veille.
    expect((await compter()).operations).toBe(2);
  });

  test("sans date de fin dans le fichier, la dernière opération du jour ne couvre pas non plus le jour du dépôt", async () => {
    const aujourdhui = jourDeParis(new Date());
    const veille = jourDeParis(new Date(instantDuJour(aujourdhui).getTime() - 12 * 3600 * 1000));
    const r = importe(await importerOfx(genererOfx({ ops: [{ jour: "2024-05-02", montant: "-1.00" }, { jour: aujourdhui, montant: "-2.00" }] }), uid, { nouveauCompte: NOUVEAU }));
    expect(r.fin).toBe(veille);
  });

  test("une fin antérieure à la veille est gardée telle quelle", async () => {
    const r = importe(await importerOfx(genererOfx({ debut: "2024-05-01", fin: "2024-05-31", ops: [{ jour: "2024-05-02", montant: "-1.00" }] }), uid, { nouveauCompte: NOUVEAU }));
    expect(r).toMatchObject({ debut: "2024-05-01", fin: "2024-05-31" });
  });
});

describe("bascule classeur → fichiers", () => {
  test("compte couvert par le classeur : les opérations de 2023 sont écartées, celles de 2024 gardées", async () => {
    const [c] = await db
      .insert(compteBancaire)
      .values({ ...NOUVEAU, suiviDepuis: instantDuJour("2019-01-01") })
      .returning({ id: compteBancaire.id });
    const [imp] = await db
      .insert(importFichier)
      .values({
        sha256: "classeur-exemple",
        type: "classeur",
        compteId: c!.id,
        debutAt: instantDuJour("2019-01-01"),
        finAt: instantDuJour("2023-12-01"),
        lues: 1,
        importees: 1,
        dejaConnues: 0,
        ecartees: 0,
        controle: "non_controle",
      })
      .returning({ id: importFichier.id });
    await db.insert(operation).values({
      compteId: c!.id,
      dateOperation: instantDuJour("2023-12-01"),
      precisionDate: "mois",
      montantCentimes: -2000,
      libelleOrigine: "Courses",
      libelleNormalise: "COURSES",
      etat: "sur",
      source: "classeur",
      importId: imp!.id,
      empreinte: "classeur-1",
    });
    const fichier = genererOfx({
      ops: [
        { jour: "2023-12-30", montant: "-1.00" },
        { jour: "2023-12-31", montant: "-2.00" },
        { jour: "2024-01-01", montant: "-3.00" },
        { jour: "2024-01-02", montant: "-4.00" },
      ],
    });
    const r = importe(await importerOfx(fichier, uid, { compteId: c!.id }));
    expect(r).toMatchObject({ ajoutees: 2, ecartees: 2, dejaConnues: 0 });
    const fichiers = await db.select().from(operation).where(eq(operation.source, "fichier"));
    expect(fichiers.map((o) => o.montantCentimes).sort((a, b) => a - b)).toEqual([-400, -300]);
  });

  test("compte sans classeur : les opérations de 2023 sont gardées", async () => {
    const fichier = genererOfx({ ops: [{ jour: "2023-12-30", montant: "-1.00" }, { jour: "2024-01-02", montant: "-4.00" }] });
    const r = importe(await importerOfx(fichier, uid, { nouveauCompte: NOUVEAU }));
    expect(r).toMatchObject({ ajoutees: 2, ecartees: 0 });
  });
});

describe("Review Focus 2 : fichiers refusés", () => {
  test.each([
    ["page HTML", Buffer.from("<html><body>Connexion</body></html>")],
    ["tampon vide", Buffer.alloc(0)],
    ["5 Mo + 1 octet", Buffer.concat([lire("xml-202.ofx"), Buffer.alloc(TAILLE_MAX_RELEVE + 1 - lire("xml-202.ofx").length, 0x20)])],
  ])("%s → refusé avec un message clair, rien en base", async (_nom, octets) => {
    const r = await importerOfx(octets, uid, { nouveauCompte: NOUVEAU });
    expect(r.etat).toBe("refuse");
    if (r.etat === "refuse") {
      expect(r.message.length).toBeGreaterThan(10);
      expect(r.message).not.toMatch(/\.ofx|00000000003/i);
    }
    expect(await compter()).toEqual({ comptes: 0, operations: 0, imports: 0 });
  });
});

test("5 000 opérations importées en moins de 10 s", async () => {
  const ops: OpGeneree[] = Array.from({ length: 5000 }, (_, i) => {
    const d = new Date(Date.UTC(2024, 0, 1 + (i % 360)));
    return { jour: d.toISOString().slice(0, 10), montant: `-${(i % 97) + 1}.${String(i % 100).padStart(2, "0")}`, libelle: `CB Commerce ${i % 50}` };
  });
  const debut = performance.now();
  const r = importe(await importerOfx(genererOfx({ ops }), uid, { nouveauCompte: NOUVEAU }));
  const duree = performance.now() - debut;
  expect(r.ajoutees).toBe(5000);
  expect((await compter()).operations).toBe(5000);
  expect(duree).toBeLessThan(10_000);
}, 30_000);

// Tests unitaires du lecteur OFX : quatre variantes fabriquées (SGML 1252 et UTF-8, XML 2.02 et 2.20), libellés,
// jours, montants sans flottant et fichiers refusés.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { centimesDepuisDecimal, ErreurOfx, lireOfx, type ReleveOfx } from "@/lib/comptes/ofx";

const lire = (nom: string) => readFileSync(join(__dirname, "../fixtures/ofx", nom));
// Opération d'indice i (l'indexation est vérifiée par le compilateur).
const op = (r: ReleveOfx, i: number) => {
  const o = r.operations[i];
  if (!o) throw new Error(`opération ${i} absente`);
  return o;
};
const somme = (nom: string) => lireOfx(lire(nom)).operations.reduce((t, o) => t + o.montantCentimes, 0);

describe("variantes de fichiers", () => {
  test.each([
    ["sgml-1252.ofx", 135891, "10001:00000000001", "comptable", "2024-01-03"],
    ["sgml-utf8.ofx", -88991, "10002:00000000002", "comptable", "2024-02-02"],
    ["xml-202.ofx", 69601, "10003:00000000003", "comptable", "2024-03-04"],
    ["xml-220.ofx", -34387, "1A2B3:00000000004", "disponible", "2024-04-02"],
  ])("%s", (nom, total, compte, typeSolde, premierJour) => {
    const r = lireOfx(lire(nom));
    expect(r.operations).toHaveLength(6);
    expect(somme(nom)).toBe(total);
    expect(r.identifiantCompte).toBe(compte);
    expect(r.solde?.type).toBe(typeSolde);
    expect(op(r, 0).jour).toBe(premierJour);
    // deux opérations identiques le même jour (même jour, montant et libellé)
    const cles = r.operations.map((o) => `${o.jour}|${o.montantCentimes}|${o.libelle}`);
    expect(new Set(cles).size).toBe(5);
  });

  test("sgml-1252 : le fichier n'est pas de l'UTF-8 et le é est décodé", () => {
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(lire("sgml-1252.ofx"))).toThrow();
    const r = lireOfx(lire("sgml-1252.ofx"));
    expect(op(r, 2).libelle).toBe("PRLV SEPA Énergie Exemple réf 889123");
    expect(op(r, 0).libelle).toBe("CB BOULANGERIE EXEMPLE PARIS 03/01 Crème");
    expect(r.solde).toEqual({ centimes: 135891, jour: "2024-01-31", type: "comptable" });
    expect(r.debut).toBe("2024-01-01");
    expect(r.fin).toBe("2024-01-31");
  });

  test("sgml-utf8 : montants avec +, LEDGERBAL seul", () => {
    const r = lireOfx(lire("sgml-utf8.ofx"));
    expect(op(r, 1).montantCentimes).toBe(25000);
    expect(op(r, 4).montantCentimes).toBe(7);
    expect(op(r, 5).libelle).toBe("VIR Epargne Exemple Mois de février");
    expect(r.solde).toEqual({ centimes: 234567, jour: "2024-02-29", type: "comptable" });
  });

  test("xml-202 : MEMO seul sans NAME, entités, date avec millisecondes, LEDGERBAL prioritaire", () => {
    const r = lireOfx(lire("xml-202.ofx"));
    expect(op(r, 0).libelle).toBe("CB Librairie Exemple Livres & BD");
    expect(op(r, 2).libelle).toBe("PRLV Cantine Exemple");
    expect(op(r, 2).jour).toBe("2024-03-11");
    expect(r.solde).toEqual({ centimes: 70001, jour: "2024-03-31", type: "comptable" });
  });

  test("xml-220 : tout sur une ligne, AVAILBAL seul, identifiants bancaires", () => {
    const r = lireOfx(lire("xml-220.ofx"));
    expect(r.solde).toEqual({ centimes: 123456, jour: "2024-04-30", type: "disponible" });
    expect(r.operations.map((o) => o.identifiantBancaire)).toEqual(["D1", "D2", "D3", "D4", "D5", "D6"]);
    expect(op(r, 3).montantCentimes).toBe(4242);
  });
});

test("le jour est les 8 premiers caractères de DTPOSTED, sans conversion de fuseau", () => {
  const ofx = "<OFX><STMTRS><BANKID>1<ACCTID>2<STMTTRN><DTPOSTED>20240131235959[-5:EST]<TRNAMT>1.00</STMTTRN></STMTRS></OFX>";
  expect(op(lireOfx(Buffer.from(ofx)), 0).jour).toBe("2024-01-31");
});

test("un relevé sans opération mais avec un solde est accepté", () => {
  const ofx = "<OFX><STMTRS><BANKID>1<ACCTID>2<AVAILBAL><BALAMT>10,5<DTASOF>20240101</AVAILBAL></STMTRS></OFX>";
  const r = lireOfx(Buffer.from(ofx));
  expect(r.operations).toEqual([]);
  expect(r.solde?.centimes).toBe(1050);
});

describe("centimesDepuisDecimal", () => {
  test.each([
    ["-12.5", -1250],
    ["+0.07", 7],
    ["1234,56", 123456],
    ["0", 0],
    ["-0.00", 0],
    ["42", 4200],
  ])("%s → %i", (texte, attendu) => expect(centimesDepuisDecimal(texte)).toBe(attendu));

  test.each(["12.345", "1 234.56", "1,234.56", "", "abc", "1e3", ".5", "--1"])("refuse %j", (texte) =>
    expect(() => centimesDepuisDecimal(texte)).toThrow(ErreurOfx),
  );
});

describe("fichiers refusés", () => {
  const corps = (stmt: string) => `<OFX>${stmt}</OFX>`;
  const enTete = "<BANKID>1<ACCTID>2";
  test.each([
    ["tampon vide", Buffer.alloc(0)],
    ["html", Buffer.from("<html><body>Erreur 404</body></html>")],
    ["pdf", Buffer.from("%PDF-1.4\n1 0 obj\n")],
    ["sans opération ni solde", Buffer.from(corps(`<STMTRS>${enTete}<BANKTRANLIST><DTSTART>20240101</BANKTRANLIST></STMTRS>`))],
    ["deux relevés", Buffer.from(corps(`<STMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></STMTRS><STMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></STMTRS>`))],
    ["opération sans montant", Buffer.from(corps(`<STMTRS>${enTete}<STMTTRN><DTPOSTED>20240101</STMTTRN></STMTRS>`))],
    ["opération sans date", Buffer.from(corps(`<STMTRS>${enTete}<STMTTRN><TRNAMT>1.00</STMTTRN></STMTRS>`))],
    ["carte bancaire seule", Buffer.from(corps(`<CCSTMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></CCSTMTRS>`))],
    ["placement seul", Buffer.from(corps(`<INVSTMTRS>${enTete}</INVSTMTRS>`))],
    ["compte et carte bancaire", Buffer.from(corps(`<STMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></STMTRS><CCSTMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></CCSTMTRS>`))],
    ["compte et placement", Buffer.from(corps(`<STMTRS>${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></STMTRS><INVSTMTRS>${enTete}</INVSTMTRS>`))],
    ["devise autre que l'euro", Buffer.from(corps(`<STMTRS><CURDEF>USD${enTete}<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL></STMTRS>`))],
    ["sans identifiant de compte", Buffer.from(corps(`<STMTRS><STMTTRN><DTPOSTED>20240101<TRNAMT>1.00</STMTTRN></STMTRS>`))],
  ])("%s", (_nom, octets) => {
    expect(() => lireOfx(octets)).toThrow(ErreurOfx);
  });

  test("devise : EUR (toute casse) ou absente est acceptée", () => {
    const solde = "<LEDGERBAL><BALAMT>1<DTASOF>20240101</LEDGERBAL>";
    expect(lireOfx(Buffer.from(corps(`<STMTRS><CURDEF>eur${enTete}${solde}</STMTRS>`))).solde?.centimes).toBe(100);
    expect(lireOfx(Buffer.from(corps(`<STMTRS>${enTete}${solde}</STMTRS>`))).solde?.centimes).toBe(100);
  });

  test("le message ne contient aucune donnée du fichier", () => {
    const ofx = `<OFX><STMTRS>${enTete}<STMTTRN><DTPOSTED>20240101<TRNAMT>12.345<NAME>SECRET</STMTTRN></STMTRS></OFX>`;
    try {
      lireOfx(Buffer.from(ofx));
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toMatch(/SECRET|12\.345/);
    }
  });
});

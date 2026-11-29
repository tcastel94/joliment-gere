// Tests du découpage en fragments : taille, chevauchement, mots jamais coupés, paragraphes courts conservés.
import { expect, test } from "vitest";
import { fragmenter, texteIndexableMail } from "@/lib/index/fragmenter";

/** Texte de `n` caractères environ : des phrases de mots numérotés, avec des paragraphes. */
function texteLong(n: number): { texte: string; mots: Set<string> } {
  const mots = new Set<string>();
  let texte = "";
  let i = 0;
  while (texte.length < n) {
    let phrase = "";
    for (let k = 0; k < 12; k++) {
      const m = `mot${i++}`;
      mots.add(m);
      phrase += (k ? " " : "") + m;
    }
    mots.add(phrase.split(" ").at(-1)! + ".");
    texte += phrase + ". ";
    if (i % 60 === 0) texte += "\n\n";
  }
  return { texte, mots };
}

test("texte vide ou blanc : aucun fragment", () => {
  expect(fragmenter("")).toEqual([]);
  expect(fragmenter("  \n\n ")).toEqual([]);
});

test("paragraphe court conservé entier", () => {
  const p = "Un court paragraphe sur la taxe foncière.";
  expect(fragmenter(p)).toEqual([p]);
  const deux = `${p}\n\nSecond paragraphe.`;
  const r = fragmenter(deux);
  expect(r).toHaveLength(1);
  expect(r[0]).toContain(p);
});

test("5 000 caractères : morceaux <= 1 400, chevauchement présent, aucun mot coupé", () => {
  const { texte, mots } = texteLong(5000);
  const r = fragmenter(texte);
  expect(r.length).toBeGreaterThan(3);
  for (const f of r) {
    expect(f.length).toBeLessThanOrEqual(1400);
    for (const m of f.split(/\s+/).filter(Boolean)) expect(mots.has(m) || mots.has(m.replace(/\.$/, ""))).toBe(true);
  }
  for (let i = 1; i < r.length; i++) {
    // Le début du fragment suivant reprend la fin du précédent.
    const debut = r[i]!.split(/\s+/).slice(0, 3).join(" ");
    expect(r[i - 1]!.endsWith(debut) || r[i - 1]!.includes(debut)).toBe(true);
    expect(r[i - 1]!.length - r[i - 1]!.lastIndexOf(debut)).toBeLessThanOrEqual(400);
  }
});

test("options cible et chevauchement", () => {
  const { texte } = texteLong(1000);
  const r = fragmenter(texte, { cible: 300, chevauchement: 50 });
  expect(r.length).toBeGreaterThan(2);
  for (const f of r) expect(f.length).toBeLessThanOrEqual(350);
});

test("un mot géant sans espace est coupé en dernier recours, sans boucle infinie", () => {
  const r = fragmenter("x".repeat(3000));
  expect(r.length).toBeGreaterThanOrEqual(3);
  for (const f of r) expect(f.length).toBeLessThanOrEqual(1400);
});

test("texteIndexableMail : en-tête De / Objet / Date (heure de Paris) puis texte", () => {
  const t = texteIndexableMail({
    expediteur: "Banque <a@exemple.test>",
    objet: "Relevé",
    date: new Date("2026-03-14T23:30:00Z"), // 15/03 à Paris
    texte: "Bonjour",
  });
  expect(t).toBe("De : Banque <a@exemple.test> | Objet : Relevé | Date : 15/03/2026\n\nBonjour");
  expect(texteIndexableMail({ expediteur: "a", objet: "b", date: null, texte: "c" })).toBe("De : a | Objet : b\n\nc");
});

test("borne stricte : fragment <= cible + chevauchement pour toute longueur de mot", () => {
  for (let longueur = 1; longueur <= 40; longueur++) {
    const texte = Array.from({ length: 1200 }, () => "a".repeat(longueur)).join(" ");
    for (const f of fragmenter(texte)) expect(f.length).toBeLessThanOrEqual(1400);
  }
});

test("borne stricte : textes aléatoires reproductibles aux mots de longueurs variées", () => {
  let graine = 12345;
  const alea = () => (graine = (graine * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let essai = 0; essai < 3000; essai++) {
    const texte = Array.from({ length: 700 }, () => "a".repeat(1 + Math.floor(alea() * 4))).join(" ");
    for (const f of fragmenter(texte)) expect(f.length).toBeLessThanOrEqual(1400);
  }
});

// Tests de rendu des cartes de l'accueil (HTML serveur, sans navigateur) : textes selon l'état des données.
// Installation (plafond à 99 % tant que la relève est en cours, boîte branchée sans première relève, « éléments
// consultables »), « À vérifier » à zéro et phrase courte des questions sans réponse.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CarteAVerifier, CarteInstallation, CarteQuestions } from "@/components/accueil/cartes";
import type { DonneesAccueil } from "@/lib/accueil/donnees";

const MAINTENANT = new Date("2026-11-29T12:00:00Z");

/** Texte visible du HTML rendu (balises retirées, espaces insécables normalisés). */
function texte(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/ |&nbsp;/g, " ").replace(/\s+/g, " ");
}
const installation = (i: DonneesAccueil["installation"]) => texte(renderToStaticMarkup(createElement(CarteInstallation, { installation: i, delaiMs: 0 })));

describe("CarteInstallation", () => {
  it("en cours : jamais 100 %, même si tous les mails comptés sont relevés", () => {
    const t = installation({ etat: "en_cours", releves: 1000, total: 1000, part: 1 });
    expect(t).toContain("99 %");
    expect(t).not.toContain("100 %");
  });

  it("boîte branchée sans première relève : la phrase le dit", () => {
    const t = installation({ etat: "pas_branchee", documents: 0, boiteBranchee: true });
    expect(t).toContain("La boîte mail est branchée, la première relève arrive.");
    expect(t).not.toContain("pas encore branchée");
    expect(t).not.toContain("non branchée");
  });

  it("boîte non configurée : phrase d'origine", () => {
    expect(installation({ etat: "pas_branchee", documents: 0, boiteBranchee: false })).toContain("La boîte mail n'est pas encore branchée.");
  });

  it("terminée : « éléments consultables » au pluriel et au singulier", () => {
    expect(installation({ etat: "terminee", gardes: 3, documents: 2, consultables: 12 })).toContain("12 éléments consultables par l'assistant");
    expect(installation({ etat: "terminee", gardes: 3, documents: 2, consultables: 1 })).toContain("1 élément consultable par l'assistant");
  });
});

describe("CarteAVerifier", () => {
  const rendu = (n: number) => texte(renderToStaticMarkup(createElement(CarteAVerifier, { aVerifier: n, delaiMs: 0 })));

  it("à zéro : « Rien à vérifier. », sans invitation à trier", () => {
    const t = rendu(0);
    expect(t).toContain("Rien à vérifier.");
    expect(t).not.toContain("Trier maintenant");
    expect(t).not.toContain("Un geste suffit");
  });

  it("avec des mails : invitation à trier", () => {
    const t = rendu(2);
    expect(t).toContain("Trier maintenant");
    expect(t).not.toContain("Rien à vérifier.");
  });
});

describe("CarteQuestions", () => {
  it("une courte phrase par état quand il n'y a pas de réponse", () => {
    const q = (etat: DonneesAccueil["questions"][number]["etat"], reponse: string | null = null) => ({
      id: etat,
      texte: `Question ${etat}`,
      etat,
      reponse,
      qui: "Jeff",
      poseeLe: MAINTENANT,
    });
    const t = texte(
      renderToStaticMarkup(
        createElement(CarteQuestions, {
          questions: [q("repondue", "Le contrat court jusqu'en mars."), q("rien_trouve"), q("secours_propose"), q("erreur"), q("secours_refuse")],
          maintenant: MAINTENANT,
          delaiMs: 0,
        }),
      ),
    );
    expect(t).toContain("Question repondue Le contrat court jusqu'en mars.");
    expect(t).toContain("Question rien_trouve Rien trouvé");
    expect(t).toContain("Question secours_propose En attente de votre accord");
    expect(t).toContain("Question erreur Pas de réponse pour l'instant");
    expect(t).toContain("Question secours_refuse Pas de réponse sûre");
  });
});

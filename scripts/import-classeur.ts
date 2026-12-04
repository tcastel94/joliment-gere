// Import du grand livre du classeur historique (spec Bloc 2 §7) :
//   pnpm jg:import-classeur <fichier.xlsx> [--correspondance <fichier.json>] [--appliquer]
// Le classeur et le fichier de correspondance contiennent des données réelles : ils doivent rester HORS du dépôt
// (refusé sinon, code 2). Correspondance par défaut : `<nom du classeur>.correspondance.json`, à côté du classeur.
// Sans `--appliquer` (à blanc) : rien n'est écrit en base ; le fichier de correspondance est créé ou complété (une
// entrée existante n'est jamais modifiée) et le compte rendu est affiché. Avec `--appliquer` : refus (code 2) s'il
// reste une décision « a_decider », sinon import en une transaction.
// L'affichage se limite aux compteurs et aux totaux par année : aucune ligne, aucun libellé, aucun nom de compte,
// aucun nom de fichier. Codes de sortie : 0 succès, 2 usage ou refus, 1 erreur inattendue (message sans donnée).
import "dotenv/config";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { estDansLeDepot } from "@/lib/assistant/notation";
import { ecrireCorrespondance, lireCorrespondance, proposerCorrespondance, type Correspondance } from "@/lib/classeur/correspondance";
import { importerClasseur, type CompteRenduClasseur } from "@/lib/classeur/import";
import { ErreurClasseur, lireGrandLivre } from "@/lib/classeur/lecture";
import { db, fermerDb } from "@/lib/db";
import { bien } from "@/lib/db/schema";
import { formaterEuros } from "@/lib/montants";

// Deux formes : poste de dev (pnpm) et production (dans le conteneur de l'appli, script compilé par tsup).
const USAGE = [
  "Usage : pnpm jg:import-classeur <fichier.xlsx> [--correspondance <fichier.json>] [--appliquer]",
  "   ou : node dist/import-classeur.js <fichier.xlsx> [--correspondance <fichier.json>] [--appliquer]",
].join("\n");

/** Refus attendu (usage, fichier dans le dépôt, illisible, correspondance invalide…) : code 2, message affiché tel quel. */
class Refus extends Error {}

/** Vrai si le chemin (ou, pour un fichier encore absent, son dossier) est dans le dépôt. */
function dansLeDepot(chemin: string): boolean {
  return estDansLeDepot(existsSync(chemin) ? chemin : dirname(chemin));
}

/** `/x/compta.xlsx` → `/x/compta.correspondance.json`. */
function correspondanceParDefaut(classeur: string): string {
  return join(dirname(classeur), `${basename(classeur, extname(classeur))}.correspondance.json`);
}

const LIBELLES_MOTIFS: Record<string, string> = {
  previsionnel: "prévisionnel",
  statut_divers: "statut divers",
  total: "total",
  sans_montant: "sans montant",
  date_illisible: "date illisible",
  compte_exclu: "compte exclu",
  compte_a_decider: "compte à décider",
  sans_compte: "sans compte",
  apres_bascule: "après décembre 2023",
};

/** Compte rendu : une ligne par année, compteurs et totaux seulement. */
function afficher(r: CompteRenduClasseur, appliquer: boolean): void {
  console.log(appliquer ? "Import du classeur terminé." : "Import à blanc : rien n'a été écrit en base.");
  for (const [annee, a] of Object.entries(r.parAnnee)) {
    const ecartees = Object.entries(a.ecartees)
      .map(([motif, n]) => `${LIBELLES_MOTIFS[motif] ?? motif} ${n}`)
      .join(", ");
    console.log(
      `${annee === "0" ? "Année illisible" : annee} : ${a.lues} lues, ${a.importees} importées dont ${a.aClasser} à classer` +
        ` ; écartées : ${ecartees || "aucune"} ; entrées ${formaterEuros(a.entreesCentimes)} ; sorties ${formaterEuros(a.sortiesCentimes)}`,
    );
  }
  if (r.application) {
    const { nouvelles, misesAJour, supprimees, conservees } = r.application;
    console.log(`Opérations : ${nouvelles} nouvelles, ${misesAJour} mises à jour, ${supprimees} supprimées, ${conservees} conservées.`);
    if (conservees > 0) {
      console.log(
        `Attention : ${conservees} opérations corrigées à la main ne correspondent plus à une ligne du classeur : ` +
          "elles sont conservées et comptent en plus. À vérifier dans l'appli.",
      );
    }
  }
  if (!appliquer) {
    console.log(
      r.aDecider > 0
        ? `Décisions à prendre : ${r.aDecider}. Complétez le fichier de correspondance (« a_decider »), puis relancez.`
        : "Aucune décision en attente : relancez avec --appliquer pour importer.",
    );
  }
}

function lireOctets(chemin: string, message: string): Buffer {
  try {
    return readFileSync(chemin);
  } catch {
    throw new Refus(message);
  }
}

async function principal(): Promise<void> {
  let valeurs: { correspondance?: string; appliquer?: boolean };
  let positionnels: string[];
  try {
    const p = parseArgs({ allowPositionals: true, options: { correspondance: { type: "string" }, appliquer: { type: "boolean" } } });
    valeurs = p.values;
    positionnels = p.positionals;
  } catch {
    throw new Refus(USAGE);
  }
  const chemin = positionnels[0];
  if (!chemin || positionnels.length > 1) throw new Refus(USAGE);
  const cheminCorrespondance = valeurs.correspondance ?? correspondanceParDefaut(chemin);
  const appliquer = valeurs.appliquer === true;

  try {
    if (dansLeDepot(chemin) || dansLeDepot(cheminCorrespondance)) {
      throw new Refus("Refusé : le classeur et le fichier de correspondance doivent rester hors du dépôt.");
    }
  } catch (e) {
    if (e instanceof Refus) throw e;
    throw new Refus("Classeur ou dossier de correspondance introuvable.");
  }
  const octets = lireOctets(chemin, "Classeur illisible.");

  let existante: Correspondance | undefined;
  if (existsSync(cheminCorrespondance)) {
    existante = lireCorrespondance(lireOctets(cheminCorrespondance, "Fichier de correspondance illisible.").toString("utf8"));
  } else if (appliquer) {
    throw new Refus("Pas de fichier de correspondance : lancez d'abord l'import à blanc (sans --appliquer).");
  }

  if (appliquer) {
    afficher(await importerClasseur(octets, existante!, true), true);
    return;
  }
  const lecture = await lireGrandLivre(octets);
  const biensConnus = (await db.select({ nom: bien.nom }).from(bien)).map((b) => b.nom);
  const complete = proposerCorrespondance([...lecture.lignes, ...lecture.diverses], existante, biensConnus);
  // Lisible par son seul propriétaire : le fichier contient des noms de comptes réels.
  writeFileSync(cheminCorrespondance, ecrireCorrespondance(complete), { mode: 0o600 });
  // `mode` ne vaut qu'à la création : un fichier déjà présent est remis en 0600 lui aussi.
  chmodSync(cheminCorrespondance, 0o600);
  afficher(await importerClasseur(octets, complete, false), false);
}

principal()
  .catch((e: unknown) => {
    if (e instanceof Refus || e instanceof ErreurClasseur) {
      console.error(e.message);
      process.exitCode = 2;
      return;
    }
    // Le message d'origine peut contenir des données (valeurs SQL…) : il n'est pas affiché.
    console.error("Erreur inattendue pendant l'import du classeur (détail non affiché : il pourrait contenir des données).");
    process.exitCode = 1;
  })
  .finally(() => fermerDb());

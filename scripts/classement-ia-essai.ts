// Essai à blanc du classement par l'IA locale : pnpm jg:classement-ia-essai [--limite N] [--modele nom]
// (en production : node dist/classement-ia-essai.js … dans le conteneur de l'appli ou du worker).
// Redemande à Ollama les groupes qu'il a déjà classés et qui ne sont pas encore relus, compare avec ce qui est en
// base, et affiche un bilan. N'ÉCRIT RIEN : ni règle, ni opération, ni journal d'audit. Sert à mesurer l'effet d'une
// nouvelle consigne (après une mise à jour) ou d'un autre modèle (`--modele`, qui doit déjà être chargé dans Ollama)
// avant de reclasser pour de bon (voir docs/exploitation.md, « Refaire passer l'IA »).
// Sortie : des compteurs et des noms de catégories seulement, jamais un libellé ni un montant.
// Codes de sortie : 0 = bilan affiché ; 1 = erreur (Ollama injoignable, base inaccessible) ; 2 = mauvais usage.
import "dotenv/config";
import { parseArgs } from "node:util";
import { essayerClassementIa } from "@/lib/comptes/classement-ia";
import { configOllama } from "@/lib/connecteurs/config";
import { fermerDb } from "@/lib/db";
import { creerClientOllama, obtenirClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { resumerErreur } from "@/lib/resume-erreur";

const USAGE = "Usage : pnpm jg:classement-ia-essai [--limite N] [--modele nom]";

async function principal(): Promise<void> {
  let values: { limite?: string; modele?: string };
  try {
    ({ values } = parseArgs({ options: { limite: { type: "string" }, modele: { type: "string" } } }));
  } catch {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  let limite: number | undefined;
  if (values.limite !== undefined) {
    limite = Number(values.limite);
    if (!Number.isSafeInteger(limite) || limite <= 0) {
      console.error(`--limite attend un entier positif.\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
  }
  const modele = values.modele?.trim();
  // Sans --modele : le client habituel (celui du worker). Avec : même Ollama, autre modèle, pour comparer.
  const ia = modele ? creerClientOllama({ ...configOllama(), modele }) : obtenirClientIa();

  // Ctrl-C interrompt l'appel en cours au lieu d'attendre sa fin.
  const arret = new AbortController();
  process.once("SIGINT", () => arret.abort());

  const debut = Date.now();
  const bilan = await essayerClassementIa(ia, { limite, signal: arret.signal, avantAppel: () => attendreIaLibre(arret.signal) });
  const secondes = Math.round((Date.now() - debut) / 1000);

  console.log("ESSAI À BLANC : rien n'a été modifié.");
  console.log(`  modèle                            : ${modele ?? configOllama().modele}`);
  console.log(`  groupes rejoués                   : ${bilan.groupes} (en ${secondes} s)`);
  console.log(`  même classement qu'en base        : ${bilan.inchanges}`);
  console.log(`  sans réponse lisible de l'IA      : ${bilan.replis}`);
  if (bilan.groupes === 0) {
    console.log("Aucun groupe classé par l'IA en attente de relecture : rien à rejouer.");
    return;
  }
  console.log("\nCe que l'IA répond maintenant (groupes par catégorie) :");
  console.log(`  ${"catégorie".padEnd(34)} ${"sûr".padStart(5)} ${"assez".padStart(5)} ${"peu".padStart(5)} ${"total".padStart(5)}`);
  for (const c of bilan.parCategorie) {
    const total = c.haute + c.moyenne + c.basse;
    console.log(`  ${c.categorie.padEnd(34)} ${String(c.haute).padStart(5)} ${String(c.moyenne).padStart(5)} ${String(c.basse).padStart(5)} ${String(total).padStart(5)}`);
  }
  if (bilan.deplacements.length > 0) {
    console.log("\nGroupes qui changeraient de catégorie (en base → essai) :");
    for (const d of bilan.deplacements) console.log(`  ${String(d.groupes).padStart(5)}  ${d.de} → ${d.vers}`);
  }
}

principal()
  .catch((e: unknown) => {
    console.error(`Erreur : ${resumerErreur(e)}\n${USAGE}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());

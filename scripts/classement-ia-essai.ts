// Essai à blanc du classement par l'IA locale : pnpm jg:classement-ia-essai [--limite N] [--modele nom] [--reflexion] [--lot N]
// (en production : node dist/classement-ia-essai.js … dans le conteneur de l'appli ou du worker).
// Redemande à Ollama les groupes qu'il a déjà classés et qui ne sont pas encore relus, compare avec ce qui est en
// base, et affiche un bilan. N'ÉCRIT RIEN : ni règle, ni opération, ni journal d'audit. Sert à mesurer l'effet d'une
// nouvelle consigne (après une mise à jour) ou d'un autre modèle (`--modele`, qui doit déjà être chargé dans Ollama)
// avant de reclasser pour de bon (voir docs/exploitation.md, « Refaire passer l'IA »).
// `--reflexion` laisse le modèle réfléchir avant de répondre (bien plus lent ; jusqu'à 10 min par appel) et `--lot N`
// change le nombre de groupes par appel (15 par défaut) : deux réglages que la tâche du worker n'utilise pas encore.
// Sortie : des compteurs et des noms de catégories seulement, jamais un libellé ni un montant.
// Codes de sortie : 0 = bilan affiché ; 1 = erreur (Ollama injoignable, base inaccessible) ; 2 = mauvais usage.
import "dotenv/config";
import { parseArgs } from "node:util";
import { essayerClassementIa, TAILLE_LOT_IA } from "@/lib/comptes/classement-ia";
import { configOllama } from "@/lib/connecteurs/config";
import { fermerDb } from "@/lib/db";
import { creerClientOllama, ErreurIaIndisponible, obtenirClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { resumerErreur } from "@/lib/resume-erreur";

const USAGE = "Usage : pnpm jg:classement-ia-essai [--limite N] [--modele nom] [--reflexion] [--lot N]";

const RAISONS: Record<ErreurIaIndisponible["raison"], string> = {
  delai: "délai de l'appel dépassé (le modèle met trop de temps : réduire --lot)",
  reseau: "connexion impossible ou coupée (NAS éteint, Ollama arrêté, appel interrompu)",
  serveur: "Ollama a répondu par une erreur (voir ses journaux sur le NAS)",
  configuration: "modèle absent d'Ollama ou accès refusé",
  inconnue: "non précisée",
};

/** Lit une option entière strictement positive ; `null` si elle est mal formée. */
function entierPositif(valeur: string | undefined): number | undefined | null {
  if (valeur === undefined) return undefined;
  const n = Number(valeur);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function principal(): Promise<void> {
  let values: { limite?: string; modele?: string; lot?: string; reflexion?: boolean };
  try {
    ({ values } = parseArgs({
      options: { limite: { type: "string" }, modele: { type: "string" }, lot: { type: "string" }, reflexion: { type: "boolean", default: false } },
    }));
  } catch {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const limite = entierPositif(values.limite);
  const tailleLot = entierPositif(values.lot);
  if (limite === null || tailleLot === null) {
    console.error(`--limite et --lot attendent un entier positif.\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const reflexion = values.reflexion === true;
  const modele = values.modele?.trim();
  // Sans --modele : le client habituel (celui du worker). Avec : même Ollama, autre modèle, pour comparer.
  const ia = modele ? creerClientOllama({ ...configOllama(), modele }) : obtenirClientIa();

  // Ctrl-C interrompt l'appel en cours au lieu d'attendre sa fin.
  const arret = new AbortController();
  process.once("SIGINT", () => arret.abort());

  const debut = Date.now();
  const bilan = await essayerClassementIa(ia, { limite, tailleLot, reflexion, signal: arret.signal, avantAppel: () => attendreIaLibre(arret.signal) });
  const secondes = Math.round((Date.now() - debut) / 1000);

  console.log("ESSAI À BLANC : rien n'a été modifié.");
  console.log(`  modèle                            : ${modele ?? configOllama().modele}`);
  console.log(`  réflexion / groupes par appel     : ${reflexion ? "oui" : "non"} / ${tailleLot ?? TAILLE_LOT_IA}`);
  console.log(`  groupes rejoués                   : ${bilan.groupes} (en ${secondes} s)`);
  console.log(`  même classement qu'en base        : ${bilan.inchanges}`);
  console.log(`  sans réponse lisible de l'IA      : ${bilan.replis}`);
  console.log(`  avec une décision proche du foyer : ${bilan.avecProches}`);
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
  if (bilan.diversParType.length > 0) {
    console.log("\nGroupes rangés en « Divers » par l'essai, par type d'opération :");
    console.log(`  ${"type".padEnd(14)} ${"avec décision proche".padStart(21)} ${"sans".padStart(6)}`);
    for (const d of bilan.diversParType) console.log(`  ${d.type.padEnd(14)} ${String(d.avecProches).padStart(21)} ${String(d.sansProches).padStart(6)}`);
  }
  if (bilan.deplacements.length > 0) {
    console.log("\nGroupes qui changeraient de catégorie (en base → essai) :");
    for (const d of bilan.deplacements) console.log(`  ${String(d.groupes).padStart(5)}  ${d.de} → ${d.vers}`);
  }
}

principal()
  .catch((e: unknown) => {
    // Pour une panne d'Ollama, la raison (mots fixes, aucune donnée) évite de chercher au hasard.
    if (e instanceof ErreurIaIndisponible) console.error(`Ollama n'a pas répondu, raison : ${RAISONS[e.raison]}`);
    console.error(`Erreur : ${resumerErreur(e)}\n${USAGE}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());

// Essai à blanc du classement par l'IA : pnpm jg:classement-ia-essai [--limite N] [--modele nom] [--reflexion] [--lot N] [--claude]
// (en production : node dist/classement-ia-essai.js … dans le conteneur de l'appli ou du worker).
// Redemande à l'IA les groupes qu'elle a déjà classés et qui ne sont pas encore relus, compare avec ce qui est en
// base, et affiche un bilan. N'ÉCRIT NI RÈGLE, NI OPÉRATION, NI JOURNAL D'AUDIT. Sert à mesurer l'effet d'une nouvelle
// consigne, d'un autre modèle ou d'un autre moteur avant de reclasser pour de bon (voir docs/exploitation.md,
// « Refaire passer l'IA »).
//
// Sans `--claude` : l'IA locale (Ollama). `--modele` essaie un autre modèle, déjà chargé dans Ollama ; `--reflexion`
// laisse le modèle réfléchir avant de répondre (bien plus lent ; jusqu'à 10 min par appel) ; `--lot N` change le nombre
// de groupes par appel (15 par défaut).
//
// Avec `--claude` : Claude (API Anthropic), pour les seuls groupes dont le libellé est un paiement par carte ou un
// prélèvement ; les autres ne sont pas rejoués et rien d'eux ne sort. ATTENTION : cet essai envoie ces libellés
// (normalisés, sans chiffres) hors du réseau local et DÉPENSE sur le budget Claude du mois, compté dans le plafond.
// Il ne regarde pas JG_CLASSEMENT_CLAUDE : le drapeau `--claude` est l'intention. Il faut une clé API enregistrée
// (`anthropic.cle_api`). `--modele` choisit alors le modèle Claude (sinon JG_CLAUDE_MODELE_CLASSEMENT, sinon
// JG_CLAUDE_MODELE) ; `--lot N` vaut 30 par défaut et 50 au plus (au-delà, la réponse serait coupée et chaque lot
// payé pour rien) ; sans `--limite`, 60 groupes au plus sont rejoués (garde-fou de dépense : donner `--limite` pour en
// rejouer davantage) ; `--reflexion` n'a pas de sens ici (code 2). La dépense de l'essai est affichée même s'il
// s'interrompt (budget atteint, panne, Ctrl-C).
//
// Sortie : des compteurs et des noms de catégories seulement, jamais un libellé ni un montant d'opération.
// Codes de sortie : 0 = bilan affiché ; 1 = erreur (IA injoignable, clé absente, budget atteint, base inaccessible) ;
// 2 = mauvais usage.
import "dotenv/config";
import { parseArgs } from "node:util";
import { consommationDuMois, plafondMensuel } from "@/lib/assistant/consommation";
import { essayerClassementClaude, TAILLE_LOT_CLAUDE } from "@/lib/comptes/classement-claude";
import { essayerClassementIa, TAILLE_LOT_IA, type BilanEssaiIa, type ReponseClassements } from "@/lib/comptes/classement-ia";
import { configClaude, configOllama } from "@/lib/connecteurs/config";
import { fermerDb } from "@/lib/db";
import { env } from "@/lib/env";
import { creerClientClaude } from "@/lib/ia/claude";
import { creerClientOllama, ErreurIaIndisponible, obtenirClientIa } from "@/lib/ia/ollama";
import { attendreIaLibre } from "@/lib/ia/priorite";
import { resumerErreur } from "@/lib/resume-erreur";

const USAGE = "Usage : pnpm jg:classement-ia-essai [--limite N] [--modele nom] [--reflexion] [--lot N] [--claude]";

/** Avec --claude : groupes rejoués sans --limite, et taille de lot maximale. */
const LIMITE_CLAUDE_PAR_DEFAUT = 60;
const LOT_CLAUDE_MAX = 50;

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

/** Microdollars → « 1,23 $ » (budget Claude ; ce n'est pas un montant d'opération bancaire). */
const dollars = (microdollars: number) => `${(microdollars / 1_000_000).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

/** Affiche le bilan : compteurs, puis répartition par catégorie, puis déplacements. */
function afficherBilan(bilan: BilanEssaiIa, entete: string[], secondes: number): void {
  console.log("ESSAI À BLANC : aucune règle ni opération n'a été modifiée.");
  for (const l of entete) console.log(l);
  console.log(`  groupes rejoués                   : ${bilan.groupes} (en ${secondes} s)`);
  console.log(`  même classement qu'en base        : ${bilan.inchanges}`);
  console.log(`  sans réponse lisible de l'IA      : ${bilan.replis}`);
  // Compteurs des exemples du foyer : seulement pour l'IA locale (Claude ne les reçoit jamais).
  if (bilan.avecProches !== undefined) console.log(`  avec une décision proche du foyer : ${bilan.avecProches}`);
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
  if (bilan.diversParType && bilan.diversParType.length > 0) {
    console.log("\nGroupes rangés en « Divers » par l'essai, par type d'opération :");
    console.log(`  ${"type".padEnd(14)} ${"avec décision proche".padStart(21)} ${"sans".padStart(6)}`);
    for (const d of bilan.diversParType) console.log(`  ${d.type.padEnd(14)} ${String(d.avecProches).padStart(21)} ${String(d.sansProches).padStart(6)}`);
  }
  if (bilan.deplacements.length > 0) {
    console.log("\nGroupes qui changeraient de catégorie (en base → essai) :");
    for (const d of bilan.deplacements) console.log(`  ${String(d.groupes).padStart(5)}  ${d.de} → ${d.vers}`);
  }
}

async function principal(): Promise<void> {
  let values: { limite?: string; modele?: string; lot?: string; reflexion?: boolean; claude?: boolean };
  try {
    ({ values } = parseArgs({
      options: {
        limite: { type: "string" },
        modele: { type: "string" },
        lot: { type: "string" },
        reflexion: { type: "boolean", default: false },
        claude: { type: "boolean", default: false },
      },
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
  const modele = values.modele?.trim() || undefined;
  if (values.claude === true && reflexion) {
    console.error(`--reflexion ne s'applique qu'à l'IA locale : à retirer avec --claude.\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (values.claude === true && tailleLot !== undefined && tailleLot > LOT_CLAUDE_MAX) {
    console.error(`Avec --claude, --lot ne dépasse pas ${LOT_CLAUDE_MAX}.\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  // Ctrl-C interrompt l'essai au lieu d'attendre sa fin (entre deux lots pour Claude, dans l'appel pour Ollama).
  const arret = new AbortController();
  process.once("SIGINT", () => arret.abort());
  const debut = Date.now();
  const secondes = () => Math.round((Date.now() - debut) / 1000);

  if (values.claude === true) {
    const config = await configClaude();
    if (!config) {
      console.error("Aucune clé API Claude n'est enregistrée : pnpm jg:secret anthropic.cle_api (valeur sur l'entrée standard).");
      process.exitCode = 1;
      return;
    }
    const modeleClaude = modele ?? env().JG_CLAUDE_MODELE_CLASSEMENT ?? config.modele;
    const avant = await consommationDuMois();
    console.log("Cet essai envoie à Claude les libellés (sans chiffres) des paiements par carte et des prélèvements non relus,");
    console.log(`et dépense sur le budget Claude du mois (déjà ${dollars(avant)} sur ${dollars(plafondMensuel())}).\n`);
    const client = creerClientClaude<ReponseClassements>({ cleApi: config.cleApi, modele: modeleClaude });
    try {
      const bilan = await essayerClassementClaude(client, { limite: limite ?? LIMITE_CLAUDE_PAR_DEFAUT, tailleLot, signal: arret.signal });
      afficherBilan(
        bilan,
        [
          `  moteur / modèle                   : Claude / ${modeleClaude}`,
          `  groupes par appel                 : ${tailleLot ?? TAILLE_LOT_CLAUDE}`,
          `  groupes concernés                 : cartes et prélèvements des relevés, ${limite ?? LIMITE_CLAUDE_PAR_DEFAUT} au plus`,
        ],
        secondes(),
      );
    } finally {
      // Affichée même si l'essai s'interrompt : ce qui est parti est payé.
      console.log(`\nDépense de cet essai : ${dollars((await consommationDuMois()) - avant)} (comptée dans le plafond du mois).`);
    }
    return;
  }

  // Sans --modele : le client habituel (celui du worker). Avec : même Ollama, autre modèle, pour comparer.
  const ia = modele ? creerClientOllama({ ...configOllama(), modele }) : obtenirClientIa();
  const bilan = await essayerClassementIa(ia, { limite, tailleLot, reflexion, signal: arret.signal, avantAppel: () => attendreIaLibre(arret.signal) });
  afficherBilan(
    bilan,
    [
      `  moteur / modèle                   : Ollama / ${modele ?? configOllama().modele}`,
      `  réflexion / groupes par appel     : ${reflexion ? "oui" : "non"} / ${tailleLot ?? TAILLE_LOT_IA}`,
    ],
    secondes(),
  );
}

principal()
  .catch((e: unknown) => {
    // Pour une panne d'Ollama, la raison (mots fixes, aucune donnée) évite de chercher au hasard.
    if (e instanceof ErreurIaIndisponible) console.error(`Ollama n'a pas répondu, raison : ${RAISONS[e.raison]}`);
    console.error(`Erreur : ${resumerErreur(e)}\n${USAGE}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());

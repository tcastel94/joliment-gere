// Verdict automatique des questions de référence (script `jg:questions-reference`) et garde « fichier hors du dépôt ».
// Fonctions sans accès à la base ni au réseau, testées dans tests/unit/questions-reference.test.ts.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { relative, isAbsolute } from "node:path";
import type { ResultatQuestion } from "./moteur";

export type Verdict = "juste" | "rien_trouve" | "a_relire";

/** Minuscules sans accents, pour comparer sans se soucier de la casse ni des diacritiques. */
function normaliser(t: string): string {
  return t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * « juste » : réponse qui contient tous les mots attendus ET cite la source attendue (expéditeur, objet ou titre) ;
 * « rien_trouve » : l'assistant a dit qu'il n'avait rien trouvé ; « a_relire » : tout le reste (à juger à la main).
 */
export function noterReponse(r: ResultatQuestion, attendu: string[], source: string): Verdict {
  if (r.type === "rien_trouve") return "rien_trouve";
  if (r.type !== "reponse") return "a_relire";
  const texte = normaliser(r.texte);
  if (!attendu.every((m) => texte.includes(normaliser(m)))) return "a_relire";
  const voulu = normaliser(source);
  const cite = r.sources.some((s) => {
    const src = s.source;
    const champs = src.type === "mail" ? [src.objet, src.expediteur] : [src.titre];
    return champs.some((c) => normaliser(c).includes(voulu));
  });
  return cite ? "juste" : "a_relire";
}

/** Racine du dépôt git courant (ou le dossier courant si git est absent, ex. dans le conteneur). */
function racineDuDepot(): string {
  try {
    const sortie = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return realpathSync(sortie.trim());
  } catch {
    return realpathSync(process.cwd());
  }
}

/** Vrai si le chemin réel (liens symboliques résolus) est à l'intérieur du dépôt. */
export function estDansLeDepot(fichier: string): boolean {
  const reel = realpathSync(fichier);
  const rel = relative(racineDuDepot(), reel);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

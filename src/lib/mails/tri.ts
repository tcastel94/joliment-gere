// Tri des mails collectés : « foyer » (à indexer, pièces jointes envoyées à Paperless), « écarté » (publicité,
// newsletters) ou « à vérifier » (doute). Ordre de décision de `classerMail` :
//   1. l'expéditeur est la boîte du foyer elle-même → foyer ;
//   2. règle « expéditeur » (adresse exacte), puis règle « domaine » ;
//   3. sinon Ollama (IA locale) sur l'expéditeur, l'objet et les 300 premiers mots ; confiance < 0,85 → à vérifier.
// Règle de domaine : on compare le domaine de l'expéditeur (minuscules) à la valeur de la règle ; une règle sur
// `exemple.test` couvre aussi `news.exemple.test` (sous-domaine), jamais `contreexemple.test`. Si plusieurs règles de
// domaine s'appliquent, la plus précise (la plus longue) gagne.
// L'IA n'est jamais décisive sur une réponse illisible : le mail part dans « à vérifier ». Une IA indisponible
// (`ErreurIaIndisponible`) est propagée : le mail reste « à classer ». Aucun contenu de mail n'est journalisé.
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { mail, pieceJointe, type RegleTri } from "@/lib/db/schema";
import { ErreurIaReponseInvalide, type ClientIa } from "@/lib/ia/ollama";
import { ajouterTeleversement } from "@/lib/documents/televersement";
import { raisonPieceNonPriseEnCharge } from "@/lib/mails/pieces";

export const SEUIL_CONFIANCE_TRI = 0.85;
const MOTS_MAX_ENVOYES_A_L_IA = 300;
const DELAI_IA_MS = 60_000;

export type MailATrier = {
  expediteur: string;
  objet: string;
  texte: string;
  entetes: { listUnsubscribe: boolean; precedence: string | null };
};
export type DecisionTri = { statut: "foyer" | "ecarte" | "a_verifier"; par: "regle" | "ia" };

const schemaReponse = z.object({ categorie: z.enum(["foyer", "publicite"]), confiance: z.number().min(0).max(1) });

const SYSTEME = `Tu tries le courrier électronique d'un foyer français (un couple) pour son assistant administratif.
Réponds uniquement par un objet JSON : {"categorie": "foyer" ou "publicite", "confiance": nombre entre 0 et 1}.
- "foyer" : tout ce qui touche à la vie administrative et financière du foyer : factures (énergie, eau, internet, téléphone), banques, assurances, impôts et administrations, caisses (retraite, santé, allocations), loyers, agences immobilières, notaires, syndics, employeurs, médecins, écoles, courriers personnels.
- "publicite" : publicités, promotions, soldes, newsletters, démarchage commercial, notifications de réseaux sociaux, enquêtes de satisfaction.
"confiance" exprime ta certitude : 1 si tu es sûr, moins de 0,85 si tu hésites.`;

/** Adresse nue en minuscules, extraite d'un en-tête From (« Nom <a@b.c> », « Nom a@b.c » ou « a@b.c »). */
export function adresseNue(expediteur: string): string {
  const entre = /<([^<>]*)>/.exec(expediteur);
  if (entre) return entre[1]!.trim().toLowerCase();
  // Sans chevrons (« Nom adresse@x ») : dernier mot contenant « @ ».
  const mots = expediteur.trim().split(/\s+/).filter((w) => w.includes("@"));
  return (mots.at(-1) ?? expediteur).trim().toLowerCase();
}

/** Domaine d'une adresse en minuscules, ou chaîne vide. */
export function domaineDe(adresse: string): string {
  const i = adresse.lastIndexOf("@");
  return i < 0 ? "" : adresse.slice(i + 1).trim();
}

function premiersMots(texte: string, n: number): string {
  return texte.split(/\s+/).filter(Boolean).slice(0, n).join(" ");
}

/** Décision des règles (expéditeur puis domaine) ou null si aucune ne s'applique. */
function decisionDesRegles(adresse: string, regles: RegleTri[]): "foyer" | "ecarte" | null {
  const exacte = regles.find((r) => r.type === "expediteur" && r.valeur.toLowerCase() === adresse);
  if (exacte) return exacte.decision;
  const domaine = domaineDe(adresse);
  if (!domaine) return null;
  const candidates = regles
    .filter((r) => r.type === "domaine")
    .map((r) => ({ v: r.valeur.toLowerCase(), d: r.decision }))
    .filter((r) => domaine === r.v || domaine.endsWith(`.${r.v}`))
    .sort((a, b) => b.v.length - a.v.length);
  return candidates[0]?.d ?? null;
}

/** Décision sans IA (boîte du foyer, règles expéditeur puis domaine) ou null. */
export function decisionParRegles(expediteur: string, regles: RegleTri[], boite: string | null): DecisionTri | null {
  const adresse = adresseNue(expediteur);
  if (boite && adresse === boite.trim().toLowerCase()) return { statut: "foyer", par: "regle" };
  const parRegle = decisionDesRegles(adresse, regles);
  return parRegle ? { statut: parRegle, par: "regle" } : null;
}

export async function classerMail(
  m: MailATrier,
  regles: RegleTri[],
  ia: ClientIa,
  boite: string | null,
  signal?: AbortSignal,
): Promise<DecisionTri> {
  const parRegle = decisionParRegles(m.expediteur, regles, boite);
  if (parRegle) return parRegle;

  const utilisateur = [
    `Expéditeur : ${m.expediteur}`,
    `Objet : ${m.objet}`,
    `Désinscription proposée : ${m.entetes.listUnsubscribe ? "oui" : "non"}`,
    `Envoi en masse (Precedence) : ${m.entetes.precedence ?? "non"}`,
    `Début du texte :\n${premiersMots(m.texte, MOTS_MAX_ENVOYES_A_L_IA)}`,
  ].join("\n");
  let reponse: z.infer<typeof schemaReponse>;
  try {
    reponse = await ia.discuterJson({ systeme: SYSTEME, utilisateur, schema: schemaReponse, signal, delaiMs: DELAI_IA_MS });
  } catch (e) {
    if (e instanceof ErreurIaReponseInvalide) return { statut: "a_verifier", par: "ia" };
    throw e; // ErreurIaIndisponible et autres : le mail reste « à classer »
  }
  if (reponse.confiance < SEUIL_CONFIANCE_TRI) return { statut: "a_verifier", par: "ia" };
  return { statut: reponse.categorie === "foyer" ? "foyer" : "ecarte", par: "ia" };
}

type Executeur = Pick<typeof db, "select" | "update" | "insert" | "transaction">;

/**
 * Applique une décision de tri (règle, IA ou humain). Idempotente et réversible :
 * - `foyer` : chaque pièce jointe `en_attente_tri` devient un téléversement (origine = la pièce) ; la pièce passe à
 *   `a_envoyer`, garde l'id du téléversement et perd son contenu (il vit désormais dans le téléversement) ; la date du
 *   mail est transmise à Paperless comme date du document. Une pièce dans un format non pris en charge passe à
 *   `non_pris_en_charge` (contenu effacé) sans jamais être envoyée. Les pièces
 *   déjà en file ou envoyées ne sont pas retouchées : rejouer ne duplique rien.
 * - `ecarte` : les pièces gardent leur contenu (`en_attente_tri`) pour qu'un repêchage humain puisse les envoyer ;
 *   celles déjà mises en file (foyer puis écarté) restent suivies par la file d'envoi.
 * Une seule transaction (imbriquée si `tx` en est une).
 */
export async function appliquerDecision(
  mailId: string,
  statut: "foyer" | "ecarte",
  par: "regle" | "ia" | "humain",
  tx: Executeur = db,
): Promise<void> {
  await tx.transaction(async (t) => {
    const [m] = await t.select({ id: mail.id, dateMail: mail.dateMail }).from(mail).where(eq(mail.id, mailId)).for("update");
    await t.update(mail).set({ statut, statutPar: par, majAt: sql`now()` }).where(eq(mail.id, mailId));
    if (statut !== "foyer") return;
    const pieces = await t.select().from(pieceJointe).where(eq(pieceJointe.mailId, mailId));
    for (const p of pieces) {
      if (p.statut !== "en_attente_tri" || !p.contenu) continue;
      // Pièce enregistrée avant la règle « non pris en charge » : jamais envoyée, contenu effacé.
      if (raisonPieceNonPriseEnCharge(p) !== null) {
        await t.update(pieceJointe).set({ statut: "non_pris_en_charge", contenu: null }).where(eq(pieceJointe.id, p.id));
        continue;
      }
      const televersementId = await ajouterTeleversement(
        { origine: "piece_jointe", origineId: p.id, nom: p.nom, typeMime: p.typeMime, contenu: p.contenu, dateDocument: m?.dateMail ?? null },
        t,
      );
      await t.update(pieceJointe).set({ statut: "a_envoyer", televersementId, contenu: null }).where(eq(pieceJointe.id, p.id));
    }
  });
}

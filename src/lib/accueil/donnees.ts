// Données de la page d'accueil : tout ce que le tableau de bord affiche, calculé par de simples requêtes SQL et par la
// configuration locale. Aucun appel réseau (ni Ollama, ni Paperless, ni Gmail, ni Drive) : l'état d'une connexion se
// déduit de la présence de son secret ou de son URL et de la table `execution_tache`. Les chiffres des documents et la
// règle « relève terminée » viennent de `resumeDocuments` (comme l'écran Documents) : une ancienne version remplacée
// n'est jamais comptée ni listée.
import { TZDate } from "@date-fns/tz";
import { and, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ZONE_PARIS } from "@/lib/dates";
import { db } from "@/lib/db";
import { document, executionTache, mail, question, utilisateur, type ETATS_QUESTION } from "@/lib/db/schema";
import { configClaude, configDrive, configImap, configPaperless } from "@/lib/connecteurs/config";
import { compterEtat, resumeDocuments } from "@/lib/documents/etat";

export type EtatConnexion = {
  nom: "Gmail" | "Google Drive" | "Archive" | "Assistant local" | "Claude (secours)";
  etat: "ok" | "attention" | "inactif";
  texte: string;
};

export type EtatQuestion = (typeof ETATS_QUESTION)[number];

export type DonneesAccueil = {
  nom: string;
  /** « dimanche 29 novembre » (heure de Paris), capitalisée à l'affichage. */
  dateDuJour: string;
  phrase: string;
  installation:
    /** `boiteBranchee` : la boîte est configurée mais sa première relève n'a pas encore eu lieu. */
    | { etat: "pas_branchee"; documents: number; boiteBranchee: boolean }
    | { etat: "en_cours"; releves: number; total: number; part: number }
    | { etat: "terminee"; gardes: number; documents: number; consultables: number };
  aVerifier: number;
  connexions: EtatConnexion[];
  recents: { type: "mail" | "document"; id: string; titre: string; origine: "Mail" | "Drive" | "Dépôt"; arriveLe: Date }[];
  questions: { id: string; texte: string; etat: EtatQuestion; reponse: string | null; qui: string; poseeLe: Date }[];
};

const LONGUEUR_REPONSE = 140;
const PREFIXE_OLLAMA = "Ollama injoignable";

/** « à l'instant », « il y a 12 min », « il y a 2 h », « hier », « il y a 3 jours ». */
export function dureeRelative(depuis: Date, maintenant: Date): string {
  const secondes = Math.max(0, Math.floor((maintenant.getTime() - depuis.getTime()) / 1000));
  if (secondes < 60) return "à l'instant";
  const minutes = Math.floor(secondes / 60);
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.floor(minutes / 60);
  if (heures < 24) return `il y a ${heures} h`;
  const jours = Math.floor(heures / 24);
  if (jours < 2) return "hier";
  return `il y a ${jours} jours`;
}

/** Durée sans « il y a », pour « depuis … » ; « à l'instant » devient « un instant ». */
function dureeSansIlYA(depuis: Date, maintenant: Date): string {
  const d = dureeRelative(depuis, maintenant);
  if (d === "à l'instant") return "un instant";
  return d.replace(/^il y a /, "");
}

/** Coupe sur une frontière de caractère (jamais au milieu d'un caractère composé de plusieurs unités UTF-16). */
function tronquer(texte: string, max: number): string {
  const caracteres = Array.from(texte);
  return caracteres.length <= max ? texte : `${caracteres.slice(0, max).join("")}…`;
}

/** Une configuration absente OU illisible (secret corrompu) compte comme « non branché », sans jamais lever. */
export async function branche(lire: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await lire()) !== null;
  } catch {
    return false;
  }
}

type Tache = typeof executionTache.$inferSelect;

/** Panne : une erreur plus récente que la dernière réussite (ou une erreur sans aucune réussite). */
function enPanne(t: Tache | undefined, filtre?: (erreur: string) => boolean): boolean {
  if (!t?.derniereErreurAt || !t.derniereErreur) return false;
  if (filtre && !filtre(t.derniereErreur)) return false;
  return !t.derniereReussiteAt || t.derniereErreurAt > t.derniereReussiteAt;
}

export async function donneesAccueil(utilisateurId: string, maintenant: Date = new Date()): Promise<DonneesAccueil> {
  // Versions actuelles seulement (les fragments d'une version remplacée sont supprimés à l'indexation).
  const actuel = isNull(document.remplacePar);
  const driveOuDepot = and(inArray(document.origine, ["drive", "depot"]), actuel);
  const [etat, resume, [moi], taches, [docsOrigine], [docsIndexes], configs, recentsMails, recentsDocs, questions] =
    await Promise.all([
      compterEtat(),
      resumeDocuments(),
      db.select({ nom: utilisateur.nomAffiche }).from(utilisateur).where(eq(utilisateur.id, utilisateurId)),
      db.select().from(executionTache),
      db.select({ n: count() }).from(document).where(driveOuDepot),
      db.select({ n: count() }).from(document).where(and(isNotNull(document.indexeAt), actuel)),
      Promise.all([branche(configImap), branche(configDrive), branche(configPaperless), branche(configClaude)]),
      db
        .select({ id: mail.id, titre: mail.objet, arriveLe: mail.creeAt })
        .from(mail)
        .where(eq(mail.statut, "foyer"))
        .orderBy(desc(mail.creeAt), desc(mail.id))
        .limit(5),
      db
        .select({ id: document.id, titre: document.titre, origine: document.origine, arriveLe: document.creeAt })
        .from(document)
        .where(driveOuDepot)
        .orderBy(desc(document.creeAt), desc(document.id))
        .limit(5),
      db
        .select({ id: question.id, texte: question.texte, etat: question.etat, reponse: question.reponse, qui: utilisateur.nomAffiche, poseeLe: question.creeAt })
        .from(question)
        .innerJoin(utilisateur, eq(utilisateur.id, question.utilisateurId))
        .orderBy(desc(question.creeAt), desc(question.id))
        .limit(3),
    ]);
  const [gmail, drive, paperless, claude] = configs;
  const tache = (nom: string) => taches.find((t) => t.nom === nom);

  // Installation : trois états selon la boîte (spec §5), avec la même règle « relève terminée » que l'écran Documents
  // (`resumeDocuments` : tant qu'une boîte a encore de l'historique à relever, c'est « en cours »).
  const total = etat.mails.boite;
  let installation: DonneesAccueil["installation"];
  if (total === null || total <= 0 || resume.releveTerminee === null) {
    installation = { etat: "pas_branchee", documents: docsOrigine?.n ?? 0, boiteBranchee: gmail };
  } else if (!resume.releveTerminee) {
    const releves = etat.mails.recus;
    installation = { etat: "en_cours", releves, total, part: Math.min(1, releves / total) };
  } else {
    installation = {
      etat: "terminee",
      gardes: etat.mails.foyer,
      documents: resume.archives,
      consultables: etat.mails.indexes + (docsIndexes?.n ?? 0),
    };
  }

  // Connexions, toujours dans cet ordre. `depuis` = dernière réussite connue (sinon null) pour le texte de panne.
  type Brouillon = { nom: EtatConnexion["nom"]; branche: boolean; taches: Tache[]; panne: boolean; ok: string; absent: string };
  const lire = (noms: string[]) => noms.map(tache).filter((t): t is Tache => t !== undefined);
  const ollama = lire(["tri-mails", "indexation", "classement-ia"]);
  const brouillons: Brouillon[] = [
    { nom: "Gmail", branche: gmail, taches: lire(["releve-mails"]), panne: enPanne(tache("releve-mails")), ok: installation.etat === "en_cours" ? "En cours" : installation.etat === "pas_branchee" ? "En attente de la première relève" : "À jour", absent: "Non branché" },
    { nom: "Google Drive", branche: drive, taches: lire(["synchro-drive"]), panne: enPanne(tache("synchro-drive")), ok: "À jour", absent: "Non branché" },
    { nom: "Archive", branche: paperless, taches: lire(["envoi-paperless"]), panne: enPanne(tache("envoi-paperless")), ok: "À jour", absent: "Non branché" },
    // Ollama a toujours une configuration par défaut : il est considéré comme branché.
    { nom: "Assistant local", branche: true, taches: ollama, panne: ollama.some((t) => enPanne(t, (e) => e.startsWith(PREFIXE_OLLAMA))), ok: "Prêt", absent: "Non branché" },
    { nom: "Claude (secours)", branche: claude, taches: [], panne: false, ok: "Prêt, sur votre accord", absent: "Non activé" },
  ];
  /** Instant de référence d'une panne : dernière réussite, ou à défaut la première erreur connue. */
  const referencePanne = (b: Brouillon): { depuis: Date | null; tri: number } => {
    const pannes = b.taches.filter((t) => enPanne(t, b.nom === "Assistant local" ? (e) => e.startsWith(PREFIXE_OLLAMA) : undefined));
    const reussites = pannes.map((t) => t.derniereReussiteAt).filter((d): d is Date => d !== null);
    const depuis = reussites.length === pannes.length && reussites.length > 0 ? new Date(Math.max(...reussites.map((d) => d.getTime()))) : null;
    const tri = depuis?.getTime() ?? Math.min(...pannes.map((t) => t.derniereErreurAt!.getTime()));
    return { depuis, tri };
  };
  const pannes: { nom: EtatConnexion["nom"]; depuis: Date | null; tri: number }[] = [];
  const connexions: EtatConnexion[] = brouillons.map((b) => {
    if (!b.branche) return { nom: b.nom, etat: "inactif", texte: b.absent };
    if (b.panne) {
      const ref = referencePanne(b);
      pannes.push({ nom: b.nom, ...ref });
      return { nom: b.nom, etat: "attention", texte: ref.depuis ? `Ne répond pas depuis ${dureeSansIlYA(ref.depuis, maintenant)}` : "Ne répond pas" };
    }
    return { nom: b.nom, etat: "ok", texte: b.ok };
  });

  // Phrase d'état : panne la plus ancienne, puis mails à vérifier, puis premier passage, sinon tout va bien.
  const aVerifier = etat.mails.aVerifier;
  let phrase: string;
  if (pannes.length > 0) {
    const p = pannes.reduce((a, b) => (b.tri < a.tri ? b : a));
    phrase = p.depuis ? `${p.nom} ne répond pas depuis ${dureeSansIlYA(p.depuis, maintenant)}.` : `${p.nom} ne répond pas.`;
  } else if (aVerifier > 0) {
    phrase = aVerifier === 1 ? "1 mail attend votre avis." : `${aVerifier} mails attendent votre avis.`;
  } else if (installation.etat === "en_cours") {
    phrase = "Vos documents s'installent tranquillement. Rien d'urgent aujourd'hui.";
  } else {
    phrase = "Tout est à jour. Joliment géré.";
  }

  const recents = [
    ...recentsMails.map((m) => ({ type: "mail" as const, id: m.id, titre: m.titre.trim() || "(sans objet)", origine: "Mail" as const, arriveLe: m.arriveLe })),
    ...recentsDocs.map((d) => ({ type: "document" as const, id: d.id, titre: d.titre, origine: d.origine === "drive" ? ("Drive" as const) : ("Dépôt" as const), arriveLe: d.arriveLe })),
  ]
    .sort((a, b) => b.arriveLe.getTime() - a.arriveLe.getTime())
    .slice(0, 5);

  return {
    nom: moi?.nom ?? "",
    dateDuJour: format(new TZDate(maintenant, ZONE_PARIS), "EEEE d MMMM", { locale: fr }),
    phrase,
    installation,
    aVerifier,
    connexions,
    recents,
    questions: questions.map((q) => ({
      id: q.id,
      texte: q.texte,
      etat: q.etat,
      reponse: q.etat === "repondue" && q.reponse ? tronquer(q.reponse, LONGUEUR_REPONSE) : null,
      qui: q.qui,
      poseeLe: q.poseeLe,
    })),
  };
}

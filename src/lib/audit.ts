// Journal d'audit : écriture d'entrées inaltérables (les triggers SQL interdisent modification et suppression).
import { db } from "@/lib/db";
import { journalAudit } from "@/lib/db/schema";

/** Actions du bloc 0, puis de l'assistant (bloc 1a), puis des comptes et des crédits (bloc 2a) ; les blocs suivants étendront cette union. */
export type ActionAudit =
  | "connexion.reussie"
  | "connexion.echec"
  | "connexion.verrouillee"
  | "deconnexion"
  | "deconnexion.partout"
  | "theme.modifie"
  // Assistant : détails = questionId, modele, fragments (nombre)… jamais le texte de la question ni la réponse.
  | "assistant.question"
  | "assistant.secours_claude"
  | "assistant.secours_refuse"
  | "reglage.secours_claude"
  // Dépôt d'un document depuis l'appli : détails = taille (octets) uniquement, jamais le nom du fichier.
  | "document.depose"
  // Décision humaine sur un mail (À vérifier / Écartés) : détails = mailId, decision, regle (booléen). Ni adresse ni objet.
  | "mail.tri_manuel"
  // Import d'un relevé bancaire : détails = compteurs (lues, ajoutees…) et résultat du contrôle. Ni libellé, ni montant,
  // ni nom de fichier, ni numéro de compte.
  | "comptes.import"
  // Classement d'opérations par un utilisateur (groupe ou reclassement) : détails = compteurs (operations, regles) et
  // ids de catégorie ; jamais un libellé ni un montant.
  | "comptes.classement"
  // Classement automatique par l'IA locale (tâche du worker, sans utilisateur) : détails = compteurs (groupes,
  // operations). Ni libellé, ni montant, ni nom de catégorie.
  | "comptes.classement_ia"
  // Confirmation d'un transfert interne : détails = nombre de règles créées. Ni libellé ni montant.
  | "comptes.virement"
  // Import du grand livre du classeur (ligne de commande, sans utilisateur) : détails = compteurs uniquement (lues,
  // importees, nouvelles, supprimees…). Ni libellé, ni montant, ni nom de compte, ni nom de fichier.
  | "comptes.import_classeur"
  // Fiches de crédit (enregistrement ou modification, validation, rattachement des prélèvements) : détails = compteurs
  // et indicateurs seulement (echeances, modification, operations, regles…). Ni montant, ni libellé, ni banque.
  | "credits.enregistrement"
  | "credits.validation"
  | "credits.rattachement";

/** Erreur levée quand les détails contiendraient une donnée sensible (le message ne cite jamais la valeur). */
export class ErreurAudit extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurAudit";
  }
}

/**
 * Sous-chaînes interdites dans les clés des détails (insensible à la casse, à toute profondeur). Règle volontairement
 * large, imposée par le plan : « mot » (pour mot_de_passe, motDePasse…) rejette aussi des clés anodines comme `motif`
 * ou `moteur`. Choisir un autre nom de clé (`raison`, `moteurRecherche` → `recherche`) plutôt que d'assouplir la règle.
 */
const MOTIFS_INTERDITS = ["mot", "password", "secret", "jeton", "token"];

/** Cherche récursivement une clé interdite ; renvoie son nom ou undefined. */
function cleInterdite(valeur: unknown): string | undefined {
  if (Array.isArray(valeur)) {
    for (const v of valeur) {
      const k = cleInterdite(v);
      if (k) return k;
    }
  } else if (valeur !== null && typeof valeur === "object") {
    for (const [cle, v] of Object.entries(valeur)) {
      const bas = cle.toLowerCase();
      if (MOTIFS_INTERDITS.some((m) => bas.includes(m))) return cle;
      const k = cleInterdite(v);
      if (k) return k;
    }
  }
  return undefined;
}

export async function journaliser(e: {
  utilisateurId: string | null;
  action: ActionAudit;
  cible?: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  const details = e.details ?? {};
  const interdite = cleInterdite(details);
  if (interdite) throw new ErreurAudit(`Clé interdite dans les détails d'audit : « ${interdite} »`);
  await db.insert(journalAudit).values({ utilisateurId: e.utilisateurId, action: e.action, cible: e.cible ?? null, details });
}

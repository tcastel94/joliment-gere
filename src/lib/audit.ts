// Journal d'audit : écriture d'entrées inaltérables (les triggers SQL interdisent modification et suppression).
import { db } from "@/lib/db";
import { journalAudit } from "@/lib/db/schema";

/** Actions du bloc 0 ; les blocs suivants étendront cette union. */
export type ActionAudit =
  | "connexion.reussie"
  | "connexion.echec"
  | "connexion.verrouillee"
  | "deconnexion"
  | "deconnexion.partout"
  | "theme.modifie";

/** Erreur levée quand les détails contiendraient une donnée sensible (le message ne cite jamais la valeur). */
export class ErreurAudit extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurAudit";
  }
}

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

// Tentative de connexion : vérification du mot de passe, verrou après 5 échecs consécutifs (15 min), audit.
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { db } from "@/lib/db";
import { utilisateur } from "@/lib/db/schema";
import { verifierFactice, verifierMotDePasse } from "./motdepasse";
import { creerSession } from "./sessions";

export const ECHECS_AVANT_VERROU = 5;
export const DUREE_VERROU_MINUTES = 15;

export type ResultatConnexion =
  | { ok: true; jeton: string }
  | { ok: false; raison: "identifiants" | "verrouille"; reessayerApres?: Date };

// Condition « compte non verrouillé », évaluée par PostgreSQL au moment même de l'écriture.
const nonVerrouille = or(isNull(utilisateur.verrouilleJusqua), lte(utilisateur.verrouilleJusqua, sql`now()`));

async function refusVerrouille(utilisateurId: string, email: string, appareil: string, jusqua: Date | null): Promise<ResultatConnexion> {
  await journaliser({ utilisateurId, action: "connexion.verrouillee", details: { email, appareil } });
  return { ok: false, raison: "verrouille", ...(jusqua ? { reessayerApres: jusqua } : {}) };
}

async function verrouActuel(utilisateurId: string): Promise<Date | null> {
  const [u] = await db.select({ v: utilisateur.verrouilleJusqua }).from(utilisateur).where(eq(utilisateur.id, utilisateurId));
  return u?.v ?? null;
}

export async function tenterConnexion(email: string, mdp: string, appareil: string): Promise<ResultatConnexion> {
  const emailNormalise = email.trim().toLowerCase();
  const [u] = await db
    .select({ id: utilisateur.id, hashMdp: utilisateur.hashMdp, verrouilleJusqua: utilisateur.verrouilleJusqua })
    .from(utilisateur)
    .where(eq(utilisateur.email, emailNormalise));

  if (!u) {
    // Même coût et même réponse qu'un mauvais mot de passe : rien ne révèle l'existence du compte.
    await verifierFactice(mdp);
    await journaliser({ utilisateurId: null, action: "connexion.echec", details: { email: emailNormalise, appareil } });
    return { ok: false, raison: "identifiants" };
  }

  if (u.verrouilleJusqua && u.verrouilleJusqua.getTime() > Date.now()) {
    return refusVerrouille(u.id, emailNormalise, appareil, u.verrouilleJusqua);
  }

  if (await verifierMotDePasse(u.hashMdp, mdp)) {
    // Remise à zéro atomique, refusée si un verrou a été posé entre-temps par une tentative parallèle.
    const [remis] = await db
      .update(utilisateur)
      .set({ echecsConsecutifs: 0, verrouilleJusqua: null })
      .where(and(eq(utilisateur.id, u.id), nonVerrouille))
      .returning({ id: utilisateur.id });
    if (!remis) return refusVerrouille(u.id, emailNormalise, appareil, await verrouActuel(u.id));
    const { jeton } = await creerSession(u.id, appareil);
    await journaliser({ utilisateurId: u.id, action: "connexion.reussie", details: { appareil } });
    return { ok: true, jeton };
  }

  // Échec : incrément et éventuel verrou en un seul UPDATE … RETURNING (sûr face aux tentatives parallèles).
  const atteint = sql`${utilisateur.echecsConsecutifs} + 1 >= ${ECHECS_AVANT_VERROU}`;
  const [maj] = await db
    .update(utilisateur)
    .set({
      echecsConsecutifs: sql`case when ${atteint} then 0 else ${utilisateur.echecsConsecutifs} + 1 end`,
      verrouilleJusqua: sql`case when ${atteint} then now() + make_interval(mins => ${DUREE_VERROU_MINUTES}) else ${utilisateur.verrouilleJusqua} end`,
    })
    .where(and(eq(utilisateur.id, u.id), nonVerrouille))
    .returning({ verrouilleJusqua: utilisateur.verrouilleJusqua });

  await journaliser({ utilisateurId: u.id, action: "connexion.echec", details: { email: emailNormalise, appareil } });
  if (!maj) return refusVerrouille(u.id, emailNormalise, appareil, await verrouActuel(u.id));
  if (maj.verrouilleJusqua && maj.verrouilleJusqua.getTime() > Date.now()) {
    return refusVerrouille(u.id, emailNormalise, appareil, maj.verrouilleJusqua);
  }
  return { ok: false, raison: "identifiants" };
}

// Sessions serveur : création (jeton aléatoire, seul son SHA-256 est stocké), validation glissante, révocation.
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { db } from "@/lib/db";
import { session, utilisateur } from "@/lib/db/schema";
import { DUREE_SESSION_MS, SEUIL_PROLONGATION_MS } from "./constantes";

/** Utilisateur sans données sensibles (ni hash, ni compteur d'échecs). */
export type UtilisateurPublic = {
  id: string;
  email: string;
  nomAffiche: string;
  theme: "clair" | "sombre" | "systeme";
};

/** Session telle qu'exposée à l'interface ; `id` est le hash du jeton, jamais le jeton. */
export type SessionPublique = {
  id: string;
  appareil: string;
  creeAt: Date;
  derniereActiviteAt: Date;
  expireAt: Date;
};

// La dernière activité n'est réécrite qu'une fois par minute au plus.
const INTERVALLE_ACTIVITE_MS = 60_000;

/** SHA-256 hexadécimal du jeton : c'est l'identifiant stocké en base. */
export function hacherJeton(jeton: string): string {
  return createHash("sha256").update(jeton).digest("hex");
}

export async function creerSession(utilisateurId: string, appareil: string): Promise<{ jeton: string; expireAt: Date }> {
  const jeton = randomBytes(32).toString("base64url");
  const expireAt = new Date(Date.now() + DUREE_SESSION_MS);
  await db.insert(session).values({ id: hacherJeton(jeton), utilisateurId, appareil, expireAt });
  return { jeton, expireAt };
}

/** Renvoie l'utilisateur et la session si le jeton est valide (et prolonge la session), sinon null. */
export async function validerSession(
  jeton: string,
): Promise<{ utilisateur: UtilisateurPublic; session: SessionPublique } | null> {
  if (!jeton) return null;
  const id = hacherJeton(jeton);
  const [ligne] = await db
    .select({
      s: session,
      u: { id: utilisateur.id, email: utilisateur.email, nomAffiche: utilisateur.nomAffiche, theme: utilisateur.theme },
    })
    .from(session)
    .innerJoin(utilisateur, eq(session.utilisateurId, utilisateur.id))
    .where(eq(session.id, id));
  if (!ligne) return null;

  const maintenant = Date.now();
  if (ligne.s.expireAt.getTime() <= maintenant) {
    await db.delete(session).where(eq(session.id, id));
    return null;
  }

  let s = ligne.s;
  const aProlonger = s.expireAt.getTime() - maintenant < SEUIL_PROLONGATION_MS;
  const activiteAncienne = maintenant - s.derniereActiviteAt.getTime() >= INTERVALLE_ACTIVITE_MS;
  if (aProlonger || activiteAncienne) {
    const [maj] = await db
      .update(session)
      .set({
        derniereActiviteAt: new Date(maintenant),
        ...(aProlonger ? { expireAt: new Date(maintenant + DUREE_SESSION_MS) } : {}),
      })
      // Garde-fou : ne ressuscite pas une session expirée ou révoquée entre-temps.
      .where(and(eq(session.id, id), gt(session.expireAt, sql`now()`)))
      .returning();
    if (!maj) return null;
    s = maj;
  }

  return {
    utilisateur: { ...ligne.u, theme: ligne.u.theme as UtilisateurPublic["theme"] },
    session: { id: s.id, appareil: s.appareil, creeAt: s.creeAt, derniereActiviteAt: s.derniereActiviteAt, expireAt: s.expireAt },
  };
}

/** Déconnecte cet appareil (journalisé si la session existait). */
export async function revoquerSession(jeton: string): Promise<void> {
  const [s] = await db
    .delete(session)
    .where(eq(session.id, hacherJeton(jeton)))
    .returning({ utilisateurId: session.utilisateurId, appareil: session.appareil });
  if (s) await journaliser({ utilisateurId: s.utilisateurId, action: "deconnexion", details: { appareil: s.appareil } });
}

/** Déconnecte tous les appareils de l'utilisateur. */
export async function revoquerToutesSessions(utilisateurId: string): Promise<void> {
  const supprimees = await db.delete(session).where(eq(session.utilisateurId, utilisateurId)).returning({ id: session.id });
  await journaliser({ utilisateurId, action: "deconnexion.partout", details: { sessions: supprimees.length } });
}


/**
 * Appareils connectés de l'utilisateur (sessions non expirées), le plus récemment actif d'abord.
 * `sessionCouranteId` est l'identifiant (hash) de la session de la requête : il sert seulement à repérer « cet appareil »
 * et ne sort jamais de cette fonction (ni jeton, ni hash dans le résultat).
 */
export async function listerSessions(
  utilisateurId: string,
  sessionCouranteId?: string,
): Promise<{ appareil: string; derniereActiviteAt: Date; courante: boolean }[]> {
  const lignes = await db
    .select({ id: session.id, appareil: session.appareil, derniereActiviteAt: session.derniereActiviteAt })
    .from(session)
    .where(and(eq(session.utilisateurId, utilisateurId), gt(session.expireAt, sql`now()`)))
    .orderBy(desc(session.derniereActiviteAt), desc(session.creeAt));
  return lignes.map((l) => ({ appareil: l.appareil, derniereActiviteAt: l.derniereActiviteAt, courante: l.id === sessionCouranteId }));
}

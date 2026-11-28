// Enregistrement d'un compte (création ou mise à jour par e-mail), utilisé par scripts/creer-utilisateur.ts :
// au plus deux comptes ; un changement de mot de passe ferme toutes les sessions du compte.
import { count, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { session, utilisateur } from "@/lib/db/schema";

/** Joliment Géré a exactement deux comptes (Jeff et Morgane), mêmes droits. */
export const NB_COMPTES_MAX = 2;

export type NouveauCompte = { email: string; nom: string; hashMdp: string };
export type ResultatEnregistrement = { cree: boolean; sessionsFermees: number };

/**
 * Crée le compte, ou le met à jour s'il existe (upsert sur l'e-mail) : nouveau mot de passe, verrou levé, et toutes ses
 * sessions fermées dans la même transaction (un ancien appareil ne garde pas l'accès). Refuse de créer un troisième compte.
 */
export async function enregistrerCompte({ email, nom, hashMdp }: NouveauCompte): Promise<ResultatEnregistrement> {
  return db.transaction(async (tx) => {
    // Deux lancements simultanés du script ne peuvent pas créer chacun un compte au-delà de la limite.
    await tx.execute(sql`lock table utilisateur in share row exclusive mode`);
    const [existant] = await tx.select({ id: utilisateur.id }).from(utilisateur).where(eq(utilisateur.email, email));
    if (!existant) {
      const [total] = await tx.select({ n: count() }).from(utilisateur);
      if ((total?.n ?? 0) >= NB_COMPTES_MAX) {
        throw new Error(
          `Joliment Géré a déjà ses ${NB_COMPTES_MAX} comptes : impossible d'en créer un troisième. ` +
            "Pour changer un mot de passe, indiquez l'e-mail d'un compte existant.",
        );
      }
    }

    const [u] = await tx
      .insert(utilisateur)
      .values({ email, nomAffiche: nom, hashMdp })
      .onConflictDoUpdate({
        target: utilisateur.email,
        // Nouveau mot de passe : le verrou éventuel est levé.
        set: { nomAffiche: nom, hashMdp, echecsConsecutifs: 0, verrouilleJusqua: null, majAt: new Date() },
      })
      .returning({ id: utilisateur.id });
    if (!u) throw new Error("Le compte n'a pas pu être enregistré.");

    if (!existant) return { cree: true, sessionsFermees: 0 };
    const fermees = await tx.delete(session).where(eq(session.utilisateurId, u.id)).returning({ id: session.id });
    return { cree: false, sessionsFermees: fermees.length };
  });
}

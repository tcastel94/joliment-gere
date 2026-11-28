// Hachage et vérification des mots de passe (argon2id) ; 12 caractères minimum pour tout nouveau mot de passe.
import { hash, verify, type Algorithm } from "@node-rs/argon2";

export const LONGUEUR_MIN_MDP = 12;

// Algorithm.Argon2id : énumération « const » ambiante, inutilisable telle quelle avec isolatedModules.
const ARGON2ID = 2 as Algorithm;

export class ErreurMotDePasse extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurMotDePasse";
  }
}

/** Hache un nouveau mot de passe ; refuse ceux de moins de 12 caractères. */
export async function hacherMotDePasse(mdp: string): Promise<string> {
  if (mdp.length < LONGUEUR_MIN_MDP) {
    throw new ErreurMotDePasse(`Le mot de passe doit contenir au moins ${LONGUEUR_MIN_MDP} caractères.`);
  }
  return hash(mdp, { algorithm: ARGON2ID });
}

/** Vérifie un mot de passe contre son hash ; un hash illisible vaut « faux » plutôt qu'une erreur. */
export async function verifierMotDePasse(hashMdp: string, mdp: string): Promise<boolean> {
  try {
    return await verify(hashMdp, mdp);
  } catch {
    return false;
  }
}

let hashFactice: Promise<string> | undefined;

/** Vérification sur un hash factice : un compte inconnu coûte autant de temps qu'un mauvais mot de passe. */
export async function verifierFactice(mdp: string): Promise<void> {
  hashFactice ??= hash("compte-inexistant-hash-factice", { algorithm: ARGON2ID });
  await verifierMotDePasse(await hashFactice, mdp);
}

// Secrets applicatifs chiffrés (AES-256-GCM) : chiffrement pur + stockage en base (table `secret`).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { secret } from "@/lib/db/schema";
import { env } from "@/lib/env";

const TAILLE_IV = 12;
const TAILLE_TAG = 16;
const TAILLE_CLE = 32;

/** Erreur de chiffrement/déchiffrement ; son message ne contient jamais le clair ni la clé. */
export class ErreurSecret extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurSecret";
  }
}

function verifierCle(cle: Buffer): void {
  if (!Buffer.isBuffer(cle) || cle.length !== TAILLE_CLE) {
    throw new ErreurSecret("La clé de chiffrement doit faire exactement 32 octets.");
  }
}

/** Retourne base64(iv[12] ‖ tag[16] ‖ chiffré) ; l'IV est tiré au hasard à chaque appel. */
export function chiffrer(clair: string, cle: Buffer): string {
  verifierCle(cle);
  const iv = randomBytes(TAILLE_IV);
  const chiffre = createCipheriv("aes-256-gcm", cle, iv);
  const corps = Buffer.concat([chiffre.update(clair, "utf8"), chiffre.final()]);
  return Buffer.concat([iv, chiffre.getAuthTag(), corps]).toString("base64");
}

/** Déchiffre un paquet produit par `chiffrer` ; lève ErreurSecret s'il est altéré, tronqué ou si la clé est mauvaise. */
export function dechiffrer(paquet: string, cle: Buffer): string {
  verifierCle(cle);
  // Buffer.from(…, "base64") est tolérant : on valide donc le format explicitement.
  if (typeof paquet !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(paquet)) {
    throw new ErreurSecret("Secret illisible : format invalide.");
  }
  const brut = Buffer.from(paquet, "base64");
  if (brut.length < TAILLE_IV + TAILLE_TAG) {
    throw new ErreurSecret("Secret illisible : paquet trop court.");
  }
  try {
    const iv = brut.subarray(0, TAILLE_IV);
    const tag = brut.subarray(TAILLE_IV, TAILLE_IV + TAILLE_TAG);
    const decipher = createDecipheriv("aes-256-gcm", cle, iv);
    decipher.setAuthTag(tag);
    const clair = Buffer.concat([decipher.update(brut.subarray(TAILLE_IV + TAILLE_TAG)), decipher.final()]);
    return clair.toString("utf8");
  } catch {
    throw new ErreurSecret("Secret illisible : paquet altéré ou mauvaise clé.");
  }
}

function cleMaitre(): Buffer {
  return Buffer.from(env().JG_CLE_MAITRE, "base64");
}

/** Chiffre puis enregistre (upsert sur `nom`, `maj_at` rafraîchi). */
export async function enregistrerSecret(nom: string, valeur: string): Promise<void> {
  const valeurChiffree = chiffrer(valeur, cleMaitre());
  await db
    .insert(secret)
    .values({ nom, valeurChiffree })
    .onConflictDoUpdate({ target: secret.nom, set: { valeurChiffree, majAt: sql`now()` } });
}

/** Lit et déchiffre un secret ; null s'il n'existe pas. */
export async function lireSecret(nom: string): Promise<string | null> {
  const [ligne] = await db.select().from(secret).where(eq(secret.nom, nom));
  return ligne ? dechiffrer(ligne.valeurChiffree, cleMaitre()) : null;
}

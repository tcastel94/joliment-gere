// Configuration des connecteurs (Paperless, Ollama, Gmail IMAP, Google Drive, Claude) : variables d'environnement pour
// les adresses et modèles, secrets chiffrés en base pour les jetons. `null` = « non configuré » : la tâche concernée
// se termine sans rien faire et sans erreur. Aucun message d'erreur ne contient de valeur secrète.
import { z } from "zod";
import { env } from "@/lib/env";
import { lireSecret } from "@/lib/secrets";

/** Noms de secrets acceptés par `pnpm jg:secret`. */
export const NOMS_SECRETS = [
  "paperless.jeton",
  "imap.mot_de_passe_application",
  "drive.compte_service",
  "anthropic.cle_api",
] as const;
export type NomSecret = (typeof NOMS_SECRETS)[number];

const schemaCompteService = z.object({ client_email: z.string().min(1), private_key: z.string().min(1) });
export type CompteService = { client_email: string; private_key: string };

/** Valide le JSON d'un compte de service Drive ; lève une erreur claire (sans la valeur) s'il est invalide. */
export function analyserCompteService(brut: string): CompteService {
  let json: unknown;
  try {
    json = JSON.parse(brut);
  } catch {
    throw new Error("Le secret « drive.compte_service » n'est pas un JSON valide.");
  }
  const r = schemaCompteService.safeParse(json);
  if (!r.success) {
    throw new Error("Le secret « drive.compte_service » doit contenir les champs « client_email » et « private_key ».");
  }
  return { client_email: r.data.client_email, private_key: r.data.private_key };
}

export async function configPaperless(): Promise<{ url: string; jeton: string } | null> {
  const url = env().JG_PAPERLESS_URL;
  const jeton = await lireSecret("paperless.jeton");
  return url && jeton ? { url, jeton } : null;
}

export async function configImap(): Promise<{
  hote: "imap.gmail.com";
  port: 993;
  utilisateur: string;
  motDePasse: string;
} | null> {
  const utilisateur = env().JG_IMAP_UTILISATEUR;
  const motDePasse = await lireSecret("imap.mot_de_passe_application");
  return utilisateur && motDePasse ? { hote: "imap.gmail.com", port: 993, utilisateur, motDePasse } : null;
}

export async function configDrive(): Promise<{ compteService: CompteService } | null> {
  const brut = await lireSecret("drive.compte_service");
  return brut ? { compteService: analyserCompteService(brut) } : null;
}

export function configOllama(): { url: string; modele: string; modeleEmbed: string } {
  const e = env();
  return { url: e.JG_OLLAMA_URL, modele: e.JG_OLLAMA_MODELE, modeleEmbed: e.JG_OLLAMA_MODELE_EMBED };
}

export async function configClaude(): Promise<{ cleApi: string; modele: string; plafondMicrodollars: number } | null> {
  const cleApi = await lireSecret("anthropic.cle_api");
  if (!cleApi) return null;
  const e = env();
  return { cleApi, modele: e.JG_CLAUDE_MODELE, plafondMicrodollars: e.JG_PLAFOND_CLAUDE_MICRODOLLARS };
}

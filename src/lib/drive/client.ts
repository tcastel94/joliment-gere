// Client Google Drive en LECTURE SEULE avec un compte de service : jeton OAuth obtenu par un JWT RS256 signé avec
// node:crypto (portée `drive.readonly`), `fetch` natif, délai de 60 s par appel. Seules requêtes émises : un POST
// d'échange de jeton vers oauth2.googleapis.com et des GET vers l'API Drive. Ni jeton, ni clé, ni nom de fichier
// n'apparaissent dans un message d'erreur.
import { createSign } from "node:crypto";
import { configDrive } from "@/lib/connecteurs/config";
import { formatExport, MIME_DOSSIER, type FichierDrive } from "@/lib/drive/decision";

export const PORTEE_DRIVE = "https://www.googleapis.com/auth/drive.readonly";
export const URL_JETON = "https://oauth2.googleapis.com/token";
const DELAI_MS = 60_000;
const MARGE_JETON_MS = 60_000;
const CHAMPS = "id,name,mimeType,md5Checksum,version,modifiedTime,size,parents";

export class ErreurDrive extends Error {
  constructor(
    message: string,
    /** Réseau, délai, 5xx, 429, 401 : on peut réessayer plus tard sans que le fichier soit en cause. */
    public readonly temporaire: boolean,
    public readonly statut?: number,
    /** Motif renvoyé par l'API (`error.errors[0].reason`), ex. « exportSizeLimitExceeded » ; jamais de contenu. */
    public readonly raison?: string,
  ) {
    super(message);
    this.name = "ErreurDrive";
  }
}

/** Échec de l'échange du jeton OAuth : ce n'est jamais la faute d'un fichier, le passage entier doit s'arrêter. */
export class ErreurJetonDrive extends ErreurDrive {
  constructor(message: string, temporaire: boolean, statut?: number) {
    super(message, temporaire, statut);
    this.name = "ErreurJetonDrive";
  }
}

/** Motifs de limitation de débit : Drive répond 403 mais il suffit de réessayer plus tard. */
const RAISONS_DEBIT = new Set(["rateLimitExceeded", "userRateLimitExceeded", "sharingRateLimitExceeded", "dailyLimitExceeded"]);

export type ClientDrive = {
  listerFichiers(signal?: AbortSignal): AsyncIterable<FichierDrive>;
  /** Dossier par identifiant ; `null` s'il est inaccessible (403/404) : c'est alors la racine de ce que le compte voit. */
  lireDossier(id: string, signal?: AbortSignal): Promise<{ id: string; nom: string; parents: string[] } | null>;
  telecharger(f: FichierDrive, signal?: AbortSignal): Promise<{ contenu: Buffer; type: string; nom: string }>;
};

type FichierBrut = {
  id: string;
  name: string;
  mimeType: string;
  md5Checksum?: string;
  version?: string;
  modifiedTime?: string;
  size?: string;
  parents?: string[];
};

function enBase64Url(donnees: Buffer | string): string {
  return Buffer.from(donnees).toString("base64url");
}

function depuisBrut(b: FichierBrut): FichierDrive {
  return {
    id: b.id,
    nom: b.name,
    typeMime: b.mimeType,
    md5: b.md5Checksum ?? null,
    version: b.version ?? "0",
    modifieAt: new Date(b.modifiedTime ?? 0),
    taille: b.size !== undefined ? Number(b.size) : null,
    parents: b.parents ?? [],
  };
}

export function creerClientDrive(
  c: { client_email: string; private_key: string },
  base = "https://www.googleapis.com",
  urlJeton = URL_JETON,
): ClientDrive {
  let jeton: { valeur: string; expireAt: number } | null = null;

  async function appeler(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const delai = AbortSignal.timeout(DELAI_MS);
    try {
      return await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, delai]) : delai });
    } catch {
      throw new ErreurDrive("Google Drive est injoignable ou trop lent.", true);
    }
  }

  async function obtenirJeton(signal?: AbortSignal): Promise<string> {
    if (jeton && Date.now() < jeton.expireAt - MARGE_JETON_MS) return jeton.valeur;
    const iat = Math.floor(Date.now() / 1000);
    const entete = enBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const charge = enBase64Url(JSON.stringify({ iss: c.client_email, scope: PORTEE_DRIVE, aud: urlJeton, iat, exp: iat + 3600 }));
    let signature: Buffer;
    try {
      signature = createSign("RSA-SHA256").update(`${entete}.${charge}`).sign(c.private_key);
    } catch {
      throw new ErreurJetonDrive("La clé du compte de service Drive est illisible.", false);
    }
    const rep = await appeler(
      urlJeton,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: `${entete}.${charge}.${enBase64Url(signature)}`,
        }),
      },
      signal,
    );
    if (!rep.ok) {
      const temporaire = rep.status >= 500 || rep.status === 429;
      throw new ErreurJetonDrive(`Google refuse le compte de service Drive (HTTP ${rep.status}).`, temporaire, rep.status);
    }
    const j = (await rep.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!j?.access_token) throw new ErreurJetonDrive("Réponse de jeton Google inattendue.", true);
    jeton = { valeur: j.access_token, expireAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return jeton.valeur;
  }

  /** GET authentifié vers l'API Drive ; lève une ErreurDrive classée si la réponse n'est pas un succès. */
  async function lire(chemin: string, signal?: AbortSignal): Promise<Response> {
    const rep = await appeler(`${base}${chemin}`, { method: "GET", headers: { authorization: `Bearer ${await obtenirJeton(signal)}` } }, signal);
    if (rep.ok) return rep;
    let raison: string | undefined;
    try {
      const j = (await rep.json()) as { error?: { errors?: { reason?: string }[] } };
      raison = j.error?.errors?.[0]?.reason;
    } catch {
      /* corps absent ou illisible : le code HTTP suffit */
    }
    if (rep.status === 401) jeton = null; // jeton révoqué ou horloge décalée : on en redemande un au prochain appel
    const temporaire = rep.status >= 500 || rep.status === 429 || rep.status === 401 || (raison !== undefined && RAISONS_DEBIT.has(raison));
    throw new ErreurDrive(`Google Drive a répondu HTTP ${rep.status}.`, temporaire, rep.status, raison);
  }

  return {
    async *listerFichiers(signal) {
      let page: string | undefined;
      do {
        const p = new URLSearchParams({
          pageSize: "1000",
          fields: `nextPageToken,files(${CHAMPS})`,
          q: "trashed = false",
          supportsAllDrives: "false",
        });
        if (page) p.set("pageToken", page);
        const j = (await (await lire(`/drive/v3/files?${p}`, signal)).json()) as { nextPageToken?: string; files?: FichierBrut[] };
        for (const b of j.files ?? []) yield depuisBrut(b);
        page = j.nextPageToken;
      } while (page);
    },

    async lireDossier(id, signal) {
      try {
        const p = new URLSearchParams({ fields: "id,name,parents", supportsAllDrives: "false" });
        const b = (await (await lire(`/drive/v3/files/${encodeURIComponent(id)}?${p}`, signal)).json()) as FichierBrut;
        return { id: b.id, nom: b.name, parents: b.parents ?? [] };
      } catch (e) {
        if (e instanceof ErreurDrive && (e.statut === 403 || e.statut === 404)) return null;
        throw e;
      }
    },

    async telecharger(f, signal) {
      if (f.typeMime === MIME_DOSSIER) throw new ErreurDrive("Un dossier ne se télécharge pas.", false);
      const id = encodeURIComponent(f.id);
      const exp = formatExport(f.typeMime);
      const rep = exp
        ? await lire(`/drive/v3/files/${id}/export?${new URLSearchParams({ mimeType: exp.mime })}`, signal)
        : await lire(`/drive/v3/files/${id}?${new URLSearchParams({ alt: "media", supportsAllDrives: "false" })}`, signal);
      let contenu: Buffer;
      try {
        contenu = Buffer.from(await rep.arrayBuffer());
      } catch {
        throw new ErreurDrive("Le téléchargement depuis Google Drive a été interrompu.", true);
      }
      if (!exp) return { contenu, type: f.typeMime, nom: f.nom };
      const nom = f.nom.toLowerCase().endsWith(`.${exp.extension}`) ? f.nom : `${f.nom}.${exp.extension}`;
      return { contenu, type: exp.mime, nom };
    },
  };
}

/** Client Drive du foyer, ou `null` si le compte de service n'est pas configuré. */
export async function obtenirClientDrive(): Promise<ClientDrive | null> {
  const cfg = await configDrive();
  return cfg ? creerClientDrive(cfg.compteService) : null;
}

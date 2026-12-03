// Faux client IA déterministe (tests, e2e, JG_CONNECTEURS_FACTICES=1). Aucun accès réseau.
// - incorporer : vecteur unitaire de 1024 dimensions, somme de contributions hachées des mots (minuscules) ;
//   deux textes qui partagent des mots ont donc une similarité cosinus plus forte.
// - discuterJson : piloté par des marqueurs dans le texte utilisateur : « [panne] » → ErreurIaIndisponible (panne
//   franche, comme un serveur injoignable) ; « [expire] » → ErreurIaIndisponible avec `delai` (délai dépassé) ;
//   « [incertain] » → pas_de_reponse_fiable ; « [long] » → réponse qui contient un très long mot sans espace (une
//   référence ou une adresse : test du retour à la ligne sur téléphone) ; sinon la première réponse prédéfinie acceptée
//   par le schéma.
import { createHash } from "node:crypto";
import { DIMENSION_EMBEDDING, ErreurIaIndisponible, ErreurIaReponseInvalide, type ClientIa } from "./ollama";

function vecteurDe(texte: string): number[] {
  const v = new Array<number>(DIMENSION_EMBEDDING).fill(0);
  for (const mot of texte.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    const h = createHash("sha256").update(mot).digest();
    // Chaque mot active 8 dimensions, avec un signe, déterminées par son hachage.
    for (let i = 0; i < 8; i++) v[h.readUInt16BE(i * 2) % DIMENSION_EMBEDDING]! += h[16 + i]! % 2 ? 1 : -1;
  }
  const norme = Math.hypot(...v);
  if (norme === 0) v[0] = 1; // texte sans mot : vecteur unitaire fixe
  return norme === 0 ? v : v.map((x) => x / norme);
}

const INCERTAIN = { statut: "pas_de_reponse_fiable", reponse: "", citations: [] };
/** Réponse avec un mot de 93 lettres, sans chiffre (la garde des chiffres l'accepte) ni coupure possible. */
const LONGUE = { statut: "reponse", reponse: `D'après l'extrait [1], référence ${"CONTRATENTRETIENCHAUDIEREMAISON".repeat(3)}.`, citations: [1] };
const CANDIDATS: unknown[] = [
  { statut: "reponse", reponse: "D'après l'extrait [1].", citations: [1] },
  { categorie: "foyer", confiance: 0.95 },
];

export const clientIaFactice: ClientIa = {
  async incorporer(textes) {
    return textes.map(vecteurDe);
  },
  async discuterJson({ utilisateur, schema }) {
    if (utilisateur.includes("[panne]")) throw new ErreurIaIndisponible();
    if (utilisateur.includes("[expire]")) throw new ErreurIaIndisponible(undefined, { delai: true });
    const candidats = utilisateur.includes("[incertain]") ? [INCERTAIN] : utilisateur.includes("[long]") ? [LONGUE, ...CANDIDATS] : CANDIDATS;
    for (const c of candidats) {
      const r = schema.safeParse(c);
      if (r.success) return r.data;
    }
    throw new ErreurIaReponseInvalide();
  },
};

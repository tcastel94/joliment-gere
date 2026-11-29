// Découpage d'un texte en fragments pour l'indexation vectorielle : cible 1 200 caractères, chevauchement 200.
// On coupe d'abord aux paragraphes, puis aux phrases, puis aux mots ; jamais au milieu d'un mot, sauf pour un
// « mot » plus long qu'un fragment entier (chaîne sans espace) qu'il faut bien couper en dernier recours.
// Un paragraphe court n'est jamais scindé. Chaque fragment (sauf le premier) reprend en tête la fin du précédent
// (au plus `chevauchement` caractères, alignés sur un début de mot) : la queue reprise est limitée à chevauchement - 1 pour que, avec l'espace de jonction, un fragment ne dépasse jamais cible + chevauchement.
import { formaterDateParis } from "@/lib/dates";

export const CIBLE_FRAGMENT = 1200;
export const CHEVAUCHEMENT_FRAGMENT = 200;

type Unite = { texte: string; separateur: string };

/** Coupe un texte trop long en morceaux <= cible aux mots (ou, en dernier recours, brutalement). */
function couperAuxMots(texte: string, cible: number): string[] {
  const morceaux: string[] = [];
  let courant = "";
  for (const mot of texte.split(/\s+/).filter(Boolean)) {
    if (mot.length > cible) {
      if (courant) morceaux.push(courant);
      courant = "";
      for (let i = 0; i < mot.length; i += cible) morceaux.push(mot.slice(i, i + cible));
    } else if (courant && courant.length + 1 + mot.length > cible) {
      morceaux.push(courant);
      courant = mot;
    } else {
      courant = courant ? `${courant} ${mot}` : mot;
    }
  }
  if (courant) morceaux.push(courant);
  return morceaux;
}

/** Unités de découpage : paragraphes entiers ; un paragraphe trop long est scindé en phrases, puis en mots. */
function unites(texte: string, cible: number): Unite[] {
  const resultat: Unite[] = [];
  for (const paragraphe of texte.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    const separateur = resultat.length === 0 ? "" : "\n\n";
    if (paragraphe.length <= cible) {
      resultat.push({ texte: paragraphe, separateur });
      continue;
    }
    let premiere = true;
    for (const phrase of paragraphe.split(/(?<=[.!?…])\s+/).filter(Boolean)) {
      const parties = phrase.length <= cible ? [phrase] : couperAuxMots(phrase, cible);
      for (const p of parties) {
        resultat.push({ texte: p, separateur: premiere ? separateur : " " });
        premiere = false;
      }
    }
  }
  return resultat;
}

/** Fin du fragment précédent à reprendre en tête du suivant : au plus `max` caractères, commençant à un début de mot. */
function queueDe(texte: string, max: number): string {
  if (max <= 0 || texte.length <= max) return max > 0 ? texte : "";
  const debut = texte.length - max;
  if (/\s/.test(texte[debut - 1]!)) return texte.slice(debut);
  const espace = texte.slice(debut).search(/\s/);
  return espace === -1 ? "" : texte.slice(debut + espace).trimStart();
}

export function fragmenter(texte: string, o: { cible?: number; chevauchement?: number } = {}): string[] {
  const cible = o.cible ?? CIBLE_FRAGMENT;
  const chevauchement = o.chevauchement ?? CHEVAUCHEMENT_FRAGMENT;
  const corps: string[] = [];
  let courant = "";
  for (const u of unites(texte, cible)) {
    if (courant && courant.length + u.separateur.length + u.texte.length > cible) {
      corps.push(courant);
      courant = u.texte;
    } else {
      courant = courant ? courant + u.separateur + u.texte : u.texte;
    }
  }
  if (courant) corps.push(courant);
  return corps.map((c, i) => {
    const queue = i === 0 ? "" : queueDe(corps[i - 1]!, chevauchement - 1);
    return queue ? `${queue} ${c}` : c;
  });
}

/** Texte indexé d'un mail : en-tête « De : … | Objet : … | Date : JJ/MM/AAAA » (heure de Paris), puis le corps. */
export function texteIndexableMail(m: { expediteur: string; objet: string; date: Date | null; texte: string }): string {
  const entete = `De : ${m.expediteur} | Objet : ${m.objet}${m.date ? ` | Date : ${formaterDateParis(m.date)}` : ""}`;
  return `${entete}\n\n${m.texte}`;
}

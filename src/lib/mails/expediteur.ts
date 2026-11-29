// Affichage d'un expéditeur de mail : nom lisible, adresse et initiale (avatar des listes et de la page d'un mail).
// Fonctions pures, sans accès réseau ni base. L'en-tête « From » brut ressemble à « "Nom" <adresse@exemple.test> ».

/** Nom affiché : « Nom <adresse> » → « Nom » ; sans nom, l'adresse ; vide → « (expéditeur inconnu) ». */
export function nomExpediteur(brut: string): string {
  const nom = brut.replace(/<[^<>]*>/, "").replace(/^\s*"|"\s*$/g, "").trim();
  return nom || brut.replace(/[<>]/g, "").trim() || "(expéditeur inconnu)";
}

/** Adresse seule, telle qu'écrite (« Nom <a@b> » → « a@b ») ; chaîne vide si l'en-tête n'en contient pas. */
export function adresseExpediteur(brut: string): string {
  const entre = /<([^<>]*)>/.exec(brut);
  if (entre) return entre[1]!.trim();
  return brut.trim().split(/\s+/).filter((mot) => mot.includes("@")).at(-1) ?? "";
}

/** Première lettre ou chiffre du nom, en majuscule (« ? » s'il n'y en a aucun). */
export function initiale(nom: string): string {
  const premier = /[\p{L}\p{N}]/u.exec(nom);
  return premier ? premier[0].toLocaleUpperCase("fr-FR") : "?";
}

// Jetons de couleur de l'interface (direction A) et calcul du contraste WCAG.
// Les mêmes valeurs figurent dans src/app/globals.css (un test unitaire vérifie la correspondance).

export type Jetons = {
  fond: string;
  carte: string;
  texte: string;
  discret: string;
  trait: string;
  douce: string;
  lien: string;
  accent: string;
  surAccent: string;
  vert: string;
  orange: string;
  /** Départ et arrivée du dégradé du bandeau vedette (texte blanc dessus ≥ 4,5:1). */
  vedetteDebut: string;
  vedetteFin: string;
  /** Vignette « PDF » des pièces jointes : fond et texte. */
  pdfFond: string;
  pdfTexte: string;
};

export const PALETTE: { clair: Jetons; sombre: Jetons } = {
  clair: {
    fond: "#f4f6fa",
    carte: "#ffffff",
    texte: "#142033",
    discret: "#5b6678",
    trait: "#dfe5ee",
    douce: "#eef3fa",
    lien: "#1a63c4",
    accent: "#4a9eff",
    surAccent: "#08182e",
    vert: "#3bb273",
    orange: "#f5a524",
    vedetteDebut: "#1a5fc0",
    vedetteFin: "#2a74d6",
    pdfFond: "#ffe1e1",
    pdfTexte: "#8a1c1c",
  },
  sombre: {
    fond: "#0e141d",
    carte: "#161e2a",
    texte: "#e8eef6",
    discret: "#9aa7b8",
    trait: "#263244",
    douce: "#1e2938",
    lien: "#7cb8ff",
    accent: "#4a9eff",
    surAccent: "#08182e",
    vert: "#3bb273",
    orange: "#f5a524",
    vedetteDebut: "#1a5fc0",
    vedetteFin: "#2a74d6",
    pdfFond: "#4a1f24",
    pdfTexte: "#ffc9c9",
  },
};

/** Luminance relative WCAG d'une couleur hexadécimale `#rrggbb`. */
function luminance(hex: string): number {
  const n = parseInt(hex.replace("#", ""), 16);
  const lineaire = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lineaire((n >> 16) & 255) + 0.7152 * lineaire((n >> 8) & 255) + 0.0722 * lineaire(n & 255);
}

/** Rapport de contraste WCAG entre deux couleurs hexadécimales (de 1 à 21). */
export function contraste(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

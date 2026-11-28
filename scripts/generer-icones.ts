// Génère les icônes de l'appli (PNG) à partir d'un SVG en ligne : `pnpm tsx scripts/generer-icones.ts`. Les PNG sont versionnés.
import { mkdirSync } from "node:fs";
import sharp from "sharp";

const ACCENT = "#4A9EFF";
const ENCRE = "#0a1a2e";

// `marge` = part du côté laissée vide autour du monogramme (zone de sécurité pour l'icône « maskable »).
function svg(marge: number): string {
  const taille = 512 * (1 - 2 * marge);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<rect width="512" height="512" fill="${ACCENT}"/>
<text x="256" y="256" text-anchor="middle" dominant-baseline="central" font-family="DejaVu Sans, Arial, sans-serif"
  font-weight="700" font-size="${Math.round(taille * 0.62)}" fill="${ENCRE}">JG</text>
</svg>`;
}

const SORTIES = [
  { fichier: "icone-192.png", cote: 192, marge: 0.12 },
  { fichier: "icone-512.png", cote: 512, marge: 0.12 },
  // Zone de sécurité « maskable » : le contenu reste dans le cercle central de 80 %.
  { fichier: "icone-maskable-512.png", cote: 512, marge: 0.22 },
];

async function main(): Promise<void> {
  mkdirSync("public/icones", { recursive: true });
  for (const { fichier, cote, marge } of SORTIES) {
    await sharp(Buffer.from(svg(marge))).resize(cote, cote).png().toFile(`public/icones/${fichier}`);
    console.log(`public/icones/${fichier}`);
  }
}

void main();

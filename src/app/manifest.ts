// Manifeste de l'appli installable (PWA) : nom, couleurs et icônes, servi sur /manifest.webmanifest.
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Joliment Géré",
    short_name: "Joliment",
    description: "Tout est joliment géré chez nous",
    lang: "fr",
    display: "standalone",
    start_url: "/",
    scope: "/",
    theme_color: "#4A9EFF",
    background_color: "#4A9EFF",
    icons: [
      { src: "/icones/icone-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icones/icone-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

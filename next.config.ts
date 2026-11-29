// Configuration Next.js : sortie autonome (déploiement) et en-tête X-Powered-By masqué.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Dépôt de documents : 25 Mo de fichier + enveloppe multipart (la limite exacte de 25 Mo est vérifiée par l'action).
  experimental: { serverActions: { bodySizeLimit: "26mb" } },
  async headers() {
    return [
      {
        // Le service worker ne doit jamais être servi depuis un cache HTTP, et peut contrôler toute l'appli.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;

// Configuration Next.js : sortie autonome (déploiement) et en-tête X-Powered-By masqué.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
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

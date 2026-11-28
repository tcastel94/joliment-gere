// Configuration Next.js : sortie autonome (déploiement) et en-tête X-Powered-By masqué.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
};

export default nextConfig;

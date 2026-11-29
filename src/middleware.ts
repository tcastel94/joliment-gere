// Middleware (runtime Edge, sans accès base) : sans cookie de session, toute route non publique renvoie vers /connexion.
// La validité réelle de la session est contrôlée côté serveur par exigerSession() (src/lib/auth/cookie.ts).
import { NextResponse, type NextRequest } from "next/server";
import { estCheminPublic } from "@/lib/auth/chemins-publics";
import { DUREE_SESSION_MS, NOM_COOKIE_SESSION, optionsCookieSession } from "@/lib/auth/constantes";

/** Requête de préchargement : en-tête de Next (`next-router-prefetch`) ou des navigateurs (`purpose`, `sec-purpose`). */
function estPrechargement(requete: NextRequest): boolean {
  const h = requete.headers;
  return (
    h.has("next-router-prefetch") ||
    h.get("purpose")?.toLowerCase() === "prefetch" ||
    (h.get("sec-purpose") ?? "").toLowerCase().startsWith("prefetch")
  );
}

export function middleware(requete: NextRequest) {
  const { pathname } = requete.nextUrl;
  if (estCheminPublic(pathname)) return NextResponse.next();

  const jeton = requete.cookies.get(NOM_COOKIE_SESSION)?.value;
  if (!jeton) {
    // Une route d'API répond 401 (jamais de redirection HTML vers la page de connexion).
    if (pathname.startsWith("/api/")) return NextResponse.json({ erreur: "Connexion requise." }, { status: 401 });
    const url = requete.nextUrl.clone();
    url.pathname = "/connexion";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const reponse = NextResponse.next();
  // Session glissante côté navigateur : chaque navigation (GET) repousse l'expiration du cookie à 30 jours.
  // Jamais sur POST : une action de déconnexion efface le cookie et ne doit pas être contredite.
  // Jamais sur un préchargement (<Link> de Next, prefetch du navigateur) : sa réponse peut arriver après une
  // déconnexion et recréer le cookie qui vient d'être effacé.
  if (requete.method === "GET" && !estPrechargement(requete)) {
    reponse.cookies.set(NOM_COOKIE_SESSION, jeton, optionsCookieSession(DUREE_SESSION_MS / 1000));
  }
  return reponse;
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico).*)"],
};

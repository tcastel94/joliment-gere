// Middleware (runtime Edge, sans accès base) : sans cookie de session, toute route non publique renvoie vers /connexion.
// La validité réelle de la session est contrôlée côté serveur par exigerSession() (src/lib/auth/cookie.ts).
import { NextResponse, type NextRequest } from "next/server";
import { estCheminPublic } from "@/lib/auth/chemins-publics";
import { DUREE_SESSION_MS, NOM_COOKIE_SESSION, optionsCookieSession } from "@/lib/auth/constantes";

export function middleware(requete: NextRequest) {
  const { pathname } = requete.nextUrl;
  if (estCheminPublic(pathname)) return NextResponse.next();

  const jeton = requete.cookies.get(NOM_COOKIE_SESSION)?.value;
  if (!jeton) {
    const url = requete.nextUrl.clone();
    url.pathname = "/connexion";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const reponse = NextResponse.next();
  // Session glissante côté navigateur : chaque navigation (GET) repousse l'expiration du cookie à 30 jours.
  // Jamais sur POST : une action de déconnexion efface le cookie et ne doit pas être contredite.
  if (requete.method === "GET") {
    reponse.cookies.set(NOM_COOKIE_SESSION, jeton, optionsCookieSession(DUREE_SESSION_MS / 1000));
  }
  return reponse;
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico).*)"],
};

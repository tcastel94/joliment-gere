// Service worker : affiche la page de pause quand le serveur est éteint (jours rouges).
// Ne met en cache QUE /hors-ligne.html et les icônes ; jamais une page connectée, jamais /api/*.
// Modifier la page de pause (ou les icônes) exige d'incrémenter la version de CACHE : sinon les appareils déjà
// installés gardent l'ancienne copie.
const CACHE = "jg-hors-ligne-v2";
const PAGE_PAUSE = "/hors-ligne.html";
const A_PRECACHER = [PAGE_PAUSE, "/icones/icone-192.png", "/icones/icone-512.png", "/icones/icone-maskable-512.png"];
// Derrière `tailscale serve`, une appli arrêtée ne fait pas échouer le réseau : le proxy répond 502 (ou 503/504).
const STATUTS_SERVEUR_ARRETE = new Set([502, 503, 504]);
// Machine éteinte : la connexion peut rester pendante très longtemps (délai TCP) ; on abandonne au bout de 8 s.
const DELAI_NAVIGATION_MS = 8000;

/** Navigation : réseau d'abord ; échec réseau, délai dépassé ou 502/503/504 → page de pause (rien n'est mis en cache). */
async function naviguer(request) {
  const abandon = new AbortController();
  const minuteur = setTimeout(() => abandon.abort(), DELAI_NAVIGATION_MS);
  try {
    const reponse = await fetch(request, { signal: abandon.signal });
    if (!STATUTS_SERVEUR_ARRETE.has(reponse.status)) return reponse;
  } catch {
    // Réseau en échec ou délai dépassé : page de pause ci-dessous.
  } finally {
    // Les en-têtes sont arrivés (ou l'échec est acquis) : le corps n'est jamais interrompu par le délai.
    clearTimeout(minuteur);
  }
  return (await caches.match(PAGE_PAUSE)) ?? Response.error();
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache: "reload" : on ne précache jamais une copie périmée du cache HTTP.
      .then((cache) => cache.addAll(A_PRECACHER.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((noms) => Promise.all(noms.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(naviguer(request));
    return;
  }

  // Icônes : cache d'abord. On ne stocke jamais une réponse redirigée ou opaque.
  if (url.pathname.startsWith("/icones/")) {
    event.respondWith(
      caches.match(request).then(
        (en_cache) =>
          en_cache ??
          fetch(request).then((reponse) => {
            if (reponse.ok && reponse.type === "basic" && !reponse.redirected) {
              const copie = reponse.clone();
              event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copie)));
            }
            return reponse;
          }),
      ),
    );
  }
});

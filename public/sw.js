// Service worker : affiche la page de pause quand le serveur est éteint (jours rouges).
// Ne met en cache QUE /hors-ligne.html et les icônes ; jamais une page connectée, jamais /api/*.
const CACHE = "jg-hors-ligne-v1";
const PAGE_PAUSE = "/hors-ligne.html";
const A_PRECACHER = [PAGE_PAUSE, "/icones/icone-192.png", "/icones/icone-512.png", "/icones/icone-maskable-512.png"];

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

  // Navigation : réseau d'abord ; seul un échec réseau (serveur éteint) affiche la page de pause.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(PAGE_PAUSE)) ?? Response.error()),
    );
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

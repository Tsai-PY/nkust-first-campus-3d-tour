// NKUST First Campus 3D Tour — Service Worker (App Shell + Progressive LOD Tile Cache)
const CACHE_NAME = "nkust-3d-pwa-v20261225c";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css?v=20261223e",
  "./libs/three.min.js",
  "./libs/OrbitControls.js",
  "./libs/tween.umd.js",
  "./data/nkust_campus_bundle.js?v=20261223",
  "./data/tpx_trees_contours.js?v=20261225b",
  "./js/gis_tools.js?v=20261223",
  "./js/scene_builder.js?v=20261225c",
  "./js/app.js?v=20261225b",
  "./assets/icons/icon-180.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/maps/tiles_lod/lod0_overview.jpg?v=20261217lod"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first ONLY for HTML navigation (so ?v= updates take effect immediately);
  // Cache-first for libs/data/versioned JS/CSS/images for instant (<100ms) repeat loads!
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

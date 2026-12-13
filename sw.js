// The Pages workflow replaces the local version with a hash of the published files.
const scope = new URL(self.registration.scope);
const cachePrefix = "pfc-operations-shell-" + scope.pathname + "-";
const version = "local";
const cacheName = cachePrefix + version;
const assets = [
  "index.html", "style.css", "app.mjs", "model.mjs", "import.mjs", "sync.mjs",
  "manifest.webmanifest", "icons/app-192.png", "icons/app-512.png", "icons/apple-touch.png"
].map(path => new URL(path + "?v=" + version, scope).href);
const [documentUrl] = assets;
const shell = new Set(assets);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(assets.map(url => new Request(url, {cache: "reload"})));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const isAppPage = event.request.mode === "navigate" &&
    url.origin === scope.origin && (url.pathname === scope.pathname || url.pathname === new URL(documentUrl).pathname);
  if (!isAppPage && !shell.has(url.href)) return;
  // API and user data requests stay with the network.
  event.respondWith((async () => {
    const key = isAppPage ? documentUrl : url.href;
    const cache = await caches.open(cacheName);
    return await cache.match(key) ?? fetch(event.request);
  })());
});

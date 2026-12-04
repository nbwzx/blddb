// Restore COOP/COEP when a proxy or extension strips them from navigations.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

function withIsolationHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.mode !== "navigate" || url.origin !== self.location.origin) return;
  if (
    url.pathname !== "/cubolt" &&
    url.pathname !== "/cubolt-embed" &&
    !url.pathname.startsWith("/cubolt/")
  ) return;
  if (self.navigator.onLine === false) return;
  e.respondWith(
    fetch(e.request)
      .then(withIsolationHeaders)
      .catch(() => fetch(url.href).then(withIsolationHeaders)),
  );
});

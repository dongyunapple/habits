// 인터넷이 되면 새 파일을, 안 되면 저장해 둔 파일을 열어요.
const CACHE = "habit-tracker-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const mine = url.origin === location.origin, sdk = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  if (e.request.method !== "GET" || !(mine || sdk)) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return res;
  }).catch(() => caches.match(e.request).then(r => r || (e.request.mode === "navigate" ? caches.match(e.request, { ignoreSearch: true }) : null)).then(r => r || Response.error())));
});

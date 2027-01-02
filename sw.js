// 평소에는 새 파일을 열고, 인터넷이 느리거나 끊기면 저장해 둔 파일을 바로 열어요.
const CACHE = "habit-tracker-v1", WAIT = 2500;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const mine = url.origin === location.origin, sdk = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/");
  if (e.request.method !== "GET" || !(mine || sdk)) return;
  const saved = () => caches.match(e.request, { ignoreSearch: e.request.mode === "navigate" });
  const net = fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return res;
  });
  e.waitUntil(net.catch(() => {}));   // 늦게 도착한 새 파일도 저장해 둬요
  e.respondWith(new Promise(done => {
    const timer = setTimeout(() => saved().then(r => r && done(r)), WAIT);
    net.then(res => { clearTimeout(timer); done(res); }, () => { clearTimeout(timer); saved().then(r => done(r || Response.error())); });
  }));
});
// 알림을 누르면 열려 있는 앱으로 가고, 없으면 새로 열어요
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => list.length ? list[0].focus() : self.clients.openWindow("./")));
});

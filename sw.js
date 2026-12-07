/* =====================================================================
 * sw.js — 홈 화면 앱(PWA)용 서비스 워커
 *
 *   - 같은 주소의 파일(html·css·js·아이콘)은 '인터넷 먼저, 안 되면 저장본' → 고친 코드가 바로 반영되고, 끊겨도 앱은 열림
 *   - 날씨·AI·글꼴 등 다른 주소는 건드리지 않음 (날씨가 안 되면 앱이 평년 기온으로 대신함)
 *   - 옷 사진·옷장 자료는 여기가 아니라 브라우저 저장소(IndexedDB)에 있음
 * ===================================================================== */
const CACHE = "ws-shell-v2";
const SHELL = ["./", "./index.html", "./css/style.css", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("ws-shell-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;              // 날씨·AI·CDN은 그대로
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: "no-cache" });
      if (res && res.ok && res.type === "basic") cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
      if (hit) return hit;
      if (req.mode === "navigate") { const home = await cache.match("./index.html"); if (home) return home; }
      throw err;
    }
  })());
});

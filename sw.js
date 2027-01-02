const CACHE_NAME = "ganbari-drill-v4.11.1";
const NETWORK_TIMEOUT_MS = 4500;
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./data/questions.json",
  "./data/soccer_bonus.json",
  "./icons/apple-touch-icon.png?v=32",
  "./icons/favicon.svg?v=32",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        PRECACHE_URLS.map(async (u) => {
          try {
            const res = await fetch(new Request(u, { cache: "no-store" }));
            if (res && res.ok) {
              await cache.put(u, res);
            }
          } catch {
            // 個別取得失敗時は他ファイルのキャッシュを継続
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

function isNavigationRequest(req, url) {
  return (
    req.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html")
  );
}

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const isNav = isNavigationRequest(req, url);

      const findCached = async () => {
        if (isNav) {
          return (
            (await cache.match("./index.html")) ||
            (await cache.match("./")) ||
            null
          );
        }
        return (
          (await cache.match(req)) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          null
        );
      };

      const fetchAndCache = async () => {
        const isJson = url.pathname.endsWith(".json");
        const netReq = (isNav || isJson)
          ? new Request(req.url, { cache: "no-store", credentials: "same-origin" })
          : req;
        const res = await fetch(netReq);
        if (res && res.ok && res.type === "basic") {
          const clone1 = res.clone();
          if (isNav) {
            const clone2 = res.clone();
            cache.put("./index.html", clone1).catch(() => {});
            cache.put("./", clone2).catch(() => {});
          } else {
            cache.put(req, clone1).catch(() => {});
          }
        }
        return res;
      };

      const cached = await findCached();
      if (!cached) {
        return fetchAndCache();
      }

      const netPromise = fetchAndCache();
      let timeoutId;
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS);
      });

      try {
        const res = await Promise.race([netPromise, timeoutPromise]);
        clearTimeout(timeoutId);
        return res;
      } catch {
        clearTimeout(timeoutId);
        // 遅れてネットワークが成功した場合は裏でキャッシュ更新を継続
        netPromise.catch(() => {});
        return cached;
      }
    })()
  );
});

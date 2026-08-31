/* LAAP 量化交易控制台 — Service Worker（移动端 PWA）
 * 多层缓存策略：
 *   1. 预缓存（precache）：安装时缓存应用壳（shell），离线可开壳
 *   2. 运行时缓存（runtime）：
 *      - 导航请求：StaleWhileRevalidate（离线秒开 + 后台更新）
 *      - 静态资源（JS/CSS/字体）：CacheFirst + 过期清理（7天）
 *      - 图片：CacheFirst + 过期清理（30天，大缓存限额）
 *      - API 数据（/v1/quant/*）：NetworkOnly（行情/账户必须新鲜）
 *      - WebSocket：不拦截
 *   3. 离线兜底页：网络全失败时显示离线提示
 *   4. 缓存清理：activate 时清除旧版本缓存
 *   5. 更新提示：skipWaiting + 客户端通知
 */
var VERSION = "v2";
var SHELL_CACHE = "laap-shell-" + VERSION;
var RUNTIME_CACHE = "laap-runtime-" + VERSION;
var IMG_CACHE = "laap-img-" + VERSION;

// 预缓存清单：应用壳核心资源
var SHELL_ASSETS = [
  "/static/mobile/index.html",
  "/index.html",
  "/static/style.css",
  "/static/mobile/style-mobile.css",
  "/static/api.js",
  "/static/ws.js",
  "/static/ui.js",
  "/static/controller.js",
  "/static/mobile/app-mobile.js",
  "/static/mobile/manifest.webmanifest",
  "/static/mobile/icons/icon-192.png",
  "/static/mobile/icons/icon-512.png",
];

// 离线兜底页面
var OFFLINE_FALLBACK = "/static/mobile/index.html";

// 缓存过期参数
var MAX_AGE_STATIC = 7 * 24 * 60 * 60 * 1000;   // 静态资源 7天
var MAX_AGE_IMG = 30 * 24 * 60 * 60 * 1000;     // 图片 30天
var MAX_RUNTIME_ENTRIES = 60;                     // 运行时缓存最大条目
var MAX_IMG_ENTRIES = 40;                         // 图片缓存最大条目

// ── 安装：预缓存应用壳 ──
self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then(function (c) {
        return c.addAll(SHELL_ASSETS).catch(function () {
          // 部分资源失败不阻塞安装
        });
      })
      .then(function () { return self.skipWaiting(); })
  );
});

// ── 激活：清除旧缓存 + 接管客户端 ──
self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (k) {
            // 清除非当前版本的缓存
            return k !== SHELL_CACHE && k !== RUNTIME_CACHE && k !== IMG_CACHE;
          }).map(function (k) { return caches.delete(k); })
        );
      })
      .then(function () {
        // 清理运行时缓存中过期的条目
        return cleanExpiredCache(RUNTIME_CACHE, MAX_AGE_STATIC, MAX_RUNTIME_ENTRIES);
      })
      .then(function () {
        // 清理图片缓存中过期的条目
        return cleanExpiredCache(IMG_CACHE, MAX_AGE_IMG, MAX_IMG_ENTRIES);
      })
      .then(function () { return self.clients.claim(); })
  );
});

// ── fetch 事件：多层缓存策略 ──
self.addEventListener("fetch", function (e) {
  var req = e.request;
  var url = req.url || "";

  // 1. WebSocket / EventSource 不拦截
  if (req.method !== "GET") return;
  if (url.indexOf("events/ws") !== -1) return;
  if (url.indexOf("socket") !== -1) return;

  // 2. API 数据请求：NetworkOnly（行情/账户必须新鲜）
  if (url.indexOf("/v1/quant/") !== -1 || url.indexOf("/v1/auth/") !== -1) {
    return; // 不调用 e.respondWith，让请求直通网络
  }

  // 3. 导航请求：StaleWhileRevalidate（离线秒开 + 后台更新）
  if (req.mode === "navigate") {
    e.respondWith(
      caches.open(SHELL_CACHE).then(function (c) {
        return c.match(OFFLINE_FALLBACK).then(function (cached) {
          var fetchPromise = fetch(req).then(function (res) {
            // 后台更新缓存
            if (res && res.ok) {
              c.put(req, res.clone()).catch(function () {});
            }
            return res;
          }).catch(function () {
            // 网络失败：返回缓存（已有 cached 则直接返回）
            return cached || c.match("/index.html");
          });
          // 有缓存就先用，没有就等网络
          return cached || fetchPromise;
        });
      })
    );
    return;
  }

  // 4. 图片请求：CacheFirst + 过期清理
  if (req.destination === "image" || /\.(png|jpg|jpeg|gif|svg|webp|ico)$/i.test(url)) {
    e.respondWith(
      caches.open(IMG_CACHE).then(function (c) {
        return c.match(req).then(function (cached) {
          if (cached && !isExpired(cached, MAX_AGE_IMG)) {
            return cached;
          }
          return fetch(req).then(function (res) {
            if (res && res.ok && url.indexOf("http") === 0) {
              var copy = res.clone();
              // 加时间戳元数据
              var headers = new Headers(copy.headers);
              headers.set("sw-cached-at", Date.now().toString());
              c.put(req, new Response(copy.body, { headers: headers }))
                .catch(function () {});
            }
            return res;
          }).catch(function () { return cached; });
        });
      })
    );
    return;
  }

  // 5. 静态资源（JS/CSS/字体）：CacheFirst + 过期清理
  if (req.destination === "script" || req.destination === "style" ||
      req.destination === "font" || /\.(js|css|woff2?|ttf|eot)$/i.test(url)) {
    e.respondWith(
      caches.open(RUNTIME_CACHE).then(function (c) {
        return c.match(req).then(function (cached) {
          if (cached && !isExpired(cached, MAX_AGE_STATIC)) {
            // 缓存命中且未过期 → 后台更新（可选）
            fetch(req).then(function (res) {
              if (res && res.ok) c.put(req, res.clone()).catch(function () {});
            }).catch(function () {});
            return cached;
          }
          // 未命中或已过期 → 网络优先
          return fetch(req).then(function (res) {
            if (res && res.ok && url.indexOf("http") === 0) {
              var copy = res.clone();
              var headers = new Headers(copy.headers);
              headers.set("sw-cached-at", Date.now().toString());
              c.put(req, new Response(copy.body, { headers: headers }))
                .catch(function () {});
            }
            return res;
          }).catch(function () { return cached; });
        });
      })
    );
    return;
  }

  // 6. 其他 GET 请求：网络优先，失败回退缓存
  e.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.ok && url.indexOf("http") === 0) {
          var copy = res.clone();
          caches.open(RUNTIME_CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      })
      .catch(function () { return caches.match(req); })
  );
});

// ── 消息通信：客户端控制更新 ──
self.addEventListener("message", function (e) {
  if (e.data === "skipWaiting") {
    self.skipWaiting();
  } else if (e.data === "clearCache") {
    e.waitUntil(
      Promise.all([SHELL_CACHE, RUNTIME_CACHE, IMG_CACHE].map(function (name) {
        return caches.delete(name);
      })).then(function () {
        // 通知客户端缓存已清空
        self.clients.matchAll().then(function (clients) {
          clients.forEach(function (c) { c.postMessage({ type: "cacheCleared" }); });
        });
      })
    );
  }
});

// ── 工具函数 ──

function isExpired(cachedRes, maxAge) {
  var cachedAt = cachedRes.headers.get("sw-cached-at");
  if (!cachedAt) return true; // 无时间戳视为过期
  return Date.now() - parseInt(cachedAt, 10) > maxAge;
}

function cleanExpiredCache(cacheName, maxAge, maxEntries) {
  return caches.open(cacheName).then(function (c) {
    return c.keys().then(function (keys) {
      var now = Date.now();
      var expired = [];
      keys.forEach(function (req) {
        c.match(req).then(function (res) {
          if (!res || isExpired(res, maxAge)) {
            expired.push(c.delete(req));
          }
        });
      });
      // 超过最大条目时删除最旧的
      if (keys.length > maxEntries) {
        // 按时间戳排序，删除最旧的
        var entries = [];
        keys.forEach(function (req) {
          c.match(req).then(function (res) {
            var ts = res ? parseInt(res.headers.get("sw-cached-at") || "0", 10) : 0;
            entries.push({ req: req, ts: ts });
          });
        });
        entries.sort(function (a, b) { return a.ts - b.ts; });
        var toRemove = entries.slice(0, entries.length - maxEntries);
        toRemove.forEach(function (entry) {
          expired.push(c.delete(entry.req));
        });
      }
      return Promise.all(expired);
    });
  });
}

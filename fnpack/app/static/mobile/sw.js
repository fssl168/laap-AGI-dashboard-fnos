/* LAAP 量化交易控制台 — Service Worker（移动端 PWA）
 * 网络优先静态壳缓存：
 *   - /v1/quant/* 与 WS 数据请求一律不缓存（行情/账户必须新鲜）
 *   - 导航网络优先，失败回退缓存壳（离线可开壳）
 *   - 静态资源（含按需加载的面板脚本）网络优先，成功后写入缓存
 */
var CACHE = "laap-mobile-v1";
var SHELL = ["/static/mobile/index.html", "/index.html"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) {
        return c.addAll([
          "/static/style.css",
          "/static/mobile/style-mobile.css",
          "/static/api.js",
          "/static/ws.js",
          "/static/ui.js",
          "/static/controller.js",
          "/static/mobile/app-mobile.js",
          "/static/mobile/manifest.webmanifest",
        ]).catch(function () { /* 部分资源失败不阻塞安装 */ });
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (k) { return k !== CACHE; })
              .map(function (k) { return caches.delete(k); })
        );
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  var url = req.url || "";
  // 数据请求（REST API / WebSocket）不缓存，直接走网络
  if (url.indexOf("/v1/quant/") !== -1) return;
  if (url.indexOf("events/ws") !== -1) return;

  // 导航请求：网络优先，失败回退离线壳
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).catch(function () {
        return caches.match("/static/mobile/index.html").then(function (r) {
          return r || caches.match("/index.html");
        });
      })
    );
    return;
  }

  // 静态资源：网络优先，成功则写入缓存，失败回退缓存
  e.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.ok && url.indexOf("http") === 0) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      })
      .catch(function () { return caches.match(req); })
  );
});

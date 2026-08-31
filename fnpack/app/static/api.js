/* LAAP 量化控制台 — api.js
 * 统一 HTTP 客户端：超时（AbortController）+ Bearer 鉴权 + 错误分类
 * 全局暴露 window.LAAP.api
 */
(function () {
  "use strict";

  // API 基址：显式覆盖(LAAP_API_BASE) > 本地访问默认后端 11546 > 同源(公网/反向代理)
  var API = window.LAAP_API_BASE || (function () {
    var origin = window.location.origin || (window.location.protocol + "//" + window.location.host);
    // 本地(localhost/127.0.0.1)直接访问前端时，后端默认在 11546（前端端口 ≠ 后端端口）
    if (origin.indexOf("localhost") !== -1 || origin.indexOf("127.0.0.1") !== -1) {
      return "http://127.0.0.1:11546";
    }
    // 公网/内网域名/反向代理：前端与 API 同源
    return origin || "http://127.0.0.1:11546";
  })();
  var API_KEY = window.LAAP_API_KEY || "";
  // 批次 A（轻登录）：登录 token 存 localStorage；存在则优先于 API_KEY 注入
  var AUTH_TOKEN_KEY = "laap.auth_token";
  function getAuthToken() {
    try { return localStorage.getItem(AUTH_TOKEN_KEY) || ""; } catch (e) { return ""; }
  }
  function setAuthToken(token) {
    try {
      if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
      else localStorage.removeItem(AUTH_TOKEN_KEY);
    } catch (e) {}
  }
  // 当前登录用户（/v1/auth/me 或 login 响应缓存）
  function getAuthUser() {
    try { return localStorage.getItem("laap.auth_user") || ""; } catch (e) { return ""; }
  }
  function setAuthUser(uid) {
    try {
      if (uid) localStorage.setItem("laap.auth_user", uid);
      else localStorage.removeItem("laap.auth_user");
    } catch (e) {}
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g,
      function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;",
                              '"': "&quot;", "'": "&#39;" }[c]; });
  }

  // 归类错误为可读中文提示（后端错误响应优先取 message，其次 error）
  function classify(err, status, body) {
    if (err && err.name === "AbortError") return "请求超时";
    if (status === 401) return "未授权（登录过期或无效）";
    if (status === 0 || !status) return "后端不可达（11546 未启动？）";
    var detail = body ? (body.message || body.error || "") : "";
    if (status >= 500) return "后端错误(" + status + ")" + (detail ? ": " + detail : "");
    if (status >= 400) return "请求错误(" + status + ")" + (detail ? ": " + detail : "");
    return "请求失败(" + (status || "网络错误") + ")";
  }

  function fetchJson(path, opts, timeoutMs) {
    opts = opts || {};
    timeoutMs = timeoutMs || 20000;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
    var headers = Object.assign({}, opts.headers || {});
    var token = getAuthToken();
    if (token) headers["Authorization"] = "Bearer " + token;
    else if (API_KEY) headers["Authorization"] = "Bearer " + API_KEY;
    // 批次 A：显式登录身份（登录后所有请求带 X-User-ID，后端 token 优先解析）
    var authUser = getAuthUser();
    if (authUser) headers["X-User-ID"] = authUser;
    var isForm = opts.body instanceof FormData;
    if (opts.body !== undefined && !isForm && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    var init = { method: opts.method || "GET", headers: headers, signal: ctrl.signal };
    if (opts.body !== undefined) {
      // FormData 原样传（浏览器自动带 multipart boundary），其余 JSON 序列化
      init.body = isForm ? opts.body : JSON.stringify(opts.body);
    }

    return fetch(API + path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok) {
          // 批次 A：401 且非 auth 端点 → 广播登出事件（由 app.js 弹登录页）
          if (r.status === 401 && path.indexOf("/v1/auth/") !== 0) {
            try { window.dispatchEvent(new CustomEvent("laap:auth:expired")); } catch (e) {}
          }
          var e = new Error(classify(null, r.status, body));
          e.status = r.status; e.body = body;
          throw e;
        }
        return body;
      });
    }).catch(function (err) {
      if (err && err.message && err.status) throw err; // 已归类
      throw new Error(classify(err, 0, null));
    }).finally(function () { clearTimeout(timer); });
  }

  // GET / POST 便捷方法
  function get(path, query, timeoutMs) {
    if (query) {
      var qs = Object.keys(query).filter(function (k) {
        return query[k] !== undefined && query[k] !== null && query[k] !== "";
      }).map(function (k) {
        return encodeURIComponent(k) + "=" + encodeURIComponent(query[k]);
      }).join("&");
      if (qs) path = path + "?" + qs;
    }
    return fetchJson(path, { method: "GET" }, timeoutMs);
  }
  function post(path, body, timeoutMs) {
    return fetchJson(path, { method: "POST", body: body || {} }, timeoutMs);
  }
  function put(path, body, timeoutMs) {
    return fetchJson(path, { method: "PUT", body: body || {} }, timeoutMs);
  }
  function del(path, timeoutMs) {
    return fetchJson(path, { method: "DELETE" }, timeoutMs);
  }
  // 文件上传（multipart/form-data）
  function upload(path, formData, timeoutMs) {
    return fetchJson(path, { method: "POST", body: formData }, timeoutMs);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.api = {
    base: API,
    key: API_KEY,
    get: get,
    post: post,
    put: put,
    del: del,
    upload: upload,
    fetchJson: fetchJson,
    esc: esc,
    // 批次 A（轻登录）：登录 / 登出 / 当前身份
    login: function (username, password) {
      return post("/v1/auth/login", { username: username, password: password })
        .then(function (body) {
          if (body && body.token) {
            setAuthToken(body.token);
            setAuthUser(body.user_id || username);
          }
          return body;
        });
    },
    logout: function () {
      setAuthToken("");
      setAuthUser("");
    },
    isLoggedIn: function () { return !!getAuthToken(); },
    currentUser: function () { return getAuthUser(); },
    me: function () { return get("/v1/auth/me", null, 8000); },
  };
})();

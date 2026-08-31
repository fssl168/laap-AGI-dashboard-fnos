/* LAAP 量化控制台 — auth.js（批次 A 轻登录）
 * 登录弹层交互 + 顶栏用户徽章刷新 + 401 登出事件处理。
 * 依赖 window.LAAP.api（api.js 已加载）。
 */
(function () {
  "use strict";

  var api = window.LAAP.api;
  var isMobile = !!(window.__LAAP_APP_OPTS && window.__LAAP_APP_OPTS.isMobile);

  function refreshUserBadge() {
    var el = document.getElementById("st_user");
    if (!el) return;
    var uid = api.currentUser();
    if (uid) {
      el.textContent = "👤 " + uid;
      el.className = "badge user-badge on";
    } else {
      el.textContent = "未登录";
      el.className = "badge user-badge";
    }
  }

  function showModal() {
    var m = document.getElementById("auth-modal");
    if (!m) return;
    m.style.display = "flex";
    var logoutBtn = document.getElementById("auth-logout-btn");
    var title = document.getElementById("auth-title");
    var hint = m.querySelector(".auth-hint");
    if (logoutBtn) logoutBtn.style.display = api.isLoggedIn() ? "inline-block" : "none";
    if (title) title.textContent = api.isLoggedIn() ? "切换用户" : "用户登录";
    if (hint) hint.style.display = api.isLoggedIn() ? "none" : "";
    var err = document.getElementById("auth-error");
    if (err) err.style.display = "none";
    var u = document.getElementById("auth-username");
    if (u) u.value = api.currentUser();
    var p = document.getElementById("auth-password");
    if (p) p.value = "";
    if (u) u.focus();
  }

  function hideModal() {
    var m = document.getElementById("auth-modal");
    if (m) m.style.display = "none";
  }

  function showError(msg) {
    var err = document.getElementById("auth-error");
    if (!err) return;
    err.textContent = msg;
    err.style.display = "block";
  }

  function doLogin() {
    var u = (document.getElementById("auth-username") || {}).value || "";
    var p = (document.getElementById("auth-password") || {}).value || "";
    u = u.trim();
    if (!u || !p) { showError("请输入用户名和口令"); return; }
    var btn = document.getElementById("auth-login-btn");
    if (btn) { btn.disabled = true; btn.textContent = "登录中…"; }
    api.login(u, p).then(function () {
      hideModal();
      refreshUserBadge();
      // 登录后刷新顶栏与当前面板数据
      window.dispatchEvent(new CustomEvent("laap:auth:changed", { detail: { user: u } }));
    }).catch(function (err) {
      showError(err.message || "登录失败");
    }).finally(function () {
      if (btn) { btn.disabled = false; btn.textContent = "登 录"; }
    });
  }

  function doLogout() {
    api.logout();
    hideModal();
    refreshUserBadge();
    window.dispatchEvent(new CustomEvent("laap:auth:changed", { detail: { user: "" } }));
  }

  function init() {
    // 顶栏用户徽章：点击弹登录
    var badge = document.getElementById("st_user");
    if (badge) badge.addEventListener("click", showModal);

    var loginBtn = document.getElementById("auth-login-btn");
    if (loginBtn) loginBtn.addEventListener("click", doLogin);
    var cancelBtn = document.getElementById("auth-cancel-btn");
    if (cancelBtn) cancelBtn.addEventListener("click", hideModal);
    var logoutBtn = document.getElementById("auth-logout-btn");
    if (logoutBtn) logoutBtn.addEventListener("click", doLogout);
    // Enter 提交
    var pw = document.getElementById("auth-password");
    if (pw) pw.addEventListener("keydown", function (e) { if (e.key === "Enter") doLogin(); });
    var un = document.getElementById("auth-username");
    if (un) un.addEventListener("keydown", function (e) { if (e.key === "Enter") doLogin(); });
    // 遮罩点击关闭
    var mask = document.getElementById("auth-modal");
    if (mask) mask.addEventListener("click", function (e) { if (e.target === mask) hideModal(); });

    // 401 → 弹出登录（登录过期）
    window.addEventListener("laap:auth:expired", function () {
      showModal();
    });
    refreshUserBadge();
  }

  // 挂到全局，供 app.js/controller.js 复用
  window.LAAP = window.LAAP || {};
  window.LAAP.authUI = { init: init, showModal: showModal, hideModal: hideModal, refreshBadge: refreshUserBadge };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

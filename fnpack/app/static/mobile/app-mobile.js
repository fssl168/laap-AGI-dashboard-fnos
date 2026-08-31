/* LAAP 量化交易控制台 — app-mobile.js（移动端薄壳）
 * 端型声明 + 侧滑菜单/时间线折叠等移动端专属交互。
 * 路由/面板挂载/顶栏/WS 总线/briefMsg 由 static/controller.js 统一提供（F-2 重构），
 * 避免与桌面 app.js 重复实现而漂移。
 */
(function () {
  "use strict";
  window.__LAAP_APP_OPTS = { isMobile: true };
  // 移动端按需懒加载面板脚本（controller.mountPanel 在首次进入某面板时才注入对应脚本）
  window.LAAP_LAZY = true;

  // ── Service Worker 注册（PWA：网络优先静态壳）────────
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("../static/mobile/sw.js").catch(function (e) {
        console.warn("SW 注册失败:", e);
      });
    });
  }

  // ── 侧滑菜单控制 ───────────────────────────────────
  var sidebar = document.getElementById("sidebar");
  var mask = document.getElementById("sidebar-mask");
  var menuBtn = document.getElementById("menu-btn");
  var closeBtn = document.getElementById("sidebar-close");

  function openSidebar() {
    sidebar.classList.add("open");
    mask.classList.add("show");
    menuBtn.classList.add("open");
  }
  function closeSidebar() {
    sidebar.classList.remove("open");
    mask.classList.remove("show");
    menuBtn.classList.remove("open");
  }

  menuBtn.addEventListener("click", function () {
    sidebar.classList.contains("open") ? closeSidebar() : openSidebar();
  });
  closeBtn.addEventListener("click", closeSidebar);
  mask.addEventListener("click", closeSidebar);

  // 导航切换由 controller 处理；切换完成后再关闭菜单
  window.addEventListener("laap:nav", closeSidebar);

  // ── 时间线折叠 ─────────────────────────────────────
  var timelineBar = document.getElementById("timeline-bar");
  var collapseBtn = document.getElementById("timeline-collapse");
  if (collapseBtn && timelineBar) {
    collapseBtn.addEventListener("click", function () {
      timelineBar.classList.toggle("collapsed");
      collapseBtn.textContent = timelineBar.classList.contains("collapsed") ? "▼" : "▲";
    });
  }
})();

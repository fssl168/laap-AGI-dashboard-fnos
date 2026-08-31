/* LAAP 量化交易控制台 — app.js（桌面端薄壳）
 * 端型声明 + 启动公共控制器（static/controller.js）。
 * 路由/面板挂载/顶栏/WS 总线等逻辑已收敛至 controller.js，不再重复实现。
 * 桌面端专属：主菜单（侧栏）折叠/展开，localStorage 记忆。
 */
(function () {
  "use strict";
  window.__LAAP_APP_OPTS = { isMobile: false };

  // ── 主菜单折叠/展开 ────────────────────────────────
  var toggle = document.getElementById("sidebar-toggle");
  var sidebar = document.getElementById("sidebar");
  if (toggle && sidebar) {
    var KEY = "laap.sidebar.collapsed";
    function apply(collapsed) {
      sidebar.classList.toggle("collapsed", collapsed);
      toggle.textContent = collapsed ? "»" : "«";
      // 折叠时用 title 悬浮提示完整菜单名（桌面 hover 可见）
      document.querySelectorAll(".nav-item").forEach(function (a) {
        if (collapsed) a.setAttribute("title", a.textContent.replace(/\s+/g, " ").trim());
        else a.removeAttribute("title");
      });
    }
    var saved = false;
    try { saved = localStorage.getItem(KEY) === "1"; } catch (e) {}
    apply(saved);
    toggle.addEventListener("click", function () {
      var c = !sidebar.classList.contains("collapsed");
      apply(c);
      try { localStorage.setItem(KEY, c ? "1" : "0"); } catch (e) {}
    });
  }

  // ── 底部实时事件栏折叠/展开（与移动端一致：展开 ▲ / 折叠 ▼）──
  var timelineBar = document.getElementById("timeline-bar");
  var tlBtn = document.getElementById("timeline-collapse");
  if (timelineBar && tlBtn) {
    var TKEY = "laap.timeline.collapsed";
    function applyTl(collapsed) {
      timelineBar.classList.toggle("collapsed", collapsed);
      tlBtn.textContent = collapsed ? "▼" : "▲";
    }
    var tsaved = false;
    try { tsaved = localStorage.getItem(TKEY) === "1"; } catch (e) {}
    applyTl(tsaved);
    tlBtn.addEventListener("click", function () {
      var c = !timelineBar.classList.contains("collapsed");
      applyTl(c);
      try { localStorage.setItem(TKEY, c ? "1" : "0"); } catch (e) {}
    });
  }
})();

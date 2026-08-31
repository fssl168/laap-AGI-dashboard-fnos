/* LAAP 量化交易控制台 — controller.js
 * 公共控制器（桌面 index.html / 移动 mobile/index.html 双入口共用）：
 *   hash 路由 + 面板挂载 + WS 总线 + 顶栏状态 + 时间线 + briefMsg + __eventDriven
 * app.js / app-mobile.js 仅保留各端专属交互（移动侧滑菜单/时间线折叠），其余逻辑收敛于此。
 *
 * 端型注入：入口页面在 controller.js 之前设置 window.__LAAP_APP_OPTS = { isMobile: true|false }，
 *           控制器在 DOMContentLoaded（即所有脚本就绪后）读取并按端型启动。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var ws = window.LAAP.ws;
  // panels 实时读取 window.LAAP.panels：懒加载下面板脚本会重建全局对象，
  // 若在初始化时捕获旧引用，mountPanel / wsRouter 将拿不到后续注册的面板。
  function panels() { window.LAAP.panels = window.LAAP.panels || {}; return window.LAAP.panels; }

  var current = null;
  var lastTopRefresh = 0;   // 顶栏账户节流（tick 驱动，15s 一次）
  var booted = false;
  var isMobile = false;

  var DEFAULT = "overview";
  // 批次 C（Tab 编排）：高频交易链路前置（下单决策→执行→记录→账户），
  // 低频（策略/回测/问股/记忆/日志）后置
  var PANEL_ORDER = ["overview", "market", "decision", "execution",
                     "trade", "account", "performance", "evolution", "orchestration",
                     "kline_dashboard",
                     "strategy", "backtest", "ask", "memory", "settings", "system_log"];
  // 静态资源缓存版本：改动前端资源后与 index.html/mobile/index.html 的 ?v= 同步递增
  var ASSET_VER = "2026082309";

  // 统一：连字符→下划线（#/system-log → system_log）
  function normPanelName(h) { return h.replace(/-/g, "_"); }

  // ── 路由 / 面板挂载 ────────────────────────────────
  function switchPanel(name) {
    if (!name || PANEL_ORDER.indexOf(name) < 0) name = DEFAULT;
    if (current === name) return;
    // 隐藏旧面板
    if (current) {
      var oldDomId = "panel-" + current.replace(/_/g, "-");
      var oldView = document.getElementById(oldDomId);
      if (oldView) oldView.classList.remove("active");
    }
    current = name;
    // DOM 元素 ID 用连字符（panel-system-log），名称用下划线（system_log），互相转换
    var domId = "panel-" + name.replace(/_/g, "-");
    var view = document.getElementById(domId);
    if (!view) return console.error("panel not found:", domId);
    view.classList.add("active");
    // 挂载面板（幂等：已挂载则跳过；移动端支持按需懒加载面板脚本）
    mountPanel(name, view);
    // 高亮导航
    document.querySelectorAll(".nav-item").forEach(function (a) {
      a.classList.toggle("active", a.dataset.panel === name);
    });
    // 通知各端壳（移动端借此关闭侧滑菜单）
    try {
      window.dispatchEvent(new CustomEvent("laap:nav", { detail: { panel: name } }));
    } catch (e) { /* 低版本浏览器忽略 */ }
  }

  // 挂载面板：桌面端脚本已全量加载直接挂载；移动端(LAAP_LAZY)未加载时动态注入面板脚本
  function mountPanel(name, view) {
    var p = panels()[name];
    if (p && typeof p.mount === "function") {
      try { p.mount(view); } catch (e) { console.error("panel mount failed:", name, e); }
      return;
    }
    if (window.LAAP_LAZY === true) {
      var s = document.createElement("script");
      // 移动端页面位于 /mobile/ 下，需上溯一级到 /static/panels/；桌面/飞牛主页面直接相对
      var panelBase = (window.__LAAP_APP_OPTS && window.__LAAP_APP_OPTS.isMobile) ? "../static/panels/" : "static/panels/";
      s.src = panelBase + name + ".js?v=" + ASSET_VER;
      s.onload = function () {
        var p2 = panels()[name];
        if (p2 && typeof p2.mount === "function") {
          try { p2.mount(document.getElementById("panel-" + name.replace(/_/g, "-"))); } catch (e) {}
        }
      };
      s.onerror = function () { console.error("panel script load failed:", name); };
      document.head.appendChild(s);
    }
  }

  function route() {
    var h = (location.hash || "").replace(/^#\/?/, "");
    switchPanel(normPanelName(h) || DEFAULT);
  }

  // ── 顶栏状态 ───────────────────────────────────────
  function updateBackendStatus(d) {
    var b = document.getElementById("st_backend");
    if (!b) return;   // 移动端无此徽章，容错
    if (d && d.status === "ok") {
      b.textContent = "后端 ON"; b.className = "badge on";
    } else {
      b.textContent = "后端不可达"; b.className = "badge off";
    }
  }

  function updateDriver(status) {
    if (!status) return;
    // WS system.status 携带 running；首屏 /events/status 映射为 event_driven —— 两源统一判定
    var on = status.running === true || status.event_driven === true;
    if (status.running != null || status.event_driven != null) {
      // 事件驱动模式标志：桌面/移动都设置（orchestration 等面板依赖）
      if (window.LAAP && window.LAAP.panels) window.LAAP.panels.__eventDriven = !!on;
    }
    var b = document.getElementById("st_driver");
    if (!b) return;   // 移动端无此徽章，容错
    if (status.running != null || status.event_driven != null) {
      b.textContent = on ? "事件驱动 ON" : "事件驱动 OFF";
      b.className = on ? "badge on" : "badge warn";
    }
  }

  function updateAccountTop(acct) {
    if (!acct) return;
    var total = document.getElementById("st_total");
    var pnl = document.getElementById("st_pnl");
    var tv = acct.latest_net_value ? acct.latest_net_value.total : null;
    if (total && tv != null) {
      // 移动端顶栏空间小，只显示数值；桌面保留「总资产」前缀
      total.textContent = isMobile
        ? "¥" + Number(tv).toLocaleString("zh-CN")
        : "总资产 " + Number(tv).toLocaleString("zh-CN");
    }
    if (pnl) {
      // 顶栏「浮盈亏」= 持仓实时浮盈亏（行情降级时可能为 0）
      var v = acct.unrealized_pnl != null ? acct.unrealized_pnl : 0;
      var txt = (v > 0 ? "+" : "") + Number(v).toLocaleString("zh-CN");
      pnl.textContent = isMobile ? txt : ("浮盈亏 " + txt);
      pnl.className = "badge mono " + (v > 0 ? "on" : v < 0 ? "off" : "");
    }
  }

  function refreshTopAccount() {
    // 顶栏总资产/浮盈亏随行情节流刷新（15s 一次，避免每轮 tick 打后端）
    var now = Date.now();
    if (now - lastTopRefresh < 15000) return;
    lastTopRefresh = now;
    api.get("/v1/quant/account").then(updateAccountTop).catch(function () {});
  }

  // ── WS 事件：顶栏 + 时间线 + 面板转发 ──────────────
  var stockNames = {};   // 股票代码 → 中文名（dashboard/init 注入，供时间线/消息可读化）
  function wsRouter(ev) {
    var type = ev.type || "";
    var payload = ev.payload || {};
    if (type === "system.status") updateDriver(payload);
    if (type.indexOf("market.tick.") === 0) refreshTopAccount();
    // 时间线（简短摘要，避免刷屏）
    if (type.indexOf("market.tick.") !== 0) {
      var brief = briefMsg(type, payload);
      if (brief) ui.pushTimeline(type, brief);
    }
    // 面板级订阅
    // 面板级订阅（实时读取，懒加载后面板注册的 handler 才会被调用）
    var ps = panels();
    if (ps.__wsHandlers) {
      ps.__wsHandlers.forEach(function (h) {
        try { h(ev); } catch (e) {}
      });
    }
  }

  function briefMsg(type, p) {
    var sym = p.symbol || "";
    var name = (stockNames && stockNames[sym]) ? (" " + stockNames[sym]) : "";
    if (type.indexOf("signal.") === 0) {
      var act = { buy: "买入", sell: "卖出", hold: "持有", abstain: "观望" }[p.action] || p.action || "";
      return sym + name + " · " + act + "信号" + (p.strategy ? "（" + p.strategy + "）" : "");
    }
    if (type.indexOf("trade.") === 0) {
      var side = p.side || (type.split(".").slice(-1)[0]) || "";
      var sideTxt = { buy: "买入", sell: "卖出", open: "开仓", close: "平仓" }[side] || side;
      var price = p.entry_price || p.exit_price || p.price || "";
      var qty = p.quantity || p.qty || "";
      var pnl = (p.pnl != null && p.pnl !== "") ? (" · 盈亏 " + (p.pnl > 0 ? "+" : "") + Number(p.pnl).toLocaleString("zh-CN") + "元") : "";
      return sym + name + " · " + sideTxt + (qty ? " " + qty + "股" : "") + (price ? " @" + price : "") + pnl;
    }
    if (type.indexOf("risk.") === 0) {
      return sym + name + " · 风控拒绝 [" + (p.rule_id || p.rule || "") + "] " + (p.reason || "");
    }
    if (type === "system.status") {
      var drvOn = p.running === true || p.event_driven === true;
      return "事件驱动 " + (drvOn ? "ON" : "OFF") + (p.symbols != null ? " · 监控 " + p.symbols + " 只" : "");
    }
    if (type.indexOf("system.internal.") === 0) {
      var sub = type.split(".").slice(-1)[0];
      var label = {
        daily_cycle: "日终闭环", position_monitor: "持仓监控", error_alert: "错误告警",
        config_updated: "配置更新", kline_collect: "K线采集",
      }[sub] || sub;
      return label + (p.summary ? " · " + p.summary : (p.message ? " · " + p.message : ""));
    }
    return "";
  }

  // ── 启动 ───────────────────────────────────────────
  function boot(opts) {
    if (booted) return;
    booted = true;
    opts = opts || {};
    isMobile = opts.isMobile === true;

    // 时钟
    setInterval(function () {
      var e = document.getElementById("st_time");
      if (e) e.textContent = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    }, 1000);

    // 导航点击拦截：防止默认跳转，统一走 hash 路由
    document.addEventListener("click", function (e) {
      var a = e.target.closest(".nav-item");
      if (!a) return;
      e.preventDefault();
      var panel = a.dataset.panel;
      if (panel) {
        history.pushState(null, "", "#/" + panel);
        route();
      }
    });

    window.addEventListener("hashchange", route);
    route();

    // WS
    ws.on(wsRouter);
    ws.start();

    // 首屏：后端健康 + 账户 + 事件驱动（供顶栏）
    api.get("/health", null, 5000).then(updateBackendStatus).catch(function () {
      updateBackendStatus(null);
    });
    api.get("/v1/quant/account").then(updateAccountTop).catch(function () {});
    api.get("/v1/quant/events/status").then(function (d) {
      updateDriver({ event_driven: d.running === true });
    }).catch(function () {});
    // 股票简称缓存（供时间线/消息可读化）
    api.get("/v1/quant/dashboard/init", null, 8000).then(function (d) {
      stockNames = d.stock_names || {};
    }).catch(function () {});
    // 批次 A：登录/登出后刷新顶栏账户（用户隔离数据）
    window.addEventListener("laap:auth:changed", function () {
      lastTopRefresh = 0;  // 强制立即刷新
      refreshTopAccount();
      // 已挂载面板收到通知自行刷新（面板监听 laap:auth:changed）
      var ps = panels();
      if (ps.__authHandlers) {
        ps.__authHandlers.forEach(function (h) { try { h(); } catch (e) {} });
      }
    });
  }

  window.LAAP = window.LAAP || {};
  // 不覆盖 window.LAAP.panels（panel 模块已直接向此对象注册 mount 函数）
  window.LAAP.app = { switchPanel: switchPanel, current: function () { return current; } };
  window.LAAP.controller = { boot: boot, switchPanel: switchPanel };

  // 自动启动：两端均已在入口页面声明 window.__LAAP_APP_OPTS；
  // 于 DOMContentLoaded 时读取，确保 app.js/app-mobile.js 的端型声明已生效。
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      boot(window.__LAAP_APP_OPTS || {});
    });
  } else {
    boot(window.__LAAP_APP_OPTS || {});
  }
})();

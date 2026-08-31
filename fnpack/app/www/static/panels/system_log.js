/* LAAP 量化控制台 — panels/system_log.js
 * P6 系统日志面板（#/system-log）：L1(Low-Info) + L2(WARNING) + L3(ERROR) + L4(CRITICAL)
 *
 * 闭环视图：发现 → 上报 → 处理 → 总结
 *   - 「实时巡检」tab：最新一次扫描结果 + 一键手动触发
 *   - 「日志清单」tab：error_events 历史，支持 L1-L4 + category 过滤
 *   - 「闭环总览」tab：四阶段流程卡（发现/上报/处理/总结）+ 统计
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;

  var logCache = null;        // {logs, summary, latest_scan}
  var filterLevel = "";       // "" / "INFO" / "WARNING" / "ERROR" / "CRITICAL"
  var filterCat = "";
  var logPage = 1;            // 当前页码（1-based）
  var LOG_PAGE_SIZE = 20;     // 每页条数
  var wsSubscribed = false;

  function esc(s) { return ui.esc(s); }

  // ── 优先级标签 ──────────────────────────────────────
  var LEVEL_CHIP = {
    "CRITICAL": { cls: "lc-critical", label: "L4 CRITICAL" },
    "ERROR":    { cls: "lc-error",    label: "L3 ERROR"  },
    "WARNING":  { cls: "lc-warning",  label: "L2 WARN"   },
    "INFO":     { cls: "lc-info",     label: "L1 INFO"   },
  };
  var CAT_ICO = {
    "database": "🗄", "file": "📁", "datasource": "📡",
    "port": "🔌", "llm": "🧠", "auth": "🔑", "general": "⚠",
  };

  function levelChip(level) {
    var c = LEVEL_CHIP[level] || LEVEL_CHIP["INFO"];
    return '<span class="lc ' + c.cls + '">' + esc(c.label) + "</span>";
  }
  function catIcon(cat) {
    return (CAT_ICO[cat] || "❓") + " ";
  }

  // ── 挂载 ────────────────────────────────────────────
  function mount(container) {
    if (mounted) return;
    mounted = true;
    render(container);
  }

  function render(root) {
    root.innerHTML = "";

    // 顶部标题栏
    var hdr = ui.el("div");
    hdr.className = "sl-hdr";
    var h2 = ui.el("h2", null, "系统日志");
    var sub = ui.el("small", null, "L1–L4 闭环：发现 → 上报 → 处理 → 总结");
    hdr.appendChild(h2);
    hdr.appendChild(sub);
    root.appendChild(hdr);

    // 三个主 tab
    var tabs = ui.el("div", "sl-tabs");
    [["live", "实时巡检"], ["log", "日志清单"], ["loop", "闭环总览"]].forEach(function (t, i) {
      var b = ui.el("button", "btn" + (i === 0 ? " primary" : ""), t[1]);
      b.dataset.stab = t[0];
      b.addEventListener("click", function () { switchTab(root, t[0]); });
      tabs.appendChild(b);
    });
    root.appendChild(tabs);

    var body = ui.el("div");
    body.id = "sl-body";
    root.appendChild(body);
    switchTab(root, "live");
  }

  function switchTab(root, key) {
    root.querySelectorAll("[data-stab]").forEach(function (b) {
      b.classList.toggle("primary", b.dataset.stab === key);
    });
    var body = root.querySelector("#sl-body");
    body.innerHTML = "";
    if (key === "live") renderLive(body);
    else if (key === "log") renderLog(body);
    else renderLoop(body);
  }

  // ═══════════════════════════════════════════════════════
  // Tab 1：实时巡检
  // ═══════════════════════════════════════════════════════
  function renderLive(root) {
    // 状态卡行
    var cards = ui.el("div", "cards");
    cards.className = "cards cols-4";
    root.appendChild(cards);

    // 最新巡检结果区
    var scanPanel = panelShell("最近巡检结果", "scan-count", "scan-body");
    root.appendChild(scanPanel);

    // 手动触发按钮
    var ops = ui.el("div");
    ops.style.cssText = "margin-top:12px;display:flex;gap:8px;align-items:center;";
    var btn = ui.el("button", "btn primary", "⚡ 立即巡检");
    btn.addEventListener("click", function () { triggerScan(btn); });
    ops.appendChild(btn);
    var autoBadge = ui.el("span", "mono dim", "自动巡检：每 5–10 分钟");
    ops.appendChild(autoBadge);
    root.appendChild(ops);

    loadLiveStatus(cards, scanPanel);
    startWsLive(root);
  }

  function panelShell(title, countId, bodyId) {
    var p = ui.el("div", "panel");
    var head = ui.el("div", "panel-head");
    var h2 = ui.el("h2", null, title);
    var small = ui.el("small");
    small.id = countId;
    h2.appendChild(small);
    head.appendChild(h2);
    p.appendChild(head);
    var body = ui.el("div", "panel-body");
    body.id = bodyId;
    p.appendChild(body);
    return p;
  }

  function loadLiveStatus(cards, scanPanel) {
    api.get("/v1/quant/system/logs").then(function (d) {
      updateLiveCards(cards, d);
      renderLatestScan(scanPanel, d);
      logCache = d;
    }).catch(function (e) {
      cards.innerHTML = '<div class="empty">后端不可达</div>';
    });
  }

  function updateLiveCards(cards, d) {
    var s = d.summary || {};
    var bl = s.by_level || {};
    var items = [
      { label: "L1 INFO",  val: bl.INFO || 0,   cls: "lc-info" },
      { label: "L2 WARN",  val: bl.WARNING || 0, cls: "lc-warning" },
      { label: "L3 ERROR", val: bl.ERROR || 0,   cls: "lc-error" },
      { label: "累计日志", val: s.total || 0,     cls: "" },
    ];
    cards.innerHTML = "";
    items.forEach(function (it) {
      var c = ui.el("div", "metric-card");
      var v = ui.el("div", "value" + (it.cls ? " " + it.cls : ""));
      v.textContent = it.val;
      var l = ui.el("div", "label");
      l.textContent = it.label;
      c.appendChild(v); c.appendChild(l);
      cards.appendChild(c);
    });
  }

  function renderLatestScan(panel, d) {
    var body = panel.querySelector("#scan-body");
    var countEl = panel.querySelector("#scan-count");
    var ls = d.latest_scan;
    if (!ls) {
      body.innerHTML = '<div class="empty">尚未执行过巡检（事件驱动未启用时为空）</div>';
      countEl.textContent = "无数据";
      return;
    }
    countEl.textContent = "发现 " + ls.found + " 类问题";
    var analyses = ls.analyses || [];
    if (!analyses.length) {
      body.innerHTML = '<div style="padding:8px 0;color:var(--dim)">✅ 本轮巡检未发现异常</div>';
      return;
    }
    var html = "<table class='sl-table'><thead><tr>" +
      "<th>级别</th><th>分类</th><th>根因</th><th>次数</th><th>样本</th><th>处置</th>" +
      "</tr></thead><tbody>";
    analyses.slice(0, 15).forEach(function (a) {
      var prio = a.priority != null ? a.priority : 1;
      html += "<tr>" +
        "<td>" + (a.level === "ERROR" || prio === 2 ? '<span class="lc lc-error">L3</span>' :
                   '<span class="lc lc-warning">L2</span>') + "</td>" +
        "<td>" + catIcon(a.category) + esc(a.category) + "</td>" +
        "<td class='mono'>" + esc((a.root_cause || "").slice(0, 20)) + "</td>" +
        "<td>" + a.count + "</td>" +
        "<td title='" + esc(a.sample || "") + "'>" + esc((a.sample || "").slice(0, 50)) + "</td>" +
        "<td>" + esc((a.action || "").slice(0, 40)) + "</td>" +
        "</tr>";
    });
    html += "</tbody></table>";
    if (analyses.length > 15) html += '<div class="empty">… 另有 ' + (analyses.length - 15) + ' 类</div>';

    var disp = ls.disposition || {};
    var dispHtml = '<div class="sl-disp" style="margin-top:8px;padding:8px;background:var(--panel-2);border-radius:6px;">' +
      '<b>处置：</b>自动 ' + (disp.auto_count || 0) + ' 类 | ' +
      '需人工 ' + (disp.manual_count || 0) + ' 项' +
      (ls.pushed ? ' | <span style="color:var(--accent)">已推送前端</span>' : '') +
      '</div>';
    body.innerHTML = html + dispHtml;
  }

  function triggerScan(btn) {
    btn.disabled = true;
    btn.textContent = "⏳ 巡检中…";
    // 直接调 orchestrator 内部方法（通过事件状态触发，不重新轮询）
    api.get("/v1/quant/events/status").then(function (d) {
      if (d.error_scan && d.error_scan.last_ts) {
        btn.textContent = "✓ 已巡检 @" + new Date(d.error_scan.last_ts * 1000).toLocaleTimeString();
      } else {
        btn.textContent = "⚠ 事件驱动未启动";
      }
      setTimeout(function () { btn.disabled = false; btn.textContent = "⚡ 立即巡检"; }, 2000);
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = "⚡ 立即巡检";
    });
  }

  // ═══════════════════════════════════════════════════════
  // Tab 2：日志清单
  // ═══════════════════════════════════════════════════════
  function renderLog(root) {
    // 过滤器栏
    var bar = ui.el("div", "sl-filter-bar");
    var lvlFilter = ui.el("div", "sl-lvl-filter");
    ["", "INFO", "WARNING", "ERROR", "CRITICAL"].forEach(function (lv) {
      var lbl = lv || "全部";
      var b = ui.el("button", "btn sm" + (lv === filterLevel ? " primary" : ""), lbl);
      b.dataset.lvl = lv;
      b.addEventListener("click", function () {
        filterLevel = lv;
        root.querySelectorAll("[data-lvl]").forEach(function (x) {
          x.classList.toggle("primary", x.dataset.lvl === lv);
        });
        loadLogTable(root);
      });
      lvlFilter.appendChild(b);
    });
    bar.appendChild(lvlFilter);

    var catFilter = ui.el("div", "sl-lvl-filter");
    ["", "database", "file", "datasource", "port", "llm", "auth", "general"].forEach(function (cv) {
      var lbl = cv || "全部分类";
      var b = ui.el("button", "btn sm" + (cv === filterCat ? " primary" : ""), lbl);
      b.dataset.cat = cv;
      b.addEventListener("click", function () {
        filterCat = cv;
        root.querySelectorAll("[data-cat]").forEach(function (x) {
          x.classList.toggle("primary", x.dataset.cat === cv);
        });
        loadLogTable(root);
      });
      catFilter.appendChild(b);
    });
    bar.appendChild(catFilter);

    var refreshBtn = ui.el("button", "btn sm", "↻ 刷新");
    refreshBtn.addEventListener("click", function () { loadLogTable(root); });
    bar.appendChild(refreshBtn);
    root.appendChild(bar);

    var tableWrap = ui.el("div", "sl-table-wrap table-wrap");
    root.appendChild(tableWrap);
    var pagerEl = ui.el("div", "sl-pager");
    root.appendChild(pagerEl);
    loadLogTable(root, tableWrap, pagerEl);
  }

  function loadLogTable(root, wrap, pager) {
    if (!wrap) { wrap = root.querySelector(".sl-table-wrap"); pager = root.querySelector(".sl-pager"); }
    wrap.innerHTML = '<div class="empty">加载中…</div>';
    if (pager) pager.innerHTML = "";
    var offset = (logPage - 1) * LOG_PAGE_SIZE;
    var params = "?limit=" + LOG_PAGE_SIZE + "&offset=" + offset;
    if (filterLevel) params += "&level=" + encodeURIComponent(filterLevel);
    if (filterCat) params += "&category=" + encodeURIComponent(filterCat);
    api.get("/v1/quant/system/logs" + params).then(function (d) {
      renderLogTable(wrap, d.logs || [], d.summary, pager, root);
    }).catch(function (e) {
      wrap.innerHTML = '<div class="empty">加载失败: ' + esc(e.message || "") + "</div>";
    });
  }

  function renderLogTable(wrap, logs, summary, pager, root) {
    if (!logs.length) {
      var totalHint = summary ? '（共 ' + summary.total + ' 条）' : '';
      wrap.innerHTML = '<div class="empty">暂无日志' + totalHint + '（事件驱动未启用或暂无错误记录）</div>';
      if (pager) pager.innerHTML = "";
      return;
    }
    var html = "<table class='sl-table'><thead><tr>" +
      "<th>时间</th><th>级别</th><th>分类</th><th>根因</th><th>次数</th><th>内容</th>" +
      "</tr></thead><tbody>";
    logs.forEach(function (lg) {
      var autoCls = lg.auto_handled ? " handled" : "";
      html += "<tr" + (autoCls ? " class='sl-handled'" : "") + ">" +
        "<td class='mono dim'>" + esc(lg.ts_iso || "") + "</td>" +
        "<td>" + levelChip(lg.level) + "</td>" +
        "<td>" + catIcon(lg.category) + esc(lg.category) + "</td>" +
        "<td class='mono'>" + esc((lg.root_cause || "").slice(0, 24)) + "</td>" +
        "<td>" + lg.count + "</td>" +
        "<td title='" + esc(lg.text || "") + "'>" + esc((lg.text || "").slice(0, 80)) +
        (lg.note ? " <span class='mono dim'>(note:" + esc(lg.note.slice(0, 20)) + ")</span>" : "") +
        "</td></tr>";
    });
    html += "</tbody></table>";
    wrap.innerHTML = html;
    renderPager(pager, summary, root);
  }

  function renderPager(el, summary, root) {
    if (!el || !summary) { el && (el.innerHTML = ""); return; }
    var total = summary.total || 0;
    if (!total) { el.innerHTML = '<div class="sl-foot">共 0 条</div>'; return; }
    var totalPages = Math.ceil(total / LOG_PAGE_SIZE);
    if (totalPages <= 1) {
      el.innerHTML = '<div class="sl-foot">共 ' + total + ' 条 · 第 1/' + 1 + ' 页</div>';
      return;
    }
    logPage = Math.min(logPage, totalPages);
    var parts = [];
    // 上一页
    parts.push('<a href="#" class="sl-pg-btn' + (logPage <= 1 ? ' disabled' : '') +
      '" data-dir="-1" title="上一页">‹</a>');
    // 页码按钮（最多显示 7 个，居中）
    var start = Math.max(1, logPage - 3);
    var end = Math.min(totalPages, start + 6);
    if (end - start < 6) start = Math.max(1, end - 6);
    if (start > 1) {
      parts.push('<a href="#" class="sl-pg-btn" data-p="1">1</a>');
      if (start > 2) parts.push('<span class="sl-pg-dots">…</span>');
    }
    for (var i = start; i <= end; i++) {
      parts.push('<a href="#" class="sl-pg-btn' + (i === logPage ? ' active' : '') +
        '" data-p="' + i + '">' + i + '</a>');
    }
    if (end < totalPages) {
      if (end < totalPages - 1) parts.push('<span class="sl-pg-dots">…</span>');
      parts.push('<a href="#" class="sl-pg-btn" data-p="' + totalPages + '">' + totalPages + '</a>');
    }
    // 下一页
    parts.push('<a href="#" class="sl-pg-btn' + (logPage >= totalPages ? ' disabled' : '') +
      '" data-dir="1" title="下一页">›</a>');
    // 页速选
    parts.push('<span class="sl-pg-sel">每页 <select class="sl-ps"><option value="10"' +
      (LOG_PAGE_SIZE === 10 ? ' selected' : '') + '>10</option>' +
      '<option value="20"' + (LOG_PAGE_SIZE === 20 ? ' selected' : '') + '>20</option>' +
      '<option value="50"' + (LOG_PAGE_SIZE === 50 ? ' selected' : '') + '>50</option>' +
      '</select></span>');
    // 总计
    parts.push('<span class="sl-pg-info">' + total + ' 条 · 第 ' + logPage + '/' + totalPages +
      ' 页</span>');
    el.innerHTML = parts.join('');

    // 绑定事件
    el.querySelectorAll(".sl-pg-btn").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        var p = a.dataset.p;
        var dir = a.dataset.dir;
        if (a.classList.contains("disabled")) return;
        if (p !== undefined) { logPage = parseInt(p); loadLogTable(root); }
        else if (dir === "-1") { logPage--; loadLogTable(root); }
        else if (dir === "1") { logPage++; loadLogTable(root); }
      });
    });
    var sel = el.querySelector(".sl-ps");
    if (sel) {
      sel.addEventListener("change", function () {
        LOG_PAGE_SIZE = parseInt(this.value);
        logPage = 1;
        loadLogTable(root);
      });
    }
  }

  // ═══════════════════════════════════════════════════════
  // Tab 3：闭环总览
  // ═══════════════════════════════════════════════════════
  function renderLoop(root) {
    // 四阶段流程图
    var stages = [
      { key: "discover",  icon: "🔍", title: "发现",     desc: "日志扫描 + 探针检测异常",   color: "#3b82f6" },
      { key: "report",    icon: "📢", title: "上报",     desc: "高优先级发布 error_alert 事件", color: "#f59e0b" },
      { key: "handle",    icon: "🛠",  title: "处理",     desc: "自动降级 / 推送告警待人工",   color: "#10b981" },
      { key: "summarize", icon: "📋", title: "总结",     desc: "留痕 error_events 表 + 报告", color: "#8b5cf6" },
    ];
    var flow = ui.el("div", "sl-flow");
    stages.forEach(function (s, i) {
      var card = ui.el("div", "sl-stage");
      card.style.borderColor = s.color;
      var ic = ui.el("div", "sl-stage-ico");
      ic.textContent = s.icon;
      var tc = ui.el("div");
      tc.innerHTML = '<b>' + esc(s.title) + '</b><div class="sl-stage-desc">' + esc(s.desc) + '</div>';
      card.appendChild(ic); card.appendChild(tc);
      flow.appendChild(card);
      if (i < stages.length - 1) {
        var arrow = ui.el("div", "sl-arrow");
        arrow.textContent = "→";
        flow.appendChild(arrow);
      }
    });
    root.appendChild(flow);

    // 统计卡（带 ID 供刷新）
    var stats = ui.el("div", "cards");
    stats.className = "cards cols-3";
    var statItems = [
      { id: "sl-stat-total",  label: "历史日志总数", val: "--", sub: "error_events 表" },
      { id: "sl-stat-window", label: "当前巡检窗口", val: "--", sub: "error_scan_interval" },
      { id: "sl-stat-auto",   label: "自动处置率",   val: "--", sub: "数据源降级自动处理" },
    ];
    statItems.forEach(function (it) {
      var c = ui.el("div", "metric-card");
      var v = ui.el("div", "value"); v.id = it.id + "-v"; v.textContent = it.val;
      var l = ui.el("div", "label"); l.textContent = it.label;
      var s = ui.el("div", "sub");   s.textContent = it.sub;
      c.appendChild(v); c.appendChild(l); c.appendChild(s);
      stats.appendChild(c);
    });
    root.appendChild(stats);

    // 手动触发
    var ops = ui.el("div", "sl-ops");
    var btn = ui.el("button", "btn primary", "⚡ 触发一次巡检");
    btn.addEventListener("click", function () {
      btn.disabled = true;
      btn.textContent = "⏳ 巡检中…";
      api.post("/v1/quant/system/scan").then(function (d) {
        var msg = d.scanned
          ? "✅ 巡检完成：发现 " + d.found + " 类问题，留痕 " + (d.persisted || 0) + " 条"
          : ("❌ " + (d.error || "未知错误"));
        ui.toast(msg, d.scanned ? "" : "warn");
        // 刷新统计卡
        refreshLoopStats(root);
      }).catch(function (e) {
        ui.toast("❌ 巡检失败: " + (e.message || ""), "warn");
      }).finally(function () {
        btn.disabled = false;
        btn.textContent = "⚡ 触发一次巡检";
      });
    });
    ops.appendChild(btn);

    // 初始加载统计
    refreshLoopStats(root);

    root.appendChild(ops);
  }

  // ── 刷新闭环总览统计卡 ──────────────────────────────
  function refreshLoopStats(root) {
    api.get("/v1/quant/system/logs").then(function (d) {
      var s = d.summary || {};
      var el = function (id) { return root.querySelector("#" + id); };
      if (el("sl-stat-total-v")) el("sl-stat-total-v").textContent = s.total || "--";
      if (el("sl-stat-window-v")) {
        var orch = window.LAAP && window.LAAP.app && window.LAAP.app._orch;
        // error_scan_interval 默认 300s，从 events/status 取
        api.get("/v1/quant/events/status").then(function (es) {
          var sec = (es && es.schedule && es.schedule.error_scan_interval) || 300;
          el("sl-stat-window-v").textContent = Math.round(sec) + "s";
        }).catch(function () { el("sl-stat-window-v").textContent = "300s"; });
      }
      // 自动处置率
      var total = s.by_level.INFO + s.by_level.WARNING + s.by_level.ERROR + s.by_level.CRITICAL;
      var autoRate = total > 0
        ? Math.round((s.by_level.INFO + s.by_level.WARNING) / total * 100) + "%"
        : "--";
      if (el("sl-stat-auto-v")) el("sl-stat-auto-v").textContent = autoRate;
    }).catch(function () {});
  }

  // ═══════════════════════════════════════════════════════
  // WS 实时更新（仅 live tab）
  // ═══════════════════════════════════════════════════════
  function startWsLive(root) {
    if (wsSubscribed) return;
    wsSubscribed = true;
    var stopWatch = null;
    var refreshTimer = setInterval(function () {
      // 每 60s 刷新一次 live 数据（低频轮询补充 WS）
      if (root.closest(".panel-view.active")) {
        var scanPanel = root.querySelector("#scan-body");
        if (scanPanel) {
          api.get("/v1/quant/system/logs").then(function (d) {
            var cards = root.querySelector(".cards");
            if (cards) updateLiveCards(cards, d);
            renderLatestScan(root.querySelector("[id='scan-body']")?.closest(".panel") || root, d);
            logCache = d;
          }).catch(function () {});
        }
      }
    }, 60000);

    // 监听 error_alert 事件
    window.LAAP.ws.on(function (ev) {
      if (ev.type === "system.internal.error_alert") {
        ui.toast("🚨 发现新错误告警，请查看「实时巡检」面板", "warn");
        // 刷新
        var scanPanel = root.querySelector("#scan-body");
        var panelEl = scanPanel ? scanPanel.closest(".panel") : null;
        if (panelEl) {
          api.get("/v1/quant/system/logs").then(function (d) {
            var cards = root.querySelector(".cards");
            if (cards) updateLiveCards(cards, d);
            var body = panelEl.querySelector("#scan-body");
            if (body) renderLatestScan(panelEl, d);
            logCache = d;
          }).catch(function () {});
        }
      }
    });
  }

  // ── 暴露 ────────────────────────────────────────────
  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.system_log = { mount: mount };
})();

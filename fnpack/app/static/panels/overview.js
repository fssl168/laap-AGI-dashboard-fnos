/* LAAP 量化控制台 — panels/overview.js
 * M1 总览工作台：账户卡片 + 今日信号 + 实时tick榜 + 系统健康 + 最近成交
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var tickMap = {};   // symbol -> tick payload
  var signals = [];
  var tradesCache = []; // 最近成交缓存（供 tick 到达时重渲染浮盈亏）
  var stockNames = {};
  var marketSymbols = []; // 总览实时行情标的 = STOCK_LIST ∪ LAAP_NEWS_SYMBOLS（确定列表）
  var lastAcctRefresh = 0;   // 账户卡节流（tick 驱动，15s 一次）
  var acctCardEls = [];      // [总资产, 现金, 持仓成本, 浮盈亏, 今日] 的 .value/.sub 引用
  // 实时行情排序状态（点击列头切换；tick 重渲染时保留）
  var tickSortKey = "symbol";
  var tickSortDir = "asc";
  // 短线评分缓存（code -> score，由 loadMorningScore 填充）
  var morningScoreMap = {};

  function esc(s) { return ui.esc(s); }

  function render(root) {
    root.innerHTML = "";

    // 1. 账户指标卡 + 市场环境卡（合并为一行，2026-08-24）
    var acctCards = ui.el("div", "cards");
    root.appendChild(acctCards);

    // 2. 最近成交 + 系统健康（PC 一行两列；移动端由 .cols-2 媒体查询自动单列）
    var grid2 = ui.el("div", "cards");
    grid2.className = "cards cols-2";
    grid2.style.alignItems = "start";
    var tradePanel = panelShell("最近成交", "trade-count", "trade-body");
    var healthPanel = panelShell("系统健康", "health-count", "health-body");
    grid2.appendChild(tradePanel);
    grid2.appendChild(healthPanel);
    root.appendChild(grid2);

    // 3. 今日信号 + 实时 tick 榜（PC 一行两列；移动端自动单列）
    var grid = ui.el("div", "cards");
    grid.className = "cards cols-2";
    grid.style.alignItems = "start";
    var sigPanel = panelShell("今日信号", "sig-count", "sig-body");
    var tickPanel = panelShell("实时行情", "tick-count", "tick-body");
    grid.appendChild(sigPanel);
    grid.appendChild(tickPanel);
    root.appendChild(grid);

    loadAccount(acctCards);
    loadRegime(acctCards);   // 市场环境卡并入账户行（同容器追加）
    loadSignals(sigPanel, tickPanel);
    loadTrades(tradePanel);
    loadHealth(healthPanel);
    loadMorningScore(tickPanel);  // 短线评分 × 行情表

    // 市场环境 5 分钟刷新（仅总览激活时）
    setInterval(function () {
      var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
      if (cur === "overview") loadRegime(acctCards);
    }, 300000);

    // 扫描效果已取消

    // 系统健康 60s 轮询（仅总览面板激活时，避免后台空刷）
    setInterval(function () {
      var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
      if (cur === "overview") loadHealth(healthPanel);
    }, 60000);
    // 短线评分 60s 轮询（tick 到达时也会重渲，此处补全盘间空闲刷新）
    setInterval(function () {
      var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
      if (cur === "overview") loadMorningScore();
    }, 60000);

    // 订阅 WS
    window.LAAP.ws.on(function (ev) {
      var t = ev.type || "";
      var p = ev.payload || {};
      if (t.indexOf("market.tick.") === 0) {
        tickMap[p.symbol] = p;
        renderTicks(root.querySelector("#tick-body"));
        root.querySelector("#tick-count").textContent = marketSymbols.length + " 只";
        // 未平仓持仓浮盈亏随实时价刷新
        if (tradesCache.length) {
          renderTrades(root.querySelector("#trade-body"), tradesCache);
        }
        // 账户统计随行情节流刷新（15s 一次，避免每轮 tick 打后端）
        refreshAccount(root.querySelector(".cards"));
      } else if (t.indexOf("signal.") === 0) {
        signals.unshift(p); if (signals.length > 50) signals.pop();
        renderSignals(root.querySelector("#sig-body"));
        root.querySelector("#sig-count").textContent = signals.length + " 条";
      } else if (t.indexOf("trade.") === 0) {
        appendTrade(root.querySelector("#trade-body"), p);
      }
    });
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

  // ── 市场环境（P3 regime）────────────────────────────
  function loadRegime(cards) {
    api.get("/v1/quant/regime", null, 5000).then(function (r) {
      if (!cards || !cards.parentNode) return;
      // 只移除本组上次渲染的 regime 卡（2026-08-24：与账户卡同容器，不能清空整个 cards）
      cards.querySelectorAll(".regime-card").forEach(function (el) { el.remove(); });
      var regimeMap = { trend: "趋势", range: "震荡", volatile: "高波动" };
      var regime = r.regime || "range";
      var rCls = regime === "trend" ? "" : regime === "volatile" ? "red" : "";
      var atr = r.atr_pct != null ? (Number(r.atr_pct) * 100).toFixed(1) + "%" : "-";
      var adx = r.adx != null ? Number(r.adx).toFixed(0) : "-";
      var ts = r.trend_strength != null ? Number(r.trend_strength).toFixed(2) : "-";
      var enabled = r.enabled !== false;
      function addRegimeCard(label, value, cls, sub) {
        var card = ui.metricCard(label, value, { cls: cls, sub: sub });
        card.className += " regime-card";
        cards.appendChild(card);
      }
      addRegimeCard("市场环境", enabled ? (regimeMap[regime] || regime) : "未启用",
        rCls, enabled ? (r.reason || "") : "REGIME_ENABLED=0");
      addRegimeCard("ATR%", atr, "", "波动率(近窗口均值)");
      addRegimeCard("ADX", adx, "", "趋势强度(≥25=趋势)");
      addRegimeCard("斜率", ts, "", "归一化[-1,1]");
    }).catch(function () { /* 后端失败保持空，fail-closed */ });
  }

  // ── 账户 ───────────────────────────────────────────
  function loadAccount(cards) {
    api.get("/v1/quant/account").then(function (a) {
      updateAcct(cards, a);
    }).catch(function (e) {
      cards.innerHTML = "";
      cards.appendChild(ui.metricCard("账户", "不可用", { sub: e.message }));
    });
  }
  // 更新 5 张账户卡（首建/刷新共用；刷新时按引用更新避免整卡闪动）
  function updateAcct(cards, a) {
    var nv = a.latest_net_value || {};
    var upnl = a.unrealized_pnl != null ? a.unrealized_pnl : 0;
    var rp = a.today_pnl != null ? a.today_pnl : 0;
    var posCount = (a.positions || []).length;
    var vals = [
      fmt(nv.total),
      fmt(a.cash),
      fmt(a.open_position_value),
      (upnl > 0 ? "+" : "") + fmt(upnl),
      (rp > 0 ? "+" : "") + fmt(rp),
    ];
    var subs = [
      "cash+持仓",
      "可用资金",
      posCount + " 只持仓",
      "实时 MTM",
      "今日平仓净额",
    ];
    var cls = [
      "",
      "",
      "",
      upnl > 0 ? "up" : upnl < 0 ? "down" : "",
      rp > 0 ? "up" : rp < 0 ? "down" : "",
    ];
    if (acctCardEls.length !== 5) {
      // 首次：建卡（2026-08-24：只清账户卡，不碰同容器的 regime 卡）
      cards.querySelectorAll(".acct-card").forEach(function (el) { el.remove(); });
      acctCardEls = [];
      ["总资产", "现金", "持仓成本", "浮动盈亏", "今日已实现"].forEach(function (label, i) {
        var c = ui.metricCard(label, vals[i], { cls: cls[i], sub: subs[i] });
        c.className += " acct-card";
        cards.appendChild(c);
        acctCardEls.push({
          value: c.querySelector(".value"),
          sub: c.querySelector(".sub"),
        });
      });
    } else {
      // 刷新：只更新文本与色阶，不重建（避免闪烁）
      acctCardEls.forEach(function (ref, i) {
        ref.value.textContent = vals[i];
        ref.value.className = "value" + (cls[i] ? " " + cls[i] : "");
        if (ref.sub) ref.sub.textContent = subs[i];
      });
    }
  }
  function refreshAccount(cards) {
    if (!cards) return;
    // 仅总览面板激活时刷新（tick 全局推送，后台面板不空刷）
    var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
    if (cur !== "overview") return;
    var now = Date.now();
    if (now - lastAcctRefresh < 15000) return;  // 节流：tick 5s 一轮 → 每 3 轮刷新一次
    lastAcctRefresh = now;
    api.get("/v1/quant/account").then(function (a) {
      updateAcct(cards, a);
    }).catch(function () { /* 后端瞬时失败保持旧值，fail-closed */ });
  }
  function fmt(v) {
    if (v == null) return "--";
    return Number(v).toLocaleString("zh-CN", { maximumFractionDigits: 0 });
  }

  // ── 信号 ───────────────────────────────────────────
  function loadSignals(panel, tickPanel) {
    var body = panel.querySelector("#sig-body");
    api.get("/v1/quant/dashboard/init").then(function (d) {
      stockNames = d.stock_names || {};
      marketSymbols = d.market_symbols || [];
      signals = (d.signals || []).slice(0, 30).map(function (s) {
        return { symbol: s.symbol, action: s.action, strategy: s.strategy || "",
                 rationale: s.rationale, ts: s.ts,
                 sell_signal: s.sell_signal || null };   // P3-7: 看空自动平仓标注
      });
      renderSignals(body);
      panel.querySelector("#sig-count").textContent = signals.length + " 条";
      // 实时行情：按确定标的列表渲染（价格待 tick 到达填充）
      if (tickPanel) {
        renderTicks(tickPanel.querySelector("#tick-body"));
        tickPanel.querySelector("#tick-count").textContent = marketSymbols.length + " 只";
      }
    }).catch(function () { body.innerHTML = '<div class="empty">后端不可达</div>'; });
  }
  function renderSignals(body) {
    ui.renderTableMobile(body, [
      { key: "symbol", label: "标的", render: symLabel },
      { key: "strategy", label: "策略", render: function (r) { return esc(r.strategy || "—"); } },
      { key: "action", label: "动作", render: function (r) {
        // P3-7: sell_signal 标记看空自动平仓
        var cls = r.action === "buy" ? "chip" : r.action === "sell" ? "chip yellow" : "chip gray";
        var txt = esc(r.action || "—");
        if (r.sell_signal && r.sell_signal.source === "bearish_news") {
          txt += ' <span class="chip red" title="看空自动平仓">看空</span>';
        }
        return '<span class="' + cls + '">' + txt + '</span>';
      }},
      { key: "rationale", label: "依据", render: function (r) { return '<span title="' + esc(r.rationale) + '">' + esc((r.rationale || "").slice(0, 30)) + "</span>"; } },
    ], signals, { titleKeys: ["symbol", "action"] });
  }
  function symLabel(r) {
    return stockNames[r.symbol] ? r.symbol + " <span class='chip'>" + esc(stockNames[r.symbol]) + "</span>" : esc(r.symbol);
  }

  // ── 实时 tick ──────────────────────────────────────
  // 列排序键（缺价/缺涨跌幅 → null，无论升序降序都排最后）
  function tickSortValue(r, key) {
    if (key === "symbol") return r.symbol || "";
    if (key === "price") return r.price == null ? null : Number(r.price);
    if (key === "change_pct") return r.change_pct == null ? null : Number(r.change_pct);
    if (key === "score") { var s = morningScoreMap[r.symbol]; return s != null ? Number(s.vol_ratio) : null; }
    if (key === "strength") { var s = morningScoreMap[r.symbol]; return s != null ? Number(s.score) : null; }
    return r[key];
  }
  // ── 短线评分缓存（与 market.js「短线评分」Tab 共用同一 API）──
  function loadMorningScore() {
    api.get("/v1/quant/market/morning_score", { top_n: 200 }, 25000)
      .then(function (d) {
        if (!d.ok || !d.top) return;
        var m = {};
        d.top.forEach(function (s) { m[s.code] = s; });
        morningScoreMap = m;
      })
      .catch(function () { /* fail-closed：评分缺失时量比分列显示"-" */ });
  }
  function renderTicks(body) {
    // 标的 = 确定列表（marketSymbols）；未加载到列表时退回 tick 已到达标的
    var syms = marketSymbols.length ? marketSymbols : Object.keys(tickMap);
    var rows = syms.map(function (s) { return tickMap[s] || { symbol: s }; });
    if (!rows.length) { body.innerHTML = '<div class="empty">暂无标的</div>'; return; }
    // 按当前排序列/方向重排（tick 到达重渲染时保留用户排序；缺值恒排最后）
    rows.sort(function (a, b) {
      var va = tickSortValue(a, tickSortKey);
      var vb = tickSortValue(b, tickSortKey);
      var missA = va == null || va === "";
      var missB = vb == null || vb === "";
      if (missA && missB) return 0;
      if (missA) return 1;   // 缺值无论升序降序都排最后（不受方向取反影响）
      if (missB) return -1;
      var cmp;
      if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
      else cmp = String(va).localeCompare(String(vb), "zh-Hans-CN");
      return tickSortDir === "desc" ? -cmp : cmp;
    });
    ui.renderTableMobile(body, [
      { key: "symbol", label: "标的", sortable: true, render: symLabel },
      { key: "price", label: "现价", sortable: true, cls: function () { return "price"; } },
      { key: "change_pct", label: "涨跌幅", sortable: true, render: function (r) { return ui.chgTxt(r.change_pct); } },
      { key: "score", label: "量比分", sortable: true, render: function (r) {
          var s = morningScoreMap[r.symbol];
          if (!s) return "-";
          var v = Number(s.vol_ratio) || 0;
          return v > 1.5 ? '<span class="chip yellow">' + v.toFixed(1) + "</span>" : v.toFixed(1);
        }},
      { key: "strength", label: "强度", sortable: true, render: function (r) {
          var s = morningScoreMap[r.symbol];
          if (!s) return "-";
          var v = Number(s.score) || 0;
          if (v >= 10) return '<span class="chip" style="background:#16a34a;color:#fff">强势</span>';
          if (v >= 6)  return '<span class="chip blue">关注</span>';
          return '<span class="chip gray">' + v.toFixed(1) + '分</span>';
        }},
      { key: "marks", label: "标记", render: function (r) {
        var m = [];
        if (r.is_limit_up) m.push('<span class="tag lu">涨停</span>');
        if (r.is_limit_down) m.push('<span class="tag ld">跌停</span>');
        if (r.used_fallback) m.push('<span class="tag fb">降级</span>');
        // P1 round2: RSI 超买/超卖标签（与 market.js radarHtml 一致）
        if (r.rsi != null) {
          if (r.rsi > 70) m.push('<span class="tag" style="background:#dc2626;color:#fff">RSI' + r.rsi.toFixed(0) + '</span>');
          else if (r.rsi < 30) m.push('<span class="tag" style="background:#16a34a;color:#fff">RSI' + r.rsi.toFixed(0) + '</span>');
        }
        // 始终显示数据来源（可靠性透明）；stub=合成价
        if (r.source) {
          m.push('<span class="tag src">' + esc(r.source) + "</span>");
        }
        return m.join("") || "-";
      } },
    ], rows, {
      sortable: true,
      sortKey: tickSortKey,
      sortDir: tickSortDir,
      onSort: function (key, dir) {
        tickSortKey = key;
        tickSortDir = dir;
        renderTicks(body);  // 保持排序状态重渲染
      },
      titleKeys: ["symbol"],
    });
  }

  // ── 成交 ───────────────────────────────────────────
  function loadTrades(panel) {
    var body = panel.querySelector("#trade-body");
    // 只查今天（YYYYMMDD），与"最近成交只显示当天"的需求对齐
    var today = new Date();
    var dateStr = today.getFullYear() +
      String(today.getMonth() + 1).padStart(2, "0") +
      String(today.getDate()).padStart(2, "0");
    api.get("/v1/quant/trades?date=" + dateStr).then(function (rows) {
      tradesCache = (rows || []).slice(0, 20);
      renderTrades(body, tradesCache);
      panel.querySelector("#trade-count").textContent = tradesCache.length + " 条";
    }).catch(function () { body.innerHTML = '<div class="empty">-</div>'; });
  }
  function renderTrades(body, list) {
    ui.renderTableMobile(body, [
      { key: "symbol", label: "标的", render: symLabel },
      { key: "side", label: "方向", render: function (r) {
        // 2026-08-19: 已平仓(有 exit_price/exit_ts)方向显示为「平」,
        // 避免用户误把已平仓的原始 buy 开仓当成仍在持有。
        if (r.exit_price != null || r.exit_ts != null) {
          return '<span class="act sell">平</span>';
        }
        return r.side === "sell" ? ui.actionBadge("sell") : ui.actionBadge("buy");
      } },
      { key: "quantity", label: "数量" },
      { key: "entry_price", label: "价" },
      { key: "pnl_pct", label: "盈亏", render: function (r) {
        // 已平仓：显示已实现盈亏
        if (r.pnl_pct != null) {
          var v = r.pnl_pct * 100;
          return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
        }
        // 未平仓：用实时价算浮盈亏（tick 未到时显示 -）
        var cur = tickMap[r.symbol] && tickMap[r.symbol].price;
        if (cur == null || !r.entry_price) return "-";
        var fp = (Number(cur) - Number(r.entry_price)) / Number(r.entry_price) * 100;
        return '<span class="' + (fp > 0 ? "up" : fp < 0 ? "down" : "") + '">' + (fp > 0 ? "+" : "") + fp.toFixed(2) + "% 浮</span>";
      } },
    ], list, { titleKeys: ["symbol", "side"] });
  }
  function appendTrade(body, t) {
    // 简化：重拉一次（低频事件）
    loadTrades(body.closest(".panel"));
  }

  // ── 系统健康 ───────────────────────────────────────
  function loadHealth(panel) {
    var body = panel.querySelector("#health-body");
    var html = "";
    api.get("/health", null, 5000).then(function (d) {
      html += row("后端", d.status === "ok" ? "ON" : "OFF", d.status === "ok");
      return api.get("/v1/quant/events/status").then(function (es) {
        html += row("事件驱动", es.running ? "ON" : "OFF", es.running === true);
        if (es.ws_bridge) {
          // stats() 的 clients 是 {cid:{...}} 对象，数量在 client_count
          html += row("WS 客户端数", es.ws_bridge.client_count != null ? es.ws_bridge.client_count : "-", true);
          html += row("WS 总线订阅", es.ws_bridge.bus_subscribed != null ? es.ws_bridge.bus_subscribed : "-", es.ws_bridge.bus_subscribed === true);
        }
        body.innerHTML = html;
        panel.querySelector("#health-count").textContent = "ok";
      });
    }).catch(function (e) {
      body.innerHTML = row("后端", "不可达", false) + '<div class="empty">' + esc(e.message) + "</div>";
    });
  }
  function row(label, val, on) {
    var cls = on === true ? "on" : (on === false ? "off" : "");
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
      "<span class='dim'>" + esc(label) + "</span>" +
      '<span class="mono ' + cls + '">' + esc(String(val)) + "</span></div>";
  }

  // ── 挂载 ───────────────────────────────────────────
  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.overview = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

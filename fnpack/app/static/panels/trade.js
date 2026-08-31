/* LAAP 量化控制台 — panels/trade.js v202608232330
 * 6 sub-tabs: 自动订单 / 手动下单 / 成交记录 / 日终结算 / 教训沉淀 / 信号流
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var tickMap = {};
  var stockNames = {};

  function esc(s) { return ui && ui.esc ? ui.esc(s) : String(s || ''); }

  // ── helpers ────────────────────────────────────────────────
  // fmtTs 兼容两种调用：renderTable 传单参(row)，手动传双参(row, key)
  // 单参时自动从 row 中取第一个时间戳字段（filled_ts / entry_ts / ts）
  function fmtTs(row, key) {
    var ts;
    if (key != null) {
      ts = row[key];
    } else {
      ts = row.filled_ts != null ? row.filled_ts : row.entry_ts != null ? row.entry_ts : row.ts;
    }
    if (ts == null || ts === "") return "-";
    var n = Number(ts);
    if (!isFinite(n)) return "-";
    var d = new Date(n * 1000);
    if (isNaN(d.getTime())) return "-";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  // 从 signal_id 提取股票代码（格式：603989:timestamp）
  function extractSymbol(signalId) {
    if (!signalId) return "";
    var parts = String(signalId).split(":");
    return parts[0] || "";
  }

  function symLabel(r) {
    // 优先用 symbol 字段，否则从 signal_id 提取
    var sym = r.symbol || extractSymbol(r.signal_id);
    return sym ? (stockNames[sym] ? sym + " <span class='chip'>" + esc(stockNames[sym]) + "</span>" : esc(sym)) : "-";
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function panel(title, bodyId) {
    var p = ui.el("div", "panel");
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    p.appendChild(h);
    var b = ui.el("div", "panel-body");
    b.id = bodyId;
    b.innerHTML = '<div class="empty">加载中…</div>';
    p.appendChild(b);
    return p;
  }

  // ── 6 sub-tabs state ───────────────────────────────────────
  var subTabs = ["auto","manual","trades","daily","outcomes","signals"];
  var subLabels = ["自动订单","手动下单","成交记录","日终结算","教训沉淀","信号流"];

  function render(root) {
    root.innerHTML = "";
    stockNames = Object.assign({}, window.LAAP.panels._sharedStockNames || {});

    api.get("/v1/quant/dashboard/init").then(function (d) {
      stockNames = Object.assign(stockNames, d.stock_names || {});
      window.LAAP.panels._sharedStockNames = stockNames;
    }).catch(function () {});

    // ── tab bar（置顶）────────────────────────────────────────
    var tabBar = ui.el("div");
    tabBar.style.cssText = "display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;";
    ui.tabScroll(tabBar);
    var panes = [];

    // 先把 tab bar 固定到 root 顶部
    root.appendChild(tabBar);

    subTabs.forEach(function (name, idx) {
      var btn = ui.el("button", "btn", subLabels[idx]);
      btn.addEventListener("click", (function(clickIdx, clickPane) {
        return function () {
          var targetName = subTabs[clickIdx];
          for (var j = 0; j < panes.length; j++) {
            panes[j].style.display = (subTabs[j] === targetName) ? "" : "none";
            tabBar.children[j].className = (j === clickIdx) ? "btn primary" : "btn";
          }
        };
      })(idx, panes[idx]));
      if (idx === 0) btn.className = "btn primary"; else btn.className = "btn";
      tabBar.appendChild(btn);
      var pane = ui.el("div");
      pane.style.display = idx === 0 ? "" : "none";
      root.appendChild(pane);
      panes.push(pane);
    });

    // 预加载所有 tab 内容（切换时只显示，不重新请求）
    for (var i = 0; i < subTabs.length; i++) {
      try { loadSubTab(subTabs[i], panes[i]); }
      catch (e) { console.error("预加载失败 " + subTabs[i] + ":", e); }
    }

    // ── sub-tab loaders ───────────────────────────────────────
    function loadSubTab(name, box) {
      switch (name) {
        case "auto":  renderAutoOrders(box); break;
        case "manual": renderManualTab(box); break;
        case "trades": renderTrades(box); break;
        case "daily": renderDaily(box); break;
        case "outcomes": renderOutcomes(box); break;
        case "signals": renderSignals(box); break;
      }
    }

    // ── 1. 自动订单 ────────────────────────────────────────────
    function renderAutoOrders(box) {
      box.innerHTML = "";
      box.appendChild(panel("系统自动订单（source=auto）", "auto-orders-body"));
      api.get("/v1/quant/orders?source=auto").then(function (rows) {
        var body = document.getElementById("auto-orders-body");
        if (!body) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无自动订单</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "id", label: "订单" },
          { key: "status", label: "状态", render: function (r) {
            var cls = r.status === "filled" ? "chip" : r.status === "pending" ? "chip yellow" : "chip red";
            return '<span class="' + cls + '">' + esc(r.status) + '</span>';
          }},
          { key: "signal_id", label: "信号" },
          { key: "symbol", label: "标的", render: symLabel },
          { key: "filled_ts", label: "时间", render: fmtTs },
          { key: "client_request_id", label: "幂等键" },
        ], rows.slice(0, 100), { titleKeys: ["symbol", "status"] });
      }).catch(function (e) {
        var body = document.getElementById("auto-orders-body");
        if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 2. 手动下单 ────────────────────────────────────────────
    function renderManualTab(box) {
      box.innerHTML = "";

      // 下单表单
      var formPanel = ui.el("div", "panel");
      formPanel.appendChild(head("手动下单（source=manual · fail-closed）"));
      var fb = ui.el("div", "panel-body");
      fb.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;align-items:end;";

      var symBox = ui.el("div");
      symBox.appendChild(ui.el("div", "dim", "标的"));
      var symInput = ui.el("input", "input");
      symInput.id = "trade-symbol";
      symInput.value = "600519";
      symInput.style.width = "90px";
      symBox.appendChild(symInput);
      fb.appendChild(symBox);

      var sideBox = ui.el("div");
      sideBox.appendChild(ui.el("div", "dim", "方向"));
      var sideSel = ui.el("select", "input");
      sideSel.id = "trade-side";
      sideSel.innerHTML = '<option value="buy">买入</option><option value="sell">卖出</option>';
      sideBox.appendChild(sideSel);
      fb.appendChild(sideBox);

      var qtyBox = ui.el("div");
      qtyBox.appendChild(ui.el("div", "dim", "数量(股)"));
      var qtyInput = ui.el("input", "input");
      qtyInput.id = "trade-qty";
      qtyInput.value = "100";
      qtyInput.style.width = "80px";
      qtyBox.appendChild(qtyInput);
      fb.appendChild(qtyBox);

      var priceBox = ui.el("div");
      priceBox.appendChild(ui.el("div", "dim", "实时参考价"));
      var priceSpan = ui.el("span", "mono", "--");
      priceSpan.id = "trade-price";
      priceBox.appendChild(priceSpan);
      fb.appendChild(priceBox);

      var confirmBox = ui.el("div");
      confirmBox.appendChild(ui.el("div", "dim", "二次确认词"));
      var confirmInput = ui.el("input", "input");
      confirmInput.id = "trade-confirm";
      confirmInput.placeholder = "输入「确认执行」";
      confirmInput.style.width = "140px";
      confirmBox.appendChild(confirmInput);
      fb.appendChild(confirmBox);

      var actRow = ui.el("div");
      actRow.style.cssText = "display:flex;gap:8px;";
      var decideBtn = ui.el("button", "btn", "先看建议（decide）");
      var orderBtn = ui.el("button", "btn primary", "提交订单");
      actRow.appendChild(decideBtn);
      actRow.appendChild(orderBtn);
      fb.appendChild(actRow);
      formPanel.appendChild(fb);
      box.appendChild(formPanel);

      var resultPanel = ui.el("div", "panel");
      resultPanel.appendChild(head("执行结果"));
      var rb = ui.el("div", "panel-body");
      rb.id = "trade-result";
      rb.innerHTML = '<div class="empty">—</div>';
      resultPanel.appendChild(rb);
      box.appendChild(resultPanel);

      var note = ui.el("div", "dim");
      note.textContent = "安全说明：下单前必经 TradingSelf 审核 + R1-R5 风控门；非交易时段/行情降级/未确认词均拒绝（fail-closed）。";
      note.style.cssText = "margin:4px 0 10px;font-size:11px;";
      box.appendChild(note);

      // 实时价格预填
      var lastTick = tickMap[symInput.value.trim()];
      if (lastTick && lastTick.price != null) {
        priceSpan.textContent = Number(lastTick.price).toFixed(2);
      }
      symInput.addEventListener("change", function () {
        var t = tickMap[symInput.value.trim()];
        priceSpan.textContent = t && t.price != null ? Number(t.price).toFixed(2) : "--";
      });
      window.LAAP.ws.on(function (ev) {
        var t = ev.type || "";
        var p = ev.payload || {};
        if (t.indexOf("market.tick.") === 0) {
          tickMap[p.symbol] = p;
          var cur = document.getElementById("trade-symbol");
          if (cur && p.symbol === cur.value.trim() && p.price != null) {
            var ps = document.getElementById("trade-price");
            if (ps) ps.textContent = Number(p.price).toFixed(2);
          }
        }
      });

      decideBtn.addEventListener("click", function () { doDecide(rb); });
      orderBtn.addEventListener("click", function () { doOrder(rb); });

      // 手动订单记录
      box.appendChild(panel("手动下单记录（source=manual）", "manual-orders-body"));
      api.get("/v1/quant/orders?source=manual").then(function (rows) {
        var body = document.getElementById("manual-orders-body");
        if (!body) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无手动订单</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "id", label: "订单" },
          { key: "status", label: "状态", render: function (r) {
            var cls = r.status === "filled" ? "chip" : r.status === "pending" ? "chip yellow" : "chip red";
            return '<span class="' + cls + '">' + esc(r.status) + "</span>";
          }},
          { key: "symbol", label: "标的", render: symLabel },
          { key: "filled_ts", label: "时间", render: fmtTs },
          { key: "client_request_id", label: "幂等键" },
        ], rows.slice(0, 100), { titleKeys: ["symbol", "status"] });
      }).catch(function (e) {
        var body = document.getElementById("manual-orders-body");
        if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 3. 成交记录 ────────────────────────────────────────────
    function renderTrades(box) {
      box.innerHTML = "";
      box.appendChild(panel("成交记录", "trades-body"));
      api.get("/v1/quant/trades").then(function (rows) {
        var body = document.getElementById("trades-body");
        if (!body) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无成交</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "entry_ts", label: "时间", render: fmtTs },
          { key: "symbol", label: "标的", render: symLabel },
          { key: "side", label: "方向", render: function (r) {
            if (r.exit_price != null || r.exit_ts != null) {
              return '<span class="act sell">平</span>';
            }
            return r.side === "sell" ? ui.actionBadge("sell") : ui.actionBadge("buy");
          }},
          { key: "quantity", label: "数量" },
          { key: "entry_price", label: "入价" },
          { key: "exit_price", label: "出价", render: function (r) { return r.exit_price != null ? r.exit_price : "-"; } },
          { key: "pnl", label: "盈亏", render: function (r) {
            if (r.pnl == null) return "-";
            var v = r.pnl;
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + Number(v).toFixed(0) + "</span>";
          }},
          // P1 round2: 平仓原因（monitor_positions / evaluate_signal / news_pipeline 看空平仓）
          { key: "close_reason", label: "平仓原因", render: function (r) {
            if (!r.close_reason) return '<span class="chip gray">—</span>';
            var cls = r.close_reason === "stop_loss" ? "chip red"
                    : r.close_reason === "take_profit" ? "chip"
                    : r.close_reason === "trailing_stop" ? "chip yellow"
                    : r.close_reason === "rsi_overbought" ? "chip red"
                    : r.close_reason === "atr_stop" ? "chip orange"
                    : r.close_reason === "bearish_news" ? "chip purple"
                    : "chip gray";
            return '<span class="' + cls + '">' + esc(r.close_reason) + '</span>';
          }},
        ], (rows || []).slice(0, 1000), { titleKeys: ["symbol", "side"] });
      }).catch(function (e) {
        var body = document.getElementById("trades-body");
        if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 4. 日终结算 ────────────────────────────────────────────
    function renderDaily(box) {
      box.innerHTML = "";

      // 今日日期输入
      var today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      var ctrlRow = ui.el("div");
      ctrlRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:10px;";
      ctrlRow.appendChild(ui.el("span", "dim", "日期"));
      var dateInput = ui.el("input", "input");
      dateInput.id = "daily-date";
      dateInput.value = today;
      dateInput.style.width = "110px";
      ctrlRow.appendChild(dateInput);
      var queryBtn = ui.el("button", "btn", "查询");
      queryBtn.addEventListener("click", function () { doDailyQuery(box); });
      ctrlRow.appendChild(queryBtn);
      box.appendChild(ctrlRow);

      // KPI 卡片
      var kpiPanel = ui.el("div", "panel");
      kpiPanel.appendChild(head("日终结算 " + today));
      var kpiBody = ui.el("div", "panel-body");
      kpiBody.id = "daily-kpi";
      kpiBody.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;";
      kpiPanel.appendChild(kpiBody);
      box.appendChild(kpiPanel);

      // 持仓明细
      box.appendChild(panel("当日持仓明细", "daily-pos-body"));

      doDailyQuery(box, today, kpiPanel);
    }

    function doDailyQuery(box, dateStr, kpiPanel) {
      var ds = dateStr || document.getElementById("daily-date").value.replace(/-/g, "");
      if (!ds) return;

      var kpiBody = document.getElementById("daily-kpi");
      if (kpiBody) kpiBody.innerHTML = '<div class="empty">加载中…</div>';

      api.get("/v1/quant/daily/summary?date=" + ds).then(function (d) {
        if (!kpiBody) return;
        if (d.error) { kpiBody.innerHTML = '<div class="empty">' + esc(d.error) + "</div>"; return; }
        var cards = [
          { label: "开仓", value: d.open_count, color: "" },
          { label: "平仓", value: d.close_count, color: "" },
          { label: "已实现盈亏", value: (d.realized_pnl > 0 ? "+" : "") + d.realized_pnl.toFixed(0), color: d.realized_pnl >= 0 ? "up" : "down" },
          { label: "浮盈亏", value: (d.unrealized_pnl > 0 ? "+" : "") + d.unrealized_pnl.toFixed(0), color: d.unrealized_pnl >= 0 ? "up" : "down" },
          { label: "成交笔数", value: d.trade_count, color: "" },
          { label: "平均持仓天数", value: d.avg_hold_days != null ? d.avg_hold_days.toFixed(1) : "-", color: "" },
          { label: "胜率", value: (d.win_rate * 100).toFixed(1) + "%", color: d.win_rate >= 0.5 ? "up" : "down" },
        ];
        kpiBody.innerHTML = "";
        cards.forEach(function (c) {
          var card = ui.el("div", "metric-card");
          card.appendChild(ui.el("div", "label", c.label));
          var valEl = ui.el("div", "value");
          if (c.color) valEl.className = "value " + c.color;
          valEl.textContent = c.value;
          card.appendChild(valEl);
          kpiBody.appendChild(card);
        });

        // 更新 panel 标题
        if (kpiPanel) {
          var ph = kpiPanel.querySelector("h2");
          if (ph) ph.textContent = "日终结算 " + ds;
        }
      }).catch(function (e) {
        if (kpiBody) kpiBody.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
      });

      // 当日持仓明细
      var posBody = document.getElementById("daily-pos-body");
      if (posBody) posBody.innerHTML = '<div class="empty">加载中…</div>';

      var dayStart = new Date(ds.slice(0,4) + "-" + ds.slice(4,6) + "-" + ds.slice(6,8)).getTime() / 1000;
      var dayEnd = dayStart + 86400;

      api.get("/v1/quant/trades").then(function (allTrades) {
        if (!posBody) return;
        var dayTrades = (allTrades || []).filter(function (t) {
          return t.entry_ts >= dayStart && t.entry_ts < dayEnd;
        });
        if (dayTrades.length === 0) {
          posBody.innerHTML = '<div class="empty">当日无成交</div>';
          return;
        }
        ui.renderTableMobile(posBody, [
          { key: "entry_ts", label: "时间", render: fmtTs },
          { key: "symbol", label: "标的", render: symLabel },
          { key: "side", label: "方向", render: function (r) {
            return r.exit_price != null ? '<span class="act sell">平</span>' : ui.actionBadge("buy");
          }},
          { key: "quantity", label: "数量" },
          { key: "entry_price", label: "入价" },
          { key: "exit_price", label: "出价", render: function (r) { return r.exit_price != null ? r.exit_price : "-"; } },
          { key: "pnl", label: "盈亏", render: function (r) {
            if (r.pnl == null) return "<span class='chip'>持仓中</span>";
            var v = r.pnl;
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + Number(v).toFixed(0) + "</span>";
          }},
        ], dayTrades, { titleKeys: ["symbol", "side"] });
      }).catch(function (e) {
        if (posBody) posBody.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 5. 教训沉淀 ────────────────────────────────────────────
    function renderOutcomes(box) {
      box.innerHTML = "";
      box.appendChild(panel("教训与回报分析（outcomes JOIN trades）", "outcomes-body"));
      api.get("/v1/quant/outcomes/detailed").then(function (rows) {
        var body = document.getElementById("outcomes-body");
        if (!body) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无教训记录</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "trade_id", label: "交易ID" },
          { key: "symbol", label: "标的", render: symLabel },
          { key: "quantity", label: "数量" },
          { key: "entry_price", label: "入价" },
          { key: "exit_price", label: "出价", render: function (r) { return r.exit_price != null ? r.exit_price : "-"; } },
          { key: "trade_pnl", label: "盈亏", render: function (r) {
            if (r.trade_pnl == null) return "-";
            var v = r.trade_pnl;
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + Number(v).toFixed(0) + "</span>";
          }},
          { key: "pnl_pct", label: "盈亏%", render: function (r) {
            if (r.pnl_pct == null) return "-";
            var v = r.pnl_pct * 100;
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
          }},
          { key: "lesson_type", label: "教训类型" },
          { key: "lesson", label: "教训内容", render: function (r) { return esc((r.lesson || "").slice(0, 100)); } },
          { key: "verified", label: "已验证", render: function (r) {
            return r.verified ? '<span class="chip green">已验证</span>' : '<span class="chip gray">待审</span>';
          }},
        ], rows.slice(0, 200), { titleKeys: ["symbol", "lesson_type"] });
      }).catch(function (e) {
        var body = document.getElementById("outcomes-body");
        if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 6. 信号流 ──────────────────────────────────────────────
    function renderSignals(box) {
      box.innerHTML = "";
      box.appendChild(panel("交易信号流（signals）", "signals-body"));
      api.get("/v1/quant/signals").then(function (rows) {
        var body = document.getElementById("signals-body");
        if (!body) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无信号</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "ts", label: "时间", render: fmtTs },
          { key: "symbol", label: "标的", render: symLabel },
          { key: "action", label: "方向", render: function (r) {
            return r.action === "buy" ? ui.actionBadge("buy") : ui.actionBadge("sell");
          }},
          { key: "quantity", label: "数量" },
          { key: "trigger_price", label: "触发价" },
          { key: "strategy", label: "策略" },
          { key: "rationale", label: "理由", render: function (r) { return esc((r.rationale || "").slice(0, 120)); } },
        ], rows.slice(0, 200), { titleKeys: ["symbol", "action"] });
      }).catch(function (e) {
        var body = document.getElementById("signals-body");
        if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── helpers (已定义在文件顶部，此处不再重复) ───────────────

    function readForm() {
      return {
        symbol: document.getElementById("trade-symbol").value.trim(),
        action: document.getElementById("trade-side").value,
        qty: parseInt(document.getElementById("trade-qty").value, 10) || 0,
        confirm: document.getElementById("trade-confirm").value.trim(),
      };
    }

    function doDecide(rb) {
      var f = readForm();
      if (!f.symbol || !["buy", "sell"].indexOf(f.action) < 0) {
        rb.innerHTML = '<div class="empty">请先填写标的与方向</div>';
        return;
      }
      rb.innerHTML = '<div class="empty">TradingSelf 审核中…</div>';
      api.post("/v1/quant/decide", { symbol: f.symbol, action: f.action, qty: f.qty }, 30000)
        .then(function (d) {
          var headTxt = d.decision === "approve" ? "✅ 建议：可以" :
            d.decision === "abstain" ? "⚠️ 建议：观望" : "⛔ 建议：不执行";
          var cls = d.decision === "approve" ? "chip" : d.decision === "abstain" ? "chip yellow" : "chip red";
          var html = '<span class="' + cls + '">' + esc(headTxt) + "</span><div style='margin-top:8px'>";
          if (d.meaning) html += "<div>依据：" + esc(d.meaning) + "</div>";
          if (d.reasons && d.reasons.length) html += "<div>顾虑：" + esc(d.reasons.join("；")) + "</div>";
          if (d.market_open === false) html += '<div class="dim">⏸ 今日非 A 股交易日，无法执行</div>';
          html += "</div>";
          rb.innerHTML = html;
        })
        .catch(function (e) { rb.innerHTML = '<div class="empty">审核失败: ' + esc(e.message) + "</div>"; });
    }

    function doOrder(rb) {
      var f = readForm();
      if (!f.symbol || !["buy", "sell"].indexOf(f.action) < 0) {
        rb.innerHTML = '<div class="empty">请先填写标的与方向</div>';
        return;
      }
      if (f.qty <= 0) {
        rb.innerHTML = '<div class="empty">数量必须为正整数</div>';
        return;
      }
      rb.innerHTML = '<div class="empty">提交中…</div>';
      api.post("/v1/quant/order", {
        symbol: f.symbol, action: f.action, qty: f.qty, confirm_word: f.confirm,
      }, 30000)
        .then(function (d) { renderOrderResult(rb, d); })
        .catch(function (e) { rb.innerHTML = '<div class="empty">下单失败: ' + esc(e.message) + "</div>"; });
    }

    function renderOrderResult(rb, d) {
      var status = d.status || "";
      var headTxt, cls;
      if (d.executed) {
        headTxt = "✅ 已执行";
        cls = "chip";
      } else if (status === "need_confirmation") {
        headTxt = "🔒 未执行：需要明确确认词（输入「确认执行」）";
        cls = "chip yellow";
      } else if (status === "judge_blocked") {
        headTxt = "⛔ 未执行：交易自我审核未通过（" + (d.decision || "") + "）";
        cls = "chip red";
      } else if (status === "market_fallback") {
        headTxt = "⛔ 未执行：实时行情降级，fail-closed 拒绝成交";
        cls = "chip red";
      } else if (status === "market_closed") {
        headTxt = "⛔ 未执行：今日非 A 股交易日（停盘）";
        cls = "chip red";
      } else if (status === "bad_qty") {
        headTxt = "⛔ 未执行：股数非法";
        cls = "chip red";
      } else {
        headTxt = "⛔ 未执行：" + (d.message || d.error || status);
        cls = "chip red";
      }
      var html = '<span class="' + cls + '">' + esc(headTxt) + "</span>";
      if (d.reasons && d.reasons.length) {
        html += '<div style="margin-top:6px;color:var(--dim)">' + esc(d.reasons.join("；")) + "</div>";
      }
      if (d.detail) {
        html += '<div style="margin-top:6px;color:var(--dim);font-family:var(--mono);font-size:11px">' +
          esc(JSON.stringify(d.detail).slice(0, 200)) + "</div>";
      }
      rb.innerHTML = html;
    }
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.trade = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

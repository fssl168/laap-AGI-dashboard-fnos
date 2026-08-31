/* LAAP 量化控制台 — panels/account.js
 * M7 账户风控：资产总览 + 持仓表 + 净值曲线 + 风控拒绝审计
 * （订单 / 成交记录已迁至交易记录页「交易记录」tab）
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var stockNames = {};

  function esc(s) { return ui.esc(s); }

  function symLabel(r) {
    return stockNames[r.symbol] ? r.symbol + " <span class='chip'>" + esc(stockNames[r.symbol]) + "</span>" : esc(r.symbol);
  }
  function fmt(v) {
    if (v == null) return "--";
    return Number(v).toLocaleString("zh-CN", { maximumFractionDigits: 0 });
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function panel(title, bodyId) {
    var p = ui.el("div", "panel");
    var hd = ui.el("div", "panel-head");
    hd.appendChild(ui.el("h2", null, title));
    p.appendChild(hd);
    var b = ui.el("div", "panel-body");
    b.id = bodyId;
    b.innerHTML = '<div class="empty">加载中…</div>';
    p.appendChild(b);
    return p;
  }

  function render(root) {
    root.innerHTML = "";

    // 资产指标卡
    var cards = ui.el("div", "cards");
    cards.id = "acct-cards";
    root.appendChild(cards);

    // 持仓表
    root.appendChild(panel("当前持仓", "acct-pos-body"));
    // 净值曲线
    root.appendChild(panel("净值曲线", "acct-nv-body"));
    // 风控拒绝审计
    root.appendChild(panel("风控拒绝审计（刑部）", "acct-risk-body"));

    loadAccount(cards);
    loadPositions(root.querySelector("#acct-pos-body"));
    loadNetValues(root.querySelector("#acct-nv-body"));
    loadRisk(root.querySelector("#acct-risk-body"));

    api.get("/v1/quant/dashboard/init").then(function (d) {
      stockNames = d.stock_names || {};
    }).catch(function () {});
  }

  function loadAccount(cards) {
    api.get("/v1/quant/account").then(function (a) {
      cards.innerHTML = "";
      var nv = a.latest_net_value || {};
      cards.appendChild(ui.metricCard("总资产", fmt(nv.total), { sub: "cash+持仓" }));
      cards.appendChild(ui.metricCard("现金", fmt(a.cash)));
      cards.appendChild(ui.metricCard("持仓市值", fmt(a.open_position_value), { sub: a.positions.length + " 只持仓" }));
      var u = a.unrealized_pnl != null ? a.unrealized_pnl : 0;
      cards.appendChild(ui.metricCard("浮动盈亏", (u > 0 ? "+" : "") + fmt(u),
        { cls: u > 0 ? "up" : u < 0 ? "down" : "", sub: "实时 MTM" }));
      var r = a.today_pnl != null ? a.today_pnl : 0;
      cards.appendChild(ui.metricCard("今日已实现", (r > 0 ? "+" : "") + fmt(r),
        { cls: r > 0 ? "up" : r < 0 ? "down" : "", sub: "今日平仓净额" }));
    }).catch(function (e) {
      cards.innerHTML = "";
      cards.appendChild(ui.metricCard("账户", "不可用", { sub: e.message }));
    });
  }

  function loadPositions(body) {
    api.get("/v1/quant/account").then(function (a) {
      var rows = (a.positions || []).map(function (p) {
        return Object.assign({}, p, {
          pnl_pct: p.entry_price ? ((p.current_price || p.entry_price) - p.entry_price) / p.entry_price : 0,
        });
      });
      ui.renderTableMobile(body, [
        { key: "symbol", label: "标的", render: symLabel },
        { key: "quantity", label: "数量" },
        { key: "entry_price", label: "成本价" },
        { key: "current_price", label: "现价", render: function (r) { return r.current_price != null ? Number(r.current_price).toFixed(2) : "-"; } },
        { key: "peak_price", label: "持仓最高", render: function (r) { return r.peak_price != null ? Number(r.peak_price).toFixed(2) : "-"; } },
        { key: "unrealized_pnl", label: "浮盈亏", render: function (r) {
          if (r.unrealized_pnl == null) return "-";
          var v = r.unrealized_pnl;
          return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + Number(v).toFixed(0) + "</span>";
        } },
        { key: "pnl_pct", label: "浮盈亏%", render: function (r) {
          var v = r.pnl_pct * 100;
          return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
        } },
      ], rows, { titleKeys: ["symbol"] });
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  function loadNetValues(body) {
    api.get("/v1/quant/net_values").then(function (rows) {
      if (!rows || !rows.length) { body.innerHTML = '<div class="empty">暂无净值快照</div>'; return; }
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      var w = 640, h = 140, pad = { top: 8, right: 8, bottom: 18, left: 8 };
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", h);
      svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      var vals = rows.map(function (r) { return Number(r.total); });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var range = (max - min) || 1;
      var pw = w - pad.left - pad.right, ph = h - pad.top - pad.bottom;
      var pts = vals.map(function (v, i) {
        return (pad.left + i * pw / Math.max(1, vals.length - 1)) + "," +
               (pad.top + ph - (v - min) / range * ph);
      }).join(" ");
      var poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      poly.setAttribute("points", pts);
      poly.setAttribute("fill", "none");
      poly.setAttribute("stroke", "#3b82f6");
      poly.setAttribute("stroke-width", "1.5");
      svg.appendChild(poly);
      var last = vals[vals.length - 1];
      var t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", pad.left + pw); t.setAttribute("y", h - 4);
      t.setAttribute("text-anchor", "end");
      t.setAttribute("fill", "#94a3b8"); t.setAttribute("font-size", "10");
      t.textContent = "最新 " + Number(last).toLocaleString("zh-CN");
      svg.appendChild(t);
      body.innerHTML = "";
      body.appendChild(svg);
      var sub = ui.el("div", "mono", rows.length + " 个净值快照");
      sub.style.cssText = "color:#94a3b8;font-size:11px;margin-top:4px;";
      body.appendChild(sub);
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  function loadRisk(body) {
    api.get("/v1/quant/risk/rejections").then(function (rows) {
      ui.renderTableMobile(body, [
        { key: "symbol", label: "标的", render: symLabel },
        { key: "rule_id", label: "规则", render: function (r) { return '<span class="chip red">' + esc(r.rule_id) + "</span>"; } },
        { key: "reason", label: "原因" },
        { key: "ts", label: "时间", render: function (r) { return ui.fmtTime(r.ts); } },
      ], (rows || []).slice(0, 30), { titleKeys: ["symbol", "rule_id"] });
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.account = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();
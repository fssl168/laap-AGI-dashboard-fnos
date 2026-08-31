/* LAAP 量化控制台 — panels/strategy.js
 * M4 策略中心：策略库列表 + 当前启用组合 + 各策略近期信号表现
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;

  function esc(s) { return ui.esc(s); }

  function render(root) {
    root.innerHTML = "";

    // 启用组合卡片
    var enablePanel = ui.el("div", "panel");
    enablePanel.appendChild(head("当前启用策略组合"));
    var enableBody = ui.el("div", "panel-body");
    enableBody.id = "strategy-enable";
    enableBody.innerHTML = '<div class="empty">加载中…</div>';
    enablePanel.appendChild(enableBody);
    root.appendChild(enablePanel);

    // 策略库表格
    var listPanel = ui.el("div", "panel");
    listPanel.appendChild(head("策略库"));
    var listBody = ui.el("div", "panel-body");
    listBody.id = "strategy-list";
    listPanel.appendChild(listBody);
    root.appendChild(listPanel);

    // 各策略信号表现
    var perfPanel = ui.el("div", "panel");
    perfPanel.appendChild(head("各策略近期信号"));
    var perfBody = ui.el("div", "panel-body");
    perfBody.id = "strategy-perf";
    perfPanel.appendChild(perfBody);
    root.appendChild(perfPanel);

    loadEnable(enableBody);
    loadList(listBody);
    loadPerf(perfBody);
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function loadEnable(body) {
    api.get("/v1/quant/config").then(function (d) {
      var list = (d.strategy && d.strategy.list) || [];
      body.innerHTML = "";
      if (!list.length) { body.innerHTML = '<div class="empty">未配置</div>'; return; }
      list.forEach(function (name) {
        body.appendChild(ui.el("span", "chip blue", name));
        body.appendChild(document.createTextNode(" "));
      });
      var note = ui.el("div", "sub", "融合语义：任一策略 sell 即卖（风控优先）；buy 需 ≥ ceil(2n/3) 才买");
      note.style.marginTop = "8px";
      body.appendChild(note);
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  function loadList(body) {
    api.get("/v1/quant/strategies").then(function (d) {
      var rows = d.strategies || [];
      var cols = [
        { key: "name", label: "名称", cls: function () { return "sym"; } },
        { key: "display_name", label: "中文名" },
        { key: "type", label: "类型", render: function (r) {
          return r.type === "builtin" ? '<span class="chip">内建</span>' : '<span class="chip blue">模板</span>';
        } },
      ];
      // P2：有 weight 数据才显示权重列
      var hasWeight = rows.some(function (r) { return r.weight != null; });
      if (hasWeight) {
        cols.push({ key: "weight", label: "权重", render: function (r) {
          if (r.degraded) return '<span class="chip red">暂停</span>';
          if (r.weight == null) return '<span class="chip gray">无样本</span>';
          return '<span class="mono">' + r.weight.toFixed(2) + "</span>";
        } });
        cols.push({ key: "winrate", label: "胜率", render: function (r) {
          if (r.total == null) return "-";
          return '<span class="mono">' + (Number(r.winrate || 0) * 100).toFixed(0) + "%</span>"
            + '<span class="dim">(' + r.wins + "/" + r.total + ")</span>";
        } });
        cols.push({ key: "consecutive_losses", label: "连亏", render: function (r) {
          var n = Number(r.consecutive_losses || 0);
          return n > 0 ? '<span class="chip red">' + n + "</span>" : '<span class="chip gray">0</span>';
        } });
      }
      cols.push({ key: "description", label: "说明", render: function (r) {
        return '<span title="' + esc(r.description) + '">' + esc((r.description || "").slice(0, 60)) + "</span>";
      } });
      ui.renderTableMobile(body, cols, rows, { titleKeys: ["name"] });
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  function loadPerf(body) {
    api.get("/v1/quant/signals").then(function (rows) {
      var sigs = rows || [];
      // 按 strategy 聚合计数（历史信号 strategy 为空 → 归「历史(无策略)」）
      // P3-7 round2: 支持 bearish 看空信号计数
      var agg = {};
      sigs.forEach(function (s) {
        var k = s.strategy || "历史(无策略)";
        agg[k] = agg[k] || { strategy: k, count: 0, buy: 0, sell: 0, hold: 0, abstain: 0, bearish: 0 };
        agg[k].count++;
        if (s.action === "buy") agg[k].buy++;
        else if (s.action === "sell") agg[k].sell++;
        else if (s.action === "hold") agg[k].hold++;
        else if (s.action === "abstain") agg[k].abstain++;
        // P3-7: news sell_signal 标记看空
        if (s.sell_signal && s.sell_signal.source === "bearish_news") agg[k].bearish++;
      });
      var list = Object.values(agg).sort(function (a, b) { return b.count - a.count; });
      body.innerHTML = "";
      var p1 = ui.el("div", "panel");
      p1.appendChild(head("信号聚合（按策略）"));
      var b1 = ui.el("div", "panel-body");
      ui.renderTableMobile(b1, [
        { key: "strategy", label: "策略", cls: function () { return "sym"; } },
        { key: "count", label: "信号数" },
        { key: "buy", label: "买" },
        { key: "sell", label: "卖" },
        { key: "bearish", label: "看空", render: function (r) {
          return r.bearish > 0 ? '<span class="chip red">' + r.bearish + '</span>' : '<span class="chip gray">0</span>';
        }},
        { key: "hold", label: "持有" },
        { key: "abstain", label: "观望" },
      ], list, { titleKeys: ["strategy"] });
      p1.appendChild(b1);
      body.appendChild(p1);

      // 近期信号明细（让面板有实质内容；strategy 为空 → 标「历史」）
      var p2 = ui.el("div", "panel");
      p2.appendChild(head("近期信号明细（最新 20 条）"));
      var b2 = ui.el("div", "panel-body");
      if (!sigs.length) {
        b2.innerHTML = '<div class="empty">暂无信号（日终闭环/盘中扫描触发后产生）</div>';
      } else {
        ui.renderTable(b2, [
          { key: "symbol", label: "标的", cls: function () { return "sym"; } },
          { key: "action", label: "动作", render: function (r) { return ui.actionBadge(r.action); } },
          { key: "strategy", label: "策略", render: function (r) {
            return r.strategy ? '<span class="chip blue">' + esc(r.strategy) + "</span>" : '<span class="chip yellow">历史</span>';
          } },
          { key: "rationale", label: "依据", render: function (r) {
            return '<span title="' + esc(r.rationale) + '">' + esc((r.rationale || "").slice(0, 40)) + "</span>";
          } },
          { key: "ts", label: "时间", render: function (r) { return ui.fmtTime(r.ts); } },
        ], sigs.slice(0, 20));
      }
      p2.appendChild(b2);
      body.appendChild(p2);
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.strategy = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

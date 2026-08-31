/* LAAP 量化控制台 — panels/evolution.js
 * 自进化面板（P5）：可视化 M4 治理链 + 进化提案审批流 + 绩效退化仪表。
 * 对应后端：GET /v1/quant/evolution/dashboard + evolve/approve / reject / audit。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;
  var lastData = null;

  function esc(s) { return ui.esc(String(s || "")); }
  function head(title, sub) {
    var h = ui.el("div", "panel-head");
    var h2 = ui.el("h2", null, title);
    if (sub) h2.appendChild(ui.el("small", "dim", " " + sub));
    h.appendChild(h2);
    return h;
  }
  function kv(k, v) {
    return '<div class="kv"><span class="dim">' + esc(k) + "</span><span>" + v + "</span></div>";
  }
  function fmtTs(ts) {
    if (!ts) return "-";
    var d = new Date(Number(ts) * 1000);
    var p = function (n) { return n < 10 ? "0" + n : "" + n; };
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function render(root) {
    root.innerHTML = "";
    var body = ui.el("div");
    body.id = "evo-body";
    root.appendChild(body);
    loadAll(body);
    // 30s 自动刷新
    setInterval(function () {
      var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
      if (cur === "evolution") loadAll(body, true);
    }, 30000);
  }

  function loadAll(body, quiet) {
    if (!quiet) body.innerHTML = '<div class="empty">加载中…</div>';
    api.get("/v1/quant/evolution/dashboard", null, 15000).then(function (d) {
      if (!body.parentNode) return;
      if (quiet && lastData && JSON.stringify(lastData) === JSON.stringify(d)) return;
      lastData = d;
      body.innerHTML = "";
      renderAutoApproveStatus(body, d.auto_approve_enabled);
      renderRegime(body, d.regime);
      renderStrategies(body, d.strategies || [], d.degraded || []);
      renderPerformance(body, d.performance || {});
      renderSystematic(body, d.systematic || {});
      renderProposals(body, d.proposals || []);
      renderFeedback(body);
    }).catch(function (e) {
      if (quiet && lastData) return;
      body.innerHTML = '<div class="empty">自进化面板加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── 市场环境 ───────────────────────────────────────
  function renderRegime(body, regime) {
    var p = ui.el("div", "panel");
    p.appendChild(head("市场环境（regime）", "P3：趋势/震荡/高波动 → 策略权重"));
    var b = ui.el("div", "panel-body");
    if (!regime || !regime.regime) { b.innerHTML = '<div class="empty">暂无 regime 数据</div>'; }
    else {
      var map = { trend: "趋势", range: "震荡", volatile: "高波动" };
      var html = "";
      html += kv("当前环境", '<span class="chip blue">' + esc(map[regime.regime] || regime.regime) + "</span>");
      html += kv("ATR%", regime.atr_pct != null ? (Number(regime.atr_pct) * 100).toFixed(2) + "%" : "-");
      html += kv("ADX", regime.adx != null ? Number(regime.adx).toFixed(0) : "-");
      html += kv("趋势斜率", regime.trend_strength != null ? Number(regime.trend_strength).toFixed(2) : "-");
      html += kv("依据", regime.reason || "");
      b.innerHTML = html;
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 策略权重 ───────────────────────────────────────
  function renderStrategies(body, strategies, degraded) {
    var p = ui.el("div", "panel");
    p.appendChild(head("策略权重（滚动胜率）", "P2：加权融合 · 连续亏损自动降权"));
    var b = ui.el("div", "panel-body");
    if (!strategies.length) { b.innerHTML = '<div class="empty">暂无策略权重数据</div>'; }
    else {
      var rows = strategies.map(function (s) {
        var badge = s.degraded ? '<span class="chip red">暂停</span>'
                   : s.weight > 0 ? '<span class="chip">权重 ' + Number(s.weight).toFixed(2) + "</span>"
                   : '<span class="chip gray">无样本</span>';
        return {
          strategy: s.strategy,
          winrate: s.total ? (Number(s.winrate) * 100).toFixed(0) + "% (" + s.wins + "/" + s.total + ")" : "-",
          losses: s.consecutive_losses || 0,
          badge: badge,
        };
      });
      ui.renderTable(b, [
        { key: "strategy", label: "策略", cls: function () { return "sym"; } },
        { key: "winrate", label: "胜率" },
        { key: "losses", label: "连亏", render: function (r) {
          return r.losses > 0 ? '<span class="chip red">' + r.losses + "</span>" : '<span class="chip gray">0</span>';
        } },
        { key: "badge", label: "状态", render: function (r) { return r.badge; } },
      ], rows);
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 绩效退化 ───────────────────────────────────────
  function renderPerformance(body, perf) {
    var p = ui.el("div", "panel");
    p.appendChild(head("绩效退化检测", "P0：窗口收益/超额低于阈值 → 触发自进化"));
    var b = ui.el("div", "panel-body");
    if (!perf || perf.degraded == null) { b.innerHTML = '<div class="empty">暂无检测结果</div>'; }
    else {
      var html = "";
      html += kv("状态", perf.degraded
        ? '<span class="chip red">退化</span>'
        : '<span class="chip">正常</span>');
      html += kv("窗口收益", perf.window_return != null ? (Number(perf.window_return) * 100).toFixed(2) + "%" : "-");
      html += kv("超额收益", perf.excess_return != null ? (Number(perf.excess_return) * 100).toFixed(2) + "%" : "-");
      html += kv("判定理由", perf.reason || "");
      if (perf.cooldown) html += kv("冷却中", perf.cooldown_remaining_sec + "s 后可再触发");
      b.innerHTML = html;
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 系统性偏差 ─────────────────────────────────────
  function renderSystematic(body, sys) {
    var p = ui.el("div", "panel");
    p.appendChild(head("复盘系统性偏差", "P1：学习分析 — 平仓复盘聚合"));
    var b = ui.el("div", "panel-body");
    if (!sys || !sys.review_count) { b.innerHTML = '<div class="empty">窗口内暂无平仓复盘</div>'; }
    else {
      var html = "";
      html += kv("复盘笔数", sys.review_count);
      html += kv("命中率", sys.hit_rate != null ? (Number(sys.hit_rate) * 100).toFixed(0) + "%" : "-");
      html += kv("主要偏差", sys.top_bias ? '<span class="chip yellow">' + esc(sys.top_bias) + "</span>" : "-");
      html += kv("高频教训", sys.top_lesson_type ? '<span class="chip yellow">' + esc(sys.top_lesson_type) + "</span>" : "-");
      b.innerHTML = html;
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 自动审批状态条 ─────────────────────────────────
  function renderAutoApproveStatus(body, enabled) {
    var p = ui.el("div", "panel");
    var badge = enabled
      ? '<span class="chip" style="background:#16a34a;color:#fff">自动批准 ON</span>'
      : '<span class="chip gray">自动批准 OFF（需人工审批）</span>';
    p.appendChild(head("进化策略", "M4治理 · OOS通过后自动部署 / 等待人工审批"));
    var b = ui.el("div", "panel-body");
    b.innerHTML = kv("当前模式", badge);
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 提案审批队列 ───────────────────────────────────
  function renderProposals(body, proposals) {
    var p = ui.el("div", "panel");
    p.appendChild(head("进化提案审批队列", "M4 治理链 · 人工审批 · 可回滚"));
    var b = ui.el("div", "panel-body");
    if (!proposals.length) { b.innerHTML = '<div class="empty">暂无进化提案</div>'; }
    else {
      var rows = proposals.map(function (pr) {
        var st = pr.decision || "unknown";
        var is_auto = pr.mutation_id && String(pr.mutation_id).indexOf("auto_") === 0;
        var badge = st.indexOf("deployed") >= 0 ? (is_auto ? '<span class="chip" style="background:#16a34a;color:#fff">已部署（自动）</span>' : '<span class="chip">已部署</span>')
                  : st.indexOf("rejected") >= 0 ? '<span class="chip red">已拒绝</span>'
                  : st.indexOf("awaiting") >= 0 ? (is_auto ? '<span class="chip blue">待审批（系统自动）</span>' : '<span class="chip blue">待审批</span>')
                  : '<span class="chip gray">' + esc(st) + "</span>";
        return {
          mutation_id: pr.mutation_id,
          decision: badge,
          reason: pr.reason || "",
          ts: pr.ts,
        };
      });
      ui.renderTableMobile(b, [
        { key: "ts", label: "时间", render: function (r) { return fmtTs(r.ts); } },
        { key: "mutation_id", label: "提案ID", cls: function () { return "mono"; } },
        { key: "decision", label: "状态", render: function (r) { return r.decision; } },
        { key: "reason", label: "依据", render: function (r) {
          return '<span title="' + esc(r.reason) + '">' + esc((r.reason || "").slice(0, 40)) + "</span>";
        } },
      ], rows.slice(0, 20), { titleKeys: ["mutation_id"] });
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ── 反馈闭环（B4-7）────────────────────────────────
  function renderFeedback(body) {
    var p = ui.el("div", "panel");
    p.appendChild(head("反馈闭环", "K线质量 / 绩效退化 → 反哺进化系统"));
    var b = ui.el("div", "panel-body");
    b.innerHTML = '<div class="empty">加载反馈中…</div>';
    p.appendChild(b);
    body.appendChild(p);
    api.get("/v1/quant/evolution/feedback", null, 15000).then(function (d) {
      if (!b.parentNode) return;
      var items = d.items || [];
      if (!items.length) { b.innerHTML = '<div class="empty">暂无反馈记录</div>'; return; }
      var rows = items.slice(0, 20).map(function (f) {
        var typeMap = { kline_quality: "K线质量", performance_degrade: "绩效退化", param_drift: "参数漂移" };
        var color = f.signal_strength < 0 ? "red" : f.signal_strength > 0 ? "green" : "gray";
        var ev = {};
        try { ev = JSON.parse(f.evidence_json || "{}"); } catch (e) { ev = {}; }
        return {
          created_at: f.created_at,
          feedback_type: typeMap[f.feedback_type] || f.feedback_type,
          signal_strength: f.signal_strength,
          mutation_id: f.mutation_id || "-",
          evidence: Object.keys(ev).map(function (k) { return k + "=" + ev[k]; }).join(", "),
          color: color,
        };
      });
      ui.renderTable(b, [
        { key: "created_at", label: "时间", render: function (r) { return fmtTs(r.created_at); } },
        { key: "feedback_type", label: "类型", render: function (r) { return '<span class="chip blue">' + esc(r.feedback_type) + "</span>"; } },
        { key: "signal_strength", label: "强度", render: function (r) { return '<span class="' + r.color + '">' + Number(r.signal_strength).toFixed(2) + "</span>"; } },
        { key: "mutation_id", label: "关联提案", render: function (r) { return '<span class="mono">' + esc(r.mutation_id) + "</span>"; } },
        { key: "evidence", label: "证据", render: function (r) { return esc(r.evidence); } },
      ], rows);
    }).catch(function (e) {
      b.innerHTML = '<div class="empty">反馈加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── 注册面板 ───────────────────────────────────────
  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.evolution = window.LAAP.panels.evolution || {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

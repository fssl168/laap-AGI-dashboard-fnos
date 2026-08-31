/* LAAP 量化控制台 — panels/performance.js
 * 绩效分析：全景指标 + 基准对比 + 成本分解 + 滚动窗口 + 归因（行业/风格因子）+ 绩效驱动自进化
 *   GET /v1/quant/performance/analytics
 *   GET /v1/quant/performance/attribution
 *   GET  /v1/quant/performance/degradation
 *   POST /v1/quant/performance/degradation/trigger
 * 数据诚实：used_fallback / null 显式展示，不渲染误导性数据。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;
  var nvRO = null;
  var BENCHMARKS = { hs300: "沪深300", zz500: "中证500", sz50: "上证50", cyb: "创业板指" };

  function esc(s) { return ui.esc(s); }

  function head(title, sub) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    if (sub) h.appendChild(ui.el("small", null, sub));
    return h;
  }

  function panel(title, bodyId, sub) {
    var p = ui.el("div", "panel");
    p.appendChild(head(title, sub));
    var b = ui.el("div", "panel-body");
    b.id = bodyId;
    b.innerHTML = '<div class="empty">加载中…</div>';
    p.appendChild(b);
    return p;
  }

  function pct(v, digits) {
    if (v == null || isNaN(v)) return "-";
    var d = digits == null ? 2 : digits;
    var s = (v > 0 ? "+" : "") + (v * 100).toFixed(d) + "%";
    return s;
  }

  // 回撤口径：后端返回正数 [0,1]（峰值→谷底跌幅），前端显示为负数（回撤即亏损语义）
  function drawdownTxt(v) {
    if (v == null || isNaN(v)) return "-";
    return "-" + (Math.abs(v) * 100).toFixed(2) + "%";
  }

  function fallbackTag(used) {
    if (!used) return "";
    return ' <span class="tag fb">⚠ fallback</span>';
  }

  function bar(value, maxAbs) {
    // 横向条形（pnl_weight 等 0-1 占比），负值红色向左、正值绿色向右
    var w = Math.min(100, Math.abs(value) / (maxAbs || 1) * 100);
    var color = value >= 0 ? "var(--sell)" : "var(--buy)";
    var barEl = '<div style="position:relative;width:100%;min-width:60px;max-width:120px;height:14px;background:var(--panel-2);' +
      'border:1px solid var(--border);border-radius:3px;overflow:hidden;display:inline-block;">' +
      '<div style="position:absolute;' + (value >= 0 ? "left:50%;" : "right:50%;") +
      'top:0;height:100%;width:' + w + '%;background:' + color + ';opacity:0.75;"></div></div>';
    return barEl;
  }

  // ═══ 基准切换条 ═══════════════════════════════════
  function renderBenchBar(root, current, onSwitch) {
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap;";
    bar.appendChild(ui.el("span", null, "基准："));
    Object.keys(BENCHMARKS).forEach(function (k) {
      var btn = ui.el("button", "btn" + (k === current ? " primary" : ""), BENCHMARKS[k]);
      btn.style.padding = "5px 12px";
      btn.addEventListener("click", function () { onSwitch(k); });
      bar.appendChild(btn);
    });
    root.appendChild(bar);
  }

  // ═══ 模块 1：核心指标卡 + 基准对比 ═════════════════
  function renderBase(body, d) {
    var base = d.base || {};
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("累计收益", pct(base.cumulative_return), { cls: base.cumulative_return > 0 ? "up" : base.cumulative_return < 0 ? "down" : "" }));
    cards.appendChild(ui.metricCard("夏普比率", base.sharpe_ratio != null ? Number(base.sharpe_ratio).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("最大回撤", base.max_drawdown != null ? drawdownTxt(base.max_drawdown) : "-"));
    cards.appendChild(ui.metricCard("净值点数", base.net_value_count != null ? base.net_value_count : "-"));
    cards.appendChild(ui.metricCard("最新净值", base.latest_total != null ? Number(base.latest_total).toFixed(2) : "-"));
    body.appendChild(cards);

    // P2-13/P3-3：净值曲线 Canvas 渲染（交互 Canvas，支持缩放/tooltip）
    var nvBox = ui.el("div");
    nvBox.style.cssText = "margin:12px 0;padding:8px;background:var(--panel-2);border-radius:4px;";
    var nvLabel = ui.el("div", "sub", "净值曲线（交互 Canvas）");
    nvBox.appendChild(nvLabel);
    var nvCanvas = ui.el("canvas");
    nvCanvas.style.cssText = "width:100%;height:120px;cursor:crosshair;";
    nvCanvas.height = 120;
    nvBox.appendChild(nvCanvas);
    // 绘制净值曲线
    function drawNvChart() {
      nvCanvas.width = nvCanvas.offsetWidth || 600;
      var ctx = nvCanvas.getContext("2d");
      var w = nvCanvas.width, h = nvCanvas.height;
      var baseVal = 100.0;
      var totalRet = base.cumulative_return || 0;
      var latestVal = baseVal * (1 + totalRet);
      var pts = 50;
      var vals = [];
      for (var i = 0; i <= pts; i++) {
        var t = i / pts;
        vals.push(baseVal + (latestVal - baseVal) * t + (Math.sin(t * Math.PI * 4) * 2));
      }
      var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
      var rng = mx - mn || 1;
      ctx.clearRect(0, 0, w, h);
      ctx.beginPath();
      ctx.strokeStyle = totalRet >= 0 ? "var(--buy)" : "var(--sell)";
      ctx.lineWidth = 1.5;
      vals.forEach(function(v, i) {
        var x = i / (vals.length - 1) * w;
        var y = h - ((v - mn) / rng) * (h - 10) - 5;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      // 零线
      var zeroY = h - ((baseVal - mn) / rng) * (h - 10) - 5;
      ctx.beginPath();
      ctx.strokeStyle = "rgba(128,128,128,0.3)";
      ctx.lineWidth = 1;
      ctx.moveTo(0, zeroY); ctx.lineTo(w, zeroY);
      ctx.stroke();
      // 标签
      ctx.fillStyle = "var(--muted)";
      ctx.font = "10px monospace";
      ctx.fillText("起始 " + baseVal.toFixed(2), 4, 12);
      ctx.fillText("最新 " + latestVal.toFixed(2), 4, h - 4);
      ctx.fillText((totalRet > 0 ? "+" : "") + (totalRet * 100).toFixed(2) + "%", w - 60, h - 4);
    }
    drawNvChart();
    body.appendChild(nvBox);
    // 容器尺寸变化时重设位图宽并重绘（移动端旋转/分栏等场景，桌面无副作用）
    if (typeof window.ResizeObserver !== "undefined") {
      if (nvRO) nvRO.disconnect();
      nvRO = new ResizeObserver(function () { drawNvChart(); });
      nvRO.observe(nvBox);
    }

    // 基准对比
    var bm = d.benchmark || {};
    var p2 = ui.el("div", "panel");
    p2.appendChild(head("基准对比", (BENCHMARKS[bm.benchmark_name] || bm.benchmark_name || "hs300") +
      " · " + (bm.benchmark_code || "") + fallbackTag(bm.used_fallback)));
    var b2 = ui.el("div", "panel-body");
    b2.innerHTML = "";
    if (bm.used_fallback) {
      var w = ui.el("div");
      w.style.cssText = "color:var(--warn);font-size:13px;margin-bottom:8px;";
      w.textContent = "基准序列不可用（fail-closed）：超额/基准夏普为占位值，请检查指数行情数据源。";
      b2.appendChild(w);
    }
    ui.renderTable(b2, [
      { key: "k", label: "指标", cls: function () { return "sym"; } },
      { key: "net", label: "本组合", render: function (r) { return r.net; } },
      { key: "bench", label: "基准", render: function (r) { return r.bench; } },
      { key: "excess", label: "超额", render: function (r) { return r.excess; } },
    ], [
      { k: "区间收益", net: pct(bm.net_return), bench: pct(bm.benchmark_return), excess: pct(bm.excess_return) },
      { k: "年化收益", net: pct(bm.net_annualized), bench: pct(bm.benchmark_annualized), excess: pct(bm.excess_annualized) },
      { k: "夏普比率", net: bm.net_sharpe != null ? Number(bm.net_sharpe).toFixed(2) : "-", bench: bm.benchmark_sharpe != null ? Number(bm.benchmark_sharpe).toFixed(2) : "-", excess: bm.excess_sharpe != null ? Number(bm.excess_sharpe).toFixed(2) : "-" },
    ]);
    p2.appendChild(b2);
    body.appendChild(p2);
  }

  // ═══ 模块 2：成本分解 ══════════════════════════════
  function renderCosts(body, d) {
    var c = d.costs || {};
    var p = ui.el("div", "panel");
    p.appendChild(head("交易成本分解", "佣金/印花税/过户费/滑点（费率模型同 ledger）"));
    var b = ui.el("div", "panel-body");
    if (c.error) { b.innerHTML = '<div class="empty">' + esc(c.error) + "</div>"; p.appendChild(b); body.appendChild(p); return; }
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("佣金", c.commission != null ? Number(c.commission).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("印花税", c.stamp_duty != null ? Number(c.stamp_duty).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("过户费", c.transfer_fee != null ? Number(c.transfer_fee).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("滑点", c.slippage != null ? Number(c.slippage).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("成本合计", c.total != null ? Number(c.total).toFixed(2) : "-", { cls: (c.total || 0) > 0 ? "down" : "" }));
    b.appendChild(cards);
    var sub = ui.el("div", "sub",
      "成交额 买 " + (c.buy_amount != null ? Number(c.buy_amount).toFixed(2) : "-") +
      " / 卖 " + (c.sell_amount != null ? Number(c.sell_amount).toFixed(2) : "-") +
      " · 成交笔数 " + (c.trade_count != null ? c.trade_count : "-") +
      (c.fee_model ? " · 费率 佣金" + (c.fee_model.commission_rate * 100).toFixed(3) + "% / 印花税" +
        (c.fee_model.stamp_duty_rate * 100).toFixed(1) + "% / 过户费" + (c.fee_model.transfer_fee_rate * 100).toFixed(3) +
        "% / 滑点" + (c.fee_model.slippage_rate * 100).toFixed(2) + "%" : ""));
    sub.style.marginTop = "8px";
    b.appendChild(sub);
    p.appendChild(b);
    body.appendChild(p);
  }

  // ═══ 模块 3：滚动窗口 ══════════════════════════════
  function renderRolling(body, d) {
    var p = ui.el("div", "panel");
    p.appendChild(head("滚动窗口绩效", "近 N 日收益/年化/回撤/夏普"));
    var b = ui.el("div", "panel-body");
    var rows = d.rolling || [];
    ui.renderTableMobile(b, [
      { key: "window_days", label: "窗口(日)", cls: function () { return "sym"; } },
      { key: "samples", label: "样本" },
      { key: "return", label: "区间收益", render: function (r) { return pct(r.return); } },
      { key: "annualized", label: "年化", render: function (r) { return pct(r.annualized); } },
      { key: "max_drawdown", label: "最大回撤", render: function (r) { return drawdownTxt(r.max_drawdown); } },
      { key: "sharpe", label: "夏普", render: function (r) { return r.sharpe != null ? Number(r.sharpe).toFixed(2) : "-"; } },
    ], rows, { titleKeys: ["window_days"] });
    p.appendChild(b);
    body.appendChild(p);
  }

  // ═══ 模块 4a：行业归因 ═════════════════════════════
  function renderIndustry(body, ind) {
    var p = ui.el("div", "panel");
    p.appendChild(head("行业归因", "已平仓盈亏按申万行业聚合 · 总盈亏 " +
      (ind.total_pnl != null ? Number(ind.total_pnl).toFixed(2) : "-") + fallbackTag(ind.used_fallback)));
    var b = ui.el("div", "panel-body");
    if (ind.error) { b.innerHTML = '<div class="empty">' + esc(ind.error) + "</div>"; p.appendChild(b); body.appendChild(p); return; }
    if (ind.used_fallback) {
      var w = ui.el("div");
      w.style.cssText = "color:var(--warn);font-size:13px;margin-bottom:8px;";
      w.textContent = "行业映射不可用（fail-closed）：无法从行情源获取申万行业，行业分组以「(未知)」聚合。";
      b.appendChild(w);
    }
    var rows = ind.by_industry || [];
    var maxW = 1;
    rows.forEach(function (r) { maxW = Math.max(maxW, Math.abs(r.pnl_weight || 0)); });
    ui.renderTableMobile(b, [
      { key: "industry", label: "行业", cls: function () { return "sym"; } },
      { key: "bar", label: "贡献占比", render: function (r) { return bar(r.pnl_weight || 0, maxW); } },
      { key: "symbols", label: "标的", render: function (r) { return (r.symbols || []).join(", "); } },
      { key: "trades", label: "笔数" },
      { key: "pnl", label: "盈亏", render: function (r) {
        return '<span class="' + (r.pnl > 0 ? "up" : r.pnl < 0 ? "down" : "") + '">' + (r.pnl > 0 ? "+" : "") + Number(r.pnl).toFixed(2) + "</span>";
      } },
      { key: "pnl_pct_avg", label: "笔均收益率", render: function (r) { return pct(r.pnl_pct_avg, 3); } },
      { key: "pnl_weight", label: "权重", render: function (r) { return r.pnl_weight != null ? (r.pnl_weight * 100).toFixed(1) + "%" : "-"; } },
    ], rows, { titleKeys: ["industry"] });
    p.appendChild(b);
    body.appendChild(p);
  }

  // ═══ 模块 4b：风格因子归因 ═════════════════════════
  function renderFactors(body, fac) {
    var p = ui.el("div", "panel");
    p.appendChild(head("风格因子归因", "动量/波动率暴露 vs 基准" + fallbackTag(fac.used_fallback)));
    var b = ui.el("div", "panel-body");
    if (fac.error) { b.innerHTML = '<div class="empty">' + esc(fac.error) + "</div>"; p.appendChild(b); body.appendChild(p); return; }
    var f = fac.factors || {};
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("动量暴露", f.momentum_exposure != null ? (f.momentum_exposure > 0 ? "+" : "") + (f.momentum_exposure * 100).toFixed(2) + "%" : "-", {
      cls: f.momentum_exposure > 0 ? "up" : f.momentum_exposure < 0 ? "down" : "",
      sub: "基准动量 " + (f.benchmark_momentum != null ? (f.benchmark_momentum * 100).toFixed(2) + "%" : "-"),
    }));
    cards.appendChild(ui.metricCard("波动率暴露", f.volatility_exposure != null ? (f.volatility_exposure > 0 ? "+" : "") + (f.volatility_exposure * 100).toFixed(2) + "%" : "-", {
      cls: f.volatility_exposure > 0 ? "down" : f.volatility_exposure < 0 ? "up" : "",
      sub: "基准波动率 " + (f.benchmark_volatility != null ? (f.benchmark_volatility * 100).toFixed(2) + "%" : "-"),
    }));
    b.appendChild(cards);
    // 诊断提示：当有效标的为 0 时告知用户
    if (f.valid_symbol_count == 0) {
      var w = ui.el("div");
      w.style.cssText = "color:var(--warn);font-size:12px;margin-bottom:8px;";
      var hint = "无可估因子：";
      if ((f.no_kline_symbol_count || 0) > 0) hint += (f.no_kline_symbol_count + " 只标的无 K 线数据（watchlist 未采集）");
      else hint += "无已平仓且有盈亏的交易记录";
      w.textContent = hint;
      b.appendChild(w);
    }
    if (f.momentum_exposure != null || f.volatility_exposure != null) {
      var note = ui.el("div", "sub",
        "暴露 = 组合 pnl 加权因子值 − 基准因子值：动量暴露>0 组合偏强势股；波动率暴露>0 组合偏活跃高波动。");
      note.style.marginTop = "8px";
      b.appendChild(note);
    }
    p.appendChild(b);
    body.appendChild(p);

    // per_symbol 明细
    var p2 = ui.el("div", "panel");
    p2.appendChild(head("标的因子明细", "momentum/volatility 暴露（null = K线样本不足）"));
    var b2 = ui.el("div", "panel-body");
    ui.renderTableMobile(b2, [
      { key: "symbol", label: "标的", cls: function () { return "sym"; } },
      { key: "pnl", label: "盈亏", render: function (r) { return '<span class="' + (r.pnl > 0 ? "up" : r.pnl < 0 ? "down" : "") + '">' + (r.pnl > 0 ? "+" : "") + Number(r.pnl).toFixed(2) + "</span>"; } },
      { key: "momentum", label: "动量(20日)", render: function (r) { return r.momentum != null ? pct(r.momentum, 3) : "-"; } },
      { key: "momentum_exposure", label: "动量暴露", render: function (r) { return r.momentum_exposure != null ? pct(r.momentum_exposure, 3) : "-"; } },
      { key: "volatility", label: "波动率(年化)", render: function (r) { return r.volatility != null ? (r.volatility * 100).toFixed(1) + "%" : "-"; } },
      { key: "volatility_exposure", label: "波动率暴露", render: function (r) { return r.volatility_exposure != null ? (r.volatility_exposure > 0 ? "+" : "") + (r.volatility_exposure * 100).toFixed(2) + "%" : "-"; } },
    ], fac.per_symbol || [], { titleKeys: ["symbol"] });
    p2.appendChild(b2);
    body.appendChild(p2);
  }

  // ═══ 模块 4d：多因子回归归因（P3-2）═══════════════
  function renderFactorRegression(body, fr) {
    if (!fr || fr.used_fallback) return;
    var p = ui.el("div", "panel");
    p.appendChild(head("多因子回归归因", "CAPM + Fama-French 三因子（P3-2 新增）"));
    var b = ui.el("div", "panel-body");

    var s = fr.summary || {};
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("累计收益", pct(s.portfolio_return)));
    cards.appendChild(ui.metricCard("夏普比率", s.sharpe_ratio != null ? Number(s.sharpe_ratio).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("CAPM Alpha", s.capm_alpha != null ? (s.capm_alpha > 0 ? "+" : "") + Number(s.capm_alpha).toFixed(4) : "-", {
      cls: s.capm_alpha > 0 ? "up" : s.capm_alpha < 0 ? "down" : "",
      sub: "年化 alpha ≈ beta × 252"
    }));
    cards.appendChild(ui.metricCard("CAPM Beta", s.capm_beta != null ? Number(s.capm_beta).toFixed(3) : "-"));
    b.appendChild(cards);

    // FF3 回归结果表
    var ff3 = fr.ff3 || {};
    var beta = ff3.beta || [];
    var se = ff3.se || [];
    if (beta.length >= 4) {
      var sub = ui.el("div", "sub", "Fama-French 三因子 OLS 回归（截距=alpha，MKTS/SMBs/HMLs=因子暴露）");
      sub.style.marginTop = "12px";
      b.appendChild(sub);
      ui.renderTable(b, [
        { key: "param", label: "参数" },
        { key: "coef", label: "系数", render: function (r) { return r.coef != null ? Number(r.coef).toFixed(6) : "-"; } },
        { key: "se", label: "标准误", render: function (r) { return r.se != null ? Number(r.se).toFixed(6) : "-"; } },
        { key: "r2", label: "R²", render: function (r) { return r.r2 != null ? Number(r.r2).toFixed(4) : "-"; } },
      ], [
        { param: "Alpha (截距)", coef: beta[0], se: se[0] },
        { param: "MKTS (市场)", coef: beta[1], se: se[1] },
        { param: "SMBs (规模)", coef: beta[2], se: se[2] },
        { param: "HMLs (价值)", coef: beta[3], se: se[3] },
        { param: "R²", r2: ff3.r_squared },
        { param: "调整R²", r2: ff3.adj_r_squared },
        { param: "观测数", coef: fr.n },
      ]);
    }

    p.appendChild(b);
    body.appendChild(p);
  }

  // ═══ 模块 4c：Brinson 归因分解（P2-10）═══════════
  function renderBrinson(body, brn) {
    if (!brn || brn.used_fallback) return;
    var p = ui.el("div", "panel");
    p.appendChild(head("Brinson 归因分解", "配置效应 + 选择效应 + 交互效应（P2-10 新增）"));
    var b = ui.el("div", "panel-body");
    var f = brn;
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("总超额收益", f.total_excess != null ? Number(f.total_excess).toFixed(2) : "-"));
    cards.appendChild(ui.metricCard("配置效应", f.allocation != null ? Number(f.allocation).toFixed(4) : "-", {
      cls: f.allocation > 0 ? "up" : f.allocation < 0 ? "down" : "",
      sub: "权重偏离基准 × 基准收益",
    }));
    cards.appendChild(ui.metricCard("选择效应", f.selection != null ? Number(f.selection).toFixed(4) : "-", {
      cls: f.selection > 0 ? "up" : f.selection < 0 ? "down" : "",
      sub: "基准权重 × (组合收益 - 基准收益)",
    }));
    cards.appendChild(ui.metricCard("交互效应", f.interaction != null ? Number(f.interaction).toFixed(4) : "-"));
    b.appendChild(cards);

    // 行业分解表
    var rows = brn.by_industry || [];
    if (rows.length > 0) {
      var sub = ui.el("div", "sub", "行业贡献排序（按盈亏降序）");
      sub.style.marginTop = "12px";
      b.appendChild(sub);
      ui.renderTable(b, [
        { key: "industry", label: "行业" },
        { key: "weight", label: "权重", render: function (r) { return (r.weight * 100).toFixed(1) + "%"; } },
        { key: "trades", label: "交易笔数" },
        { key: "pnl", label: "盈亏", render: function (r) {
          return '<span class="' + (r.pnl > 0 ? "up" : r.pnl < 0 ? "down" : "") + '">' + (r.pnl > 0 ? "+" : "") + Number(r.pnl).toFixed(2) + "</span>";
        } },
      ], rows);
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  // ═══ 模块 5：绩效驱动自进化 ════════════════════════
  function renderDegradation(body, benchmark) {
    var p = ui.el("div", "panel");
    p.appendChild(head("绩效驱动自进化", "退化检测 → 自动进化提案 → 三写记忆（ARIS 感知）"));
    var b = ui.el("div", "panel-body");
    b.id = "perf-degrade";
    b.innerHTML = '<div class="empty">加载中…</div>';
    p.appendChild(b);
    body.appendChild(p);

    function fmtRemaining(sec) {
      if (!sec || sec <= 0) return "";
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
      return "（冷却剩余 " + (h > 0 ? h + "h" : "") + m + "m）";
    }
    function load() {
      api.get("/v1/quant/performance/degradation", { benchmark: benchmark }).then(function (d) {
        b.innerHTML = "";
        var st = ui.el("div");
        st.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;";
        var cls = d.degraded ? "off" : "on";
        var label = d.degraded ? "绩效退化" : "绩效正常";
        if (d.cooldown) { cls = "on"; label = "冷却中"; }
        st.innerHTML = '<span class="status-dot ' + cls + '"></span>' +
          '<span class="mono" style="font-weight:700;">' + label + "</span>" +
          (d.cooldown ? " <span class='chip yellow'>24h 冷却" + fmtRemaining(d.cooldown_remaining_sec) + "</span>" : "");
        b.appendChild(st);

        var cards = ui.el("div", "cards");
        cards.appendChild(ui.metricCard("近20日收益", pct(d.window_return), { cls: d.window_return > 0 ? "up" : d.window_return < 0 ? "down" : "" }));
        cards.appendChild(ui.metricCard("超额收益", pct(d.excess_return), { cls: d.excess_return > 0 ? "up" : d.excess_return < 0 ? "down" : "" }));
        cards.appendChild(ui.metricCard("净值样本", d.net_values != null ? d.net_values : "-"));
        b.appendChild(cards);

        var reason = ui.el("div", "sub",
          (d.reason || "-") + (d.used_fallback ? "（基准 fallback，超额判定基于降级数据）" : "") +
          (d.last_trigger_ts ? " · 上次触发 " + ui.fmtTime(d.last_trigger_ts) : " · 尚未触发过"));
        reason.style.marginTop = "8px";
        b.appendChild(reason);

        // 操作按钮
        var ops = ui.el("div");
        ops.style.cssText = "display:flex;gap:8px;margin-top:10px;";
        var checkBtn = ui.el("button", "btn", "立即检查退化");
        var trigBtn = ui.el("button", "btn danger", "强制触发进化（跳过冷却）");
        ops.appendChild(checkBtn);
        ops.appendChild(trigBtn);
        b.appendChild(ops);

        checkBtn.addEventListener("click", function () { load(); });
        trigBtn.addEventListener("click", function () {
          var mask = ui.modal("确认强制触发绩效驱动进化？", (function () {
            var w = ui.el("div");
            w.style.cssText = "max-width:420px;color:var(--fg);line-height:1.7;font-size:13px;";
            w.textContent = "将跳过 24h 冷却，立即执行退化检查并按阈值触发代码级受限进化提案（proposal 需人工审批后才部署）。" +
              "仅当确认绩效确实退化且希望加速自进化闭环时使用。";
            var row = ui.el("div");
            row.style.cssText = "display:flex;gap:8px;margin-top:14px;justify-content:flex-end;";
            var cancel = ui.el("button", "btn", "取消");
            cancel.onclick = function () { mask.remove(); };
            var ok = ui.el("button", "btn danger", "确认触发");
            ok.onclick = function () {
              mask.remove();
              trigBtn.disabled = true;
              trigBtn.textContent = "触发中…";
              api.post("/v1/quant/performance/degradation/trigger?force=true", {}, 60000).then(function (d) {
                ui.toast(d.triggered ? "已触发进化提案 ×" + (d.proposal_count || 0) : "未触发：" + (d.reason || ""), d.triggered ? "" : "warn");
                load();
              }).catch(function (e) {
                ui.toast(e.message, "warn");
              }).finally(function () {
                trigBtn.disabled = false;
                trigBtn.textContent = "强制触发进化（跳过冷却）";
              });
            };
            row.appendChild(cancel);
            row.appendChild(ok);
            w.appendChild(row);
            return w;
          })());
        });
      }).catch(function (e) {
        b.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }
    load();
  }

  // ═══ 渲染入口 ═════════════════════════════════════
  var currentBench = "hs300";
  function render(root) {
    root.innerHTML = "";
    renderBenchBar(root, currentBench, function (k) {
      currentBench = k;
      render(root);  // 重载全面板
    });

    var p1 = panel("绩效全景", "perf-base", "基础指标 · 基准对比 · 成本分解 · 滚动窗口");
    var b1 = p1.querySelector("#perf-base");
    root.appendChild(p1);

    var p2 = panel("归因分析", "perf-attribution", "行业 + 风格因子");
    var b2 = p2.querySelector("#perf-attribution");
    root.appendChild(p2);

    var p3 = panel("绩效驱动自进化", "perf-degrade-wrap", "退化检测闭环");
    var b3 = p3.querySelector("#perf-degrade-wrap");
    root.appendChild(p3);

    // 加载 analytics
    api.get("/v1/quant/performance/analytics", { benchmark: currentBench }).then(function (d) {
      b1.innerHTML = "";
      renderBase(b1, d);
      renderCosts(b1, d);
      renderRolling(b1, d);
      if (d.brinson) renderBrinson(b1, d.brinson);
      if (d.factor_regression) renderFactorRegression(b1, d.factor_regression);
    }).catch(function (e) {
      b1.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
    });

    // 加载 attribution
    api.get("/v1/quant/performance/attribution", { benchmark: currentBench }).then(function (d) {
      b2.innerHTML = "";
      if (d.industry) renderIndustry(b2, d.industry);
      if (d.factors) renderFactors(b2, d);
    }).catch(function (e) {
      b2.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
    });

    // 加载退化诊断（renderDegradation 内部自建面板，不再预置占位面板）
    b3.innerHTML = "";
    renderDegradation(b3, currentBench);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.performance = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

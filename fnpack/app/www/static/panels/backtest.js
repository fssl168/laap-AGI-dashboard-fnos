/* LAAP 量化控制台 — panels/backtest.js
 * M5 回测中心（P4 扩展）：
 *   单标的回测（POST /v1/quant/backtest）
 *   批量回测（POST /v1/quant/backtest/batch，≤10 标的，同口径）
 *   策略进化设置（POST /v1/quant/evolve_params → best_params 一键批量验证）
 *   回测报告页（GET /v1/quant/backtest/reports + /report/{id}）
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var batchMode = false;
  var bestParams = null;      // 进化 best_params（可一键填入批量参数）
  var reportsCache = [];      // 最近一次报告列表（批量表行点击 → 详情查找）
  var panelRoot = null;       // render 的容器根节点（作用域内查询，替代 #panel-backtest 全局依赖）

  function esc(s) { return ui.esc(s); }

  function render(root) {
    root.innerHTML = "";
    panelRoot = root;

    // ── 模式切换 ──
    var modeBar = ui.el("div");
    modeBar.style.cssText = "display:flex;gap:6px;margin-bottom:10px;";
    var singleBtn = ui.el("button", "btn primary", "单标的回测");
    var batchBtn = ui.el("button", "btn", "批量回测");
    singleBtn.addEventListener("click", function () {
      batchMode = false;
      singleBtn.className = "btn primary"; batchBtn.className = "btn";
      document.getElementById("bt-single-form").style.display = "";
      document.getElementById("bt-batch-form").style.display = "none";
    });
    batchBtn.addEventListener("click", function () {
      batchMode = true;
      batchBtn.className = "btn primary"; singleBtn.className = "btn";
      document.getElementById("bt-single-form").style.display = "none";
      document.getElementById("bt-batch-form").style.display = "";
    });
    modeBar.appendChild(singleBtn);
    modeBar.appendChild(batchBtn);
    root.appendChild(modeBar);

    // ── 单标的表单（首批，保持兼容）──
    var formPanel = ui.el("div", "panel");
    formPanel.appendChild(head("回测参数"));
    var fb = ui.el("div", "panel-body");
    fb.id = "bt-single-form";

    var stratBox = ui.el("div");
    stratBox.appendChild(ui.el("div", "dim", "策略"));
    var stratSel = ui.el("select", "input");
    stratSel.id = "bt-strategy";
    stratSel.innerHTML = '<option value="multi_factor">multi_factor（多因子）</option>';
    stratBox.appendChild(stratSel);
    fb.appendChild(stratBox);

    var symBox = ui.el("div");
    symBox.appendChild(ui.el("div", "dim", "标的"));
    var symInput = ui.el("input", "input");
    symInput.id = "bt-symbol";
    symInput.value = "600519";
    symInput.style.width = "90px";
    symBox.appendChild(symInput);
    fb.appendChild(symBox);

    var dayBox = ui.el("div");
    dayBox.appendChild(ui.el("div", "dim", "K线天数"));
    var daySel = ui.el("select", "input");
    daySel.id = "bt-days";
    [60, 120, 200, 250].forEach(function (d) {
      var o = ui.el("option", null, d + " 天");
      o.value = d;
      if (d === 120) o.selected = true;
      daySel.appendChild(o);
    });
    dayBox.appendChild(daySel);
    fb.appendChild(dayBox);

    // 参数覆盖（JSON 可选，进化结果可一键填入）——与批量回测同口径
    var pBox = ui.el("div");
    pBox.appendChild(ui.el("div", "dim", "参数覆盖（JSON 可选，进化结果可一键填入）"));
    var pRow = ui.el("div");
    pRow.style.cssText = "display:flex;gap:8px;align-items:flex-start;";
    var pInput = ui.el("textarea", "input");
    pInput.id = "bt-single-params";
    pInput.placeholder = '{"MAX_POS_PER_STOCK": 0.12}';
    pInput.style.cssText = "flex:1;box-sizing:border-box;font-family:var(--mono);min-height:80px;resize:vertical;";
    var pFillBtn = ui.el("button", "btn", "填入进化参数");
    pFillBtn.id = "bt-single-params-fill";
    pFillBtn.addEventListener("click", function () {
      if (!bestParams) { ui.toast("暂无进化结果——先在下方「策略进化设置」启动参数进化", "warn"); return; }
      pInput.value = JSON.stringify(bestParams, null, 2);
      ui.toast("已填入 best_params，请确认后运行回测");
    });
    pRow.appendChild(pInput);
    pRow.appendChild(pFillBtn);
    pBox.appendChild(pRow);
    fb.appendChild(pBox);

    var runBtn = ui.el("button", "btn primary", "运行回测");
    runBtn.id = "bt-run";
    fb.appendChild(runBtn);
    formPanel.appendChild(fb);
    root.appendChild(formPanel);

    // ── 批量表单（P4）──
    var bPanel = ui.el("div", "panel");
    bPanel.appendChild(head("批量回测（≤10 标的 · 同口径 · 默认含 A 股成本）"));
    var bb = ui.el("div", "panel-body");
    bb.id = "bt-batch-form";
    bb.style.cssText = "display:none;flex-direction:column;gap:8px;";

    // 策略 + 天数（批量独立，不依赖单标的表单）
    var bOptRow = ui.el("div");
    bOptRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
    var bStratBox = ui.el("div");
    bStratBox.style.cssText = "flex:1;min-width:200px;";
    bStratBox.appendChild(ui.el("div", "dim", "策略"));
    var bStratSel = ui.el("select", "input");
    bStratSel.id = "bt-batch-strategy";
    bStratSel.style.cssText = "width:100%;box-sizing:border-box;";
    bStratBox.appendChild(bStratSel);
    var bDayBox = ui.el("div");
    bDayBox.appendChild(ui.el("div", "dim", "K线天数"));
    var bDaySel = ui.el("select", "input");
    bDaySel.id = "bt-batch-days";
    [60, 120, 200, 250].forEach(function (d) {
      var o = ui.el("option", null, d + " 天");
      o.value = d;
      if (d === 120) o.selected = true;
      bDaySel.appendChild(o);
    });
    bDayBox.appendChild(bDaySel);
    bOptRow.appendChild(bStratBox);
    bOptRow.appendChild(bDayBox);
    bb.appendChild(bOptRow);

    // 标的列表：单行输入，占整个区域宽度
    bb.appendChild(ui.el("div", "dim", "标的列表（逗号分隔，最多 10 个）"));
    var symsInput = ui.el("input", "input");
    symsInput.id = "bt-symbols";
    symsInput.type = "text";
    symsInput.placeholder = "600519,000001,000858";
    symsInput.style.cssText = "width:100%;box-sizing:border-box;font-family:var(--mono);";
    bb.appendChild(symsInput);

    // 参数覆盖：多行文本框，占整个区域宽度
    bb.appendChild(ui.el("div", "dim", "参数覆盖（JSON 可选，进化结果可一键填入）"));
    var paramsInput = ui.el("textarea", "input");
    paramsInput.id = "bt-batch-params";
    paramsInput.placeholder = '{"MAX_POS_PER_STOCK": 0.12}';
    paramsInput.style.cssText = "width:100%;box-sizing:border-box;font-family:var(--mono);min-height:80px;resize:vertical;";
    bb.appendChild(paramsInput);

    var bRow = ui.el("div");
    bRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:4px;";
    var bRunBtn = ui.el("button", "btn primary", "运行批量回测");
    bRunBtn.id = "bt-batch-run";
    var bOut = ui.el("div");
    bOut.id = "bt-batch-out";
    bOut.style.cssText = "width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
    bRow.appendChild(bRunBtn);
    bb.appendChild(bRow);
    bb.appendChild(bOut);
    bPanel.appendChild(bb);
    root.appendChild(bPanel);

    // ── 结果区 ──
    var resultPanel = ui.el("div", "panel");
    resultPanel.appendChild(head("回测结果"));
    var rb = ui.el("div", "panel-body");
    rb.id = "bt-result";
    rb.innerHTML = '<div class="empty">配置参数后点击「运行回测」</div>';
    resultPanel.appendChild(rb);
    root.appendChild(resultPanel);

    // ── 策略进化设置（P4 参考金策智算）──
    var evoPanel = ui.el("div", "panel");
    evoPanel.appendChild(head("策略进化设置（搜索 → best_params → 一键批量验证）"));
    var eb = ui.el("div", "panel-body");
    eb.id = "bt-evo";
    evoPanel.appendChild(eb);
    root.appendChild(evoPanel);
    renderEvo(eb);

    // ── 回测报告（P4）──
    var repPanel = ui.el("div", "panel");
    repPanel.appendChild(head("回测报告（历史落库）"));
    var repBody = ui.el("div", "panel-body");
    repBody.id = "bt-reports";
    repBody.innerHTML = '<div class="empty">加载中…</div>';
    repPanel.appendChild(repBody);
    root.appendChild(repPanel);
    loadReports(repBody);

    loadStrategies(stratSel);
    loadStrategies(bStratSel);

    runBtn.addEventListener("click", function () { runBacktest(rb, eb); });
    bRunBtn.addEventListener("click", function () { runBatch(rb); });
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function loadStrategies(sel) {
    api.get("/v1/quant/strategies").then(function (d) {
      var rows = d.strategies || [];
      sel.innerHTML = "";
      rows.forEach(function (s) {
        var o = ui.el("option", null, s.name + "（" + s.display_name + "）");
        o.value = s.name;
        if (s.name === "multi_factor") o.selected = true;
        sel.appendChild(o);
      });
    }).catch(function () { /* 保持默认 */ });
  }

  // ── 单标的回测（首批）──
  function runBacktest(rb, eb) {
    var symbol = document.getElementById("bt-symbol").value.trim() || "600519";
    var strategy = document.getElementById("bt-strategy").value;
    var days = parseInt(document.getElementById("bt-days").value, 10) || 120;

    var params = null;
    var paramsRaw = document.getElementById("bt-single-params").value.trim();
    if (paramsRaw) {
      try { params = JSON.parse(paramsRaw); }
      catch (e) {
        rb.innerHTML = '<div class="empty">参数覆盖 JSON 解析失败: ' + esc(e.message) + "</div>";
        return;
      }
    }
    rb.innerHTML = '<div class="empty">回测运行中…（真实K线 + A股成本口径）</div>';
    api.post("/v1/quant/backtest",
      { strategy: strategy, symbol: symbol, days: days, params: params }, 60000)
      .then(function (d) {
        renderResult(rb, d);
        var pb = document.querySelector("#bt-reports");
        if (pb) loadReports(pb);
      })
      .catch(function (e) {
        rb.innerHTML = '<div class="empty">回测失败: ' + esc(e.message) + "</div>";
      });
  }

  function renderResult(rb, d) {
    rb.innerHTML = "";
    var m = d.metrics || {};
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("累计收益", pct(m.cumulative_return), clsOf(m.cumulative_return)));
    cards.appendChild(ui.metricCard("夏普比率", num(m.sharpe_ratio)));
    cards.appendChild(ui.metricCard("最大回撤", pct(m.max_drawdown), m.max_drawdown < 0 ? "down" : ""));
    cards.appendChild(ui.metricCard("适应度", num(m.score)));
    cards.appendChild(ui.metricCard("K线根数", d.count, { sub: d.quality && d.quality.source ? "source=" + d.quality.source : "" }));
    rb.appendChild(cards);

    var nvBox = ui.el("div");
    nvBox.style.cssText = "margin-top:12px;";
    rb.appendChild(nvBox);
    ui.sparkline(nvBox, (d.net_values || []).map(function (r) { return Number(r.total); }), { height: 140 });

    if (m.cumulative_return <= 0) {
      var warn = ui.el("div", "chip yellow", "诚实提示：本回测为负收益/未跑赢，照实展示不做美化");
      warn.style.marginTop = "8px";
      rb.appendChild(warn);
    }
  }

  // ── 批量回测（P4）──
  function runBatch(rb) {
    var raw = document.getElementById("bt-symbols").value || "";
    var symbols = raw.split(/[,，\n;；\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!symbols.length) {
      rb.innerHTML = '<div class="empty">请填写至少一个标的</div>';
      return;
    }
    if (symbols.length > 10) {
      rb.innerHTML = '<div class="empty">标的超过 10 个上限</div>';
      return;
    }
    var strategy = document.getElementById("bt-batch-strategy").value;
    var days = parseInt(document.getElementById("bt-batch-days").value, 10) || 120;
    var params = null;
    var paramsRaw = document.getElementById("bt-batch-params").value.trim();
    if (paramsRaw) {
      try { params = JSON.parse(paramsRaw); }
      catch (e) {
        rb.innerHTML = '<div class="empty">参数覆盖 JSON 解析失败: ' + esc(e.message) + "</div>";
        return;
      }
    }
    var btn = document.getElementById("bt-batch-run");
    btn.disabled = true; btn.textContent = "批量回测中…";
    rb.innerHTML = '<div class="empty">批量回测运行中…（' + symbols.length + " 个标的 × " + days + "天，同步执行）</div>";
    api.post("/v1/quant/backtest/batch",
      { symbols: symbols, strategy: strategy, days: days, params: params }, 120000)
      .then(function (d) {
        renderBatchResult(rb, d);
        var pb = document.querySelector("#bt-reports");
        if (pb) loadReports(pb);
      })
      .catch(function (e) {
        rb.innerHTML = '<div class="empty">批量回测失败: ' + esc(e.message) + "</div>";
      })
      .finally(function () { btn.disabled = false; btn.textContent = "运行批量回测"; });
  }

  function renderBatchResult(rb, d) {
    rb.innerHTML = "";
    var runs = d.runs || [];
    var agg = d.aggregate || {};
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("标的数", agg.total + " / 成功 " + agg.ok));
    cards.appendChild(ui.metricCard("最优", agg.best_symbol || "-"));
    cards.appendChild(ui.metricCard("最差", agg.worst_symbol || "-"));
    cards.appendChild(ui.metricCard("中位收益", pct(agg.median_cumulative_return)));
    cards.appendChild(ui.metricCard("正收益数", agg.positive_count + " / " + agg.ok));
    rb.appendChild(cards);

    // renderTable 会清空容器 → 表格渲染到独立子容器，避免清掉上面的聚合卡
    var tblBox = ui.el("div");
    tblBox.id = "bt-batch-table";
    rb.appendChild(tblBox);
    ui.renderTableMobile(tblBox, [
      { key: "symbol", label: "标的" },
      { key: "ok", label: "状态", render: function (r) {
        return r.ok ? '<span class="chip blue">OK</span>' : '<span class="chip red">失败</span>';
      } },
      { key: "cumulative_return", label: "累计收益", render: function (r) {
        if (!r.metrics) return "-";
        var v = r.metrics.cumulative_return;
        return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%</span>";
      } },
      { key: "sharpe_ratio", label: "夏普", render: function (r) { return r.metrics ? num(r.metrics.sharpe_ratio) : "-"; } },
      { key: "max_drawdown", label: "最大回撤", render: function (r) { return r.metrics ? pct(r.metrics.max_drawdown) : "-"; } },
      { key: "score", label: "适应度", render: function (r) { return r.metrics ? num(r.metrics.score) : "-"; } },
      { key: "quality", label: "数据", render: function (r) {
        if (!r.quality) return "-";
        return r.quality.used_fallback ? '<span class="chip yellow">降级</span>' : (r.quality.source || "-");
      } },
      { key: "error", label: "错误", render: function (r) { return r.error ? '<span class="chip red">' + esc(String(r.error).slice(0, 40)) + "</span>" : ""; } },
    ], runs.map(function (r) {
      var row = { symbol: r.symbol, ok: r.ok, error: r.error, quality: r.quality };
      if (r.metrics) {
        row.cumulative_return = r.metrics.cumulative_return;
        row.sharpe_ratio = r.metrics.sharpe_ratio;
        row.max_drawdown = r.metrics.max_drawdown;
        row.score = r.metrics.score;
      }
      return row;
    }, { titleKeys: ["symbol"] }));
    var hint = ui.el("div", "dim", "完整报告（含净值曲线）见下方「回测报告」列表；负收益照实展示。");
    hint.style.cssText = "margin-top:8px;font-size:11px;";
    rb.appendChild(hint);
  }

  // ── 策略进化设置（P4）──
  function renderEvo(eb) {
    eb.innerHTML = "";
    var row = ui.el("div");
    row.style.cssText = "display:flex;gap:8px;margin-top:4px;align-items:center;flex-wrap:wrap;";
    var methodSel = ui.el("select", "input");
    methodSel.id = "evo-method";
    methodSel.innerHTML = '<option value="random">random</option><option value="grid">grid</option><option value="genetic">genetic</option>';
    var samplesInput = ui.el("input", "input");
    samplesInput.id = "evo-samples";
    samplesInput.placeholder = "样本数(≤20)";
    samplesInput.value = "20";
    samplesInput.style.width = "100px";
    var genInput = ui.el("input", "input");
    genInput.id = "evo-gens";
    genInput.placeholder = "代数";
    genInput.value = "3";
    genInput.style.width = "70px";
    var popInput = ui.el("input", "input");
    popInput.id = "evo-pop";
    popInput.placeholder = "种群(genetic)";
    popInput.value = "8";
    popInput.style.width = "110px";
    var targetInput = ui.el("input", "input");
    targetInput.id = "evo-target";
    targetInput.placeholder = "进化参数(逗号分隔)";
    targetInput.value = "MAX_POS_PER_STOCK,MAX_STOP_LOSS_PCT";
    targetInput.style.width = "210px";
    var btn = ui.el("button", "btn primary", "启动参数进化");
    btn.id = "evo-run";
    var out = ui.el("div");
    out.id = "evo-out";
    out.style.cssText = "margin-top:8px;font-family:var(--mono);font-size:11px;color:var(--dim);width:100%;";
    var applyBtn = ui.el("button", "btn", "用进化参数跑批量回测");
    applyBtn.id = "evo-apply-batch";
    applyBtn.style.display = "none";
    applyBtn.addEventListener("click", function () {
      if (!bestParams) return;
      document.getElementById("bt-batch-params").value = JSON.stringify(bestParams, null, 2);
      batchMode = true;
      var sb = document.querySelector("[data-tab=batch]");
      // 切到批量表单
      var sBtn = null;
      var bar = panelRoot ? panelRoot.querySelector(".btn") : null;
      // 直接触发批量按钮
      var btns = panelRoot ? panelRoot.querySelectorAll(".panel-body .btn") : [];
      btns.forEach(function (b) {
        if (b.textContent === "批量回测") { sBtn = b; }
      });
      if (sBtn) sBtn.click();
      ui.toast("已填入 best_params，请在批量回测中确认并运行");
    });
    btn.addEventListener("click", function () {
      btn.disabled = true; btn.textContent = "运行中…";
      var method = methodSel.value;
      var body = {
        method: method,
        n_samples: parseInt(samplesInput.value, 10) || 20,
        seed: 42,
        significance: false,
      };
      if (method === "genetic") {
        body.generations = parseInt(genInput.value, 10) || 3;
        body.population = parseInt(popInput.value, 10) || 8;
      } else {
        body.generations = parseInt(genInput.value, 10) || 3;
      }
      var t = targetInput.value.split(/[,，\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (t.length) body.target_params = t;
      api.post("/v1/quant/evolve_params", body, 120000).then(function (r) {
        bestParams = r.best_params || null;
        var fitness = r.best_fitness != null ? r.best_fitness : r.fitness;
        out.innerHTML = '<span class="chip blue">完成</span> best_fitness=' + esc(String(fitness)) +
          "<br>best_params: " + esc(bestParams ? JSON.stringify(bestParams).slice(0, 400) : "(无)");
        if (bestParams) applyBtn.style.display = "";
      }).catch(function (e) {
        out.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message);
      }).finally(function () { btn.disabled = false; btn.textContent = "启动参数进化"; });
    });
    row.appendChild(methodSel);
    row.appendChild(samplesInput);
    row.appendChild(genInput);
    row.appendChild(popInput);
    row.appendChild(targetInput);
    row.appendChild(btn);
    row.appendChild(applyBtn);
    eb.appendChild(row);
    eb.appendChild(out);
  }

  // ── 回测报告（P4）──
  function loadReports(box) {
    box.innerHTML = "";
    var listBox = ui.el("div");
    box.appendChild(listBox);
    var pagerBox = ui.el("div");
    box.appendChild(pagerBox);
    var page = 1;
    function loadPage(p) {
      page = p;
      listBox.innerHTML = '<div class="empty">加载中…</div>';
      api.get("/v1/quant/backtest/reports", { page: p, page_size: 15 }).then(function (d) {
        reportsCache = d.reports || [];
        listBox.innerHTML = "";
        if (!reportsCache.length) {
          listBox.appendChild(emptyEl("暂无回测报告（跑一次回测/批量后自动落库）"));
          pagerBox.innerHTML = "";
          return;
        }
        ui.renderTableMobile(listBox, [
          { key: "ts", label: "时间", render: function (r) { return ui.fmtTime(r.ts); } },
          { key: "symbol", label: "标的" },
          { key: "strategy", label: "策略" },
          { key: "days", label: "天数" },
          { key: "run_type", label: "类型", render: function (r) {
            return r.run_type === "batch" ? '<span class="chip blue">批量</span>' : '<span class="chip">单标的</span>';
          } },
          { key: "cumulative_return", label: "累计收益", render: function (r) {
            if (r.cumulative_return == null) return "-";
            var v = Number(r.cumulative_return);
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%</span>";
          } },
          { key: "score", label: "适应度", render: function (r) { return r.score != null ? num(r.score) : "-"; } },
        ], reportsCache, { titleKeys: ["ts"] });
        // 行点击 → 报告详情
        listBox.querySelectorAll("table tbody tr").forEach(function (tr, i) {
          tr.style.cursor = "pointer";
          tr.addEventListener("click", function () {
            renderReportDetail(reportsCache[i]);
          });
        });
        renderReportPager(pagerBox, d, function (np) { loadPage(np); });
      }).catch(function (e) {
        listBox.innerHTML = "";
        listBox.appendChild(emptyEl("报告加载失败: " + esc(e.message)));
      });
    }
    loadPage(1);
  }

  // 回测报告分页条（每页 15 条，时间倒序）
  function renderReportPager(box, d, onGo) {
    var total = d.total || 0;
    var page = d.page || 1;
    var pageSize = d.page_size || 15;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    box.innerHTML = "";
    if (total <= pageSize) return;  // 单页内不显示分页条
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:10px;font-size:12px;";
    var prev = ui.el("button", "btn", "上一页");
    var next = ui.el("button", "btn", "下一页");
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
    var info = ui.el("span", "dim", "第 " + page + " / " + pages + " 页 · 共 " + total + " 条");
    prev.addEventListener("click", function () { if (page > 1) onGo(page - 1); });
    next.addEventListener("click", function () { if (page < pages) onGo(page + 1); });
    bar.appendChild(prev);
    bar.appendChild(next);
    bar.appendChild(info);
    box.appendChild(bar);
  }

  function renderReportDetail(r) {
    api.get("/v1/quant/backtest/report/" + encodeURIComponent(r.id), null, 20000)
      .then(function (d) {
        var body = ui.el("div");
        var m = d.metrics || {};
        var cards = ui.el("div", "cards");
        cards.appendChild(ui.metricCard("累计收益", pct(m.cumulative_return), clsOf(m.cumulative_return)));
        cards.appendChild(ui.metricCard("夏普比率", num(m.sharpe_ratio)));
        cards.appendChild(ui.metricCard("最大回撤", pct(m.max_drawdown), m.max_drawdown < 0 ? "down" : ""));
        cards.appendChild(ui.metricCard("适应度", num(m.score)));
        body.appendChild(cards);
        var nvBox = ui.el("div");
        nvBox.style.cssText = "margin-top:12px;";
        body.appendChild(nvBox);
        ui.sparkline(nvBox, (d.net_values || []).map(function (x) { return Number(x.total); }), { height: 140 });
        var meta = ui.el("div");
        meta.style.cssText = "margin-top:10px;font-size:11px;color:var(--dim);font-family:var(--mono);";
        meta.innerHTML = kv("标的", d.symbol) + kv("策略", d.strategy) + kv("天数", d.days) +
          kv("数据源", (d.quality && d.quality.source) || "-") +
          kv("降级", d.quality && d.quality.used_fallback ? "是" : "否") +
          kv("参数", (d.params && Object.keys(d.params).length) ? JSON.stringify(d.params).slice(0, 200) : "(默认)");
        body.appendChild(meta);
        ui.modal("回测报告 · " + esc(d.symbol) + " (" + (d.run_type || "") + ")", body);
      })
      .catch(function (e) {
        ui.toast("报告详情加载失败: " + e.message, "err");
      });
  }

  function emptyEl(msg) {
    var e = ui.el("div", "empty", msg);
    return e;
  }

  function kv(label, val) {
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
      "<span class='dim'>" + esc(label) + "</span><span class='mono'>" + esc(String(val == null ? "-" : val)) + "</span></div>";
  }

  function pct(v) { return v == null ? "--" : (v * 100).toFixed(2) + "%"; }
  function num(v) { return v == null ? "--" : Number(v).toFixed(4); }
  function clsOf(v) { return v > 0 ? "up" : v < 0 ? "down" : ""; }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.backtest = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

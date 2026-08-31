/* LAAP 量化控制台 — panels/orchestration.js
 * 采集编排管理面板（业务线）：
 *   ① 新闻闭环 — news_pipeline / news_verifier / research_strategy
 *   ② 短线评分 — morning_score（自行情研究面板迁入，60s 定时刷新）
 * 平台级公共管理子页签（编排总览/场景订阅/错误巡检/调度配置/绩效退化/日终历史）
 * 已于批次迁移至「系统设置 → 系统控制/参数设置/一级页签」，本面板不再重复实现。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;

  function esc(s) { return ui.esc(String(s || "")); }

  // ── Tab 定义（业务线顺序与标签）──────────────────────────────
  var TAB_DEFS = [
    { key: "news",    label: "新闻闭环" },
    { key: "morning", label: "短线评分" },
    { key: "scripts", label: "脚本编排" },
  ];

  var activeTab = "news";
  // 新闻判定历史分页状态
  var newsPageSize = 50;
  var newsTotal = 0;

  // ── 渲染入口 ─────────────────────────────────────────────────
  function render(root) {
    root.innerHTML = "";

    // 标签栏
    var tabBar = ui.el("div");
    tabBar.style.cssText = "display:flex;gap:4px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:0;";
    TAB_DEFS.forEach(function (t, i) {
      var b = ui.el("button", "btn" + (i === 0 ? " primary" : ""), t.label);
      b.dataset.tab = t.key;
      b.addEventListener("click", function () { switchTab(root, t.key); });
      tabBar.appendChild(b);
    });
    root.appendChild(tabBar);
    // 移动端 Tab 栏横向滚动（桌面端无影响）
    ui.tabScroll(tabBar);

    // 内容区
    var body = ui.el("div");
    body.id = "orch-body";
    root.appendChild(body);

    switchTab(root, "news");
  }

  function switchTab(root, key) {
    activeTab = key;
    root.querySelectorAll("[data-tab]").forEach(function (b) {
      b.classList.toggle("primary", b.dataset.tab === key);
    });
    var body = root.querySelector("#orch-body");
    body.innerHTML = "";
    if (key === "news") renderNews(body);
    else if (key === "morning") renderMorning(body);
    else if (key === "scripts") renderScripts(body);
  }

  // ── 新闻闭环 ─────────────────────────────────────────────────
  function renderNews(box) {
    box.innerHTML = "";

    // Worker 控制
    var ctrlPanel = ui.el("div", "panel");
    ctrlPanel.appendChild(head("Worker 控制"));
    var ctrlBody = ui.el("div", "panel-body");
    ctrlBody.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
    var startBtn = ui.el("button", "btn", "启动");
    var stopBtn = ui.el("button", "btn", "停止");
    var newsStatus = ui.el("span", "dim");
    newsStatus.style.cssText = "font-size:12px;";
    ctrlBody.appendChild(startBtn);
    ctrlBody.appendChild(stopBtn);
    ctrlBody.appendChild(newsStatus);
    ctrlPanel.appendChild(ctrlBody);
    box.appendChild(ctrlPanel);

    // 手动扫描
    var scanPanel = ui.el("div", "panel");
    scanPanel.appendChild(head("手动扫描"));
    var scanBody = ui.el("div", "panel-body");
    scanBody.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
    var symInput = ui.el("input", "input");
    symInput.placeholder = "股票代码（如 600519，留空则扫全部）";
    symInput.style.flex = "1";
    symInput.style.minWidth = "160px";
    var runScanBtn = ui.el("button", "btn primary", "立即扫描");
    var scanOut = ui.el("div");
    scanOut.style.cssText = "margin-top:6px;width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
    scanBody.appendChild(symInput);
    scanBody.appendChild(runScanBtn);
    scanPanel.appendChild(scanBody);
    scanPanel.appendChild(scanOut);
    box.appendChild(scanPanel);

    runScanBtn.addEventListener("click", function () {
      runScanBtn.disabled = true; runScanBtn.textContent = "扫描中…";
      scanOut.innerHTML = "";
      api.post("/v1/quant/orchestration/news/run",
        { symbol: symInput.value.trim() }, 90000)
        .then(function (r) {
          scanOut.innerHTML = '<span class="chip blue">完成</span> ' +
            esc(JSON.stringify(r).slice(0, 400));
        }).catch(function (e) {
          scanOut.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message);
        }).finally(function () { runScanBtn.disabled = false; runScanBtn.textContent = "立即扫描"; });
    });

    // 判定历史
    var histPanel = ui.el("div", "panel");
    histPanel.appendChild(head("判定历史"));
    var histBody = ui.el("div", "panel-body");
    histBody.id = "news-hist-body";
    histBody.innerHTML = '<div class="empty">加载中…</div>';
    histPanel.appendChild(histBody);
    box.appendChild(histPanel);

    // 加载 Worker 状态
    function refreshNewsStatus() {
      api.get("/v1/quant/orchestration/overview").then(function (d) {
        var nw = d.news_worker || {};
        newsStatus.textContent = nw.running ? "运行中 · " + nw.run_count + " 次" : "已停止";
        newsStatus.className = nw.running ? "chip green" : "chip dim";
        startBtn.disabled = nw.running;
        stopBtn.disabled = !nw.running;
      }).catch(function () {});
    }
    startBtn.addEventListener("click", function () {
      startBtn.disabled = true;
      api.post("/v1/quant/orchestration/news/control", { action: "start" })
        .then(function (r) {
          if (r.status === "started") {
            ui.toast("新闻 Worker 已启动");
            refreshNewsStatus();
          } else {
            ui.toast("启动失败: " + (r.error || r.status), "err");
            startBtn.disabled = !r.running;
          }
        })
        .catch(function (e) { ui.toast("启动失败: " + e.message, "err"); startBtn.disabled = false; })
        .finally(function () { if (!startBtn.disabled) refreshNewsStatus(); });
    });
    stopBtn.addEventListener("click", function () {
      stopBtn.disabled = true;
      api.post("/v1/quant/orchestration/news/control", { action: "stop" })
        .then(function () { ui.toast("新闻 Worker 已停止"); refreshNewsStatus(); })
        .catch(function (e) { ui.toast("停止失败: " + e.message, "err"); stopBtn.disabled = false; })
        .finally(function () { if (!stopBtn.disabled) refreshNewsStatus(); });
    });
    refreshNewsStatus();

    // 加载判定历史（分页）
    loadNewsHistory(histBody, "", 1);
    // 输入框回车触发扫描
    symInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") runScanBtn.click();
    });
  }

  function loadNewsHistory(container, symbol, page) {
    container.innerHTML = '<div class="empty">加载中…</div>';
    page = page || 1;
    var url = "/v1/quant/orchestration/news/history?limit=" + newsPageSize + "&offset=" + ((page - 1) * newsPageSize);
    if (symbol) url += "&symbol=" + encodeURIComponent(symbol);
    api.get(url).then(function (d) {
      var items = d.items || [];
      newsTotal = d.total != null ? d.total : items.length;
      container.innerHTML = "";
      // renderTable 会清空容器 → 表格渲染到独立子容器，分页条追加其后
      var tblBox = ui.el("div");
      container.appendChild(tblBox);
      if (!items.length) {
        tblBox.innerHTML = '<div class="empty">暂无判定记录</div>';
        return;
      }
      var cols = [
        { key: "ts", label: "时间",
          render: function (r) { return esc(ui.fmtTime(r.ts)); } },
        { key: "symbol", label: "标的",
          render: function (r) { return '<span class="chip">' + esc(r.symbol) + "</span>"; } },
        { key: "title", label: "新闻标题",
          render: function (r) {
            var t = r.title || r.summary || r.content || "";
            return '<span title="' + esc(t) + '">' + esc(t.slice(0, 50)) + (t.length > 50 ? "…" : "") + "</span>";
          } },
        { key: "verdict", label: "判定",
          render: function (r) {
            var m = { genuine_bullish: ["真利好", "green"], fake_news: ["假消息", "red"],
                       neutral: ["中性", "dim"], bearish: ["利空", "warn"] };
            var x = m[r.verdict] || ["?", "dim"];
            return '<span class="chip ' + x[1] + '">' + esc(x[0]) + "</span>";
          } },
        { key: "confidence", label: "置信度",
          render: function (r) {
            var v = r.confidence == null ? 0 : Number(r.confidence);
            var cls = v >= 0.7 ? "up" : v >= 0.4 ? "warn" : "down";
            return '<span class="' + cls + '">' + (v * 100).toFixed(0) + "%</span>";
          } },
        { key: "trade_action", label: "交易动作",
          render: function (r) {
            var m = { buy: "买入", hold: "持有", wait: "等待", ignore: "忽略" };
            // 如果 trade_action 为空，根据 verdict 推断默认动作
            var action = r.trade_action;
            if (!action && r.verdict) {
              var verdictMap = {
                genuine_bullish: "buy",
                bearish: "hold",
                fake_news: "ignore",
                neutral: "hold"
              };
              action = verdictMap[r.verdict] || "";
            }
            return action ? '<span class="chip">' + esc(m[action] || action) + '</span>' : '<span class="dim">-</span>';
          } },
        { key: "used_fallback", label: "来源",
          render: function (r) {
            return r.used_fallback ? '<span class="chip warn">启发式</span>' : '<span class="chip blue">LLM</span>';
          } },
      ];
      ui.renderTable(tblBox, cols, items);
      renderNewsPager(container, page);
    }).catch(function (e) {
      container.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function renderNewsPager(container, page) {
    var totalPages = Math.max(1, Math.ceil(newsTotal / newsPageSize));
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap;";
    var prev = ui.el("button", "btn", "上一页");
    prev.disabled = page <= 1;
    var next = ui.el("button", "btn", "下一页");
    next.disabled = page >= totalPages;
    var info = ui.el("span", "dim", "第 " + page + " / " + totalPages + " 页 · 共 " + newsTotal + " 条");
    prev.addEventListener("click", function () { loadNewsHistory(container, "", page - 1); });
    next.addEventListener("click", function () { loadNewsHistory(container, "", page + 1); });
    bar.appendChild(prev);
    bar.appendChild(info);
    bar.appendChild(next);
    container.appendChild(bar);
  }

  // ── 短线评分（自行情研究面板迁入，60s 定时刷新 + 可调参数 + 分页）──
  var shortScoreTimer = null;
  var shortParams = { momentum: 1.2, volume: 2.0, ma_bonus: 5.0, days: 20, top: 50 };
  var SHORT_PARAM_DEFAULTS = { momentum: 1.2, volume: 2.0, ma_bonus: 5.0, days: 20, top: 50 };
  var morningPage = 1;
  var MORNING_PAGE_SIZE = 15;

  function renderShortPager(box, page, totalPages, total, onGo) {
    box.innerHTML = "";
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap;";
    var prev = ui.el("button", "btn", "上一页");
    prev.disabled = page <= 1;
    var next = ui.el("button", "btn", "下一页");
    next.disabled = page >= totalPages;
    var info = ui.el("span", "dim", "第 " + page + " / " + totalPages + " 页 · 共 " + total + " 条（每页 " + MORNING_PAGE_SIZE + "）");
    prev.addEventListener("click", function () { if (page > 1) onGo(page - 1); });
    next.addEventListener("click", function () { if (page < totalPages) onGo(page + 1); });
    bar.appendChild(prev);
    bar.appendChild(info);
    bar.appendChild(next);
    box.appendChild(bar);
  }

  function renderMorning(box) {
    box.innerHTML = "";
    // 顶部：可调参数表单（动量/量能/均线/天数/TOP 数）
    var p = ui.el("div");
    p.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;";
    var FIELDS = [
      { key: "momentum", label: "动量", def: shortParams.momentum, step: "0.1", w: "64px" },
      { key: "volume",   label: "量能", def: shortParams.volume, step: "0.1", w: "64px" },
      { key: "ma_bonus", label: "均线加分", def: shortParams.ma_bonus, step: "0.5", w: "72px" },
      { key: "days",     label: "天数", def: shortParams.days, step: "1", w: "56px" },
      { key: "top",      label: "TOP数", def: shortParams.top, step: "1", w: "56px" },
    ];
    var inputs = {};
    FIELDS.forEach(function (f) {
      p.appendChild(ui.el("span", "dim", f.label));
      var inp = ui.el("input", "input");
      inp.type = "number";
      inp.step = f.step;
      inp.value = String(f.def);
      inp.style.cssText = "width:" + f.w + ";";
      inp.dataset.key = f.key;
      p.appendChild(inp);
      inputs[f.key] = inp;
    });
    var genBtn = ui.el("button", "btn primary", "生成");
    var resetBtn = ui.el("button", "btn", "重置");
    p.appendChild(genBtn);
    p.appendChild(resetBtn);
    box.appendChild(p);

    function applyFromForm() {
      Object.keys(inputs).forEach(function (k) {
        var v = parseFloat(inputs[k].value);
        if (!isNaN(v) && v > 0) shortParams[k] = v;
      });
    }
    genBtn.addEventListener("click", function () { applyFromForm(); renderMorning(box); });
    resetBtn.addEventListener("click", function () {
      shortParams = Object.assign({}, SHORT_PARAM_DEFAULTS);
      renderMorning(box);
    });

    // 结果区
    var resultBox = ui.el("div");
    resultBox.id = "morning-result";
    box.appendChild(resultBox);
    if (shortScoreTimer) clearInterval(shortScoreTimer);
    function doLoad() {
      var q = { top_n: shortParams.top, days: shortParams.days };
      if (shortParams.momentum !== SHORT_PARAM_DEFAULTS.momentum) q.w_momentum = shortParams.momentum;
      if (shortParams.volume !== SHORT_PARAM_DEFAULTS.volume) q.w_volume = shortParams.volume;
      if (shortParams.ma_bonus !== SHORT_PARAM_DEFAULTS.ma_bonus) q.ma_bonus = shortParams.ma_bonus;
      api.get("/v1/quant/market/morning_score", q, 20000)
        .then(function (d) {
          if (!resultBox || !resultBox.parentNode) return;
          resultBox.innerHTML = "";
          renderShortTermBody(resultBox, d);
        })
        .catch(function (e) {
          if (!resultBox || !resultBox.parentNode) return;
          resultBox.innerHTML = '<div class="empty">短线评分加载失败: ' + esc(e.message) + "</div>";
        });
    }
    doLoad();
    // 盘中每 60s 刷新（激活守卫：仅采集编排面板·短线评分 tab 激活时刷新）
    shortScoreTimer = setInterval(function () {
      if (window.LAAP.app && window.LAAP.app.current && window.LAAP.app.current() !== "orchestration") return;
      if (activeTab !== "morning") return;
      doLoad();
    }, 60000);
  }

  function renderShortTermBody(body, data) {
    var headerEl = ui.el("div");
    headerEl.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;";
    var info = ui.el("span", "dim", "开盘前短线评分（动量+量能+均线，实时价驱动，每60s刷新）");
    var meta = ui.el("span", "dim");
    if (data.ok) {
      var ts = data.ts ? new Date(data.ts * 1000) : null;
      meta.textContent = ts ? "更新于 " + ts.getHours() + ":" + String(ts.getMinutes()).padStart(2,"0")
                           : "" + (data.total || 0) + " 只";
    } else {
      meta.textContent = "错误：" + (data.error || "未知");
    }
    headerEl.appendChild(info);
    headerEl.appendChild(meta);
    body.appendChild(headerEl);

    if (!data.ok || !data.top || !data.top.length) {
      body.appendChild(ui.el("div", "empty", data.error || "暂无评分数据，请稍后重试"));
      return;
    }

    var p = ui.el("div", "panel");
    p.appendChild(head("短线评分 Top " + data.top.length, "评分 = 动量×1.2 + 量能×2.0 + 均线多头+5 + 近新高+3"));
    var b = ui.el("div", "panel-body");
    var rows = data.top.map(function (s) {
      var badge = s.score >= 10 ? '<span class="chip" style="background:#16a34a;color:#fff">强势</span>'
                : s.score >= 6  ? '<span class="chip blue">关注</span>'
                : '<span class="chip gray">' + s.score + '分</span>';
      return {
        rank:   '-',
        code:   s.code,
        name:   s.name || s.code,
        price:  s.price,
        pct:    s.pct,
        ret5:   s.ret5,
        vol:    s.vol_ratio,
        ma:     s.ma_bull ? '✓' : '✗',
        dist:   s.dist_hi,
        badge:  badge,
      };
    });
    var cols = [
      { label: "标的", render: function (r) { return esc(r.code) + (r.name ? " <span class='chip'>" + esc(r.name) + "</span>" : ""); } },
      { key: "price", label: "现价" },
      { key: "pct",   label: "涨跌%",  render: function (r) {
          var v = Number(r.pct) || 0;
          return '<span class="' + (v >= 0 ? "green" : "red") + '">' + v.toFixed(2) + "%</span>";
        }},
      { key: "ret5",  label: "5日动量", render: function (r) {
          var v = Number(r.ret5) || 0;
          return '<span class="' + (v >= 0 ? "green" : "red") + '">' + (v >= 0 ? "+" : "") + v.toFixed(1) + "%</span>";
        }},
      { key: "vol",   label: "量比", render: function (r) {
          var v = Number(r.vol) || 0;
          return v > 1.5 ? '<span class="chip yellow">' + v.toFixed(1) + "</span>" : String(v.toFixed(1));
        }},
      { key: "ma",    label: "均线多头", render: function (r) {
          return r.ma === '✓' ? '<span class="chip">✓</span>' : '<span class="chip gray">✗</span>';
        }},
      { key: "dist",  label: "距高点%" },
      { key: "badge", label: "强度", render: function (r) { return r.badge; } },
    ];
    // 分页：每页 15 条（翻页只重绘表格+分页条，不动外层）
    var totalPages = Math.max(1, Math.ceil(rows.length / MORNING_PAGE_SIZE));
    if (morningPage > totalPages) morningPage = totalPages;
    var tblBox = ui.el("div");
    var pagerBox = ui.el("div");
    b.appendChild(tblBox);
    b.appendChild(pagerBox);
    function drawTable() {
      var start = (morningPage - 1) * MORNING_PAGE_SIZE;
      tblBox.innerHTML = "";
      ui.renderTable(tblBox, cols, rows.slice(start, start + MORNING_PAGE_SIZE));
      pagerBox.innerHTML = "";
      renderShortPager(pagerBox, morningPage, totalPages, rows.length, function (pg) {
        morningPage = pg;
        drawTable();
      });
    }
    drawTable();
    p.appendChild(b);
    body.appendChild(p);

    // 失败标的提示
    if (data.failed && data.failed.length) {
      var hint = ui.el("div", "dim");
      hint.textContent = "跳过（K线不足12日或行情缺失）： " + data.failed.join(", ");
      body.appendChild(hint);
    }
  }

  // ── 脚本编排（安全基座：脚本管理 + SQL 工作台 + M4 审批）──
  var scriptMode = "list";     // list | edit
  var scriptEditingId = null;
  var uscIsAdmin = true;       // 当前用户是否 admin（脚本列表接口回填；控制编辑/管理/工作台可见性）

  function renderScripts(box) {
    box.innerHTML = "";
    if (scriptMode === "edit") {
      // 普通用户不可进入编辑器（fail-closed：即便 URL/状态残留也拦截）
      if (!uscIsAdmin) { scriptMode = "list"; ui.toast("仅 admin 可编辑脚本", "warn"); }
      else { renderScriptEditor(box); return; }
    }
    renderScriptsList(box);
  }

  function renderScriptsList(box) {
    box.innerHTML = "";
    var mPanel = ui.el("div", "panel");
    mPanel.appendChild(head("用户采集脚本（沙箱执行 · DB 网关统一取数 · 登录用户可运行 · 仅 admin 可编辑）"));
    var mb = ui.el("div", "panel-body");
    var bar = ui.el("div");
    bar.id = "usc-script-toolbar";
    bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;";
    var newBtn = ui.el("button", "btn primary", "+ 新建脚本");
    var importBtn = ui.el("button", "btn", "⇣ 从 Hermes 目录导入");
    var hint = ui.el("span", "dim", "脚本保存于 scripts/user_collect/ · Hermes agent 生成脚本落盘后点导入 · ctx.db 只读直通 · 写操作进审批");
    newBtn.addEventListener("click", function () { scriptMode = "edit"; scriptEditingId = null; renderScripts(box); });
    importBtn.addEventListener("click", function () {
      importBtn.disabled = true; importBtn.textContent = "导入中…";
      api.post("/v1/quant/orchestration/scripts/import", {}, 30000)
        .then(function (r) {
          var n1 = (r.imported || []).length, n2 = (r.updated || []).length;
          var msg = "导入 " + n1 + " 个 · 更新 " + n2 + " 个";
          if ((r.errors || []).length) msg += " · 错误 " + r.errors.length;
          ui.toast("Hermes 脚本: " + msg);
          loadScriptsList(listBox, box);
        })
        .catch(function (e) { ui.toast("导入失败: " + e.message, "err"); })
        .finally(function () { importBtn.disabled = false; importBtn.textContent = "⇣ 从 Hermes 目录导入"; });
    });
    bar.appendChild(newBtn); bar.appendChild(importBtn); bar.appendChild(hint);
    mb.appendChild(bar);
    var listBox = ui.el("div");
    listBox.id = "usc-script-list";
    listBox.innerHTML = '<div class="empty">加载中…</div>';
    mb.appendChild(listBox);
    var runLog = ui.el("div");
    runLog.id = "usc-run-log";
    runLog.style.cssText = "margin-top:8px;font-size:11px;color:var(--dim);font-family:var(--mono);";
    mb.appendChild(runLog);
    mPanel.appendChild(mb);
    box.appendChild(mPanel);

    var sqlPanel = ui.el("div", "panel");
    sqlPanel.id = "usc-sql-panel";
    sqlPanel.appendChild(head("数据库资源网关（查表/字段 · 执行 SQL · 只读直通 · 写需审批）"));
    var sb = ui.el("div", "panel-body");
    sqlPanel.appendChild(sb);
    box.appendChild(sqlPanel);
    renderSqlWorkbench(sb);

    loadScriptsList(listBox, box);
  }

  function loadScriptsList(listBox, box) {
    api.get("/v1/quant/orchestration/scripts").then(function (d) {
      uscIsAdmin = d.is_admin !== false;
      // 普通用户：隐藏新建/导入工具栏按钮 + SQL 工作台（后端同样 403，前端不展示噪音）
      if (!uscIsAdmin) {
        var tb = document.getElementById("usc-script-toolbar");
        if (tb) {
          var btns = tb.querySelectorAll("button");
          for (var bi = 0; bi < btns.length; bi++) btns[bi].style.display = "none";
        }
        var sp = document.getElementById("usc-sql-panel");
        if (sp) sp.style.display = "none";
      }
      var items = d.items || [];
      listBox.innerHTML = "";
      if (!items.length) { listBox.innerHTML = '<div class="empty">暂无脚本' + (uscIsAdmin ? '——点击「+ 新建脚本」' : '（请联系管理员创建）') + '</div>'; return; }
      var cols = [
        { key: "name", label: "名称" },
        { key: "description", label: "描述", render: function (r) { return esc(String(r.description || "").slice(0, 40)); } },
        { key: "status", label: "状态", render: function (r) { return '<span class="chip blue">' + esc(r.status) + "</span>"; } },
        { key: "last_run_status", label: "最近运行", render: function (r) {
          if (!r.last_run_status) return '<span class="dim">-</span>';
          var m = { ok: ["成功", "green"], error: ["失败", "red"], timeout: ["超时", "warn"], running: ["运行中", "blue"] };
          var x = m[r.last_run_status] || [r.last_run_status, "dim"];
          return '<span class="chip ' + x[1] + '">' + esc(x[0]) + "</span>";
        } },
        { key: "_op", label: "操作", noSort: true, render: function (r) {
          var b = '<button class="btn" data-act="run" data-id="' + esc(r.id) + '">运行</button>';
          if (uscIsAdmin) {
            b += ' <button class="btn" data-act="edit" data-id="' + esc(r.id) + '">编辑</button>' +
                 ' <button class="btn" data-act="del" data-id="' + esc(r.id) + '">删除</button>';
          }
          return b;
        } },
      ];
      ui.renderTable(listBox, cols, items);
      listBox.querySelectorAll("button[data-act]").forEach(function (b) {
        b.addEventListener("click", function () {
          var act = b.dataset.act, id = b.dataset.id;
          if (act === "run") runScriptNow(id, listBox, box);
          else if (act === "edit") { scriptMode = "edit"; scriptEditingId = id; renderScripts(box); }
          else if (act === "del") deleteScript(id, listBox, box);
        });
      });
    }).catch(function (e) { listBox.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + "</div>"; });
  }

  function runScriptNow(id, listBox, box) {
    var log = box.querySelector("#usc-run-log");
    if (log) log.innerHTML = "运行中…";
    api.post("/v1/quant/orchestration/scripts/" + encodeURIComponent(id) + "/run", { timeout: 20 }, 30000)
      .then(function (r) {
        var msg = r.status === "ok" ? '<span class="chip green">完成</span>' :
                  r.status === "timeout" ? '<span class="chip warn">超时</span>' :
                  '<span class="chip red">失败</span>';
        if (!log) { loadScriptsList(listBox, box); return; }
        log.innerHTML = "";
        // 状态行 + 普通输出（文本）
        var line = ui.el("div");
        line.innerHTML = msg;
        var raw = stripOutputMarks(r.output || r.error || "");
        if (raw) {
          line.appendChild(ui.el("span", "mono dim", " " + esc(String(raw).slice(0, 600))));
        }
        if (r.outputs && !r.outputs.ok && r.status === "ok") {
          line.appendChild(ui.el("span", "chip yellow", " 输出被拒: " + esc(r.outputs.reason || "")));
        }
        log.appendChild(line);
        // 结构化输出：UI 编排展示（数组->表格 / 对象->键值行 / 嵌套->美化）
        if (r.outputs && r.outputs.ok) {
          var head = ui.el("div", "dim", "📊 结构化输出");
          head.style.cssText = "margin-top:8px;font-size:11px;";
          log.appendChild(head);
          var outBox = ui.el("div");
          outBox.id = "usc-run-output";
          outBox.style.cssText = "margin-top:4px;";
          log.appendChild(outBox);
          renderJsonOutput(outBox, r.outputs.output);
        }
        loadScriptsList(listBox, box);
      })
      .catch(function (e) { if (log) log.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); });
  }

  // ── 结构化输出 UI 编排：数组->可排序表格 / 对象->标量键值行 + 嵌套对象数组->子表格小节 ──
  var jsonSort = { key: "", dir: 1 };   // 表格排序状态（列名 / 1升 -1降）

  // 过滤 stdout 中的内部协议标记行（__OUTPUT__ 已单独渲染为结构化面板；__OK__/__ERR__ 为执行标记）
  function stripOutputMarks(raw) {
    return String(raw || "").split("\n")
      .filter(function (l) {
        return l.indexOf("__OUTPUT__") !== 0 && l.indexOf("__OK__") !== 0 && l.indexOf("__ERR__") !== 0;
      })
      .join("\n").trim();
  }

  // 百分比键判定：pct/rate/ratio/return/change/gain/drawdown 且值 0~1 -> ×100%
  var PCT_KEY_RE = /(pct|rate|ratio|return|change|gain|drawdown|win|loss|neg)/i;
  function fmtCell(key, v) {
    if (v === null || v === undefined) return '<span class="dim">-</span>';
    if (typeof v === "number") {
      if (PCT_KEY_RE.test(key) && v >= -1 && v <= 1) {
        var p = v * 100;
        var cls = p > 0 ? "up" : p < 0 ? "down" : "dim";
        return '<span class="' + cls + '">' + (p > 0 ? "+" : "") + p.toFixed(2) + "%</span>";
      }
      var c2 = v > 0 ? "up" : v < 0 ? "down" : "dim";
      return '<span class="' + c2 + ' mono">' + v + "</span>";
    }
    if (typeof v === "object") return '<span class="mono dim">' + esc(JSON.stringify(v)) + "</span>";
    return esc(String(v));
  }

  function renderArrayTable(box, output) {
    box.innerHTML = "";
    // 工具栏：导出 CSV
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap;";
    var info = ui.el("span", "dim", "共 " + output.length + " 行 · 点击列头排序 · 值着色(红涨绿跌, 百分比键自动×100%)");
    info.style.cssText = "font-size:11px;";
    var csvBtn = ui.el("button", "btn", "⇩ 导出 CSV");
    csvBtn.style.cssText = "font-size:11px;padding:2px 8px;";
    csvBtn.addEventListener("click", function () { exportCsv(output, box.dataset.jsonKeys || ""); });
    bar.appendChild(info);
    bar.appendChild(csvBtn);
    box.appendChild(bar);

    var keys = {};
    output.forEach(function (x) { Object.keys(x).forEach(function (k) { keys[k] = true; }); });
    var keyList = Object.keys(keys);
    box.dataset.jsonKeys = keyList.join(",");

    // 复用 ui.renderTable：table-wrap 样式 + 内置列头排序（▲▼）+ 斑马纹，与全站一致
    var cols = keyList.map(function (k) {
      return {
        key: k,
        label: k,
        sortable: true,
        render: function (r) { return fmtCell(k, r[k]); },
      };
    });
    var tblWrap = ui.el("div");
    box.appendChild(tblWrap);

    function draw() {
      var rows = output.slice();
      if (jsonSort.key) {
        rows.sort(function (a, b) {
          var va = a[jsonSort.key], vb = b[jsonSort.key];
          if (typeof va === "number" && typeof vb === "number") return (va - vb) * jsonSort.dir;
          return String(va == null ? "" : va).localeCompare(String(vb == null ? "" : vb), "zh") * jsonSort.dir;
        });
      }
      ui.renderTable(tblWrap, cols, rows, {
        sortable: true,
        sortKey: jsonSort.key,
        sortDir: jsonSort.dir === 1 ? "asc" : "desc",
        onSort: function (key, dir) {
          jsonSort.key = key;
          jsonSort.dir = dir === "asc" ? 1 : -1;
          draw();
        },
      });
    }
    draw();
  }

  function exportCsv(output, keysStr) {
    try {
      var keys = keysStr ? keysStr.split(",") : [];
      if (!keys.length) { ui.toast("无可导出数据", "warn"); return; }
      var lines = [keys.join(",")];
      output.forEach(function (row) {
        lines.push(keys.map(function (k) {
          var v = row[k];
          if (v === null || v === undefined) return "";
          if (typeof v === "object") return JSON.stringify(v).replace(/"/g, '""');
          return String(v).replace(/"/g, '""');
        }).join(","));
      });
      var blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "script_output_" + new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-") + ".csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
      ui.toast("已导出 CSV");
    } catch (e) { ui.toast("导出失败: " + e.message, "err"); }
  }

  function renderJsonOutput(box, output) {
    if (output === null || output === undefined) { box.innerHTML = '<div class="empty">无输出</div>'; return; }
    // 数组且元素为对象 -> 可排序表格 + CSV 导出
    if (Array.isArray(output) && output.length &&
        output.every(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) {
      renderArrayTable(box, output);
      return;
    }
    // 对象 -> 标量键值行 + 嵌套数组/对象渲染为小节（不再裸 JSON 展示）
    if (!Array.isArray(output) && typeof output === "object") {
      renderObjectOutput(box, output, 0);
      return;
    }
    // 标量/空数组 -> 直接文本
    if (typeof output === "string") { box.textContent = output; return; }
    box.textContent = JSON.stringify(output);
  }

  // 对象输出编排：标量 -> 键值行；对象数组 -> 📊 子表格小节（复用 renderArrayTable：可排序+CSV）；嵌套对象 -> 递归小节（限深防爆炸）
  function renderObjectOutput(box, output, depth) {
    var scalarHtml = "";
    var sections = [];
    Object.keys(output).forEach(function (k) {
      var v = output[k];
      if (Array.isArray(v) && v.length &&
          v.every(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) {
        sections.push({ k: k, v: v, kind: "array" });
      } else if (v !== null && typeof v === "object" && depth < 3) {
        sections.push({ k: k, v: v, kind: "object" });
      } else {
        var disp;
        if (v !== null && typeof v === "object") {
          disp = '<span class="mono dim">' + esc(JSON.stringify(v)) + "</span>";
        } else {
          disp = fmtCell(k, v);
        }
        scalarHtml += '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449;font-size:12px;gap:12px;">' +
          '<span class="dim">' + esc(k) + "</span>" +
          '<span style="text-align:right;">' + disp + "</span></div>";
      }
    });
    if (scalarHtml) {
      var wrap = ui.el("div");
      wrap.innerHTML = scalarHtml;
      box.appendChild(wrap);
    }
    sections.forEach(function (sec) {
      var head = ui.el("div", "dim");
      head.style.cssText = "margin-top:10px;font-size:11px;";
      var label = sec.kind === "array" ? "📊 " : "▸ ";
      var extra = sec.kind === "array" ? " · 共 " + sec.v.length + " 行" : "";
      head.innerHTML = label + esc(sec.k) + extra;
      box.appendChild(head);
      var sub = ui.el("div");
      sub.style.cssText = "margin-top:4px;";
      box.appendChild(sub);
      if (sec.kind === "array") renderArrayTable(sub, sec.v);
      else renderObjectOutput(sub, sec.v, depth + 1);
    });
    if (!scalarHtml && !sections.length) box.innerHTML = '<div class="empty">空对象</div>';
  }

  function deleteScript(id, listBox, box) {
    if (!window.confirm("确认删除脚本？")) return;
    api.del("/v1/quant/orchestration/scripts/" + encodeURIComponent(id))
      .then(function () { ui.toast("已删除"); loadScriptsList(listBox, box); })
      .catch(function (e) { ui.toast("删除失败: " + e.message, "err"); });
  }

  function renderScriptEditor(box) {
    box.innerHTML = "";
    var panel = ui.el("div", "panel");
    panel.appendChild(head(scriptEditingId ? "编辑脚本" : "新建脚本"));
    var fb = ui.el("div", "panel-body");
    fb.style.cssText = "display:flex;flex-direction:column;gap:6px;";
    var nameInput = ui.el("input", "input"); nameInput.id = "usc-name"; nameInput.placeholder = "脚本名称（必填）";
    var descRow = ui.el("div");
    descRow.style.cssText = "display:flex;gap:8px;align-items:center;";
    var descInput = ui.el("input", "input"); descInput.id = "usc-desc"; descInput.placeholder = "功能描述（要实现的采集/分析功能，AI 生成用）";
    descInput.style.flex = "1";
    var genBtn = ui.el("button", "btn", "✨ AI 生成源码");
    genBtn.id = "usc-gen";
    genBtn.addEventListener("click", function () {
      var name = nameInput.value.trim() || "未命名脚本";
      var desc = descInput.value.trim();
      if (!desc) { ui.toast("请先在描述中写明要实现的功能", "warn"); return; }
      genBtn.disabled = true; genBtn.textContent = "生成中…";
      out.innerHTML = "LLM 生成中（读 skills.md 规范，约 10-60s）…";
      api.post("/v1/quant/orchestration/scripts/generate",
        { name: name, description: desc }, 90000)
        .then(function (r) {
          codeInput.value = r.code || "";
          var pre = r.precheck || {};
          if (pre.ok) {
            out.innerHTML = '<span class="chip green">已生成</span> 源码已填入，请确认后保存';
          } else {
            out.innerHTML = '<span class="chip yellow">已生成但预检不通过</span> ' +
              esc((pre.kind || "") + ": " + (pre.reason || "")) +
              " —— 请修正（沙箱禁 import，白名单模块已注入）或调整描述重新生成";
          }
        })
        .catch(function (e) { out.innerHTML = '<span class="chip red">生成失败</span> ' + esc(e.message); })
        .finally(function () { genBtn.disabled = false; genBtn.textContent = "✨ AI 生成源码"; });
    });
    descRow.appendChild(descInput);
    descRow.appendChild(genBtn);
    var codeInput = ui.el("textarea", "input"); codeInput.id = "usc-code";
    codeInput.placeholder = "# Python 采集/分析脚本（沙箱）\n# ctx.db.query(\"SELECT * FROM trades LIMIT 5\")  只读直通\n# ctx.tables() / ctx.columns(\"trades\")            元数据\n# ctx.db.submit_write(...)                         写操作进审批\nprint(\"hello laap\")\n";
    codeInput.style.cssText = "width:100%;box-sizing:border-box;font-family:var(--mono);min-height:260px;resize:vertical;";
    if (scriptEditingId) {
      api.get("/v1/quant/orchestration/scripts/" + encodeURIComponent(scriptEditingId)).then(function (s) {
        nameInput.value = s.name || ""; descInput.value = s.description || ""; codeInput.value = s.code || "";
      }).catch(function (e) { ui.toast("加载脚本失败: " + e.message, "err"); });
    }
    var ops = ui.el("div");
    ops.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:4px;";
    var saveBtn = ui.el("button", "btn primary", "保存");
    var backBtn = ui.el("button", "btn", "返回列表");
    var runBtn = ui.el("button", "btn", "运行当前脚本");
    var out = ui.el("div");
    out.style.cssText = "width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
    saveBtn.addEventListener("click", function () {
      var name = nameInput.value.trim();
      if (!name) { ui.toast("请填写名称", "warn"); return; }
      var body = { name: name, description: descInput.value, code: codeInput.value };
      var p = scriptEditingId
        ? api.put("/v1/quant/orchestration/scripts/" + encodeURIComponent(scriptEditingId), body, 20000)
        : api.post("/v1/quant/orchestration/scripts", body, 20000);
      p.then(function () { ui.toast("已保存"); scriptMode = "list"; renderScripts(box); })
       .catch(function (e) { out.innerHTML = '<span class="chip red">保存失败</span> ' + esc(e.message); });
    });
    backBtn.addEventListener("click", function () { scriptMode = "list"; renderScripts(box); });
    runBtn.addEventListener("click", function () {
      if (!scriptEditingId) { ui.toast("请先保存脚本再运行", "warn"); return; }
      out.innerHTML = "运行中…";
      api.post("/v1/quant/orchestration/scripts/" + encodeURIComponent(scriptEditingId) + "/run", { timeout: 20 }, 30000)
        .then(function (r) {
          out.innerHTML = "";
          var line = ui.el("div");
          line.innerHTML = '<span class="chip ' + (r.status === "ok" ? "green" : r.status === "timeout" ? "warn" : "red") + '">' +
            esc(r.status) + "</span> " + esc(String(stripOutputMarks(r.output || r.error || "")).slice(0, 500));
          out.appendChild(line);
          if (r.outputs && r.outputs.ok) {
            var outBox = ui.el("div");
            outBox.style.cssText = "margin-top:6px;";
            out.appendChild(outBox);
            renderJsonOutput(outBox, r.outputs.output);
          } else if (r.outputs && !r.outputs.ok && r.status === "ok") {
            out.appendChild(ui.el("div", "chip yellow", "输出被拒: " + esc(r.outputs.reason || "")));
          }
        })
        .catch(function (e) { out.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); });
    });
    ops.appendChild(saveBtn); ops.appendChild(backBtn); ops.appendChild(runBtn);
    fb.appendChild(ui.el("div", "dim", "脚本名称")); fb.appendChild(nameInput);
    fb.appendChild(ui.el("div", "dim", "功能描述（AI 生成源码用，也可留空手动编写）")); fb.appendChild(descRow);
    fb.appendChild(ui.el("div", "dim", "Python 源码（沙箱：ctx.db 统一取数 · 仅 admin 可写 · 保存于 scripts/user_collect/）"));
    fb.appendChild(codeInput);
    fb.appendChild(ops); fb.appendChild(out);
    panel.appendChild(fb);
    box.appendChild(panel);
  }

  // ── SQL 工作台 ──
  function renderSqlWorkbench(sb) {
    var row = ui.el("div");
    row.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
    var dbSel = ui.el("select", "input");
    dbSel.id = "usc-db";
    [["trading", "laap_trading（账本/信号/记忆）"], ["kline", "laap_kline（K线）"]].forEach(function (p) {
      var o = ui.el("option", null, p[1]); o.value = p[0]; dbSel.appendChild(o);
    });
    dbSel.style.width = "240px";
    var refreshBtn = ui.el("button", "btn", "刷新表");
    row.appendChild(ui.el("span", "dim", "数据库:")); row.appendChild(dbSel); row.appendChild(refreshBtn);
    sb.appendChild(row);

    var tablesBox = ui.el("div");
    tablesBox.id = "usc-tables";
    tablesBox.style.cssText = "margin-top:8px;";
    sb.appendChild(tablesBox);
    var colsBox = ui.el("div");
    colsBox.id = "usc-cols";
    colsBox.style.cssText = "margin-top:6px;font-size:11px;color:var(--dim);";
    sb.appendChild(colsBox);

    var sqlInput = ui.el("textarea", "input");
    sqlInput.id = "usc-sql";
    sqlInput.placeholder = "SELECT * FROM trades LIMIT 10   （只读直通；写语句将进入 M4 审批队列）";
    sqlInput.style.cssText = "width:100%;box-sizing:border-box;font-family:var(--mono);min-height:70px;resize:vertical;margin-top:8px;";
    sb.appendChild(sqlInput);

    var exeRow = ui.el("div");
    exeRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:6px;";
    var exeBtn = ui.el("button", "btn primary", "执行 SQL");
    exeRow.appendChild(exeBtn);
    sb.appendChild(exeRow);
    var sqlOut = ui.el("div");
    sqlOut.id = "usc-sql-out";
    sqlOut.style.cssText = "width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);margin-top:6px;";
    sb.appendChild(sqlOut);

    var apprPanel = ui.el("div", "panel");
    apprPanel.appendChild(head("M4 写操作审批队列"));
    var apprBody = ui.el("div", "panel-body");
    apprBody.id = "usc-approvals";
    apprBody.innerHTML = '<div class="empty">加载中…</div>';
    apprPanel.appendChild(apprBody);
    sb.appendChild(apprPanel);

    function loadTables() {
      tablesBox.innerHTML = '<div class="empty">加载中…</div>';
      api.get("/v1/quant/orchestration/db/tables", { db: dbSel.value }).then(function (d) {
        tablesBox.innerHTML = "";
        var ts = d.tables || [];
        if (!ts.length) { tablesBox.innerHTML = '<div class="empty">无表</div>'; return; }
        ts.forEach(function (t) {
          var chip = ui.el("span", "chip", t);
          chip.style.cssText = "cursor:pointer;margin:2px 4px 2px 0;";
          chip.addEventListener("click", function () { loadCols(t); });
          tablesBox.appendChild(chip);
        });
      }).catch(function (e) { tablesBox.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function loadCols(t) {
      colsBox.innerHTML = "字段(" + t + "): 加载中…";
      api.get("/v1/quant/orchestration/db/tables/" + encodeURIComponent(t) + "/columns", { db: dbSel.value })
        .then(function (d) {
          colsBox.innerHTML = "";
          colsBox.appendChild(ui.el("span", "dim", "字段(" + t + "): "));
          (d.columns || []).forEach(function (c) {
            colsBox.appendChild(ui.el("span", "chip", esc(c.name) + ":" + esc(c.type || "?")));
          });
        }).catch(function (e) { colsBox.innerHTML = "字段加载失败: " + esc(e.message); });
    }
    function loadApprovals() {
      api.get("/v1/quant/orchestration/db/approvals", { status: "pending" }).then(function (d) {
        var items = d.items || [];
        apprBody.innerHTML = "";
        if (!items.length) { apprBody.innerHTML = '<div class="empty">无待审批写操作</div>'; return; }
        items.forEach(function (a) {
          var line = ui.el("div");
          line.style.cssText = "display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid #273449;flex-wrap:wrap;";
          line.appendChild(ui.el("span", "mono dim", esc(String(a.sql || "").slice(0, 80))));
          line.appendChild(ui.el("span", "dim", "db=" + esc(a.db_name || "trading")));
          var ok = ui.el("button", "btn", "批准");
          var no = ui.el("button", "btn", "拒绝");
          ok.addEventListener("click", function () { decideApproval(a.id, "approve"); });
          no.addEventListener("click", function () { decideApproval(a.id, "reject"); });
          line.appendChild(ok); line.appendChild(no);
          apprBody.appendChild(line);
        });
      }).catch(function (e) { apprBody.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function decideApproval(id, act) {
      api.post("/v1/quant/orchestration/db/approvals/" + encodeURIComponent(id) + "/" + act, {}, 30000)
        .then(function (r) { ui.toast("审批: " + (r.status || act)); loadApprovals(); })
        .catch(function (e) { ui.toast("审批失败: " + e.message, "err"); });
    }
    function renderSqlResult(r) {
      sqlOut.innerHTML = "";
      var info = ui.el("div", "dim", "返回 " + r.count + " 行" + (r.truncated ? "（已截断，上限 1000）" : "") + " · db=" + esc(r.db));
      sqlOut.appendChild(info);
      if (!r.columns || !r.columns.length) return;
      var tb = ui.el("div");
      tb.id = "usc-sql-table";
      sqlOut.appendChild(tb);
      ui.renderTable(tb, r.columns.map(function (c) { return { key: c, label: c }; }), r.rows.map(function (row) {
        var obj = {};
        r.columns.forEach(function (c, j) { obj[c] = row[j]; });
        return obj;
      }));
    }
    refreshBtn.addEventListener("click", loadTables);
    dbSel.addEventListener("change", loadTables);
    exeBtn.addEventListener("click", function () {
      var sql = sqlInput.value.trim();
      if (!sql) { ui.toast("请输入 SQL", "warn"); return; }
      sqlOut.innerHTML = "执行中…";
      api.post("/v1/quant/orchestration/db/exec", { sql: sql, db: dbSel.value }, 30000)
        .then(function (r) {
          if (r.mode === "readonly") { renderSqlResult(r); }
          else if (r.status === "pending") {
            sqlOut.innerHTML = '<span class="chip yellow">写操作已进审批队列</span> 审批号 ' + esc(r.approval_id || "");
            loadApprovals();
          } else { sqlOut.innerHTML = esc(JSON.stringify(r).slice(0, 300)); }
        })
        .catch(function (e) { sqlOut.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); });
    });
    loadTables();
    loadApprovals();
  }

  // ── 工具函数 ─────────────────────────────────────────────────
  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  // ── 注册面板 ─────────────────────────────────────────────────
  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.orchestration = window.LAAP.panels.orchestration || {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

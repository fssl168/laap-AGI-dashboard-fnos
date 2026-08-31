/* LAAP 量化控制台 — panels/settings.js
 * M8 系统设置：三级页签 ①系统控制 ②参数设置 ③个人中心
 * 第一批（P0-P1）实现 ①系统控制完整；②③占位（P2-P5 完善）
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;
  var currentRoot = null;    // 最近一次挂载的根容器，供 WS 激活守卫判断
  var lastConfigReload = 0;  // config.updated 去抖时间戳（ms）

  function esc(s) { return ui.esc(s); }

  function render(root) {
    currentRoot = root;
    root.innerHTML = "";

    // 三级页签（控制/参数/数据源/采集编排/用户管理/个人中心）
    var tabs = ui.el("div");
    tabs.style.cssText = "display:flex;gap:6px;margin-bottom:12px;";
    // 三级页签（控制/参数/数据源/场景订阅/错误巡检/绩效退化/日终历史/用户管理/个人中心）
    var tabs = ui.el("div");
    tabs.style.cssText = "display:flex;gap:6px;margin-bottom:12px;";
    ["control", "params", "datasource", "scenarios", "errors", "performance", "daily", "users", "profile"].forEach(function (key, i) {
      var label = ["系统控制", "参数设置", "数据源", "场景订阅", "错误巡检", "绩效退化", "日终历史", "用户管理", "个人中心"][i];
      var b = ui.el("button", "btn" + (i === 0 ? " primary" : ""), label);
      b.dataset.tab = key;
      b.addEventListener("click", function () { switchTab(root, key); });
      tabs.appendChild(b);
    });
    ui.tabScroll(tabs);
    root.appendChild(tabs);

    // 三个页签容器
    var body = ui.el("div");
    body.id = "settings-body";
    root.appendChild(body);

    switchTab(root, "control");
  }

  function switchTab(root, key) {
    activeTab = key;
    var btns = root.querySelectorAll("[data-tab]");
    btns.forEach(function (b) {
      b.classList.toggle("primary", b.dataset.tab === key);
    });
    var body = root.querySelector("#settings-body");
    body.innerHTML = "";
    if (key === "control") renderControl(body);
    else if (key === "params") renderParams(body);
    else if (key === "datasource") renderDatasource(body);
    else if (key === "scenarios") renderScenarios(body);
    else if (key === "errors") renderErrors(body);
    else if (key === "performance") renderPerformance(body);
    else if (key === "daily") renderDaily(body);
    else if (key === "users") renderUsers(body);
    else renderProfile(body);
  }

  // ── ① 系统控制 ─────────────────────────────────────
  function renderControl(body) {
    // 顶部状态卡：后端/事件驱动/调度器（3）+ 事件编排器/日终调度器/新闻Worker/K线存储（4）
    // 宽度与其他页面卡片一致（.cards auto-fill 自适应，不再强制 7 列挤窄）
    var cards = ui.el("div", "cards orch-stats");
    body.appendChild(cards);
    loadStatusCards(cards);
    renderOrchStats(cards);

    // 手动触发日终闭环
    var opPanel = ui.el("div", "panel");
    opPanel.appendChild(head("操作"));
    var opBody = ui.el("div", "panel-body");
    opBody.style.display = "flex"; opBody.style.gap = "8px"; opBody.style.alignItems = "center";
    var symbolsInput = ui.el("input", "input");
    symbolsInput.placeholder = "标的列表(逗号分隔，留空用默认自选)";
    symbolsInput.style.flex = "1";
    var runBtn = ui.el("button", "btn primary", "触发日终闭环");
    var resultBox = ui.el("div");
    resultBox.style.cssText = "margin-top:8px;font-family:var(--mono);font-size:11px;color:var(--dim)";
    runBtn.addEventListener("click", function () {
      runBtn.disabled = true; runBtn.textContent = "运行中…";
      var body_ = { symbols: symbolsInput.value ? symbolsInput.value.split(",").map(function (s) { return s.trim(); }) : undefined };
      api.post("/v1/quant/daily_cycle", body_, 60000).then(function (r) {
        resultBox.innerHTML = '<span class="chip">完成</span> ' + esc(JSON.stringify(r).slice(0, 300));
      }).catch(function (e) {
        resultBox.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message);
      }).finally(function () { runBtn.disabled = false; runBtn.textContent = "触发日终闭环"; });
    });
    opBody.appendChild(symbolsInput);
    opBody.appendChild(runBtn);
    opPanel.appendChild(opBody);
    opPanel.appendChild(resultBox);
    body.appendChild(opPanel);

    // 事件驱动/WS 桥明细
    var detailPanel = ui.el("div", "panel");
    detailPanel.appendChild(head("事件驱动 · WS 桥"));
    var detailBody = ui.el("div", "panel-body");
    detailBody.id = "settings-events";
    detailBody.innerHTML = '<div class="empty">加载中…</div>';
    detailPanel.appendChild(detailBody);
    body.appendChild(detailPanel);
    loadEventsDetail(detailBody);

    // 编排最近故障（采集编排公共项并入，保留在页面末尾）
    renderOrchFaults(body);
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function loadStatusCards(cards) {
    cards.innerHTML = "";
    cards.appendChild(ui.metricCard("后端", "…", { sub: "11546" }));
    cards.appendChild(ui.metricCard("事件驱动", "…", { sub: "LAAP_EVENT_DRIVEN=1 才启用" }));
    cards.appendChild(ui.metricCard("调度器", "…", { sub: "LAAP_QUANT_DAILY=1 才启用" }));

    api.get("/health", null, 5000).then(function (d) {
      cards.children[0].querySelector(".value").textContent = d.status === "ok" ? "ON" : "OFF";
      cards.children[0].querySelector(".value").className = "value " + (d.status === "ok" ? "up" : "down");
    }).catch(function () {
      cards.children[0].querySelector(".value").textContent = "不可达";
      cards.children[0].querySelector(".value").className = "value down";
    });

    api.get("/v1/quant/events/status").then(function (es) {
      cards.children[1].querySelector(".value").textContent = es.running ? "ON" : "OFF";
      cards.children[1].querySelector(".value").className = "value " + (es.running ? "up" : "down");
      cards.children[1].querySelector(".sub").textContent = es.hint || (es.running ? "运行中" : "未启用");
      // 缓存日终闭环触发时刻，供「调度器」卡 sub 展示（事件驱动接管语义）
      if (es.schedule && es.schedule.daily_cycle_time) {
        window.LAAP.__dailyCycleTime = es.schedule.daily_cycle_time;
        // 若调度器卡已判定为「停」，用真实时间回填 sub（两个请求并发，避免显示陈旧默认值）
        var sv = cards.children[2] && cards.children[2].querySelector(".value");
        if (sv && sv.textContent === "停") {
          cards.children[2].querySelector(".sub").textContent =
            "已由事件驱动层接管（" + es.schedule.daily_cycle_time + "）";
        }
      }
    }).catch(function (e) {
      cards.children[1].querySelector(".value").textContent = "?";
      var s = cards.children[1].querySelector(".sub");
      if (s) s.textContent = (e && e.message) || String(e);
    });

    api.get("/v1/quant/scheduler/stats").then(function (s) {
      cards.children[2].querySelector(".value").textContent = s.running ? "运行中" : "停";
      cards.children[2].querySelector(".value").className = "value " + (s.running ? "up" : "down");
      if (s.running) {
        cards.children[2].querySelector(".sub").textContent = s.error || "";
      } else {
        // LAAP_EVENT_DRIVEN=1 时独立调度线程让位，日终闭环由事件驱动层接管
        cards.children[2].querySelector(".sub").textContent =
          "已由事件驱动层接管（" + (window.LAAP.__dailyCycleTime || "15:35") + "）";
      }
    }).catch(function () {
      cards.children[2].querySelector(".value").textContent = "未启动";
      cards.children[2].querySelector(".value").className = "value down";
      cards.children[2].querySelector(".sub").textContent = "LAAP_QUANT_DAILY=1 才启用";
    });
  }

  function loadEventsDetail(body) {
    api.get("/v1/quant/events/status").then(function (es) {
      var html = "";
      html += kv("running", es.running);
      if (es.ws_bridge) {
        var w = es.ws_bridge;
        Object.keys(w || {}).forEach(function (k) {
          var v = w[k];
          // clients 是 {cid:{sent,dropped,filters}} 对象，不能直接 String 化
          if (v !== null && typeof v === "object") return;
          html += kv("ws." + k, v);
        });
      }
      if (es.recent_events && es.recent_events.length) {
        html += '<div style="margin-top:8px;color:var(--dim);font-size:11px">最近事件(' + es.recent_events.length + "):</div>";
        es.recent_events.slice(-10).forEach(function (ev) {
          var t = ev.type || "event";
          html += '<div class="tl-line"><span class="t">' + ui.fmtTime(ev.ts) + "</span><span class='m'>" + esc(t) + "</span></div>";
        });
      }
      body.innerHTML = html || '<div class="empty">无数据</div>';
    }).catch(function (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }
  function kv(label, val) {
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
      "<span class='dim'>" + esc(label) + "</span>" +
      '<span class="mono">' + esc(String(val == null ? "-" : val)) + "</span></div>";
  }
  // kv 的 HTML 变体：值按内部可信标记渲染（仅限代码内写死的徽章/标签，不得传外部输入）
  function kvHtml(label, html) {
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
      "<span class='dim'>" + esc(label) + "</span>" +
      '<span class="mono">' + String(html == null ? "-" : html) + "</span></div>";
  }

  // ── ② 参数设置（P1：可读可编辑 · 即时生效 runtime / 落码持久 治理）──
  var paramsData = null;   // {config, defaults, sources}
  var activeTab = "control";

  function renderParams(body) {
    body.innerHTML = "";
    var panel = ui.el("div", "panel");
    panel.appendChild(head("量化可调参数（可编辑：即时生效 runtime / 落码持久 治理）"));
    var pb = ui.el("div", "panel-body");
    pb.id = "params-body";
    pb.innerHTML = '<div class="empty">加载中…</div>';
    panel.appendChild(pb);
    body.appendChild(panel);
    loadParams(pb);

    // 调度配置（采集编排公共项并入：调度参数运行时修改，即时生效，重启还原）
    renderSchedule(body);
  }

  function loadParams(pb) {
    api.get("/v1/quant/config").then(function (d) {
      paramsData = d;
      var cfg = d.config || {};
      var defaults = d.defaults || {};
      pb.innerHTML = "";
      var groups = [
        { title: "新闻判定", keys: ["NEWS_MIN_CONFIDENCE", "NEWS_CACHE_TTL", "NEWS_GATE_MODE"] },
        { title: "风控红线（R1-R5）", keys: ["MAX_STOP_LOSS_PCT", "MAX_POS_PER_STOCK", "MAX_TOTAL_POS", "MAX_DAILY_LOSS_PCT", "CONSECUTIVE_LOSS_LIMIT"] },
        { title: "交易成本", keys: ["FEE_COMMISSION_RATE", "FEE_MIN_COMMISSION", "FEE_STAMP_DUTY", "FEE_TRANSFER_FEE", "FEE_SLIPPAGE"] },
        { title: "策略与仓位", keys: ["PAPER_TRADING_STRATEGY", "PAPER_TRADING_AUTO_EXECUTE", "ORDER_QTY_MODE", "RESEARCH_SL_MULT", "RESEARCH_TP_MULT", "STRATEGY_BOLL_WINDOW", "STRATEGY_BOLL_K", "STRATEGY_BREAKOUT_WINDOW", "STRATEGY_PULLBACK_VOL_RATIO"] },
        { title: "数据源（逗号分隔候选）", keys: ["MARKET_SOURCES", "KLINE_SOURCES", "NEWS_SOURCES", "PROFILE_SOURCES", "REPORT_SOURCES", "CALENDAR_SOURCES", "LLM_SOURCES"] },
        { title: "调度与事件", keys: ["LAAP_NEWS_INTRADAY", "LAAP_NEWS_INTERVAL", "LAAP_TICK_ALERT_PCT", "LAAP_TICK_ALERT_COOLDOWN", "LAAP_TICK_ALERT_ALL_SESSION"] },
      ];
      groups.forEach(function (g) {
        var gp = ui.el("div", "panel");
        var gh = ui.el("div", "panel-head");
        gh.appendChild(ui.el("h2", null, g.title));
        gp.appendChild(gh);
        var gb = ui.el("div", "panel-body");
        g.keys.forEach(function (k) {
          if (!(k in cfg)) return;
          gb.appendChild(paramRow(k, cfg[k], defaults[k]));
        });
        gp.appendChild(gb);
        pb.appendChild(gp);
      });

      // 操作区：即时生效（runtime）
      var ops = ui.el("div", "panel-body");
      ops.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
      var saveBtn = ui.el("button", "btn primary", "即时生效");
      var resetAllBtn = ui.el("button", "btn", "全部恢复默认");
      var info = ui.el("span", "dim");
      info.style.cssText = "font-size:11px;";
      info.textContent = "即时生效=改 env 当前进程实时生效（不落盘，重启还原）；落码持久=经治理写入代码";
      var out = ui.el("div");
      out.style.cssText = "margin-top:6px;width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
      saveBtn.addEventListener("click", function () { saveRuntime(saveBtn, out); });
      resetAllBtn.addEventListener("click", resetAll);
      ops.appendChild(saveBtn);
      ops.appendChild(resetAllBtn);
      ops.appendChild(info);
      ops.appendChild(out);
      pb.appendChild(ops);

      // 落码治理入口（保留既有；新增「填入改动」自动生成 JSON）
      var applyPanel = ui.el("div", "panel");
      applyPanel.appendChild(head("参数落码（M4 治理 + 交易自我审核，写入代码持久化）"));
      var ab = ui.el("div", "panel-body");
      ab.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
      var jsonInput = ui.el("textarea", "input");
      jsonInput.id = "params-json";
      jsonInput.placeholder = '{"MAX_POS_PER_STOCK": 0.12, "MAX_TOTAL_POS": 0.55}';
      jsonInput.style.cssText = "flex:1;min-width:280px;height:60px;font-family:var(--mono);";
      var fillBtn = ui.el("button", "btn", "填入改动");
      var applyBtn = ui.el("button", "btn primary", "提交落码");
      var aout = ui.el("div");
      aout.style.cssText = "margin-top:6px;width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
      fillBtn.addEventListener("click", function () {
        var ch = collectChanges();
        jsonInput.value = JSON.stringify(ch, null, 2);
        ui.toast("已填入 " + Object.keys(ch).length + " 个改动项");
      });
      applyBtn.addEventListener("click", function () {
        var params;
        try { params = JSON.parse(jsonInput.value); }
        catch (e) { aout.innerHTML = '<span class="chip red">JSON 解析失败</span>'; return; }
        applyBtn.disabled = true; applyBtn.textContent = "提交中…";
        api.post("/v1/quant/apply_params", { params: params, self_review: true,
          rationale: "dashboard:params" }, 30000)
          .then(function (r) {
            aout.innerHTML = '<span class="chip">已提交</span> ' + esc(JSON.stringify(r).slice(0, 200));
          })
          .catch(function (e) { aout.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); })
          .finally(function () { applyBtn.disabled = false; applyBtn.textContent = "提交落码"; });
      });
      ab.appendChild(jsonInput);
      ab.appendChild(fillBtn);
      ab.appendChild(applyBtn);
      ab.appendChild(aout);
      applyPanel.appendChild(ab);
      pb.appendChild(applyPanel);
    }).catch(function (e) {
      pb.innerHTML = '<div class="empty">参数加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function paramRow(key, value, defaultVal) {
    var row = ui.el("div", "param-row");
    row.style.cssText = "display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid #273449;";
    var label = ui.el("span", "dim");
    label.style.cssText = "min-width:225px;font-family:var(--mono);font-size:11px;";
    label.textContent = key;
    var input = inputForKey(key, value);
    var reset = ui.el("button", "btn", "默认");
    reset.style.cssText = "font-size:10px;padding:2px 6px;";
    reset.title = "恢复默认: " + String(defaultVal);
    reset.addEventListener("click", function () { input.value = String(defaultVal); });
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(reset);
    return row;
  }

  function inputForKey(key, value) {
    var input;
    if (typeof value === "boolean") {
      input = ui.el("select", "input");
      input.style.width = "86px";
      var o1 = ui.el("option", null, "是(1)"); o1.value = "1";
      var o0 = ui.el("option", null, "否(0)"); o0.value = "0";
      input.appendChild(o1); input.appendChild(o0);
      input.value = value ? "1" : "0";
    } else if (typeof value === "number") {
      input = ui.el("input", "input");
      input.type = "number";
      input.step = Number.isInteger(value) ? "1" : "0.001";
      input.value = String(value);
    } else {
      input = ui.el("input", "input");
      input.type = "text";
      input.value = String(value);
    }
    input.style.cssText = (input.style.cssText || "") + ";flex:1;min-width:180px;";
    input.dataset.key = key;
    input.dataset.orig = String(value);
    return input;
  }

  function collectChanges() {
    var changes = {};
    document.querySelectorAll("#params-body input[data-key], #params-body select[data-key]").forEach(function (el) {
      var key = el.dataset.key;
      var orig = el.dataset.orig;
      if (!key || orig === undefined) return;
      var cur = el.value;
      if (cur !== orig) changes[key] = cur;
    });
    return changes;
  }

  function resetAll() {
    var defs = (paramsData && paramsData.defaults) || {};
    document.querySelectorAll("#params-body input[data-key], #params-body select[data-key]").forEach(function (el) {
      var k = el.dataset.key;
      if (k && defs[k] !== undefined) el.value = String(defs[k]);
    });
    ui.toast("已恢复默认（尚未提交）");
  }

  function saveRuntime(btn, out) {
    var changes = collectChanges();
    if (!Object.keys(changes).length) { out.innerHTML = '<span class="chip">无改动</span>'; return; }
    btn.disabled = true; btn.textContent = "提交中…";
    api.post("/v1/quant/params/apply", { params: changes, rationale: "dashboard:runtime" }, 20000)
      .then(function (r) {
        var html = "";
        Object.keys(r.applied || {}).forEach(function (k) {
          html += '<span class="chip blue">' + esc(k) + "=" + esc(String(r.applied[k])) + "</span> ";
        });
        Object.keys(r.rejected || {}).forEach(function (k) {
          html += '<span class="chip red">' + esc(k) + " 被拒:" + esc(r.rejected[k]) + "</span> ";
        });
        out.innerHTML = html || '<span class="chip blue">完成</span>';
        ui.toast("参数已即时生效（前后端同步）");
        var pb = document.querySelector("#params-body");
        if (pb) loadParams(pb);
      })
      .catch(function (e) { out.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); })
      .finally(function () { btn.disabled = false; btn.textContent = "即时生效"; });
  }

  // WS：后端 params/apply / personality 变更 → 参数页自动刷新（前后端同步生效）
  // 激活守卫 + 10s 去抖：仅当设置面板处于 .panel-view.active 时才重载，避免后台/高频事件整页重载
  window.LAAP.panels.__wsHandlers = window.LAAP.panels.__wsHandlers || [];
  window.LAAP.panels.__wsHandlers.push(function (ev) {
    if (ev && ev.type === "system.internal.config.updated") {
      var pb = document.querySelector("#params-body");
      if (!pb || activeTab !== "params") return;
      if (!currentRoot || !currentRoot.closest(".panel-view.active")) return;
      var now = Date.now();
      if (now - lastConfigReload < 10000) return;
      lastConfigReload = now;
      loadParams(pb);
    }
  });

  // ── 数据源（K 线采集 手动+定时 统一管理）──
  function renderDatasource(body) {
    body.innerHTML = "";

    var kPanel = ui.el("div", "panel");
    kPanel.appendChild(head("K 线采集（手动 + 定时）"));
    var kb = ui.el("div", "panel-body");
    kb.id = "kline-body";
    kb.innerHTML = '<div class="empty">加载中…</div>';
    kPanel.appendChild(kb);
    body.appendChild(kPanel);
    loadKlineManager(kb);
  }

  function loadKlineManager(box) {
    api.get("/v1/quant/kline/status").then(function (d) {
      box.innerHTML = "";
      // 存储统计卡
      var cards = ui.el("div", "cards");
      var s = d.stats || {};
      cards.appendChild(ui.metricCard("K线总行数", s.total_rows != null ? s.total_rows : "-"));
      cards.appendChild(ui.metricCard("标的数", s.codes != null ? s.codes : "-"));
      cards.appendChild(ui.metricCard("交易日数", s.days != null ? s.days : "-"));
      cards.appendChild(ui.metricCard("最新交易日", d.latest_day || "-"));
      box.appendChild(cards);

      // 手动采集
      var opRow = ui.el("div");
      opRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap;";
      var collectBtn = ui.el("button", "btn primary", "手动采集自选池日 K");
      var out = ui.el("div");
      out.style.cssText = "font-size:11px;color:var(--dim);font-family:var(--mono);width:100%;margin-top:6px;";
      collectBtn.addEventListener("click", function () {
        collectBtn.disabled = true; collectBtn.textContent = "采集中…（约 20-60s）";
        // B4-8：显式携带当前租户（后端缺省 default_user，向后兼容）
        var uid = (api.currentUser && api.currentUser()) || "";
        api.post("/v1/quant/kline/collect", uid ? { user_id: uid } : {}, 180000).then(function (r) {
          out.innerHTML = '<span class="chip blue">完成</span> 请求 ' + r.requested +
            " 只 · 成功 " + r.collected + " · 落盘 " + r.rows + " 行" +
            (r.failed && r.failed.length ? " · 失败 " + r.failed.join(",") : "");
          loadKlineManager(box);
        }).catch(function (e) {
          out.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message);
        }).finally(function () { collectBtn.disabled = false; collectBtn.textContent = "手动采集自选池日 K"; });
      });
      opRow.appendChild(collectBtn);
      box.appendChild(opRow);
      box.appendChild(out);

      // 最近采集结果
      if (d.last_collect) {
        var lc = ui.el("div", "dim",
          "最近采集：" + (d.last_collect.ok ? "成功" : "失败") +
          " · 成功 " + d.last_collect.collected + " 只 · 落盘 " + d.last_collect.rows +
          " 行 · 最新 " + (d.last_collect.latest_date || "-") + " · 耗时 " + d.last_collect.elapsed + "s");
        lc.style.cssText = "margin-top:6px;font-size:11px;";
        box.appendChild(lc);
      }

      // 定时采集配置
      var schedPanel = ui.el("div", "panel");
      schedPanel.appendChild(head("定时采集（每日收盘后）"));
      var sb = ui.el("div", "panel-body");
      var sched = d.schedule || {};
      sb.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
      var timeInput = ui.el("input", "input");
      timeInput.type = "time";
      timeInput.value = sched.time || "15:35";
      timeInput.style.width = "110px";
      var uidInput = ui.el("input", "input");
      uidInput.value = sched.user_id || "admin";
      uidInput.placeholder = "租户 user_id";
      uidInput.title = "定时采集归属的租户（决定标的池：自选股→订阅→回退）";
      uidInput.style.width = "130px";
      var enabledChk = ui.el("input");
      enabledChk.type = "checkbox";
      enabledChk.checked = !!sched.enabled;
      var saveBtn = ui.el("button", "btn", "保存定时配置");
      var sOut = ui.el("div");
      sOut.style.cssText = "font-size:11px;color:var(--dim);width:100%;margin-top:6px;";
      saveBtn.addEventListener("click", function () {
        api.post("/v1/quant/kline/schedule", {
          enabled: enabledChk.checked,
          time: timeInput.value,
          user_id: uidInput.value.trim() || "admin",
        }, 20000)
          .then(function (r) {
            sOut.innerHTML = '<span class="chip blue">已保存</span> 每日 ' + esc(r.schedule.time) +
              " · 租户 " + esc(r.schedule.user_id) +
              (r.schedule.enabled ? " · 已启用" : " · 已关闭") +
              (r.schedule.last_run ? " · 上次运行 " + esc(r.schedule.last_run) : "");
            ui.toast("定时采集配置已保存");
          })
          .catch(function (e) { sOut.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); });
      });
      sb.appendChild(ui.el("span", null, "每日"));
      sb.appendChild(timeInput);
      sb.appendChild(ui.el("span", null, "归属租户"));
      sb.appendChild(uidInput);
      sb.appendChild(ui.el("span", null, "启用"));
      sb.appendChild(enabledChk);
      sb.appendChild(saveBtn);
      sb.appendChild(sOut);
      schedPanel.appendChild(sb);
      box.appendChild(schedPanel);

      // 数据源候选链（顺序可调 · 保存应用到 env）
      api.get("/v1/quant/config").then(function (c) {
        renderSourceChain(box, c);
      }).catch(function () { /* 数据源候选展示失败不阻塞 */ });
    }).catch(function (e) {
      box.innerHTML = '<div class="empty">K 线状态加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── 数据源候选链：内容只读，顺序可上移/下移，保存应用到 env ──
  function renderSourceChain(box, c) {
    var sources = c.sources || {};
    var keys = Object.keys(sources);
    if (!keys.length) {
      box.innerHTML = '<div class="empty">无数据源配置</div>';
      return;
    }
    var state = {};
    keys.forEach(function (k) { state[k] = (sources[k] || []).slice(); });

    var srcPanel = ui.el("div", "panel");
    srcPanel.appendChild(head("数据源候选链（顺序可调：左→右 优先 · 保存应用到 env）"));
    var sb = ui.el("div", "panel-body");
    var saveBtn = ui.el("button", "btn primary", "保存顺序并应用到 env");
    var out = ui.el("div");
    out.style.cssText = "font-size:11px;color:var(--dim);font-family:var(--mono);margin:8px 0;";
    sb.appendChild(saveBtn);
    sb.appendChild(out);
    srcPanel.appendChild(sb);
    box.appendChild(srcPanel);

    keys.forEach(function (k) {
      var p = ui.el("div", "panel");
      p.appendChild(head(k));
      var pb = ui.el("div", "panel-body");
      pb.id = "src-list-" + k;
      p.appendChild(pb);
      box.appendChild(p);
      renderSourceList(pb, k, state[k], state);
    });

    saveBtn.addEventListener("click", function () {
      var changes = {};
      keys.forEach(function (k) {
        var orig = (sources[k] || []).join(",");
        var cur = (state[k] || []).join(",");
        if (orig !== cur) changes[k] = cur;
      });
      if (!Object.keys(changes).length) { out.innerHTML = '<span class="chip">无改动</span>'; return; }
      saveBtn.disabled = true; saveBtn.textContent = "应用中…";
      api.post("/v1/quant/params/apply", { params: changes, rationale: "dashboard:source_order" }, 20000)
        .then(function (r) {
          var html = "";
          Object.keys(r.applied || {}).forEach(function (kk) {
            html += '<span class="chip blue">' + esc(kk) + " 已应用</span> ";
          });
          Object.keys(r.rejected || {}).forEach(function (kk) {
            html += '<span class="chip red">' + esc(kk) + " 被拒:" + esc(r.rejected[kk]) + "</span> ";
          });
          out.innerHTML = html || '<span class="chip blue">已应用</span>';
          ui.toast("数据源顺序已应用到 env（当前进程即时生效）");
        })
        .catch(function (e) { out.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); })
        .finally(function () { saveBtn.disabled = false; saveBtn.textContent = "保存顺序并应用到 env"; });
    });
  }

  function renderSourceList(pb, key, list, state) {
    pb.innerHTML = "";
    list.forEach(function (item, idx) {
      var wrap = ui.el("span");
      wrap.style.cssText = "display:inline-flex;align-items:center;margin:3px 6px 3px 0;border:1px solid var(--border);border-radius:6px;padding:2px 4px;background:var(--panel-2,#16213a);";
      var up = ui.el("button", "btn", "↑");
      var down = ui.el("button", "btn", "↓");
      up.title = "上移（优先级提高）";
      down.title = "下移（优先级降低）";
      up.disabled = idx === 0;
      down.disabled = idx === list.length - 1;
      up.style.cssText = "font-size:10px;padding:0 6px;margin-right:2px;";
      down.style.cssText = "font-size:10px;padding:0 6px;margin-right:6px;";
      up.addEventListener("click", function () {
        moveItem(list, idx, -1);
        renderSourceList(pb, key, list, state);
      });
      down.addEventListener("click", function () {
        moveItem(list, idx, 1);
        renderSourceList(pb, key, list, state);
      });
      var chip = ui.el("span", "chip" + (idx === 0 ? " blue" : ""), item + (idx === 0 ? "（主源）" : ""));
      wrap.appendChild(up);
      wrap.appendChild(down);
      wrap.appendChild(chip);
      pb.appendChild(wrap);
      pb.appendChild(document.createTextNode(" "));
    });
  }

  function moveItem(arr, idx, delta) {
    var j = idx + delta;
    if (j < 0 || j >= arr.length) return;
    var t = arr[idx]; arr[idx] = arr[j]; arr[j] = t;
  }

  // ── ③ 采集编排公共项（一级页签）──
  // 编排总览并入「系统控制」、调度配置并入「参数设置」；
  // 场景订阅/错误巡检/绩效退化/日终历史 直接作为系统设置一级页签
  var orchTimer = null;   // 编排总览 30s 自动刷新定时器（系统控制页内，激活守卫）

  // ── 编排统计（并入「系统控制」顶部 7 卡一行容器，追加 4 卡）──
  function renderOrchStats(cards) {
    var slots = [
      { id: "c-orch",    label: "事件编排器", sub: "LAAP_EVENT_DRIVEN=1 启用" },
      { id: "c-daily",   label: "日终调度器", sub: "LAAP_QUANT_DAILY=1 启用" },
      { id: "c-news",    label: "新闻 Worker", sub: "LAAP_NEWS_INTRADAY=1 启用" },
      { id: "c-kline",   label: "K 线存储",   sub: "PG 库 laap_kline" },
    ];
    var cardEls = {};
    slots.forEach(function (s) {
      var c = ui.metricCard(s.label, "...", { sub: s.sub });
      c.id = "c-" + s.id.split("-")[1];
      cards.appendChild(c);
      cardEls[s.id] = c;
    });

    api.get("/v1/quant/orchestration/overview").then(function (d) {
      renderOverviewCards(cardEls, d);
    }).catch(function (e) {
      Object.values(cardEls).forEach(function (c) {
        c.querySelector(".value").textContent = "ERR";
        c.querySelector(".value").className = "value down";
      });
    });

    // 每 30s 自动刷新统计（激活守卫：仅设置面板·系统控制激活时刷新）
    if (orchTimer) clearInterval(orchTimer);
    orchTimer = setInterval(function () {
      if (window.LAAP.app && window.LAAP.app.current && window.LAAP.app.current() !== "settings") return;
      if (activeTab !== "control") return;
      api.get("/v1/quant/orchestration/overview").then(function (d) {
        var el = cards.querySelector("#c-orch .value");
        if (el) renderOverviewCards({ "c-orch": findCard(cardEls, "c-orch"),
                                       "c-daily": findCard(cardEls, "c-daily"),
                                       "c-news": findCard(cardEls, "c-news"),
                                       "c-kline": findCard(cardEls, "c-kline") }, d);
      }).catch(function () {});
    }, 30000);
  }

  // ── 编排最近故障（并入「系统控制」末尾，ERROR/CRITICAL 级）──
  function renderOrchFaults(box) {
    var faultPanel = ui.el("div", "panel");
    faultPanel.appendChild(head("最近故障"));
    var faultBody = ui.el("div", "panel-body");
    faultBody.id = "orch-faults";
    faultBody.innerHTML = '<div class="empty">加载中…</div>';
    faultPanel.appendChild(faultBody);
    box.appendChild(faultPanel);

    loadOrchFaults(faultBody);
  }

  function loadOrchFaults(container) {
    // level=ERROR 实际返回 ERROR+CRITICAL（priority=2 映射），即故障级
    api.get("/v1/quant/system/logs?limit=10&offset=0&level=ERROR").then(function (d) {
      var logs = d.logs || [];
      if (!logs.length) { container.innerHTML = '<div class="empty">暂无故障</div>'; return; }
      var html = "";
      logs.forEach(function (l) {
        var lvl = l.level === "CRITICAL" ? "red" : "warn";
        html += '<div class="tl-line"><span class="t">' + esc(ui.fmtTime(l.ts)) +
          '</span><span class="m ' + lvl + '">' + esc(l.level) + " · " + esc(l.category) + " · " +
          esc((l.text || l.root_cause || "").slice(0, 60)) + "</span></div>";
      });
      container.innerHTML = html;
    }).catch(function (e) {
      container.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function findCard(map, id) { return map[id]; }

  function renderOverviewCards(el, d) {
    var o = d.orchestrator || {};
    setCardStatus(el["c-orch"], o.running,
      (o.symbols_count != null ? o.symbols_count + " 只标的" : ""),
      o.error || "");
    var ds = d.daily_scheduler || {};
    setCardStatus(el["c-daily"], ds.running,
      (ds.run_count != null ? "运行 " + ds.run_count + " 次" : ""),
      ds.error || (ds.hint || ""));
    var nw = d.news_worker || {};
    setCardStatus(el["c-news"], nw.running,
      (nw.run_count != null ? "扫描 " + nw.run_count + " 次" : ""),
      nw.error || (nw.hint || ""));
    // K 线（单行主数值 + 单行摘要，与其他统计卡尺寸一致）
    var kl = d.kline || {};
    var klineSub = [
      (kl.codes != null ? kl.codes + " 标的" : ""),
      (kl.days != null ? kl.days + " 天" : ""),
      (kl.latest_day ? "最新 " + kl.latest_day : ""),
    ].filter(Boolean).join(" · ");
    setCardStatus(el["c-kline"], kl.total_rows > 0,
      (kl.total_rows != null ? Number(kl.total_rows).toLocaleString("zh-CN") + " 行" : ""),
      klineSub);
  }

  function setCardStatus(card, ok, value, sub) {
    if (!card) return;
    var v = card.querySelector(".value");
    var s = card.querySelector(".sub");
    v.textContent = ok ? "ON" : "OFF";
    v.className = "value " + (ok ? "up" : "down");
    if (value) v.textContent = value;
    if (s) s.textContent = sub || "";
  }

  // ── 场景订阅 ──
  function renderScenarios(box) {
    box.innerHTML = "";

    var statPanel = ui.el("div", "panel");
    statPanel.appendChild(head("订阅器状态"));
    var statBody = ui.el("div", "panel-body");
    statBody.id = "scenario-stats";
    statBody.innerHTML = '<div class="empty">加载中…</div>';
    statPanel.appendChild(statBody);
    box.appendChild(statPanel);

    var tickPanel = ui.el("div", "panel");
    tickPanel.appendChild(head("Tick 告警（最近 30 条）"));
    var tickBody = ui.el("div", "panel-body");
    tickBody.id = "tick-alerts";
    tickBody.innerHTML = '<div class="empty">加载中…</div>';
    tickPanel.appendChild(tickBody);
    box.appendChild(tickPanel);

    var limitPanel = ui.el("div", "panel");
    limitPanel.appendChild(head("涨停捕捉（最近 20 条）"));
    var limitBody = ui.el("div", "panel-body");
    limitBody.id = "limit-up";
    limitBody.innerHTML = '<div class="empty">加载中…</div>';
    limitPanel.appendChild(limitBody);
    box.appendChild(limitPanel);

    var faultPanel = ui.el("div", "panel");
    faultPanel.appendChild(head("故障报告（最近 20 条）"));
    var faultBody = ui.el("div", "panel-body");
    faultBody.id = "faults";
    faultBody.innerHTML = '<div class="empty">加载中…</div>';
    faultPanel.appendChild(faultBody);
    box.appendChild(faultPanel);

    api.get("/v1/quant/orchestration/scenarios/detailed").then(function (d) {
      renderScenarioStats(statBody, d.stats || {});
      renderTableWithHeader(tickBody, "tick_alerts", d.tick_alerts || [], [
        { key: "symbol", label: "标的" },
        { key: "price", label: "价格", render: function (r) { return esc(Number(r.price || 0).toFixed(2)); } },
        { key: "change_pct", label: "涨跌%", render: function (r) {
          var v = Number(r.change_pct || 0);
          return '<span class="' + (v >= 0 ? "up" : "down") + '">' + (v >= 0 ? "+" : "") + v.toFixed(2) + "%</span>";
        } },
        { key: "ts", label: "时间", render: function (r) { return esc(ui.fmtTime(r.ts)); } },
      ]);
      renderTableWithHeader(limitBody, "limit_up", d.limit_up || [], [
        { key: "symbol", label: "标的" },
        { key: "price", label: "价格", render: function (r) { return esc(Number(r.price || 0).toFixed(2)); } },
        { key: "ts", label: "时间", render: function (r) { return esc(ui.fmtTime(r.ts)); } },
      ]);
      renderTableWithHeader(faultBody, "faults", d.faults || [], [
        { key: "message", label: "故障信息", render: function (r) {
          return esc((r.message || r.msg || JSON.stringify(r)).slice(0, 80));
        } },
        { key: "ts", label: "时间", render: function (r) { return esc(ui.fmtTime(r.ts)); } },
      ]);
    }).catch(function (e) {
      var errHtml = '<div class="empty" style="color:var(--red)">❌ ' + esc(e.message) + "</div>";
      statBody.innerHTML = errHtml;
      tickBody.innerHTML = errHtml;
      limitBody.innerHTML = errHtml;
      faultBody.innerHTML = errHtml;
    });
  }

  function _fmtStatVal(s) {
    if (!s || typeof s !== "object") return "-";
    var keys = Object.keys(s);
    if (!keys.length) return "-";
    if (keys.length === 1) return esc(String(s[keys[0]]));
    var pairs = keys.map(function (k) { return esc(k) + "=" + esc(String(s[k])); });
    return pairs.join(" · ");
  }

  function renderScenarioStats(box, stats) {
    if (!stats) { box.innerHTML = '<div class="empty">无数据</div>'; return; }
    var items = [
      { k: "tick",         label: "Tick 监控" },
      { k: "limit_up",     label: "涨停监控" },
      { k: "auction",      label: "竞价监控" },
      { k: "orderbook",    label: "五档盘口" },
      { k: "fault",        label: "故障报告" },
      { k: "daily_cycle",  label: "日级闭环" },
      { k: "position_monitor", label: "持仓监控" },
      { k: "trade",        label: "交易通知" },
    ];
    var html = "";
    items.forEach(function (it) {
      var s = stats[it.k] || {};
      html += '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
        '<span class="dim">' + esc(it.label) + '</span>' +
        '<span class="mono">' + _fmtStatVal(s) + "</span></div>";
    });
    box.innerHTML = html || '<div class="empty">无数据</div>';
  }

  function renderTableWithHeader(container, key, items, cols) {
    if (!items || !items.length) { container.innerHTML = '<div class="empty">暂无' + esc(key) + '数据</div>'; return; }
    ui.renderTable(container, cols, items);
  }

  // ── 错误巡检 ──
  function renderErrors(box) {
    box.innerHTML = "";

    var opPanel = ui.el("div", "panel");
    opPanel.appendChild(head("错误巡检操作"));
    var opBody = ui.el("div", "panel-body");
    opBody.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
    var scanBtn = ui.el("button", "btn primary", "立即扫描");
    var errStatus = ui.el("span", "dim");
    errStatus.style.cssText = "font-size:12px;";
    opBody.appendChild(scanBtn);
    opBody.appendChild(errStatus);
    opPanel.appendChild(opBody);
    box.appendChild(opPanel);

    scanBtn.addEventListener("click", function () {
      scanBtn.disabled = true; scanBtn.textContent = "扫描中…";
      api.post("/v1/quant/system/scan").then(function (r) {
        errStatus.textContent = "发现 " + (r.found || 0) + " 类 · 处置 " +
          (r.disposition && r.disposition.manual_count || 0) + " 项需人工";
        errStatus.className = (r.found && r.found > 0) ? "chip red" : "chip green";
        loadErrorLatest(box);
      }).catch(function (e) {
        errStatus.textContent = "扫描失败: " + esc(e.message);
        errStatus.className = "chip red";
      }).finally(function () { scanBtn.disabled = false; scanBtn.textContent = "立即扫描"; });
    });

    var catPanel = ui.el("div", "panel");
    catPanel.appendChild(head("错误分类统计"));
    var catBody = ui.el("div", "panel-body");
    catBody.id = "error-summary";
    catBody.innerHTML = '<div class="empty">加载中…</div>';
    catPanel.appendChild(catBody);
    box.appendChild(catPanel);

    var logPanel = ui.el("div", "panel");
    logPanel.appendChild(head("最近错误日志（20条）"));
    var logBody = ui.el("div", "panel-body");
    logBody.id = "error-logs";
    logBody.innerHTML = '<div class="empty">加载中…</div>';
    logPanel.appendChild(logBody);
    box.appendChild(logPanel);

    loadErrorLatest(box);
    loadErrorLogs(logBody);
  }

  function loadErrorLatest(box) {
    api.get("/v1/quant/orchestration/error/latest").then(function (d) {
      var body = box.querySelector("#error-summary");
      if (!d || !d.found) { body.innerHTML = '<div class="empty">最近无异常</div>'; return; }
      var html = '';
      var analyses = d.analyses || [];
      analyses.slice(0, 10).forEach(function (a) {
        var prio = a.priority === 2 ? "red" : a.priority === 1 ? "warn" : "dim";
        html += '<div style="padding:4px 0;border-bottom:1px solid #273449">' +
          '<span class="chip ' + prio + '">' + esc(a.category) + "</span> " +
          '<span class="mono dim">' + esc(a.root_cause) + " x" + esc(a.count) + "</span> " +
          '<span class="dim">' + esc((a.sample || "").slice(0, 60)) + "</span>" +
          '</div>';
      });
      if (d.disposition) {
        html += '<div style="margin-top:6px;font-size:11px;color:var(--dim)">自动处置 ' + d.disposition.auto_count + ' 类 · 需人工 ' + d.disposition.manual_count + ' 项</div>';
      }
      body.innerHTML = html || '<div class="empty">无数据</div>';
    }).catch(function () {
      var body = box.querySelector("#error-summary");
      if (body) body.innerHTML = '<div class="empty">加载失败</div>';
    });
  }

  function loadErrorLogs(container) {
    api.get("/v1/quant/system/logs?limit=20&offset=0").then(function (d) {
      var logs = d.logs || [];
      if (!logs.length) { container.innerHTML = '<div class="empty">暂无错误日志</div>'; return; }
      var html = "";
      logs.forEach(function (l) {
        var lvl = l.level === "CRITICAL" ? "red" : l.level === "ERROR" ? "warn" : "dim";
        html += '<div class="tl-line"><span class="t">' + esc(ui.fmtTime(l.ts)) +
          '</span><span class="m ' + lvl + '">' + esc(l.category) + " · " + esc((l.text || "").slice(0, 70)) + "</span></div>";
      });
      container.innerHTML = html;
    }).catch(function () {
      container.innerHTML = '<div class="empty">加载失败</div>';
    });
  }

  // ── 调度配置（并入「参数设置」，追加到面板末尾）──
  function renderSchedule(box) {
    var panel = ui.el("div", "panel");
    panel.appendChild(head("调度参数（运行时修改，即时生效，重启还原）"));
    var pb = ui.el("div", "panel-body");
    pb.id = "sched-body";
    pb.innerHTML = '<div class="empty">加载中…</div>';
    panel.appendChild(pb);
    box.appendChild(panel);

    api.get("/v1/quant/orchestration/schedule/config").then(function (cfg) {
      pb.innerHTML = "";
      var rows = [
        { key: "schedule_interval",    label: "行情轮询间隔",  unit: "秒",  default: 5.0  },
        { key: "position_interval",    label: "持仓监控间隔",  unit: "秒",  default: 30.0 },
        { key: "status_interval",      label: "状态广播间隔",  unit: "秒",  default: 60.0 },
        { key: "error_scan_interval",  label: "错误巡检间隔",  unit: "秒",  default: 300.0 },
        { key: "daily_cycle_time",     label: "日终闭环触发",  unit: "",    default: "15:35", isTime: true },
        { key: "error_push_channel",   label: "错误推送通道",  unit: "",    default: "", placeholder: "qq/weixin/feishu" },
        { key: "error_push_target",    label: "推送目标",      unit: "",    default: "" },
      ];
      rows.forEach(function (r) {
        pb.appendChild(scheduleRow(r, cfg));
      });

      var ops = ui.el("div");
      ops.style.cssText = "margin-top:12px;display:flex;gap:8px;align-items:center;";
      var saveBtn = ui.el("button", "btn primary", "保存");
      var out = ui.el("span");
      out.style.cssText = "font-size:11px;color:var(--dim);";
      saveBtn.addEventListener("click", function () {
        var payload = {};
        pb.querySelectorAll("input[data-key]").forEach(function (el) {
          payload[el.dataset.key] = el.value;
        });
        saveBtn.disabled = true; saveBtn.textContent = "保存中…";
        api.post("/v1/quant/orchestration/schedule/config", payload)
          .then(function (r) {
            var changed = Object.keys(r.changes || {}).length;
            out.textContent = "已保存 " + changed + " 项 · " + (r.current ? "当前生效" : "");
            ui.toast("调度参数已更新（重启还原）");
          })
          .catch(function (e) { out.textContent = "保存失败: " + e.message; })
          .finally(function () { saveBtn.disabled = false; saveBtn.textContent = "保存"; });
      });
      ops.appendChild(saveBtn);
      ops.appendChild(out);
      pb.appendChild(ops);
    }).catch(function (e) {
      pb.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function scheduleRow(def, cfg) {
    var val = cfg[def.key];
    var row = ui.el("div", "schedule-row");
    row.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #273449;";
    var label = ui.el("span", "dim");
    label.style.cssText = "min-width:160px;font-size:12px;";
    label.textContent = def.label + "（" + def.key + "）";
    var input = ui.el("input", "input");
    input.dataset.key = def.key;
    if (def.isTime) {
      input.type = "time";
      input.value = String(val).length === 5 ? String(val) : "15:35";
    } else if (typeof val === "number") {
      input.type = "number";
      input.step = "0.1";
      input.value = String(val);
    } else {
      input.type = "text";
      input.placeholder = def.placeholder || "";
      input.value = String(val || "");
    }
    input.style.cssText = (input.style.cssText || "") + ";flex:1;min-width:160px;";
    var hint = ui.el("span", "dim");
    hint.style.cssText = "font-size:11px;min-width:40px;";
    hint.textContent = def.unit ? def.unit : "";
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(hint);
    return row;
  }

  // ── 绩效退化 ──
  function renderPerformance(box) {
    box.innerHTML = "";

    var diagPanel = ui.el("div", "panel");
    diagPanel.appendChild(head("绩效退化诊断（只读，不触发）"));
    var diagBody = ui.el("div", "panel-body");
    diagBody.id = "perf-diag";
    diagBody.innerHTML = '<div class="empty">加载中…</div>';
    diagPanel.appendChild(diagBody);
    box.appendChild(diagPanel);

    var cdPanel = ui.el("div", "panel");
    cdPanel.appendChild(head("自进化冷却状态"));
    var cdBody = ui.el("div", "panel-body");
    cdBody.id = "perf-cooldown";
    cdBody.innerHTML = '<div class="empty">加载中…</div>';
    cdPanel.appendChild(cdBody);
    box.appendChild(cdPanel);

    var trigPanel = ui.el("div", "panel");
    trigPanel.appendChild(head("手动触发自进化（谨慎，可跳过冷却）"));
    var trigBody = ui.el("div", "panel-body");
    trigBody.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
    var benchSelect = ui.el("select", "input");
    benchSelect.style.width = "120px";
    ["hs300", "zz500", "sz50", "cyb"].forEach(function (b) {
      var o = ui.el("option", null, b);
      o.value = b;
      benchSelect.appendChild(o);
    });
    var forceChk = ui.el("input");
    forceChk.type = "checkbox";
    var forceLbl = ui.el("span", "dim");
    forceLbl.textContent = "强制（跳过冷却）";
    var trigBtn = ui.el("button", "btn warn", "触发退化检查");
    var trigOut = ui.el("div");
    trigOut.style.cssText = "margin-top:6px;width:100%;font-size:11px;color:var(--dim);font-family:var(--mono);";
    trigBody.appendChild(ui.el("span", null, "基准:"));
    trigBody.appendChild(benchSelect);
    trigBody.appendChild(forceChk);
    trigBody.appendChild(forceLbl);
    trigBody.appendChild(trigBtn);
    trigPanel.appendChild(trigBody);
    trigPanel.appendChild(trigOut);
    box.appendChild(trigPanel);

    trigBtn.addEventListener("click", function () {
      var force = forceChk.checked ? "force=true" : "";
      var bench = benchSelect.value;
      var url = "/v1/quant/performance/degradation/trigger?benchmark=" + encodeURIComponent(bench) + (force ? "&" + force : "");
      trigBtn.disabled = true; trigBtn.textContent = "检测中…";
      trigOut.innerHTML = "";
      api.post(url).then(function (r) {
        var msg = r.triggered ? '<span class="chip green">已触发提案</span>' :
                  r.cooldown ? '<span class="chip warn">冷却中</span>' :
                  '<span class="chip dim">未退化</span>';
        msg += ' 超额 ' + esc((r.excess_return != null ? (r.excess_return * 100).toFixed(2) + '%' : '-'));
        msg += ' 净值 ' + esc((r.net_return != null ? (r.net_return * 100).toFixed(2) + '%' : '-'));
        trigOut.innerHTML = msg;
        if (r.triggered && r.mutation_id) {
          ui.toast("参数进化提案已生成，去「策略中心」审批");
        }
        loadPerformanceDiag(box);
      }).catch(function (e) {
        trigOut.innerHTML = '<span class="chip red">失败: ' + esc(e.message) + '</span>';
      }).finally(function () { trigBtn.disabled = false; trigBtn.textContent = "触发退化检查"; });
    });

    loadPerformanceDiag(box);
  }

  function loadPerformanceDiag(box) {
    api.get("/v1/quant/performance/degradation").then(function (d) {
      var diagBody = box.querySelector("#perf-diag");
      if (!diagBody) return;
      var html = "";
      html += kvHtml("退化状态", d.degraded ? '<span class="chip red">是</span>' : '<span class="chip green">否</span>');
      html += kvHtml("近N日收益", d.window_return != null ? (d.window_return * 100).toFixed(2) + "%" : "-");
      html += kvHtml("超额收益", d.excess_return != null ? (d.excess_return * 100).toFixed(2) + "%" : "-");
      html += kvHtml("净值收益", d.net_return != null ? (d.net_return * 100).toFixed(2) + "%" : "-");
      html += kvHtml("基准收益", d.benchmark_return != null ? (d.benchmark_return * 100).toFixed(2) + "%" : "-");
      html += kvHtml("净值样本", d.net_values != null ? d.net_values + " 点" : "-");
      html += kvHtml("原因", esc(d.reason || "-"));
      diagBody.innerHTML = html || '<div class="empty">无数据</div>';

      var cdBody = box.querySelector("#perf-cooldown");
      if (cdBody) {
        var cdHtml = kvHtml("冷却中", d.cooldown ? '<span class="chip warn">是</span>' : '<span class="chip green">否</span>');
        cdHtml += kvHtml("距下次触发", d.cooldown_remaining_sec != null ? d.cooldown_remaining_sec + "s" : "-");
        cdHtml += kvHtml("上次触发", d.last_trigger_ts ? ui.fmtTime(d.last_trigger_ts) : "从未");
        cdBody.innerHTML = cdHtml;
      }
    }).catch(function (e) {
      console.error('[settings/orch] loadPerformanceDiag error:', e);
      var b = box.querySelector("#perf-diag");
      if (b) b.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + '</div>';
    });
  }

  // ── 日终闭环历史 ──
  function renderDaily(box) {
    box.innerHTML = "";

    var isEventDriven = window.LAAP && window.LAAP.panels && window.LAAP.panels.__eventDriven;

    var ctrlPanel = null;
    if (!isEventDriven) {
      ctrlPanel = ui.el("div", "panel");
      ctrlPanel.appendChild(head("日终调度器控制"));
      var ctrlBody = ui.el("div", "panel-body");
      ctrlBody.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
      var startDsBtn = ui.el("button", "btn", "启动调度器");
      var stopDsBtn = ui.el("button", "btn", "停止调度器");
      var dsStatus = ui.el("span", "dim");
      dsStatus.style.cssText = "font-size:12px;";
      ctrlBody.appendChild(startDsBtn);
      ctrlBody.appendChild(stopDsBtn);
      ctrlBody.appendChild(dsStatus);
      ctrlPanel.appendChild(ctrlBody);
      box.appendChild(ctrlPanel);

      startDsBtn.addEventListener("click", function () {
        startDsBtn.disabled = true;
        api.post("/v1/quant/orchestration/scheduler/control", { action: "start" })
          .then(function (r) {
            ui.toast(r.status === "started" ? "调度器已启动" : r.error || "操作完成");
            loadDailyStatus(box);
          })
          .catch(function (e) { ui.toast("操作失败: " + e.message, "err"); startDsBtn.disabled = false; })
          .finally(function () { if (!startDsBtn.disabled) loadDailyStatus(box); });
      });
      stopDsBtn.addEventListener("click", function () {
        stopDsBtn.disabled = true;
        api.post("/v1/quant/orchestration/scheduler/control", { action: "stop" })
          .then(function () { ui.toast("调度器已停止"); loadDailyStatus(box); })
          .catch(function (e) { ui.toast("操作失败: " + e.message, "err"); stopDsBtn.disabled = false; })
          .finally(function () { if (!stopDsBtn.disabled) loadDailyStatus(box); });
      });
    } else {
      var hintPanel = ui.el("div", "panel");
      hintPanel.appendChild(head("日终调度器（事件驱动模式）"));
      var hintBody = ui.el("div", "panel-body");
      hintBody.innerHTML = '<div class="chip blue" style="padding:6px 10px;">日终由事件编排器自动触发（LAAP_EVENT_DRIVEN=1），无需手动启动</div>';
      hintPanel.appendChild(hintBody);
      box.appendChild(hintPanel);
    }

    var histPanel = ui.el("div", "panel");
    histPanel.appendChild(head("日终闭环历史记录"));
    var histBody = ui.el("div", "panel-body");
    histBody.id = "daily-hist";
    histBody.innerHTML = '<div class="empty">加载中…</div>';
    histPanel.appendChild(histBody);
    box.appendChild(histPanel);

    loadDailyStatus(box);
    loadDailyHistory(histBody);
  }

  function loadDailyStatus(box) {
    api.get("/v1/quant/orchestration/overview").then(function (d) {
      var ds = d.daily_scheduler || {};
      var dsSpan = Array.from(box.querySelectorAll("span")).find(function (s) {
        return s.style && s.style.fontSize === "12px";
      });
      if (dsSpan) {
        dsSpan.textContent = ds.running ? "运行中 · 已执行 " + (ds.run_count || 0) + " 次" : "已停止";
        dsSpan.className = ds.running ? "chip green" : "chip dim";
      }
    }).catch(function () {});
  }

  function loadDailyHistory(container) {
    container.innerHTML = '<div class="empty">加载中…</div>';
    api.get("/v1/quant/orchestration/daily/history?limit=30&offset=0").then(function (d) {
      var runs = d.runs || [];
      if (!runs.length) {
        container.innerHTML = '<div class="empty">' +
          (d.error ? '加载失败: ' + esc(d.error) : '暂无日终闭环记录') + '</div>';
        return;
      }
      var cols = [
        { key: "ts_iso", label: "时间",
          render: function (r) { return esc(r.ts_iso || "-"); } },
        { key: "is_latest", label: "来源",
          render: function (r) {
            return r.is_latest ? '<span class="chip blue">最近运行</span>' :
                   '<span class="chip dim">历史交易</span>';
          } },
        { key: "symbol", label: "标的",
          render: function (r) {
            return r.side === "daily_cycle" ?
              '<span class="chip">日终闭环</span>' :
              '<span class="chip">' + esc(r.symbol || "-") + "</span>";
          } },
        { key: "side", label: "方向",
          render: function (r) {
            var m = { buy: "买入", sell: "卖出" };
            return '<span class="chip">' + esc(m[r.side] || r.side || "-") + "</span>";
          } },
        { key: "pnl_pct", label: "盈亏%",
          render: function (r) {
            var v = r.pnl_pct;
            if (v == null) return "-";
            var pct = (v * 100).toFixed(2);
            return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' +
              (v > 0 ? "+" : "") + pct + "%</span>";
          } },
        { key: "hold_days", label: "持仓天数",
          render: function (r) { return r.hold_days != null ? esc(r.hold_days) : "-"; } },
        { key: "params_source", label: "参数来源",
          render: function (r) {
            var m = { searched: "搜索最优", current: "当前参数" };
            return '<span class="chip">' + esc(m[r.params_source] || r.params_source || "-") + "</span>";
          } },
        { key: "apply_status", label: "治理状态",
          render: function (r) {
            if (r.is_latest && !r.apply_status) return '<span class="chip dim">-</span>';
            var m = { approved: ["已批准", "green"], awaiting_approval: ["待审批", "warn"],
                      rejected: ["已拒绝", "red"], gate_blocked: ["门禁拦截", "red"],
                      deployed: ["已部署", "green"] };
            var x = m[r.apply_status] || [r.apply_status || "-", "dim"];
            return '<span class="chip ' + x[1] + '">' + esc(x[0]) + "</span>";
          } },
        { key: "net_value", label: "净值",
          render: function (r) {
            var v = r.net_value;
            if (v == null) return "-";
            return '<span class="mono">' + esc(Number(v).toFixed(4)) + "</span>";
          } },
        { key: "monitor_closed", label: "平仓数",
          render: function (r) {
            var n = Array.isArray(r.monitor_closed) ? r.monitor_closed.length : 0;
            return n > 0 ? '<span class="chip warn">' + n + " 笔</span>" : "-";
          } },
        { key: "signal_count", label: "信号数",
          render: function (r) {
            var n = r.signal_count || 0;
            return n > 0 ? '<span class="chip blue">' + n + "</span>" : "-";
          } },
        { key: "trade_count", label: "成交数",
          render: function (r) {
            var n = r.trade_count || 0;
            return n > 0 ? '<span class="chip green">' + n + "</span>" : "-";
          } },
      ];
      ui.renderTableMobile(container, cols, runs, { titleKeys: ["ts_iso"] });
    }).catch(function (e) {
      container.innerHTML = '<div class="empty">加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── ③ 个人中心（P2：人格设定 + 画像 + 教训）──
  // ── ④ 用户管理（批次 E：创建登录账号 + 角色体系 + 首启引导）──
  function renderUsers(body) {
    body.innerHTML = "";

    // 当前登录身份
    var who = ui.el("div", "panel");
    who.appendChild(head("当前身份"));
    var wb = ui.el("div", "panel-body");
    var uid = api.currentUser ? api.currentUser() : "";
    wb.innerHTML = kv("登录用户", uid || "未登录（default_user 视图）");
    if (uid) wb.innerHTML += kvHtml("状态", '<span class="chip green">已登录</span>');
    who.appendChild(wb);
    body.appendChild(who);

    // 引导检测：系统是否已有 admin（无 admin → 显示创建首个超级用户表单）
    api.get("/v1/auth/users", null, 8000)
      .then(function (d) {
        if (d && d.bootstrap) {
          renderBootstrapPanel(body);
        } else {
          renderAdminPanel(body);
        }
      })
      .catch(function () {
        // 非引导态但请求失败（如普通用户 403）→ 渲染常规面板（列表会显示无权限）
        renderAdminPanel(body);
      });
  }

  // 首启引导：创建系统首个 admin（一次性）
  function renderBootstrapPanel(body) {
    var panel = ui.el("div", "panel");
    panel.appendChild(head("创建首个超级用户（系统引导）",
      "系统尚无 admin，创建第一个超级用户后即可管理用户与权限"));
    var pb = ui.el("div", "panel-body");
    var row = ui.el("div");
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;";
    var uname = ui.el("input", "input");
    uname.placeholder = "用户名（如 admin）";
    uname.style.flex = "1";
    var upass = ui.el("input", "input");
    upass.type = "password";
    upass.placeholder = "口令（≥4位）";
    upass.style.flex = "1";
    var btn = ui.el("button", "btn primary", "创建超级用户");
    var resultBox = ui.el("div");
    resultBox.style.cssText = "margin-top:8px;font-size:11px;color:var(--dim)";
    btn.addEventListener("click", function () {
      var u = uname.value.trim(), p = upass.value;
      if (!u || !p) { resultBox.innerHTML = '<span class="chip red">请填写用户名与口令</span>'; return; }
      btn.disabled = true; btn.textContent = "创建中…";
      api.post("/v1/auth/users/first-admin", { username: u, password: p }, 15000)
        .then(function (r) {
          resultBox.innerHTML = '<span class="chip green">已创建</span> ' + esc(r.message || "");
          // 创建后自动登录该 admin
          return api.login(u, p);
        })
        .then(function () {
          resultBox.innerHTML += '<div class="chip green">已自动登录，刷新面板…</div>';
          window.dispatchEvent(new CustomEvent("laap:auth:changed", { detail: { user: u } }));
        })
        .catch(function (e) { resultBox.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); })
        .finally(function () { btn.disabled = false; btn.textContent = "创建超级用户"; });
    });
    row.appendChild(uname); row.appendChild(upass); row.appendChild(btn);
    pb.appendChild(row);
    pb.appendChild(resultBox);
    panel.appendChild(pb);
    body.appendChild(panel);

    var tip = ui.el("div", "panel");
    tip.appendChild(head("说明"));
    var tb = ui.el("div", "panel-body");
    tb.innerHTML = '<div class="empty">首次使用引导：创建超级用户后即可登录并管理普通用户。' +
      "此入口仅在系统尚无 admin 时可用（一次性）。</div>";
    tip.appendChild(tb);
    body.appendChild(tip);
  }

  // 常规用户管理（admin 已存在）
  function renderAdminPanel(body) {
    // 创建用户（仅 admin 超级用户可用）
    var panel = ui.el("div", "panel");
    panel.appendChild(head("创建登录账号（仅 admin）", "admin 可创建用户；创建后可登录；数据按用户隔离"));
    var pb = ui.el("div", "panel-body");
    var row = ui.el("div");
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;";
    var uname = ui.el("input", "input");
    uname.placeholder = "用户名（如 alpha）";
    uname.style.flex = "1";
    var upass = ui.el("input", "input");
    upass.type = "password";
    upass.placeholder = "口令（≥4位）";
    upass.style.flex = "1";
    var roleSel = ui.el("select", "input");
    [{ v: "user", t: "普通用户" }, { v: "admin", t: "超级用户(admin)" }].forEach(function (r) {
      var o = ui.el("option", "", r.t);
      o.value = r.v;
      roleSel.appendChild(o);
    });
    var riskSel = ui.el("select", "input");
    ["balanced", "conservative", "aggressive"].forEach(function (p) {
      var o = ui.el("option", "", { balanced: "稳健", conservative: "保守", aggressive: "进攻" }[p]);
      o.value = p;
      riskSel.appendChild(o);
    });
    var btn = ui.el("button", "btn primary", "创建用户");
    var resultBox = ui.el("div");
    resultBox.style.cssText = "margin-top:8px;font-size:11px;color:var(--dim)";
    btn.addEventListener("click", function () {
      var u = uname.value.trim(), p = upass.value;
      if (!u || !p) { resultBox.innerHTML = '<span class="chip red">请填写用户名与口令</span>'; return; }
      btn.disabled = true; btn.textContent = "创建中…";
      api.post("/v1/auth/users", {
        username: u, password: p,
        role: roleSel.value, risk_profile: riskSel.value,
      }, 15000)
        .then(function (r) {
          resultBox.innerHTML = '<span class="chip green">已创建</span> ' + esc(r.message || "");
          uname.value = ""; upass.value = "";
          loadUsersList();
        })
        .catch(function (e) { resultBox.innerHTML = '<span class="chip red">失败</span> ' + esc(e.message); })
        .finally(function () { btn.disabled = false; btn.textContent = "创建用户"; });
    });
    row.appendChild(uname); row.appendChild(upass); row.appendChild(roleSel);
    row.appendChild(riskSel); row.appendChild(btn);
    pb.appendChild(row);
    pb.appendChild(resultBox);
    panel.appendChild(pb);
    body.appendChild(panel);

    // 用户列表（仅 admin 可见）
    var listPanel = ui.el("div", "panel");
    listPanel.appendChild(head("用户列表（仅 admin）"));
    var lb = ui.el("div", "panel-body");
    lb.id = "auth-users-list";
    lb.innerHTML = '<div class="empty">加载中…</div>';
    listPanel.appendChild(lb);
    body.appendChild(listPanel);
    loadUsersList(lb);

    // 登录提示
    var tip = ui.el("div", "panel");
    tip.appendChild(head("说明"));
    var tb = ui.el("div", "panel-body");
    tb.innerHTML = '<div class="empty">点击顶栏「未登录 / 用户徽章」弹出登录框。' +
      "登录后所有面板数据（交易/自选股/人格/教训）按用户隔离。普通用户无用户管理权限。</div>";
    tip.appendChild(tb);
    body.appendChild(tip);
  }

  function loadUsersList(bodyEl) {
    var lb = bodyEl || document.getElementById("auth-users-list");
    if (!lb) return;
    api.get("/v1/auth/users", null, 8000).then(function (d) {
      var users = d.users || [];
      if (!users.length) { lb.innerHTML = '<div class="empty">暂无用户</div>'; return; }
      var rows = users.map(function (u) {
        return {
          user_id: u.user_id,
          role: u.role,
          risk_profile: ({ balanced: "稳健", conservative: "保守", aggressive: "进攻", custom: "自定义" }[u.risk_profile] || u.risk_profile),
        };
      });
      ui.renderTable(lb, [
        { key: "user_id", label: "用户名" },
        { key: "role", label: "角色", render: function (r) {
          return r.role === "admin"
            ? '<span class="chip">超级用户</span>'
            : '<span class="chip gray">普通用户</span>';
        } },
        { key: "risk_profile", label: "人格" },
      ], rows);
    }).catch(function (e) {
      lb.innerHTML = '<div class="empty">' + esc(e.message || "加载失败") + "</div>";
    });
  }

  function renderProfile(body) {
    body.innerHTML = "";

    // 人格设定区（P2）
    var personaPanel = ui.el("div", "panel");
    personaPanel.appendChild(head("人格设定（保守/稳健/进攻 预设锁定 · 自定义可调 → 影响全局风控与策略灵敏度）"));
    var pbx = ui.el("div", "panel-body");
    pbx.id = "profile-persona";
    pbx.innerHTML = '<div class="empty">加载中…</div>';
    personaPanel.appendChild(pbx);
    body.appendChild(personaPanel);
    loadPersonality(pbx);

    // 交易自我画像
    var panel = ui.el("div", "panel");
    panel.appendChild(head("交易自我画像（TradingSelf）"));
    var pb = ui.el("div", "panel-body");
    pb.id = "profile-body";
    pb.innerHTML = '<div class="empty">加载中…</div>';
    panel.appendChild(pb);
    body.appendChild(panel);

    api.get("/v1/quant/self/status").then(function (d) {
      var html = "";
      html += kv("人格预设", d.personality_preset || "-");
      html += kv("身份声明", (d.identity || "").slice(0, 120) || "-");
      html += kv("风险偏好", safeNum(d.trading_identity && d.trading_identity.risk_appetite));
      html += kv("纪律", safeNum(d.trading_identity && d.trading_identity.discipline));
      html += kv("单标的仓位上限", safeNum(d.trading_identity && d.trading_identity.position_scale_max));
      html += kv("止损默认", safeNum(d.trading_identity && d.trading_identity.stop_loss_default));
      html += kv("自我模型经历", d.self_model && d.self_model.total_actions != null ? d.self_model.total_actions : "-");
      html += kv("记忆教训数", d.memory_lessons != null ? d.memory_lessons : "-");
      pb.innerHTML = html || '<div class="empty">无画像数据</div>';
    }).catch(function (e) {
      pb.innerHTML = '<div class="empty">画像加载失败: ' + esc(e.message) + "</div>";
    });

    // 记忆教训
    var lessonsPanel = ui.el("div", "panel");
    lessonsPanel.appendChild(head("记忆教训"));
    var lb = ui.el("div", "panel-body");
    lb.id = "profile-lessons";
    lb.innerHTML = '<div class="empty">加载中…</div>';
    lessonsPanel.appendChild(lb);
    body.appendChild(lessonsPanel);

    api.get("/v1/quant/lessons").then(function (rows) {
      var list = (rows && rows.lessons) || rows || [];
      if (!list.length) { lb.innerHTML = '<div class="empty">暂无教训</div>'; return; }
      ui.renderTable(lb, [
        { key: "lesson_type", label: "类型", render: function (r) { return r.lesson_type ? '<span class="chip yellow">' + esc(r.lesson_type) + "</span>" : "-"; } },
        { key: "lesson", label: "教训", render: function (r) { return '<span title="' + esc(r.lesson) + '">' + esc((r.lesson || "").slice(0, 60)) + "</span>"; } },
        { key: "pnl_pct", label: "盈亏%", render: function (r) {
          if (r.pnl_pct == null) return "-";
          var v = Number(r.pnl_pct) * 100;
          return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
        } },
        { key: "trade_id", label: "关联成交" },
      ], list.slice(0, 30));
    }).catch(function (e) { lb.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });

    // P4 策略诊断报告（LLM 复盘分析）
    var diagPanel = ui.el("div", "panel");
    diagPanel.appendChild(head("策略诊断报告（LLM 复盘分析）", "P4：系统反复犯什么错 → 改进建议"));
    var dbx = ui.el("div", "panel-body");
    dbx.id = "profile-diagnosis";
    dbx.innerHTML = '<div class="empty">加载中…</div>';
    diagPanel.appendChild(dbx);
    body.appendChild(diagPanel);

    api.get("/v1/quant/diagnosis").then(function (d) {
      var diag = d.diagnosis;
      if (!diag) {
        dbx.innerHTML = '<div class="empty">暂无诊断样本（需先有平仓复盘）</div>';
        return;
      }
      var html = "";
      html += kv("复盘样本数", d.reviews_count != null ? d.reviews_count : "-");
      html += kv("核心问题", diag.top_issue || "-");
      html += kv("改进建议", diag.advice || "-");
      var patterns = diag.patterns || [];
      if (patterns.length) {
        html += kv("错误模式", patterns.map(function (p) {
          return '<span class="chip yellow">' + esc(p) + "</span>";
        }).join(" "));
      }
      html += kv("来源", diag.used_fallback ? '<span class="chip red">启发式/无 LLM</span>' : '<span class="chip">LLM</span>');
      dbx.innerHTML = html || '<div class="empty">无诊断数据</div>';
    }).catch(function (e) { dbx.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }

  // ── P2 人格设定 ──
  function loadPersonality(box) {
    api.get("/v1/quant/personality").then(function (d) {
      box.innerHTML = "";
      var presets = d.presets || [];
      var active = d.active || {};
      var baseline = d.baseline || {};

      // 当前人格状态条（醒目标识当前已选类型）
      var curBar = ui.el("div");
      curBar.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:12px;" +
        "padding:8px 12px;border-radius:8px;background:rgba(59,130,246,0.10);" +
        "border:1px solid var(--accent);font-size:13px;flex-wrap:wrap;";
      curBar.appendChild(ui.el("span", "chip blue", "当前人格"));
      curBar.appendChild(ui.el("b", null, esc(active.name || "-")));
      if (active.mode === "custom") {
        curBar.appendChild(ui.el("span", "dim", "（自定义 · 参数可调）"));
      } else {
        curBar.appendChild(ui.el("span", "dim", "（系统预设 · 参数不可改）"));
      }
      curBar.appendChild(ui.el("span", "dim",
        "风控 ×" + esc(String(active.risk_scale)) +
        " · 灵敏度 ×" + esc(String(active.sensitivity_scale))));
      box.appendChild(curBar);

      // 预设卡
      var pRow = ui.el("div", "preset-row");
      presets.forEach(function (p) {
        pRow.appendChild(presetCard(p, active));
      });
      box.appendChild(pRow);

      // 自定义人格（滑杆）
      var isCustomActive = active.mode === "custom";
      var customPanel = ui.el("div");
      customPanel.style.cssText = "margin-top:12px;border:1px solid " +
        (isCustomActive ? "var(--accent)" : "var(--border)") +
        ";border-radius:8px;padding:10px 12px;background:" +
        (isCustomActive ? "rgba(59,130,246,0.06)" : "transparent") + ";";
      var customHead = ui.el("div");
      customHead.style.cssText = "display:flex;align-items:center;gap:8px;";
      customHead.appendChild(ui.el("span", null, "自定义人格（可调整五维 traits）"));
      if (isCustomActive) customHead.appendChild(ui.el("span", "chip blue", "当前使用中"));
      customPanel.appendChild(customHead);
      var sliders = ui.el("div");
      sliders.style.cssText = "margin-top:6px;";
      var traits = (active.mode === "custom" ? active.traits : { curiosity: 0.5, loyalty: 0.5, playfulness: 0.5, risk_appetite: active.risk_appetite });
      var sliderKeys = [
        { key: "curiosity", label: "好奇(curiosity)" },
        { key: "loyalty", label: "忠诚(loyalty)" },
        { key: "playfulness", label: "活泼(playfulness)" },
        { key: "risk_appetite", label: "风险偏好(可覆盖)" },
      ];
      var sliderVals = {};
      sliderKeys.forEach(function (s) {
        sliderVals[s.key] = traits[s.key] != null ? Number(traits[s.key]) : 0.5;
        sliders.appendChild(sliderRow(s, sliderVals));
      });
      customPanel.appendChild(sliders);
      var saveCustomBtn = ui.el("button", "btn primary", "保存自定义人格");
      saveCustomBtn.style.cssText = "margin-top:8px;";
      saveCustomBtn.addEventListener("click", function () {
        var t = {};
        Object.keys(sliderVals).forEach(function (k) { t[k] = sliderVals[k]; });
        api.post("/v1/quant/personality", { custom: { traits: t } }, 20000)
          .then(function (r) {
            ui.toast("自定义人格已生效");
            loadPersonality(box);
          })
          .catch(function (e) { ui.toast("保存失败: " + e.message, "err"); });
      });
      customPanel.appendChild(saveCustomBtn);
      box.appendChild(customPanel);

      // 生效风控阈值
      var effPanel = ui.el("div");
      effPanel.style.cssText = "margin-top:12px;";
      effPanel.appendChild(ui.el("div", null, '生效风控阈值（基线 × 人格乘数 ' + active.risk_scale + '）'));
      var effBox = ui.el("div", "effective-risk");
      effBox.style.cssText = "margin-top:6px;";
      ["MAX_POS_PER_STOCK", "MAX_TOTAL_POS", "MAX_DAILY_LOSS_PCT", "MAX_STOP_LOSS_PCT"].forEach(function (k) {
        var base = baseline[k];
        var cur = active.effective_risk && active.effective_risk[k];
        var item = ui.el("div", "er-item");
        item.innerHTML = "<b>" + esc(k) + "</b>" +
          '<span class="baseline">' + esc(pct2(base)) + "</span>" +
          '<span class="cur">' + esc(pct2(cur)) + "</span>";
        effBox.appendChild(item);
      });
      effPanel.appendChild(effBox);
      box.appendChild(effPanel);

      // derived 摘要
      var dv = ui.el("div");
      dv.style.cssText = "margin-top:12px;font-size:12px;color:var(--dim);";
      dv.innerHTML = "风险偏好 " + esc(pct2(active.risk_appetite)) +
        " · 仓位上限 " + esc(pct2(active.derived && active.derived.position_scale_max)) +
        " · 止损默认 " + esc(pct2(active.derived && active.derived.stop_loss_default)) +
        " · 灵敏度 ×" + esc(String(active.sensitivity_scale));
      box.appendChild(dv);
    }).catch(function (e) {
      box.innerHTML = '<div class="empty">人格加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function presetCard(p, active) {
    var isActive = active.mode === "preset" && active.preset_id === p.id;
    var card = ui.el("div", "preset-card" + (isActive ? " active" : ""));
    var head = ui.el("div", "pc-name");
    head.appendChild(ui.el("span", null, esc(p.name)));
    if (isActive) head.appendChild(ui.el("span", "chip blue", "当前使用中"));
    head.appendChild(ui.el("span", "pc-lock", "系统预设 · 不可改"));
    card.appendChild(head);
    var t = ui.el("div", "pc-traits");
    t.textContent = "traits: " + JSON.stringify(p.traits || {});
    card.appendChild(t);
    var s = ui.el("div", "pc-scale");
    s.textContent = "风控 ×" + p.risk_scale + " · 灵敏度 ×" + p.sensitivity_scale;
    card.appendChild(s);
    card.addEventListener("click", function () {
      if (active.mode === "preset" && active.preset_id === p.id) return;
      api.post("/v1/quant/personality", { preset: p.id }, 20000)
        .then(function () {
          ui.toast("人格已切换：" + p.name + "（风控阈值与策略灵敏度已更新）");
          loadPersonality(card.parentElement.parentElement);
        })
        .catch(function (e) { ui.toast("切换失败: " + e.message, "err"); });
    });
    return card;
  }

  function sliderRow(s, vals) {
    var row = ui.el("div", "slider-row");
    row.appendChild(ui.el("label", null, s.label));
    var range = ui.el("input");
    range.type = "range";
    range.min = 0; range.max = 1; range.step = 0.05;
    range.value = String(vals[s.key]);
    range.addEventListener("input", function () {
      vals[s.key] = Number(range.value);
      valEl.textContent = Number(range.value).toFixed(2);
    });
    row.appendChild(range);
    var valEl = ui.el("span", "val", Number(vals[s.key]).toFixed(2));
    row.appendChild(valEl);
    return row;
  }

  function pct2(v) {
    if (v === undefined || v === null || v === "") return "-";
    return (Number(v) * 100).toFixed(2) + "%";
  }

  function safeNum(v) {
    if (v === undefined || v === null || v === "") return "-";
    return typeof v === "number" ? Number(v).toFixed(3) : String(v);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.settings = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

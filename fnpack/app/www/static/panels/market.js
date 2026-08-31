/* LAAP 量化控制台 — panels/market.js
 * M2 行情研究（P3 扩展）：两个 tab
 *   ① 自选股    — 用户自选列表（CRUD），WS tick 实时价，行点击详情
 *   ② 政策自选  — 记忆中心政策 → LLM 解读（领域/行业/热点/上游）→ 参考股票（CRUD），
 *                 点击股票显示基本信息，可「加入自选股」
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var tickMap = {};     // symbol -> tick payload（WS 实时）
  var stockNames = {};  // symbol -> 中文名
  var activeTab = "watchlist";
  // 自选股排序状态（本地排序 + localStorage 缓存）
  var wlSort = { key: "", dir: 1 };
  try {
    wlSort = JSON.parse(localStorage.getItem("laap.watchlist.sort") || '{"key":"","dir":1}') || { key: "", dir: 1 };
  } catch (e) { wlSort = { key: "", dir: 1 }; }
  var currentWlItems = [];
  var currentPolicyPicks = [];   // 政策自选股内存缓存（WS 节流重渲染数据源）
  var lastWlReload = 0;          // 自选股表整表重拉节流（15s）
  var lastPolicyReload = 0;      // 政策自选表整表重拉节流（15s）
  var _policyPage = 1;           // 政策自选股批次分页：当前页（客户端）
  var _policyPageSize = 10;      // 政策自选股批次分页：每页批次行数（客户端）
  var wlSnap = {}, wlSnapTs = 0;  // 富化行情快照缓存（20s 节流，供自选股富化列数据源）
  function ensureWatchlistSnapshot(items) {
    var symbols = (items || []).map(function (i) { return i.symbol; }).filter(Boolean);
    if (!symbols.length) return Promise.resolve();
    var now = Date.now() / 1000;
    if (now - wlSnapTs < 20) return Promise.resolve();  // 节流：20s 内复用已取到的快照
    return api.get("/v1/quant/market/snapshot", { symbols: symbols.join(",") })
      .then(function (d) {
        var items2 = d.items || [];
        wlSnap = {};
        items2.forEach(function (it) { wlSnap[it.symbol] = it; });
        wlSnapTs = now;
      }).catch(function () {});  // 快照失败不阻塞表格渲染
  }
  var currentWlOnChanged = null;

  // 自选股列定义（key 即排序字段；noSort=不可排序）
  var WL_COLS = [
    { key: "symbol", label: "标的", noSort: true },
    { key: "price", label: "现价" },
    { key: "change_pct", label: "涨跌" },
    { key: "since_pct", label: "自选以来涨跌" },
    { key: "radar", label: "雷达", noSort: true },
    { key: "trend_pct", label: "走势" },
    { key: "volume", label: "成交量" },
    { key: "turnover", label: "换手率" },
    { key: "high", label: "最高" },
    { key: "low", label: "最低" },
    { key: "open", label: "今开" },
    { key: "prev_close", label: "昨收" },
    { key: "pe", label: "市盈率" },
    { key: "pb", label: "市净率" },
    { key: "total_mv", label: "总市值" },
    { key: "note", label: "备注", noSort: true },
    { key: "_op", label: "操作", noSort: true },
  ];

  function esc(s) { return ui.esc(s); }

  function render(root) {
    root.innerHTML = "";

    // 顶部 tab：自选股 / 政策自选 / 短线评分
    var tabBar = ui.el("div");
    tabBar.style.cssText = "display:flex;gap:6px;margin-bottom:10px;";
    var wTab = ui.el("button", "btn primary", "自选股");
    var pTab = ui.el("button", "btn", "政策自选");
    var sTab = ui.el("button", "btn", "短线评分");
    var wrap = ui.el("div");
    wrap.id = "market-wrap";
    tabBar.appendChild(wTab);
    tabBar.appendChild(pTab);
    tabBar.appendChild(sTab);
    root.appendChild(tabBar);
    root.appendChild(wrap);

    wTab.addEventListener("click", function () {
      activeTab = "watchlist";
      wTab.className = "btn primary"; pTab.className = "btn"; sTab.className = "btn";
      loadWatchlistTab(wrap);
    });
    pTab.addEventListener("click", function () {
      activeTab = "policy";
      wTab.className = "btn"; pTab.className = "btn primary"; sTab.className = "btn";
      loadPolicyTab(wrap);
    });
    sTab.addEventListener("click", function () {
      activeTab = "short_term";
      wTab.className = "btn"; pTab.className = "btn"; sTab.className = "btn primary";
      loadShortTermTab(wrap);
    });

    // 标的名缓存（dashboard/init）
    api.get("/v1/quant/dashboard/init").then(function (d) {
      stockNames = d.stock_names || {};
    }).catch(function () {});

    loadWatchlistTab(wrap);

    // WS 实时 tick：按当前 tab 刷新对应表
    window.LAAP.ws.on(function (ev) {
      var t = ev.type || "";
      var p = ev.payload || {};
      if (t.indexOf("market.tick.") !== 0) return;
      tickMap[p.symbol] = p;
      var wrapEl = document.getElementById("market-wrap");
      if (!wrapEl) return;
      if (activeTab === "watchlist") {
        refreshWatchlistTable(wrapEl);
      } else if (activeTab === "short_term") {
        // 短线评分 tab：WS tick 不实时刷新（已由定时器驱动），静默忽略
      } else {
        refreshPolicyPicksTable(wrapEl);
      }
    });
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  // ════════════ ① 自选股 tab ════════════
  function loadWatchlistTab(wrap) {
    wrap.innerHTML = '<div class="empty">加载中…</div>';
    api.get("/v1/quant/watchlist").then(function (d) {
      wrap.innerHTML = "";
      var items = d.items || [];

      // 工具条：添加自选
      var bar = ui.el("div");
      bar.style.cssText = "display:flex;gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap;";
      var symInput = ui.el("input", "input");
      symInput.id = "wl-symbol";
      symInput.placeholder = "代码，如 600519";
      symInput.style.width = "130px";
      var noteInput = ui.el("input", "input");
      noteInput.id = "wl-note";
      noteInput.placeholder = "备注（可选）";
      noteInput.style.width = "200px";
      var addBtn = ui.el("button", "btn primary", "加入自选");
      bar.appendChild(symInput);
      bar.appendChild(noteInput);
      bar.appendChild(addBtn);
      wrap.appendChild(bar);
      addBtn.addEventListener("click", function () {
        var s = symInput.value.trim();
        if (!s) { ui.toast("请输入代码", "warn"); return; }
        api.post("/v1/quant/watchlist", { symbol: s, note: noteInput.value.trim() }, 20000)
          .then(function () {
            ui.toast("已加入自选 " + s);
            symInput.value = ""; noteInput.value = "";
            loadWatchlistTab(wrap);
          })
          .catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
      });

      // 表格
      var panel = ui.el("div", "panel");
      panel.appendChild(head("自选股（" + items.length + " 只）"));
      var body = ui.el("div", "panel-body");
      body.id = "market-watchlist-body";
      panel.appendChild(body);
      wrap.appendChild(panel);
      ensureWatchlistSnapshot(items).then(function () {
        renderWatchlistTable(body, items, function () { loadWatchlistTab(wrap); });
      });
    }).catch(function (e) {
      wrap.innerHTML = '<div class="empty">自选股加载失败: ' + esc(e.message) + "</div>";
    });
  }

  function renderWatchlistTable(body, items, onChanged) {
    if (!items.length) {
      body.innerHTML = "";
      var emptyBox = ui.el("div");
      emptyBox.appendChild(ui.el("div", "empty", "暂无自选股——输入代码加入，或一键导入当前持仓"));
      var importBtn = ui.el("button", "btn primary", "一键导入持仓为自选");
      importBtn.style.cssText = "margin-top:8px;";
      importBtn.addEventListener("click", function () {
        api.get("/v1/quant/account").then(function (a) {
          var syms = (a.positions || []).map(function (p) { return p.symbol; });
          if (!syms.length) { ui.toast("暂无持仓可导入", "warn"); return; }
          Promise.all(syms.map(function (s) {
            return api.post("/v1/quant/watchlist", { symbol: s, note: "持仓导入" }, 20000);
          })).then(function () {
            ui.toast("已导入 " + syms.length + " 只持仓为自选");
            onChanged();
          }).catch(function (e) { ui.toast("导入失败: " + e.message, "err"); });
        }).catch(function (e) { ui.toast("账户读取失败: " + e.message, "err"); });
      });
      var tip = ui.el("div", "dim", "也可到「政策自选」tab 解读政策后一键加入自选");
      tip.style.cssText = "margin-top:8px;font-size:11px;";
      emptyBox.appendChild(importBtn);
      emptyBox.appendChild(tip);
      body.appendChild(emptyBox);
      return;
    }
    // 合并 watchlist 项 + 实时 tick，构建可排序行
    currentWlItems = items;
    currentWlOnChanged = onChanged;
    var rows = items.map(function (i) {
      var t = tickMap[i.symbol] || {};
      var snap = wlSnap[i.symbol] || {};
      var price = t.price != null ? Number(t.price) :
                  (snap.price != null ? Number(snap.price) : null);
      var chg = t.change_pct != null ? Number(t.change_pct) :
                (snap.change_pct != null ? Number(snap.change_pct) : null);
      var entry = i.entry_price ? Number(i.entry_price) : 0;
      return {
        symbol: i.symbol, name: stockNames[i.symbol] || snap.name || "",
        wl_source: i.source, note: i.note || "",
        price: price,
        change_pct: chg,
        since_pct: (entry > 0 && price) ? ((price - entry) / entry * 100) : null,
        trend_pct: i.trend_pct != null ? Number(i.trend_pct) : (chg != null ? chg : null),
        volume: t.volume != null ? Number(t.volume) :
                (snap.volume != null ? Number(snap.volume) : null),
        turnover: t.turnover != null ? Number(t.turnover) :
                  (snap.turnover != null ? Number(snap.turnover) : null),
        high: t.high != null ? Number(t.high) :
              (snap.high != null ? Number(snap.high) : null),
        low: t.low != null ? Number(t.low) :
             (snap.low != null ? Number(snap.low) : null),
        open: t.open != null ? Number(t.open) :
              (snap.open != null ? Number(snap.open) : null),
        prev_close: t.prev_close != null ? Number(t.prev_close) :
                    (snap.prev_close != null ? Number(snap.prev_close) : null),
        pe: t.pe != null ? Number(t.pe) :
            (snap.pe != null ? Number(snap.pe) : null),
        pb: t.pb != null ? Number(t.pb) :
            (snap.pb != null ? Number(snap.pb) : null),
        total_mv: t.total_mv != null ? Number(t.total_mv) :
                  (snap.total_mv != null ? Number(snap.total_mv) : null),
        is_limit_up: t.is_limit_up, is_limit_down: t.is_limit_down,
        used_fallback: t.used_fallback,
      };
    });
    // 本地排序（状态缓存 localStorage）
    if (wlSort.key) {
      rows.sort(function (a, b) {
        var va = a[wlSort.key], vb = b[wlSort.key];
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va > vb ? 1 : va < vb ? -1 : 0) * wlSort.dir;
      });
    }
    body.innerHTML = "";
    body.appendChild(buildWatchlistTable(rows, onChanged));
  }

  // 自选股可排序表格（表头点击顺/逆排序，本地排序）
  function buildWatchlistTable(rows, onChanged) {
    var wrap = ui.el("div", "table-wrap sticky-first");   // 首列冻结（横向滚动时第一列固定）
    var table = ui.el("table");
    var thead = ui.el("thead");
    var trh = ui.el("tr");
    WL_COLS.forEach(function (c) {
      var arrow = wlSort.key === c.key ? (wlSort.dir === 1 ? " ▲" : " ▼") : "";
      var th = ui.el("th", null, c.label + arrow);
      if (!c.noSort) {
        th.style.cursor = "pointer";
        th.style.userSelect = "none";
        th.addEventListener("click", function () {
          if (wlSort.key === c.key) wlSort.dir = -wlSort.dir;
          else { wlSort.key = c.key; wlSort.dir = 1; }
          try { localStorage.setItem("laap.watchlist.sort", JSON.stringify(wlSort)); } catch (e) {}
          renderWatchlistTable(document.getElementById("market-watchlist-body"),
            currentWlItems, currentWlOnChanged);
        });
      }
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    table.appendChild(thead);
    var tbody = ui.el("tbody");
    rows.forEach(function (r, i) {
      var tr = ui.el("tr");
      WL_COLS.forEach(function (c, j) {
        var td = ui.el("td");
        td.innerHTML = watchlistCellHtml(c.key, r);
        // 冻结首列：行背景对齐（奇行 panel 底 + 偶行叠加斑马纹），横向滚动时不穿帮
        if (j === 0) {
          td.style.background = (i % 2 === 1)
            ? "linear-gradient(0deg, rgba(255,255,255,0.02), rgba(255,255,255,0.02)), var(--panel)"
            : "var(--panel)";
          td.style.boxShadow = "2px 0 4px rgba(0,0,0,.35)";
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);

    // 操作绑定
    wrap.querySelectorAll("button[data-open]").forEach(function (b) {
      b.addEventListener("click", function () { openDetail(b.dataset.open); });
    });
    wrap.querySelectorAll("button[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        api.del("/v1/quant/watchlist/" + encodeURIComponent(b.dataset.del), 20000)
          .then(function () { ui.toast("已移除 " + b.dataset.del); onChanged(); })
          .catch(function (e) {
            if (e.message && e.message.indexOf("pool item") !== -1) {
              ui.toast("该标的是池内标的（STOCK_LIST），需编辑 .env 移除", "warn");
            } else {
              ui.toast("移除失败: " + e.message, "err");
            }
          });
      });
    });
    return wrap;
  }

  function watchlistCellHtml(key, r) {
    switch (key) {
      case "symbol": {
        var src = r.wl_source === "extra" ? ' <span class="chip yellow">额外</span>' : "";
        return esc(r.symbol) + (r.name ? " <span class='chip'>" + esc(r.name) + "</span>" : "") + src;
      }
      case "price": return r.price != null ? '<span class="price">' + r.price.toFixed(2) + "</span>" : "-";
      case "change_pct": return ui.chgTxt(r.change_pct);
      case "since_pct": return r.since_pct != null
        ? '<span class="' + (r.since_pct > 0 ? "up" : r.since_pct < 0 ? "down" : "") + '">' +
          (r.since_pct > 0 ? "+" : "") + r.since_pct.toFixed(2) + "%</span>" : "-";
      case "radar": return radarHtml(r);
      case "trend_pct": return trendHtml(r.trend_pct);
      case "volume": return r.volume != null ? fmtVol(r.volume) : "-";
      case "turnover": return r.turnover != null ? r.turnover.toFixed(2) + "%" : "-";
      case "high": return r.high != null ? r.high.toFixed(2) : "-";
      case "low": return r.low != null ? r.low.toFixed(2) : "-";
      case "open": return r.open != null ? r.open.toFixed(2) : "-";
      case "prev_close": return r.prev_close != null ? r.prev_close.toFixed(2) : "-";
      case "pe": return r.pe != null && r.pe > 0 ? r.pe.toFixed(2) : "-";
      case "pb": return r.pb != null && r.pb > 0 ? r.pb.toFixed(2) : "-";
      case "total_mv": return r.total_mv != null ? fmtMv(r.total_mv) : "-";
      case "note": return r.note ? '<span title="' + esc(r.note) + '">' + esc(r.note.slice(0, 12)) + "</span>" : "-";
      case "_op":
        var delBtn = r.wl_source === "extra"
          ? '<button class="btn" data-del="' + esc(r.symbol) + '">移除</button>'
          : '<span class="dim" style="font-size:11px">池内标的，编辑 .env 移除</span>';
        return '<button class="btn" data-open="' + esc(r.symbol) + '">详情</button> ' + delBtn;
      default: return "-";
    }
  }

  // 雷达：异动徽章（涨停/跌停/降级/大幅异动/放量/RSI超买超卖）
  function radarHtml(r) {
    var m = [];
    if (r.is_limit_up) m.push('<span class="tag lu">涨停</span>');
    if (r.is_limit_down) m.push('<span class="tag ld">跌停</span>');
    if (r.used_fallback) m.push('<span class="tag fb">降级</span>');
    if (r.change_pct != null && Math.abs(r.change_pct) >= 5) m.push('<span class="tag src">异动</span>');
    if (r.turnover != null && r.turnover >= 10) m.push('<span class="tag">放量</span>');
    // P1 round1: RSI 超买/超卖标签（monitor_positions 新增 RSI 退出条件）
    if (r.rsi != null) {
      if (r.rsi > 70) m.push('<span class="tag" style="background:#dc2626;color:#fff">RSI超买' + r.rsi.toFixed(0) + '</span>');
      else if (r.rsi < 30) m.push('<span class="tag" style="background:#16a34a;color:#fff">RSI超卖' + r.rsi.toFixed(0) + '</span>');
    }
    return m.join("") || "-";
  }
  function trendHtml(v) {
    if (v == null) return "-";
    var cls = v > 0 ? "up" : v < 0 ? "down" : "";
    var arrow = v > 0 ? "↗" : v < 0 ? "↘" : "→";
    return '<span class="' + cls + '">' + arrow + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
  }
  function fmtVol(v) { return v >= 100000 ? (v / 10000).toFixed(1) + "万" : v; }
  function fmtMv(v) { return v >= 10000 ? (v / 10000).toFixed(1) + "万亿" : v.toFixed(1) + "亿"; }

  function refreshWatchlistTable(wrap) {
    var body = wrap.querySelector("#market-watchlist-body");
    if (!body) return;
    var now = Date.now();
    if (now - lastWlReload < 15000) {
      // 节流：15s 内用内存缓存直接重渲染（tickMap 已带最新行情），不重拉后端
      if (currentWlItems.length) {
        renderWatchlistTable(body, currentWlItems, currentWlOnChanged);
      }
      return;
    }
    lastWlReload = now;
    api.get("/v1/quant/watchlist").then(function (d) {
      var items = d.items || [];
      ensureWatchlistSnapshot(items).then(function () {
        renderWatchlistTable(body, items, function () { loadWatchlistTab(wrap); });
      });
    }).catch(function () {});
  }

  // ════════════ ② 政策自选 tab ════════════
  function loadPolicyTab(wrap) {
    wrap.innerHTML = '<div class="empty">加载中…</div>';
    // 并行：政策列表 + 政策自选股
    Promise.all([
      api.get("/v1/quant/memory/archive", { kind: "policy", limit: 30 }),
      api.get("/v1/quant/policy/picks"),
    ]).then(function (rs) {
      wrap.innerHTML = "";
      var policies = rs[0].items || [];
      var picks = rs[1].items || [];

      // 政策列表 + 解读
      var pPanel = ui.el("div", "panel");
      pPanel.appendChild(head("记忆中心政策（点击解读 → 提取关注方向）"));
      var pb = ui.el("div", "panel-body");
      pb.id = "policy-list";
      pPanel.appendChild(pb);
      wrap.appendChild(pPanel);
      if (!policies.length) {
        pb.innerHTML = '<div class="empty">暂无政策——请先在「记忆中心 → 档案 → 政策」上传政策内容</div>';
      } else {
        policies.forEach(function (pol) {
          pb.appendChild(ui.el("div", "archive-item", null));
          var row = pb.lastChild;
          row.innerHTML = "<div class='ai-title'>" + esc(pol.sector || "-") + " · " + esc(String(pol.id || "").slice(0, 8)) + "</div>" +
            "<div class='ai-meta'><button class='btn' data-analyze='" + esc(pol.id) + "'>解读</button></div>";
          row.addEventListener("click", function (e) {
            if (e.target.dataset && e.target.dataset.analyze) {
              analyzePolicy(wrap, e.target.dataset.analyze, pol.sector);
            }
          });
        });
      }

      // 解读结果区（动态）
      var anaBox = ui.el("div");
      anaBox.id = "policy-analyze";
      wrap.appendChild(anaBox);
      // 政策候选池（本池持久化·从记忆链召回）
      var candBox = ui.el("div");
      candBox.id = "policy-candidates";
      wrap.appendChild(candBox);

      // 政策自选股表
      var picksPanel = ui.el("div", "panel");
      picksPanel.appendChild(head("政策自选股（参考 · CRUD）"));
      var picksBody = ui.el("div", "panel-body");
      picksBody.id = "policy-picks-body";
      picksPanel.appendChild(picksBody);
      wrap.appendChild(picksPanel);
      renderPicksTable(picksBody, picks, function () { loadPolicyTab(wrap); });

      // 工具条：回测tab + 清理过期
      var toolsBar = ui.el("div");
      toolsBar.style.cssText = "display:flex;gap:6px;margin-top:8px;align-items:center;";
      var backtestBtn = ui.el("button", "btn", "政策信号回测");
      var cleanBtn = ui.el("button", "btn", "清理过期条目");
      toolsBar.appendChild(backtestBtn);
      toolsBar.appendChild(cleanBtn);
      wrap.appendChild(toolsBar);
      backtestBtn.addEventListener("click", function () {
        showPolicyBacktest(wrap, picks.map(function (p) { return p.symbol; }));
      });
      cleanBtn.addEventListener("click", function () {
        api.get("/v1/quant/policy/picks", { page: 1, page_size: 500, include_expired: 1 }).then(function (d) {
          var expired = (d.items || []).filter(function (i) {
            return i.expire_ts && parseFloat(i.expire_ts) < Date.now() / 1000;
          });
          if (!expired.length) { ui.toast("无过期条目"); return; }
          if (!confirm("确认清理 " + expired.length + " 条过期政策自选股？")) return;
          var ids = expired.map(function (i) { return i.id; }).join(",");
          api.del("/v1/quant/policy/picks/batch?ids=" + encodeURIComponent(ids), 15000)
            .then(function () { ui.toast("已清理 " + expired.length + " 条过期条目"); loadPolicyTab(wrap); })
            .catch(function (e) { ui.toast("清理失败: " + e.message, "err"); });
        });
      });
      var bar = ui.el("div");
      bar.style.cssText = "display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap;";
      var sIn = ui.el("input", "input"); sIn.placeholder = "代码"; sIn.style.width = "100px";
      var secIn = ui.el("input", "input"); secIn.placeholder = "关联政策/领域"; secIn.style.width = "150px";
      var dirIn = ui.el("input", "input"); dirIn.placeholder = "方向（利好/关注）"; dirIn.style.width = "120px";
      var addBtn = ui.el("button", "btn primary", "添加政策自选股");
      bar.appendChild(sIn); bar.appendChild(secIn); bar.appendChild(dirIn); bar.appendChild(addBtn);
      wrap.appendChild(bar);
      addBtn.addEventListener("click", function () {
        if (!sIn.value.trim()) { ui.toast("请输入代码", "warn"); return; }
        addPolicyPick({
          symbol: sIn.value.trim(), sector: secIn.value.trim(),
          direction: dirIn.value.trim(), policy_hash: "",
        }, null, function () {
          sIn.value = ""; secIn.value = ""; dirIn.value = "";
          loadPolicyTab(wrap);
        });
      });
    refreshPolicyCandidates(wrap);
    }).catch(function (e) {
      wrap.innerHTML = '<div class="empty">政策自选加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── 短线评分 tab ───────────────────────────────────────
  var lastShortScoreData = null;
  var shortScoreTimer = null;

  function loadShortTermTab(wrap) {
    wrap.innerHTML = '<div class="empty">加载中…</div>';
    if (shortScoreTimer) clearInterval(shortScoreTimer);
    function doLoad() {
      api.get("/v1/quant/market/morning_score", { top_n: 50 }, 20000)
        .then(function (d) {
          if (!wrap || !wrap.parentNode) return;
          wrap.innerHTML = "";
          renderShortTermBody(wrap, d);
        })
        .catch(function (e) {
          if (!wrap || !wrap.parentNode) return;
          wrap.innerHTML = '<div class="empty">短线评分加载失败: ' + esc(e.message) + "</div>";
        });
    }
    doLoad();
    // 盘中每 60s 刷新（集合竞价后持续更新）
    shortScoreTimer = setInterval(doLoad, 60000);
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
    ui.renderTable(b, [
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
    ], rows);
    p.appendChild(b);
    body.appendChild(p);

    // 失败标的提示
    if (data.failed && data.failed.length) {
      var hint = ui.el("div", "dim");
      hint.textContent = "跳过（K线不足12日或行情缺失）： " + data.failed.join(", ");
      body.appendChild(hint);
    }
  }

  function renderPicksTable(body, picks, onChanged) {
    if (!picks.length) {
      body.innerHTML = '<div class="empty">暂无政策自选股——解读政策后从候选加入，或手动添加</div>';
      return;
    }
    // 需求: 政策自选股列表改为「按批次显示」— 每行一个批次(非一行一股)
    // 归组键: 按 created_ts 就近聚类。同一「解读→匹配」落库的候选共享同一创建时间，
    //         即使跨秒也视为同一批（相邻 <60s 且 direction 不冲突）。
    //         注意: policy_hash 实际存的是匹配关键词（如"新能源(锂电池+...)"），
    //         不能作为批次键——否则一次解读的多个关键词会被拆成多个批次。
    var groups = [];
    var sorted = picks.slice().sort(function (a, b) {
      return (parseFloat(a.created_ts) || 0) - (parseFloat(b.created_ts) || 0);
    });
    sorted.forEach(function (i) {
      var ct = parseFloat(i.created_ts) || 0;
      var dir = (i.direction || "").toString();
      var last = groups.length ? groups[groups.length - 1] : null;
      if (last && (ct - last.maxTs) < 60 && (!last.dir || !dir || last.dir === dir)) {
        last.items.push(i);
        if (ct > last.maxTs) last.maxTs = ct;
        if (dir && !last.dir) last.dir = dir;
      } else {
        groups.push({ items: [i], dir: dir, maxTs: ct });
      }
    });
    groups.forEach(function (g) {
      var fts = parseFloat(g.items[0].created_ts) || 0;
      g.key = fts ? "T" + Math.floor(fts / 60) : "U";
      // 批次内按可信分值降序
      g.items.sort(function (a, b) {
        return (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0);
      });
    });
    groups.sort(function (a, b) { return b.maxTs - a.maxTs; });  // 新批次在前

    // ── 批次分页（客户端）：批次多时分页显示；翻页仅重渲染当前表，不整页刷新 ──
    var totalBatches = groups.length;
    var totalPages = Math.max(1, Math.ceil(totalBatches / _policyPageSize));
    _policyPage = Math.min(Math.max(1, _policyPage), totalPages);
    var pageGroups = groups.slice((_policyPage - 1) * _policyPageSize, _policyPage * _policyPageSize);

    body.innerHTML = "";
    pageGroups.forEach(function (g) {
      var key = g.key;
      // 批次标签：创建时间 + 去重后的匹配关键词（截断）
      var timeLabel = new Date((g.items[0].created_ts || Date.now() / 1000) * 1000)
        .toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
      var secMap = {}; g.items.forEach(function (i) { if (i.sector) secMap[i.sector] = 1; });
      var secs = Object.keys(secMap);
      var hint = secs.length
        ? (secs.slice(0, 2).join("、").slice(0, 22) + (secs.length > 2 ? "…" : ""))
        : "";
      var label = hint ? timeLabel + " · " + hint : timeLabel;
      var dirs = {}; g.items.forEach(function (i) { if (i.direction) dirs[i.direction] = 1; });
      var rw = ui.el("div", "archive-item");
      rw.innerHTML = "<div class='ai-title'>&#128194; 批次 " + esc(label) +
        (Object.keys(dirs).length ? " · " + esc(Object.keys(dirs).join("/")) : "") +
        " · <b>" + g.items.length + "</b> 只</div>" +
        "<div class='ai-meta'>" +
        "<button class='btn' data-batchdetail>详情 &#9660;</button> " +
        "<button class='btn danger' data-batchdel>删除批次</button></div>";
      body.appendChild(rw);
      // 下拉展开容器（历史查询股票；懒渲染）
      var det = document.createElement("div");
      det.className = "batch-detail";
      det.style.cssText = "display:none;padding:6px 10px 12px 22px;border-top:1px dashed rgba(128,128,128,.25);";
      body.appendChild(det);
      var detBtn = rw.querySelector("button[data-batchdetail]");
      function toggleBatch() {
        var showing = det.style.display !== "none";
        if (!showing && !det.childNodes.length) {
          // 懒渲染：首次展开才构建该批股票行（wrap 不在此函数作用域，勿调用 refreshPolicyCandidates）
          g.items.forEach(function (i) { det.appendChild(buildPickRow(i)); });
        }
        det.style.display = showing ? "none" : "block";
        detBtn.innerHTML = showing ? "详情 &#9660;" : "收起 &#9650;";
        _expandedBatches[key] = !showing;  // 记住展开状态（WS tick 重渲染后恢复）
      }
      // 整行可点展开（.archive-item 是 cursor:pointer，用户习惯点行任意处）
      rw.addEventListener("click", toggleBatch);
      detBtn.addEventListener("click", function (e) { e.stopPropagation(); toggleBatch(); });
      var delBtn = rw.querySelector("button[data-batchdel]");
      delBtn.addEventListener("click", function (e) {
        e.stopPropagation();  // 防止触发整行展开
        if (!confirm("删除该批次 " + g.items.length + " 只政策自选股？")) return;
        var ids = g.items.map(function (i) { return i.id; }).join(",");
        api.del("/v1/quant/policy/picks/batch?ids=" + encodeURIComponent(ids), 30000)
          .then(function () {
            delete _expandedBatches[key];  // 批次已删除，清除展开状态
            ui.toast("已删除批次 " + label); onChanged();
          })
          .catch(function (e) { ui.toast("删除失败: " + e.message, "err"); });
      });
      // WS tick 重渲染后恢复展开状态（仅手动点击才会收起）
      if (_expandedBatches[key]) {
        g.items.forEach(function (i) { det.appendChild(buildPickRow(i)); });
        det.style.display = "block";
        detBtn.innerHTML = "收起 &#9650;";
      }
    });

    // 批次分页控件（客户端）
    renderPicksPager(body, picks, onChanged, totalBatches, totalPages);

    function buildPickRow(i) {
      var t = tickMap[i.symbol] || { symbol: i.symbol };
      t.sector = i.sector; t.direction = i.direction; t.pick_id = i.id; t.note = i.note;
      var rw = document.createElement("div"); rw.className = "archive-item";
      var isExpired = i.expire_ts && parseFloat(i.expire_ts) < Date.now() / 1000;
      var srcChips = "";
      if (i.sources && i.sources.length) {
        srcChips = i.sources.map(function (s) {
          var cls = s === "keyword" ? "" : s === "llm" ? " blue" : s === "memory" ? " yellow" : s === "news" ? " green" : " purple";
          return '<span class="chip' + cls + '">' + esc(s) + "</span>";
        }).join("");
      }
      var scoreHtml = i.score != null
        ? '<span style="margin-left:8px;color:' + (i.score >= 0.7 ? "#4ade80" : i.score >= 0.4 ? "#fbbf24" : "#9ca3af") + '">'
          + i.score.toFixed(2) + "</span>" : "";
      var expTag = isExpired
        ? ' <span class="chip" style="background:#555;color:#aaa">已过期</span>' : "";
      rw.innerHTML = "<div class='ai-title'>" + symLabel(t) +
        (t.direction ? " <span class='chip blue'>" + esc(t.direction) + "</span>" : "") +
        scoreHtml + expTag + "</div><div class='ai-meta'>" +
        (srcChips ? "<span class='dim' style='font-size:11px'>" + srcChips + "</span> " : "") +
        '<button class="btn" data-open="' + esc(i.symbol) + '">详情</button> ' +
        '<button class="btn" data-addwl="' + esc(i.symbol) + '" data-note="' + esc(i.sector || "") + '">加入自选</button> ' +
        (isExpired ? '' : '<button class="btn" data-delpick="' + esc(i.id) + '">删除</button>') +
        "</div>";
      if (isExpired) rw.style.opacity = ".55";
      rw.querySelector("button[data-open]").addEventListener("click", function () { openDetail(i.symbol); });
      rw.querySelector("button[data-addwl]").addEventListener("click", function () {
        var self = this;
        api.post("/v1/quant/watchlist", { symbol: i.symbol, note: i.sector || "" }, 20000)
          .then(function (d) {
            if (d && d.already) {
              ui.toast("自选股 " + i.symbol + " 已存在，无需重复添加", "warn");
              self.disabled = true; self.textContent = "已在自选";
              return;
            }
            ui.toast("已加入自选股 " + i.symbol);
            self.disabled = true; self.textContent = "已在自选";
          })
          .catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
      });
      rw.querySelector("button[data-delpick]").addEventListener("click", function () {
        api.del("/v1/quant/policy/picks/" + encodeURIComponent(i.id), 20000)
          .then(function () { ui.toast("已删除政策自选"); onChanged(); })
          .catch(function (e) { ui.toast("删除失败: " + e.message, "err"); });
      });
      return rw;
    }
  }

  // 政策自选股批次分页控件（客户端）：复用 .sl-pager 全局样式，翻页/改每页条数仅重渲染当前表
  function renderPicksPager(body, picks, onChanged, total, totalPages) {
    var pager = ui.el("div", "sl-pager");
    // 分页控件始终显示（即便只有 1 页也展示页码/上下一页/每页条数），保证功能可见
    var parts = [];
    // 上一页
    parts.push('<a href="#" class="sl-pg-btn' + (_policyPage <= 1 ? ' disabled' : '') +
      '" data-dir="-1" title="上一页">‹</a>');
    // 页码按钮（最多显示 7 个，居中）
    var start = Math.max(1, _policyPage - 3);
    var end = Math.min(totalPages, start + 6);
    if (end - start < 6) start = Math.max(1, end - 6);
    if (start > 1) {
      parts.push('<a href="#" class="sl-pg-btn" data-p="1">1</a>');
      if (start > 2) parts.push('<span class="sl-pg-dots">…</span>');
    }
    for (var i = start; i <= end; i++) {
      parts.push('<a href="#" class="sl-pg-btn' + (i === _policyPage ? ' active' : '') +
        '" data-p="' + i + '">' + i + '</a>');
    }
    if (end < totalPages) {
      if (end < totalPages - 1) parts.push('<span class="sl-pg-dots">…</span>');
      parts.push('<a href="#" class="sl-pg-btn" data-p="' + totalPages + '">' + totalPages + '</a>');
    }
    // 下一页
    parts.push('<a href="#" class="sl-pg-btn' + (_policyPage >= totalPages ? ' disabled' : '') +
      '" data-dir="1" title="下一页">›</a>');
    // 每页条数
    parts.push('<span class="sl-pg-sel">每页 <select class="sl-ps">' +
      [5, 10, 20, 50].map(function (n) {
        return '<option value="' + n + '"' + (_policyPageSize === n ? ' selected' : '') + '>' + n + '</option>';
      }).join("") + '</select></span>');
    parts.push('<span class="sl-pg-info">' + total + ' 个批次 · 第 ' + _policyPage + '/' + totalPages + ' 页</span>');
    pager.innerHTML = parts.join("");
    body.appendChild(pager);

    pager.querySelectorAll(".sl-pg-btn").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        if (a.classList.contains("disabled")) return;
        var p = a.dataset.p, dir = a.dataset.dir;
        if (p !== undefined) _policyPage = parseInt(p, 10);
        else if (dir === "-1") _policyPage--;
        else if (dir === "1") _policyPage++;
        renderPicksTable(body, picks, onChanged);   // 仅重渲染当前表，不整页刷新
      });
    });
    var sel = pager.querySelector(".sl-ps");
    if (sel) {
      sel.addEventListener("change", function () {
        _policyPageSize = parseInt(this.value, 10);
        _policyPage = 1;
        renderPicksTable(body, picks, onChanged);
      });
    }
  }

  function refreshPolicyPicksTable(wrap) {
    var body = wrap.querySelector("#policy-picks-body");
    if (!body) return;
    var now = Date.now();
    if (now - lastPolicyReload < 15000) {
      // 节流：15s 内用内存缓存重渲染（_expandedBatches 保持展开态，tickMap 带最新行情）
      if (currentPolicyPicks.length) {
        renderPicksTable(body, currentPolicyPicks, function () { loadPolicyTab(wrap); });
      }
      return;
    }
    lastPolicyReload = now;
    api.get("/v1/quant/policy/picks").then(function (d) {
      currentPolicyPicks = d.items || [];
      renderPicksTable(body, currentPolicyPicks, function () { loadPolicyTab(wrap); });
    }).catch(function () {});
  }

  // 政策解读：LLM 提取 领域/行业/热点/上游 → 候选匹配 → 可加入政策自选
  function analyzePolicy(wrap, policyHash, sector) {
    var box = wrap.querySelector("#policy-analyze");
    if (!box) return;
    box.innerHTML = '<div class="empty">政策解读中…（LLM 提取关注方向，约数秒）</div>';
    api.post("/v1/quant/policy/analyze", { policy_hash: policyHash }, 60000)
      .then(function (d) {
        if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + "</div>"; return; }
        box.innerHTML = "";
        var panel = ui.el("div", "panel");
        panel.appendChild(head("政策解读 · " + esc(sector || "")));
        var pb = ui.el("div", "panel-body");
        var html = "";
        html += kv("重点领域/行业", chipsOf(d.sectors));
        html += kv("热点概念", chipsOf(d.hotspots));
        html += kv("上游市场", chipsOf(d.upstream));
        if (d.used_fallback) {
          html += '<div class="dim" style="margin-top:6px;font-size:11px">⚠ LLM 不可用，已用关键词降级（used_fallback）</div>';
        }
        pb.innerHTML = html;
        panel.appendChild(pb);
        box.appendChild(panel);
        // 匹配候选按钮（primary 主按钮风格）
        var matchBtn = ui.el("button", "btn primary", "匹配自选池股票候选");
        matchBtn.style.cssText = "margin-top:8px;";
        box.appendChild(matchBtn);
        matchBtn.addEventListener("click", function () {
          var kws = (d.sectors || []).concat(d.hotspots || []).concat(d.upstream || []);
          matchBtn.disabled = true; matchBtn.textContent = "匹配中…";
          // 新一轮匹配：自动清空政策候选池表格
          var cl = wrap.querySelector("#polcand-list");
          if (cl) cl.innerHTML = '<div class="empty">匹配新一轮中…（旧候选已清空）</div>';
          api.get("/v1/quant/policy/picks/match", { sectors: kws.join(",") }, 30000)
            .then(function (m) {
              var cands = m.candidates || [];
              ui.toast("匹配候选 " + cands.length + " 只（本批次）");
              matchBtn.disabled = false; matchBtn.textContent = "匹配自选池股票候选";
              if (!cl) cl = wrap.querySelector("#polcand-list");
              if (!cl) return;
              // 需求定稿: 匹配成功后候选池直接显示该批候选股票(每行一只)，同时候选已自动落库 policy_picks -> 刷新政策自选股批次行
              cl.innerHTML = '<div class="empty">候选已生成，加载自选股状态…</div>';
              var list = cl;
              api.get("/v1/quant/watchlist", {}, 20000).then(function (wl) {
                var ws = {}; (wl.items || []).forEach(function (i) { ws[i.symbol] = 1; });
                list.innerHTML = "";
                if (!cands.length) { list.innerHTML = '<div class="empty">暂无候选</div>'; return; }
                cands.forEach(function (c) {
                  var inW = !!ws[c.symbol];
                  var row = ui.el("div", "archive-item", null);
                  var addBtn = inW
                    ? '<button class="btn" disabled style="opacity:.5">已在自选股</button>'
                    : '<button class="btn" data-candadd="' + esc(c.symbol) + '">加入自选股</button>';
                  var wp = '<button class="btn" data-candpick="' + esc(c.symbol) + '">加入政策自选</button>';
                  row.innerHTML = "<div class='ai-title'>" + esc(c.symbol) +
                    (c.name ? " <span class='chip'>" + esc(c.name) + "</span>" : "") +
                    (c.keyword ? " <span class='chip blue'>" + esc(c.keyword) + "</span>" : "") +
                    "</div><div class='ai-meta'>" + addBtn + wp + "</div>";
                  list.appendChild(row);
                  if (inW) row.style.opacity = ".6";
                  if (addBtn.indexOf("data-candadd") >= 0) {
                    row.querySelector("button[data-candadd]").addEventListener("click", function () {
                      api.post("/v1/quant/watchlist", { symbol: c.symbol, note: "" }, 20000).then(function () { ui.toast("已加入自选股 " + c.symbol); }).catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
                    });
                  }
                  row.querySelector("button[data-candpick]").addEventListener("click", function () {
                    addPolicyPick({ symbol: c.symbol, sector: "", direction: c.keyword || "", policy_hash: "", note: "" }, null, function () {
                      refreshPolicyPicksTable(wrap);
                    });
                  });
                });
              }).catch(function () { list.innerHTML = '<div class="empty">自选股读取失败</div>'; });
              // 候选已自动落库 policy_picks -> 刷新政策自选股批次行
              refreshPolicyPicksTable(wrap);
              
              // 需求2: 匹配后生成"一行批次记录"，点击"详情"才展开候选股票到政策候选池
              var batchRow = ui.el("div", "archive-item");
              var bts = (new Date()).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
              var kwTxt = (kws || []).slice(0, 4).join("、") + ((kws || []).length > 4 ? "…" : "");
              batchRow.innerHTML = "<div class='ai-title'>&#128194; 批次 " + bts + " · " + esc(kwTxt || "无关键词") +
                " · <b>" + cands.length + "</b> 只候选（点击右侧详情展开）</div>"
                + "<div class='ai-meta'><button class='btn' data-batchdetail='1'>详情 &#9660;</button></div>";
              cl.appendChild(batchRow);
              batchRow.querySelector("button[data-batchdetail]").addEventListener("click", function () {
                batchRow.style.opacity = ".45";
                var wlDone = false;
                function expand(wl) {
                  api.get("/v1/quant/watchlist", {}, 20000).then(function (w) {
                    wlDone = true; var ws = {};
                    (w.items || []).forEach(function (i) { ws[i.symbol] = 1; });
                    drawBatch(wl, ws);
                  }).catch(function () { drawBatch(wl, {}); });
                }
                function drawBatch(wl, ws) {
                  cands.forEach(function (c) {
                    var inW = !!ws[c.symbol];
                    var row = ui.el("div", "archive-item", null);
                    var cb = '<input type="checkbox" data-cs="' + esc(c.symbol) + '"' + (inW ? " disabled" : "") + '>';
                    var btn = inW
                      ? '<button class="btn" disabled style="opacity:.5">已在自选股</button>'
                      : '<button class="btn" data-candadd="' + esc(c.symbol) + '">加入自选股</button>';
                    var wp = '<button class="btn" data-candpick="' + esc(c.symbol) + '" data-kw="' + esc(c.keyword || "") + '">加入政策自选</button>';
                    row.innerHTML = "<div class='ai-title'>" + cb + " " + esc(c.symbol) +
                      (c.name ? " <span class='chip'>" + esc(c.name) + "</span>" : "") +
                      (c.keyword ? " <span class='chip blue'>" + esc(c.keyword) + "</span>" : "") + "</div>" +
                      "<div class='ai-meta'>" + btn + wp + "</div>";
                    cl.appendChild(row);
                    if (inW) row.style.opacity = ".6";
                    if (btn.indexOf("data-candadd") >= 0) {
                      row.querySelector("button[data-candadd]").addEventListener("click", function () {
                        var s = this.dataset.candadd;
                        api.post("/v1/quant/watchlist", { symbol: s, note: "" }, 20000)
                          .then(function () { ui.toast("已加入自选股 " + s); })
                          .catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
                      });
                    }
                    row.querySelector("button[data-candpick]").addEventListener("click", function () {
                      var self = this; var s = self.dataset.candpick; var kw = self.dataset.kw;
                      addPolicyPick({ symbol: s, sector: "", direction: kw, policy_hash: "", note: "" }, self, function () {
                        refreshPolicyPicksTable(wrap);
                      });
                    });
                  });
                }
                expand(null);
              });
            })
            .catch(function (e) {
              ui.toast("匹配失败: " + e.message, "err");
              matchBtn.disabled = false; matchBtn.textContent = "匹配自选池股票候选";
            });
        });
      })
      .catch(function (e) {
        box.innerHTML = '<div class="empty">解读失败: ' + esc(e.message) + "</div>";
      });
  }

  // 政策候选池面板：读持久化候选(记忆链)，支持单加自选股；已存在禁用+提示
  var _candOverride = null;   // 用户点政策自选批次详情时指定的批次股票; null=默认空态
  var _candOverrideTitle = "";
  var _expandedBatches = {};  // 批次key -> true：展开状态跨 WS 重渲染保持（2026-08-20）
  function refreshPolicyCandidates(wrap) {
    var box = wrap.querySelector("#policy-candidates");
    if (!box) return;
    box.innerHTML = "";
    var panel = ui.el("div", "panel");
    panel.appendChild(head("政策候选池（持久化）"));
    var pb = ui.el("div", "panel-body");
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:8px;margin-bottom:8px;align-items:center;";
    var hint = ui.el("span", "dim");
    hint.style.cssText = "font-size:11px;";
    bar.appendChild(hint);
    pb.appendChild(bar);
    var list = ui.el("div"); list.id = "polcand-list";
    pb.appendChild(list);
    list.innerHTML = '<div class="empty">政策候选池加载中…</div>';
    panel.appendChild(pb);
    box.appendChild(panel);
    if (_candOverride && _candOverride.length) {
      // 用户点击政策自选股批次详情指定了批次 -> 显示该批次股票
      var ov = _candOverride;
      hint.textContent = _candListTitle || ("该批次 " + ov.length + " 只");
      api.get("/v1/quant/watchlist", {}, 20000).then(function (wl) {
        var ws = {}; (wl.items || []).forEach(function (i) { ws[i.symbol] = 1; });
        list.innerHTML = "";
        ov.forEach(function (p) {
          var inW = !!ws[p.symbol];
          var row = ui.el("div", "archive-item", null);
          var addBtn = inW
            ? '<button class="btn" disabled style="opacity:.5">已在自选股</button>'
            : '<button class="btn" data-candadd="' + esc(p.symbol) + '">加入自选股</button>';
          var wp = '<button class="btn" data-candpick="' + esc(p.symbol) + '">加入政策自选</button>';
          row.innerHTML = "<div class='ai-title'>" +
            (tickMap[p.symbol] ? esc(tickMap[p.symbol].name || p.symbol) : symLabel({symbol:p.symbol})) +
            (p.direction ? " <span class='chip blue'>" + esc(p.direction) + "</span>" : "") +
            "</div><div class='ai-meta'>" + addBtn + wp + "</div>";
          list.appendChild(row);
          if (inW) row.style.opacity = ".6";
          if (addBtn.indexOf("data-candadd") >= 0) {
            row.querySelector("button[data-candadd]").addEventListener("click", function () {
              api.post("/v1/quant/watchlist", { symbol: p.symbol, note: "" }, 20000).then(function () { ui.toast("已加入自选股 " + p.symbol); }).catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
            });
          }
          row.querySelector("button[data-candpick]").addEventListener("click", function () {
            addPolicyPick({ symbol: p.symbol, sector: "", direction: "", policy_hash: "", note: "" }, null, function () {
              refreshPolicyPicksTable(wrap);
            });
          });
        });
      }).catch(function () { list.innerHTML = '<div class="empty">加载失败</div>'; });
      return;
    }
    // 用户点政策自选股批次「详情」-> 候选池显示该批股票(尊重 override, 不被行情刷新覆盖)
    if (_candOverride && _candOverride.length) {
      var ov = _candOverride;
      hint.textContent = _candOverrideTitle || ("该批次 " + ov.length + " 只");
      api.get("/v1/quant/watchlist", {}, 20000).then(function (wl) {
        var ws = {}; (wl.items || []).forEach(function (i) { ws[i.symbol] = 1; });
        list.innerHTML = "";
        ov.forEach(function (p) {
          var inW = !!ws[p.symbol];
          var row = ui.el("div", "archive-item", null);
          var addBtn = inW
            ? '<button class="btn" disabled style="opacity:.5">已在自选股</button>'
            : '<button class="btn" data-candadd="' + esc(p.symbol) + '">加入自选股</button>';
          var wp = '<button class="btn" data-candpick="' + esc(p.symbol) + '">加入政策自选</button>';
          row.innerHTML = "<div class='ai-title'>" +
            (tickMap[p.symbol] ? esc(tickMap[p.symbol].name || p.symbol) : esc(String(p.symbol))) +
            (p.direction ? " <span class='chip blue'>" + esc(p.direction) + "</span>" : "") +
            "</div><div class='ai-meta'>" + addBtn + wp + "</div>";
          list.appendChild(row);
          if (inW) row.style.opacity = ".6";
          if (addBtn.indexOf("data-candadd") >= 0) {
            row.querySelector("button[data-candadd]").addEventListener("click", function () {
              api.post("/v1/quant/watchlist", { symbol: p.symbol, note: "" }, 20000).then(function () { ui.toast("已加入自选股 " + p.symbol); }).catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
            });
          }
          row.querySelector("button[data-candpick]").addEventListener("click", function () {
            addPolicyPick({ symbol: p.symbol, sector: "", direction: p.direction || "", policy_hash: "", note: "" }, null);
          });
        });
      }).catch(function () { list.innerHTML = '<div class="empty">自选股读取失败</div>'; });
      return;
    }
    // 需求定稿: 候选池默认空 —— 匹配成功后才显示该批候选股票
    hint.textContent = "";
    list.innerHTML = '<div class="empty">暂无候选 —— 先在上方「解读政策 → 匹配自选池股票候选」，匹配成功后这里显示该批候选股票</div>';
  }

  // 统一添加政策自选股：后端重复时返回 {error:"duplicate_symbol", message}，
  // 前端据此提示"已存在"并禁用按钮（不再误报"已加入"）
  function addPolicyPick(payload, btn, onOk) {
    api.post("/v1/quant/policy/picks", payload, 20000)
      .then(function (d) {
        if (d && d.error === "duplicate_symbol") {
          ui.toast(d.message || ("自选股 " + payload.symbol + " 已存在，无需重复添加"), "warn");
          if (btn) { btn.disabled = true; btn.textContent = "已在政策自选"; }
          return;
        }
        ui.toast("已加入政策自选股 " + payload.symbol);
        if (btn) { btn.disabled = true; btn.textContent = "已加政策自选"; }
        if (onOk) onOk();
      })
      .catch(function (e) { ui.toast("加入失败: " + e.message, "err"); });
  }

  function chipsOf(list) {
    if (!list || !list.length) return "-";
    return list.map(function (s) { return '<span class="chip blue">' + esc(s) + "</span>"; }).join(" ");
  }
  function kv(label, val) {
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449;gap:10px">' +
      "<span class='dim'>" + esc(label) + "</span><span>" + val + "</span></div>";
  }

  function symLabel(r) {
    return stockNames[r.symbol] ? r.symbol + " <span class='chip'>" + esc(stockNames[r.symbol]) + "</span>" : esc(r.symbol);
  }
  function marksTxt(r) {
    var m = [];
    if (r.is_limit_up) m.push('<span class="tag lu">涨停</span>');
    if (r.is_limit_down) m.push('<span class="tag ld">跌停</span>');
    if (r.used_fallback) m.push('<span class="tag fb">降级</span>');
    if (r.source) m.push('<span class="tag src">' + esc(r.source) + "</span>");
    return m.join("") || "-";
  }

  // ── 个股详情弹窗（复用）：K线 + 资料 + 新闻 ──
  function openDetail(symbol) {
    var wrap = ui.el("div");
    wrap.style.cssText = ui.isMobile() ? "width:100%;" : "width:720px;max-width:88vw;";

    var klineBox = ui.el("div");
    klineBox.innerHTML = '<div class="empty">K线加载中…</div>';
    wrap.appendChild(klineBox);

    var profBox = ui.el("div");
    profBox.innerHTML = '<div class="empty">资料加载中…</div>';
    wrap.appendChild(profBox);

    var newsPanel = ui.el("div", "panel");
    newsPanel.appendChild(ui.el("div", "panel-head", "新闻情报"));
    var newsBody = ui.el("div", "panel-body");
    newsBody.id = "market-news-" + symbol;
    newsPanel.appendChild(newsBody);
    wrap.appendChild(newsPanel);

    var m = ui.modal(symbol + " 详情" +
      (stockNames[symbol] ? " · " + esc(stockNames[symbol]) : ""), wrap);

    api.get("/v1/quant/kline", { symbol: symbol, days: 120 }, 30000).then(function (d) {
      var data = (d.data || []).map(function (r) {
        return { open: r.open, close: r.close, high: r.high, low: r.low, volume: r.volume };
      });
      ui.klineChart(klineBox, data, { height: 280 });
    }).catch(function (e) {
      klineBox.innerHTML = '<div class="empty">K线加载失败: ' + esc(e.message) + "</div>";
    });

    api.get("/v1/quant/profile", { symbol: symbol }, 20000).then(function (d) {
      var p = d.profile;
      if (!p) { profBox.innerHTML = '<div class="empty">无资料（fail-closed）</div>'; return; }
      var kvs = [];
      ["name", "industry", "total_mv", "circulating_mv", "pe", "pb", "total_share", "flow_share"].forEach(function (k) {
        if (p[k] !== undefined && p[k] !== null && p[k] !== "") {
          kvs.push('<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid #273449">' +
            "<span class='dim'>" + esc(k) + "</span><span class='mono'>" + esc(String(p[k])) + "</span></div>");
        }
      });
      profBox.innerHTML = '<div class="panel"><div class="panel-head"><h2>公司资料</h2></div><div class="panel-body">' +
        (kvs.join("") || '<div class="empty">无资料字段</div>') + "</div></div>";
    }).catch(function (e) {
      profBox.innerHTML = '<div class="empty">资料加载失败: ' + esc(e.message) + "</div>";
    });

    api.get("/v1/quant/news", { symbol: symbol }, 20000).then(function (rows) {
      var body = document.getElementById("market-news-" + symbol);
      if (!body) return;
      if (!rows || !rows.length) { body.innerHTML = '<div class="empty">暂无新闻</div>'; return; }
      // 标题点击展开内容
      ui.renderTable(body, [
        { key: "title", label: "标题", render: function (r) {
            var truncated = esc((r.title || "").slice(0, 40));
            return '<a href="javascript:;" class="news-title" data-id="' + (r.news_id || "") + '">' + truncated + (r.title && r.title.length > 40 ? "…" : "") + "</a>";
          }},
        { key: "verdict", label: "判定", render: function (r) {
            var v = r.verdict || "unknown";
            var cls = v === "genuine_bullish" ? "chip" : v === "bearish" || v === "fake_news" ? "chip red" : "chip yellow";
            return '<span class="' + cls + '">' + esc(v) + "</span>";
          } },
        { key: "confidence", label: "置信度", render: function (r) { return r.confidence != null ? Number(r.confidence).toFixed(2) : "-"; } },
        { key: "news_source", label: "来源", render: function (r) { return r.news_source ? esc(r.news_source) : "-"; } },
      ], rows.slice(0, 20));
      // 展开/收起内容
      body.querySelectorAll(".news-title").forEach(function (el) {
        el.addEventListener("click", function () {
          var id = el.getAttribute("data-id");
          var row = rows.find(function (r) { return r.news_id === id; });
          if (!row) return;
          var content = (row.content || "").trim();
          // 找到对应的行
          var tr = el.closest("tr");
          if (!tr) return;
          // 切换已有内容行
          var existing = tr.nextElementSibling;
          if (existing && existing.classList.contains("news-content-row")) {
            existing.remove();
            return;
          }
          // 创建内容行
          var detail = ui.el("div", "news-detail");
          detail.innerHTML = '<div class="dim">标题：' + esc(row.title || "") + '</div>' +
            (content ? '<div class="msg">' + content + '</div>' : '<div class="dim">无正文</div>');
          var newRow = document.createElement("tr");
          newRow.className = "news-content-row";
          newRow.innerHTML = '<td colspan="4"></td>';
          newRow.querySelector("td").appendChild(detail);
          tr.after(newRow);
        });
      });
    }).catch(function () {
      var body = document.getElementById("market-news-" + symbol);
      if (body) body.innerHTML = '<div class="empty">新闻加载失败</div>';
    });
  }

  // ── 政策信号回测面板 ──
  function showPolicyBacktest(wrap, symbols) {
    var existing = document.getElementById("policy-backtest-wrap");
    if (existing) { existing.remove(); return; }
    var panel = ui.el("div", "panel");
    panel.id = "policy-backtest-wrap";
    panel.appendChild(head("政策信号回测"));
    var body = ui.el("div", "panel-body");
    panel.appendChild(body);
    body.innerHTML = '<div class="empty">回测中（历史随机采样，约数秒）…</div>';
    wrap.insertBefore(panel, wrap.firstChild);
    var symStr = (symbols || []).slice(0, 10).join(",");
    api.get("/v1/quant/policy/signal/backtest?symbols=" + encodeURIComponent(symStr), 30000)
      .then(function (d) {
        var results = d.results || [];
        api.get("/v1/quant/policy/signal/alpha?symbols=" + encodeURIComponent(symStr) + "&lookback_days=252", 20000)
          .then(function (alpha) {
            if (!results.length && !alpha.count) {
              body.innerHTML = '<div class="empty">暂无回测数据——候选池标的不足或K线缺失</div>';
              return;
            }
            var html = "";
            if (alpha.count) {
              html += '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:10px;">';
              html += ui.metricCard("回测样本", alpha.count || 0).outerHTML;
              html += ui.metricCard("正收益占比", (alpha.positive_pct * 100).toFixed(1) + "%",
                { cls: alpha.positive_pct >= 0.5 ? "" : "red" }).outerHTML;
              html += ui.metricCard("平均超额收益", (alpha.avg_excess * 100).toFixed(2) + "%",
                { cls: alpha.avg_excess > 0 ? "" : "red" }).outerHTML;
              html += '</div>';
              if (alpha.by_holding_period && Object.keys(alpha.by_holding_period).length) {
                html += '<div class="dim" style="margin-bottom:6px;font-size:12px">按持有期：</div>';
                html += '<div style="display:flex;gap:8px;flex-wrap:wrap;">';
                Object.keys(alpha.by_holding_period).sort().forEach(function (hp) {
                  var s = alpha.by_holding_period[hp];
                  html += '<div style="background:#1a2744;border-radius:6px;padding:6px 12px;font-size:12px">' +
                    '<b>' + hp + '日</b><br>' +
                    '正' + s.positive_pct + ' 均超额' + s.avg_excess.toFixed(4) + '</div>';
                });
                html += '</div>';
              }
            }
            if (results.length > 0 && results.length <= 50) {
              html += '<div class="dim" style="margin:10px 0 6px;font-size:12px">最近样本（' + results.length + ' 条）：</div>';
              var rows = results.slice(0, 50).map(function (r) {
                return {
                  date: r.signal_date, symbol: r.symbol, holding: r.holding_days + "d",
                  ret: (r.return_pct * 100).toFixed(2) + "%",
                  excess: (r.vs_benchmark * 100).toFixed(2) + "%",
                  verdict: r.verdict,
                };
              });
              var tblBox = ui.el("div");
              ui.renderTable(tblBox, [
                { key: "date", label: "日期" },
                { key: "symbol", label: "标的" },
                { key: "holding", label: "持有期" },
                { key: "ret", label: "收益" },
                { key: "excess", label: "超额" },
                { key: "verdict", label: "判定",
                  render: function (r) {
                    var cls = r.verdict === "positive" ? "chip" : r.verdict === "negative" ? "chip red" : "chip yellow";
                    return '<span class="' + cls + '">' + esc(r.verdict) + "</span>";
                  } },
              ], rows);
              html += tblBox.innerHTML;
            }
            body.innerHTML = html || '<div class="empty">回测完成，无有效数据</div>';
          })
          .catch(function () { body.innerHTML = '<div class="empty">alpha 统计加载失败</div>'; });
      })
      .catch(function (e) { body.innerHTML = '<div class="empty">回测失败: ' + esc(e.message) + '</div>'; });
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.market = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();
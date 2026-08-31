/* LAAP 量化控制台 — panels/decision.js
 * 决策与信号面板（P1/P2/P3 修复后新增）
 * 4 个子 Tab：决策记录 / 交易计划 / 风控拒绝 / 新闻判定
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;
  var stockNames = {};

  function esc(s) { return ui && ui.esc ? ui.esc(s) : String(s || ''); }

  function head(title, sub) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    if (sub) h.appendChild(ui.el("small", null, sub));
    return h;
  }

  function panelEl(title, bodyId, sub) {
    var p = ui.el("div", "panel");
    p.appendChild(head(title, sub));
    var b = ui.el("div", "panel-body");
    b.id = bodyId;
    b.innerHTML = '<div class="empty">加载中…</div>';
    p.appendChild(b);
    return p;
  }

  function fmtTs(row, key) {
    var ts = key != null ? row[key] : (row.ts || row.entry_ts || row.filled_ts);
    if (ts == null || ts === "") return "-";
    var n = Number(ts);
    if (!isFinite(n)) return "-";
    var d = new Date(n * 1000);
    if (isNaN(d.getTime())) return "-";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
      + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function symLabel(sym) {
    if (!sym) return "-";
    var name = stockNames[sym];
    return name ? esc(sym) + ' <span class="chip">' + esc(name) + '</span>' : esc(sym);
  }

  function mount(container) {
    if (mounted) return;
    mounted = true;
    render(container);
  }

  function render(root) {
    console.log("[decision] render() called, root=", root ? root.id || "anonymous" : "null");
    root.innerHTML = "";

    // 预取股票简称（与 trade.js 保持一致）
    api.get("/v1/quant/dashboard/init").then(function (d) {
      stockNames = Object.assign(stockNames, d.stock_names || {});
      window.LAAP.panels._sharedStockNames = stockNames;
    }).catch(function () {});

    // ── Tab 栏（置顶，与其他面板一致）──────────────────────
    var tabBar = ui.el("div");
    tabBar.style.cssText = "display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;";
    ui.tabScroll(tabBar);
    var tabs = ["decisions", "plans", "rejections", "news", "reviews"];
    var tabLabels = ["决策记录", "交易计划", "风控拒绝", "新闻判定", "复盘分析"];
    var panes = [];
    tabs.forEach(function (name, idx) {
      var btn = ui.el("button", "btn", tabLabels[idx]);
      if (idx === 0) btn.className = "btn primary"; else btn.className = "btn";
      btn.addEventListener("click", (function (clickIdx) {
        return function () {
          tabs.forEach(function (t, j) {
            panes[j].style.display = (t === tabs[clickIdx]) ? "" : "none";
            tabBar.children[j].className = (j === clickIdx) ? "btn primary" : "btn";
          });
        };
      })(idx));
      tabBar.appendChild(btn);
      var pane = ui.el("div");
      pane.style.display = idx === 0 ? "" : "none";
      panes.push(pane);
    });

    // ── 全局过滤栏 ───────────────────────────────────────────
    var filterBar = ui.el("div");
    filterBar.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap;";
    filterBar.appendChild(ui.el("span", "dim", "标的过滤:"));
    var symInput = ui.el("input", "input");
    symInput.placeholder = "留空查全部";
    symInput.style.width = "110px";
    filterBar.appendChild(symInput);
    var refreshBtn = ui.el("button", "btn", "刷新");
    refreshBtn.onclick = function () { refreshAll(symInput.value.trim()); };
    filterBar.appendChild(refreshBtn);

    root.appendChild(tabBar);
    root.appendChild(filterBar);
    panes.forEach(function (p) { root.appendChild(p); });

    // ── 预加载所有子面板 ─────────────────────────────────────
    console.log("[decision] preloading tabs, panes count=", panes.length);
    tabs.forEach(function (name, idx) {
      try {
        console.log("[decision] loadTab('" + name + "', pane" + idx + ")");
        loadTab(name, panes[idx]);
      } catch (e) { console.error("loadTab " + name + " failed:", e); }
    });

    function refreshAll(filterSymbol) {
      tabs.forEach(function (name) { loadTab(name, panes[tabs.indexOf(name)], filterSymbol); });
    }

    function loadTab(name, box, filterSymbol) {
      console.log("[decision] loadTab('" + name + "') box=", box ? "found" : "null", "innerHTML before=", box ? box.innerHTML.length : "n/a");
      if (!box) { console.error("[decision] loadTab: box is null for", name); return; }
      box.innerHTML = "";
      switch (name) {
        case "decisions":  renderDecisions(box, filterSymbol); break;
        case "plans":      renderPlans(box, filterSymbol); break;
        case "rejections": renderRejections(box, filterSymbol); break;
        case "news":       renderNewsVerdicts(box, filterSymbol); break;
        case "reviews":    renderReviews(box, filterSymbol); break;
        default: console.error("[decision] unknown tab:", name);
      }
      console.log("[decision] loadTab('" + name + "') done, innerHTML after=", box.innerHTML.length);
    }

    // 辅助：检查 DOM 节点是否仍在文档中（防止异步回调写已移除的元素）
    function inDocument(el) {
      return !!el && (document.body.contains(el) || el === document.body);
    }

    // ── 1. 决策记录 ───────────────────────────────────────────
    function renderDecisions(box, filter) {
      var p = panelEl("决策记录（decisions 表）", "decision-decisions-body",
        "P1 修复后：新闻行情降级路径也写 HOLD 决策，决策链路完整可追溯");
      var body = p.querySelector("#decision-decisions-body");
      box.appendChild(p);
      api.get("/v1/quant/decisions" + (filter ? "?symbol=" + filter : "")).then(function (rows) {
        console.log("[decision] decisions API returned rows=" + (rows ? rows.length : "null") + ", body inDoc=" + inDocument(body));
        if (!inDocument(body)) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无决策记录</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "ts", label: "时间", render: function (r) { return fmtTs(r); } },
          { key: "symbol", label: "标的", render: function (r) { return symLabel(r.symbol); } },
          { key: "action", label: "动作", render: function (r) {
            var cls = r.action === "buy" ? "chip" : r.action === "sell" ? "chip yellow" : "chip gray";
            return '<span class="' + cls + '">' + esc(r.action) + '</span>';
          }},
          { key: "decision_id", label: "决策键" },
          { key: "risk_note", label: "风控备注", render: function (r) {
            if (!r.risk_note) return "";
            return '<span class="chip yellow">' + esc(r.risk_note) + '</span>';
          }},
          { key: "rationale", label: "依据", render: function (r) {
            return '<span title="' + esc(r.rationale) + '">' + esc((r.rationale || "").slice(0, 80)) + "</span>";
          }},
        ], rows.slice(0, 200), { titleKeys: ["symbol", "action"] });
      }).catch(function (e) {
        if (inDocument(body)) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 2. 交易计划 ───────────────────────────────────────────
    function renderPlans(box, filter) {
      var p = panelEl("交易计划（trade_plans 表）", "decision-plans-body",
        "P3e 修复：auto_order=False 和行情降级不下单时同样持久化计划，供事后查询/手动执行");
      var body = p.querySelector("#decision-plans-body");
      box.appendChild(p);
      api.get("/v1/quant/trade_plans" + (filter ? "?symbol=" + filter : "")).then(function (rows) {
        console.log("[decision] plans API returned rows=" + (rows ? rows.length : "null") + ", body inDoc=" + inDocument(body));
        if (!inDocument(body)) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无交易计划（系统运行一段时间后此处会显示 auto_order=False 和降级不下单的记录）</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "ts", label: "时间", render: function (r) { return fmtTs(r); } },
          { key: "symbol", label: "标的", render: function (r) { return symLabel(r.symbol); } },
          { key: "source", label: "来源", render: function (r) {
            return '<span class="chip blue">' + esc(r.source || "news") + '</span>';
          }},
          { key: "action", label: "动作", render: function (r) {
            var cls = r.action === "buy" ? "chip" : r.action === "sell" ? "chip yellow" : "chip gray";
            return '<span class="' + cls + '">' + esc(r.action) + '</span>';
          }},
          { key: "buy_time", label: "买入时机", render: function (r) {
            var map = { now: "立即", pullback: "回调", wait: "等待" };
            return '<span class="chip">' + esc(map[r.buy_time] || r.buy_time) + '</span>';
          }},
          // P2-6 round2: 看空卖出时机
          { key: "sell_time", label: "卖出时机", render: function (r) {
            var map = { now: "立即", wait: "等待" };
            return '<span class="chip yellow">' + esc(map[r.sell_time] || r.sell_time || "—") + '</span>';
          }},
          // P3-7 round3: 看空自动平仓标记（news_pipeline _dispatch_sell 触发）
          { key: "close_reason", label: "平仓来源", render: function (r) {
            if (!r.close_reason) return '<span class="chip gray">—</span>';
            var cls = r.close_reason === "bearish_news" ? "chip red"
                    : r.close_reason === "stop_loss" ? "chip red"
                    : r.close_reason === "take_profit" ? "chip"
                    : r.close_reason === "trailing_stop" ? "chip yellow"
                    : r.close_reason === "rsi_overbought" ? "chip red"
                    : r.close_reason === "atr_stop" ? "chip orange"
                    : "chip gray";
            return '<span class="' + cls + '">' + esc(r.close_reason) + '</span>';
          }},
          // P2-6 round2: 看空评级占比
          { key: "bearish_ratio", label: "看空占比", render: function (r) {
            if (r.bearish_ratio == null) return "—";
            var pct = Number(r.bearish_ratio) * 100;
            var cls = pct >= 60 ? "chip red" : pct >= 30 ? "chip yellow" : "chip gray";
            return '<span class="' + cls + '">' + pct.toFixed(0) + '%</span>';
          }},
          { key: "quantity", label: "数量" },
          { key: "stop_loss", label: "止损价", render: function (r) {
            return r.stop_loss ? Number(r.stop_loss).toFixed(2) : "-";
          }},
          { key: "take_profit", label: "止盈价", render: function (r) {
            return r.take_profit ? Number(r.take_profit).toFixed(2) : "-";
          }},
          { key: "rejected_rule", label: "拒绝规则", render: function (r) {
            if (!r.rejected_rule) return '';
            return '<span class="chip red">' + esc(r.rejected_rule) + '</span>';
          }},
          { key: "rationale", label: "依据", render: function (r) {
            return '<span title="' + esc(r.rationale) + '">' + esc((r.rationale || "").slice(0, 60)) + "</span>";
          }},
        ], rows.slice(0, 200), { titleKeys: ["symbol", "action"] });
      }).catch(function (e) {
        if (inDocument(body)) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 3. 风控拒绝 ───────────────────────────────────────────
    function renderRejections(box, filter) {
      var p = panelEl("风控拒绝审计（risk_rejections 表）", "decision-rejections-body",
        "R1-R5 一票否决全部落表；P2b 修复后 R2 预裁剪与风控门口径一致，此处拒绝数应显著下降");
      var body = p.querySelector("#decision-rejections-body");
      box.appendChild(p);
      api.get("/v1/quant/risk/rejections" + (filter ? "?symbol=" + filter : "")).then(function (rows) {
        console.log("[decision] rejections API returned rows=" + (rows ? rows.length : "null") + ", body inDoc=" + inDocument(body));
        if (!inDocument(body)) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无风控拒绝记录 ✓</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "ts", label: "时间", render: function (r) { return fmtTs(r); } },
          { key: "symbol", label: "标的", render: function (r) { return symLabel(r.symbol); } },
          { key: "rule_id", label: "规则", render: function (r) {
            var cls = r.rule_id === "R1" ? "chip red" : r.rule_id === "R2" ? "chip orange" : "chip yellow";
            return '<span class="' + cls + '">' + esc(r.rule_id) + '</span>';
          }},
          { key: "reason", label: "原因", render: function (r) {
            return '<span title="' + esc(r.reason) + '">' + esc((r.reason || "").slice(0, 80)) + '</span>';
          }},
          { key: "meta_json", label: "元数据", render: function (r) {
            try { var m = JSON.parse(r.meta_json || "{}"); return esc(JSON.stringify(m).slice(0, 100)); } catch(e) { return esc(String(r.meta_json || "")); }
          }},
        ], rows.slice(0, 200), { titleKeys: ["symbol", "rule_id"] });
      }).catch(function (e) {
        if (inDocument(body)) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 4. 新闻判定 ───────────────────────────────────────────
    function renderNewsVerdicts(box, filter) {
      var p = panelEl("新闻判定（news_verdicts ⋈ news_items）", "decision-news-body",
        "P3b 修复：聚合层 veto 优先--任何 bearish/fake_news 一票否决 dispatch");
      var body = p.querySelector("#decision-news-body");
      box.appendChild(p);
      api.get("/v1/quant/news" + (filter ? "?symbol=" + filter : "")).then(function (rows) {
        console.log("[decision] news API returned rows=" + (rows ? rows.length : "null") + ", body inDoc=" + inDocument(body));
        if (!inDocument(body)) return;
        if (!rows || rows.length === 0) { body.innerHTML = '<div class="empty">暂无新闻判定记录</div>'; return; }
        ui.renderTableMobile(body, [
          { key: "ts", label: "时间", render: function (r) { return fmtTs(r); } },
          { key: "symbol", label: "标的", render: function (r) { return symLabel(r.symbol); } },
          { key: "verdict", label: "判定", render: function (r) {
            var cls = r.verdict === "genuine_bullish" ? "chip"
                    : r.verdict === "bearish" ? "chip red"
                    : r.verdict === "fake_news" ? "chip yellow" : "chip gray";
            return '<span class="' + cls + '">' + esc(r.verdict || "-") + '</span>';
          }},
          { key: "confidence", label: "置信度", render: function (r) {
            return '<span class="mono">' + (r.confidence != null ? (Number(r.confidence) * 100).toFixed(0) + "%" : "-") + '</span>';
          }},
          { key: "trade_action", label: "动作", render: function (r) {
            var cls = r.trade_action === "buy" ? "chip" : r.trade_action === "wait" ? "chip yellow" : "chip gray";
            return '<span class="' + cls + '">' + esc(r.trade_action || "-") + '</span>';
          }},
          { key: "dispatched", label: "已派单", render: function (r) {
            return r.dispatched ? '<span class="chip green">是</span>' : '<span class="chip gray">否</span>';
          }},
          { key: "used_fallback", label: "启发式", render: function (r) {
            return r.used_fallback ? '<span class="chip yellow">fallback</span>' : '<span class="chip">LLM</span>';
          }},
          { key: "title", label: "新闻标题", render: function (r) {
            return '<span title="' + esc(r.title || "") + '">' + esc((r.title || "").slice(0, 50)) + "</span>";
          }},
        ], rows.slice(0, 200), { titleKeys: ["symbol", "verdict"] });
      }).catch(function (e) {
        if (inDocument(body)) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    // ── 5. 复盘分析（P1）──────────────────────────────────────
    function renderReviews(box, filter) {
      var p = panelEl("复盘分析（outcomes ⋈ trades ⋈ decisions）", "decision-reviews-body",
        "P1：平仓后结构化复盘 + 系统性偏差识别（教训动态置信度参与决策，A3/A5）");
      var body = p.querySelector("#decision-reviews-body");
      box.appendChild(p);
      // A5：复盘明细 + 教训验证统计（lesson_stats 动态置信度）双源并取
      Promise.all([
        api.get("/v1/quant/reviews?window_days=90" + (filter ? "&symbol=" + filter : "")),
        api.get("/v1/quant/lessons/validation")
      ]).then(function (res) {
        if (!inDocument(body)) return;
        var d = res[0];
        var lv = (res[1] && res[1].lessons) || [];
        var confMap = {};
        lv.forEach(function (l) { confMap[l.lesson_key] = l; });
        // 2026-08-24: 清掉 panelEl 的"加载中…"占位（append 前先清空，避免残留）
        body.innerHTML = "";
        var sys = d.systematic || {};
        var cards = ui.el("div");
        cards.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px;";
        function metric(label, val, cls) {
          var c = ui.el("div");
          c.style.cssText = "border:1px solid #334;border-radius:6px;padding:6px 10px;min-width:90px;";
          c.innerHTML = '<div class="dim" style="font-size:11px">' + esc(label) + '</div>'
            + '<div class="' + (cls || "mono") + '" style="font-size:16px">' + esc(val) + '</div>';
          return c;
        }
        cards.appendChild(metric("窗口复盘笔数", sys.review_count || 0));
        cards.appendChild(metric("命中率", (sys.hit_rate != null ? (Number(sys.hit_rate) * 100).toFixed(0) + "%" : "-")));
        cards.appendChild(metric("平均持仓(天)", sys.avg_hold_days != null ? sys.avg_hold_days : "-"));
        cards.appendChild(metric("主要偏差", sys.top_bias || "-", "chip yellow"));
        cards.appendChild(metric("高频教训", sys.top_lesson_type || "-", "chip"));
        body.appendChild(cards);

        var biases = sys.bias_counts || {};
        var biasKeys = Object.keys(biases);
        if (biasKeys.length) {
          var bp = ui.el("div", "panel");
          bp.appendChild(head("偏差分布", "系统性偏差频次（近 " + (sys.window_days || 90) + " 日）"));
          var bb = ui.el("div", "panel-body");
          biasKeys.forEach(function (k) {
            var row = ui.el("div");
            row.style.cssText = "display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #222;";
            row.innerHTML = '<span>' + esc(k) + '</span><span class="mono">' + biases[k] + ' 笔</span>';
            bb.appendChild(row);
          });
          bp.appendChild(bb);
          body.appendChild(bp);
        }

        var reviews = d.reviews || [];
        if (!reviews.length) {
          body.appendChild(ui.el("div", "empty", "窗口内暂无平仓复盘（平仓后自动生成）"));
          return;
        }
        var tp = ui.el("div", "panel");
        tp.appendChild(head("复盘明细", "最新 " + reviews.length + " 笔"));
        var tb = ui.el("div", "panel-body");
        ui.renderTableMobile(tb, [
          { key: "ts", label: "平仓时间", render: function (r) { return fmtTs(r, "ts"); } },
          { key: "symbol", label: "标的", render: function (r) { return symLabel(r.symbol); } },
          { key: "pnl_pct", label: "盈亏", render: function (r) {
            var v = Number(r.pnl_pct);
            var cls = v > 0 ? "chip" : v < 0 ? "chip red" : "chip gray";
            return '<span class="' + cls + '">' + (v * 100).toFixed(1) + "%</span>";
          }},
          { key: "hold_days", label: "持仓(天)", render: function (r) { return r.hold_days; } },
          { key: "vs_expected", label: "对照预期", render: function (r) {
            var cls = r.vs_expected === "hit" ? "chip" : r.vs_expected === "missed" ? "chip red" : "chip gray";
            return '<span class="' + cls + '">' + esc(r.vs_expected || "-") + '</span>';
          }},
          { key: "lesson_type", label: "教训类型", render: function (r) {
            return '<span class="chip yellow">' + esc(r.lesson_type || "-") + "</span>";
          }},
          { key: "lesson_conf", label: "教训置信度", render: function (r) {
            var st = confMap[r.lesson_type];
            if (!st) return '<span class="dim">-</span>';
            var c = Number(st.confidence);
            var pct = (c * 100).toFixed(0) + "%";
            var cls = c >= 0.6 ? "chip" : c >= 0.4 ? "chip yellow" : "chip red";
            return '<span class="' + cls + '" title="hits=' + esc(st.hits)
              + ' misses=' + esc(st.misses) + ' samples=' + esc(st.samples) + '">'
              + pct + "</span>";
          }},
          { key: "lesson", label: "教训", render: function (r) {
            return '<span title="' + esc(r.lesson || "") + '">' + esc((r.lesson || "").slice(0, 40)) + "</span>";
          }},
        ], reviews, { titleKeys: ["symbol", "vs_expected"] });
        tp.appendChild(tb);
        body.appendChild(tp);
      }).catch(function (e) {
        if (inDocument(body)) body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }
    console.log("[decision] render() complete, root children=", root.children.length);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.decision = { mount: mount };
})();

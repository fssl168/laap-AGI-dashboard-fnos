/* LAAP 量化控制台 — panels/kline_dashboard.js
 * K 线采集中心（B4-1~5）：多租户标的池健康度监控 + 采集管理。
 * 对应后端：GET/POST /v1/quant/kline/subscriptions、subscribe、unsubscribe、
 *           GET /v1/quant/kline/health、health/history、status、POST collect。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;
  var lastData = null;
  var US = { filter: "", status: "all", page: 0, pageSize: 15 };

  function esc(s) { return ui.esc(String(s || "")); }
  function head(title, sub) {
    var h = ui.el("div", "panel-head");
    var h2 = ui.el("h2", null, title);
    if (sub) h2.appendChild(ui.el("small", "dim", " " + sub));
    h.appendChild(h2);
    return h;
  }
  function fmtTs(ts) {
    if (!ts) return "-";
    var d = new Date(Number(ts) * 1000);
    var p = function (n) { return n < 10 ? "0" + n : "" + n; };
    return p(d.getFullYear()) + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function healthDots(score) {
    var s = Math.max(0, Math.min(1, Number(score) || 0));
    var full = Math.round(s * 5);
    var dots = "";
    for (var i = 0; i < 5; i++) dots += i < full ? "●" : "○";
    var color = s >= 0.8 ? "#16a34a" : s >= 0.5 ? "#d97706" : "#dc2626";
    return '<span style="color:' + color + '">' + dots + " " + Math.round(s * 100) + "%</span>";
  }
  function statusChip(st) {
    var m = { active: ["正常", ""], degraded: ["降级", "warn"], dead: ["失效", "red"],
              inactive: ["停用", "gray"], suspended: ["暂停", "warn"] };
    var x = m[st] || [st, "gray"];
    return '<span class="chip ' + x[1] + '">' + esc(x[0]) + "</span>";
  }

  function render(root) {
    root.innerHTML = "";
    var body = ui.el("div");
    body.id = "kline-dash-body";
    root.appendChild(body);
    loadAll(body);
    // 30s 静默刷新概览
    setInterval(function () {
      var cur = window.LAAP.app && window.LAAP.app.current ? window.LAAP.app.current() : null;
      if (cur === "kline_dashboard") loadAll(body, true);
    }, 30000);
  }

  function loadAll(body, quiet) {
    if (!quiet) body.innerHTML = '<div class="empty">加载中…</div>';
    // 概览（健康）+ 列表（订阅）并行
    Promise.all([
      api.get("/v1/quant/kline/health", null, 15000),
      api.get("/v1/quant/kline/subscriptions", null, 15000),
      api.get("/v1/quant/kline/status", null, 15000),
    ]).then(function (rs) {
      if (!body.parentNode) return;
      var sig = JSON.stringify([rs[0], rs[2]]);
      if (quiet && lastData === sig) return;
      lastData = sig;
      body.innerHTML = "";
      renderSummary(body, rs[0], rs[2]);
      renderSubTable(body, rs[1]);
    }).catch(function (e) {
      if (quiet && lastData) return;
      body.innerHTML = '<div class="empty">K线采集加载失败: ' + esc(e.message) + "</div>";
    });
  }

  // ── 概览卡片 ─────────────────────────────────────
  function renderSummary(body, health, status) {
    var p = ui.el("div", "panel");
    p.appendChild(head("采集概览", "标的健康度 · 数据源状态 · 最近采集"));
    var b = ui.el("div", "panel-body");
    var h = health || {};
    var st = status || {};
    var stats = st.stats || {};

    var cards = ui.el("div");
    cards.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:12px;";
    function card(label, val, color) {
      var c = ui.el("div");
      c.style.cssText = "background:var(--panel-bg,#1e293b);border:1px solid var(--border,#334155);border-radius:8px;padding:10px;text-align:center;";
      c.innerHTML = '<div class="dim" style="font-size:11px">' + esc(label) + '</div>' +
                    '<div style="font-size:22px;font-weight:600;color:' + (color || "inherit") + '">' + val + "</div>";
      return c;
    }
    cards.appendChild(card("总标的", (h.total != null ? h.total : "-")));
    cards.appendChild(card("健康", h.active != null ? h.active : "-", "#16a34a"));
    cards.appendChild(card("降级", h.degraded != null ? h.degraded : "-", "#d97706"));
    cards.appendChild(card("失效", h.dead != null ? h.dead : "-", "#dc2626"));
    cards.appendChild(card("库行数", stats.total_rows != null ? stats.total_rows.toLocaleString() : "-"));
    cards.appendChild(card("标的数", stats.codes != null ? stats.codes : "-"));
    b.appendChild(cards);

    // 最近采集
    var infoHtml = "";
    var lc = status && status.last_collect;
    infoHtml += !lc ? '<div class="dim">暂无采集记录</div>' : kv("最近采集",
      '<span class="' + (lc.ok ? "green" : "red") + '">' + (lc.ok ? "成功" : "失败") + "</span> " +
      (lc.requested != null ? "请求 " + lc.requested + " · " : "") +
      (lc.collected != null ? "成功 " + lc.collected + " · " : "") +
      (lc.rows != null ? "行 " + lc.rows : ""));
    if (status && status.last_collect_ts) {
      var d = new Date(Number(status.last_collect_ts) * 1000);
      infoHtml += kv("采集时间", fmtTs(status.last_collect_ts) + " " +
        (d.getHours() < 10 ? "0" : "") + d.getHours() + ":" + (d.getMinutes() < 10 ? "0" : "") + d.getMinutes());
    }
    b.innerHTML += infoHtml;

    // 操作按钮
    var ops = ui.el("div");
    ops.style.cssText = "margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;";
    var btnCollect = ui.el("button", "btn primary", "▶ 手动采集");
    var btnRefresh = ui.el("button", "btn", "↻ 刷新");
    btnCollect.addEventListener("click", function () { doCollect(body); });
    btnRefresh.addEventListener("click", function () { loadAll(body); });
    ops.appendChild(btnCollect); ops.appendChild(btnRefresh);
    b.appendChild(ops);

    p.appendChild(b);
    body.appendChild(p);
  }

  function kv(k, v) {
    return '<div class="kv"><span class="dim">' + esc(k) + "</span><span>" + v + "</span></div>";
  }

  function doCollect(body) {
    var log = body.querySelector("#kline-collect-log");
    if (!log) {
      log = ui.el("div");
      log.id = "kline-collect-log";
      log.style.cssText = "margin-top:8px;font-size:11px;color:var(--dim);font-family:var(--mono);";
      body.appendChild(log);
    }
    log.innerHTML = "采集中…（约 20-60s，请勿重复点击）";
    api.post("/v1/quant/kline/collect", {}, 90000).then(function (r) {
      var m = r.ok ? "成功" : "失败";
      log.innerHTML = '<span class="' + (r.ok ? "green" : "red") + '">' + m + "</span> · " +
        "请求 " + r.requested + " · 成功 " + r.collected + " · 行 " + r.rows +
        (r.failed && r.failed.length ? " · 失败 " + r.failed.length + " [" + esc(r.failed.join(",")) + "]" : "") +
        " · " + (r.elapsed != null ? r.elapsed + "s" : "");
      loadAll(body, true);
    }).catch(function (e) {
      log.innerHTML = '<span class="red">采集失败</span> ' + esc(e.message);
    });
  }

  // ── 订阅列表 ─────────────────────────────────────
  function renderSubTable(body, subsResp) {
    var p = ui.el("div", "panel");
    p.appendChild(head("标的订阅", "租户隔离 · 健康度 · 采集优先级"));
    var b = ui.el("div", "panel-body");
    var items = (subsResp && subsResp.items) || [];
    if (!items.length) {
      b.innerHTML = '<div class="empty">暂无订阅——点击「＋ 添加标的」</div>';
    } else {
      // 筛选器
      var bar = ui.el("div");
      bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;";
      var inp = ui.el("input");
      inp.placeholder = "搜索代码/名称…";
      inp.value = US.filter;
      inp.style.cssText = "padding:4px 8px;border-radius:6px;border:1px solid var(--border,#334155);background:#0f172a;color:inherit;";
      inp.addEventListener("input", function () { US.filter = inp.value.trim().toLowerCase(); US.page = 0; redrawTable(b, items); });
      var sel = ui.el("select");
      sel.style.cssText = "padding:4px 8px;border-radius:6px;border:1px solid var(--border,#334155);background:#0f172a;color:inherit;";
      ["all", "active", "degraded", "dead", "inactive"].forEach(function (s) {
        var o = ui.el("option", null, s === "all" ? "全部状态" : s);
        o.value = s;
        if (s === US.status) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener("change", function () { US.status = sel.value; US.page = 0; redrawTable(b, items); });
      var btnAdd = ui.el("button", "btn", "＋ 添加标的");
      btnAdd.addEventListener("click", function () { promptAdd(body, items); });
      bar.appendChild(inp); bar.appendChild(sel); bar.appendChild(btnAdd);
      b.appendChild(bar);
      redrawTable(b, items);
    }
    p.appendChild(b);
    body.appendChild(p);
  }

  function redrawTable(b, items) {
    var old = b.querySelector(".kline-sub-wrap");
    if (old) old.remove();
    var wrap = ui.el("div");
    wrap.className = "kline-sub-wrap";
    var filtered = items.filter(function (it) {
      var s = US.status === "all" || it.status === US.status;
      var f = !US.filter ||
        (it.code && it.code.toLowerCase().indexOf(US.filter) >= 0) ||
        (it.name && it.name.toLowerCase().indexOf(US.filter) >= 0);
      return s && f;
    });
    if (!filtered.length) { wrap.innerHTML = '<div class="empty">无匹配标的</div>'; b.appendChild(wrap); return; }
    var totalPages = Math.max(1, Math.ceil(filtered.length / US.pageSize));
    if (US.page >= totalPages) US.page = totalPages - 1;
    var pageItems = filtered.slice(US.page * US.pageSize, (US.page + 1) * US.pageSize);
    var cols = [
      { key: "code", label: "代码", render: function (r) { return '<span class="mono">' + esc(r.code) + "</span>"; } },
      { key: "name", label: "名称", render: function (r) { return esc(r.name || "-"); } },
      { key: "health_score", label: "健康度", render: function (r) { return healthDots(r.health_score); } },
      { key: "priority", label: "优先级", render: function (r) {
        var m = { "2": "🔴 高", "1": "🟠 中", "0": "🟢 普通", "-1": "⚪ 低", "-2": "⚪ 最低" };
        return m[String(r.priority)] || r.priority;
      } },
      { key: "last_collect_date", label: "最后采集", render: function (r) { return r.last_collect_date || "-"; } },
      { key: "status", label: "状态", render: function (r) { return statusChip(r.status); } },
      { key: "_op", label: "操作", noSort: true, render: function (r) {
        return '<button class="btn" data-act="hist" data-id="' + esc(r.code) + '">历史</button> ' +
               (r.status !== "inactive"
                 ? '<button class="btn" data-act="unsub" data-sid="' + esc(r.subscription_id) + '">取消</button>'
                 : "");
      } },
    ];
    ui.renderTable(wrap, cols, pageItems);
    // 事件
    wrap.querySelectorAll("button[data-act]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.dataset.act === "unsub") doUnsubscribe(btn.dataset.sid, b, items);
        else if (btn.dataset.act === "hist") showHistory(btn.dataset.id);
      });
    });
    // 分页
    if (totalPages > 1) {
      var pg = ui.el("div");
      pg.style.cssText = "margin-top:8px;display:flex;gap:8px;align-items:center;";
      var prev = ui.el("button", "btn", "上一页");
      var next = ui.el("button", "btn", "下一页");
      prev.disabled = US.page === 0;
      next.disabled = US.page >= totalPages - 1;
      prev.addEventListener("click", function () { US.page--; redrawTable(b, items); });
      next.addEventListener("click", function () { US.page++; redrawTable(b, items); });
      pg.appendChild(prev);
      pg.appendChild(ui.el("span", "dim", "第 " + (US.page + 1) + " / " + totalPages + " 页 · 共 " + filtered.length + " 条"));
      pg.appendChild(next);
      wrap.appendChild(pg);
    }
    b.appendChild(wrap);
  }

  function promptAdd(body, items) {
    var code = prompt("输入 6 位股票代码：", "");
    if (!code) return;
    code = code.trim();
    if (!/^\d{6}$/.test(code)) { ui.toast("代码必须是 6 位数字", "err"); return; }
    api.post("/v1/quant/kline/subscribe", { code: code, priority: 0 }, 15000).then(function (r) {
      if (r.ok) { ui.toast("已订阅 " + code); loadAll(body); }
      else ui.toast(r.error || "订阅失败", "err");
    }).catch(function (e) { ui.toast("订阅失败: " + e.message, "err"); });
  }

  function doUnsubscribe(sid, b, items) {
    if (!window.confirm("确定取消订阅该标的？(保留历史 K 线)")) return;
    api.del("/v1/quant/kline/unsubscribe/" + encodeURIComponent(sid), 15000).then(function (r) {
      if (r.ok) { ui.toast("已取消订阅"); loadAll(b); }
      else ui.toast(r.error || "取消失败", "err");
    }).catch(function (e) { ui.toast("取消失败: " + e.message, "err"); });
  }

  function showHistory(code) {
    api.get("/v1/quant/kline/health/history?code=" + encodeURIComponent(code) + "&days=30", null, 15000)
      .then(function (d) {
        var items = d.items || [];
        if (!items.length) { ui.toast(code + " 暂无健康历史"); return; }
        var lines = items.slice(0, 10).map(function (it) {
          return it.log_date + " · 成功率 " + Math.round(it.success_rate * 100) + "%" +
            (it.fallback_used ? " · 走兜底" : "") + " · " + it.rows_collected + " 行" +
            (it.error_reason ? " · " + it.error_reason : "");
        }).join("\n");
        alert(code + " 最近健康历史:\n" + lines);
      }).catch(function (e) { ui.toast("历史加载失败: " + e.message, "err"); });
  }

  // ── 注册面板 ───────────────────────────────────────
  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.kline_dashboard = window.LAAP.panels.kline_dashboard || {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

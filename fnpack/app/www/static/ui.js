/* LAAP 量化控制台 — ui.js
 * 组件工厂：指标卡 / 表格 / toast / 时间线 / 弹窗 / 徽章
 * 全局暴露 window.LAAP.ui
 */
(function () {
  "use strict";

  var esc = window.LAAP.api.esc;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  // ── 移动端判定（≤768px）：面板据此选择 卡片化 或 表格 ──
  function isMobile() {
    return !!(window.matchMedia && window.matchMedia("(max-width: 768px)").matches);
  }

  // ── 指标卡 ─────────────────────────────────────────
  function metricCard(label, value, opts) {
    opts = opts || {};
    var card = el("div", "metric-card");
    card.appendChild(el("div", "label", label));
    var v = el("div", "value" + (opts.cls ? " " + opts.cls : ""), value == null ? "--" : String(value));
    card.appendChild(v);
    if (opts.sub) card.appendChild(el("div", "sub", opts.sub));
    return card;
  }

  // ── 表格 ───────────────────────────────────────────
  // renderTable(container, columns, rows, opts)
  //   columns: [{key, label, render?(row)->string, cls?(row)->string,
  //              sortable?: bool, sortValue?(row)->排序键}]
  //   opts: {sortable: bool, sortKey, sortDir: 'asc'|'desc', onSort?(key, dir)}
  //   sortable 列：点击列头切换升/降序，箭头指示当前排序列；
  //   排序状态由调用方持有（opts.sortKey/sortDir + onSort 回调重渲染）。
  function renderTable(container, columns, rows, opts) {
    opts = opts || {};
    container.innerHTML = "";
    if (!rows || !rows.length) {
      container.appendChild(el("div", "empty", "暂无数据"));
      return;
    }
    // 移动端默认冻结首列（首列固定、滚动从第二列开始）；桌面端不受影响
    var isMobileNow = !!(window.matchMedia && window.matchMedia("(max-width: 768px)").matches);
    var stickyFirst = opts.stickyFirst !== false && isMobileNow;
    var wrap = el("div", "table-wrap" + (stickyFirst ? " sticky-first" : ""));
    var table = el("table");
    var thead = el("thead");
    var trh = el("tr");
    columns.forEach(function (c) {
      var th = el("th", null, c.label);
      if (c.hideMobile) th.className = "hide-mobile";
      if (opts.sortable && c.sortable) {
        th.className = (th.className ? th.className + " " : "") + "sortable";
        th.title = "点击排序";
        if (opts.sortKey === c.key) {
          th.textContent = c.label + (opts.sortDir === "desc" ? " ▼" : " ▲");
        }
        th.onclick = function () {
          var dir = "asc";
          if (opts.sortKey === c.key) dir = opts.sortDir === "asc" ? "desc" : "asc";
          if (opts.onSort) opts.onSort(c.key, dir);
        };
      }
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    table.appendChild(thead);
    var tbody = el("tbody");
    rows.forEach(function (row, i) {
      var tr = el("tr");
      columns.forEach(function (c, j) {
        var td = el("td", c.cls ? c.cls(row) : "");
        if (c.hideMobile) td.className = (td.className ? td.className + " " : "") + "hide-mobile";
        // 冻结首列：行背景对齐（奇数行 panel 底 + 偶行叠加斑马纹），横滚时不穿帮
        if (stickyFirst && j === 0) {
          td.style.background = (i % 2 === 1)
            ? "linear-gradient(0deg, rgba(255,255,255,0.02), rgba(255,255,255,0.02)), var(--panel)"
            : "var(--panel)";
          td.style.boxShadow = "2px 0 4px rgba(0,0,0,.35)";
        }
        if (c.render) td.innerHTML = c.render(row);
        else td.textContent = row[c.key] == null ? "-" : String(row[c.key]);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    container.appendChild(wrap);
  }

  // ── 表格渲染（移动端/桌面统一为表格）──
  // 移动端由 renderTable 自动冻结首列（首列固定、滚动从第二列开始）+ 列级 hideMobile 隐藏。
  function renderTableMobile(container, columns, rows, opts) {
    renderTable(container, columns, rows, opts);
  }

  // ── 移动端卡片列表：renderCards(container, rows, opts) ──
  //   opts.cardRenderer(row, i) -> DOM 或 HTML 字符串（卡片主体）
  //   opts.onTap(row, cardEl)     整卡点击（详情抽屉）
  //   opts.empty                  空态文案
  function renderCards(container, rows, opts) {
    opts = opts || {};
    container.innerHTML = "";
    if (!rows || !rows.length) {
      container.appendChild(el("div", "empty", opts.empty || "暂无数据"));
      return;
    }
    var list = el("div", "card-list");
    rows.forEach(function (row, i) {
      var card = el("div", "card-item" + (opts.onTap ? " tappable" : ""));
      var body = opts.cardRenderer ? opts.cardRenderer(row, i) : String(row);
      if (typeof body === "string") card.innerHTML = body;
      else card.appendChild(body);
      if (opts.onTap) {
        card.addEventListener("click", function () { opts.onTap(row, card); });
      }
      list.appendChild(card);
    });
    container.appendChild(list);
  }

  // ── 详情字段体：kvBody(fields) -> 供 ui.sheet/ui.modal 使用的键值列表 ──
  //   fields: [{label, value?, html?, cls?}]
  function kvBody(fields) {
    var b = el("div");
    (fields || []).forEach(function (f) {
      var r = el("div");
      r.style.cssText = "display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border-dim);";
      r.appendChild(el("span", "dim", f.label));
      var v = el("span", "mono" + (f.cls ? " " + f.cls : ""));
      if (f.html != null) v.innerHTML = f.html;
      else v.textContent = f.value == null || f.value === "" ? "-" : String(f.value);
      r.appendChild(v);
      b.appendChild(r);
    });
    return b;
  }

  // ── 将既有 tabBar 设为移动端横向可滚动 tab 栏（桌面端保持原 wrap 布局）──
  function tabScroll(tabBar) {
    if (!tabBar) return tabBar;
    // 仅移动端启用横向滚动；桌面端保留原 flex-wrap，避免 nowrap 溢出
    if (isMobile()) {
      tabBar.classList.add("tab-scroll");
      tabBar.style.flexWrap = "nowrap";
      tabBar.style.display = "flex";
    }
    return tabBar;
  }

  // ── toast ──────────────────────────────────────────
  function toast(msg, kind) {
    var wrap = document.getElementById("toast-wrap");
    if (!wrap) {
      wrap = el("div");
      wrap.id = "toast-wrap";
      document.body.appendChild(wrap);
    }
    var t = el("div", "toast " + (kind || ""), msg);
    wrap.appendChild(t);
    setTimeout(function () { t.remove(); }, 4000);
  }

  // ── 时间线 ─────────────────────────────────────────
  var MODULE_COLORS = {
    system: "#3b82f6", signal: "#f43f5e", trade: "#10b981", risk: "#f59e0b",
    market: "#8b5cf6", tick: "#8b5cf6",
  };
  var MODULE_LABELS = {
    signal: "信号", trade: "成交", risk: "风控", system: "系统",
    market: "行情", tick: "行情",
  };
  function moduleColor(type) {
    var seg = (type || "").split(".")[0];
    if (MODULE_COLORS[seg]) return MODULE_COLORS[seg];
    for (var k in MODULE_COLORS) {
      if (type && type.indexOf(k) === 0) return MODULE_COLORS[k];
    }
    return "#64748b";
  }
  function fmtTime(ts) {
    if (!ts) ts = Date.now() / 1000;
    var d = new Date(ts * 1000);
    var p = function (n) { return String(n).padStart(2, "0"); };
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " +
           p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  function tlLine(type, msg) {
    var line = el("div", "tl-line");
    line.appendChild(el("span", "t", fmtTime()));
    var seg = (type || "event").split(".")[0];
    var m = el("span", "m", MODULE_LABELS[seg] || seg);
    m.style.color = moduleColor(type);
    m.style.background = moduleColor(type) + "22";  // 同色淡底徽章
    line.appendChild(m);
    var msgEl = el("span", "msg", msg);
    line.appendChild(msgEl);
    return line;
  }
  function pushTimeline(type, msg) {
    var box = document.getElementById("timeline");
    if (!box) return;
    box.appendChild(tlLine(type, msg));
    while (box.children.length > 200) box.removeChild(box.firstChild);
    // 固定高度内裁掉超出部分，不依赖滚动
    while (box.scrollHeight > box.clientHeight && box.firstChild) {
      box.removeChild(box.firstChild);
    }
  }

  // ── 弹窗 ───────────────────────────────────────────
  function modal(title, bodyNode) {
    var mask = el("div", "modal-mask");
    var m = el("div", "modal");
    var head = el("div", "modal-head");
    head.appendChild(el("h3", null, title));
    var close = el("button", "modal-close", "×");
    close.onclick = function () { mask.remove(); };
    head.appendChild(close);
    m.appendChild(head);
    var mb = el("div", "modal-body");
    mb.appendChild(bodyNode);
    m.appendChild(mb);
    mask.appendChild(m);
    mask.addEventListener("click", function (e) { if (e.target === mask) mask.remove(); });
    document.body.appendChild(mask);
    return mask;
  }

  // ── 底部抽屉（移动端全宽）/ 居中弹窗（桌面端）：详情、长内容 ──
  // sheet(title, bodyNode, opts) — 复用 modal 结构，body 强制可滚动；
  // 移动端由 style-mobile.css 将 .modal 渲染为底部抽屉。
  function sheet(title, bodyNode, opts) {
    opts = opts || {};
    var mask = el("div", "modal-mask");
    var m = el("div", "modal modal-sheet");
    var head = el("div", "modal-head");
    head.appendChild(el("h3", null, title));
    var close = el("button", "modal-close", "×");
    close.onclick = function () { mask.remove(); };
    head.appendChild(close);
    m.appendChild(head);
    var mb = el("div", "modal-body");
    mb.style.overflowY = "auto";
    mb.appendChild(bodyNode);
    m.appendChild(mb);
    mask.appendChild(m);
    mask.addEventListener("click", function (e) { if (e.target === mask) mask.remove(); });
    document.body.appendChild(mask);
    return mask;
  }

  // ── 徽章/动作 ──────────────────────────────────────
  function actionBadge(action) {
    var cls = { buy: "buy", sell: "sell", hold: "hold", abstain: "abstain" }[action] || "hold";
    return '<span class="act ' + cls + '">' + esc(action) + "</span>";
  }
  function chgTxt(chg) {
    if (chg == null) return '<span class="mono">-</span>';
    var s = (chg > 0 ? "+" : "") + Number(chg).toFixed(2) + "%";
    var cls = chg > 0 ? "up" : (chg < 0 ? "down" : "");
    return '<span class="mono ' + cls + '">' + s + "</span>";
  }

  // ── K线图（纯 SVG 蜡烛图 + 成交量，零依赖）────────────
  // klineChart(container, data, opts)
  //   data: [{open, close, high, low, volume}]（按时间升序）
  //   opts: {height, showVolume, upColor, downColor}
  // 返回 container（内建 svg + 标题行），便于链式或二次替换
  function klineChart(container, data, opts) {
    opts = opts || {};
    var height = opts.height || 260;
    var up = opts.upColor || "#f43f5e";    // A股红涨
    var down = opts.downColor || "#10b981"; // A股绿跌
    var rows = data || [];
    container.innerHTML = "";
    if (!rows.length) {
      container.appendChild(el("div", "empty", "无K线数据"));
      return container;
    }
    // 布局：上 70% K线，下 30% 成交量
    var pad = { top: 12, right: 10, bottom: 8, left: 52 };
    var priceH = (height - 40) * 0.72;
    var volH = (height - 40) * 0.28;
    var w = container.clientWidth || 640;
    var plotW = w - pad.left - pad.right;

    var hi = Math.max.apply(null, rows.map(function (r) { return Number(r.high); }));
    var lo = Math.min.apply(null, rows.map(function (r) { return Number(r.low); }));
    var maxVol = Math.max.apply(null, rows.map(function (r) { return Number(r.volume) || 0; })) || 1;
    var range = (hi - lo) || 1;
    var n = rows.length;
    var bw = Math.max(1.5, plotW / n * 0.62);   // 蜡烛宽
    var gap = plotW / n;

    function px(i) { return pad.left + i * gap + gap / 2; }
    function py(v) { return pad.top + (hi - v) / range * priceH; }
    function volY(v) { return pad.top + priceH + 6 + (1 - (v / maxVol)) * volH; }

    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", w);
    svg.setAttribute("height", height);
    svg.setAttribute("viewBox", "0 0 " + w + " " + height);

    // 网格 + 价格刻度（4 条）
    for (var g = 0; g <= 4; g++) {
      var gy = pad.top + priceH * g / 4;
      var line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", pad.left); line.setAttribute("x2", w - pad.right);
      line.setAttribute("y1", gy); line.setAttribute("y2", gy);
      line.setAttribute("stroke", "#273449"); line.setAttribute("stroke-width", "1");
      svg.appendChild(line);
      var val = hi - range * g / 4;
      var t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", pad.left - 6); t.setAttribute("y", gy + 4);
      t.setAttribute("text-anchor", "end");
      t.setAttribute("fill", "#64748b"); t.setAttribute("font-size", "10");
      t.textContent = Number(val).toFixed(2);
      svg.appendChild(t);
    }

    // 蜡烛 + 影线 + 成交量
    for (var i = 0; i < n; i++) {
      var r = rows[i];
      var o = Number(r.open), c = Number(r.close);
      var h = Number(r.high), l = Number(r.low);
      var v = Number(r.volume) || 0;
      var color = c >= o ? up : down;
      var x = px(i);
      // 影线
      var wick = document.createElementNS("http://www.w3.org/2000/svg", "line");
      wick.setAttribute("x1", x); wick.setAttribute("x2", x);
      wick.setAttribute("y1", py(h)); wick.setAttribute("y2", py(l));
      wick.setAttribute("stroke", color); wick.setAttribute("stroke-width", "1");
      svg.appendChild(wick);
      // 蜡烛体
      var body = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      var yTop = py(Math.max(o, c));
      var bH = Math.max(1, Math.abs(py(o) - py(c)));
      body.setAttribute("x", x - bw / 2); body.setAttribute("y", yTop);
      body.setAttribute("width", bw); body.setAttribute("height", bH);
      body.setAttribute("fill", color);
      svg.appendChild(body);
      // 成交量（间隔采样避免过密）
      if (i % Math.max(1, Math.floor(n / 60)) === 0) {
        var vr = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        vr.setAttribute("x", x - bw / 2);
        vr.setAttribute("y", volY(v));
        vr.setAttribute("width", bw);
        vr.setAttribute("height", pad.top + priceH + 6 + volH - volY(v));
        vr.setAttribute("fill", color); vr.setAttribute("opacity", "0.35");
        svg.appendChild(vr);
      }
    }
    container.appendChild(svg);
    // 摘要行：最新价/涨跌
    var last = rows[n - 1];
    var chg = last.close >= last.open ? "涨" : "跌";
    var sum = el("div", "mono", "最新 " + Number(last.close).toFixed(2) +
                 " · " + chg + " · " + n + " 根K线");
    sum.style.cssText = "color:#94a3b8;font-size:11px;margin-top:4px;";
    container.appendChild(sum);

    // 容器尺寸变化自动重绘（移动端旋转/弹层展开/分栏变化）；宽不变时跳过避免死循环
    if (window.ResizeObserver) {
      try {
        var ro = new ResizeObserver(function () {
          var nw = container.clientWidth || 640;
          if (Math.abs(nw - w) > 1) {
            w = nw;
            klineChart(container, data, opts);
          }
        });
        if (container.__klineRO) container.__klineRO.disconnect();
        container.__klineRO = ro;
        ro.observe(container);
      } catch (e) { /* 低版本浏览器忽略 */ }
    }
    return container;
  }

  // ── sparkline：纯 SVG 迷你折线（净值/收益对比复用，零依赖）──
  function sparkline(container, values, opts) {
    opts = opts || {};
    if (!values || !values.length) {
      container.innerHTML = '<div class="empty">无数据</div>';
      return container;
    }
    var h = opts.height || 48;
    var w = opts.width || 320;
    var color = opts.color || "#3b82f6";
    var first = Number(values[0]), last = Number(values[values.length - 1]);
    if (!opts.color) {
      color = last > first ? "var(--buy)" : last < first ? "var(--sell)" : "var(--dim)";
    }
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    var range = (max - min) || 1;
    var pad = 3;
    var pts = values.map(function (v, i) {
      return ((pad + i * (w - 2 * pad) / Math.max(1, values.length - 1))) + "," +
             (pad + (h - 2 * pad) - (Number(v) - min) / range * (h - 2 * pad));
    }).join(" ");
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", h);
    var poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    poly.setAttribute("points", pts);
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", color);
    poly.setAttribute("stroke-width", "1.5");
    svg.appendChild(poly);
    container.innerHTML = "";
    container.appendChild(svg);
    return container;
  }

  // ── autoScroll：区域内自动逐行滚动扫描（到底翻页循环，悬停暂停）──
  function autoScroll(container, opts) {
    opts = opts || {};
    var interval = opts.interval || 2000;  // 滚动步进间隔 ms
    var step = opts.step || 28;            // 每次滚动像素（约一行）
    var timer = null;
    function tick() {
      // 内容未超出可视区（无需滚动）时跳过
      if (container.scrollHeight <= container.clientHeight + 2) return;
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
        container.scrollTop = 0;  // 到底翻页（回顶循环）
      } else {
        container.scrollTop += step;
      }
    }
    function start() {
      if (timer) return;
      timer = setInterval(tick, interval);
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
    }
    start();
    container.addEventListener("mouseenter", stop);   // 悬停暂停（便于查看）
    container.addEventListener("mouseleave", start);
    return { start: start, stop: stop };
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.ui = {
    el: el, esc: esc, isMobile: isMobile,
    metricCard: metricCard,
    renderTable: renderTable,
    renderTableMobile: renderTableMobile,
    renderCards: renderCards,
    kvBody: kvBody,
    tabScroll: tabScroll,
    toast: toast,
    pushTimeline: pushTimeline,
    tlLine: tlLine,
    modal: modal,
    sheet: sheet,
    actionBadge: actionBadge,
    chgTxt: chgTxt,
    fmtTime: fmtTime,
    klineChart: klineChart,
    // P2-P4 契约：miniKline 对齐既有 klineChart（纯 SVG 蜡烛图，零依赖）
    miniKline: klineChart,
    sparkline: sparkline,
    autoScroll: autoScroll,
  };
})();

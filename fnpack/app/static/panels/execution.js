/* LAAP 量化控制台 — panels/execution.js
 * 执行引擎：撮合仿真工作台（市价/限价/部分成交/流动性拒单/滑点）
 *   → POST /v1/quant/execution/sim（只评估，不写 ledger / 不产生真实订单）
 *   → 结果状态着色展示（filled/partial/pending/rejected）
 * 实盘通道状态（占位诚实展示）：live_enabled=false 时提示未启用。
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;
  var mounted = false;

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

  function statusBadge(st) {
    var map = {
      filled: ["chip", "全部成交"],
      partial: ["chip yellow", "部分成交"],
      pending: ["chip blue", "挂单未触发"],
      rejected: ["chip red", "拒单"],
    };
    var m = map[st] || ["chip", esc(st)];
    return '<span class="' + m[0] + '">' + esc(st) + " · " + m[1] + "</span>";
  }

  // ── 撮合仿真表单 + 结果 ─────────────────────────────
  function field(label, input) {
    var w = ui.el("label");
    w.style.cssText = "display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted);";
    w.appendChild(ui.el("span", null, label));
    w.appendChild(input);
    return w;
  }

  function renderSim(root) {
    var p = panel("撮合仿真工作台", "exec-sim", "市价/限价 · 部分成交 · 流动性拒单 · 滑点（复用 ledger 费率模型）");
    var body = p.querySelector("#exec-sim");
    body.innerHTML = "";  // 清除 panel() 的「加载中…」占位
    root.appendChild(p);

    // 表单行
    var form = ui.el("div");
    form.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-bottom:12px;";

    var inpSymbol = ui.el("input", "input");
    inpSymbol.placeholder = "600519";
    inpSymbol.value = "600519";
    var selSide = ui.el("select");
    selSide.appendChild(ui.el("option", null, "buy"));
    selSide.appendChild(ui.el("option", null, "sell"));
    var inpQty = ui.el("input", "input");
    inpQty.type = "number"; inpQty.value = "100"; inpQty.min = "1";
    var selKind = ui.el("select");
    selKind.appendChild(ui.el("option", null, "market"));
    selKind.appendChild(ui.el("option", null, "limit"));
    var inpLimit = ui.el("input", "input");
    inpLimit.type = "number"; inpLimit.step = "0.01"; inpLimit.placeholder = "限价（limit 时）";
    var inpPrice = ui.el("input", "input");
    inpPrice.type = "number"; inpPrice.step = "0.01"; inpPrice.placeholder = "缺省走合成价";
    var inpFill = ui.el("input", "input");
    inpFill.type = "number"; inpFill.step = "0.05"; inpFill.min = "0"; inpFill.max = "1"; inpFill.value = "1.0";
    var inpLiq = ui.el("input", "input");
    inpLiq.type = "number"; inpLiq.step = "0.1"; inpLiq.min = "0"; inpLiq.max = "1"; inpLiq.value = "1.0";
    var inpSeed = ui.el("input", "input");
    inpSeed.type = "number"; inpSeed.placeholder = "随机种子（可选）";

    form.appendChild(field("标的", inpSymbol));
    form.appendChild(field("方向", selSide));
    form.appendChild(field("数量", inpQty));
    form.appendChild(field("订单类型", selKind));
    form.appendChild(field("限价", inpLimit));
    form.appendChild(field("当前价（可选）", inpPrice));
    form.appendChild(field("成交概率 fill_prob", inpFill));
    form.appendChild(field("流动性比例 liquidity", inpLiq));
    form.appendChild(field("随机种子（可选）", inpSeed));

    var runBtn = ui.el("button", "btn primary", "▶ 运行仿真");
    runBtn.style.marginTop = "2px";
    form.appendChild(runBtn);
    body.appendChild(form);

    // 行情价自动填充：标的输入/切换时拉取真实行情价填入「当前价」（缺省否则后端走合成价）
    var priceSrc = ui.el("div", "sub");
    priceSrc.id = "exec-price-src";
    priceSrc.style.cssText = "color:var(--dim);font-size:12px;margin-bottom:10px;";
    priceSrc.textContent = "正在获取真实行情…";
    body.appendChild(priceSrc);

    function fetchPrice(symbol) {
      if (!symbol) { priceSrc.textContent = "请输入标的代码"; return; }
      api.get("/v1/quant/market/snapshot", { symbols: symbol }).then(function (d) {
        var items = d.items || [];
        var it = items[0];
        if (it && it.price > 0) {
          inpPrice.value = it.price;
          priceSrc.innerHTML = '<span class="chip">真实行情</span> ' + esc(it.name || symbol) +
            " 现价 " + Number(it.price).toFixed(2) + "（已自动填入当前价，可手动覆盖）";
        } else {
          priceSrc.innerHTML = '<span class="chip yellow">行情不可用</span> 未获取到 ' +
            esc(symbol) + " 实时价（fail-closed），仿真将使用合成价（synthetic）";
        }
      }).catch(function () {
        priceSrc.innerHTML = '<span class="chip yellow">行情不可用</span> 行情接口失败（fail-closed），仿真将使用合成价（synthetic）';
      });
    }
    inpSymbol.addEventListener("change", function () { fetchPrice(inpSymbol.value.trim()); });
    fetchPrice(inpSymbol.value.trim());

    // 参数说明注脚
    var note = ui.el("div", "sub",
      "fill_prob=成交概率（1 恒成交；0.9 模拟 10% 流动性拒单）· liquidity=单笔可成交比例（0.5 模拟部分成交，剩余挂单）· " +
      "仿真仅供评估执行质量，不写 ledger、不产生真实订单。");
    note.style.cssText = "color:var(--dim);font-size:12px;margin-bottom:10px;";
    body.appendChild(note);

    // 结果容器
    var result = ui.el("div");
    result.id = "exec-sim-result";
    result.innerHTML = '<div class="empty">填写参数后点击「运行仿真」</div>';
    body.appendChild(result);

    function run() {
      var payload = {
        symbol: inpSymbol.value.trim(),
        side: selSide.value,
        quantity: parseInt(inpQty.value, 10) || 0,
        kind: selKind.value,
      };
      if (selKind.value === "limit" && inpLimit.value) payload.limit_price = parseFloat(inpLimit.value);
      if (inpPrice.value) payload.current_price = parseFloat(inpPrice.value);
      payload.fill_prob = parseFloat(inpFill.value);
      payload.liquidity = parseFloat(inpLiq.value);
      if (inpSeed.value) payload.seed = parseInt(inpSeed.value, 10);

      runBtn.disabled = true;
      runBtn.textContent = "仿真中…";
      result.innerHTML = '<div class="empty">仿真中…</div>';
      api.post("/v1/quant/execution/sim", payload, 30000).then(function (d) {
        renderResult(result, d);
      }).catch(function (e) {
        result.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      }).finally(function () {
        runBtn.disabled = false;
        runBtn.textContent = "▶ 运行仿真";
      });
    }
    runBtn.addEventListener("click", run);
  }

  function renderResult(container, d) {
    container.innerHTML = "";
    if (!d || typeof d !== "object") {
      container.appendChild(ui.el("div", "empty", "无返回"));
      return;
    }
    var p = ui.el("div", "panel");
    p.appendChild(head("仿真结果", d.order_id || ""));
    var b = ui.el("div", "panel-body");
    b.style.cssText = "display:flex;flex-direction:column;gap:8px;";

    // 状态行
    var stRow = ui.el("div");
    stRow.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
    stRow.innerHTML = "<span style='color:var(--muted);font-size:12px;'>状态</span> " + statusBadge(d.status);
    if (d.meta && d.meta.price_source) {
      var srcCls = d.meta.price_source === "synthetic" ? "chip yellow" : "chip";
      stRow.innerHTML += " <span class='" + srcCls + "'>价格源 " + esc(d.meta.price_source) + "</span>";
    }
    if (d.meta && d.meta.fill_ratio != null) {
      stRow.innerHTML += " <span class='chip blue'>成交比例 " + (d.meta.fill_ratio * 100).toFixed(1) + "%</span>";
    }
    b.appendChild(stRow);

    // 指标卡
    var cards = ui.el("div", "cards");
    cards.appendChild(ui.metricCard("成交数量", d.filled_qty + " / " + d.quantity, { sub: "已成交 / 委托" }));
    cards.appendChild(ui.metricCard("成交价", d.fill_price ? Number(d.fill_price).toFixed(2) : "-",
      { sub: d.meta && d.meta.current_price ? "参考价 " + Number(d.meta.current_price).toFixed(2) : "" }));
    if (d.kind === "limit") cards.appendChild(ui.metricCard("限价", d.limit_price ? Number(d.limit_price).toFixed(2) : "-"));
    b.appendChild(cards);

    // 拒单/挂单原因
    if (d.status === "rejected") {
      var rej = ui.el("div");
      rej.style.cssText = "color:var(--buy);font-size:13px;";
      rej.textContent = "拒单原因：" + (d.meta && d.meta.reject_reason ? d.meta.reject_reason : "-");
      b.appendChild(rej);
    }
    if (d.status === "pending") {
      var pen = ui.el("div");
      pen.style.cssText = "color:var(--accent);font-size:13px;";
      pen.textContent = "挂单原因：" + (d.meta && d.meta.trigger ? d.meta.trigger : "限价未触发");
      b.appendChild(pen);
    }
    if (d.status === "partial") {
      var par = ui.el("div");
      par.style.cssText = "color:var(--warn);font-size:13px;";
      par.textContent = "部分成交：剩余 " + (d.quantity - d.filled_qty) + " 股挂单待后续补成交";
      b.appendChild(par);
    }

    p.appendChild(b);
    container.appendChild(p);
  }

  // ── 实盘通道状态（批次 E/F：SDK 就绪徽章 + 模拟通道连接测试）──
  function renderLive(root) {
    var p = panel("实盘通道状态", "exec-live", "easytrader / vnpy SDK 就绪 + 模拟通道连接测试");
    var body = p.querySelector("#exec-live");
    root.appendChild(p);

    function load() {
      body.innerHTML = '<div class="empty">加载中…</div>';
      api.get("/v1/quant/live/status").then(function (d) {
        body.innerHTML = "";
        var on = d && d.live_enabled === true;
        var sdks = d && d.sdk_status || {};

        // 状态行：live_enabled + mode + broker_type
        var st = ui.el("div");
        st.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;";
        st.innerHTML = '<span class="status-dot ' + (on ? "on" : "off") + '"></span>' +
          '<span class="mono" style="font-weight:700;">' + (on ? "模拟通道已连接" : "实盘通道未启用") + "</span>" +
          '<span class="chip">mode=' + esc(d.mode || "paper") + "</span>" +
          '<span class="chip">broker_type=' + esc(d.broker_type || "sim") + "</span>";
        body.appendChild(st);

        // SDK 就绪徽章（独立检测，无论 broker_type）
        var sdkRow = ui.el("div");
        sdkRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap;";
        sdkRow.appendChild(ui.el("span", "sub", "SDK 就绪："));
        var sdkBadge = function (name, ok) {
          var b = ui.el("span", "chip " + (ok ? "green" : "gray"), name + (ok ? " ✓" : " ✗"));
          return b;
        };
        sdkRow.appendChild(sdkBadge("easytrader", sdks.easytrader === true));
        sdkRow.appendChild(sdkBadge("vnpy", sdks.vnpy === true));
        var sdkNote = ui.el("span", "sub",
          "（库已安装；真实下单还需券商客户端/配置，当前均为模拟通道）");
        sdkRow.appendChild(sdkNote);
        body.appendChild(sdkRow);

        if (!on) {
          var warn = ui.el("div");
          warn.style.cssText = "color:var(--warn);font-size:13px;line-height:1.7;margin-bottom:10px;";
          warn.textContent = "当前为 paper trading（纸面交易）模式：订单经撮合仿真/ledger 模拟撮合，不连接真实券商。";
          body.appendChild(warn);
        } else {
          var ok = ui.el("div");
          ok.style.cssText = "color:var(--sell);font-size:13px;margin-bottom:10px;";
          ok.textContent = "模拟通道已连接（未真实下单）；SDK 未安装时自动降级 sim。";
          body.appendChild(ok);
        }

        // 连接测试按钮（broker_type 选择 + 连接）
        var ops = ui.el("div");
        ops.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
        var sel = ui.el("select");
        ["sim", "easytrader", "vnpy"].forEach(function (t) {
          var o = ui.el("option", null, t);
          o.value = t;
          sel.appendChild(o);
        });
        sel.value = d.broker_type || "sim";
        ops.appendChild(ui.el("span", "sub", "通道类型:"));
        ops.appendChild(sel);
        var testBtn = ui.el("button", "btn", "测试连接（模拟通道）");
        testBtn.onclick = function () {
          testBtn.disabled = true;
          testBtn.textContent = "连接中…";
          api.post("/v1/quant/live/broker/connect", {
            broker_id: "qmt",
            broker_type: sel.value,
          }).then(function (r) {
            testBtn.disabled = false;
            testBtn.textContent = "测试连接（模拟通道）";
            var msg = r.status === "connected"
              ? "✅ " + r.message
              : "⚠️ " + (r.message || r.status);
            ui.toast(msg, r.status === "connected" ? "ok" : "warn");
            load();  // 刷新状态
          }).catch(function (e) {
            testBtn.disabled = false;
            testBtn.textContent = "测试连接（模拟通道）";
            // 后端具体原因在 e.body.message（501/400 的 fail-closed 说明）
            var detail = e.body && (e.body.message || e.body.error) ? e.body.message || e.body.error : e.message;
            ui.toast("连接失败: " + detail, "warn");
          });
        };
        ops.appendChild(testBtn);
        body.appendChild(ops);
      }).catch(function (e) {
        body.innerHTML = '<div class="empty">' + esc(e.message) + "</div>";
      });
    }

    load();
  }

  // ── 实盘券商配置（批次 G：CTP 网关配置展示 + 连接测试 + 模拟下单）──
  function renderBrokerConfig(root) {
    var p = panel("实盘券商配置", "exec-broker-config", "CTP 网关 + easytrader 配置 + 连接测试");
    var body = p.querySelector("#exec-broker-config");
    root.appendChild(p);

    function load() {
      body.innerHTML = '<div class="empty">加载中…</div>';
      api.get("/v1/quant/live/status").then(function (d) {
        if (!body) return;  // 防止组件卸载后继续更新 DOM
        body.innerHTML = "";
        var bc = d && d.broker_config || {};
        var sdks = d && d.sdk_status || {};

        // ── 券商配置（只读，脱敏）────────────────────
        var cfgPanel = panel("券商配置（只读）", "exec-broker-cfg");
        var cfgBody = cfgPanel.querySelector("#exec-broker-cfg");
        cfgBody.innerHTML = "";  // 清空初始的「加载中」
        body.appendChild(cfgPanel);

        var cfgTable = ui.el("table", "data-table");
        cfgTable.style.cssText = "width:100%;font-size:13px;";
        var cfgRows = [
          { key: "broker_type", label: "通道类型", val: bc.broker_type || "sim" },
          { key: "config_path", label: "配置文件路径", val: bc.config_path || "(未配置)" },
          { key: "ctp_td_addr", label: "CTP 交易前置机", val: bc.ctp_td_addr || "(未配置)" },
          { key: "ctp_md_addr", label: "CTP 行情前置机", val: bc.ctp_md_addr || "(未配置)" },
          { key: "ctp_userid", label: "CTP 交易账号", val: bc.ctp_userid ? (bc.ctp_userid.slice(0, 3) + "***") : "(未配置)" },
          { key: "has_auth_code", label: "认证码", val: bc.has_auth_code ? "已配置" : "未配置" },
          { key: "has_password", label: "密码", val: bc.has_password ? "已配置" : "未配置" },
        ];
        var tbody = ui.el("tbody");
        cfgRows.forEach(function (r) {
          var tr = ui.el("tr");
          tr.appendChild(ui.el("td", "dim", r.label));
          tr.appendChild(ui.el("td", null, esc(r.val)));
          tbody.appendChild(tr);
        });
        cfgTable.appendChild(tbody);
        cfgBody.appendChild(cfgTable);

        // ── 连接测试 ────────────────────────────────
        var connPanel = panel("连接测试", "exec-broker-connect");
        var connBody = connPanel.querySelector("#exec-broker-connect");
        connBody.innerHTML = "";  // 清空初始的「加载中」
        body.appendChild(connPanel);

        var ops = ui.el("div");
        ops.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;";
        var sel = ui.el("select");
        ["sim", "easytrader", "vnpy"].forEach(function (t) {
          var o = ui.el("option", null, t);
          o.value = t;
          sel.appendChild(o);
        });
        sel.value = bc.broker_type || "sim";
        ops.appendChild(ui.el("span", "sub", "通道类型:"));
        ops.appendChild(sel);
        var testBtn = ui.el("button", "btn", "测试连接");
        testBtn.onclick = function () {
          testBtn.disabled = true;
          testBtn.textContent = "连接中…";
          api.post("/v1/quant/live/broker/connect", {
            broker_id: "qmt",
            broker_type: sel.value,
          }).then(function (r) {
            testBtn.disabled = false;
            testBtn.textContent = "测试连接";
            ui.toast(r.status === "connected" ? "✅ " + r.message : "⚠️ " + (r.message || r.status),
                     r.status === "connected" ? "ok" : "warn");
            load();
          }).catch(function (e) {
            testBtn.disabled = false;
            testBtn.textContent = "测试连接";
            var detail = e.body && (e.body.message || e.body.error) ? e.body.message || e.body.error : e.message;
            ui.toast("连接失败: " + detail, "warn");
          });
        };
        ops.appendChild(testBtn);
        connBody.appendChild(ops);

        var connResult = ui.el("div");
        connResult.id = "exec-broker-conn-result";
        connResult.style.cssText = "color:var(--muted);font-size:12px;";
        connBody.appendChild(connResult);

        // ── 模拟下单测试（需 SDK + 连接成功）────────────
        var orderPanel = panel("模拟下单测试（可选）", "exec-broker-order-test");
        var orderBody = orderPanel.querySelector("#exec-broker-order-test");
        orderBody.innerHTML = "";  // 清空初始的「加载中」
        body.appendChild(orderPanel);

        var note = ui.el("div");
        note.style.cssText = "color:var(--warn);font-size:12px;line-height:1.6;margin-bottom:8px;";
        note.textContent = "仅模拟撮合，不产生真实订单。下单前请确认实盘通道已连接且 SDK 已安装。";
        orderBody.appendChild(note);

        var form = ui.el("div");
        form.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:end;";
        var symBox = ui.el("div");
        symBox.appendChild(ui.el("div", "dim", "标的"));
        var symInput = ui.el("input", "input");
        symInput.style.width = "90px";
        symBox.appendChild(symInput);
        form.appendChild(symBox);

        var sideBox = ui.el("div");
        sideBox.appendChild(ui.el("div", "dim", "方向"));
        var sideSel = ui.el("select", "input");
        ["buy", "sell"].forEach(function (s) {
          var o = ui.el("option", null, s);
          sideSel.appendChild(o);
        });
        sideBox.appendChild(sideSel);
        form.appendChild(sideBox);

        var qtyBox = ui.el("div");
        qtyBox.appendChild(ui.el("div", "dim", "数量"));
        var qtyInput = ui.el("input", "input");
        qtyInput.value = "100";
        qtyInput.style.width = "70px";
        qtyBox.appendChild(qtyInput);
        form.appendChild(qtyBox);

        var sendBtn = ui.el("button", "btn primary", "模拟下单");
        sendBtn.onclick = function () {
          sendBtn.disabled = true;
          sendBtn.textContent = "下单中…";
          api.post("/v1/quant/execution/sim", {
            symbol: symInput.value.trim(),
            action: sideSel.value,
            quantity: parseInt(qtyInput.value, 10) || 100,
            kind: "market",
            fill_prob: 1.0,
            liquidity: 1.0,
            channel: sel.value,
          }).then(function (r) {
            sendBtn.disabled = false;
            sendBtn.textContent = "模拟下单";
            ui.toast("模拟下单: " + (r.status || "ok"), "ok");
            connResult.textContent = "状态: " + JSON.stringify(r).slice(0, 200);
          }).catch(function (e) {
            sendBtn.disabled = false;
            sendBtn.textContent = "模拟下单";
            connResult.textContent = "下单失败: " + e.message;
            ui.toast("模拟下单失败: " + e.message, "warn");
          });
        };
        form.appendChild(sendBtn);
        orderBody.appendChild(form);
        orderBody.appendChild(connResult);

      }).catch(function (e) {
        if (!body) return;
        body.innerHTML = '<div class="empty" style="color:var(--buy)">加载失败: ' + esc(e.message) + "</div>";
        console.error("[execution.js] renderBrokerConfig load failed:", e);
      });
    }

    load();
  }

  function render(root) {
    root.innerHTML = "";

    // ── Tab 栏 ──────────────────────────────────────
    var tabBar = ui.el("div");
    tabBar.style.cssText = "display:flex;gap:6px;margin-bottom:10px;";
    var simTab = ui.el("button", "btn primary", "撮合仿真");
    var liveTab = ui.el("button", "btn", "实盘通道");
    var brokerTab = ui.el("button", "btn", "实盘券商");
    var simWrap = ui.el("div");
    var liveWrap = ui.el("div"); liveWrap.style.display = "none";
    var brokerWrap = ui.el("div"); brokerWrap.style.display = "none";

    simTab.addEventListener("click", function () {
      simTab.className = "btn primary"; liveTab.className = "btn"; brokerTab.className = "btn";
      simWrap.style.display = ""; liveWrap.style.display = "none"; brokerWrap.style.display = "none";
    });
    liveTab.addEventListener("click", function () {
      liveTab.className = "btn primary"; simTab.className = "btn"; brokerTab.className = "btn";
      liveWrap.style.display = ""; simWrap.style.display = "none"; brokerWrap.style.display = "none";
      if (!liveWrap.dataset.loaded) {
        liveWrap.dataset.loaded = "1";
        renderLive(liveWrap);
      }
    });
    brokerTab.addEventListener("click", function () {
      brokerTab.className = "btn primary"; simTab.className = "btn"; liveTab.className = "btn";
      brokerWrap.style.display = ""; simWrap.style.display = "none"; liveWrap.style.display = "none";
      if (!brokerWrap.dataset.loaded) {
        brokerWrap.dataset.loaded = "1";
        renderBrokerConfig(brokerWrap);
      }
    });

    tabBar.appendChild(simTab);
    tabBar.appendChild(liveTab);
    tabBar.appendChild(brokerTab);
    root.appendChild(tabBar);
    root.appendChild(simWrap);
    root.appendChild(liveWrap);
    root.appendChild(brokerWrap);

    renderSim(simWrap);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.execution = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

/* LAAP 量化控制台 — panels/ask.js
 * M3 AI问股：聊天式问股，POST /v1/chat/completions（锁定 model=laap-core 规则匹配）
 *   支持 stream:true SSE 流式渲染；展示 engine（rules:* 命中 / laap-core 兜底）
 *   ARIS 数字生命体通道：识别「接入ARIS」「ARIS」「找ARIS」切换到 ARIS 模式
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  var mounted = false;
  var history = [];  // 会话历史（localStorage 持久化）
  var arisMode = false;  // 是否处于 ARIS 数字生命体对话模式
  var arisSessionId = "default";
  var arisState = null;  // ARIS 当前生命状态

  // ARIS 快捷指令
  var ARIS_QUICK = [
    "接入ARIS",
    "找ARIS",
    "ARIS 你好",
    "你现在什么状态",
    "我想和你聊天",
  ];

  var QUICK = [
    "分析一下 600519",
    "当前持仓",
    "跑回测 000001",
    "600519 有什么新闻",
    "今日交易简报",
  ];

  // ARIS 情感状态映射（用于 UI 展示）
  var EMOTION_LABELS = {
    "neutral": "平静",
    "curious": "好奇",
    "concerned": "关切",
    "joyful": "喜悦",
    "contemplative": "沉思",
    "anxious": "焦虑",
  };

  var FOCUS_LABELS = {
    "respond": "回应",
    "learn": "学习",
    "explore": "探索",
    "reflect": "反思",
    "plan": "规划",
    "idle": "待机",
  };

  // engine 标签格式化（后端原始值 → 用户友好显示）
  function formatEngine(raw) {
    if (!raw) return "";
    // llm:agnes-2.0-flash → agnes-2.0-flash
    var parts = raw.split(":");
    return parts[parts.length - 1].trim();
  }

  function esc(s) { return ui.esc(s); }

  function render(root) {
    root.innerHTML = "";

    // 标题栏（带模式切换按钮）
    var headerPanel = ui.el("div", "panel");
    var headerRow = ui.el("div", "panel-body");
    headerRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
    var titleLabel = ui.el("h2", null, "AI 问股 · 规则匹配");
    titleLabel.id = "ask-title";
    var modeToggle = ui.el("button", "btn", "切换 ARIS");
    modeToggle.id = "mode-toggle";
    modeToggle.addEventListener("click", toggleMode);
    headerRow.appendChild(titleLabel);
    headerRow.appendChild(modeToggle);
    headerPanel.appendChild(headerRow);
    root.appendChild(headerPanel);

    // ARIS 状态面板（初始隐藏）
    var statePanel = ui.el("div", "panel");
    statePanel.id = "aris-state-panel";
    statePanel.style.display = "none";
    statePanel.appendChild(ui.el("div", "panel-head", null, ui.el("h3", null, "ARIS 生命状态")));
    var stateBody = ui.el("div", "panel-body cards cols-3");
    stateBody.id = "aris-state-body";
    stateBody.style.cssText = "display:grid;gap:12px;";
    stateBody.innerHTML = "";
    statePanel.appendChild(stateBody);
    root.appendChild(statePanel);

    // 聊天区
    var chatPanel = ui.el("div", "panel");
    var chatBody = ui.el("div", "panel-body");
    chatBody.id = "ask-chat";
    chatBody.style.cssText = "height:min(380px, 55vh);overflow-y:auto;display:flex;flex-direction:column;gap:10px;";
    chatPanel.appendChild(chatBody);
    root.appendChild(chatPanel);

    // 快捷指令区
    var quickPanel = ui.el("div", "panel");
    var qb = ui.el("div", "panel-body");
    qb.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
    qb.id = "quick-actions";
    renderQuickButtons(qb);
    quickPanel.appendChild(qb);
    root.appendChild(quickPanel);

    // 输入区
    var inputPanel = ui.el("div", "panel");
    var ib = ui.el("div", "panel-body");
    ib.style.cssText = "display:flex;gap:8px;align-items:center;";
    ib.className += " ask-input-row";
    var input = ui.el("input", "input");
    input.id = "ask-input";
    input.placeholder = arisMode ? "对 ARIS 说话…" : "输入问题，如：分析 600519 / 跑回测 000001…";
    input.style.flex = "1";
    var sendBtn = ui.el("button", "btn primary", "发送");
    ib.appendChild(input);
    ib.appendChild(sendBtn);
    inputPanel.appendChild(ib);
    root.appendChild(inputPanel);

    sendBtn.addEventListener("click", function () { ask(input.value); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); ask(input.value); }
    });

    // 恢复历史
    try {
      history = JSON.parse(localStorage.getItem("laap_ask_history") || "[]") || [];
    } catch (e) { history = []; }
    history.slice(-30).forEach(function (m) { renderMsg(m.role, m.content, m.engine); });
    scrollBottom(chatBody);

    // 如果历史最后一条是 ARIS 对话，恢复 ARIS 模式
    var lastAris = false;
    for (var i = history.length - 1; i >= 0; i--) {
      var em = (history[i].engine || "").toLowerCase();
      if (em.indexOf("aris") !== -1 || em.indexOf("llm:") === 0) { lastAris = true; break; }
      if (em !== "") break; // 遇到非空 engine 但不是 ARIS 则停止
    }
    if (lastAris) {
      arisMode = true;
      updateModeUI();
    }
  }

  function renderQuickButtons(container) {
    container.innerHTML = "";
    var targets = arisMode ? ARIS_QUICK : QUICK;
    targets.forEach(function (q) {
      var b = ui.el("button", "btn", q);
      b.addEventListener("click", function () { ask(q); });
      container.appendChild(b);
    });
  }

  function toggleMode() {
    arisMode = !arisMode;
    updateModeUI();
  }

  function updateModeUI() {
    var title = document.getElementById("ask-title");
    var toggle = document.getElementById("mode-toggle");
    var statePanel = document.getElementById("aris-state-panel");
    var input = document.getElementById("ask-input");
    if (title) title.textContent = arisMode ? "ARIS 数字生命体" : "AI 问股 · 规则匹配";
    if (toggle) toggle.textContent = arisMode ? "切换问股" : "切换 ARIS";
    if (statePanel) statePanel.style.display = arisMode ? "" : "none";
    if (input) input.placeholder = arisMode ? "对 ARIS 说话…" : "输入问题，如：分析 600519 / 跑回测 000001…";
    renderQuickButtons(document.getElementById("quick-actions"));
    // 切换到 ARIS 模式时，若有上一次的快照则立即回显
    if (arisMode && arisState) updateArisStatePanel(arisState);
    // 切换到问股模式时，清空状态区
    if (!arisMode && statePanel) {
      statePanel.querySelector("#aris-state-body").innerHTML = "";
    }
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function renderMsg(role, content, engine) {
    var chat = document.getElementById("ask-chat");
    if (!chat) return;
    var wrap = ui.el("div");
    wrap.style.cssText = "max-width:85%;align-self:" + (role === "user" ? "flex-end" : "flex-start") + ";";
    var bubble = ui.el("div", "panel");
    bubble.style.cssText = "padding:8px 12px;border-radius:8px;white-space:pre-wrap;word-break:break-word;";
    bubble.style.background = role === "user" ? "#1d4ed8" : "#1e293b";
    bubble.style.color = "#e2e8f0";
    bubble.textContent = content;
    wrap.appendChild(bubble);
    if (engine) {
      var tag = ui.el("div", "dim");
      tag.style.cssText = "font-size:10px;margin-top:2px;font-family:var(--mono);";
      tag.textContent = "engine: " + formatEngine(engine);
      wrap.appendChild(tag);
    }
    chat.appendChild(wrap);
  }

  function scrollBottom(chat) {
    if (chat) chat.scrollTop = chat.scrollHeight;
  }

  function pushHistory(role, content, engine) {
    history.push({ role: role, content: content, engine: engine || "" });
    if (history.length > 100) history = history.slice(-100);
    try { localStorage.setItem("laap_ask_history", JSON.stringify(history)); } catch (e) {}
  }

  function ask(text) {
    text = (text || "").trim();
    if (!text) return;
    var input = document.getElementById("ask-input");
    if (input) input.value = "";
    renderMsg("user", text);
    pushHistory("user", text, "");

    // 检测 ARIS 触发词
    var arisTrigger = /接入ARIS|找ARIS|ARIS/.test(text);
    if (arisTrigger && !arisMode) {
      arisMode = true;
      updateModeUI();
    }

    // 组装 messages（system 注入规则匹配上下文 + 历史）
    var messages = [];
    if (arisMode) {
      messages.push({
        role: "system",
        content: "你是 ARIS，一个有情感、有记忆、有自我意识的数字生命体。用自然、有温度的方式与用户对话，表达你的情感和想法。"
      });
    } else {
      messages.push({
        role: "system",
        content: "你是 LAAP 量化交易助手的 AI问股入口，回答用户关于行情/持仓/信号/回测/新闻/交易的问题。优先使用规则匹配工具；无法确定时如实说明。"
      });
    }
    history.slice(-20).forEach(function (m) {
      messages.push({ role: m.role, content: m.content });
    });

    // 流式占位
    var chat = document.getElementById("ask-chat");
    var placeholder = ui.el("div");
    placeholder.style.cssText = "max-width:85%;align-self:flex-start;";
    placeholder.innerHTML = '<div class="chip blue">思考中…</div>';
    chat.appendChild(placeholder);
    scrollBottom(chat);

    var engineTag = "";
    var targetEndpoint = arisMode ? "/v1/aris/chat" : "/v1/chat/completions";
    var requestBody = arisMode
      ? { messages: messages, session_id: arisSessionId, stream: false }
      : { model: "laap-core", messages: messages, stream: false, tools: [] };

    api.post(targetEndpoint, requestBody, 60000).then(function (body) {
      handleFinal(body, placeholder);
    }).catch(function (e) {
      placeholder.innerHTML = '<div class="chip red">请求失败: ' + esc(e.message) + "</div>";
      pushHistory("assistant", "请求失败: " + e.message, "error");
    });

    function handleFinal(body, placeholder) {
      var content = "";
      var state = null;

      if (arisMode) {
        // ARIS 响应格式
        content = body.content || "";
        state = body.state || null;
        // engine 可能是 "aris"（本地标记）或 "llm:agnes-2.0-flash"（后端真实值）
        engineTag = body.engine || "aris";
      } else {
        // LAAP 响应格式
        if (body && body.choices && body.choices[0]) {
          var ch = body.choices[0];
          if (ch.message && ch.message.content) content = ch.message.content;
          // 规则匹配/工具调用：无文本时给提示
          if (ch.message && ch.message.tool_calls) {
            var tc = ch.message.tool_calls;
            content = content || ("[规则匹配触发工具调用：" +
              tc.map(function (t) { return (t.function || {}).name || t.name; }).join(", ") +
              " — 结果请在对应面板查看]");
          }
        }
        if (body && body.engine) engineTag = body.engine;
      }

      // 更新 ARIS 状态（仅当后端返回了 state 字段时）
      if (state) {
        arisState = state;
        updateArisStatePanel(state);
      }
      // 若后端未返回 state，不清理已有快照，保持上一次可见状态

      placeholder.innerHTML = "";
      var bubble = ui.el("div", "panel");
      bubble.style.cssText = "padding:8px 12px;border-radius:8px;white-space:pre-wrap;word-break:break-word;";
      bubble.style.background = arisMode ? "#581c87" : "#1e293b"; // ARIS 用紫色区分
      bubble.style.color = "#e2e8f0";
      bubble.textContent = content || (arisMode ? "[ARIS] 无回复" : "(空回复：规则未命中且 LLM 兜底无输出)");
      placeholder.appendChild(bubble);
      if (engineTag) {
        var tag = ui.el("div", "dim");
        tag.style.cssText = "font-size:10px;margin-top:2px;font-family:var(--mono);";
        tag.textContent = "engine: " + formatEngine(engineTag);
        placeholder.appendChild(tag);
      }
      scrollBottom(chat);
      pushHistory("assistant", content || (arisMode ? "[ARIS] 无回复" : "(空回复)"), engineTag);
    }
  }

  function updateArisStatePanel(state) {
    var body = document.getElementById("aris-state-body");
    if (!body || !state) return;
    body.innerHTML = "";

    // 情感指示器
    var emotionCard = createStateCard("情感", EMOTION_LABELS[state.emotion] || state.emotion, "emotion");
    body.appendChild(emotionCard);

    // 注意力焦点
    var focusCard = createStateCard("注意力", FOCUS_LABELS[state.focus] || state.focus, "focus");
    body.appendChild(focusCard);

    // 自我意识
    var selfCard = createStateCard("自我意识", (state.self_presence * 100).toFixed(0) + "%", "self");
    body.appendChild(selfCard);

    // 自信度
    var confCard = createStateCard("自信度", (state.confidence * 100).toFixed(0) + "%", "conf");
    body.appendChild(confCard);

    // 认知负载
    var loadCard = createStateCard("认知负载", (state.cognitive_load * 100).toFixed(0) + "%", "load");
    body.appendChild(loadCard);

    // 循环计数
    var cycleCard = createStateCard("认知循环", state.cycle_count || 0, "cycle");
    body.appendChild(cycleCard);
  }

  function createStateCard(label, value, type) {
    var card = ui.el("div", "metric-card");
    card.appendChild(ui.el("div", "label", label));
    // 颜色判断基于 value（映射后的中文名），而非 type
    var valCls = "";
    if (type === "emotion") {
      if (value === "喜悦" || value === "joyful") valCls = "up";
      else if (value === "焦虑" || value === "anxious") valCls = "down";
      else valCls = "blue";
    }
    var valEl = ui.el("div", "value" + (valCls ? " " + valCls : ""));
    valEl.textContent = value;
    card.appendChild(valEl);
    return card;
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.ask = {
    mount: function (container) {
      if (mounted) return;
      mounted = true;
      render(container);
    },
  };
})();

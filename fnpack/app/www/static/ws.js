/* LAAP 量化控制台 — ws.js
 * WebSocket 客户端（借鉴金策智算抗压写法）：
 *   心跳 15s + 180s 无 pong 过期断开 + 指数退避重连（带抖动）
 *   三级渲染队列：critical / coalesce(按 type 合并去重) / normal，50ms 预算循环
 *   增强重连：可见性恢复即重连 + 最大重试退避 + 连接质量监控 + 状态事件广播
 * 全局暴露 window.LAAP.ws
 */
(function () {
  "use strict";

  // API 基址与 api.js 保持一致：显式覆盖 > 本地访问默认 11546 > 同源(公网/反向代理)
  var API = window.LAAP_API_BASE || (function () {
    var origin = window.location.origin || (window.location.protocol + "//" + window.location.host);
    if (origin.indexOf("localhost") !== -1 || origin.indexOf("127.0.0.1") !== -1) {
      return "http://127.0.0.1:11546";
    }
    return origin || "http://127.0.0.1:11546";
  })();
  var WS_URL = API.replace(/^http/, "ws") + "/v1/quant/events/ws";
  var TOPICS = ["market.tick.*", "signal.*", "trade.*", "risk.*",
                "system.status", "system.internal.*"];

  var ws = null;
  var retry = 0;
  var lastPong = 0;
  var heartbeatTimer = null;
  var consumeTimer = null;
  var reconnectTimer = null;

  // 增强重连参数
  var MAX_RETRY = 10;             // 最大重试次数（超过后进入 60s 冷却）
  var MAX_BACKOFF = 30000;        // 指数退避上限 30s
  var COOLDOWN_DELAY = 60000;     // 超过最大重试后的冷却间隔
  var inCooldown = false;         // 是否处于冷却期
  var lastDisconnectTs = 0;       // 上次断连时间戳（用于可见性恢复判断）
  var connState = "disconnected";  // disconnected | connecting | connected
  var reconnectCount = 0;         // 总重连次数（用于统计）

  // 三级队列
  var criticalQ = [];      // signal/trade/risk/system
  var normalQ = [];        // 其他
  var coalesceMap = {};    // market.tick.<symbol> 只留最新

  var handlers = [];       // {predicate: fn(event), fn: fn(event)}
  var stateHandlers = []; // 连接状态变化监听器

  function isCritical(type) {
    return /^(signal\.|trade\.|risk\.|system\.)/.test(type);
  }
  function isCoalesce(type) {
    return type.indexOf("market.tick.") === 0;
  }

  function dispatch(ev) {
    var type = ev && ev.type;
    if (!type) return;
    if (isCoalesce(type)) {
      coalesceMap[type] = ev;
    } else if (isCritical(type)) {
      if (criticalQ.length < 500) criticalQ.push(ev);
    } else {
      if (normalQ.length < 1500) normalQ.push(ev);
    }
  }

  function consume() {
    // 50ms 预算：20 高优 + 合并队列 flush + 30 普通
    var budget = Date.now() + 50;
    var n = 0;
    while (criticalQ.length && n < 20 && Date.now() < budget) {
      emit(criticalQ.shift()); n++;
    }
    // flush coalesce（去重后仅最新一条/标的）
    var keys = Object.keys(coalesceMap);
    if (keys.length) {
      for (var i = 0; i < keys.length && Date.now() < budget; i++) {
        var k = keys[i];
        emit(coalesceMap[k]);
        delete coalesceMap[k];
      }
    }
    n = 0;
    while (normalQ.length && n < 30 && Date.now() < budget) {
      emit(normalQ.shift()); n++;
    }
  }

  function emit(ev) {
    for (var i = 0; i < handlers.length; i++) {
      try { handlers[i](ev); } catch (e) { /* 面板 handler 异常不影响总线 */ }
    }
  }

  function on(handler) {
    if (typeof handler === "function") handlers.push(handler);
  }

  // 连接状态变化广播
  function onState(handler) {
    if (typeof handler === "function") stateHandlers.push(handler);
  }
  function broadcastState(state, info) {
    connState = state;
    var payload = { state: state, retry: retry, reconnectCount: reconnectCount };
    if (info) payload.info = info;
    for (var i = 0; i < stateHandlers.length; i++) {
      try { stateHandlers[i](payload); } catch (e) {}
    }
    // 同时 dispatch 一个系统事件，让面板可监听
    dispatch({ type: "system.ws.state", payload: payload });
  }

  function setState(s) {
    var b = document.getElementById("st_ws");
    if (!b) return;
    b.textContent = s === "on" ? "WS 已连接"
      : (s === "connecting" ? "WS 连接中…" : "WS 断开·重连中");
    b.className = "badge " + (s === "on" ? "on" : "off");
  }

  function connect() {
    setState("connecting");
    broadcastState("connecting");
    try { ws = new WebSocket(WS_URL); }
    catch (e) { scheduleReconnect(); return; }

    ws.onopen = function () {
      retry = 0; lastPong = Date.now();
      inCooldown = false;
      setState("on");
      broadcastState("connected", { url: WS_URL });
      try { ws.send(JSON.stringify({ op: "subscribe", topics: TOPICS })); } catch (e) {}
      startHeartbeat();
    };
    ws.onmessage = function (m) {
      var ev;
      try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (ev && ev.type === "pong") { lastPong = Date.now(); return; }
      dispatch(ev);
    };
    ws.onclose = function () {
      setState("off"); stopHeartbeat();
      lastDisconnectTs = Date.now();
      reconnectCount++;
      broadcastState("disconnected", { reason: "closed" });
      scheduleReconnect();
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(function () {
      if (!ws || ws.readyState !== 1) return;
      if (Date.now() - lastPong > 180000) { try { ws.close(); } catch (e) {} return; }
      try { ws.send(JSON.stringify({ op: "ping" })); } catch (e) {}
    }, 15000);
  }
  function stopHeartbeat() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;

    // 超过最大重试次数 → 进入冷却期
    if (retry >= MAX_RETRY) {
      if (!inCooldown) {
        inCooldown = true;
        broadcastState("cooldown", { retry: retry, delay: COOLDOWN_DELAY });
      }
      reconnectTimer = setTimeout(function () {
        reconnectTimer = null;
        retry = 0; // 冷却后重置重试计数
        inCooldown = false;
        connect();
      }, COOLDOWN_DELAY);
      return;
    }

    // 指数退避 + 随机抖动（避免多个客户端同时重连）
    var base = Math.min(MAX_BACKOFF, 1000 * Math.pow(2, retry++));
    var jitter = Math.random() * 500; // 0~500ms 抖动
    var delay = base + jitter;

    broadcastState("reconnecting", { retry: retry, delay: Math.round(delay) });

    reconnectTimer = setTimeout(function () {
      reconnectTimer = null; connect();
    }, delay);
  }

  // 可见性恢复：标签页重新可见时立即重连（如果已断开）
  function setupVisibilityReconnect() {
    if (typeof document === "undefined" || !document.addEventListener) return;

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      // 仅在已断开且无待执行的重连定时器时立即触发
      if (connState === "disconnected" || connState === "cooldown") {
        if (!reconnectTimer) {
          // 清除冷却状态，立即重连
          retry = 0;
          inCooldown = false;
          connect();
        } else {
          // 有待执行的重连定时器 → 立即触发（不等延迟）
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
          retry = 0;
          inCooldown = false;
          connect();
        }
      } else if (connState === "connected" && ws && ws.readyState === 1) {
        // 已连接且可见 → 发送心跳确认连接仍活
        try { ws.send(JSON.stringify({ op: "ping" })); } catch (e) {}
      }
    });
  }

  // 在线状态监听：网络恢复时自动重连
  function setupOnlineReconnect() {
    if (typeof window === "undefined" || !window.addEventListener) return;
    window.addEventListener("online", function () {
      if (connState !== "connected" && !reconnectTimer) {
        retry = 0;
        inCooldown = false;
        connect();
      }
    });
  }

  function start() {
    connect();
    consumeTimer = setInterval(consume, 50);
    setupVisibilityReconnect();
    setupOnlineReconnect();
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.ws = {
    start: start,
    on: on,
    onState: onState,
    url: WS_URL,
    topics: TOPICS,
    // 调试/监控接口
    getState: function () {
      return {
        state: connState,
        retry: retry,
        reconnectCount: reconnectCount,
        inCooldown: inCooldown,
        lastPong: lastPong,
      };
    },
    // 手动重连（用户点击「重连」按钮）
    reconnect: function () {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (ws) { try { ws.close(); } catch (e) {} }
      retry = 0;
      inCooldown = false;
      connect();
    },
  };
})();

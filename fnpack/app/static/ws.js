/* LAAP 量化控制台 — ws.js
 * WebSocket 客户端（借鉴金策智算抗压写法）：
 *   心跳 15s + 180s 无 pong 过期断开 + 指数退避重连
 *   三级渲染队列：critical / coalesce(按 type 合并去重) / normal，50ms 预算循环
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

  // 三级队列
  var criticalQ = [];      // signal/trade/risk/system
  var normalQ = [];        // 其他
  var coalesceMap = {};    // market.tick.<symbol> 只留最新

  var handlers = [];       // {predicate: fn(event), fn: fn(event)}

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

  function setState(s) {
    var b = document.getElementById("st_ws");
    if (!b) return;
    b.textContent = s === "on" ? "WS 已连接"
      : (s === "connecting" ? "WS 连接中…" : "WS 断开·重连中");
    b.className = "badge " + (s === "on" ? "on" : "off");
  }

  function connect() {
    setState("connecting");
    try { ws = new WebSocket(WS_URL); }
    catch (e) { scheduleReconnect(); return; }

    ws.onopen = function () {
      retry = 0; lastPong = Date.now();
      setState("on");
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
      setState("off"); stopHeartbeat(); scheduleReconnect();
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
    var delay = Math.min(30000, 1000 * Math.pow(2, retry++));
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null; connect();
    }, delay);
  }

  function start() {
    connect();
    consumeTimer = setInterval(consume, 50);
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.ws = { start: start, on: on, url: WS_URL, topics: TOPICS };
})();

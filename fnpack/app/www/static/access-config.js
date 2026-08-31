/**
 * LAAP 多模式访问配置检测
 * 
 * 支持三种访问模式：
 * - gateway: 飞牛统一网关（推荐）
 * - direct:  直连端口访问
 * - proxy:   外部反向代理
 */

(function() {
  'use strict';
  
  var params = new URLSearchParams(window.location.search);
  
  // 1. 从 URL 参数强制指定模式/前缀
  var forceMode = params.get('mode');
  var forcedPrefix = params.get('prefix');
  
  // 2. 默认配置（可从环境变量或脚本注入）
  window.LAAP_ACCESS_MODE = forceMode || 'auto';
  window.LAAP_PREFIX_PATH = forcedPrefix || '/app/laap-AGI';
  window.LAAP_API_BASE = window.LAAP_API_BASE || window.LAAP_PREFIX_PATH;
  window.LAAP_ADMIN_PORT = window.LAAP_ADMIN_PORT || '15173';
  window.LAAP_DATA_PORT = window.LAAP_DATA_PORT || '11546';
  
  // 3. 自动检测逻辑
  if (!forceMode) {
    var pathname = window.location.pathname;
    var port = window.location.port;
    
    // 飞牛网关特征：路径以 /app/ 开头
    if (pathname.indexOf('/app/') === 0) {
      window.LAAP_ACCESS_MODE = 'gateway';
      // 提取完整前缀，如 /app/laap-AGI
      var parts = pathname.split('/');
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] === 'app' && i + 1 < parts.length) {
          window.LAAP_PREFIX_PATH = '/' + parts.slice(0, i + 2).join('/');
          break;
        }
      }
      window.LAAP_API_BASE = window.LAAP_PREFIX_PATH;
    }
    // 直连模式：特定端口
    else if (port === '15173' || port === '11546') {
      window.LAAP_ACCESS_MODE = 'direct';
      window.LAAP_PREFIX_PATH = '';
      window.LAAP_API_BASE = '/';
    }
    // 外部反代：检测 X-Forwarded-Prefix 头（通过 meta tag 注入）
    else if (window.LAAP_FORWARDED_PREFIX) {
      window.LAAP_ACCESS_MODE = 'proxy';
      window.LAAP_PREFIX_PATH = window.LAAP_FORWARDED_PREFIX;
      window.LAAP_API_BASE = window.LAAP_FORWARDED_PREFIX;
    }
  }
  
  // 4. 全局配置对象
  window.LAAP_ACCESS_CONFIG = {
    mode: window.LAAP_ACCESS_MODE,
    prefix: window.LAAP_PREFIX_PATH,
    apiBase: window.LAAP_API_BASE,
    adminUrl: (window.LAAP_PREFIX_PATH ? window.LAAP_PREFIX_PATH : '') + '/',
    apiUrl: (window.LAAP_PREFIX_PATH ? window.LAAP_PREFIX_PATH : '') + '/v1',
    wsUrl: (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + 
           window.location.host + 
           (window.LAAP_PREFIX_PATH ? window.LAAP_PREFIX_PATH : '') + '/ws',
    timestamp: Date.now()
  };
  
  // 5. 调试信息
  console.log('[LAAP Access Config]', window.LAAP_ACCESS_CONFIG);
  
})();

/* LAAP 量化控制台 — panels/memory.js
 * P3 记忆中心（#/memory）：状态 / 运行时（画像·工作·学习）/ 档案（新闻稿·研报·记录文档·摘要）/ 记忆体（元认识）
 * 数据源：/v1/quant/memory/{status,runtime,archive,meta}（laap 记忆栈：UnifiedMemory + 记忆桥 + 研报库 + 元认知）
 */
(function () {
  "use strict";

  var ui = window.LAAP.ui;
  var api = window.LAAP.api;

  function esc(s) { return ui.esc(s); }

  function mount(container) {
    if (container.dataset.mounted) return;
    container.dataset.mounted = "1";
    render(container);
  }

  function render(root) {
    root.innerHTML = "";
    var tabs = ui.el("div", "memory-tabs");
    [
      ["status", "状态"],
      ["runtime", "运行时"],
      ["archive", "档案"],
      ["meta", "记忆体"],
    ].forEach(function (t) {
      var b = ui.el("button", "btn" + (t[0] === "status" ? " primary" : ""), t[1]);
      b.dataset.mtab = t[0];
      b.addEventListener("click", function () { switchTab(root, t[0]); });
      tabs.appendChild(b);
    });
    root.appendChild(tabs);
    var body = ui.el("div");
    body.id = "memory-body";
    root.appendChild(body);
    switchTab(root, "status");
  }

  function switchTab(root, key) {
    root.querySelectorAll("[data-mtab]").forEach(function (b) {
      b.classList.toggle("primary", b.dataset.mtab === key);
    });
    var body = root.querySelector("#memory-body");
    body.innerHTML = "";
    if (key === "status") loadStatus(body);
    else if (key === "runtime") loadRuntime(body);
    else if (key === "archive") loadArchive(body);
    else loadMeta(body);
  }

  function subTabs(keys, labels, active, onSwitch) {
    var box = ui.el("div", "memory-subtabs");
    keys.forEach(function (k, i) {
      var b = ui.el("button", "btn" + (k === active ? " primary" : ""), labels[i]);
      b.dataset.sub = k;
      b.addEventListener("click", function () {
        // 高亮跟随点击（原实现只重载内容、按钮高亮停在初始 active）
        box.querySelectorAll("[data-sub]").forEach(function (x) {
          x.classList.toggle("primary", x === b);
        });
        onSwitch(k);
      });
      box.appendChild(b);
    });
    // 子 Tab 数量多时移动端横向滚动（桌面不受影响）
    ui.tabScroll(box);
    return box;
  }

  function empty(msg) {
    var e = ui.el("div", "empty", msg);
    return e;
  }

  // ── 状态 ──
  function loadStatus(body) {
    var cards = ui.el("div", "cards");
    body.appendChild(cards);
    api.get("/v1/quant/memory/status").then(function (d) {
      var s = d.summary || {};
      cards.appendChild(ui.metricCard("情景记忆", s.episodic_memory_count != null ? s.episodic_memory_count : "-", { sub: "episodes" }));
      cards.appendChild(ui.metricCard("语义概念", s.semantic_memory_count != null ? s.semantic_memory_count : "-", { sub: "concepts" }));
      cards.appendChild(ui.metricCard("程序技能", s.procedural_memory_count != null ? s.procedural_memory_count : "-", { sub: "skills" }));
      cards.appendChild(ui.metricCard("工作记忆", s.working_memory_size != null ? s.working_memory_size : "-", { sub: "working(≤7)" }));
      cards.appendChild(ui.metricCard("固化次数", s.consolidation_count != null ? s.consolidation_count : "-", { sub: "consolidations" }));
      var note = ui.el("div");
      note.style.cssText = "margin-top:10px;font-size:12px;color:var(--dim);";
      note.innerHTML = d.semantic_enabled
        ? '<span class="chip blue">语义记忆引擎已接入（UnifiedMemory）</span> 记忆教训双写：账本 outcomes + 语义记忆'
        : '<span class="chip">语义记忆未接入</span> 仅账本侧教训可用';
      body.appendChild(note);
    }).catch(function (e) {
      cards.innerHTML = "";
      body.appendChild(empty("状态加载失败: " + esc(e.message)));
    });
  }

  // ── 运行时 ──
  function loadRuntime(body) {
    var tabs = subTabs(["profile", "work", "learning"], ["个人画像", "工作执行记忆", "学习记忆"], "profile", function (k) {
      loadRuntimeScope(body, k);
    });
    body.appendChild(tabs);
    loadRuntimeScope(body, "profile");
  }

  function loadRuntimeScope(body, scope) {
    var existing = body.querySelector(".memory-scope");
    if (existing) existing.remove();
    var box = ui.el("div", "memory-scope");
    box.innerHTML = '<div class="empty">加载中…</div>';
    body.appendChild(box);
    api.get("/v1/quant/memory/runtime", { scope: scope, limit: 20 }).then(function (d) {
      box.innerHTML = "";
      if (scope === "profile") {
        var panel = ui.el("div", "panel");
        panel.appendChild(head("个人画像"));
        var pb = ui.el("div", "panel-body");
        pb.innerHTML = kv("人格预设", d.personality_preset) +
          kv("身份声明", (d.identity || "").slice(0, 160)) +
          kv("风险偏好", d.trading_identity && d.trading_identity.risk_appetite != null ? (Number(d.trading_identity.risk_appetite) * 100).toFixed(0) + "%" : "-") +
          kv("仓位上限", d.trading_identity && d.trading_identity.position_scale_max != null ? (Number(d.trading_identity.position_scale_max) * 100).toFixed(1) + "%" : "-") +
          kv("止损默认", d.trading_identity && d.trading_identity.stop_loss_default != null ? (Number(d.trading_identity.stop_loss_default) * 100).toFixed(1) + "%" : "-") +
          kv("自我模型经历", d.self_model_stats && d.self_model_stats.total_actions != null ? d.self_model_stats.total_actions : "-");
        if (d.personality_traits && Object.keys(d.personality_traits).length) {
          var chips = Object.keys(d.personality_traits).map(function (k) {
            return '<span class="chip">' + esc(k) + "=" + esc(String(d.personality_traits[k])) + "</span>";
          }).join(" ");
          pb.innerHTML += kv("五维 traits", chips);
        }
        panel.appendChild(pb);
        box.appendChild(panel);
      } else if (scope === "work") {
        var ep = (d.recent_episodes || []).map(function (e) {
          return { ts: e.timestamp, content: e.content, valence: e.emotional_valence };
        });
        var oc = d.recent_outcomes || [];
        box.appendChild(panelOf("最近经历（episodes）", function (p) {
          if (!ep.length) { p.appendChild(empty("暂无情景记忆（交易教训会在平仓后 encode）")); return; }
          ep.forEach(function (e) {
            p.appendChild(ui.el("div", "archive-item", null));
            var row = p.lastChild;
            row.innerHTML = "<div class='ai-title'>" + esc(e.content) + "</div><div class='ai-meta'>" + ui.fmtTime(e.ts) + (e.valence != null ? " · v=" + Number(e.valence).toFixed(2) : "") + "</div>";
          });
        }));
        box.appendChild(panelOf("结果回填（outcomes）", function (p) {
          if (!oc.length) { p.appendChild(empty("暂无平仓结果回填")); return; }
          ui.renderTable(p, [
            { key: "lesson_type", label: "类型", render: function (r) { return r.lesson_type ? '<span class="chip yellow">' + esc(r.lesson_type) + "</span>" : "-"; } },
            { key: "lesson", label: "教训", render: function (r) { return '<span title="' + esc(r.lesson) + '">' + esc((r.lesson || "").slice(0, 50)) + "</span>"; } },
            { key: "pnl_pct", label: "盈亏%", render: function (r) {
              if (r.pnl_pct == null) return "-";
              var v = Number(r.pnl_pct) * 100;
              return '<span class="' + (v > 0 ? "up" : v < 0 ? "down" : "") + '">' + (v > 0 ? "+" : "") + v.toFixed(2) + "%</span>";
            } },
            { key: "verified", label: "已验证", render: function (r) { return r.verified ? '<span class="chip blue">是</span>' : "-"; } },
          ], oc.slice(0, 20));
        }));
      } else {
        box.appendChild(panelOf("语义概念", function (p) {
          var cs = d.concepts || [];
          if (!cs.length) { p.appendChild(empty("暂无语义概念")); return; }
          cs.forEach(function (c) {
            p.appendChild(ui.el("div", "archive-item", null));
            var row = p.lastChild;
            row.innerHTML = "<div class='ai-title'>" + esc(c.id || c.definition || "") + "</div><div class='ai-meta'>" + (c.activation_score != null ? "score=" + Number(c.activation_score).toFixed(3) : "") + "</div>";
          });
        }));
        box.appendChild(panelOf("程序技能", function (p) {
          var sk = d.skills || [];
          // P6 增强：ARIS 一键学习全部种子课程（POST /v1/quant/memory/learn_all）
          var learnRow = ui.el("div");
          learnRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;";
          var learnBtn = ui.el("button", "btn primary", "ARIS 自主学习全部课程");
          learnBtn.addEventListener("click", function () {
            learnBtn.disabled = true;
            learnBtn.textContent = "学习中…";
            api.post("/v1/quant/memory/learn_all", { overwrite: false }, 60000).then(function (r) {
              ui.toast("ARIS 已学习 " + (r.newly_learned_count || 0) + " 个课程" +
                (r.catalog_total ? "（共 " + r.catalog_total + "）" : ""));
              // 刷新本 scope
              loadRuntimeScope(body, "learning");
            }).catch(function (e) {
              ui.toast("学习失败: " + esc(e.message));
              learnBtn.disabled = false;
              learnBtn.textContent = "ARIS 自主学习全部课程";
            });
          });
          learnRow.appendChild(learnBtn);
          var already = d.catalog_count != null && d.learned_count != null
            ? (d.learned_count >= d.catalog_count) : false;
          if (already) {
            learnRow.appendChild(ui.el("span", "chip", "全部课程已学习"));
          }
          // 提示文字移至按钮行（用户要求位置对调）
          learnRow.appendChild(ui.el("span", "dim",
            "熟练度随真实交易结果演化 · 点击行查看详情"));
          p.appendChild(learnRow);
          // 顶部信息条（技能库 / 已学习计数）保留在按钮之后
          var meta = ui.el("div");
          meta.innerHTML = '<span class="chip blue">技能库 ' +
            esc(d.catalog_count != null ? d.catalog_count : 0) + "</span>" +
            '<span class="chip">已学习 ' + esc(d.learned_count != null ? d.learned_count : 0) + "</span>";
          p.appendChild(meta);
          if (!sk.length) { p.appendChild(empty("暂无技能记忆")); return; }
          // 宽表（7 列）移动端卡片化：桌面与 renderTable 一致，移动端转卡片列表（整卡抽屉看全字段）
          var skillRows = sk.slice(0, 20);
          var tblBox = ui.el("div");
          p.appendChild(tblBox);
          ui.renderTableMobile(tblBox, [
            { key: "name", label: "技能", render: function (s) { return esc(s.name || s.skill_id || s.id); } },
            { key: "domain", label: "域", render: function (s) { return esc(s.domain || "-"); } },
            { key: "proficiency", label: "熟练度", render: function (s) { return s.proficiency != null ? (Number(s.proficiency) * 100).toFixed(0) + "%" : "-"; } },
            { key: "practice", label: "练习(成功/总)", render: function (s) { return s.practice_count != null ? (s.success_count || 0) + "/" + s.practice_count : "-"; } },
            { key: "source", label: "来源", render: function (s) { return s.source === "learned" ? '<span class="chip blue">已学习</span>' : '<span class="chip">种子库</span>'; } },
            { key: "triggers", label: "触发词", render: function (s) { return (s.context_triggers || []).slice(0, 3).map(function (t) { return '<span class="chip">' + esc(t) + "</span>"; }).join(" ") || "-"; } },
            { key: "op", label: "", hideMobile: true, render: function () { return '<button class="btn" data-skill-op="detail">详情</button>'; } },
          ], skillRows, { titleKeys: ["name"] });
          // 桌面保留行点击 → 技能详情（renderTable 不绑定行点击；移动端抽屉已含全字段）
          if (!ui.isMobile()) {
            var skillTrs = tblBox.querySelectorAll("tbody tr");
            skillTrs.forEach(function (tr, i) {
              var s = skillRows[i];
              if (!s) return;
              tr.style.cursor = "pointer";
              tr.addEventListener("click", function () { showSkillDetail(s); });
              var b = tr.querySelector("button[data-skill-op='detail']");
              if (b) b.addEventListener("click", function (e) { e.stopPropagation(); showSkillDetail(s); });
            });
          }
        }));
        box.appendChild(panelOf("已验证教训（弱信号）", function (p) {
          var vl = d.verified_lessons || [];
          if (!vl.length) { p.appendChild(empty("暂无已验证教训")); return; }
          ui.renderTable(p, [
            { key: "lesson_type", label: "类型" },
            { key: "lesson", label: "教训", render: function (r) { return '<span title="' + esc(r.lesson) + '">' + esc((r.lesson || "").slice(0, 50)) + "</span>"; } },
          ], vl.slice(0, 20));
        }));
      }
    }).catch(function (e) {
      box.innerHTML = "";
      box.appendChild(empty("运行时加载失败: " + esc(e.message)));
    });
  }

  // ── 档案（P3 扩展：news 新闻稿 / policy 政策 / research 研报 / summary 摘要，全 CRUD）──
  var ARCHIVE_LABELS = { news: "新闻稿", policy: "政策", research: "研报", summary: "摘要" };
  var ARCHIVE_FORM = {
    news: { title: "新闻稿", fields: [["symbol", "标的"], ["title", "标题"], ["content", "正文", "textarea"], ["source", "来源"]] },
    policy: { title: "政策", fields: [["sector", "政策主题/板块"], ["content", "政策内容", "textarea"]] },
    research: { title: "研报", fields: [["name", "文档名"], ["content", "正文", "textarea"]] },
    summary: { title: "摘要笔记", fields: [["title", "笔记标题"], ["content", "笔记内容", "textarea"]] },
  };

  function loadArchive(body) {
    var tabs = subTabs(["news", "policy", "research", "summary"],
      ["新闻稿", "政策", "研报", "摘要"], "news", function (k) {
        loadArchiveKind(body, k);
      });
    body.appendChild(tabs);
    loadArchiveKind(body, "news");
  }

  function loadArchiveKind(body, kind) {
    var existing = body.querySelector(".memory-scope");
    if (existing) existing.remove();
    var box = ui.el("div", "memory-scope");
    body.appendChild(box);

    var listBox = ui.el("div");
    box.appendChild(listBox);
    var pagerBox = ui.el("div");
    pagerBox.id = "archive-pager";
    box.appendChild(pagerBox);

    var page = 1;
    function loadPage(p) {
      page = p;
      listBox.innerHTML = '<div class="empty">加载中…</div>';
      api.get("/v1/quant/memory/archive", { kind: kind, page: p, page_size: 15 }).then(function (d) {
        renderArchiveList(listBox, kind, d, function () { loadPage(page); });
        renderPager(pagerBox, d, function (np) { loadPage(np); });
      }).catch(function (e) {
        listBox.innerHTML = "";
        listBox.appendChild(empty("档案加载失败: " + esc(e.message)));
      });
    }

    // 工具条：新增（CRUD-C）+ 政策文件上传
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:8px;margin-bottom:8px;align-items:center;flex-wrap:wrap;";
    var addBtn = ui.el("button", "btn primary", "新增" + ARCHIVE_LABELS[kind]);
    addBtn.addEventListener("click", function () {
      openArchiveForm(kind, null, function () { loadPage(page); });
    });
    bar.appendChild(addBtn);
    if (kind === "policy") {
      var upBtn = ui.el("button", "btn", "上传政策文件");
      var fileInput = ui.el("input");
      fileInput.type = "file";
      fileInput.accept = ".doc,.docx,.wps,.pdf,.txt,.md,.rtf";
      fileInput.style.display = "none";
      upBtn.addEventListener("click", function () { fileInput.click(); });
      fileInput.addEventListener("change", function () {
        if (!fileInput.files || !fileInput.files.length) return;
        // 上传后只刷新当前页列表，保留顶部解读结果卡
        uploadPolicyFile(fileInput.files[0], box, listBox, function () { loadPage(page); });
      });
      bar.appendChild(upBtn);
      bar.appendChild(fileInput);
    }
    bar.appendChild(ui.el("span", "dim",
      kind === "policy" ? "支持 doc/docx/wps/pdf/txt/md 上传，自动解析标题与内容并解读" : ""));
    // 工具条插到列表上方（box 第一个子元素之前）
    box.insertBefore(bar, listBox);

    loadPage(1);
  }

  // 档案分页条（每页 15 条，时间从新到旧）
  function renderPager(box, d, onGo) {
    var total = d.total || 0;
    var page = d.page || 1;
    var pageSize = d.page_size || 15;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    box.innerHTML = "";
    if (total <= pageSize) return;  // 单页内不显示分页条
    var bar = ui.el("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:10px;font-size:12px;";
    var prev = ui.el("button", "btn", "上一页");
    var next = ui.el("button", "btn", "下一页");
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
    var info = ui.el("span", "dim", "第 " + page + " / " + pages + " 页 · 共 " + total + " 条");
    prev.addEventListener("click", function () { if (page > 1) onGo(page - 1); });
    next.addEventListener("click", function () { if (page < pages) onGo(page + 1); });
    bar.appendChild(prev);
    bar.appendChild(next);
    bar.appendChild(info);
    box.appendChild(bar);
  }

  // 政策文件上传：解析 → 自动创建政策 → 自动解读（展示结果）
  function uploadPolicyFile(file, box, listBox, onListRefreshed) {
    var out = ui.el("div");
    out.id = "policy-upload-result";
    out.style.cssText = "margin-bottom:10px;";
    box.insertBefore(out, box.firstChild);
    out.innerHTML = '<div class="empty">上传解析中…（' + esc(file.name) + "）</div>";
    var fd = new FormData();
    fd.append("file", file);
    window.LAAP.api.upload("/v1/quant/policy/upload", fd, 120000)
      .then(function (d) {
        var a = d.analysis || {};
        var html = '<div class="panel"><div class="panel-head"><h2>已上传并解读：' + esc(d.title || file.name) + "</h2></div><div class='panel-body'>";
        html += kv("标题", d.title || "-");
        html += kv("字符数", d.char_count != null ? d.char_count : "-");
        html += kv("内容预览", '<span class="dim">' + esc(String(d.content_preview || "").slice(0, 120)) + "…</span>");
        html += kv("重点领域/行业", chipsOf(a.sectors));
        html += kv("热点概念", chipsOf(a.hotspots));
        html += kv("上游市场", chipsOf(a.upstream));
        if (a.used_fallback) {
          html += '<div class="dim" style="margin-top:4px;font-size:11px">⚠ LLM 不可用，已用关键词降级（used_fallback）</div>';
        }
        html += "</div></div>";
        out.innerHTML = html;
        ui.toast("政策已上传并自动解读");
        onListRefreshed();
      })
      .catch(function (e) {
        out.innerHTML = '<div class="empty">上传失败: ' + esc(e.message) + "</div>";
      });
  }

  function chipsOf(list) {
    if (!list || !list.length) return "-";
    return list.map(function (s) { return '<span class="chip blue">' + esc(s) + "</span>"; }).join(" ");
  }

  function renderArchiveList(box, kind, d, onChanged) {
    box.innerHTML = "";
    if (kind === "news") {
      var items = d.items || [];
      if (!items.length) { box.appendChild(empty("暂无新闻稿")); return; }
      var p = panelOf("新闻稿 × 判定（" + items.length + " 条）", function (pb) {
        items.forEach(function (r) {
          pb.appendChild(ui.el("div", "archive-item", null));
          var row = pb.lastChild;
          var verdictClass = r.verdict ? (String(r.verdict).indexOf("bullish") >= 0 ? "chip blue" : "chip red") : "";
          row.innerHTML = "<div class='ai-title'>" + esc((r.title || "").slice(0, 50)) +
            (r.verdict ? " <span class='" + verdictClass + "'>" + esc(r.verdict) + "</span>" : "") +
            "</div><div class='ai-meta'>" +
            (r.confidence != null ? Number(r.confidence * 100).toFixed(0) + "%" : "-") +
            " · " + ui.fmtTime(r.ts) +
            " <button class='btn' data-op='del' data-id='" + esc(r.id) + "'>删除</button></div>";
          row.addEventListener("click", function (e) {
            if (e.target.dataset && e.target.dataset.op === "del") {
              archiveDelete("news", r.id, r.title, onChanged);
              return;
            }
            // 弹窗查看新闻详情
            var bx = ui.el("div", "mem-report-body");
            var html = "";
            html += '<div style="margin-bottom:8px;font-weight:700;font-size:14px">' + esc(r.title || "") + '</div>';
            if (r.verdict) html += kv("判定", '<span class="chip ' + verdictClass + '">' + esc(r.verdict) + '</span>');
            if (r.confidence != null) html += kv("置信度", (Number(r.confidence) * 100).toFixed(0) + "%");
            if (r.news_source) html += kv("来源", esc(r.news_source));
            if (r.trade_action) html += kv("动作", esc(r.trade_action));
            if (r.content) html += '<div style="margin-top:8px;color:var(--fg);line-height:1.7;white-space:pre-wrap;word-break:break-all">' + esc(r.content) + '</div>';
            bx.innerHTML = html;
            ui.modal("新闻稿 · " + esc((r.title || "").slice(0, 30)), bx);
          });
        });
      });
      box.appendChild(p);
    } else if (kind === "policy") {
      var rs = d.items || [];
      if (!rs.length) { box.appendChild(empty("暂无政策（sector_reports 表为空）")); return; }
      var p = panelOf("政策（" + rs.length + " 条）", function (pb) {
        rs.forEach(function (r) {
          pb.appendChild(ui.el("div", "archive-item", null));
          var row = pb.lastChild;
          row.innerHTML = "<div class='ai-title'>" + esc(r.sector || "-") + " · " + esc(String(r.id || "").slice(0, 8)) + "</div>" +
            "<div class='ai-meta'>" + (r.char_count != null ? r.char_count + "字 · " : "") + ui.fmtTime(r.created_ts) +
            " <button class='btn' data-op='edit' data-id='" + esc(r.id) + "'>编辑</button>" +
            " <button class='btn' data-op='del' data-id='" + esc(r.id) + "'>删除</button></div>";
          row.addEventListener("click", function (e) {
            if (e.target.dataset && e.target.dataset.op === "edit") {
              openArchiveForm("policy", r, onChanged);
            } else if (e.target.dataset && e.target.dataset.op === "del") {
              archiveDelete("policy", r.id, r.sector, onChanged);
            } else {
              var body2 = ui.el("div");
              body2.appendChild(ui.el("pre", "mem-report-body", (r.content || "（无内容）")));
              ui.modal("政策 · " + esc(r.sector), body2);
            }
          });
        });
      });
      box.appendChild(p);
    } else if (kind === "research") {
      var fs = d.items || [];
      if (!fs.length) { box.appendChild(empty("暂无研报（report/*.md 为空）")); return; }
      var p = panelOf("研报（report/*.md，" + fs.length + " 个）", function (pb) {
        fs.forEach(function (f) {
          pb.appendChild(ui.el("div", "archive-item", null));
          var row = pb.lastChild;
          row.innerHTML = "<div class='ai-title'>" + esc(f.name) + "</div><div class='ai-meta'>" +
            (f.size != null ? (f.size / 1024).toFixed(1) + "KB · " : "") + ui.fmtTime(f.mtime) +
            " <button class='btn' data-op='edit' data-id='" + esc(f.id) + "'>编辑</button>" +
            " <button class='btn' data-op='del' data-id='" + esc(f.id) + "'>删除</button></div>";
          row.addEventListener("click", function (e) {
            if (e.target.dataset && e.target.dataset.op === "edit") {
              openArchiveForm("research", f, onChanged);
            } else if (e.target.dataset && e.target.dataset.op === "del") {
              archiveDelete("research", f.id, f.name, onChanged);
            } else {
              // 查看研报正文（点击标题/内容区，编辑和删除按钮走上面分支）
              var bx = ui.el("div", null);
              var pre = ui.el("pre", "mem-report-body", (f.content || "（无内容）"));
              bx.appendChild(pre);
              ui.modal("研报 · " + esc(f.name), bx);
            }
          });
        });
      });
      box.appendChild(p);
    } else {
      // summary：聚合 + 人工笔记（CRUD）
      var s = d.summary || {};
      var p = panelOf("记忆摘要（聚合）", function (pb) {
        var html = "";
        if (s.first_net_value) html += kv("首个净值", s.first_net_value.total != null ? "¥" + Number(s.first_net_value.total).toLocaleString("zh-CN") : "-");
        if (s.latest_net_value) html += kv("最新净值", s.latest_net_value.total != null ? "¥" + Number(s.latest_net_value.total).toLocaleString("zh-CN") : "-");
        if (s.outcomes) html += kv("平仓统计", "共 " + s.outcomes.count + " 笔 · 胜 " + s.outcomes.win_count + " · 均盈亏 " + (s.outcomes.avg_pnl_pct != null ? (Number(s.outcomes.avg_pnl_pct) * 100).toFixed(2) + "%" : "-"));
        var m = s.memory && s.memory.summary;
        if (m) html += kv("记忆体计数", "情景 " + m.episodic_memory_count + " · 概念 " + m.semantic_memory_count + " · 技能 " + m.procedural_memory_count);
        pb.innerHTML = html || '<div class="empty">暂无摘要数据</div>';
      });
      box.appendChild(p);
      var notes = d.notes || [];
      var np = panelOf("人工摘要笔记（" + notes.length + " 条）", function (pb) {
        if (!notes.length) { pb.appendChild(empty("暂无笔记，点击上方「新增摘要」添加")); return; }
        notes.forEach(function (n) {
          pb.appendChild(ui.el("div", "archive-item", null));
          var row = pb.lastChild;
          row.innerHTML = "<div class='ai-title'>" + esc(n.title || "未命名") + "</div><div class='ai-meta'>" +
            ui.fmtTime(n.updated_ts) +
            " <button class='btn' data-op='edit' data-id='" + esc(n.id) + "'>编辑</button>" +
            " <button class='btn' data-op='del' data-id='" + esc(n.id) + "'>删除</button></div>";
          row.addEventListener("click", function (e) {
            if (e.target.dataset && e.target.dataset.op === "edit") {
              openArchiveForm("summary", n, onChanged);
            } else if (e.target.dataset && e.target.dataset.op === "del") {
              archiveDelete("summary", n.id, n.title, onChanged);
            } else {
              var body2 = ui.el("div");
              body2.appendChild(ui.el("pre", "mem-report-body", (n.content || "（无内容）")));
              ui.modal("笔记 · " + esc(n.title), body2);
            }
          });
        });
      });
      box.appendChild(np);
    }
    // 通用：news 表格行操作绑定（policy/research/summary 已在行级绑定）
    if (kind === "news") {
      box.querySelectorAll("button[data-op]").forEach(function (b) {
        var id = b.dataset.id;
        var op = b.dataset.op;
        b.addEventListener("click", function () {
          if (op === "edit") {
            var item = (d.items || []).find(function (x) { return x.id === id; });
            openArchiveForm("news", item, onChanged);
          } else {
            archiveDelete("news", id, "新闻稿", onChanged);
          }
        });
      });
    }
  }

  // 档案新增/编辑表单（modal）
  function openArchiveForm(kind, item, onSaved) {
    var spec = ARCHIVE_FORM[kind];
    if (!spec) return;
    var body2 = ui.el("div");
    var vals = {};
    spec.fields.forEach(function (f) {
      body2.appendChild(ui.el("div", "dim", f[1]));
      var input;
      if (f[2] === "textarea") {
        input = ui.el("textarea", "input");
        input.style.cssText = "width:100%;height:40vh;min-height:220px;font-family:var(--mono);box-sizing:border-box;";
      } else {
        input = ui.el("input", "input");
        input.style.cssText = "width:100%;box-sizing:border-box;";
      }
      input.value = item ? String(item[f[0]] != null ? item[f[0]] : "") : "";
      body2.appendChild(input);
      vals[f[0]] = input;
    });
    if (kind === "research" && item) {
      var tip = ui.el("div", "dim", "编辑研报为覆盖式保存：请粘贴新的全文内容，将替换原文件（列表不返回文件正文）。");
      tip.style.cssText = "margin-top:6px;font-size:11px;";
      body2.appendChild(tip);
    }
    var btnRow = ui.el("div");
    btnRow.style.cssText = "display:flex;gap:8px;margin-top:12px;";
    var saveBtn = ui.el("button", "btn primary", item ? "保存修改" : "创建");
    var cancelBtn = ui.el("button", "btn", "取消");
    btnRow.appendChild(saveBtn);
    btnRow.appendChild(cancelBtn);
    body2.appendChild(btnRow);
    var mask = ui.modal((item ? "编辑" : "新增") + ARCHIVE_LABELS[kind], body2);
    saveBtn.addEventListener("click", function () {
      var payload = {};
      spec.fields.forEach(function (f) { payload[f[0]] = vals[f[0]].value; });
      saveBtn.disabled = true;
      var req;
      if (item) {
        var id = item.id != null ? item.id : item.name;
        req = api.put("/v1/quant/memory/archive/" + encodeURIComponent(kind) +
          "/" + encodeURIComponent(id), payload, 20000);
      } else {
        payload.kind = kind;
        req = api.post("/v1/quant/memory/archive", payload, 20000);
      }
      req.then(function () {
        ui.toast("已保存 " + ARCHIVE_LABELS[kind]);
        mask.remove();
        onSaved();
      }).catch(function (e) {
        ui.toast("保存失败: " + e.message, "err");
        saveBtn.disabled = false;
      });
    });
    cancelBtn.addEventListener("click", function () { mask.remove(); });
  }

  function archiveDelete(kind, id, label, onDone) {
    if (!window.confirm("确认删除该" + ARCHIVE_LABELS[kind] + "「" + (label || id || "") + "」？")) return;
    api.del("/v1/quant/memory/archive/" + encodeURIComponent(kind) + "/" + encodeURIComponent(id), 20000)
      .then(function () { ui.toast("已删除 " + (label || "")); onDone(); })
      .catch(function (e) { ui.toast("删除失败: " + e.message, "err"); });
  }

  // ── 记忆体（元认识）──
  function loadMeta(body) {
    api.get("/v1/quant/memory/meta").then(function (d) {
      body.innerHTML = "";
      if (!d.available) {
        body.appendChild(empty("元认知监控未初始化（available=false）"));
        return;
      }
      var rep = d.self_report || {};
      var p = panelOf("元认识自报告", function (pb) {
        var html = "";
        var biases = rep.cognitive_biases_detected || rep.biases_detected || [];
        if (Array.isArray(biases) && biases.length) {
          html += '<div style="margin-bottom:6px">认知偏差检测（' + biases.length + "）：</div>";
          html += biases.map(function (b) {
            var t = typeof b === "string" ? b : (b.bias || b.type || JSON.stringify(b));
            return '<span class="chip red">' + esc(t) + "</span>";
          }).join(" ");
        }
        var refl = rep.reflections || [];
        if (Array.isArray(refl) && refl.length) {
          html += '<div style="margin:8px 0 4px">反思记录（' + refl.length + "）：</div>";
          html += refl.slice(0, 10).map(function (r) {
            return "<div class='tl-line'><span class='m'>反思</span><span class='msg'>" + esc((r.reflection || r.summary || "").slice(0, 120)) + "</span></div>";
          }).join("");
        }
        var lp = rep.learning_points || rep.learning_points_extracted || [];
        if (Array.isArray(lp) && lp.length) {
          // 前端去重：同 lesson/point 内容只保留一条
          var seen = {};
          var uniqueLp = [];
          lp.forEach(function (x) {
            var key = typeof x === "string" ? x : (x.point || x.lesson || "");
            if (key && !seen[key]) { seen[key] = true; uniqueLp.push(x); }
          });
          html += '<div style="margin:8px 0 4px">学习点（去重）：</div>';
          html += uniqueLp.slice(0, 10).map(function (x) {
            return '<span class="chip blue">' + esc(typeof x === "string" ? x : (x.point || x.lesson || JSON.stringify(x))) + "</span>";
          }).join(" ");
        }
        var pm = rep.performance_metrics;
        if (pm) {
          html += kv("胜率", pm.win_rate != null ? (pm.win_rate * 100).toFixed(1) + "%" : "-");
          html += kv("预测准确率", pm.average_confidence != null ? (pm.average_confidence * 100).toFixed(0) + "%" : "-");
          html += kv("总片段", pm.total_episodes) + kv("验证教训", pm.verified_lessons) + kv("平均置信度", pm.average_confidence != null ? Number(pm.average_confidence).toFixed(2) : "-");
        }
        pb.innerHTML = html || '<div class="empty">无自报告内容</div>';
      });
      body.appendChild(p);
      if (d.introspection_prompt) {
        var p2 = panelOf("内省提示（introspection prompt）", function (pb) {
          pb.appendChild(ui.el("pre", "mono", d.introspection_prompt.slice(0, 600)));
        });
        body.appendChild(p2);
      }
    }).catch(function (e) {
      body.innerHTML = "";
      body.appendChild(empty("元认识加载失败: " + esc(e.message)));
    });
  }

  // 程序技能详情弹窗（步骤 / 触发词 / 熟练度统计）
  function showSkillDetail(s) {
    var body = ui.el("div");
    var html = "";
    html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">' +
      '<span class="chip' + (s.source === "learned" ? " blue" : "") + '">' +
      esc(s.source === "learned" ? "已学习" : "种子库") + "</span>" +
      (s.domain ? '<span class="chip">' + esc(s.domain) + "</span>" : "") +
      "</div>";
    if (s.description) html += '<div class="dim" style="margin-bottom:8px">' + esc(s.description) + "</div>";
    html += kv("熟练度", s.proficiency != null ? (Number(s.proficiency) * 100).toFixed(0) + "%" : "-");
    html += kv("练习", s.practice_count != null
      ? (s.success_count || 0) + " / " + s.practice_count + "（成功 / 总）" : "-");
    if (s.last_practiced) html += kv("最近练习", ui.fmtTime(s.last_practiced));
    html += '<div class="dim" style="margin:10px 0 4px">执行步骤</div>';
    (s.steps || []).forEach(function (st, i) {
      html += "<div class='tl-line'><span class='m'>" + (i + 1) + "</span><span class='msg'>" +
        esc(st) + "</span></div>";
    });
    html += '<div class="dim" style="margin:10px 0 4px">触发词</div>';
    html += (s.context_triggers || []).map(function (t) {
      return '<span class="chip">' + esc(t) + "</span>";
    }).join(" ") || "-";
    body.innerHTML = html;
    ui.modal("技能 · " + esc(s.name || s.skill_id || s.id), body);
  }

  function head(title) {
    var h = ui.el("div", "panel-head");
    h.appendChild(ui.el("h2", null, title));
    return h;
  }

  function panelOf(title, fill) {
    var p = ui.el("div", "panel");
    p.appendChild(head(title));
    var pb = ui.el("div", "panel-body");
    p.appendChild(pb);
    fill(pb);
    return p;
  }

  function kv(label, val) {
    return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #273449">' +
      "<span class='dim'>" + esc(label) + "</span>" +
      '<span class="mono">' + (val === undefined || val === null || val === "" ? "-" : val) + "</span></div>";
  }

  window.LAAP = window.LAAP || {};
  window.LAAP.panels = window.LAAP.panels || {};
  window.LAAP.panels.memory = { mount: mount };
})();

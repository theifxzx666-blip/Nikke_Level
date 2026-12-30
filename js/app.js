/* app.js — NIKKE 资源规划计算器前端逻辑 */
(function () {
  "use strict";
  var C = window.NikkeCore, O = window.NikkeOutpost, S = window.NikkeScenarios, B = window.NikkeBoxes;
  var EV = window.NikkeEvents;   // 活动收益（events.js）
  var LS_KEY = "nikke_planner_form_v1";
  /* 关卡下拉的「没选」哨兵值：与 <option> 的 value 完全一致（fillSelect 用 opt 当 value）。
     R109（2026-11-28）：切章节时不再自动落章末关，一律回到这个值 —— 见 syncStageOptions 上头注释。 */
  var UNSET_STAGE = "未选择";
  var DEFAULT_FIXED = {
    "芯尘盒": { 24: 30, 12: 26, 8: 7, 4: 1, 2: 315, 1: 1432 },
    "信用点盒": { 24: 9, 12: 5, 8: 11, 4: 0, 2: 149, 1: 1684 },
    "战斗数据辑盒": { 24: 2, 12: 3, 8: 2, 4: 0, 2: 102, 1: 824 },
    "成长套组": { 24: 0, 12: 0, 8: 0, 4: 0, 2: 0, 1: 8 },
  };
  /* 推图收益默认值 = 官方拆包「最高已收录章节」（官方第 47 章「新生」= 计算器 Chapter 46）。
     单位：信用于战斗数据为 K，红球为个。数据由 data/stage_clear_resources.json 提供，随所选章节联动。 */
  var DEFAULT_STAGE_CLEAR = {
    stage_clear_credit: "15193.2", stage_clear_battle: "45113.6", stage_clear_dust: "370",
    stage_clear_credit2: "2861.3", stage_clear_battle2: "39761", stage_clear_dust2: "880",
    stage_clear_task_credit: "307.5", stage_clear_task_battle: "7464.45", stage_clear_task_dust: "1300",
  };
  /* 旧口径（37-38 章实测估算，来源：屯箱子计算器）——命中即视为「未自定义」，改用新默认 */
  var LEGACY_STAGE_CLEAR = {
    stage_clear_credit: "25864", stage_clear_battle: "74096", stage_clear_dust: "630",
    stage_clear_credit2: "2615", stage_clear_battle2: "73446", stage_clear_dust2: "1630",
  };
  var BOX_DEFS = [
    { id: "ark", name: "方舟官方补给物资Ⅰ", options: [
      { label: "芯尘", rewards: { core_dust: 1 }, mode: "hours" },
      { label: "信用点", rewards: { credit: 3 }, mode: "hours" },
      { label: "战斗数据辑", rewards: { battle_data: 1 }, mode: "hours" },
    ] },
    { id: "growth", name: "30天成长补给箱", options: [
      { label: "芯尘", rewards: { core_dust: 10 }, mode: "hours" },
      { label: "信用点", rewards: { credit: 30 }, mode: "hours" },
      { label: "战斗数据辑", rewards: { battle_data: 10 }, mode: "hours" },
    ] },
    { id: "challenger", name: "挑战者成长宝箱", options: [
      { label: "战斗数据辑", rewards: { battle_data: 88458 }, mode: "units" },
      { label: "芯尘", rewards: { core_dust: 16 }, mode: "units" },
    ] },
  ];
  var COST_TIERS = [];

  /* ---------- 工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function val(id) { var el = $(id); return el ? el.value : ""; }
  function setVal(id, v) { var el = $(id); if (el) el.value = v; }
  function nval(id, def) { try { return C.num(val(id), def); } catch (e) { return def; } }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function fmtNum(v) {
    if (v === null || v === undefined || isNaN(v)) return "-";
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (a >= 1e4) return (v / 1e3).toFixed(0) + "K";
    return v.toFixed(v % 1 ? 1 : 0);
  }
  function fmtDays(d) { return (typeof d === "number" && isFinite(d)) ? d.toFixed(1) : "-"; }
  /* 「箱个数」用千分位，不用 K/M/B 压缩 —— 计数被压成「25K 个」会看不清量级 */
  function fmtInt(v) {
    var n = Math.round(Number(v) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  /* 把 UTC 的 isoMinutes 字符串（YYYY-MM-DDTHH:mm）转成本地日期 YYYY-MM-DD，避免 slice(0,10) 时区偏移一天 */
  function localDateStr(s) {
    if (!s) return "";
    var d = new Date(s.length === 16 ? s + ":00Z" : s);
    if (isNaN(d.getTime())) return s.slice(0, 10);
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (day < 10 ? "0" + day : day);
  }
  function dateStr(d) { return d ? d.toISOString().slice(0, 10) : ""; }
  function todayLocal() { var d = new Date(), m = d.getMonth() + 1, day = d.getDate(); return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (day < 10 ? "0" + day : day); }
  function nowTime() { var d = new Date(); function p(n) { return (n < 10 ? "0" : "") + n; } return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()); }

  /* ---------- 外部库按需加载 ---------- */
  /* 首屏不再加载 html2canvas / xlsx（合计 gzip ≈360KB），改为点到「导出图片 / 下载模板 / 导入 XLSX」时才注入。
     库文件已本地化到 assets/js/vendor/，与页面同源，不再依赖 cdnjs 与 static.dotgg.gg（跨境均不稳）。 */
  var VENDOR = {
    html2canvas: { url: "assets/js/vendor/html2canvas.min.js?v=20260923b", globals: ["html2canvas"] },
  };
  var _vendorPending = {};
  function vendorReady(spec) {
    return spec.globals.every(function (n) { return typeof window[n] !== "undefined"; });
  }
  function ensureVendor(key) {
    var spec = VENDOR[key];
    if (vendorReady(spec)) return Promise.resolve();
    if (_vendorPending[key]) return _vendorPending[key];
    _vendorPending[key] = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = spec.url;
      s.async = true;
      s.onload = function () {
        if (vendorReady(spec)) { resolve(); return; }
        delete _vendorPending[key];
        reject(new Error("库文件异常"));
      };
      s.onerror = function () {
        delete _vendorPending[key];
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error("加载失败"));
      };
      document.head.appendChild(s);
    });
    return _vendorPending[key];
  }

  /* ---------- 状态 ---------- */
  var state = {
    form: null,               // localStorage 表单值
    normalManual: false,      // 用户手动改过困难（当前）
    futureNormalManual: false,
    futureHardManual: false,
    normalChapters: [], hardChapters: [],
    normalStages: {}, hardStages: {},   // chapter -> [section]
    futureNormalStages: {}, futureHardStages: {},
    lastResult: null, lastSnapshot: null,
    stageClearEntries: {},
    stageClearFallback: null,   // 官方拆包收录的最高章节键（更晚章节沿用）
  };

  /* ---------- 表单值读写 ---------- */
  /* 本地日历 YYYY-MM-DD（不能用 toISOString：本地零点会退到前一天） */
  function todayISO() {
    var d = new Date(), m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
  }
  function defaultForm() {
    return {
      /* 2026-12-08：原来写死 2026-09-02 / 2026-10-14，已经是过去日期，
         新用户首屏会把「数据日期」当 97 天前、把「开放日」算成历史日期。
         改法：数据日期取今天；开放日留空 = 不推算开放日（与 R109「关卡未选就不推算」同口径）。 */
      recorded: todayISO(), current: "489", target: "501", alternate: "521",
      normal_stage: "", hard_stage: "", base: "518", tactics: "是",
      credit_rate: "59860/h", battle_rate: "600440/h", dust_rate: "91.95/h",
      simulation_room: "cn", box_policy: "fixed_first",
      wipeouts: "1", wipeout_hours: "2", completed: "1", daily_full: "是", reset_time: "04:00",
      future_open: "", future_normal_stage: "", future_hard_stage: "", future_base: "535",
      future_credit: "61110/h", future_battle: "614880/h", future_dust: "102.41/h",
      bare_credit: "66605K", bare_battle: "302M", bare_dust: "13591",
      stage_clear_mode: "只计普通", stage_clear_credit: "15193.2", stage_clear_battle: "45113.6", stage_clear_dust: "370",
      stage_clear_credit2: "2861.3", stage_clear_battle2: "39761", stage_clear_dust2: "880",
      stage_clear_task_credit: "307.5", stage_clear_task_battle: "7464.45", stage_clear_task_dust: "1300",
      cost_credit: "", cost_battle: "", cost_dust: "",
      fixed: JSON.parse(JSON.stringify(DEFAULT_FIXED)),
      ark: "1159", growth: "56", challenger: "1125",
      challenger_pref: "auto",  // 挑战者箱资源选择：auto 自动择优 / battle 战斗数据辑 / dust 芯尘
      activities: [],         // 活动收益：[{ template: "small14"|"large21"|"large28", start_date: "YYYY-MM-DD" }]
      monthly_card: "否",     // 月卡：等待期内每日到账 1 个「30 天成长补给箱」（默认关闭）
      keep_one_box: "否",     // 每种箱子各保留 1 个不开（收藏向；默认关闭）
      saved_at: "",       // 最近一次「保存当前表单」的日期（YYYY-MM-DD）
      capture_time: "",   // 每日采集时刻（HH:MM）
      collected_before: "是", // 采集前是否已回收基地收益（是/否）
    };
  }

  function loadForm() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var f = JSON.parse(raw);
        state.form = Object.assign(defaultForm(), f);
        // fixed 兼容旧结构
        Object.keys(DEFAULT_FIXED).forEach(function (k) {
          if (!state.form.fixed[k]) state.form.fixed[k] = JSON.parse(JSON.stringify(DEFAULT_FIXED[k]));
        });
        // 推图收益旧口径迁移：命中「37-38 章实测估算」旧默认值的一律视为未自定义，改用官方拆包新默认
        Object.keys(LEGACY_STAGE_CLEAR).forEach(function (k) {
          if (state.form[k] !== undefined && String(state.form[k]) === LEGACY_STAGE_CLEAR[k]) {
            state.form[k] = DEFAULT_STAGE_CLEAR[k];
          }
        });
        return;
      }
    } catch (e) { /* ignore */ }
    state.form = defaultForm();
  }

  var costLevel = null;
  var manualCosts = new Set();
  function collectForm() {
    // OCR、Tap 和存档恢复可能直接写入等级，保存和计算前都要核对。
    if (costLevel !== null && Number(val("f_current")) !== costLevel) syncCostFromLevel();
    var f = state.form;
    f.recorded = val("f_recorded"); f.current = val("f_current"); f.target = val("f_target"); f.alternate = val("f_alternate");
    f.normal_stage = val("f_normal_stage"); f.hard_stage = val("f_hard_stage"); f.progress_fix = val("f_progress_fix"); f.base = val("f_base"); f.tactics = val("f_tactics");
    f.credit_rate = val("f_credit_rate"); f.battle_rate = val("f_battle_rate"); f.dust_rate = val("f_dust_rate");
    f.simulation_room = val("f_simulation"); f.box_policy = val("f_box_policy");
    f.wipeouts = val("f_wipeouts"); f.wipeout_hours = val("f_wipeout_hours"); f.completed = val("f_completed");
    f.daily_full = val("f_daily_full"); f.reset_time = val("f_reset_time");
    f.future_open = val("f_future_open"); f.future_normal_stage = val("f_future_normal_stage"); f.future_hard_stage = val("f_future_hard_stage");
    f.future_base = val("f_future_base"); f.future_credit = val("f_future_credit"); f.future_battle = val("f_future_battle"); f.future_dust = val("f_future_dust");
    f.bare_credit = val("f_bare_credit"); f.bare_battle = val("f_bare_battle"); f.bare_dust = val("f_bare_dust");
    f.stage_clear_mode = val("f_stage_mode"); f.stage_clear_credit = val("f_stage_credit"); f.stage_clear_battle = val("f_stage_battle"); f.stage_clear_dust = val("f_stage_dust");
    f.stage_clear_credit2 = val("f_stage_credit2"); f.stage_clear_battle2 = val("f_stage_battle2"); f.stage_clear_dust2 = val("f_stage_dust2");
    f.stage_clear_task_credit = val("f_stage_task_credit"); f.stage_clear_task_battle = val("f_stage_task_battle"); f.stage_clear_task_dust = val("f_stage_task_dust");
    f.cost_credit = val("f_cost_credit"); f.cost_battle = val("f_cost_battle"); f.cost_dust = val("f_cost_dust");
    f.ark = val("f_ark"); f.growth = val("f_growth"); f.challenger = val("f_challenger");
    f.challenger_pref = val("f_challenger_pref");
    f.monthly_card = val("f_monthly_card");
    f.keep_one_box = val("f_keep_one_box");
    f.saved_at = val("f_saved_at");
    f.collected_before = val("f_collected_before");
    syncActivitiesFromRows();
    f.fixed = {};
    document.querySelectorAll(".fixed").forEach(function (inp) {
      var label = inp.dataset.label, h = inp.dataset.h;
      if (!f.fixed[label]) f.fixed[label] = {};
      f.fixed[label][h] = parseInt(inp.value || "0", 10);
    });
    return f;
  }

  function saveForm() {
    collectForm();
    state.form.server = document.getElementById("v11Srv")?.value || localStorage.getItem("nikke_planner_server") || "cn";
    state.form._schema = (window.NikkeServers && window.NikkeServers.SCHEMA) || 2;
    state.form.saved_at = todayLocal();          // 记录最近保存日期
    state.form.capture_time = nowTime();         // 记录采集时刻（内部参数，自动写入）
    setVal("f_saved_at", state.form.saved_at);
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.form)); } catch (e) {}
  }

  /* R88：计算后自动同步云端（恢复 R46 的行为）。开关键 nikke_calc_autosync，
     由 v16「设置 → 计算后自动同步云端」维护；未登录静默跳过，不弹面板打断计算。 */
  function autoSyncAfterCalc() {
    var on = true;
    try { on = localStorage.getItem("nikke_calc_autosync") !== "0"; } catch (e) {}
    if (!on) return;
    var SY = window.__nikkeSync;
    if (!SY || typeof SY.status !== "function" || typeof SY.quickUpload !== "function") return;
    var st = null;
    try { st = SY.status(); } catch (e) { return; }
    if (!st || !st.loggedIn) return;
    try { SY.quickUpload("planner"); } catch (e) {}
  }

  /* Toast 弹窗提示（底部居中，淡入淡出 + 上浮） */
  function tip(msg) {
    var t = $("toast");
    if (!t) { t = el("div", "", "toast"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg;
    // 强制重排以重启动画
    t.classList.remove("show");
    void t.offsetWidth;
    t.classList.add("show");
    clearTimeout(tip._t);
    tip._t = setTimeout(function () { t.classList.remove("show"); }, 2600);
  }

  /* ---------- 渲染表单 ---------- */
  /* labels 可选：只改显示文本，value 仍是原始值（关卡名要拿去查 id，不能被后缀污染） */
  function fillSelect(sel, options, selected, labels) {
    sel.innerHTML = "";
    options.forEach(function (opt, i) {
      var o = document.createElement("option");
      o.value = opt;
      o.textContent = (labels && labels[i] != null) ? labels[i] : opt;
      if (opt === selected) o.selected = true;
      sel.appendChild(o);
    });
  }

  /* ---------- 活动收益（可选）：模板由 data/event_templates.json 运行时加载 ---------- */
  function loadEventTemplates() {
    if (!EV) return Promise.resolve();
    return fetch("data/event_templates.json?v=20261227b")
      .then(function (r) { return r.json(); })
      .then(function (d) { EV.setTemplates(d); })
      .catch(function () { EV.setTemplates(null); });
  }

  /* DOM 行 → state.form.activities */
  function syncActivitiesFromRows() {
    var wrap = $("eventRows");
    if (!wrap) return;
    var list = [];
    wrap.querySelectorAll(".event-row").forEach(function (row) {
      var t = row.querySelector(".ev-template"), d = row.querySelector(".ev-start");
      if (t && d && t.value && d.value) {
        var it = { template: t.value, start_date: d.value };
        if (row.dataset.custom) it.custom = true;
        // 结束日覆盖（官方公告口径）：空 = 按模板天数自动推算
        var e2 = row.querySelector(".ev-end");
        if (e2 && e2.value) it.end_date = e2.value;
        list.push(it);
      }
    });
    state.form.activities = list;
  }

  function updateActivityName(row) {
    var sel = row.querySelector(".ev-template"), dt = row.querySelector(".ev-start");
    var name = EV && EV.activityName ? EV.activityName({ template: sel ? sel.value : "", start_date: dt ? dt.value : "" }) : "";
    var label = row.querySelector(".ev-name");
    if (!label) { label = document.createElement("span"); label.className = "ev-name"; row.insertBefore(label, row.firstChild); }
    var text = name ? name.replace(/([a-zA-Z0-9])\s+(?=[\u3400-\u9fff])/, "$1 · ") : "待公布活动";
    if (label.textContent !== text) label.textContent = text;
    label.classList.toggle("empty", !name);
    label.title = text;
  }

  function activityRowEl(a) {
    if (a.start_date === "2026-12-16" && a.template === "large21" && !a.custom) a.template = "large21map";
    var row = document.createElement("div");
    row.className = "event-row";
    var sel = document.createElement("select");
    sel.className = "ev-template";
    var tpls = EV ? EV.templateList() : [];
    if (!tpls.length) {
      var o0 = document.createElement("option");
      o0.value = a.template || "large28"; o0.textContent = (a.template || "large28") + "（模板未加载）";
      sel.appendChild(o0);
    }
    tpls.forEach(function (t) {
      var o = document.createElement("option");
      o.value = t.id;
      /* 标签自带天数（「14天小活动」）时不再追加「（14 天）」，避免重复计数 */
      var hasDays = t.label.indexOf(t.duration + "天") >= 0 || t.label.indexOf(t.duration + " 天") >= 0;
      o.textContent = hasDays ? t.label : (t.label + "（" + t.duration + " 天）");
      if (t.id === a.template) o.selected = true;
      sel.appendChild(o);
    });
    var dt = document.createElement("input");
    dt.type = "date"; dt.className = "ev-start";
    dt.value = a.start_date || "";
    dt.title = "活动开始日期（服务器当日 04:00 起算）";
    // 结束日覆盖：模板天数只是按 28/21/14 天推算的默认值。
    // 官方公告若写明实际结束时间、或该期受强更（强制更新停服）影响而顺延/缩短，
    // 把公告里的「最后一天」填这里，状态、计入区间、收益全按它算。
    var de = document.createElement("input");
    de.type = "date"; de.className = "ev-end";
    de.setAttribute("aria-label", "活动最后一天");
    de.value = a.end_date || "";
    de.title = "最后一天（可留空 = 按模板天数推算）。官方公告通常写「~12/9 03:59」，那最后一天就填 12/9 的前一天 12/8；强更顺延同理按公告填。";
    // 活动状态（R25）：未开始 / 即将上线 / 剩余 N 天 / 已结束 —— 基准日 = 本机今天（不是数据日期）
    var st = document.createElement("span");
    st.className = "ev-status";
    st.textContent = "—";
    var del = document.createElement("button");
    del.type = "button"; del.className = "ev-del";
    del.title = "移除该活动"; del.setAttribute("aria-label", "移除该活动");
    del.innerHTML = EV_DEL_SVG;   // 圆形 ghost 按钮 + 细线 ✕（此前是纯文本 ✕ + 内联样式、CSS 里零样式）
    row.appendChild(sel); row.appendChild(dt); row.appendChild(de); row.appendChild(st); row.appendChild(del);
    if (a.custom) row.dataset.custom = "1";
    if (!a.custom && EV && EV.activityName(a)) {
      sel.disabled = dt.disabled = de.disabled = del.disabled = true;
      del.textContent = "◆";
      del.title = "预置活动 · 只读";
      del.setAttribute("aria-label", del.title);
    }
    updateActivityName(row);
    return row;
  }

  function renderActivityRows() {
    var wrap = $("eventRows");
    if (!wrap) return;
    wrap.innerHTML = "";
    (state.form.activities || []).forEach(function (a) { wrap.appendChild(activityRowEl(a)); });
    updateActivityTotals();
  }

  /* 表单内实时预览：按当前「数据日期」算各活动的实际计入区间与累计产出 */
  function updateActivityTotals() {
    var box = $("eventTotals");
    if (!box) return;
    syncActivitiesFromRows();
    var acts = state.form.activities || [];
    if (!acts.length) { box.textContent = "未添加活动。"; refreshActivityStatus(null); return; }
    if (!EV || !EV.getTemplates()) { box.textContent = "活动模板加载失败，已按「不计入活动收益」处理，可刷新重试。"; refreshActivityStatus(null); return; }
    var rec = val("f_recorded");
    var t0 = rec ? new Date(rec + "T00:00:00") : new Date();
    var sched;
    try { sched = EV.schedule({ recorded_at: t0, activities: acts }); }
    catch (e) { box.textContent = "活动参数异常：" + e.message; refreshActivityStatus(null); return; }
    refreshActivityStatus(sched);
    if (!sched.dates.length) {
      box.innerHTML = sched.meta.some(function (m) { return m.error; })
        ? "已计入 <b>0</b> 天：当前没有可计入的活动收益。"
        : "已计入 <b>0</b> 天：所填活动均已结束（或尚未进入计入区间）。已到手的奖励请直接填进上方箱量。";
    } else {
      renderEventTotals(box, sched);
    }
    showActivityErrors(box, sched.meta);
  }

  function showActivityErrors(box, meta) {
    meta.forEach(function (m) {
      if (!m.error) return;
      var warning = el("p", undefined, "summary-warn");
      warning.textContent = "「" + (m.label || m.template) + "」：" + m.error;
      box.appendChild(warning);
    });
  }

  function renderForm() {
    var f = state.form;
    setVal("f_recorded", f.recorded); setVal("f_current", f.current); setVal("f_target", f.target); setVal("f_alternate", f.alternate);
    setVal("f_saved_at", f.saved_at || "");
    setVal("f_collected_before", f.collected_before || "是");
    setVal("f_base", f.base); setVal("f_tactics", f.tactics); setVal("f_progress_fix", f.progress_fix || "");
    setVal("f_credit_rate", f.credit_rate); setVal("f_battle_rate", f.battle_rate); setVal("f_dust_rate", f.dust_rate);
    setVal("f_simulation", f.simulation_room || "cn"); setVal("f_box_policy", f.box_policy || "fixed_first");
    setVal("f_wipeouts", f.wipeouts); setVal("f_wipeout_hours", f.wipeout_hours); setVal("f_completed", f.completed);
    setVal("f_daily_full", f.daily_full); setVal("f_reset_time", f.reset_time);
    setVal("f_future_open", f.future_open); setVal("f_future_base", f.future_base);
    setVal("f_future_credit", f.future_credit); setVal("f_future_battle", f.future_battle); setVal("f_future_dust", f.future_dust);
    setVal("f_bare_credit", f.bare_credit); setVal("f_bare_battle", f.bare_battle); setVal("f_bare_dust", f.bare_dust);
    setVal("f_stage_mode", f.stage_clear_mode); setVal("f_stage_credit", f.stage_clear_credit); setVal("f_stage_battle", f.stage_clear_battle); setVal("f_stage_dust", f.stage_clear_dust);
    setVal("f_stage_credit2", f.stage_clear_credit2); setVal("f_stage_battle2", f.stage_clear_battle2); setVal("f_stage_dust2", f.stage_clear_dust2);
    setVal("f_stage_task_credit", f.stage_clear_task_credit); setVal("f_stage_task_battle", f.stage_clear_task_battle); setVal("f_stage_task_dust", f.stage_clear_task_dust);
    setVal("f_cost_credit", f.cost_credit); setVal("f_cost_battle", f.cost_battle); setVal("f_cost_dust", f.cost_dust);
    setVal("f_ark", f.ark); setVal("f_growth", f.growth); setVal("f_challenger", f.challenger);
    setVal("f_challenger_pref", f.challenger_pref || "auto");
    setVal("f_monthly_card", f.monthly_card || "否");
    setVal("f_keep_one_box", f.keep_one_box || "否");
    document.querySelectorAll(".fixed").forEach(function (inp) {
      var label = inp.dataset.label, h = inp.dataset.h;
      inp.value = (f.fixed[label] && f.fixed[label][h] !== undefined) ? f.fixed[label][h] : 0;
    });
    // 章节/关卡下拉
    /* 当前进度的章节默认取**第一关所在章**（Chapter 0），不取最末章。
       R109（2026-11-28 用户报障「很多用户反馈关卡进度对不上」）：原先默认落在 Chapter 50，
       用户只动「普通章节」时 enforceHardCap 会把困难章节夹到同一章并填成章末关 —— 凭空
       多出一整条困难进度，推算等级直接翻倍（34 章会算成 Lv.465）。默认值必须是「什么都没选」。 */
    fillSelect($("f_normal_chapter"), state.normalChapters, chapterOfSection(f.normal_stage) || state.normalChapters[0]);
    fillSelect($("f_hard_chapter"), state.hardChapters, chapterOfSection(f.hard_stage) || state.hardChapters[0]);
    fillSelect($("f_future_normal_chapter"), state.normalChapters, chapterOfSection(f.future_normal_stage) || state.normalChapters[state.normalChapters.length - 1]);
    fillSelect($("f_future_hard_chapter"), state.hardChapters, chapterOfSection(f.future_hard_stage) || state.hardChapters[state.hardChapters.length - 1]);
    syncStageOptions("normal"); syncStageOptions("hard");
    syncStageOptions("future_normal"); syncStageOptions("future_hard");
    updateStageClearUI();
    syncStageClearFromFuture();
    renderActivityRows();
    // 回填不触发 change：补一次基地联动（手填为准，只在基地为空时自动填推算值）
    syncCurrentBase();
  }

  function chapterOfSection(section) {
    if (!section) return null;
    return O.chapterOf(section);
  }
  function chapterNum(ch) { var n = parseInt(String(ch || "").split(" ").pop(), 10); return isNaN(n) ? 0 : n; }
  function targetChapter(baseNum, chaptersArr) {
    var target = "Chapter " + baseNum;
    return chaptersArr.indexOf(target) >= 0 ? target : chaptersArr[chaptersArr.length - 1];
  }

  function syncStageOptions(kind) {
    var isFuture = kind.indexOf("future") === 0;
    var chSel = $(isFuture ? "f_future_" + kind.slice(7) + "_chapter" : "f_" + kind + "_chapter");
    var stSel = $(isFuture ? "f_future_" + kind.slice(7) + "_stage" : "f_" + kind + "_stage");
    var mode = kind.indexOf("hard") >= 0 ? "hard" : "normal";
    var map = isFuture ? (mode === "hard" ? state.futureHardStages : state.futureNormalStages) : (mode === "hard" ? state.hardStages : state.normalStages);
    var opts = map[chSel.value] || [];
    // 回填已保存的关卡值（修复刷新后关卡下拉重置）：优先当前下拉值，其次已保存值
    var saved = state.form[kind === "normal" ? "normal_stage" : kind === "hard" ? "hard_stage" : kind === "future_normal" ? "future_normal_stage" : "future_hard_stage"];
    var cur = stSel.value;
    /* R109：cur 可能属于上一章（切章后就不在新 opts 里）——只在**本章选项内**才保留，
       否则必须退回「未选择」。旧写法只判空串，切章后 selected 落空，浏览器默认选第一项，
       看着像「未选择」但 state 里并存着旧关卡，刷新/联动时又会冒出来。 */
    var keep = (cur && opts.indexOf(cur) >= 0) ? cur
             : (saved && opts.indexOf(saved) >= 0 ? saved : UNSET_STAGE);
    /* R107（2026-11-24）：撤掉「（末关）」后缀 —— 表里每章末关本身就叫 "50-36 BOSS"，
       再加标记等于给同一关造第二种写法（用户要求去掉）；进度是否选全由下方读数自行核对。 */
    fillSelect(stSel, [UNSET_STAGE].concat(opts), keep);
  }

  /* ---------- 联动 ---------- */
  /* 关卡进度 → 基地等级推算（国际服口径：每通关 5 关 +1） */
  /* 进度修正（关）：对应参考站 NikkeCalc 的「国服等级修正」（默认 3 关）。
     本页默认 0 —— 国服拆包 0~32 章与国际服逐章 0 差异，没有依据默认非 0；
     需要时由用户在「关卡进度」里微调，加数口径与参考站完全一致。 */
  function progressFix() {
    var v = parseInt(val("f_progress_fix"), 10);
    if (isNaN(v)) return 0;
    return Math.max(-20, Math.min(20, v));
  }

  /* 进度读数（R107）：把两个关卡下拉换算成「已计入关数 / 本级进度 / 推算等级」，
     与参考站逐一对照用（nikkeoutpost 的 P=1、NikkeCalc 的国服等级修正）。 */
  function syncProgressHint() {
    var box = $("progressHint");
    if (!box) return;
    var nStage = val("f_normal_stage"), hStage = val("f_hard_stage");
    /* R109：普通关卡没选 → 不给读数。只选章节时不知道该章推到第几关，任何推算都是编的。 */
    if (!nStage || nStage === UNSET_STAGE) {
      box.textContent = "先选普通关卡（选到具体关卡才推算，只选章节不给等级）。";
      box.removeAttribute("title");
      return;
    }
    var p = O.progressOf(nStage, hStage === UNSET_STAGE ? null : hStage, progressFix());
    if (!p) {
      box.textContent = "选完普通 / 困难关卡后，这里显示已计入关数与推算等级。";
      box.removeAttribute("title");
      return;
    }
    box.textContent = "已计入 " + p.total + " 关（本级 " + p.inLevel + "/5）· 推算 Lv." + p.level;
    var detail = "普通 " + p.normal + " 关 + 困难 " + p.hard + " 关 + 2-12 起算 1 关";
    if (p.fix) detail += " + 修正 " + (p.fix > 0 ? "+" : "") + p.fix + " 关";
    box.title = detail;
  }

  function currentCalculatedBase() {
    var f = collectForm();
    /* R109：普通关卡没选就不推算。困难进度单独算会把普通当 0 关，出来个明显偏低的假等级；
       只选章节不选关卡更是把整章当全通。宁可不给数，也不给错数。 */
    if (!f.normal_stage || f.normal_stage === UNSET_STAGE) return null;
    return O.computeBaseLevel(f.normal_stage, f.hard_stage === UNSET_STAGE ? null : f.hard_stage, progressFix());
  }
  /* 以手填前哨基地等级为准：仅关卡进度变更（autoFill=true）且基地为空时才自动填推算值；
     手填路径只提示推算参考，不覆盖、不打断输入。
     推算只作参考：国服/国际服拆包表在 0~32 章逐章一致，更高章节未逐一核对，
     所以与游戏内不一致时一律以手填为准，不解释差异来源 */
  function syncCurrentBase(autoFill) {
    syncProgressHint();
    var level = currentCalculatedBase();
    var hint = $("baseHint");
    var btn = $("btnAdoptBase");
    var cur = parseInt(val("f_base"), 10) || 0;
    function showBtn(lv) {
      if (btn) { btn.style.display = ""; btn.textContent = "采用推算值 lv." + lv; }
    }
    /* 2026-11-20：空文案直接隐藏整行，不占位 */
    function say(txt) {
      if (!hint) return;
      hint.textContent = txt || "";
      hint.style.display = txt ? "" : "none";
    }
    if (!level) {
      /* R109：关卡没选全时不再强行推销「手填」，但基地已填就更不该多嘴 —— 收益本来就在按它算 */
      say(cur ? "" : "推荐直接手填前哨基地等级（以游戏内显示为准，收益按此自动带出）；也可选下方关卡进度自动推算。");
      if (btn) btn.style.display = "none";
      return;
    }
    if (!cur && autoFill) {
      setVal("f_base", level);
      syncIncomeFromBase();
      say("已按关卡进度自动填入推算值 lv." + level + "（每通关 5 关 +1）。若与游戏内不一致，请直接手填修正。");
      if (btn) btn.style.display = "none";
    } else if (!cur) {
      say("基地等级未填。关卡进度推算值为 lv." + level + "，可直接点下方按钮采用，或手填游戏内实际等级。");
      showBtn(level);
    } else if (cur === level) {
      /* 一致时不说话：等级就在输入框里，收益也在下面，不必再复述一遍 */
      say("");
      if (btn) btn.style.display = "none";
    } else {
      say("以手填基地等级 lv." + cur + " 为准（收益按此计算）。关卡进度推算值为 lv." + level + "，两者不一致时以手填为准。");
      showBtn(level);
    }
  }

  /* 手填基地防御等级 → 收益自动刷新（收益表按基地等级索引，与同步器等级无游戏内联动） */
  function syncIncomeFromBase() {
    var base = parseInt(val("f_base"), 10);
    if (!base) return;
    var income = O.incomeForLevel(base, val("f_tactics") !== "否");
    if (income) {
      setVal("f_credit_rate", Math.round(income.credit) + "/h");
      setVal("f_battle_rate", Math.round(income.battle_data) + "/h");
      setVal("f_dust_rate", income.core_dust.toFixed(2) + "/h");
    }
  }

  /* 困难章节不能高于普通章节（困难第 N 章要普通第 N 章通关才开）。
     夹下来之后**关卡必须一并清空**：R109 之前这里填的是「该章末关」，等于替玩家宣称
     困难也全通了 —— 只改普通章节就会凭空多出一整条困难进度（34 章会算成 Lv.465，
     而真实值 ~231），这正是「很多用户反馈关卡进度对不上」的主因。
     返回 true 表示发生了夹取，调用方负责提示。 */
  function enforceHardCap() {
    var normalCh = val("f_normal_chapter"), hardCh = val("f_hard_chapter");
    if (!normalCh || !hardCh) return false;
    if (chapterNum(hardCh) <= chapterNum(normalCh)) return false;
    setVal("f_hard_chapter", normalCh);
    syncStageOptions("hard");
    setVal("f_hard_stage", UNSET_STAGE);
    return true;
  }
  function hintHardCap() {
    var hint = $("baseHint");
    if (!hint) return;
    hint.textContent = "困难章节不能高于普通章节，已跟到 " + val("f_normal_chapter") + "；困难关卡请按实际进度重选。";
    hint.style.display = "";
  }
  /* 反方向：玩家先填困难（困难 M 章 ⇒ 普通至少也到 M 章）。不许把困难弹回去 —— 那等于
     「你填的我不认」，体验比数字错更糟；把普通章节抬上来、两边关卡都清空，等他自己选。 */
  function followUpNormal() {
    var normalCh = val("f_normal_chapter"), hardCh = val("f_hard_chapter");
    if (!normalCh || !hardCh) return false;
    if (chapterNum(hardCh) <= chapterNum(normalCh)) return false;
    setVal("f_normal_chapter", hardCh);
    syncStageOptions("normal");
    setVal("f_normal_stage", UNSET_STAGE);
    return true;
  }
  function hintNormalRaised() {
    var hint = $("baseHint");
    if (!hint) return;
    hint.textContent = "困难第 " + chapterNum(val("f_hard_chapter")) + " 章要普通同章通关才开，普通章节已跟到 " + val("f_normal_chapter") + "；普通关卡请按实际进度重选。";
    hint.style.display = "";
  }
  function lastStage(mode, chapter) {
    var map = mode === "hard" ? state.hardStages : state.normalStages;
    var opts = map[chapter] || [];
    return opts.length ? opts[opts.length - 1] : "";
  }

  function syncFutureNormal() {
    if (state.futureNormalManual) return;
    var n = chapterNum(val("f_normal_chapter"));
    if (!n) return;
    var target = targetChapter(n + 2, state.normalChapters);
    setVal("f_future_normal_chapter", target);
    syncStageOptions("future_normal");
    setVal("f_future_normal_stage", lastStage("normal", target));
    syncFutureBase();
  }

  function syncFutureHard() {
    if (state.futureHardManual) return;
    var ch = val("f_hard_chapter");
    if (!ch) return;
    // 预计困难主线关卡默认跟随「关卡进度 - 困难主线关卡」当前选择（含 Chapter 0 等低位章节）
    setVal("f_future_hard_chapter", ch);
    syncStageOptions("future_hard");
    setVal("f_future_hard_stage", lastStage("hard", ch));
    syncFutureBase();
  }

  /* 未来基地等级的唯一口径：未来关卡推算 + 手填偏移，且不低于手填当前等级。
     syncFutureBase()（显示）与 buildSnapshot()（计算）共用同一份，避免两边各算一套 ——
     2026-11-19 用户报障「手填 553、未来卡显示 535」，就是因为计算侧读的是隐藏输入框里
     上一次会话存下的旧值，而显示侧按新口径算。 */
  function resolveFutureBase(f) {
    /* 修正值从表单读，不调 progressFix()：本函数会被 test_future_base 单独抽出来执行。
       同理这里不引用 UNSET_STAGE 常量（抽出执行时取不到），直接比字面量。 */
    var fix = Number(f.progress_fix) || 0;
    var derived = O.computeBaseLevel(f.future_normal_stage || null, f.future_hard_stage || null, fix);
    if (!derived) return null;
    var curManual = parseInt(f.base, 10) || 0;
    /* R109：普通关卡没选就没有「手填 vs 推算」的差值可算，offset 记 0（未来卡直接显示推算值） */
    var curDerived = (f.normal_stage && f.normal_stage !== "未选择")
      ? O.computeBaseLevel(f.normal_stage, f.hard_stage === "未选择" ? null : (f.hard_stage || null), fix)
      : null;
    var offset = (curManual && curDerived) ? (curManual - curDerived) : 0;
    var level = Math.max(0, derived + offset);
    if (curManual) level = Math.max(level, curManual);
    return level || null;
  }

  function syncFutureBase() {
    var f = collectForm();
    var level = resolveFutureBase(f);
    if (level) {
      setVal("f_future_base", level);
      var income = O.incomeForLevel(level, f.tactics !== "否");
      if (income) {
        setVal("f_future_credit", Math.round(income.credit) + "/h");
        setVal("f_future_battle", Math.round(income.battle_data) + "/h");
        setVal("f_future_dust", income.core_dust.toFixed(2) + "/h");
      }
    }
    syncStageClearFromFuture();
  }

  /* 推图收益字段是否仍为「自动带出」状态：记录上次自动填的值，用户手改后即不再覆盖 */
  var stageAutoFilled = {};

  function syncStageClearFromFuture() {
    var chSel = val("f_future_normal_chapter");
    if (!chSel) { updateStageClearNote(null, null, null); return; }
    var n = chapterNum(chSel);
    var entries = state.stageClearEntries || {};
    var keys = Object.keys(entries);
    if (!keys.length) { updateStageClearNote(null, null, n); return; }
    var maxKey = keys.reduce(function (a, b) { return parseInt(a, 10) >= parseInt(b, 10) ? a : b; });
    var fallbackKey = entries[String(state.stageClearFallback)] ? String(state.stageClearFallback) : maxKey;
    var usedKey = entries[String(n)] ? String(n) : fallbackKey;
    var entry = entries[usedKey] || {};
    var map = {
      f_stage_credit: entry.credit, f_stage_battle: entry.battle, f_stage_dust: entry.dust,
      f_stage_credit2: entry.credit_hard, f_stage_battle2: entry.battle_hard, f_stage_dust2: entry.dust_hard,
      f_stage_task_credit: entry.task_credit, f_stage_task_battle: entry.task_battle, f_stage_task_dust: entry.task_dust,
    };
    Object.keys(map).forEach(function (id) {
      if (map[id] === undefined || map[id] === null) return;
      var key = id.replace("f_stage_", "stage_clear_");
      var cur = val(id);
      var next = String(map[id]);
      // 可覆盖 = 空 / 等于初始默认 / 仍等于上次自动带出的值（即用户没手动改过）
      var autoable = (cur === "" || cur === undefined || stageAutoFilled[id] === cur || DEFAULT_STAGE_CLEAR[key] === cur);
      if (!autoable) return;
      setVal(id, next);
      stageAutoFilled[id] = next;
    });
    updateStageClearNote(usedKey, entry, n);
  }

  /* 图例与数据来源说明（随所选章节联动） */
  function updateStageClearNote(usedKey, entry, n) {
    var title = $("stageClearTitle"), note = $("stageClearNote");
    if (!entry) {
      if (title) title.textContent = "预计新主线推图收益（官方拆包逐章数据）";
      if (note) note.textContent = (n === null || n === undefined) ? "" : "第 " + n + " 章暂无官方拆包数据，请手动填写。";
      return;
    }
    var same = String(usedKey) === String(n);
    if (title) title.textContent = "预计新主线推图收益（第 " + usedKey + " 章「" + entry.name + "」· 官方拆包）";
    if (note) {
      note.textContent =
        (same ? "" : "第 " + n + " 章暂无官方拆包数据（已收录至第 " + maxOf(state.stageClearEntries) + " 章），暂按第 " + usedKey + " 章「" + entry.name + "」带出。") +
        "本章 = 官方第 " + entry.official_chapter + " 章，普通 " + entry.n_normal + " 关 / 困难 " + entry.n_hard + " 关；该章主线任务 " + entry.task_count + " 条。";
    }
  }

  function maxOf(entries) {
    var keys = Object.keys(entries || {});
    return keys.length ? keys.reduce(function (a, b) { return parseInt(a, 10) >= parseInt(b, 10) ? a : b; }) : "";
  }

  function updateStageClearUI() {
    var mode = val("f_stage_mode");
    $("stageHardRow").style.display = mode === "普通+困难" ? "" : "none";
    var tr = $("stageTaskRow");
    if (tr) tr.style.display = mode === "不计算" ? "none" : "";
  }

  // 初始化控件时也会派发 change，不能据此刷新本地存档时间。
  var plannerEdited = false;
  ["click","input","change"].forEach(function (type) {
    document.addEventListener(type, function (event) {
      if (event.isTrusted && event.target.closest?.("#formSection,#appPlanner")) plannerEdited = true;
    }, true);
  });
  function onFormChange(force) {
    collectForm();
    if (plannerEdited || force === true) saveForm();
    // 表单发生变化 -> 计算结果已过时，按钮还原为"开始计算"初始状态
    resetCalcButton();
  }

  /* 计算按钮状态：初始绿色"开始计算" / 计算后紫色"重新计算" */
  function resetCalcButton() {
    var b = $("btnCalc");
    if (b) { b.classList.remove("btn-accent"); b.classList.add("btn-primary"); b.textContent = "开始计算"; }
  }
  function markCalculated() {
    var b = $("btnCalc");
    if (b) { b.classList.remove("btn-primary"); b.classList.add("btn-accent"); b.textContent = "重新计算"; }
  }

  /* ---------- 升级消耗联动（当前等级 -> 预填 + 梯度预览） ---------- */
  function fmtK(v) { return (Math.round(v) / 1000) + "K"; }
  function tierValueAt(tiers, level) {
    if (!tiers || !tiers.length) return null;
    var chosen = tiers[0];
    for (var i = 0; i < tiers.length; i++) {
      if (tiers[i].level <= level) chosen = tiers[i];
      else break;
    }
    return { level: chosen.level, credit: Math.round(chosen.credit * 1000), battle_data: Math.round(chosen.battle_data * 1000), core_dust: Number(chosen.core_dust) };
  }

  function syncCostFromLevel() {
    var lvl = parseInt(val("f_current"), 10) || 0;
    costLevel = lvl;
    manualCosts.clear();
    var t = tierValueAt(COST_TIERS, lvl);
    if (t) {
      // 默认按当前同步器等级所在档位直接写入（可手动覆盖）
      setVal("f_cost_credit", fmtK(t.credit));
      setVal("f_cost_battle", fmtK(t.battle_data));
      setVal("f_cost_dust", Math.round(t.core_dust));
    }
    renderCostPreview();
  }

  function renderCostPreview() {
    var wrap = $("costPreviewWrap");
    if (!wrap) return;
    var lvl = parseInt(val("f_current"), 10) || 0;
    var tgt = Math.min(C.LEVEL_MAX, Math.max(parseInt(val("f_target"), 10) || 0, parseInt(val("f_alternate"), 10) || 0));
    if (lvl) lvl = C.clampLevel(lvl);
    if (!lvl || !tgt || tgt <= lvl || !COST_TIERS || !COST_TIERS.length) { wrap.innerHTML = ""; return; }
    var segments = [];
    var cursor = lvl;
    while (cursor < tgt) {
      var t = tierValueAt(COST_TIERS, cursor);
      var nextLevel = null;
      for (var i = 0; i < COST_TIERS.length; i++) {
        if (COST_TIERS[i].level > cursor) { nextLevel = COST_TIERS[i].level; break; }
      }
      var segEnd = Math.min(nextLevel !== null ? nextLevel : tgt, tgt);
      segments.push({ start: cursor, end: segEnd, count: segEnd - cursor, tier: t });
      cursor = segEnd;
    }
    // 千分位整数展示（用于阶梯消耗表这种"个"级数字）
    function numFmt(v) {
      if (v === null || v === undefined || isNaN(v)) return "-";
      return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
    var html = "<div class='cost-preview'><h4>升级消耗分档预览（同步器 " + lvl + " → " + tgt + "）</h4>";
    if (isMobileShell()) {
      /* 移动版：6 列密集数字在 324px 容器里需横滑 152px 且「段内总消耗」被切，
         改为「每档一段」竖排 —— 零横滑、每项完整可读 */
      html += "<div class='cost-rows'>";
      segments.forEach(function (seg, idx) {
        var tc = seg.tier.credit * seg.count, tb = seg.tier.battle_data * seg.count, td = seg.tier.core_dust * seg.count;
        var segLbl = seg.start + "–" + seg.end + (idx > 0 ? " ⬆" : "");
        html += "<div class='cost-row" + (idx > 0 ? " rise" : "") + "'>"
          + "<div class='cr-head'><b>" + segLbl + "</b><span>" + seg.count + " 级</span></div>"
          + "<div class='cr-line'><span>信用点/级</span><b>" + numFmt(seg.tier.credit) + "</b></div>"
          + "<div class='cr-line'><span>战斗数据/级</span><b>" + numFmt(seg.tier.battle_data) + "</b></div>"
          + "<div class='cr-line'><span>红球/级</span><b>" + numFmt(seg.tier.core_dust) + "</b></div>"
          + "<div class='cr-line cr-total'><span>段内总消耗</span><b>"
          + numFmt(tc) + " / " + numFmt(tb) + " / " + numFmt(td) + "</b></div>"
          + "</div>";
      });
      html += "</div>";
    } else {
      html += "<table><tr><th>等级段</th><th>信用点/级</th><th>战斗数据/级</th><th>红球/级</th><th>级数</th><th>段内总消耗（信用点/战斗数据/红球）</th></tr>";
      segments.forEach(function (seg, idx) {
        var rise = idx > 0 ? " class='rise'" : "";
        var tc = seg.tier.credit * seg.count, tb = seg.tier.battle_data * seg.count, td = seg.tier.core_dust * seg.count;
        var segLbl = seg.start + "–" + seg.end + (idx > 0 ? " ⬆" : "");
        var totalTxt = numFmt(tc) + " / " + numFmt(tb) + " / " + numFmt(td);
        html += "<tr" + rise + "><td>" + segLbl + "</td><td>" + numFmt(seg.tier.credit) + "</td><td>" + numFmt(seg.tier.battle_data) + "</td><td>" + numFmt(seg.tier.core_dust) + "</td><td>" + seg.count + "</td><td>" + totalTxt + "</td></tr>";
      });
      html += "</table>";
    }
    html += "<p class='hint'>按国际服升级表估算，801 级起每 200 级一档，最高推算至 1401 级，实际突破上限取决于账号；⬆ 表示该段消耗相比上一档提升。手动填写的消耗仅覆盖当前等级所在档位，跨入更高档仍按内置阶梯表逐级递增；三项都留空时按内置阶梯表计算。</p></div>";
    wrap.innerHTML = html;
  }

  /* ---------- 构建 snapshot + 计算 ---------- */
  function buildSnapshot(currentLevel) {
    var f = collectForm();
    var income = { credit: C.parseRate(f.credit_rate), battle_data: C.parseRate(f.battle_rate), core_dust: C.parseRate(f.dust_rate) };
    var futureIncome = { credit: C.parseRate(f.future_credit), battle_data: C.parseRate(f.future_battle), core_dust: C.parseRate(f.future_dust) };
    /* 未来基地与收益一律现算（2026-11-19）：隐藏输入框里的值可能是上一次会话留下的旧数，
       与「手填等级 / 当前关卡」早已不一致。resolveFutureBase 和显示层用的是同一份口径。 */
    var futureBase = resolveFutureBase(f);
    if (futureBase) {
      var fbIncome = O.incomeForLevel(futureBase, f.tactics !== "否");
      if (fbIncome) futureIncome = { credit: fbIncome.credit, battle_data: fbIncome.battle_data, core_dust: fbIncome.core_dust };
    }
    var extra = { credit: 0, battle_data: 0, core_dust: 0 };
    var stage = { credit: 0, battle_data: 0, core_dust: 0 };
    if (f.stage_clear_mode !== "不计算") {
      // 推图 / 主线任务数据以 **K** 记信用点与战斗数据（与 data/stage_clear_resources.json 一致），
      // 内部口径是绝对值，故此处 ×1000；红球（芯尘）单位为「个」，不换算。
      var K = 1000;
      stage.credit = C.num(f.stage_clear_credit, 0) * K;
      stage.battle_data = C.num(f.stage_clear_battle, 0) * K;
      stage.core_dust = C.num(f.stage_clear_dust, 0);
      if (f.stage_clear_mode === "普通+困难") {
        stage.credit += C.num(f.stage_clear_credit2, 0) * K;
        stage.battle_data += C.num(f.stage_clear_battle2, 0) * K;
        stage.core_dust += C.num(f.stage_clear_dust2, 0);
      }
      // 该章主线任务奖励（与普通/困难无关：只要「计入范围」不是「不计算」就并入）
      stage.credit += C.num(f.stage_clear_task_credit, 0) * K;
      stage.battle_data += C.num(f.stage_clear_task_battle, 0) * K;
      stage.core_dust += C.num(f.stage_clear_task_dust, 0);
    }
    // 升级消耗：手动填了某项则覆盖该项，未填的项回退到阶梯表对应档位（避免未填项成本为 0 导致升级虚高）
    function tierValue(tiers, level) {
      if (!tiers || !tiers.length) return null;
      var chosen = tiers[0];
      for (var i = 0; i < tiers.length; i++) {
        if (tiers[i].level <= level) chosen = tiers[i];
        else break;
      }
      return { credit: Math.round(chosen.credit * 1000), battle_data: Math.round(chosen.battle_data * 1000), core_dust: Number(chosen.core_dust) };
    }
    var perLevel = { credit: 0, battle_data: 0, core_dust: 0 };
    // 自动预填仅用于显示，只有用户编辑过的单项可覆盖表值。
    var hasManual = costLevel === currentLevel && manualCosts.size > 0;
    if (hasManual) {
      var t = tierValue(COST_TIERS, currentLevel);
      perLevel.credit = manualCosts.has("cost_credit") && f.cost_credit ? C.num(f.cost_credit, 0) : (t ? t.credit : 0);
      perLevel.battle_data = manualCosts.has("cost_battle") && f.cost_battle ? C.num(f.cost_battle, 0) : (t ? t.battle_data : 0);
      perLevel.core_dust = manualCosts.has("cost_dust") && f.cost_dust ? C.num(f.cost_dust, 0) : (t ? t.core_dust : 0);
      // 手填仅覆盖当前等级所在档位（[档起点, 下一档起点)）；跨入更高档仍按内置档位表逐级递增，与游戏阶梯判定一致
      var at = tierValueAt(COST_TIERS, currentLevel);
      if (at) {
        perLevel.overrideStart = at.level;
        perLevel.overrideEnd = Infinity;
        for (var oi = 0; oi < COST_TIERS.length; oi++) {
          if (COST_TIERS[oi].level > currentLevel) { perLevel.overrideEnd = COST_TIERS[oi].level; break; }
        }
      }
    }
    var upgradeCost = {
      per_level: perLevel,
      range_start: null, range_end: null, range_total: null,
      tiers: COST_TIERS,
    };
    var fixed = {};
    Object.keys(DEFAULT_FIXED).forEach(function (label) {
      var m = f.fixed[label] || {};
      fixed[label] = {};
      [24, 12, 8, 4, 2, 1].forEach(function (h) { fixed[label][h] = parseInt(m[h] || 0, 10); });
    });
    var selectable = BOX_DEFS.map(function (def) {
      return { name: def.name, quantity: parseInt(f[def.id] || 0, 10), options: def.options };
    });
    var openDate = f.future_open ? new Date(f.future_open + "T00:00:00") : null;
    /* 等级边界：见 core.js clampLevel（200~1401）。越界值回写输入框，用户能看见被纠正。
       R108 重构后 buildSnapshot 由 calculate() 传入 currentLevel，故在此收敛入参。 */
    currentLevel = C.clampLevel(currentLevel, 474);
    if (String(currentLevel) !== String(f.current).trim()) setVal("f_current", currentLevel);

    var snap = {
      recorded_at: f.recorded ? new Date(f.recorded + "T00:00:00") : new Date(),
      current_sync_level: currentLevel,
      target_sync_level: C.clampLevel(f.target, 481),
      alternate_target_level: C.clampLevel(f.alternate, 501),
      base_level: parseInt(f.base, 10) || 483,
      income_per_hour: income,
      future_base_level: futureBase || (parseInt(f.future_base, 10) || null),
      future_income_per_hour: futureIncome,
      main_story_open_at: openDate,
      bare_resources: { credit: C.num(f.bare_credit, 0), battle_data: C.num(f.bare_battle, 0), core_dust: C.num(f.bare_dust, 0) },
      simulation_room: f.simulation_room, box_policy: f.box_policy,
      daily_wipeout_count: parseInt(f.wipeouts, 10) || 0,
      wipeout_hours_each: parseFloat(f.wipeout_hours) || 0,
      completed_wipeouts_today: parseInt(f.completed, 10) || 0,
      daily_full: f.daily_full !== "否",
      extra_daily: extra,
      fixed_boxes: fixed,
      selectable_boxes: selectable,
      challenger_pref: f.challenger_pref || "auto",   // 挑战者箱二选一口径，随快照下传
      upgrade_cost: upgradeCost,
      stage_clear_resources: stage,
      // 活动收益（按日期计入；空数组 = 不开启本功能，行为与改动前一致）
      activities: (f.activities || []).map(function (a) {
        return { template: a.template, start_date: a.start_date, end_date: a.end_date || null };
      }),
      // 月卡（默认否）：等待期内每日 1 个「30 天成长补给箱」并入开放日箱量
      monthly_card: f.monthly_card === "是",
      // 每种箱子各保留 1 个不开：仅影响计算（由 calculate() 生成保留后的快照），表单仍显示原始库存
      keep_one_box: f.keep_one_box === "是",
    };
    if (f.target && Number(f.target) !== snap.target_sync_level) setVal("f_target", snap.target_sync_level);
    if (f.alternate && Number(f.alternate) !== snap.alternate_target_level) setVal("f_alternate", snap.alternate_target_level);
    return snap;
  }

  /* 「每种箱保留 1 个」的实现已移到 js/scenarios.js（S.applyKeepOneBox），以便 node 侧可直接测试 */

  /* ---------- 结果渲染 ---------- */
  function el(tag, html, cls) {
    var d = document.createElement(tag);
    if (html !== undefined) d.innerHTML = html;
    if (cls) d.className = cls;
    return d;
  }
  /* 是否跑在移动版外壳里（mobile.html 的 <body class="m-body">）
     仅用于「同一份数据、两种呈现形态」：桌面站 index.html 的 body 无该类，
     因此窄屏打开桌面页时行为与样式完全不变。 */
  function isMobileShell() {
    return !!(document.body && document.body.classList && document.body.classList.contains("m-body"));
  }
  function table(headers, rows) {
    var t = el("table", "", "data");
    var thead = "<tr>" + headers.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";
    var body = rows.map(function (r) {
      return "<tr>" + r.map(function (c) {
        // 超长文本（备注/说明/分配明细等）加 .wrap：移动端限宽换行，其余列不换行撑宽后横滑
        var w = (typeof c === "string" && c.length > 18) ? ' class="wrap"' : "";
        return "<td" + w + ">" + c + "</td>";
      }).join("") + "</tr>";
    }).join("");
    t.innerHTML = thead + body;
    // 包一层滚动容器：手机端表格超出屏幕宽度时可左右滑动
    var wrap = el("div", "", "tbl-scroll");
    wrap.appendChild(t);
    return wrap;
  }

  /* 结果表格可滑动标记：内容溢出时加 .scrollable（触发右缘渐隐提示） */
  function markScrollableTables() {
    var list = document.querySelectorAll(".tbl-scroll");
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      s.classList.toggle("scrollable", s.scrollWidth > s.clientWidth + 2);
    }
  }

  /* 以凌晨4点为日界的自然日差 */
  function daysAnchor(dataDate, targetDate) {
    var s = new Date(dataDate.getFullYear(), dataDate.getMonth(), dataDate.getDate(), 4, 0, 0);
    var e = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 4, 0, 0);
    return Math.floor((e - s) / 86400000);
  }

  /* 某目标对应的"自然增长"天数（三方案第 3 行） */
  function naturalDaysOf(result, tgt) {
    var s = (result.scenario_f_target && result.scenario_f_target.target === tgt) ? result.scenario_f_target
          : (result.scenario_f_alt && result.scenario_f_alt.target === tgt) ? result.scenario_f_alt : null;
    if (!s || !s.rows || !s.rows[2]) return null;
    var d = s.rows[2].days;
    return (typeof d === "number" && isFinite(d)) ? d : null;
  }
  // naturalDaysOf 当前未在渲染中使用（达成判断改为「全箱梭哈也无法达成」口径）；保留供后续扩展

  /* 可达性、固定箱数量和自选箱分配都以同一份最终方案为准。 */
  function planByLevels(result, snap, tgt, future) {
    var mode = future ? "future" : "now";
    var target = S.planForTarget(snap, tgt, mode);
    var maxLv = future ? result.future_main_story.result.level : result.selectable.level;
    // 不可达时，目标方案只用来展示缺口；可执行的明细取最高可达等级的方案。
    var best = !target.feasible && maxLv > snap.current_sync_level && maxLv < tgt
      ? S.planForTarget(snap, maxLv, mode) : null;
    return { target: target, best: best && best.feasible ? best : null, maxLv: maxLv };
  }

  /* 智能配平后的资源缺口（只有目标不可达时才展示）
     口径与旧「三资源配平诊断」的区别：
       - 旧口径：把**全部自选箱都给同一项**，衡量「单项资源上限」→ 三项会同时报缺，纯乐观上限；
       - 新口径：直接读取求解器在**目标等级**下的最终分配，
         给出「目标累计消耗 / 智能配平可用 / 缺口 / 折合 1H 箱」——按本次分配计算，不保证等待时间最短。
     可达时这张表全是 0，属噪音，故不再渲染（2026-11-20 用户要求移除）。 */
  function gapTable(plan) {
    var need = (plan && plan.needed) || {};
    var sh = (plan && plan.remaining_shortage) || {};
    var rows = C.RESOURCES.map(function (r) {
      var n = need[r] || 0;
      var miss = sh[r] || 0;
      var avail = Math.max(0, n - miss);
      var cnt = plan.extra_hour_boxes && plan.extra_hour_boxes[r];
      return [
        C.RESOURCE_LABELS[r],
        fmtNum(n),
        fmtNum(avail),
        miss > 1e-6 ? ("<b>" + fmtNum(miss) + "</b>") : "够",
        cnt > 0 ? ("还缺 <b>" + fmtInt(cnt) + "</b> 个 1H 箱") : "—"
      ];
    });
    return table(["资源", "目标累计消耗", "智能配平可用", "缺口", "需补"], rows);
  }

  function renderResult(result, snap) {
    var box = $("tabResult"); box.innerHTML = "";
    var resLabels = { credit: "信用点", battle_data: "战斗数据辑", core_dust: "红球" };
    var recDate = new Date(snap.recorded_at.getTime());

    // 1. 整体等级概览
    var cards = el("div", "", "cards");
    function card(num, lbl, warn) {
      return el("div", "<div class='num'>" + num + "</div><div class='lbl'>" + lbl + "</div>", "card" + (warn ? " warn" : ""));
    }
    cards.appendChild(card("同步器 " + snap.current_sync_level, "当前同步器等级"));
    cards.appendChild(card("同步器 " + result.fixed.level, "仅使用固定小时箱"));
    cards.appendChild(card("同步器 " + result.selectable.level, "全箱梭哈"));
    cards.appendChild(card(fmtDays(result.no_box.days) + " 天", "自然升级（不开箱）", true));
    box.appendChild(cards);
    var capLines = [
      "① 当前同步器等级：当前等级（" + snap.current_sync_level + "）；仅用现有资源（不含新主线推图收益·不开箱）还可升到 " + result.bare.level + "。",
      "② 仅使用固定小时箱：只开固定小时箱能达到的等级（已计入成长套组）；",
      "③ 全箱梭哈：把现有箱子纳入方案，按需开箱能达到的最高等级；",
      "④ 自然升级（不开箱）：完全不开箱，" + fmtDays(result.no_box.days) + " 天到目标 " + result.no_box.target + "。",
    ];
    var es = result.event_summary;
    if (es && es.available) {
      capLines.push("⑤ 活动收益（" + es.days + " 天）：以上「现状」①②③ 均不含活动收益（活动从数据日期次日起到账）；活动已在「开放日/等待期」口径中计入，详见「补充信息 → 活动收益」。");
    }
    box.appendChild(el("div", capLines.join("<br>"), "cards-caption"));

    // 2. 省流版结论（全箱梭哈口径）
    box.appendChild(renderSummary(result, snap));
    Mission.offer(box,snap,S.planForTarget(snap,result.selectable.level,"now"),result.selectable.level);

    // 3. 达成目标方案（按目标，样式参考省流版，独立区块）
    box.appendChild(renderTargetPlans(result, snap));
  }

  /* ---------- 达成目标方案：目标同步器等级 / 后续追求目标等级 ----------
     2026-11-20 重构：
       - 删掉「口径：…」那段（用户："无意义，移除"）
       - 删掉「三资源配平诊断」（可达时全是 0，属噪音）
       - 目标不可达才给「智能配平后的资源缺口」表
       - 直接给方案：三类箱用上了哪类就展示哪类（固定箱明细 + 自选箱卡片，挑战者的资源选择在卡片里） */
  function renderTargetPlans(result, snap) {
    var wrap = el("div", "", "target-card");
    var tgtTitle = el("div", "达成目标方案", "target-title");
    wrap.appendChild(tgtTitle);
    boxOrderInfo(tgtTitle, wrap, "开箱明细说明（达成目标）");
    var targets = [
      { lv: snap.target_sync_level, name: "目标同步器等级" },
      { lv: snap.alternate_target_level, name: "后续追求目标等级" }
    ];
    var futureAvail = result.future_main_story.available;
    var futDate = result.future_main_story.open_at ? localDateStr(result.future_main_story.open_at) : "";

    function pushDetail(b, plan) {
      var hasFixed = Object.keys(plan.fixed_used || {}).length > 0;
      var hasSelectable = (plan.selectable || []).some(function (x) { return x.used > 0; });
      if (!hasFixed && !hasSelectable) b.appendChild(el("div", "无需开箱（资源已足够）", "sb-text"));
      if (hasFixed) b.appendChild(fixedPlanTable(plan.fixed_used));
      if (hasSelectable) b.appendChild(selectableBoxTable(plan.selectable));
    }
    function pushGap(b, p, label) {
      b.appendChild(el("div", "智能配平后的资源缺口（按本方案补箱）", "sb-plan"));
      b.appendChild(gapTable(p.target));
      if (p.best) {
        b.appendChild(el("div", label + "最高等级开箱方案（同步器 " + p.maxLv + " 级）", "sb-big"));
        pushDetail(b, p.best);
      }
    }

    targets.forEach(function (t, ti) {
      /* tone-0 / tone-1 交替：两个目标各成一个色块，避免连成一片 */
      var b = el("div", "", "summary-block tone-" + (ti % 2));
      var np = planByLevels(result, snap, t.lv, false);
      var nowOk = np.target.feasible;

      var head = el("div", t.name + " " + t.lv, "sb-head");
      var mark = el("span", nowOk ? "✓" : "×", "sb-mark " + (nowOk ? "ok" : "no"));
      mark.title = nowOk ? "现状可达 · 立即可达（今天）" : "现状不可达";
      head.appendChild(mark);
      b.appendChild(head);

      /* ① 现状可达：直接给方案，不摆诊断 */
      if (nowOk) {
        pushDetail(b, np.target);
        window.Mission?.offer(b,snap,np.target,t.lv);
        wrap.appendChild(b);
        return;
      }

      /* ② 现状不可达：先报上限与缺口，再给「现有箱量能到哪」的方案 */
      b.appendChild(el("div", np.maxLv < t.lv
        ? "现状不可达：全箱梭哈上限 <b>同步器 " + np.maxLv + "</b> 级，距目标还差 " + (t.lv - np.maxLv) + " 级。"
        : "现状不可达：请看下方资源缺口。", "sb-text"));
      if (S.earliestTarget) {
        var fast = el("details", "", "sb-plan");
        fast.appendChild(el("summary", "最快达标 · 查看等待时间和开箱方案", "btn"));
        fast.addEventListener("toggle", function () {
          if (!fast.open || fast.children.length > 1) return;
          var first = S.earliestTarget(snap, t.lv);
          fast.appendChild(el("div", "按当前基地连续产出和模拟室设置估算，达标时开箱。不含歼灭、其他活动、月卡与推图收益。", "sb-text"));
          if (!first) {
            fast.appendChild(el("div", "当前时产和库存无法达标，请检查各项时产。", "sb-text"));
            return;
          }
          var sec = first.seconds;
          var duration = [Math.floor(sec / 86400) + "天", Math.floor(sec / 3600) % 24 + "小时",
            Math.floor(sec / 60) % 60 + "分", sec % 60 + "秒"].filter(function (v) { return v[0] !== "0"; });
          fast.appendChild(el("div", "预计等待 <b>" + (duration.join("") || "0秒") + "</b>，届时使用 " + first.plan.boxes_used + " 个自选箱", "sb-big"));
          if (first.simulation_boxes) fast.appendChild(el("div", "等待期间新增模拟室战斗数据辑盒（1H） " + fmtInt(first.simulation_boxes) + " 个，已计入下方可用库存。", "sb-text"));
          pushDetail(fast, first.plan);
        });
        b.appendChild(fast);
      }
      pushGap(b, np, "现状");

      /* ③ 再谈开放日口径 */
      if (futureAvail) {
        var fp = planByLevels(result, snap, t.lv, true);
        if (fp.target.feasible) {
          b.appendChild(el("div", "开放日（" + futDate + "）可达", "sb-big"));
          pushDetail(b, fp.target);
        } else {
          b.appendChild(el("div", "开放日（" + futDate + "）也不可达：" + (fp.maxLv < t.lv
            ? "上限 <b>同步器 " + fp.maxLv + "</b> 级。" : "请看下方资源缺口。"), "sb-text"));
          pushGap(b, fp, "开放日");
        }
      }
      wrap.appendChild(b);
    });
    return wrap;
  }

  /* ---------- 收益明细：分区卡片 ----------
     2026-11-20：原来是一串 h3.sec 平铺，和「总览」的两张卡完全不是一个视觉层级。
     现改为每块一张 .extra-card（与 .target-card 同款蓝系），长口径一律收进 i 信息窗。 */
  function extraCard(box, title, infoHtml, infoTitle) {
    var card = el("div", "", "extra-card");
    var head = el("div", title, "extra-title");
    card.appendChild(head);
    if (infoHtml) infoPop(head, card, infoTitle || "口径说明", infoHtml);
    box.appendChild(card);
    return card;
  }

  /* ---------- 活动收益（只展示收益表单，日期与计入规则收进信息窗） ---------- */
  function renderEventSection(box, result, snap) {
    var es = result.event_summary;
    if (!es || (!es.meta || !es.meta.length)) return;

    if (!es.available) {
      var msgs = es.meta.filter(function (m) { return !m.error; }).map(function (m) {
        return "「" + esc(m.label || m.template) + "」" + esc(m.start || "-") + " ~ " + esc(m.end || "-") +
               "：<b>已结束或未到计入区间，贡献 0</b>（该活动已到手的奖励已包含在你填写的箱量中）";
      });
      var c0 = extraCard(box, "活动收益", msgs.join("<br>"), "活动计入规则");
      c0.appendChild(el("p", "当前没有可计入的活动收益。", "caption"));
      showActivityErrors(c0, es.meta);
      return;
    }

    /* 信息窗：活动清单 + 计入区间 + 与开放日关系 + 商店/任务规则（原来 4 段 caption 全堆在卡里） */
    var info = [];
    var rows = es.meta.map(function (m) {
      var st = m.error ? ("⚠ " + m.error)
             : (m.active ? ("计入 " + m.inject_days + " 天") : "贡献 0（已结束/未开始）");
      return [m.label || m.template, (m.start || "-") + " ~ " + (m.end || "-"),
              m.active ? (m.inject_start + " ~ " + m.inject_end) : "-",
              String(m.inject_days || 0), st];
    });
    info.push(table(["活动模板", "活动窗口", "实际计入区间", "计入天数", "状态"], rows));
    info.push("<p><b>计入区间</b> = [max(活动开始日, 数据日期+1), 活动结束日]。"
      + "你填写的箱量与资源是「截至数据日期的当前持仓」，<b>已包含数据日期当天及以前领到的活动奖励</b>，"
      + "故活动收益一律从<b>数据日期次日起算</b>，避免重复计入；已结束的活动贡献恒为 0。</p>");
    if (es.future_open) {
      var seg = [];
      if (es.days_before_open) seg.push("开放日前到账 <b>" + es.days_before_open + " 天</b>（计入等待期自然积累，抬高开放日快照）");
      if (es.days_after_open) seg.push("开放日后到账 <b>" + es.days_after_open + " 天</b>（计入开放日后的未来收益）");
      info.push("<p>与「预计新主线开放日（" + es.future_open + "）」的关系：" + (seg.length ? seg.join("；") : "无交集") + "。</p>");
    }
    info.push("<p>小型及未标地图的大活动按每关加成 50 代币估算，标地图的模板仅计基础掉落。商店按既有兑换节点自动兑换（Hard 开放日清一轮固定物资；活动结束前把剩余代币一次性兑成信用点）；"
      + "每日任务与签到奖励按模板规则逐日/定时到账。活动「一天」= 一次凌晨 04:00 服务器重置。</p>");

    var card = extraCard(box, "活动收益（" + es.days + " 天）", info, "活动计入规则与明细");
    showActivityErrors(card, es.meta);

    /* 只留收益表单：本表单持仓 / 活动计入 / 合计 */
    var t = es.totals;
    var outRows = C.RESOURCES.map(function (r) {
      var base = snap.bare_resources[r] || 0, add = (t.res && t.res[r]) || 0;
      return [C.RESOURCE_LABELS[r], fmtNum(base), fmtNum(add), fmtNum(base + add)];
    });
    Object.keys(DEFAULT_FIXED).forEach(function (lab) {
      var base = 0;
      Object.keys(snap.fixed_boxes[lab] || {}).forEach(function (h) { base += snap.fixed_boxes[lab][h] || 0; });
      var add = 0;
      Object.keys((t.fixed && t.fixed[lab]) || {}).forEach(function (h) { add += t.fixed[lab][h]; });
      outRows.push([lab, String(base), String(add), String(base + add)]);
    });
    (snap.selectable_boxes || []).forEach(function (b) {
      var add = (t.selectable && t.selectable[b.name]) || 0;
      if (b.quantity || add) outRows.push([b.name, String(b.quantity), String(add), String(b.quantity + add)]);
    });
    card.appendChild(table(["资源 / 箱", "本表单持仓", "活动计入", "合计"], outRows));
    card.appendChild(el("p", "折合等级增量：" + es.without_event_level + " → <b>" + es.with_event_level +
      "（+" + es.level_gain + " 级）</b>", "caption"));
  }

  /* ---------- 收益明细：自然升级 / 单资源上限 / 两类折算 ---------- */
  function renderExtra(result, snap) {
    var box = $("tabExtra"); box.innerHTML = "";

    // 0. 活动收益（有活动时才出现）
    renderEventSection(box, result, snap);

    if (snap.simulation_room && snap.simulation_room !== "off") {
      var isCN = snap.simulation_room === "cn";
      var room = extraCard(box, "每日奖励 · 模拟室扫荡", "扫完 5-C 的累计奖励。按箱入库，开箱时按对应基地收益折算，不计入不开箱的自然升级。");
      var future = result.future_main_story.projected_snapshot;
      var roomRows = [["数据日次日", S.simulationCount(snap, 1)], ["未来 7 天", S.simulationCount(snap, 7)]];
      if (future) roomRows.push(["至新主线开放日", future.simulation_boxes || 0]);
      room.appendChild(table(["领取区间", "战斗数据辑盒（1H）"], roomRows));
      room.appendChild(el("p", isCN ? "国服普通日 18 盒，周末及 2026/12/30 至 2027/01/05 每天 36 盒，重叠只算一次。" : "每天 18 盒，不计双倍。", "caption"));
    }

    // 1. 自然升级到 N（不开箱）
    var nb = result.no_box;
    var c1 = extraCard(box, "自然升级到 " + nb.target + " 级（不开箱）",
      "完全不开箱，只靠每小时收益自然积累到目标等级。<br>"
      + "「瓶颈资源」= 三项里最晚满足的那一项，决定整体到账日期；其余两项会提前满足，富余留在账上。");
    var nbRows = C.RESOURCES.map(function (r) {
      return [C.RESOURCE_LABELS[r], fmtNum(nb.required[r]), fmtNum(snap.bare_resources[r]),
              fmtNum(nb.shortage[r]), fmtNum(nb.daily_income[r]), fmtDays(nb.days_by_resource[r]),
              r === nb.bottleneck ? "✅ 瓶颈" : ""];
    });
    c1.appendChild(table(["资源", "总需求", "现有余额", "缺口", "每日收益", "需要天数", "是否瓶颈"], nbRows));
    c1.appendChild(el("p", "瓶颈：" + C.RESOURCE_LABELS[nb.bottleneck] + "；预计到账：" + nb.estimated_at, "caption"));

    // 2. 各类资源可达到的最大等级（单资源口径）
    var c2 = extraCard(box, "各类资源可达到的最大等级",
      "本表是单资源上限，不是实际开箱方案。<br>"
      + "本表<b>只按单一资源</b>分别计算能升到的等级（假设全部资源与箱子都只服务这一项），用于判断哪项是短板；"
      + "真实可升等级见「总览」。<br>"
      + "<b>开启前</b>不含新主线推图收益（那是一次性资源）；<b>开启后</b>含开放日收益 + 等待期自然积累。");
    var hasFuturePR = result.per_resource.future_bare && result.per_resource.future_fixed && result.per_resource.future_selectable;
    var prRows = C.RESOURCES.map(function (r) {
      var before = result.per_resource.selectable[r];
      var after = hasFuturePR ? result.per_resource.future_selectable[r] : null;
      return [C.RESOURCE_LABELS[r], "同步器 " + before, after !== null ? "同步器 " + after : "—"];
    });
    c2.appendChild(table(["资源", "新主线开启前", "新主线开启后"], prRows));

    // 3. 固定小时箱收益折算
    var c3 = extraCard(box, "固定小时箱收益折算",
      "固定小时箱按<b>开启时</b>的基地收益折算：开主线前用当前收益、开主线后用新基地收益。<br>"
      + "「成长套组」计入此表；挑战者成长宝箱属自选箱，不在此处。<br>"
      + "「差值≈可升等级」是单资源视角的粗略换算。");
    var beforeF = result.fixed.fixed || {};
    var afterF = result.future_main_story.available ? result.future_main_story.result.fixed || {} : null;
    var fixRows = C.RESOURCES.map(function (r) {
      var bv = beforeF[r] || 0, av = afterF ? (afterF[r] || 0) : 0, diff = av - bv;
      var diffLevels = diff > 0 ? C.affordableLevelsSingle({ credit: 0, battle_data: 0, core_dust: 0, [r]: diff }, snap, snap.current_sync_level, r) : 0;
      return [C.RESOURCE_LABELS[r], fmtNum(bv), afterF ? fmtNum(av) : "—", afterF ? fmtNum(diff) : "—",
              diff > 0 ? ("≈" + diffLevels + " 级") : "—"];
    });
    c3.appendChild(table(["资源", "开主线前折算", "开主线后折算", "差值", "差值≈可升等级"], fixRows));

    // 4. 全资源梭哈收益折算
    var c4 = extraCard(box, "全资源梭哈收益折算",
      "全资源 = 现有 + 推图 + 固定小时箱 + 自选箱全部；只比资源获取量，不减升级消耗。<br>"
      + "「差值」= 等新主线再梭哈多获得的资源；「差值≈可升等级」为单资源视角的粗略换算。");
    if (result.future_main_story.available) {
      var futIncome2 = snap.future_income_per_hour || snap.income_per_hour;
      var futSnap2 = result.future_main_story.projected_snapshot
        ? Object.assign({}, result.future_main_story.projected_snapshot)
        : JSON.parse(JSON.stringify(snap));
      futSnap2.bare_resources = result.future_main_story.projected_bare;
      var nowTotal = allInTotal(snap, snap.income_per_hour);
      var futTotal = allInTotal(futSnap2, futIncome2);
      var cmpRows = C.RESOURCES.map(function (r) {
        var nv = nowTotal[r] || 0, fv = futTotal[r] || 0, diff = fv - nv;
        var diffLevels = diff > 0 ? C.affordableLevelsSingle({ credit: 0, battle_data: 0, core_dust: 0, [r]: diff }, snap, snap.current_sync_level, r) : 0;
        return [C.RESOURCE_LABELS[r], fmtNum(nv), fmtNum(fv), diff !== 0 ? ((diff > 0 ? "+" : "") + fmtNum(diff)) : "—",
                diff > 0 ? ("≈" + diffLevels + " 级") : "—"];
      });
      c4.appendChild(table(["资源", "开主线前", "开主线后", "差值", "差值≈可升等级"], cmpRows));
      var levelDiff = result.future_main_story.result.level - result.selectable.level;
      var bgExtra = result.future_main_story.box_gain_vs_now || 0;
      var gsE = levelGainSplit(result);
      var wvE = (gsE.waitLv !== null) ? Math.min(gsE.waitLv, Math.max(0, levelDiff)) : Math.max(0, levelDiff - bgExtra);
      var ovE = Math.max(0, levelDiff - wvE - bgExtra);
      c4.appendChild(el("p", "立即梭哈 <b>" + result.selectable.level + "</b> 级 → 开放日（" +
        localDateStr(result.future_main_story.open_at) + "）梭哈 <b>" + result.future_main_story.result.level +
        "</b> 级（+" + levelDiff + " = 等待期到账 +" + wvE + " + 开箱 +" + ovE + "；箱子按新收益折算另 +" + bgExtra + "）", "caption"));
      var hasFutIncome2 = (futIncome2.credit || 0) > 0 || (futIncome2.battle_data || 0) > 0 || (futIncome2.core_dust || 0) > 0;
      if (!hasFutIncome2) c4.appendChild(el("p", "⚠ 未填写「预计新收益」，开主线后按当前收益估算。", "caption"));
    } else {
      c4.appendChild(el("p", result.future_main_story.reason + "；可在「预计新主线进度」中填写后重新计算。", "caption"));
    }
  }

  /* 全资源总量：现有 + 推图 + 固定小时箱 + 自选箱全值（参考固定箱折算：只比资源获取量，不减升级消耗） */
  function allInTotal(snap, income) {
    var res = C.addRes(snap.bare_resources, snap.stage_clear_resources || {});
    res = C.addRes(res, B.fixedBoxResources(snap, income));
    C.RESOURCES.forEach(function (r) {
      var best = 0;
      (snap.selectable_boxes || []).forEach(function (b) {
        if (!b.options || !b.options.length) return;
        var bv = 0;
        b.options.forEach(function (opt) {
          var v = (opt.rewards && opt.rewards[r]) || 0;
          bv = Math.max(bv, opt.mode === "units" ? v : v * (income[r] || 0));
        });
        best += bv * b.quantity;
      });
      res[r] += best;
    });
    return res;
  }

  /* 自选箱分配（无标题；供达成目标方案与省流卡复用，格式统一）
     planArr = 开箱方案条目数组（含 name/used/keep/choices） */
  function selectableBoxTable(planArr, note) {
    note = note || "无需开箱（现有资源 + 固定小时箱已满足目标）";
    var hasUsed = (planArr || []).some(function (p) { return p.used > 0; });
    if (!planArr || !planArr.length || !hasUsed) return el("p", note, "caption");
    // PC 与移动版统一走卡片：5 列表格在 400px（桌面结果栏）与 314px（竖屏）里都要横滑、
    // 且「分配明细」「备注」被截断；卡片竖排零横滑、长文本不截断
    return selectableBoxCards(planArr);
  }

  /* 资源名着色：战斗数据辑深蓝 / 芯尘深红 / 信用点深橘黄（只在箱子卡片里用） */
  function colorRes(txt) {
    return String(txt == null ? "" : txt)
      .replace(/战斗数据辑/g, '<span class="res-battle">战斗数据辑</span>')
      .replace(/芯尘/g, '<span class="res-dust">芯尘</span>')
      .replace(/信用点/g, '<span class="res-credit">信用点</span>');
  }

  /* 分配表卡片：一箱一张（数值 + 明细 + 备注竖排） */
  function selectableBoxCards(planArr) {
    var box = el("div", "", "box-cards");
    (planArr || []).forEach(function (p) {
      var isChal = p.name.indexOf("挑战者") >= 0;
      var picks = Object.keys(p.choices || {}).filter(function (k) { return p.choices[k]; });
      var card = el("div", "", "box-card");
      var nameEl = el("div", p.name, "bc-name");
      card.appendChild(nameEl);
      card.appendChild(el("div",
        "<span>使用 <b>" + p.used + "</b></span><span>保留 <b>" + p.keep + "</b></span>", "bc-nums"));

      if (isChal) {
        var pref = (state.lastSnapshot && state.lastSnapshot.challenger_pref) || "auto";
        var prefTxt = pref === "battle" ? "战斗数据辑优先" : (pref === "dust" ? "芯尘优先" : "自动择优");
        var choiceText = picks.length > 1 ? picks.map(function (k) { return k + " x" + p.choices[k]; }).join("、") : picks[0];
        card.appendChild(el("div",
          "资源选择：" + colorRes(choiceText || "—") + "（" + prefTxt + "）", "bc-pick"));
        infoPop(nameEl, card, "挑战者成长宝箱",
          "固定数值奖励，不受基地等级影响。<br>" +
          "优先项可在「自选箱数量」里切换（自动择优 / 战斗数据辑优先 / 芯尘优先）。");
      } else {
        var detail = picks.map(function (k) { return k + " x" + p.choices[k]; }).join("、") || "无需开启";
        card.appendChild(el("div", colorRes(detail), "bc-detail"));
      }
      box.appendChild(card);
    });
    return box;
  }

  /* 固定小时箱按需开启明细：与「固定小时箱数量」输入表【同形状】的 6 时长矩阵
     （行 = 箱类按输入表顺序、列 = 24h…1h、格 = 开启数量；0 记作 —）
     此前是 30 行「箱子/时长/数量」三列表，一屏放不下且无法和输入值对照 */
  var FIXED_BOX_ORDER = ["芯尘盒", "战斗数据辑盒", "信用点盒", "成长套组"];
  var FIXED_BOX_ICON = {
    "芯尘盒": "box_core_dust.webp", "战斗数据辑盒": "box_battle.webp",
    "信用点盒": "box_credit.webp", "成长套组": "box_growth.webp"
  };
  var FIXED_BOX_HOURS = [24, 12, 8, 4, 2, 1];
  /* ===== 活动收益预览：2026-11-15 从 bc4d8a8 恢复（23a23c8 曾整块删掉） ===== */
  var EV_DEL_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'
    + '<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" stroke-linecap="round"/></svg>';
  /* 资源图标文件名（与 assets/res_*.webp 对应） */
  var RES_ICON_FILE = { credit: "res_credit.webp", battle_data: "res_battle.webp", core_dust: "res_dust.webp" };
  function resIconDir() {
    var img = document.querySelector(".res-icon");
    var src = img ? (img.getAttribute("src") || "") : "";
    return src ? src.replace(/[^/]*$/, "") : "";
  }
  function resIconHtml(r) {
    var dir = resIconDir(), f = RES_ICON_FILE[r];
    return (dir && f) ? '<img class="res-icon" alt="" src="' + dir + f + '">' : "";
  }
  /* 自选箱图标（与输入区「自选箱数量」同素材：mbox_*） */
  var SELECTABLE_BOX_ICON = {
    "挑战者成长宝箱": "mbox_challenger.webp",
    "方舟官方补给物资Ⅰ": "mbox_ark.webp",
    "30天成长补给箱": "mbox_30d.webp"
  };
  function boxIconHtml(name) {
    var dir = fixedIconDir();
    if (!dir) return "";
    var f = SELECTABLE_BOX_ICON[name] || FIXED_BOX_ICON[name];
    if (!f) return "";
    if (name === "30天成长补给箱" && dir.indexOf("/m/") < 0) f = f.replace(/\.webp$/, ".jpg");
    return '<img class="box-icon" alt="" src="' + dir + f + '">';
  }
  function simpleTable(headers, rows, cls) {
    var head = "<tr>" + headers.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";
    var body = rows.map(function (r) {
      return "<tr>" + r.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>";
    }).join("");
    return el("table", "<thead>" + head + "</thead><tbody>" + body + "</tbody>", cls || "fixed-table plan");
  }
  function daysBetweenISO(a, b) {
    var da = new Date(String(a) + "T00:00:00Z").getTime();
    var db = new Date(String(b) + "T00:00:00Z").getTime();
    if (isNaN(da) || isNaN(db)) return null;
    return Math.round((da - db) / 86400000);
  }
  /* 状态徽章：文案与颜色都在这里定，活动名称渲染不改 .ev-status。
     颜色按「离结束还有多久」分档：> 7 天绿、1~7 天黄、最后一天红；
     未开始的按「离开始还有多久」：≤ 7 天写「即将上线」（蓝），更远写「未开始」（灰）。 */
  function refreshActivityStatus(sched) {
    var wrap = $("eventRows");
    if (!wrap) return;
    var rows = wrap.querySelectorAll(".event-row");
    var today = todayLocal();
    var byIdx = {};
    ((sched && sched.meta) || []).forEach(function (m) {
      if (m && m.index !== undefined) byIdx[m.index] = m;
    });
    var actIdx = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var tpl = row.querySelector(".ev-template"), startInput = row.querySelector(".ev-start");
      // schedule 的下标只数完整活动；留空的表单行不应错领下一条活动的状态与报错。
      var m = tpl && tpl.value && startInput && startInput.value ? byIdx[actIdx++] : null;
      var st = row.querySelector(".ev-status");
      if (!st) continue;
      var reversed = m && m.error_code === "EVENT_DATE_ORDER";
      var endInput = rows[i].querySelector(".ev-end");
      if (endInput) {
        if (reversed) endInput.setAttribute("aria-invalid", "true");
        else endInput.removeAttribute("aria-invalid");
      }
      var cls = "", txt = "—";
      if (!m) { txt = "—"; }
      else if (m.error) { cls = "danger"; txt = reversed ? "结束日早于开始日" : "⚠ 数据异常"; }
      else if (today < m.start) {
        // 「即将上线」= 距开始 ≤ 7 天；再远只写「未开始」
        var togo = daysBetweenISO(m.start, today);
        if (togo !== null && togo <= 7) { cls = "soon"; txt = "即将上线"; }
        else { txt = "未开始"; }
      }
      else if (today > m.end) { cls = "done"; txt = "已结束"; }
      else {
        // 剩余天数按时间长短渐变：> 7 天绿，1~7 天黄，最后一天红
        var n = daysBetweenISO(m.end, today);
        if (n === null) { cls = "on"; txt = "进行中"; }
        else if (n <= 0) { cls = "danger"; txt = "今天最后一天"; }
        else if (n <= 7) { cls = "warn"; txt = "剩余 " + n + " 天"; }
        else { cls = "on"; txt = "剩余 " + n + " 天"; }
      }
      st.className = "ev-status" + (cls ? " " + cls : "");
      st.textContent = txt;
      st.title = !m ? "" : (m.error ? ("活动数据异常：" + m.error) :
        ("活动 " + m.start + " ~ " + m.end + "（按今天 " + today + " 算剩余）；"
          + "本次计入 " + (m.inject_days || 0) + " 天"
          + (m.active ? "（" + m.inject_start + " ~ " + m.inject_end + "）" : "")
          + (m.end_override ? "；结束日已按官方公告覆盖" : "")));
    }
  }
  function renderEventTotals(box, sched) {
    box.innerHTML = "";
    var t = sched.totals || {};
    var n = sched.dates.length;
    var wrap = el("div", "", "event-preview");
    wrap.appendChild(el("div", "已计入 <b>" + n + "</b> 天（" + sched.dates[0] + " ~ " + sched.dates[n - 1] + "）", "ep-head"));
    var dir = resIconDir();
    var resRows = C.RESOURCES.map(function (r) {
      var f = RES_ICON_FILE[r];
      var icon = (dir && f) ? '<img class="res-icon" alt="" src="' + dir + f + '">' : "";
      return [icon + esc(C.RESOURCE_LABELS[r] || r), fmtNum((t.res && t.res[r]) || 0)];
    });
    wrap.appendChild(simpleTable(["资源", "活动计入"], resRows));
    // 固定小时箱矩阵（行 = 箱类含图标、列 = 24h…1h；0 记作 —），与输入表同表形
    // ⚠ simpleTable 会把每个元素各自包一层 <td>：这里只能给【单元格内容】，
    //    曾经多写一层 <td>…</td> → 浏览器把嵌套 td 提出去，整表右移一列并溢出（2026-10-16 修）
    var frows = FIXED_BOX_ORDER.map(function (nm) {
      var map = (t.fixed && t.fixed[nm]) || {};
      return [boxIconHtml(nm) + esc(nm)].concat(FIXED_BOX_HOURS.map(function (h) {
        var c = map[String(h)] || 0;
        return c > 0 ? "<b>" + c + "</b>" : "—";
      }));
    });
    wrap.appendChild(el("div", "固定小时箱到账（按箱型 × 时长）", "ep-head"));
    wrap.appendChild(simpleTable(["箱子 \\ 小时"].concat(FIXED_BOX_HOURS.map(function (h) { return h + "h"; })), frows));
    // 自选箱清单（含图标）
    var selNames = Object.keys(t.selectable || {}).filter(function (k) { return (t.selectable[k] || 0) > 0; });
    if (selNames.length) {
      var srows = selNames.map(function (k) { return [boxIconHtml(k) + esc(k), String(t.selectable[k])]; });
      wrap.appendChild(el("div", "自选箱到账", "ep-head"));
      wrap.appendChild(simpleTable(["自选箱", "活动计入"], srows));
    }
    wrap.appendChild(el("div", "活动期间的资源与箱子按日计入，并参与开箱顺序与全箱梭哈上限。", "ep-sum"));
    box.appendChild(wrap);
  }

  /* 图标目录跟随页面上输入表实际使用的资源目录（桌面 assets/、移动版 assets/m/） */
  function fixedIconDir() {
    var img = document.querySelector(".fixed-table td:first-child img.box-icon");
    var src = img ? (img.getAttribute("src") || "") : "";
    return src ? src.replace(/[^/]*$/, "") : "";
  }
  function fixedPlanTable(need) {
    var names = FIXED_BOX_ORDER.filter(function (nm) {
      var m = need && need[nm];
      if (!m) return false;
      return FIXED_BOX_HOURS.some(function (h) { return (m[String(h)] || 0) > 0; });
    });
    var total = 0;
    names.forEach(function (nm) {
      FIXED_BOX_HOURS.forEach(function (h) { total += (need[nm][String(h)] || 0); });
    });
    var wrap = el("div", "", "sb-plan");
    if (!total) { wrap.appendChild(el("div", "无需开启固定小时箱（现有资源已足够）。", "sb-text")); return wrap; }
    var dir = fixedIconDir();
    var head = "<tr><th>箱子 \\ 小时</th>" + FIXED_BOX_HOURS.map(function (h) { return "<th>" + h + "h</th>"; }).join("") + "</tr>";
    var body = names.map(function (nm) {
      var map = need[nm] || {};
      var tds = FIXED_BOX_HOURS.map(function (h) {
        var c = map[String(h)] || 0;
        return c > 0 ? '<td class="on">' + c + "</td>" : '<td class="off">—</td>';
      }).join("");
      var icon = (dir && FIXED_BOX_ICON[nm]) ? '<img class="box-icon" alt="" src="' + dir + FIXED_BOX_ICON[nm] + '">' : "";
      return "<tr><td>" + icon + esc(nm) + "</td>" + tds + "</tr>";
    }).join("");
    var t = el("table", "<thead>" + head + "</thead><tbody>" + body + "</tbody>", "fixed-table plan");
    wrap.appendChild(el("div", "固定小时箱按需开启：", "sb-plan"));
    wrap.appendChild(t);
    wrap.appendChild(el("div", "共需开启固定小时箱 <b>" + total + "</b> 个。", "caption"));
    return wrap;
  }

  /* 省流卡内的开箱方案：固定箱一句话 + 自选箱按需分配表格 */
  function planSummary(boxArr) {
    var wrap = el("div", "", "sb-plan");
    var hasUsed = boxArr && boxArr.some(function (p) { return p.used > 0; });
    if (hasUsed) {
      wrap.appendChild(el("div", "开箱方案：固定小时箱全部使用；自选箱按需分配（开够即停）：", "sb-plan"));
      wrap.appendChild(selectableBoxTable(boxArr));
    } else {
      wrap.appendChild(el("div", "开箱方案：固定小时箱全部使用（自选箱无需开启）", "sb-plan"));
    }
    return wrap;
  }

  /* ---------- 省流版结论（置顶摘要卡） ---------- */
  /* 「较现状多升 N 级」的分层拆解（三资源取 min = 瓶颈）：
     裸资源可到 → ＋固定小时箱 → ＋自选箱；再配 box_gain_vs_now（箱子按新收益折算）。
       waitLv     = 裸资源层的抬升 = 「等待期到账资源」（与是否开箱无关）
       fixedDelta/selDelta = 固定小时箱 / 自选箱 在开放日相对现状多出的边际等级（= 开箱贡献）
     任一字段为 null 表示 per_resource 数据不足，调用方自行兜底 */
  function levelGainSplit(result) {
    var pr = (result && result.per_resource) || {};
    function lvMinOf(o) {
      if (!o) return null;
      var v = null;
      C.RESOURCES.forEach(function (r) {
        if (typeof o[r] === "number") v = (v === null ? o[r] : Math.min(v, o[r]));
      });
      return v;
    }
    var out = {
      NB: lvMinOf(pr.bare), NF: lvMinOf(pr.fixed), NS: lvMinOf(pr.selectable),
      FB: lvMinOf(pr.future_bare), FF: lvMinOf(pr.future_fixed), FS: lvMinOf(pr.future_selectable),
      waitLv: null, fixedDelta: null, selDelta: null
    };
    if (out.NB !== null && out.FB !== null) out.waitLv = Math.max(0, out.FB - out.NB);
    if (out.NB !== null && out.NF !== null && out.FB !== null && out.FF !== null) {
      out.fixedDelta = (out.FF - out.FB) - (out.NF - out.NB);
    }
    if (out.NF !== null && out.NS !== null && out.FF !== null && out.FS !== null) {
      out.selDelta = (out.FS - out.FF) - (out.NS - out.NF);
    }
    return out;
  }

  /* ---------- 开箱明细说明 ---------- */
  var BOX_ORDER_HTML = [
    "<b>挑战者成长宝箱</b>：固定数值奖励，不受基地等级影响。每箱二选一，所选资源与数量以方案明细为准。",
    "<b>固定小时箱</b>：按<b>开启时</b>的基地收益折算。明细表按箱型和时长列出应开数量。",
    "<b>其他自选箱</b>：每箱只选一项资源，按明细中的资源和数量开启。",
    "<span class=\"mut\">未列出的箱子无需开启，不必先开完某一类箱子。</span>"
  ].join("<br>");

  /* 在标题后挂一个 i，在宿主卡（需 position:relative）里放浮层；开关由 bindEvents 里的统一委托处理。
     这里是全站唯一的信息窗构造器：开箱顺序、各分区口径、活动计入规则都走它。 */
  function infoPop(titleEl, hostEl, headText, html) {
    if (!titleEl || !hostEl) return;
    var btn = el("button", "i", "v4-info");
    btn.type = "button";
    btn.setAttribute("data-infobtn", "1");
    btn.title = headText || "查看说明";
    btn.setAttribute("aria-label", headText || "查看说明");
    titleEl.appendChild(btn);
    var pop = el("div", "<div class='hd'>" + (headText || "说明") + "</div><div class='ft'></div>", "v4-pop");
    var ft = pop.querySelector(".ft");
    (Array.isArray(html) ? html : [html]).forEach(function (part) {
      if (!part) return;
      if (typeof part === "string") { ft.insertAdjacentHTML("beforeend", part); }
      else { ft.appendChild(part); }
    });
    pop.setAttribute("data-infopop", "1");
    hostEl.appendChild(pop);
  }
  /* 信息窗就近展开：贴着 i 按钮往下弹，下方放不下就翻到上方。
     原先靠 CSS 固定 left:14 / top:32，在宽卡片上弹窗会跑到左上角，离按钮很远。 */
  function placeInfoPop(btn, pop, host) {
    if (!btn || !pop || !host) return;
    var br = btn.getBoundingClientRect(), hr = host.getBoundingClientRect();
    var pw = pop.offsetWidth || 320, ph = pop.offsetHeight || 140;
    pop.style.right = "auto";
    var left = br.left - hr.left;
    var maxL = Math.max(8, host.clientWidth - pw - 8);
    if (pw > host.clientWidth - 16) {
      /* 宿主比弹窗窄（例如结果里的箱子卡片 ~140px）：改用「以按钮为中心 + 夹进视口」，
         否则 clamp 会把 left 压到 8px，弹窗从卡片左边一路向右溢出屏幕。 */
      left = br.left + br.width / 2 - pw / 2 - hr.left;
      var vLeft = hr.left + left;
      if (vLeft < 8) left += 8 - vLeft;
      var vRight = hr.left + left + pw;
      if (vRight > window.innerWidth - 8) left -= vRight - (window.innerWidth - 8);
    } else {
      left = Math.max(8, Math.min(left, maxL));
    }
    pop.style.left = left + "px";
    var below = br.bottom - hr.top + 6;
    var above = br.top - hr.top - ph - 6;
    pop.style.top = (below + ph > window.innerHeight && above > 8) ? above + "px" : below + "px";
  }
  function boxOrderInfo(titleEl, hostEl, headText) {
    infoPop(titleEl, hostEl, headText || "开箱顺序", BOX_ORDER_HTML);
  }

  function renderSummary(result, snap) {
    var wrap = el("div", "", "summary-card");
    var sumTitle = el("div", "即刻飞升（不做规划，直接梭哈）", "summary-title");
    wrap.appendChild(sumTitle);
    boxOrderInfo(sumTitle, wrap, "开箱明细说明（全箱梭哈）");
    var target = snap.target_sync_level;

    // 全箱梭哈口径：现状 / 新主线开放后 的最高等级与配套方案
    var nowLv = result.selectable.level;
    var fut = result.future_main_story;
    var hasFut = !!(fut && fut.available && fut.result);
    var futLv = hasFut ? fut.result.level : null;
    var gs = levelGainSplit(result);

    // Block ① 现状（当前基地 · 直接全箱梭哈）
    var b1 = el("div", "", "summary-block tone-0");
    b1.appendChild(el("div", "① 现状（当前基地等级 · 直接全箱梭哈）", "sb-head"));
    var big1 = "全箱梭哈最高可到 <b>同步器 " + nowLv + "</b>";
    if (nowLv < target) big1 += "（目标 " + target + " 还差 " + Math.max(0, target - nowLv) + " 级）";
    b1.appendChild(el("div", big1, "sb-big"));
    var selPlan1 = (result.selectable && result.selectable.selectable) || null;
    // selPlan1 = 开箱方案对象（.selectable 为逐箱分配数组、.fixed_used 为固定箱按需明细）
    var sellArr = selPlan1 ? (Array.isArray(selPlan1) ? selPlan1 : selPlan1.selectable) : null;
    var sellUsed = sellArr && sellArr.some(function (p) { return p.used > 0; });
    var fixedUsed1 = selPlan1 && !Array.isArray(selPlan1) ? selPlan1.fixed_used : null;
    var hasFixed1 = fixedUsed1 && Object.keys(fixedUsed1).length > 0;
    if (sellUsed || hasFixed1) {
      if (hasFixed1) b1.appendChild(fixedPlanTable(fixedUsed1));
      if (sellUsed) b1.appendChild(selectableBoxTable(sellArr));
    } else {
      b1.appendChild(el("div", "无需开箱（现有资源已足够全箱梭哈）。", "sb-text"));
    }
    wrap.appendChild(b1);

    // Block ② 考虑新主线（开放后按新基地收益全箱梭哈）
    var b2 = el("div", "", "summary-block tone-1");
    b2.appendChild(el("div", "② 考虑新主线（开放后按新基地收益开箱）", "sb-head"));
    if (hasFut) {
      var date = fut.open_at ? localDateStr(fut.open_at) : "";
      var diff = futLv - nowLv;
      var big2 = "开放日（" + date + "）全箱梭哈最高可到 <b>同步器 " + futLv + "</b>";
      if (diff > 0) {
        // 分层拆解：「等待期到账资源」（不开箱也有）与「开箱贡献」分开列，
        // 避免旧的「另有等待期自然积累 N 级」被误读成「这 N 级都不用开箱」
        var boxGain = fut.box_gain_vs_now || 0;
        var wv = (gs.waitLv !== null) ? gs.waitLv : Math.max(0, diff - boxGain);
        var ov = Math.max(0, diff - wv - boxGain);
        big2 += "（较现状多 <b>" + diff + "</b> 级 = 等待期到账资源 <b>+" + wv + "</b> 级 + 开箱 <b>+" + ov + "</b> 级；箱子按新收益折算另 +" + boxGain + " 级）";
      }
      b2.appendChild(el("div", big2, "sb-big"));
      // 与 Block① 对称：取「开放日全箱梭哈到该最高等级」的真实逐箱分配
      //   （此前误用 target_selectable_future —— 那是为「达成目标等级」优化的方案，目标被裸资源+固定箱满足时会是空表）
      var futPlanNode = (fut.result && fut.result.selectable) || null;
      var futPlan = futPlanNode ? (Array.isArray(futPlanNode) ? { selectable: futPlanNode } : futPlanNode) : null;
      var fsell = futPlan ? futPlan.selectable : null;
      var fSellUsed = fsell && fsell.some(function (p) { return p.used > 0; });
      var fFixedUsed = futPlan ? futPlan.fixed_used : null;
      var fHasFixed = fFixedUsed && Object.keys(fFixedUsed).length > 0;
      if (fSellUsed || fHasFixed) {
        if (fHasFixed) b2.appendChild(fixedPlanTable(fFixedUsed));
        if (fSellUsed) b2.appendChild(selectableBoxTable(fsell));
      } else {
        b2.appendChild(el("div", "无需开箱（等待期自然积累已足够全箱梭哈到该等级）。", "sb-text"));
      }
      var fIn = snap.future_income_per_hour || {};
      var hasF = (fIn.credit || 0) > 0 || (fIn.battle_data || 0) > 0 || (fIn.core_dust || 0) > 0;
      if (!hasF) b2.appendChild(el("div", "⚠ 未填写「预计新收益」，新主线口径暂按当前收益估算。", "summary-warn"));
    } else {
      b2.appendChild(el("div", "未填写新主线进度，无法评估该口径；可在「预计新主线进度」中填写后重新计算。", "sb-text"));
    }
    wrap.appendChild(b2);

    wrap.appendChild(el("div",
      "口径：全箱梭哈是现有资源与箱子能达到的最高等级，不代表每种箱子都要开完。按明细开启：「使用」为本方案开启数量，「保留」为不开启的余量。",
      "summary-note"));
    return wrap;
  }

  function renderRaw(result) {
    $("tabRaw").innerHTML = "";
    var bar = el("div", "", "raw-toolbar");
    var exportBtn = el("button", "⬇ 下载原始 JSON", "btn btn-export");
    exportBtn.addEventListener("click", exportResultJson);
    bar.appendChild(exportBtn);
    $("tabRaw").appendChild(bar);
    var pre = el("pre", JSON.stringify(result, null, 2), "raw");
    $("tabRaw").appendChild(pre);
  }

  /* ---------- 计算入口 ---------- */
  function calculate(localOnly) {
    var current = $("f_current");
    var level = Number(val("f_current"));
    if (!Number.isSafeInteger(level) || level < 1) {
      alert("请填写有效的当前同步器等级（正整数）。");
      if (current) {
        current.dispatchEvent(new Event("nikke:invalid-current"));
        current.focus();
      }
      return;
    }
    try {
      var snap = buildSnapshot(level);
      // 「每种箱保留 1 个」：计算用保留后的快照（表单与页面显示仍为原始库存）
      var snapCalc = S.applyKeepOneBox(snap);
      Mission.prepare(snapCalc, BOX_DEFS);
      state.lastSnapshot = snap;
      state.lastResult = S.evaluate(snapCalc);
      $("resultSection").style.display = "";
      renderResult(state.lastResult, snapCalc);
      renderExtra(state.lastResult, snapCalc);
      renderRaw(state.lastResult);
      saveForm();
      if (localOnly !== true) autoSyncAfterCalc();
      else if (localStorage.getItem(LS_KEY) !== JSON.stringify(state.form)) throw Error("保存失败");
      Mission.saved(LS_KEY, calculate, collectForm, manualCosts);
      // 标记可横向滑动的结果表（内容溢出时显示右缘渐隐提示）
      markScrollableTables();
      // 计算结果出现后切到双列布局（结果在右侧）+ hero 与左表单等宽对齐
      $("layout").classList.add("has-result");
      document.body.classList.add("has-result");
      markCalculated();
      // 滚动到结果区（手机小屏下"回到顶部"会让用户看不到结果）
      var rs = $("resultSection");
      rs.scrollIntoView({ behavior: "smooth", block: "start" });
      tip("计算完成");
      rs.dispatchEvent(new Event("nikke:calculated"));
      return true;
    } catch (e) {
      if (localOnly === true) throw e;
      alert("计算失败：" + e.message);
    }
  }

  /* ---------- 导出 ---------- */
  function download(name, content, mime) {
    var blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* ---------- 导出一图流（结果区截图 PNG） ---------- */
  /* 导出 loading 遮罩（纯 CSS 动画，html2canvas 期间主线程繁忙仍能转动） */
  function showExportLoading() {
    var l = $("exportLoading");
    if (!l) {
      l = el("div", "", "export-loading");
      l.id = "exportLoading";
      l.innerHTML = '<div class="export-loading-box"><div class="export-spinner"></div><div class="export-loading-text">正在生成图片，请稍候…</div></div>';
      document.body.appendChild(l);
    }
    l.style.display = "flex";
  }
  function hideExportLoading() {
    var l = $("exportLoading");
    if (l) l.style.display = "none";
  }

  function exportResultJson() {
    if (!state.lastResult) { alert("请先点击「开始计算」生成结果后再导出。"); return; }
    download("NIKKE计算结果_" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(state.lastResult, null, 2), "application/json");
  }

  function exportResultImage() {
    if (!state.lastResult) { alert("请先点击「开始计算」生成结果后再导出。"); return; }
    showExportLoading();   // 先出遮罩：首次导出需现加载 html2canvas（约 200KB，之后走缓存）
    ensureVendor("html2canvas").then(runExportResultImage).catch(function () {
      hideExportLoading();
      alert("图片导出组件加载失败，请检查网络后重试。");
    });
  }

  function runExportResultImage() {
    var rs = $("resultSection");
    // 固定导出画布宽度：手机窄屏导出时按桌面宽度排版，避免多列文本被压缩显示不齐
    var EXPORT_W = 1080;
    // 仅导出「计算结果」内容：只展开 tabResult，补充信息 / 原始 JSON 不纳入
    // 注意：必须显式 display:"block"（空字符串会被 .tab-panel{display:none} 类规则重新隐藏，导致内容截不到）
    var panels = document.querySelectorAll(".tab-panel");
    var prev = [];
    panels.forEach(function (p) {
      prev.push(p.style.display);
      p.style.display = (p.id === "tabResult") ? "block" : "none";
    });
    showExportLoading();
    // 先让 loading 渲染一帧再启动截图（避免首帧空白）；截图期间主线程繁忙，CSS 动画仍可播放
    setTimeout(function () {
      // 按实际内容高度裁剪，避免 fixed 全屏背景层把画布撑出大段空白
      // 预留：顶部注入标题约 104px + 导出面板上下 padding 约 44px + 底部留白约 14px
      var H = rs.scrollHeight + 160;
      html2canvas(rs, {
        backgroundColor: "#ffffff",
        scale: 1.5,           // 降低 scale 显著减少生成耗时（原 2）
        width: EXPORT_W,
        height: H,
        windowWidth: EXPORT_W,
        windowHeight: H,
        useCORS: true,
        logging: false,
        onclone: function (clonedDoc) {
          // 将克隆文档整体固定到内容高度并裁掉溢出，避免固定背景层/悬浮物残留成大段空白
          var root = clonedDoc.documentElement;
          var cbody = clonedDoc.body;
          root.style.height = H + "px";
          root.style.overflow = "hidden";
          cbody.style.height = H + "px";
          cbody.style.minHeight = "0";
          cbody.style.overflow = "hidden";
          // 隐藏 body 级 fixed 全屏背景（角色立绘/渐变遮罩）
          var st = clonedDoc.createElement("style");
          st.textContent = "html,body{background-image:none !important;}body::before,body::after{content:none !important;display:none !important;background-image:none !important;}";
          clonedDoc.head.appendChild(st);
          // 隐藏页面固定悬浮元素（仅保留结果内容）
          clonedDoc.querySelectorAll(".progress-fab,.progress-panel,.btn-calc-fab,.save-tip,#exportLoading")
            .forEach(function (n) { n.style.display = "none"; });
          var panel = clonedDoc.getElementById("resultSection");
          if (panel) {
            panel.classList.add("export-mode");
            // 导出按固定宽排版，避免文本压缩
            panel.style.width = EXPORT_W + "px";
            panel.style.maxWidth = "none";
            // 强制隐藏 tabs（不进入导出图）
            var tabs = panel.querySelector("nav.tabs");
            if (tabs) tabs.style.display = "none";
            // 注入顶部标题块
            var title = clonedDoc.createElement("div");
            title.className = "export-title";
            title.innerHTML = '<h1 class="export-title-main">NIKKE 资源规划计算结果</h1><p class="export-title-sub">GODDESS OF VICTORY · 嗷润吉-DORO 制作</p>';
            panel.insertBefore(title, panel.firstChild);
          }
        },
      })
        .then(function (canvas) {
          panels.forEach(function (p, i) { p.style.display = prev[i]; });
          canvas.toBlob(function (blob) {
            hideExportLoading();
            if (!blob) { alert("导出失败，请重试。"); return; }
            var a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "NIKKE计算结果_" + new Date().toISOString().slice(0, 10) + ".png";
            a.click();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
          });
        })
        .catch(function (e) {
          panels.forEach(function (p, i) { p.style.display = prev[i]; });
          hideExportLoading();
          alert("导出失败：" + e.message);
        });
    }, 60);
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    /* 信息窗统一委托（render 每次重建 DOM，逐个绑会累积 document 监听） */
    document.addEventListener("click", function (e) {
      var btn = null;
      for (var n = e.target; n && n !== document.body; n = n.parentNode) {
        if (n.getAttribute && n.getAttribute("data-infobtn")) { btn = n; break; }
      }
      var allPop = document.querySelectorAll('[data-infopop]');
      var allBtn = document.querySelectorAll('[data-infobtn]');
      if (!btn) {
        for (var i = 0; i < allPop.length; i++) allPop[i].classList.remove("on");
        for (var j = 0; j < allBtn.length; j++) allBtn[j].classList.remove("on");
        return;
      }
      var host = btn.parentNode && btn.parentNode.parentNode;
      var pop = host ? host.querySelector('[data-infopop]') : null;
      var willOpen = !(pop && pop.classList.contains("on"));
      for (var k = 0; k < allPop.length; k++) allPop[k].classList.remove("on");
      for (var m = 0; m < allBtn.length; m++) allBtn[m].classList.remove("on");
      if (pop && willOpen) { placeInfoPop(btn, pop, host); pop.classList.add("on"); btn.classList.add("on"); }
    });

    // 跨设备同步：弹窗

    // 活动收益：添加/移除活动行（动态行用事件委托，避免重复绑定）+ 实时刷新预览
    $("btnAddEvent").addEventListener("click", function () {
      syncActivitiesFromRows();
      var tpls = EV ? EV.templateList() : [];
      state.form.activities = state.form.activities || [];
      state.form.activities.push({ template: tpls.length ? tpls[0].id : "large28", start_date: todayLocal(), custom: true });
      renderActivityRows();
      onFormChange();
    });
    $("eventRows").addEventListener("click", function (e) {
      var btn = (e.target && e.target.closest) ? e.target.closest(".ev-del") : null;
      if (!btn) return;
      var row = btn.closest(".event-row");
      if (row) row.parentNode.removeChild(row);
      syncActivitiesFromRows();
      updateActivityTotals();
      onFormChange();
    });
    $("eventRows").addEventListener("change", function (e) {
      if (e.target && e.target.classList &&
          (e.target.classList.contains("ev-template") || e.target.classList.contains("ev-start") ||
           e.target.classList.contains("ev-end"))) {
        updateActivityName(e.target.closest(".event-row"));
        updateActivityTotals();
      }
    });
    // 数据日期变化 → 活动计入区间随之变化
    $("f_recorded").addEventListener("change", updateActivityTotals);
    // 普通章节 -> 困难跟随 + 未来+2
    $("f_normal_chapter").addEventListener("change", function () {
      syncStageOptions("normal");
      /* R109：切章只清空关卡，不自动落章末关 —— 落章末关 = 宣称「这章全通了」，
         玩家实际可能只在这章第 3 关，推算会高出一整章（40+ 关 ≈ 8 级）。 */
      setVal("f_normal_stage", UNSET_STAGE);
      // 先让困难章节强制跟降（enforceHardCap 会改写困难章节/关卡），再做基地推算，避免推算用了旧的困难状态
      var capped = enforceHardCap();
      syncCurrentBase(true);
      if (capped) hintHardCap();
      syncFutureNormal();
      onFormChange();
    });
    $("f_normal_stage").addEventListener("change", function () { syncCurrentBase(true); onFormChange(); });

    // 困难章节（手动 -> 标记 + 上限约束 + 未来困难+2）
    $("f_hard_chapter").addEventListener("change", function () {
      state.normalManual = true;
      syncStageOptions("hard");
      setVal("f_hard_stage", UNSET_STAGE);   // R109：同理，不替玩家宣称整章困难全通
      var raised = followUpNormal();          // 困难高于普通 → 抬普通，不把用户刚选的困难弹回去
      syncCurrentBase(true);
      if (raised) hintNormalRaised();
      syncFutureHard();
      onFormChange();
    });
    $("f_hard_stage").addEventListener("change", function () { state.normalManual = true; syncCurrentBase(true); onFormChange(); });

    // 未来进度（手动 -> 标记）
    $("f_future_normal_chapter").addEventListener("change", function () {
      state.futureNormalManual = true;
      syncStageOptions("future_normal");
      setVal("f_future_normal_stage", lastStage("normal", val("f_future_normal_chapter")));
      syncFutureBase(); onFormChange();
    });
    $("f_future_normal_stage").addEventListener("change", function () { state.futureNormalManual = true; syncFutureBase(); onFormChange(); });
    $("f_future_hard_chapter").addEventListener("change", function () {
      state.futureHardManual = true;
      syncStageOptions("future_hard");
      setVal("f_future_hard_stage", lastStage("hard", val("f_future_hard_chapter")));
      syncFutureBase(); onFormChange();
    });
    $("f_future_hard_stage").addEventListener("change", function () { state.futureHardManual = true; syncFutureBase(); onFormChange(); });

    $("f_tactics").addEventListener("change", function () { syncCurrentBase(); syncIncomeFromBase(); syncFutureBase(); onFormChange(); });
    /* 进度修正：只改推算值，绝不动手填基地（不传 autoFill） */
    $("f_progress_fix").addEventListener("change", function () { syncCurrentBase(); syncFutureBase(); onFormChange(); });
    $("f_stage_mode").addEventListener("change", function () { updateStageClearUI(); onFormChange(); });
    $("f_future_open").addEventListener("change", onFormChange);
    $("f_base").addEventListener("change", function () {
      syncIncomeFromBase();
      syncCurrentBase();
      /* 手填基地要一并刷新「新主线开放后」区块（2026-11-18）：
         syncFutureBase 会按手填偏移重算 f_future_base，再派发 change 让 v16 面板重绘。 */
      syncFutureBase();
      var fb = $("f_future_base");
      if (fb) fb.dispatchEvent(new Event("change", { bubbles: true }));
      onFormChange();
    });
    $("btnAdoptBase").addEventListener("click", function () {
      var level = currentCalculatedBase();
      if (!level) return;
      setVal("f_base", level);
      syncIncomeFromBase();
      syncCurrentBase();
      syncFutureBase();          // 采用推算值后未来卡也要跟着走（原先漏了这一步）
      var fb0 = $("f_future_base");
      if (fb0) fb0.dispatchEvent(new Event("change", { bubbles: true }));
      onFormChange();
    });
    ["cost_credit", "cost_battle", "cost_dust"].forEach(function (key) {
      function markManual() {
        if (costLevel === Number(val("f_current"))) manualCosts.add(key);
      }
      $("f_" + key).addEventListener("input", markManual);
      $("f_" + key).addEventListener("change", markManual);
    });
    $("f_current").addEventListener("change", function () { syncCostFromLevel(); onFormChange(); });
    $("f_target").addEventListener("change", function () { renderCostPreview(); onFormChange(); });
    $("f_alternate").addEventListener("change", function () { renderCostPreview(); onFormChange(); });

    // 通用输入变化 -> 自动保存
    document.querySelectorAll("#formSection input, #formSection select").forEach(function (el) {
      if (["f_normal_chapter", "f_normal_stage", "f_hard_chapter", "f_hard_stage",
           "f_future_normal_chapter", "f_future_normal_stage", "f_future_hard_chapter", "f_future_hard_stage",
           "f_tactics", "f_stage_mode", "f_progress_fix"].indexOf(el.id) >= 0) return;
      el.addEventListener("change", onFormChange);
      el.addEventListener("input", onFormChange);
    });

    $("btnCalc").addEventListener("click", calculate);
    $("btnExportImg").addEventListener("click", exportResultImage);
    $("btnSave").addEventListener("click", function () { saveForm(); tip("已保存当前表单"); });
    // tabs
    document.querySelectorAll(".tab").forEach(function (t) {
      t.addEventListener("click", function () {
        document.querySelectorAll(".tab").forEach(function (x) { x.classList.remove("active"); });
        document.querySelectorAll(".tab-panel").forEach(function (x) { x.classList.remove("active"); });
        t.classList.add("active");
        $(t.dataset.tab).classList.add("active");
      });
    });
  }

  /* ---------- 移动端表单增强：可折叠分组 + 悬浮「开始计算」 ---------- */
  function setupMobileForm() {
    var fab = $("btnCalcFab");
    if (fab) fab.addEventListener("click", function () { calculate(); });

    var mq = window.matchMedia("(max-width: 700px)");
    function apply() {
      var panel = $("formSection");
      if (!panel) return;
      if (mq.matches) {
        panel.classList.add("collapsible");
        panel.querySelectorAll("fieldset").forEach(function (fs) {
          if (!fs.dataset.init) {
            fs.dataset.init = "1";
            // 默认折叠高级分组（grp-c 预计新主线 / grp-d 消耗与箱子），核心分组保持展开
            if (fs.classList.contains("grp-c") || fs.classList.contains("grp-d")) fs.classList.add("collapsed");
            var lg = fs.querySelector("legend");
            if (lg && !fs._bound) {
              fs._bound = true;
              lg.addEventListener("click", function () {
                if (!window.matchMedia("(max-width: 700px)").matches) return;
                fs.classList.toggle("collapsed");
              });
            }
          }
        });
      } else {
        panel.classList.remove("collapsible");
        panel.querySelectorAll("fieldset").forEach(function (fs) { fs.classList.remove("collapsed"); });
      }
    }
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else if (mq.addListener) mq.addListener(apply);
    apply();

    // 窗口尺寸变化（如手机横竖屏旋转）后重新标记可滑动的结果表
    window.addEventListener("resize", function () {
      if (state.lastResult) markScrollableTables();
    });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    loadForm();
    Promise.all([O.loadStageMap(), O.loadIncomeTable()])
      .then(function () {
        state.normalChapters = O.chapters("normal");
        state.hardChapters = O.chapters("hard");
        ["normal", "hard"].forEach(function (mode) {
          var map = mode === "hard" ? state.hardStages : state.normalStages;
          var chs = mode === "hard" ? state.hardChapters : state.normalChapters;
          chs.forEach(function (ch) { map[ch] = O.stagesInChapter(ch, mode); });
          var fmap = mode === "hard" ? state.futureHardStages : state.futureNormalStages;
          chs.forEach(function (ch) { fmap[ch] = O.stagesInChapter(ch, mode); });
        });
        // 阶梯消耗表（带版本参数，避开 Pages/浏览器缓存导致档位表不生效）
        return fetch("data/level_cost_table.json?v=4").then(function (r) { return r.json(); }).then(function (d) {
          if (d && d.kind === "tiered_per_level") COST_TIERS = d.tiers || [];
        }).catch(function () { COST_TIERS = []; });
      })
      .then(function () {
        return fetch("data/stage_clear_resources.json?v=20261014a").then(function (r) { return r.json(); }).then(function (d) {
          state.stageClearEntries = (d && d.chapters) || {};
          state.stageClearFallback = (d && d.fallback_chapter) || null;
        }).catch(function () { state.stageClearEntries = {}; state.stageClearFallback = null; });
      })
      .then(loadEventTemplates)
      .then(function () {
        if (!state.form.activities?.length && EV) state.form.activities = EV.presets();
        renderForm();
        bindEvents();
        /* OCR batches use the existing local save once, then verify persisted values. */
        window.NikkePlannerInventory = {
          stage: function (key, code) {
            var stages = key === 'normal_stage' ? state.normalStages : state.hardStages;
            var matches = Object.values(stages).flat().filter(function (v) { return v.split(' ')[0] === code; });
            if (matches.length !== 1) throw Error('当前关卡表无法唯一匹配 ' + code + '，请核对关卡');
            return matches[0];
          },
          setStage: function (key, section, chapter) {
            var mode = key.split('_')[0];
            setVal('f_'+mode+'_chapter', chapterOfSection(section) || chapter);
            syncStageOptions(mode);
            setVal('f_'+key, section);
            syncCurrentBase(false);
          },
          commit: function () {
            onFormChange(true);
            var stored = JSON.parse(localStorage.getItem(LS_KEY) || "null");
            if (!stored) throw new Error("表单未能保存，请检查浏览器存储空间");
            return stored;
          }
        };
        setupMobileForm();
        syncCostFromLevel();
        /* 页面加载先按当前口径重算一次基地与未来基地：隐藏输入框里可能是上次会话存下的旧值
           （2026-11-19 用户报障：手填 553，未来卡显示 535 —— 就是读了旧 f_future_base）。 */
        syncCurrentBase();
        syncFutureBase();
        /* 上面是程序化写值，不会触发事件；派发一次让 v16 的「新主线开放后」卡按新值重绘 */
        var fbInit = $("f_future_base");
        if (fbInit) fbInit.dispatchEvent(new Event("change", { bubbles: true }));
        tip("就绪");
      })
      .catch(function (e) {
        alert("数据加载失败：" + e.message);
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

/* test_mod_stats_calendar.js — 定制模组「历史日历」回归（R114 重写）
 *
 * 覆盖：
 *   1 dayBand 三档：当日偏差 ±15% 分界
 *   2 stdRunsOf：双倍日 / 平日分开取众数（混在一起会把双倍日误标漏记）
 *   3 日期落格：空白格 + 当月天数，每天不重不漏；周数 = ceil((起始星期+天数)/7)
 *   4 周合计列：每行一个，数值等于本行当日产出之和，空行为「—」
 *   5 月度合计行 + 汇总条（记录天数 / 合计 / 偏差）
 *   6 三档 class、today / future / 断档 miss-day
 *   7 右侧详情：未选提示 / 有记录明细 / 空白日「补记」
 *   8 翻月按钮不禁用（R113 起空月也能翻；旧测试断言的「两端禁用」已作废）
 *   9 最近 10 天列表（R115 大屏右栏）：行数封顶、倒序、偏差分档
 *  10 jumpCalDay 跨月跳转
 *  11 响应式断点 1140 / 1440 仍在（R115 横屏适配靠这几条）
 *
 * 跑法：node test_mod_stats_calendar.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

const HTML = path.join(__dirname, "mod_stats.html");
const src = fs.readFileSync(HTML, "utf8");

/* 从 HTML 内联脚本里按大括号配对抠函数 */
function extract(name) {
  const start = src.indexOf("function " + name + "(");
  if (start < 0) throw new Error("找不到函数 " + name);
  let depth = 0, end = -1;
  for (let j = src.indexOf("{", start); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (!depth) { end = j + 1; break; } }
  }
  if (end < 0) throw new Error("函数体不完整 " + name);
  return src.slice(start, end);
}

/* 组装：calMonth / calSel 是模块级状态，测试里补桩；Boss 配置与 cmpBand 用最小替身 */
const els = {
  histCalGrid: { innerHTML: "" },
  histCalTitle: { textContent: "" },
  histCalPrev: { disabled: true },
  histCalNext: { disabled: true },
  hcalDays: { textContent: "" },
  hcalTotal: { textContent: "" },
  hcalDev: { textContent: "", className: "" },
  hcalDetail: { innerHTML: "" },
  hcalRecent: { innerHTML: "" },
};
const code = `
let calMonth = null, calSel = null;
const BASE_RUNS = 3;
function todayStr(){ return "2026-11-20"; }
function cmpBand(v,tol){ return v>tol?1:v<-tol?-1:0 }
const BOSS_CONFIG = { kraken:{ name:"克拉肯", elem:"iron", shard:true } };
function bossCfg(b){ return BOSS_CONFIG[b] || BOSS_CONFIG.kraken }
function bossElem(b){ return "elem-" + (bossCfg(b).elem || "iron") }
${extract("escapeHtml")}
${extract("dayBand")}
${extract("stdRunsOf")}
${extract("fmtNum")}
${extract("renderHistCalendar")}
function computeStats(){ return { list: [] } }
function loadRecords(){ return [] }
${extract("jumpCalDay")}
return { renderHistCalendar, dayBand, stdRunsOf, fmtNum, jumpCalDay,
  sel: (v) => { calSel = v; }, getMonth: () => calMonth, setMonth: (m) => { calMonth = m; } };
`;
const api = new Function("document", code)({ getElementById: (id) => els[id] || null });

let pass = 0, fail = 0;
const failures = [];
function eq(a, b, label) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++;
  else { fail++; failures.push(label + " → 实际 " + JSON.stringify(a) + " / 期望 " + JSON.stringify(b)); }
}
function ok(cond, label) { eq(!!cond, true, label); }

/* 1) 当日偏差三档 */
eq(api.dayBand(15), "lv-up", "+15% 下界 → 高");
eq(api.dayBand(14.9), "lv-near", "+14.9% → 接近");
eq(api.dayBand(0), "lv-near", "0% → 接近");
eq(api.dayBand(-14.9), "lv-near", "-14.9% → 接近");
eq(api.dayBand(-15), "lv-down", "-15% 下界 → 低");
eq(api.dayBand(NaN), "", "无期望 → 不分档");

/* 2) 众数分双倍 / 平日 */
const runsList = [
  { double: true, runs: 5 }, { double: true, runs: 5 }, { double: true, runs: 3 },
  { double: false, runs: 3 }, { double: false, runs: 3 }, { double: false, runs: 5 },
];
eq(api.stdRunsOf(runsList, true), 5, "双倍日众数 = 5");
eq(api.stdRunsOf(runsList, false), 3, "平日众数 = 3（不被双倍的 5 带跑）");
eq(api.stdRunsOf([{ double: true, runs: 4 }], false), 4, "同类无样本时回退全量");

/* 3~7) 渲染 */
const rec = (date, total, theory, extra) => Object.assign({
  date, boss: "kraken", runs: 3, double: false, drops: [1, 1, 1], note: "",
  total, theory, devPct: theory ? (total - theory) / theory : 0,
  cumActual: total, cumTheory: theory, idx: 1,
}, extra || {});
const stats = {
  list: [
    rec("2026-11-03", 12, 10),                                  // +20% → lv-up
    rec("2026-11-04", 8, 10),                                   // -20% → lv-down
    rec("2026-11-05", 10, 10),                                  //   0% → lv-near
    /* 11-06 故意不记 → 前后都有记录，断档 */
    rec("2026-11-07", 10, 10),
    rec("2026-11-20", 10, 10, { note: "今天的备注" }),           // 今天
  ],
};
api.renderHistCalendar(stats);

const html = els.histCalGrid.innerHTML;
const firstDow = new Date(2026, 10, 1).getDay();
const daysInNov = 30;
const weeks = Math.ceil((firstDow + daysInNov) / 7);

eq(els.histCalTitle.textContent, "2026 年 11 月", "标题跟着记录所在月");
eq((html.match(/class="hcal-cell/g) || []).length, weeks * 7, "格子总数 = 周数 × 7（含空白格）");
eq((html.match(/class="hcal-cell blank"/g) || []).length, weeks * 7 - daysInNov, "空白格补齐首尾");

let missing = [];
for (let d = 1; d <= daysInNov; d++) {
  const n = (html.match(new RegExp('class="hcd">' + d + "<", "g")) || []).length;
  if (n !== 1) missing.push(d + ":" + n);
}
eq(missing, [], "1~30 每天都恰好出现一次");

/* 4) 周合计列：每行一个，值 = 本行当日产出之和 */
const wsums = [...html.matchAll(/class="hcal-wsum([^"]*)"[^>]*>([^<]+)</g)].map((m) => ({
  empty: m[1].includes("is-empty"), text: m[2],
}));
eq(wsums.length, weeks, "周合计列数量 = 周数");
eq(wsums[0].text, "40", "第 1 行合计 = 12+8+10+10（11-06 无记录不计）");
eq(wsums[0].empty, false, "有数据的行不是空行");
eq(wsums[1].empty, true, "第 2 行（11-08~14）无记录 → 空行");
eq(wsums[1].text, "—", "空行显示破折号");

/* 5) 月度合计行 + 汇总条 */
const mcell = (html.match(/<div class="hcal-mcell">[\s\S]*?<\/div>/) || [""])[0];
ok(mcell.includes("本月合计"), "有月度合计行");
ok(mcell.includes("50.00"), "月度合计 = 12+8+10+10+10");
ok(mcell.includes("/ 期望 50.00"), "月度合计行带期望值");
eq(els.hcalDays.textContent, "5 / 30 天", "汇总条记录天数");
eq(els.hcalTotal.textContent, "50.00", "汇总条合计");
eq(els.hcalDev.textContent, "+0.0%", "汇总条偏差（50 vs 50，正零带 +）");
eq(els.hcalDev.className, "near", "偏差 0 走中间档配色");

/* 6) class 与交互 */
ok(/class="hcal-cell has lv-up"[^>]*title="2026-11-03/.test(html), "11-03 → has + lv-up");
ok(/class="hcal-cell has lv-down"[^>]*title="2026-11-04/.test(html), "11-04 → has + lv-down");
ok(/class="hcal-cell has lv-near"[^>]*title="2026-11-05/.test(html), "11-05 → has + lv-near");
ok(/hcal-cell[^"]*miss-day[^"]*" title="2026-11-06 · 这天没记录/.test(html), "11-06 断档 → miss-day");
ok(/class="hcal-cell has [^"]*today[^"]*lv-near[^"]*" title="2026-11-20/.test(html), "11-20 → today 标记");
ok(/onclick="pickCalDay\('2026-11-03'\)"/.test(html), "有记录的格子可点选");
ok(/hcal-cell[^"]*future[^"]*"[^>]*disabled/.test(html), "未来日期灰显且不可点");
ok(/11-20 · 当天 10\.00 模组 · 期望 10\.00/.test(html), "title 带当天产出与期望");

/* 7) 右侧详情 */
api.sel(null);
api.renderHistCalendar(stats);
ok(els.hcalDetail.innerHTML.includes("hcal-side-hint"), "未选日期 → 侧栏提示");

api.sel("2026-11-03");
api.renderHistCalendar(stats);
const card = els.hcalDetail.innerHTML;
ok(card.includes("hcal-card"), "选中日期 → 详情卡");
ok(card.includes("11-03"), "详情卡带日期");
ok(card.includes("当天合计"), "详情卡带当天合计标签");
ok(card.includes(">12.00<"), "详情卡显示当天合计数值");
ok(card.includes("当天期望"), "详情卡带当天期望");
ok(card.includes("克拉肯"), "详情卡带 Boss 名");
ok(card.includes("editDay('2026-11-03')"), "详情卡带「修改」入口");

api.sel("2026-11-06");
api.renderHistCalendar(stats);
ok(els.hcalDetail.innerHTML.includes("hc-blank"), "空白日 → 补记卡");
ok(els.hcalDetail.innerHTML.includes("11-06 没有记录"), "补记卡写明是哪天");
ok(els.hcalDetail.innerHTML.includes("editDay('2026-11-06')"), "补记卡带补记入口");

/* 8) 翻月按钮不禁用 */
eq(els.histCalPrev.disabled, false, "上一月不禁用（空月也能翻）");
eq(els.histCalNext.disabled, false, "下一月不禁用");

/* 9) 最近 10 天（R115，大屏右栏用） */
const many = { list: [] };
for (let d = 1; d <= 14; d++) many.list.push(rec("2026-11-" + String(d).padStart(2, "0"), d % 2 ? 12 : 8, 10));
api.renderHistCalendar(many);
const recHtml = els.hcalRecent.innerHTML;
eq((recHtml.match(/class="hr-row/g) || []).length, 10, "最近 10 天只列 10 行");
ok(recHtml.includes("最近 10 天"), "最近 10 天带标题");
ok(recHtml.indexOf("11-14") >= 0 && recHtml.indexOf("11-14") < recHtml.indexOf("11-13"), "按时间倒序");
eq(recHtml.includes("11-04"), false, "第 11 天以前的记录不列");
ok(/hr-p up/.test(recHtml) && /hr-p down/.test(recHtml), "偏差分档带 up / down 类");

/* 10) 跳转：点最近行会切到那个月并选中 */
api.jumpCalDay("2026-10-09");
eq(api.getMonth(), "2026-10", "jumpCalDay 跨月跳到 10 月");

/* 11) R115 响应式断点仍在（横屏适配靠这几条，别被后续改动抹掉） */
ok(src.includes("@media(min-width:1140px)"), "双栏断点 1140 存在");
ok(src.includes("@media(min-width:1440px)"), "超宽屏断点 1440 存在");
ok(/\.hcal-side\{display:contents\}/.test(src), "右栏窄屏用 display:contents 不进额外盒子");
ok(/\.hcal-recent\{display:none\}/.test(src), "最近 10 天窄屏默认隐藏");

console.log("=== test_mod_stats_calendar ===");
console.log("通过 " + pass + " 项，失败 " + fail + " 项");
failures.forEach((f, i) => console.log("  " + (i + 1) + ") " + f));
process.exit(fail ? 1 : 0);

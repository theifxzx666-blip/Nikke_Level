/* test_event_r119.js — R119/R121 四套通用数值版本档 + 国服 12/30 起排期回归
 *
 * 用户确认落地时间（2026-12-25）：
 *   ARK GUARDIAN 方舟守护者 2026-12-30 04:00 ~ 2027-01-20 03:59（21 天）
 *   Arcane Archive 秘密档案 2027-01-06（14 天，R120 调整）
 *   SIN EDITOR 罪孽编者     2027-01-13（14 天，R120 调整）
 *   STAR ANIS 星之阿妮斯     2027-01-27（春节版本，21 天带地图）
 *   R120 追加：02-10 / 02-24 两档 21 天待定（通用 large21）
 *
 * 覆盖：
 *   ① 四套模板结构（关卡 / 挑战 / 商店 / 开放日 / 门票 / 每日任务 / 签到）
 *   ② 拆包硬值（关卡代币、一次性任务代币、挑战者箱、STAR ANIS 签到与每日任务）
 *   ③ 引擎实跑基线（起始日无关）
 *   ④ v16.js 预置行与活动名精确匹配 + 缓存版本号
 *
 * 跑法：node test_event_r119.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.fetch = function (url) {
  const p = path.resolve(__dirname, String(url).split("?")[0]);
  return Promise.resolve({ json: () => Promise.resolve(JSON.parse(fs.readFileSync(p, "utf8"))) });
};

require("./js/core.js");
require("./js/events.js");
require("./js/outpost.js");
require("./js/boxes.js");
require("./js/scenarios.js");
const EV = global.NikkeEvents;

const TPL = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "event_templates.json"), "utf8"));
EV.setTemplates(TPL);
const T = TPL.templates;

let pass = 0, fail = 0;
const failures = [];
function eq(a, b, label) {
  if (a === b) { pass++; return true; }
  fail++; failures.push(label + " → 实际 " + JSON.stringify(a) + " / 期望 " + JSON.stringify(b));
  return false;
}
function ok(c, label) { if (c) { pass++; return true; } fail++; failures.push(label); return false; }

/* ---------- ① 结构与拆包硬值 ---------- */
const SPEC = [
  { id: "small14_v2", dur: 14, stages: 24, chals: 5, shop: 20, tasks: 8300,
    stageTokens: 340, tickets: 45, blocks: [0, 7], rush: "H" },
  { id: "small14_v3", dur: 14, stages: 24, chals: 5, shop: 20, tasks: 8300,
    stageTokens: 340, tickets: 45, blocks: [0, 7], rush: "H" },
  { id: "large21_v2", dur: 21, stages: 36, chals: 7, shop: 20, tasks: 13100,
    stageTokens: 680, tickets: 70, blocks: [0, 7, 14], rush: "P2H" },
  { id: "large21_v3", dur: 21, stages: 36, chals: 7, shop: 20, tasks: 6750,
    stageTokens: 680, tickets: 70, blocks: [0, 0, 7], rush: "P2H" },
];
SPEC.forEach((s) => {
  const t = T[s.id];
  ok(!!t, s.id + " 模板存在");
  if (!t) return;
  eq(t.type, s.id, s.id + " type");
  eq(t.duration, s.dur, s.id + " duration");
  eq(t.stages.length, s.stages, s.id + " 关数");
  eq(t.challenges.length, s.chals, s.id + " 挑战关数");
  eq(t.shop.items.length, s.shop, s.id + " 商店项数");
  eq(t.stage_blocks.length, s.blocks.length, s.id + " 关卡组数");
  eq(t.stage_blocks.map((b) => b.open_day).join(","), s.blocks.join(","), s.id + " 章节开放日");
  eq(t.rush_buy[s.rush], s.tickets, s.id + " 免费珠宝买门票");
  eq(t.tasks.tokens, s.tasks, s.id + " 一次性任务代币");
  eq(t.stages.reduce((a, x) => a + (x.tokens || 0), 0), s.stageTokens, s.id + " 关卡代币");
  eq(t.base_income.credit, 59860, s.id + " base_income.credit");
  eq(t.base_income.battle, 600440, s.id + " base_income.battle");
  eq(t.base_income.dust, 91.95, s.id + " base_income.dust");
});

const arc = T.small14_v2, sin = T.small14_v3;
const ark = T.large21_v2, star = T.large21_v3;
eq(arc.challenges[3].first.challenger_box, 42, "Arcane 挑战 1-4 首通挑战者箱 42");
eq(arc.challenges[3].sweep.challenger_box, 21, "Arcane 挑战 1-4 扫荡挑战者箱 21");
eq(arc.challenges[4].first.challenger_box, 50, "Arcane 挑战 1-5 首通挑战者箱 50");
eq(ark.challenges[3].first.challenger_box, 40, "ARK 挑战 1-4 首通挑战者箱 40");
eq(ark.challenges[6].first.challenger_box, 50, "ARK 挑战 1-7 首通挑战者箱 50");
eq(ark.challenges[6].sweep.challenger_box, 25, "ARK 挑战 1-7 扫荡挑战者箱 25");
eq(star.challenges[3].first.challenger_box, 40, "STAR ANIS 挑战 1-4 首通挑战者箱 40");
eq(star.challenges[6].first.challenger_box, 50, "STAR ANIS 挑战 1-7 首通挑战者箱 50");
eq(arc.challenges[4].open_day, 12, "Arcane 挑战 1-5 第 13 天开放");
eq(sin.challenges[4].open_day, 12, "SIN 挑战 1-5 第 13 天开放");
eq(ark.challenges[6].open_day, 18, "ARK 挑战 1-7 第 19 天开放（21 天证据）");
eq(star.challenges[6].open_day, 18, "STAR ANIS 挑战 1-7 第 19 天开放（21 天证据）");
eq(star.daily_task.per_day.token, 120, "STAR ANIS 每日任务代币 120/天（拆包 Group 10801）");
eq(star.daily_task.per_day.credit_box_1h, 1, "STAR ANIS 每日任务信用点盒1h×1");
eq(star.daily_task.per_day.dust_box_1h, 1, "STAR ANIS 每日任务芯尘盒1h×1");
eq(star.daily_task.per_day.growth_box_1h, 1, "STAR ANIS 每日任务成长套组1h×1");
eq(star.checkin.length, 2, "STAR ANIS 14 日签到可入账 2 档");
eq(star.checkin[0].offset_day, 6, "STAR ANIS 签到第 7 天成长套组8H（offset_day 6）");
eq(star.checkin[1].offset_day, 11, "STAR ANIS 签到第 12 天成长套组12H（offset_day 11）");
ok(star._src_note.indexOf("febg_domeconcert_001") >= 0, "STAR ANIS 注释带地图锚点");
ok(arc._src_note.indexOf("沿用 small14") >= 0, "Arcane 每日任务/签到沿用口径已标注");
ok(sin._src_note.indexOf("沿用 small14") >= 0, "SIN 每日任务/签到沿用口径已标注");
ok(ark._src_note.indexOf("沿用 large21") >= 0, "ARK 每日任务/签到沿用口径已标注");

/* ---------- ② 引擎实跑基线（起始日无关） ---------- */
const BASE = {
  large21_v2:       { days: 21, credit: 3016500, battle: 13149806, dust: 240, challenger: 450, c1: 35, b1: 14, d1: 493, g1: 21, g8: 1, g12: 1 },
  small14_v2:     { days: 14, credit: 1728520, battle: 13149806, dust: 240, challenger: 205, c1: 10, b1: 10, d1: 324, g1: 14, g8: 0, g12: 0 },
  small14_v3:         { days: 14, credit: 1728520, battle: 13149806, dust: 240, challenger: 205, c1: 10, b1: 10, d1: 324, g1: 14, g8: 0, g12: 0 },
  large21_v3:          { days: 21, credit: 3534500, battle: 13149806, dust: 240, challenger: 450, c1: 35, b1: 14, d1: 563, g1: 21, g8: 1, g12: 1 },
};
const FIRST = {
  large21_v2: "2026-12-30", small14_v2: "2027-01-06",
  small14_v3: "2027-01-13", large21_v3: "2027-01-27",
};
Object.keys(BASE).forEach((id) => {
  const b = BASE[id], start = FIRST[id];
  [start, "2026-11-04"].forEach((d, i) => {
    const m = EV.planActivity(id, d, null), t = m.totals, f = t.fixed;
    const tag = id + "@" + d;
    eq(m.inject_days, b.days, tag + " inject_days");
    if (i > 0) return;
    eq(t.res.credit, b.credit, tag + " 信用点");
    eq(t.res.battle_data, b.battle, tag + " 战斗数据辑");
    eq(t.res.core_dust, b.dust, tag + " 芯尘");
    eq(t.selectable["挑战者成长宝箱"] || 0, b.challenger, tag + " 挑战者成长宝箱");
    eq(((f["信用点盒"] || {})[1] || 0), b.c1, tag + " 信用点盒(1h)");
    eq(((f["战斗数据辑盒"] || {})[1] || 0), b.b1, tag + " 战斗数据辑盒(1h)");
    eq(((f["芯尘盒"] || {})[1] || 0), b.d1, tag + " 芯尘盒(1h)");
    eq(((f["成长套组"] || {})[1] || 0), b.g1, tag + " 成长套组(1h)");
    eq(((f["成长套组"] || {})[8] || 0), b.g8, tag + " 成长套组(8h)");
    eq(((f["成长套组"] || {})[12] || 0), b.g12, tag + " 成长套组(12h)");
  });
});
eq((EV.planActivity("large21_v3", "2027-01-27", null).totals.selectable["方舟官方补给物资Ⅰ"] || 0),
   0, "STAR ANIS 不产方舟官方补给物资Ⅰ（签到/任务均无 ark_box）");

/* ---------- ③ v16.js 预置行 ---------- */
const v16 = fs.readFileSync(path.join(__dirname, "js", "v16.js"), "utf8");
[
  "'large21_v2|2026-12-30': 'ARK GUARDIAN 方舟守护者'",
  "'small14_v2|2027-01-06': 'Arcane Archive 秘密档案'",
  "'small14_v3|2027-01-13': 'SIN EDITOR 罪孽编者'",
  "'large21_v3|2027-01-27': 'STAR ANIS 星之阿妮斯'",
  "{ tpl: 'large21_v2', date: '2026-12-30' }",
  "{ tpl: 'small14_v2', date: '2027-01-06' }",
  "{ tpl: 'small14_v3', date: '2027-01-13' }",
  "{ tpl: 'large21_v3', date: '2027-01-27' }",
].forEach((s) => ok(v16.indexOf(s) >= 0, "v16.js 含 " + s));
ok(v16.indexOf("{ tpl: 'small14', date: '2026-12-30' }") < 0, "v16.js 12-30 不再用通用 small14");
ok(v16.indexOf("{ tpl: 'large21', date: '2027-01-06' }") < 0, "v16.js 01-06 不再用通用 large21");
ok(v16.indexOf("'large21|2027-02-10': '待定'") >= 0, "v16.js 02-10 名称标待定");
ok(v16.indexOf("'large21|2027-02-24': '待定'") >= 0, "v16.js 02-24 名称标待定");
ok(v16.indexOf("{ tpl: 'large21', date: '2027-02-10' }") >= 0, "v16.js 02-10 21 天待定档");
ok(v16.indexOf("{ tpl: 'large21', date: '2027-02-24' }") >= 0, "v16.js 02-24 21 天待定档");
eq((v16.match(/\{ tpl: '/g) || []).length, 11, "v16.js SEED_EVENTS 共 11 档");
eq(EV.templateList().length, 9, "模板清单 9 档");
/* R121：下拉名称一律按「持续时长 + 有无地图 + 数值版本」，不得出现活动名称 */
const NAMES = ["秘密档案", "罪孽编者", "金币追逐战", "方舟守护者", "STAR ANIS",
               "ARK GUARDIAN", "ARCANE ARCHIVE", "SIN EDITOR", "COINS IN RUSH", "LIE CAUSE RECOIL"];
Object.keys(T).forEach((id) => {
  const t = T[id];
  NAMES.forEach((n) => {
    ok((t.label || "").indexOf(n) < 0 && (t.event || "").indexOf(n) < 0,
       "模板 " + id + " 的 label/event 不含活动名「" + n + "」");
  });
});
const app = fs.readFileSync(path.join(__dirname, "js", "app.js"), "utf8");
ok(app.indexOf("data/event_templates.json?v=20261225c") >= 0, "app.js 模板缓存版本 20261225c");

console.log("=== test_event_r119 ===");
console.log("通过 " + pass + " 项，失败 " + fail + " 项");
failures.forEach((f, i) => console.log("  " + (i + 1) + ") " + f));
process.exit(fail ? 1 : 0);

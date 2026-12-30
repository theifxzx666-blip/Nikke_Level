/* test_event_r119.js — R123 五档通用模板 + 国服 10/21 起排期回归
 *
 * 用户确认落地时间（2026-12-25）：
 *   10-21 Lie cause Recoil（28 天带地图）  11-04 TRUE FLAVOR（14 天）
 *   11-18 GODDESS FALL（21 天）            12-02 COINS IN RUSH（21 天带地图）
 *   12-16 ICE DRAGON SAGA（21 天）         12-30 ARK GUARDIAN（21 天无地图）
 *   01-06 Arcane Archive（14 天）          01-13 SIN EDITOR（14 天）
 *   01-27 STAR ANIS（春节版本，21 天带地图）
 *   02-10 / 02-24 两档 21 天待定
 *
 * 覆盖：
 *   ① 5 档通用模板清单与「时长 + 有无地图」标签（不含活动名、不含版本后缀）
 *   ② 引擎实跑基线（起始日无关）
 *   ③ v16.js 预置 11 行与活动名精确匹配 + 缓存版本号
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

/* ---------- ① 5 档通用模板 ---------- */
const SPEC = [
  { id: "small14",    label: "14天小活动",     dur: 14, stages: 24, chals: 5 },
  { id: "large21",    label: "21天大活动",     dur: 21, stages: 36, chals: 7 },
  { id: "large21map", label: "21天大活动·地图", dur: 21, stages: 36, chals: 7 },
  { id: "large28",    label: "28天大活动",     dur: 28, stages: 36, chals: 7 },
  { id: "large28map", label: "28天大活动·地图", dur: 28, stages: 36, chals: 7 },
];
eq(T.small14.stages.find(s => s.id === "N1-11").tokens, 30 + 50, "国际服 53/54/68 普通 1-11 清关代币加满加成");
eq(EV.templateList().length, 5, "模板清单 5 档");
eq(Object.keys(T).join(","), SPEC.map((s) => s.id).join(","), "模板顺序：时长 → 有无地图");
SPEC.forEach((s) => {
  const t = T[s.id];
  ok(!!t, s.id + " 模板存在");
  if (!t) return;
  eq(t.type, s.id, s.id + " type");
  eq(t.label, s.label, s.id + " label");
  eq(t.duration, s.dur, s.id + " duration");
  eq(t.stages.length, s.stages, s.id + " 关数");
  eq(t.challenges.length, s.chals, s.id + " 挑战关数");
});
const NAMES = ["秘密档案", "罪孽编者", "金币追逐战", "方舟守护者", "STAR ANIS",
               "ARK GUARDIAN", "ARCANE ARCHIVE", "SIN EDITOR", "COINS IN RUSH", "LIE CAUSE RECOIL"];
Object.keys(T).forEach((id) => {
  const t = T[id];
  NAMES.forEach((n) => {
    ok((t.label || "").indexOf(n) < 0 && (t.event || "").indexOf(n) < 0,
       "模板 " + id + " 的 label/event 不含活动名「" + n + "」");
  });
  ok(!/[（(][A-Z][）)]/.test(t.label || ""), "模板 " + id + " 不带版本后缀");
});
["small14_v2", "small14_v3", "large21_v2", "large21_v3", "large14map"].forEach((k) => {
  ok(T[k] === undefined, "旧版本档 " + k + " 已移除");
});

/* ---------- ② 引擎实跑基线（起始日无关） ---------- */
const BASE = {
  small14:    { days: 14, credit: 2398520 + (1 + 7 * 5 - 12) * 2000, battle: 13149806, dust: 240, challenger: 205, c1: 10, b1: 10, d1: 324, g1: 14 },
  large21:    { days: 21, credit: 4580500, battle: 13149806, dust: 240, challenger: 450, c1: 35, b1: 14, d1: 493, g1: 21 },
  large21map: { days: 21, credit: 3540500, battle: 13149806, dust: 240, challenger: 450, c1: 35, b1: 14, d1: 539, g1: 21 },
  large28:    { days: 28, credit: 5447420, battle: 13149806, dust: 240, challenger: 625, c1: 14, b1: 14, d1: 612, g1: 28 },
  large28map: { days: 28, credit: 4073420, battle: 13149806, dust: 240, challenger: 625, c1: 14, b1: 14, d1: 613, g1: 1 },
};
Object.keys(BASE).forEach((id) => {
  const b = BASE[id];
  ["2026-10-09", "2026-11-04"].forEach((d) => {
    const m = EV.planActivity(id, d, null), t = m.totals, f = t.fixed, tag = id + "@" + d;
    eq(m.inject_days, b.days, tag + " inject_days");
    eq(t.res.credit, b.credit, tag + " 信用点");
    eq(t.res.battle_data, b.battle, tag + " 战斗数据辑");
    eq(t.res.core_dust, b.dust, tag + " 芯尘");
    eq(t.selectable["挑战者成长宝箱"] || 0, b.challenger, tag + " 挑战者成长宝箱");
    eq(((f["信用点盒"] || {})[1] || 0), b.c1, tag + " 信用点盒(1h)");
    eq(((f["战斗数据辑盒"] || {})[1] || 0), b.b1, tag + " 战斗数据辑盒(1h)");
    eq(((f["芯尘盒"] || {})[1] || 0), b.d1, tag + " 芯尘盒(1h)");
    eq(((f["成长套组"] || {})[1] || 0), b.g1, tag + " 成长套组(1h)");
  });
});

/* ---------- ③ v16.js 预置行 ---------- */
const v16 = fs.readFileSync(path.join(__dirname, "js", "v16.js"), "utf8");
[
  ["large28map","2026-10-21","Lie cause Recoil"],
  ["small14","2026-11-04","TRUE FLAVOR 真味心意"],
  ["large21","2026-11-18","GODDESS FALL 女神陨落"],
  ["large21map","2026-12-02","COINS IN RUSH 金币追逐战"],
  ["large21map","2026-12-16","ICE DRAGON SAGA 冰龙传奇"],
  ["large21","2026-12-30","ARK GUARDIAN 方舟守护者"],
  ["small14","2027-01-06","Arcane Archive 秘密档案"],
  ["small14","2027-01-13","SIN EDITOR 罪孽编者"],
  ["large21map","2027-01-27","STAR ANIS 星之阿妮斯"],
  ["large21","2027-02-10","待定"],
  ["large21","2027-02-24","待定"]
].forEach(([template, start_date, expected]) => {
  eq(EV.activityName({template, start_date}), expected, "活动名称 " + template + "|" + start_date);
});
eq(EV.activityName({template:"small14", start_date:"2099-01-01"}), "", "未公布排期不猜名称");
eq(EV.activityName(null), "", "空活动无名称");
[
  "{ tpl: 'large28map', date: '2026-10-21' }",
  "{ tpl: 'small14', date: '2026-11-04' }",
  "{ tpl: 'large21', date: '2026-11-18' }",
  "{ tpl: 'large21map', date: '2026-12-02' }",
  "{ tpl: 'large21map', date: '2026-12-16' }",
  "{ tpl: 'large21', date: '2026-12-30' }",
  "{ tpl: 'small14', date: '2027-01-06' }",
  "{ tpl: 'small14', date: '2027-01-13' }",
  "{ tpl: 'large21map', date: '2027-01-27' }",
  "{ tpl: 'large21', date: '2027-02-10' }",
  "{ tpl: 'large21', date: '2027-02-24' }",
].forEach((s) => ok(v16.indexOf(s) >= 0, "v16.js 含 " + s));
eq((v16.match(/\{ tpl: '/g) || []).length, 11, "v16.js SEED_EVENTS 共 11 档");
const app = fs.readFileSync(path.join(__dirname, "js", "app.js"), "utf8");
ok(app.indexOf("data/event_templates.json?v=20261227b") >= 0, "app.js 模板缓存版本 20261227b");

console.log("=== test_event_r119 ===");
console.log("通过 " + pass + " 项，失败 " + fail + " 项");
failures.forEach((f, i) => console.log("  " + (i + 1) + ") " + f));
process.exit(fail ? 1 : 0);

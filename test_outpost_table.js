/* test_outpost_table.js — 国服 OutpostBattleTable（700 级）与本站基地口径的交叉校核
 *
 * 数据：data/outpost_battle_table.json（源：国服客户端表，见文件内 source 字段）
 * 目的：①固定「升 1 级 = 5 关」的步长与累计值；②确认产出形状与 outpost_income.json 同源；
 *      ③把「本表只到 700 级、站内收益表到 800 级」写成断言，防止以后误当全量替换。
 * 跑法：node test_outpost_table.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

const TABLE = require("./data/outpost_battle_table.json");
const INCOME = require("./data/outpost_income.json").by_level;

let pass = 0, fail = 0;
const failures = [];
function eq(a, b, label) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++;
  else { fail++; failures.push(label + " → 实际 " + JSON.stringify(a) + " / 期望 " + JSON.stringify(b)); }
}
function near(a, b, tol, label) {
  const ok = Math.abs(a - b) / Math.max(1e-9, Math.abs(b)) <= tol;
  if (ok) pass++;
  else { fail++; failures.push(label + " → 实际 " + a + " / 期望 " + b + "（容差 " + tol + "）"); }
}

const rows = TABLE.records;

// 1. 结构与覆盖
eq(TABLE.kind, "outpost_battle_table", "文件类型");
eq(rows.length, 700, "表内条数");
eq(rows.map(r => r.battle_box_level).filter((v, i, a) => a.indexOf(v) !== i), [], "等级无重复");
eq(rows[0].battle_box_level, 1, "起始等级");
eq(rows[rows.length - 1].battle_box_level, 700, "末条等级");
eq(rows.every((r, i) => r.battle_box_level === i + 1), true, "等级 1..700 连续");

// 2. 步长：1 级 0 关，2 级起每级 5 关（与本站 progressOf「每 5 关 1 级」同一步长）
eq(rows[0].main_stage_clear_count, 0, "1 级不需要通关数");
eq(rows.slice(1).every(r => r.main_stage_clear_count === 5), true, "2~700 级每级 5 关");
/* 字段语义：第 L 级的 main_stage_clear_count = 从 L-1 升到 L 需要通关的数量；升到 L 级累计 = 1..L 求和 */
const cumulativeTo = (lv) => rows.filter(r => r.battle_box_level <= lv)
  .reduce((sum, r) => sum + r.main_stage_clear_count, 0);
eq(cumulativeTo(2), 5, "升到 2 级累计 5 关");
eq(cumulativeTo(700), 5 * 699, "升到 700 级累计 3495 关");
// 站内等级换算：level = floor(total/5)+1，其反函数即 total = 5*(level-1)
eq(rows.slice(0, 700).filter(r => Math.floor(cumulativeTo(r.battle_box_level) / 5) + 1 !== r.battle_box_level).length,
  0, "累计通关数经 floor(total/5)+1 回到原等级");

// 3. 产出形状：与站内每小时收益表是否同源（恒比）
const ratio = (lv, field, ours) => rows.find(r => r.battle_box_level === lv)[field] / INCOME[String(lv)][ours];
for (const lv of [1, 2, 3, 10, 50, 100, 215, 400, 700]) {
  near(ratio(lv, "credit", "credit"), ratio(1, "credit", "credit"), 0.01, `Lv${lv} 信用点比值与 Lv1 一致`);
  near(ratio(lv, "character_exp1", "battle_data"), ratio(1, "character_exp1", "battle_data"), 0.01, `Lv${lv} 经验比值与 Lv1 一致`);
}
near(ratio(1, "credit", "credit"), 55.56, 0.01, "信用点恒比 ≈55.56");

// 4. 覆盖上限差异（防误替换）
const incomeLevels = Object.keys(INCOME).map(Number);
eq(Math.max(...incomeLevels), 800, "站内收益表覆盖到 800 级");
eq(Math.max(...rows.map(r => r.battle_box_level)), 700, "国服表只到 700 级，不可直接替换收益表");

console.log("=== test_outpost_table ===");
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
failures.forEach((f, i) => console.log(`  ${i + 1}) ${f}`));
process.exit(fail ? 1 : 0);

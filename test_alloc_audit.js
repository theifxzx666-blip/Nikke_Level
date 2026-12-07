/* test_alloc_audit.js — 配平（自选箱分配）可复算审计
 *
 * 目的：把 CHANGELOG 2026-12-01 提到的「15,552 组穷举」变成仓库内可一键复算的固定网格。
 * 做法：3 种挑战者偏好 × 5 档目标步数 × 5³ 自选箱库存 × 2 种固定小时箱组合 = 3,750 组，
 *      每组用独立重算核对「库存守恒 / 缺口与可达性 / 保留量」，不复用求解器内部结果。
 * 跑法：node test_alloc_audit.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.fetch = (u) => Promise.resolve({
  json: () => Promise.resolve(JSON.parse(fs.readFileSync(path.resolve(__dirname, String(u).split("?")[0]), "utf8"))),
});
require("./js/core.js");
require("./js/outpost.js");
require("./js/boxes.js");
require("./js/scenarios.js");

const C = global.NikkeCore, S = global.NikkeScenarios, R = C.RESOURCES;
const DEFS = require("./data/box_definitions.json");
/* 收益与单级成本同量级：1 小时箱 = 1 级，才能让网格同时命中可达与不可达两侧 */
const INC = { credit: 1000, battle_data: 1000, core_dust: 1000 };
const PER_LEVEL = { credit: 1000, battle_data: 1000, core_dust: 1000 };
const FIXED_KEYS = { 芯尘盒: ["core_dust"], 信用点盒: ["credit"], 战斗数据辑盒: ["battle_data"], 成长套组: R };

const res = (credit, battle_data, core_dust) => ({ credit, battle_data, core_dust });

/* 由真实箱型定义生成自选箱实例：hours 类选项按「小时 × 每小时收益」折算 */
function selectable(name, quantity) {
  const def = DEFS[name];
  if (!def) throw new Error("箱型未定义：" + name);
  return {
    name, quantity,
    options: def.options.map(o => o.resource === undefined
      ? o
      : { label: o.resource === "credit" ? "信用点" : o.resource === "battle_data" ? "战斗数据辑" : "芯尘",
          mode: "hours", rewards: { [o.resource]: o.hours * INC[o.resource] } }),
  };
}

function snapshot({ pref, ark, growth, chal, fixed }) {
  return {
    recorded_at: new Date("2026-12-08T00:00:00"),
    current_sync_level: 500, target_sync_level: 505, alternate_target_level: 510,
    base_level: 500, income_per_hour: { ...INC },
    future_base_level: 500, future_income_per_hour: { ...INC },
    main_story_open_at: null,
    bare_resources: res(0, 0, 0),
    daily_wipeout_count: 1, wipeout_hours_each: 2, completed_wipeouts_today: 1, daily_full: true,
    extra_daily: res(0, 0, 0),
    fixed_boxes: fixed,
    selectable_boxes: [
      selectable("方舟官方补给物资Ⅰ", ark),
      selectable("30天成长补给箱", growth),
      { name: "挑战者成长宝箱", quantity: chal, options: [
        { label: "战斗数据辑", mode: "units", rewards: { battle_data: 88458 } },
        { label: "芯尘", mode: "units", rewards: { core_dust: 16 } },
      ] },
    ],
    challenger_pref: pref,
    upgrade_cost: { per_level: { ...PER_LEVEL }, tiers: [] },
    stage_clear_resources: res(0, 0, 0),
    activities: [], monthly_card: false, keep_one_box: false,
  };
}

/* 独立重算：把方案明细翻译回资源，再和 costForLevels 比 */
function auditOne(s, plan) {
  if (!plan) return "求解返回 null";
  const hours = res(0, 0, 0), units = res(0, 0, 0);
  let total = 0, valid = true;
  const rows = (plan.selectable || []).slice();
  for (const [name, map] of Object.entries(plan.fixed_used || {})) {
    if (!FIXED_KEYS[name]) return "未知固定箱 " + name;
    for (const [h, n] of Object.entries(map)) {
      if (!Number.isInteger(n) || n <= 0) return `固定箱 ${name}/${h}h 数量非正整数：${n}`;
      if (n > (s.fixed_boxes[name] || {})[h]) return `固定箱 ${name}/${h}h 超库存：用 ${n}`;
      for (const r of FIXED_KEYS[name]) hours[r] += Number(h) * n;
    }
  }
  for (const box of s.selectable_boxes) {
    if (box.quantity <= 0) continue;
    const i = rows.findIndex(row => row.name === box.name);
    if (i === -1) return "方案缺自选箱行：" + box.name;
    const [row] = rows.splice(i, 1);
    let used = 0;
    for (const [label, n] of Object.entries(row.choices || {})) {
      const opt = box.options.find(o => o.label === label);
      if (!opt) return `${box.name} 未知选项 ${label}`;
      if (!Number.isInteger(n) || n <= 0) return `${box.name}/${label} 数量非正整数：${n}`;
      for (const r of R) (opt.mode === "units" ? units : hours)[r] += (opt.rewards[r] || 0) * n;
      used += n;
    }
    if (used > box.quantity) return `${box.name} 超库存：用 ${used} / 有 ${box.quantity}`;
    if (used !== row.used) return `${box.name} used 字段与明细不符`;
    if (row.keep !== box.quantity - used) return `${box.name} keep 不等于剩余`;
    total += used;
  }
  if (rows.length) return "方案含未定义的自选箱行";
  if (total !== plan.boxes_used) return "boxes_used 与明细总数不符";

  const need = C.costForLevels(s, s.current_sync_level, plan.target_steps);
  const gap = {};
  for (const r of R) {
    const v = hours[r] * s.income_per_hour[r];
    gap[r] = Math.max(0, need[r] - s.bare_resources[r]
      - Math.floor(v + Math.min(1e-9, Math.abs(v) * Number.EPSILON)) - units[r]);
  }
  const mismatch = R.filter(r => Math.abs(gap[r] - (plan.remaining_shortage || {})[r]) > 0);
  if (mismatch.length) return "缺口重算不一致：" + mismatch.join(",");
  if (plan.feasible !== R.every(r => gap[r] === 0)) return "可达性与重算缺口矛盾";
  return null;
}

const PREFS = ["auto", "dust", "battle"];
const STEPS = [2, 5, 10, 20, 40];
const QTY = [0, 1, 2, 3, 4];
const FIXED_SETS = [
  {},
  { 芯尘盒: { 2: 3, 1: 7 }, 信用点盒: { 1: 9 }, 战斗数据辑盒: { 8: 2, 1: 5 }, 成长套组: { 1: 4 } },
];

let cases = 0, fail = 0, feasibleCount = 0;
const failures = [];
const started = Date.now();
for (const pref of PREFS) for (const steps of STEPS)
  for (const ark of QTY) for (const growth of QTY) for (const chal of QTY) for (const fixed of FIXED_SETS) {
    const s = snapshot({ pref, ark, growth, chal, fixed });
    const plan = S.planForTarget(s, s.current_sync_level + steps, "now");
    cases++;
    if (plan && plan.feasible) feasibleCount++;
    const err = auditOne(s, plan);
    if (err) { fail++; if (failures.length < 10) failures.push({ pref, steps, ark, growth, chal, fixed: !!Object.keys(fixed).length, err }); }
  }

console.log(`=== test_alloc_audit ===`);
console.log(`网格 ${cases} 组（其中可达 ${feasibleCount} 组），失败 ${fail} 组，耗时 ${Date.now() - started} ms`);
failures.forEach((f, i) => console.log(`  ${i + 1}) ${JSON.stringify(f)}`));
process.exit(fail ? 1 : 0);

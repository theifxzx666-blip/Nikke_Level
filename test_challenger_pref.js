/* test_challenger_pref.js — 挑战者箱「自动择优 / 手动优先」口径回归
 *
 * 覆盖自动择优、手动严格限向、未用库存保留和多堆分配。
 *
 * 跑法：node test_challenger_pref.js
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
const B = global.NikkeBoxes;

let pass = 0, fail = 0;
const failures = [];
function eq(a, b, label) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) pass++;
  else { fail++; failures.push(label + " → 实际 " + JSON.stringify(a) + " / 期望 " + JSON.stringify(b)); }
}

/* 合成快照：1 级消耗 = 每项 1000、收益 1/h，方便手算 */
function snap(over) {
  return Object.assign({
    recorded_at: new Date("2026-11-20T00:00:00"),
    current_sync_level: 100,
    target_sync_level: 101,
    alternate_target_level: 101,
    base_level: 500,
    income_per_hour: { credit: 1, battle_data: 1, core_dust: 1 },
    future_base_level: 500,
    future_income_per_hour: { credit: 1, battle_data: 1, core_dust: 1 },
    main_story_open_at: null,
    bare_resources: { credit: 0, battle_data: 0, core_dust: 0 },
    daily_wipeout_count: 1,
    wipeout_hours_each: 2,
    completed_wipeouts_today: 1,
    daily_full: true,
    extra_daily: { credit: 0, battle_data: 0, core_dust: 0 },
    fixed_boxes: {},
    selectable_boxes: [
      { name: "挑战者成长宝箱", quantity: 1, options: [
        { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "units" },
        { label: "芯尘", rewards: { core_dust: 1000 }, mode: "units" },
      ] },
      { name: "方舟官方补给物资Ⅰ", quantity: 1, options: [
        { label: "芯尘", rewards: { core_dust: 1000 }, mode: "hours" },
        { label: "信用点", rewards: { credit: 1000 }, mode: "hours" },
        { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "hours" },
      ] },
    ],
    challenger_pref: "auto",
    upgrade_cost: { per_level: { credit: 1000, battle_data: 1000, core_dust: 1000 }, tiers: [] },
    stage_clear_resources: { credit: 0, battle_data: 0, core_dust: 0 },
    activities: [], monthly_card: false, keep_one_box: false,
  }, over || {});
}

function chalPick(plan) {
  const it = (plan.selectable || []).find((p) => p.name.indexOf("挑战") >= 0);
  if (!it) return null;
  const keys = Object.keys(it.choices || {}).filter((k) => it.choices[k] > 0);
  return keys.length ? keys[0] : "(未选)";
}

// A：两方都可达 → 芯尘
{
  const s = snap({ bare_resources: { credit: 5000, battle_data: 5000, core_dust: 0 } });
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(p.feasible, true, "A 可达");
  eq(chalPick(p), "芯尘", "A 两方都可达 → 芯尘");
}

// B：只有战斗能达成 → 战斗
{
  const s = snap({
    bare_resources: { credit: 5000, battle_data: 0, core_dust: 5000 },
    upgrade_cost: { per_level: { credit: 1000, battle_data: 2000, core_dust: 1000 }, tiers: [] },
  });
  s.selectable_boxes[1] = { name: "方舟官方补给物资Ⅰ", quantity: 1, options: [
    { label: "信用点", rewards: { credit: 1000 }, mode: "hours" },
    { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "hours" },
  ] };
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(p.feasible, true, "B 可达");
  eq(chalPick(p), "战斗数据辑", "B 只有战斗能达成 → 战斗");
}

// E：芯尘已被裸资源覆盖 → 不该为「优先芯尘」白开箱子
{
  const s = snap({ bare_resources: { credit: 5000, battle_data: 0, core_dust: 5000 } });
  s.selectable_boxes[1] = { name: "方舟官方补给物资Ⅰ", quantity: 1, options: [
    { label: "信用点", rewards: { credit: 1000 }, mode: "hours" },
    { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "hours" },
  ] };
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(p.feasible, true, "E 可达");
  eq(chalPick(p), "(未选)", "E 芯尘已够 → 不为无关的挑战者箱强行开箱");
}

// C：手动芯尘优先
{
  const s = snap({ bare_resources: { credit: 5000, battle_data: 0, core_dust: 0 }, challenger_pref: "dust" });
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(chalPick(p), "芯尘", "C 手动芯尘优先");
}

// D：手动限向；战斗数据有缺口时选战斗，没有缺口时保留，绝不改选芯尘。
{
  const s = snap({ bare_resources: { credit: 5000, battle_data: 0, core_dust: 0 }, challenger_pref: "battle" });
  let p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(chalPick(p), "战斗数据辑", "D 手动战斗优先");
  eq(p.feasible, true, "D 方舟补芯尘仍可达");
  s.selectable_boxes.pop();
  s.bare_resources.battle_data = 5000;
  p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(chalPick(p), "(未选)", "D 指定战斗但战斗无缺口 → 保留");
  eq(p.feasible, false, "D 手动方向不能换芯尘凑成可达");
}

// 多堆可能同名且选项顺序相反，不能借用前一堆的奖励方向或重复填同一缺口。
{
  const s = snap({ bare_resources: { credit: 1000, battle_data: 0, core_dust: 0 } });
  const a = s.selectable_boxes[0];
  const b = { ...a, options: a.options.slice().reverse() };
  s.selectable_boxes = [a, b];
  const solve = () => B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  const original = JSON.stringify(s.selectable_boxes);
  let p = solve();
  eq(p.feasible, true, "多堆 auto 可分选战斗和芯尘");
  eq(p.selectable.flatMap(row => Object.keys(row.choices)).sort(), ["战斗数据辑", "芯尘"], "多堆 auto 奖励");
  s.challenger_pref = "dust";
  p = solve();
  eq(p.feasible, false, "多堆手动芯尘不能补战斗");
  eq(p.selectable.reduce((sum, row) => sum + row.used, 0), 1, "多堆逐堆扣减，只开一箱");
  eq(p.selectable.flatMap(row => Object.keys(row.choices)), ["芯尘"], "手动按奖励而不是共享下标");
  eq(B.challengerUnitsResources(s), { credit: 0, battle_data: 0, core_dust: 2000 }, "全开折算也逐堆限向");
  eq(JSON.stringify(s.selectable_boxes), original, "求解不改写库存");
  s.upgrade_cost.per_level.core_dust = 2000;
  p = solve();
  eq(p.selectable.map(row => row.choices), [{ 芯尘: 1 }, { 芯尘: 1 }], "有缺口时两堆都选芯尘，包括反序堆");
  eq(p.remaining_shortage, { credit: 0, battle_data: 1000, core_dust: 0 }, "多堆扣减后的真实缺口");
  s.challenger_pref = "auto";
  s.selectable_boxes = [{ ...a, quantity: 3 }];
  s.upgrade_cost.per_level.core_dust = 1000;
  p = solve();
  eq(p.feasible, true, "同一堆 auto 允许混选");
  eq(p.selectable[0], { name: a.name, used: 2, keep: 1, choices: { 芯尘: 1, 战斗数据辑: 1 } }, "同堆两方向合计只扣两箱");
}

/* F：智能配平不能把无关的挑战者箱全部开掉（用户报障复现）
   只缺信用点时，战斗数据/芯尘都有余量；挑战者箱不提供信用点，必须保留，
   不能因为“开箱顺序①全开”白白消耗掉 10 个二选一箱。 */
{
  const s = snap({
    bare_resources: { credit: 0, battle_data: 5000, core_dust: 5000 },
    selectable_boxes: [
      { name: "挑战者成长宝箱", quantity: 10, options: [
        { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "units" },
        { label: "芯尘", rewards: { core_dust: 1000 }, mode: "units" },
      ] },
      { name: "方舟官方补给物资Ⅰ", quantity: 10, options: [
        { label: "信用点", rewards: { credit: 1000 }, mode: "hours" },
        { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "hours" },
      ] },
    ],
  });
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  eq(p.feasible, true, "F 只缺信用点仍可达");
  const chal = (p.selectable || []).find((x) => x.name.indexOf("挑战") >= 0);
  eq(chal && chal.used, 0, "F 只缺信用点 → 挑战者箱应全部保留");
  eq(chal && chal.keep, 10, "F 挑战者箱保留 10 个");
}

/* G：挑战者箱只开够缺口的数量，多余箱保留 */
{
  const s = snap({
    bare_resources: { credit: 5000, battle_data: 0, core_dust: 5000 },
    selectable_boxes: [
      { name: "挑战者成长宝箱", quantity: 10, options: [
        { label: "战斗数据辑", rewards: { battle_data: 1000 }, mode: "units" },
        { label: "芯尘", rewards: { core_dust: 1000 }, mode: "units" },
      ] },
    ],
  });
  const p = B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour);
  const chal = (p.selectable || []).find((x) => x.name.indexOf("挑战") >= 0);
  eq(p.feasible, true, "G 只缺 1000 战斗数据仍可达");
  eq(chal && chal.used, 1, "G 挑战者箱只开 1 个");
  eq(chal && chal.keep, 9, "G 多余挑战者箱保留 9 个");
}

// 474→475 真实成本、时产与箱定义；独立重放每堆库存和两种计价。
const C = global.NikkeCore;
const R = C.RESOURCES;
const res = (credit, battle_data, core_dust) => ({ credit, battle_data, core_dust });
const opt = (label, r, n, mode = "hours") => ({ label, mode, rewards: { [r]: n } });
const hoursBox = (name, quantity, h) => ({ name, quantity, options: [
  opt("芯尘", "core_dust", h), opt("信用点", "credit", 3 * h), opt("战斗数据辑", "battle_data", h),
] });
const challenger = quantity => ({ name: "挑战者成长宝箱", quantity, options: [
  opt("战斗数据辑", "battle_data", 88458, "units"), opt("芯尘", "core_dust", 16, "units"),
] });
const ark = quantity => hoursBox("方舟官方补给物资Ⅰ", quantity, 1);
const growth = quantity => hoursBox("30天成长补给箱", quantity, 10);
const fixedKeys = { 芯尘盒: ["core_dust"], 信用点盒: ["credit"], 战斗数据辑盒: ["battle_data"], 成长套组: R };
const solve = (s, force) => B.optimizeSelectableForTarget(s, s.bare_resources, 1, s.income_per_hour, force);
function replay(s, p, label) {
  const rows = p.selectable.slice(), hours = res(0, 0, 0), units = res(0, 0, 0);
  let valid = true, total = 0;
  for (const [name, map] of Object.entries(p.fixed_used)) {
    for (const [h, n] of Object.entries(map)) {
      valid &&= Number.isInteger(n) && n > 0 && n <= s.fixed_boxes[name]?.[h];
      for (const r of fixedKeys[name]) hours[r] += Number(h) * n;
    }
  }
  for (const box of s.selectable_boxes.filter(b => b.quantity > 0)) {
    const index = rows.findIndex(row => row.name === box.name);
    if (index === -1) { valid = false; continue; }
    const [row] = rows.splice(index, 1);
    let used = 0;
    for (const [key, n] of Object.entries(row.choices)) {
      const option = box.options.find(o => o.label === key);
      valid &&= !!option && Number.isInteger(n) && n > 0;
      if (!option) continue;
      for (const r of R) (option.mode === "units" ? units : hours)[r] += (option.rewards[r] || 0) * n;
      used += n;
    }
    valid &&= used === row.used && row.keep === box.quantity - used && row.keep >= 0;
    total += used;
  }
  eq(valid && !rows.length && total === p.boxes_used, true, label + " 逐堆库存守恒");
  const expected = C.costForLevels(s, s.current_sync_level, p.target_steps);
  for (const r of R) {
    const v = hours[r] * s.income_per_hour[r];
    expected[r] = Math.max(0, expected[r] - s.bare_resources[r] - Math.floor(v + Math.min(1e-9, Math.abs(v) * Number.EPSILON)) - units[r]);
  }
  eq(p.remaining_shortage, expected, label + " 明细重放缺口");
  eq(p.feasible, R.every(r => !expected[r]), label + " 明细重放可达性");
}

{
  const s = snap({ current_sync_level: 474, income_per_hour: res(57240, 570180, 88),
    upgrade_cost: require("./data/level_cost_table.json"), bare_resources: res(6925856, 67170726, 12984),
    selectable_boxes: [ark(2), growth(1), challenger(3)] });
  const p = solve(s);
  eq(p.needed, res(7441016, 67170726, 13000), "474→475 真实成本");
  eq(p.selectable.map(row => [row.used, row.keep, row.choices]), [
    [1, 2, { 芯尘: 1 }], [0, 2, {}], [1, 0, { 信用点: 1 }],
  ], "474→475 只开一挑战者芯尘和一30天信用点");
  replay(s, p, "474→475 挑战者方案");
  const settled = global.NikkeScenarios.planForTarget(s, 475, "now");
  eq(settled, p, "474→475 场景入口与分配器一致");
  eq(settled.balance, res(6925856 + 30 * 57240 - 7441016, 0, 0), "结算保留开箱溢出，定量芯尘恰好用完");
  for (const n of [100, 101]) {
    s.selectable_boxes = [ark(n), growth(n), challenger(3)];
    const q = solve(s);
    eq(q.selectable.map(row => row.choices), [{ 芯尘: 1 }, {}, { 信用点: 1 }], `三类箱同时启用，方舟和30天库存均为 ${n}`);
    replay(s, q, `三类箱 ${n}`);
  }
  s.selectable_boxes = [ark(2), growth(1), challenger(3)];
  const forced = solve(s, 0);
  eq(forced.selectable[0].choices, {}, "显式 force=0 不切到芯尘，也不浪费战斗箱");
  eq(forced.selectable[1].choices, { 芯尘: 1 }, "显式 force=0 由方舟补芯尘");
  replay(s, forced, "显式 force=0");

  s.bare_resources = res(5723816, 66030366, 13000);
  for (const n of [2, 100, 101]) {
    s.selectable_boxes = [ark(n), growth(1), challenger(0)];
    const q = solve(s);
    eq(q.selectable.map(row => [row.used, row.choices]), [[2, { 战斗数据辑: 2 }], [1, { 信用点: 1 }]],
      `方舟库存 ${n}：两方舟战斗、一30天信用点`);
    replay(s, q, `方舟库存 ${n}`);
  }
  s.bare_resources.battle_data--;
  s.selectable_boxes = [ark(2), growth(1), challenger(0)];
  const impossible = solve(s);
  eq(impossible.feasible, false, "再少 1 战斗数据、库存不变 → 不可达");
  replay(s, impossible, "恰差 1 战斗数据");
}

// 固定和不同自选堆合并取整，units 不参与小时乘法也不被 floor。
{
  const s = snap({ income_per_hour: res(0.6, 0.6, 0.6), bare_resources: res(0, 0, 0),
    upgrade_cost: { per_level: res(1, 1, 2), tiers: [] },
    fixed_boxes: { 成长套组: { 1: 1 } },
    selectable_boxes: [{ name: "追加小时箱", quantity: 1, options: [{ label: "三资源", mode: "hours", rewards: res(1, 1, 1) }] },
      { name: "独立数量箱", quantity: 1, options: [opt("芯尘", "core_dust", 1, "units")] }] });
  eq(B.fixedBoxResources(s, s.income_per_hour), res(0, 0, 0), "固定箱不足一单位不虚报");
  const p = solve(s);
  eq(p.feasible, true, "固定与自选各 0.6 小时产量合并后进位，另加 1 units");
  eq(p.fixed_used, { 成长套组: { 1: 1 } }, "固定套组每堆只扣一次");
  replay(s, p, "三资源统一 floor");
  s.fixed_boxes = { 成长套组: { 1: 2 } };
  eq(B.fixedFillGaps(s, res(1.1, 1, 1), s.income_per_hour),
    { used: { 成长套组: { 1: 2 } }, remaining_shortage: res(0.10000000000000009, 0, 0) }, "固定箱按 floor 后的真实小数缺口");
  s.selectable_boxes = [{ name: "独立小数 units", quantity: 1, options: [opt("芯尘", "core_dust", 0.5, "units")] }];
  s.upgrade_cost.per_level = res(0, 0, 1.5);
  s.income_per_hour = res(0, 0, 0.6);
  const q = solve(s);
  eq(q.feasible, true, "独立小数 units 保留原值");
  replay(s, q, "小数 units");
}

// 同堆重名无法从 choices 重放，连已锁定的旧入口明细也必须拒绝。
for (const label of ["同名", "__proto__"]) {
  const bad = challenger(1);
  bad.options.forEach(o => { o.label = label; });
  const s = snap({ selectable_boxes: [bad, ark(1), growth(1)], challenger_pref: "dust",
    upgrade_cost: { per_level: res(0, 88458, 16), tiers: [] } });
  const p = solve(s);
  eq([p.feasible, !!p.error, p.boxes_used], [false, true, 0], label + " 主入口拒绝");
  eq(B.challengerUnitsResources(s), res(0, 0, 0), label + " 全开折算拒绝计奖");
  eq(global.NikkeScenarios.planForTarget(s, 101, "now").feasible, false, label + " 场景重放不能覆盖错误");
  const piles = s.selectable_boxes.map(box => ({ box, left: box.quantity, choices: {} }));
  Object.assign(piles[0], { left: 0, choices: { [label]: 1 }, locked: true });
  eq(B.fastThreeTwoFlexiblePlan(piles, res(0, 0, 0), p.needed, {}, s.income_per_hour, 1), null, label + " 快速入口拒绝");
}
{
  const ordinary = { ...challenger(1), name: "普通挑战者纪念箱" };
  const s = snap({ selectable_boxes: [ordinary], challenger_pref: "dust",
    upgrade_cost: { per_level: res(0, 88458, 0), tiers: [] } });
  eq(B.challengerUnitsResources(s), res(0, 0, 0), "普通双 units 箱不参与挑战者折算");
  for (const force of [undefined, 1]) {
    const p = solve(s, force);
    eq([p.feasible, p.selectable[0].choices], [true, { 战斗数据辑: 1 }], "普通双 units 箱不受手动或显式限向");
    replay(s, p, "普通双 units 箱");
  }
}

// 旧快速入口：传入的已用挑战者箱不能回写、重开或替换已选项。
{
  const inc = res(57240, 570180, 88);
  const boxes = [{ box: ark(101), left: 101, choices: {} }, { box: growth(1), left: 1, choices: {} },
    { box: challenger(3), left: 2, choices: { 芯尘: 1 }, locked: true }];
  const original = JSON.stringify(boxes);
  const solveFast = gap => B.fastThreeTwoFlexiblePlan(boxes, gap, res(7441000, 67170000, 13000), {}, inc, 1);
  const p = solveFast(res(515160, 0, 0));
  eq(p.selectable[0], { name: "挑战者成长宝箱", used: 1, keep: 2, choices: { 芯尘: 1 } }, "旧快速接口保留已选芯尘及剩余两箱");
  eq(solveFast(res(515160, 0, 50000)), null, "快速接口不可达返回 null");
  eq(JSON.stringify(boxes), original, "快速接口成功和失败都不改输入");
}

// 固定种子的穷举对拍：小库存随机组合，独立枚举每箱不选或选一项。
{
  let seed = 474, oracleOk = true, detail;
  const rnd = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % n;
  for (let i = 0; i < 240; i++) {
    const inc = res(rnd(9) / 2, rnd(9) / 2, rnd(9) / 2);
    const need = res(rnd(16), rnd(16), rnd(16));
    const pref = ["auto", "dust", "battle"][i % 3];
    const s = snap({ income_per_hour: inc, upgrade_cost: { per_level: need, tiers: [] }, challenger_pref: pref,
      fixed_boxes: { 成长套组: { 1: rnd(3) } }, selectable_boxes: [ark(rnd(3)), growth(rnd(3)),
        { name: "挑战者成长宝箱", quantity: rnd(3), options: [opt("芯尘", "core_dust", 1 + rnd(7), "units"),
          opt("战斗数据辑", "battle_data", 1 + rnd(7), "units")] }] });
    const sequence = s.selectable_boxes.flatMap(box => Array.from({ length: box.quantity }, () =>
      box.options.filter(o => o.mode !== "units" || pref === "auto" || o.rewards[pref === "dust" ? "core_dust" : "battle_data"])));
    let min = Infinity;
    function enumerate(j, used, h, u) {
      if (used >= min) return;
      if (j === sequence.length) {
        if (R.every((r, k) => Math.floor(h[k] * inc[r]) + u[k] >= need[r])) min = used;
        return;
      }
      enumerate(j + 1, used, h, u);
      for (const o of sequence[j]) {
        const v = R.map(r => o.rewards[r] || 0);
        if (o.mode === "units") enumerate(j + 1, used + 1, h, u.map((n, k) => n + v[k]));
        else enumerate(j + 1, used + 1, h.map((n, k) => n + v[k]), u);
      }
    }
    enumerate(0, 0, R.map(() => s.fixed_boxes.成长套组[1]), [0, 0, 0]);
    const p = solve(s);
    if (p.feasible !== Number.isFinite(min) || (p.feasible && p.boxes_used !== min)) {
      oracleOk = false; detail = { i, min, p }; break;
    }
  }
  eq(oracleOk ? true : detail, true, "240 组穷举对拍：可达性与最少自选箱数");
}

// 单次计时只覆盖场景求解，排除加载和测试准备。
{
  const s = snap({ current_sync_level: 489, challenger_pref: "dust", income_per_hour: res(59860, 600440, 91.95),
    bare_resources: res(66605000, 302000000, 13591), upgrade_cost: require("./data/level_cost_table.json"),
    fixed_boxes: { 芯尘盒: { 24: 30, 12: 26, 8: 7, 4: 1, 2: 315, 1: 1432 },
      信用点盒: { 24: 9, 12: 5, 8: 11, 2: 149, 1: 1684 }, 战斗数据辑盒: { 24: 2, 12: 3, 8: 2, 2: 102, 1: 824 }, 成长套组: { 1: 8 } },
    selectable_boxes: [ark(1159), growth(56), challenger(1125)] });
  Object.assign(s, { recorded_at: new Date(2026, 8, 2), main_story_open_at: new Date(2026, 9, 14),
    target_sync_level: 549, alternate_target_level: 521, base_level: 518, future_base_level: 535,
    future_income_per_hour: res(61110, 614880, 102.41), stage_clear_resources: res(15193200, 45113600, 370) });
  const need = C.costForLevels(s, 489, 60), fixed = B.fixedBoxResources(s, s.income_per_hour);
  const tight = { ...s, bare_resources: Object.fromEntries(R.map((r, i) => [r,
    need[r] - fixed[r] - Math.floor([355 * 3, 505, 1038][i] * s.income_per_hour[r])])) };
  const tick = process.hrtime.bigint();
  const tightPlan = global.NikkeScenarios.planForTarget(tight, 549, "now");
  console.log("同库存临界单算", (Number(process.hrtime.bigint() - tick) / 1e6).toFixed(2), "ms");
  eq(tightPlan.selectable.map(row => row.used), [1029, 1159, 56], "临界库存最少 2244 箱");
  replay(tight, tightPlan, "临界库存");
  const start = process.hrtime.bigint();
  const now = global.NikkeScenarios.planForTarget(s, 549, "now");
  console.log("489→549 手动芯尘单算", (Number(process.hrtime.bigint() - start) / 1e6).toFixed(2), "ms");
  eq(now.feasible, false, "默认资源当前不能升到 549");
  replay(s, now, "默认资源 489→549");
  const full = process.hrtime.bigint();
  const result = global.NikkeScenarios.evaluate(s);
  console.log("489→549 完整场景", (Number(process.hrtime.bigint() - full) / 1e6).toFixed(2), "ms");
  eq([result.selectable.level, result.future_main_story.result.level], [515, 524], "默认当前及开放日可达等级");
}

console.log("=== test_challenger_pref ===");
console.log("通过 " + pass + " 项，失败 " + fail + " 项");
failures.forEach((f, i) => console.log("  " + (i + 1) + ") " + f));
process.exit(fail ? 1 : 0);

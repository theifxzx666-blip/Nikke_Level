/* 推图收益（stage_clear_resources）口径 + 目标不可达时的「最优均衡」回退 —— 回归验证
   口径（2026-10-14 统一）：
     现状（now）   = 裸资源，**不含**推图收益（项目铁律 5）
     开放日（future）= 裸资源 + 等待期自然积累 + 推图收益 **×1**
   此前 boxes.js 的 optimizeSelectableForTarget / fixedBoxesNeeded 内部又叠了一次推图收益，
   与调用方叠加成 ×2 —— 表现为「达成目标方案」凭空多一份推图收益、漏开信用点箱。
   运行：node test_stage_clear.js   （期望 ALL STAGE-CLEAR TESTS PASSED） */
"use strict";
const fs = require("fs");
const path = require("path");

global.fetch = function (url) {
  const p = path.resolve(__dirname, String(url));
  return Promise.resolve({ json: () => Promise.resolve(JSON.parse(fs.readFileSync(p, "utf8"))) });
};

require("./js/core.js");
require("./js/outpost.js");
require("./js/events.js");
require("./js/boxes.js");
require("./js/scenarios.js");
const C = global.NikkeCore, S = global.NikkeScenarios, B = global.NikkeBoxes, EV = global.NikkeEvents;

let fail = 0;
function chk(name, actual, expect) {
  const ok = JSON.stringify(actual) === JSON.stringify(expect);
  console.log((ok ? "PASS " : "FAIL ") + name + "  actual=" + JSON.stringify(actual) + "  expect=" + JSON.stringify(expect));
  if (!ok) fail++;
}
function truthy(name, cond, detail) {
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? "  (" + detail + ")" : ""));
  if (!cond) fail++;
}

const D = (s) => new Date(s + "T00:00:00");
const ZERO = () => ({ credit: 0, battle_data: 0, core_dust: 0 });

/* 用户真实数据（2026-10-14 导出快照的等价内联版）：517 级、目标 521、后续目标 541 */
function makeSnapshot(extra) {
  return Object.assign({
    recorded_at: D("2026-10-13"),
    current_sync_level: 517,
    target_sync_level: 521,
    alternate_target_level: 541,
    base_level: 559,
    income_per_hour: { credit: 64870, battle_data: 657790, core_dust: 107.56 },
    future_base_level: 589,
    future_income_per_hour: { credit: 64870, battle_data: 657790, core_dust: 107.56 },
    main_story_open_at: D("2026-11-15"),
    bare_resources: { credit: 6595000, battle_data: 128000000, core_dust: 6811 },
    daily_wipeout_count: 4, wipeout_hours_each: 2,
    completed_wipeouts_today: 4, daily_full: true,
    extra_daily: ZERO(),
    fixed_boxes: {
      "芯尘盒":       { 1: 363, 2: 30, 4: 0, 8: 0, 12: 2, 24: 0 },
      "信用点盒":     { 1: 195, 2: 30, 4: 0, 8: 4, 12: 2, 24: 0 },
      "战斗数据辑盒": { 1: 163, 2: 120, 4: 0, 8: 3, 12: 2, 24: 0 },
      "成长套组":     { 1: 0, 2: 0, 4: 0, 8: 0, 12: 0, 24: 0 },
    },
    selectable_boxes: [
      { name: "方舟官方补给物资Ⅰ", quantity: 211, options: [
        { label: "芯尘", rewards: { core_dust: 1 }, mode: "hours" },
        { label: "信用点", rewards: { credit: 3 }, mode: "hours" },
        { label: "战斗数据辑", rewards: { battle_data: 1 }, mode: "hours" }] },
      { name: "30天成长补给箱", quantity: 6, options: [
        { label: "芯尘", rewards: { core_dust: 10 }, mode: "hours" },
        { label: "信用点", rewards: { credit: 30 }, mode: "hours" },
        { label: "战斗数据辑", rewards: { battle_data: 10 }, mode: "hours" }] },
      { name: "挑战者成长宝箱", quantity: 0, options: [
        { label: "战斗数据辑", rewards: { battle_data: 88458 }, mode: "units" },
        { label: "芯尘", rewards: { core_dust: 16 }, mode: "units" }] },
    ],
    // tiers 内的 credit / battle_data 单位是 K（core.js 内部 ×1000），红球为个
    upgrade_cost: { tiers: [
      { level: 451, credit: 7441, battle_data: 67170, core_dust: 13000 },
      { level: 501, credit: 8185, battle_data: 72544, core_dust: 14000 },
      { level: 551, credit: 9003, battle_data: 78347, core_dust: 15000 },
    ] },
    stage_clear_resources: { credit: 14305500, battle_data: 49250000, core_dust: 950 },
    activities: [], monthly_card: false, keep_one_box: false,
  }, extra || {});
}

/* 把方案条目压成 {boxName: {choiceLabel: count}}，便于逐值比较 */
function choicesOf(plan) {
  const out = {};
  ((plan && plan.selectable) || []).filter((p) => p.used > 0).forEach((p) => {
    out[p.name] = {};
    Object.keys(p.choices || {}).forEach((k) => { if (p.choices[k]) out[p.name][k] = p.choices[k]; });
  });
  return out;
}
const levelWith = (snap, res) => snap.current_sync_level + C.affordableLevels(res, snap, snap.current_sync_level);

function checkScenarioBoundaries() {
  const ark = makeSnapshot().selectable_boxes[0];
  const card = makeSnapshot().selectable_boxes[1];
  const boundary = {
    recorded_at: D("2026-01-01"), main_story_open_at: new Date("2026-01-02T12:00:00"),
    current_sync_level: 1, target_sync_level: 3, alternate_target_level: 2,
    future_base_level: 2, daily_wipeout_count: 0, wipeout_hours_each: 0,
    income_per_hour: { credit: 1.95, battle_data: 2.95, core_dust: 91.95 },
    future_income_per_hour: { credit: 1.95, battle_data: 2.95, core_dust: 91.95 },
    bare_resources: ZERO(), stage_clear_resources: ZERO(), activities: [],
    fixed_boxes: { "成长套组": { 1: 1 } },
    selectable_boxes: [Object.assign({}, ark, { quantity: 1 }), Object.assign({}, card, { quantity: 1 })],
  };
  for (const [dustCost, bareDust, expectedSteps] of [[603, 0, 2], [604, 0, 1], [604, 1, 2]]) {
    const snap = Object.assign({}, boundary, {
      bare_resources: { credit: 0, battle_data: 0, core_dust: bareDust },
      upgrade_cost: { tiers: [
        { level: 1, credit: 0, battle_data: 0, core_dust: 500 },
        { level: 2, credit: 0, battle_data: 0, core_dust: dustCost },
      ] },
    });
    const r = S.evaluate(snap);
    const tag = "目标需 " + (500 + dustCost) + " 芯尘 / 裸 " + bareDust;
    chk(tag + "：固定箱三资源分别取整", r.fixed.fixed, { credit: 1, battle_data: 2, core_dust: 91 });
    chk(tag + "：固定 1h + 方舟 1h + 30天 10h 合计得 1103 芯尘", r.per_resource._res.selectable,
      { credit: 66, battle_data: 35, core_dust: 1103 + bareDust });
    chk(tag + "：二分结果等级与步数", [r.selectable.level, r.selectable.steps], [1 + expectedSteps, expectedSteps]);
    chk(tag + "：目标方案精确缺口", r.target_selectable_now.remaining_shortage.core_dust, expectedSteps === 2 ? 0 : 1);
  }

  const units = { name: "固定数值测试箱", quantity: 1, options: [{ label: "芯尘", mode: "units", rewards: { core_dust: 16 } }] };
  const withUnits = Object.assign({}, boundary, {
    selectable_boxes: boundary.selectable_boxes.concat(units),
    upgrade_cost: { per_level: { credit: 0, battle_data: 0, core_dust: 559.6 } },
  });
  const u = S.evaluate(withUnits);
  chk("固定数值在小时箱统一取整后再加", u.per_resource._res.selectable.core_dust, 1119);
  chk("1119.2 的缺口不能用 1119.4 的未取整奖励达成", [u.selectable.level, u.target_selectable_now.feasible], [2, false]);
  truthy("目标方案按实际取整后还差 0.2", Math.abs(u.target_selectable_now.remaining_shortage.core_dust - 0.2) < 1e-9);
}

function checkOpeningDay() {
  const ark = makeSnapshot().selectable_boxes[0];
  const base = Object.assign(makeSnapshot(), {
    recorded_at: D("2026-01-01"), main_story_open_at: new Date("2026-01-02T12:00:00"),
    current_sync_level: 1, target_sync_level: 2, alternate_target_level: 3,
    bare_resources: { credit: 1, battle_data: 0, core_dust: 0 },
    stage_clear_resources: { credit: 2, battle_data: 0, core_dust: 0 },
    income_per_hour: { credit: 1.5, battle_data: 0, core_dust: 0 },
    future_income_per_hour: { credit: 1.95, battle_data: 0, core_dust: 91.95 },
    daily_wipeout_count: 1, wipeout_hours_each: 2,
    fixed_boxes: {}, selectable_boxes: [Object.assign({}, ark, { quantity: 0 })],
  });
  const previousTemplates = EV.getTemplates();
  EV.setTemplates({ templates: { scenario_boundary: { duration: 2, checkin: [
    { offset_day: 0, reward: { dust: 20, dust_box_1h: 1, ark_box: 1 } },
    { offset_day: 1, reward: { dust: 9999, ark_box: 2 } },
  ] } } });
  try {
    for (const [label, extra, cost, dust, boxName] of [
      ["月卡", { monthly_card: true }, 919, 0, "30天成长补给箱"],
      ["活动", { activities: [{ template: "scenario_boundary", start_date: "2026-01-02" }] }, 203, 20, ark.name],
    ]) {
      const control = Object.assign({}, base, { upgrade_cost: { per_level: { credit: 60, battle_data: 0, core_dust: cost } } });
      const snap = Object.assign({}, control, extra);
      const oldIncomeBetween = C.incomeBetween, oldInject = EV.inject;
      let waits = 0, openingInjections = 0;
      C.incomeBetween = function (...args) { waits++; return oldIncomeBetween.apply(this, args); };
      EV.inject = function (...args) { if (args[2]) openingInjections++; return oldInject.apply(this, args); };
      let r;
      try { r = S.evaluate(snap); }
      finally { C.incomeBetween = oldIncomeBetween; EV.inject = oldInject; }
      const row = r.scenario_f_target.rows[1];
      const f = r.future_main_story;
      chk(label + "：等待只算一次，活动最多按开放日注入一次", [waits, openingInjections], [1, dust ? 1 : 0]);
      chk(label + "：现状与关闭来源的开放日均无法达标",
        [r.scenario_f_target.rows[0].feasible, S.evaluate(control).scenario_f_target.rows[1].feasible], [false, false]);
      chk(label + "：开放日达标，主/备目标行复用全箱等级",
        [row.feasible, row.days, row.level, f.result.level, r.scenario_f_alt.rows[1].feasible, r.scenario_f_alt.rows[1].level],
        [true, 1.5, 2, 2, false, 2]);
      chk(label + "：等待 36h + 1 次完整日歼灭，推图不混入等待收益", row.natural_before_open,
        { credit: 57, battle_data: 0, core_dust: dust });
      chk(label + "：全开前可用量含推图一次和活动固定箱", f.result.resources_before_selectable,
        { credit: 60, battle_data: 0, core_dust: dust ? 111 : 0 });
      chk(label + "：开放日单资源总额不重复入账且排除开放日后奖励", r.per_resource._res.future_selectable,
        { credit: dust ? 65 : 118, battle_data: 0, core_dust: cost });
      chk(label + "：无芯尘自然收益时，不开箱方案仍可返回不可达结果", r.no_box.estimated_at, null);
      chk(label + "：开放日行与目标方案使用同一批到账箱", row.boxes, r.target_selectable_future.selectable);
      chk(label + "：实际开一箱芯尘", row.boxes.find((b) => b.name === boxName).choices, { "芯尘": 1 });
      chk(label + "：直接调用场景 F 与 evaluate 同口径", S.scenarioF(snap, 2).rows[1], row);
    }
  } finally { EV.setTemplates(previousTemplates); }
}

function main() {
  const withStage = makeSnapshot();
  const noStage = makeSnapshot({ stage_clear_resources: ZERO() });

  console.log("--- 1) 现状（now）口径：推图收益一律不计（与 stage 是否为 0 无关） ---");
  const pNowS = S.planForTarget(withStage, 521, "now");
  const pNow0 = S.planForTarget(noStage, 521, "now");
  chk("planForTarget(521,'now') 用箱数相同", pNowS.boxes_used, pNow0.boxes_used);
  chk("planForTarget(521,'now') 分配明细相同", choicesOf(pNowS), choicesOf(pNow0));
  chk("planForTarget(521,'now') 剩余缺口相同", pNowS.remaining_shortage, pNow0.remaining_shortage);
  truthy("planForTarget(521,'now') 确实开了箱（不是「什么都不用开」）", pNowS.boxes_used > 0, "boxes_used=" + pNowS.boxes_used);
  truthy("信用点盒参与开箱（×2 时代的典型症状是漏开信用点盒）",
    !!(pNowS.fixed_used && pNowS.fixed_used["信用点盒"]), JSON.stringify(pNowS.fixed_used));

  const rS = S.evaluate(withStage);
  chk("evaluate().target_selectable_now 与 planForTarget(_, 'now') 同口径",
    choicesOf(rS.target_selectable_now), choicesOf(pNowS));
  chk("现状四档不受推图收益影响（bare/fixed/selectable）",
    [rS.bare.level, rS.fixed.level, rS.selectable.level],
    [S.evaluate(noStage).bare.level, S.evaluate(noStage).fixed.level, S.evaluate(noStage).selectable.level]);
  chk("per_resource 现状三档不受推图收益影响",
    [rS.per_resource.bare, rS.per_resource.fixed, rS.per_resource.selectable],
    [S.evaluate(noStage).per_resource.bare, S.evaluate(noStage).per_resource.fixed, S.evaluate(noStage).per_resource.selectable]);
  chk("box_gain_vs_now 不受推图收益影响",
    rS.future_main_story.box_gain_vs_now, S.evaluate(noStage).future_main_story.box_gain_vs_now);

  console.log("\n--- 2) 开放日（future）口径：推图收益恰好计 1 次 ---");
  // 用「无箱」快照把口径隔离：未来全箱梭哈等级 == 裸资源(开放日) + 推图 ×1
  const noBoxes = {
    fixed_boxes: {
      "芯尘盒": { 1: 0, 2: 0, 4: 0, 8: 0, 12: 0, 24: 0 },
      "信用点盒": { 1: 0, 2: 0, 4: 0, 8: 0, 12: 0, 24: 0 },
      "战斗数据辑盒": { 1: 0, 2: 0, 4: 0, 8: 0, 12: 0, 24: 0 },
      "成长套组": { 1: 0, 2: 0, 4: 0, 8: 0, 12: 0, 24: 0 },
    },
    selectable_boxes: [],
  };
  const s0 = makeSnapshot(noBoxes);
  const f0 = S.futureMainStoryScenario(s0);
  const stage = s0.stage_clear_resources;
  const lvX1 = levelWith(s0, C.addRes(f0.projected_bare, stage));
  const lvX2 = levelWith(s0, C.addRes(f0.projected_bare, { credit: stage.credit * 2, battle_data: stage.battle_data * 2, core_dust: stage.core_dust * 2 }));
  const lvX0 = levelWith(s0, C.addRes(f0.projected_bare, ZERO()));
  chk("开放日全箱梭哈等级 == 裸(开放日) + 推图 ×1", f0.result.level, lvX1);
  // 无箱快照下，_res.future_selectable 应恰好 == 裸(开放日) + 推图 ×1（可用量层面的精确断言，不受等级断档影响）
  const r0 = S.evaluate(s0);
  const fsr0 = r0.per_resource._res.future_selectable;
  C.RESOURCES.forEach((r) => {
    chk("future_selectable." + r + " == 裸(开放日) + 推图 ×1", fsr0[r], f0.projected_bare[r] + stage[r]);
  });
  truthy("确认断言有效：该值 ≠ 推图 ×2",
    C.RESOURCES.every((r) => fsr0[r] !== f0.projected_bare[r] + stage[r] * 2), lvX2 + " 级口径");
  truthy("确认断言有效：该值 ≠ 推图 ×0",
    C.RESOURCES.every((r) => fsr0[r] !== f0.projected_bare[r]), "");
  chk("现状 _res.selectable（无箱时）== 裸资源，不含推图收益", r0.per_resource._res.selectable, s0.bare_resources);
  truthy("确认断言有效：现状该值 ≠ 裸资源 + 推图",
    C.RESOURCES.some((r) => r0.per_resource._res.selectable[r] !== s0.bare_resources[r] + stage[r]), lvX0 + " 级口径");
  truthy("_res.future_selectable 已暴露（供开放日口径折算 1H 箱）",
    !!(rS.per_resource._res && rS.per_resource._res.future_selectable), "");
  const fsr = rS.per_resource._res.future_selectable || {};
  truthy("future_selectable 三资源齐为正数",
    C.RESOURCES.every((k) => (fsr[k] || 0) > (rS.per_resource._res.selectable[k] || 0)),
    JSON.stringify(fsr));

  console.log("\n--- 3) 目标不可达：bestEffortPlan 的最大步数 == 全箱梭哈等级 ---");
  const maxSteps = rS.selectable.level - withStage.current_sync_level;
  truthy("前提：全箱梭哈确实升得动（maxSteps > 0）", maxSteps > 0, "maxSteps=" + maxSteps);
  [530, 541, 560].forEach((tgt) => {
    const steps = tgt - withStage.current_sync_level;
    const be = B.bestEffortPlan(withStage, withStage.bare_resources, steps, withStage.income_per_hour);
    truthy("目标 " + tgt + " 不可达 → bestEffort 命中", be.found === true, "steps=" + be.steps);
    chk("目标 " + tgt + " bestEffort.steps == 全箱梭哈步数", be.steps, maxSteps);
    truthy("目标 " + tgt + " bestEffort.steps < 目标步数", be.steps < steps, be.steps + " < " + steps);
    truthy("目标 " + tgt + " bestEffort 方案本身可行", !!(be.plan && be.plan.feasible),
      be.plan ? "feasible=" + be.plan.feasible : "null");
  });

  console.log("\n--- 4) 目标不可达：不再把自选箱全堆给最难补的一项 ---");
  const be541 = B.bestEffortPlan(withStage, withStage.bare_resources, 541 - withStage.current_sync_level, withStage.income_per_hour);
  const degenerate = S.planForTarget(withStage, 541, "now");   // 引擎原语仍按贪心返回不可行方案
  const chBe = choicesOf(be541.plan);
  const chDe = choicesOf(degenerate);
  const usedOpts = (c) => Object.keys(c).reduce((n, k) => n + Object.keys(c[k]).length, 0);
  chk("退化方案（旧行为，仅作对照）方舟只用了 1 个选项", usedOpts({ x: chDe["方舟官方补给物资Ⅰ"] || {} }), 1);
  truthy("最优均衡方案至少用到 2 个不同选项（不再全堆一项）",
    usedOpts({ x: chBe["方舟官方补给物资Ⅰ"] || {} }) >= 2, JSON.stringify(chBe));
  truthy("没有把全部方舟箱都堆给同一项",
    Object.keys(chBe["方舟官方补给物资Ⅰ"] || {}).every((k) => chBe["方舟官方补给物资Ⅰ"][k] < 211),
    JSON.stringify(chBe["方舟官方补给物资Ⅰ"]));

  console.log("\n--- 5) 全箱二分边界和开放日统一投影 ---");
  checkScenarioBoundaries();
  checkOpeningDay();

  console.log("\n" + (fail ? "FAILED: " + fail + " 项" : "ALL STAGE-CLEAR TESTS PASSED"));
  process.exit(fail ? 1 : 0);
}

main();

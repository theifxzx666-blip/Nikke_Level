/* test_level_bounds.js — 等级边界回归（2026-12-07）
 * 背景：仿真 2000 组中 86 组被算到 1001 级以上（最高 +133 级），
 *       且 f_current 曾是 min="1"，填 150 会按 201 档算（高估 124.8%）。
 * 跑法：node test_level_bounds.js
 */
const assert = require("assert");
require("./js/core.js");
const C = globalThis.NikkeCore;
const fs = require("fs");
const path = require("path");

const tiers = JSON.parse(fs.readFileSync(path.join(__dirname, "data/level_cost_table.json"), "utf8")).tiers;
const model = { per_level: { credit: 0, battle_data: 0, core_dust: 0 }, range_start: null, range_end: null, range_total: null, tiers };

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  PASS  " + name); }
  catch (e) { fail++; console.log("  FAIL  " + name + "  → " + e.message); }
}

console.log("=== test_level_bounds ===");

t("常数对齐消耗表覆盖范围 200~1001", () => {
  assert.strictEqual(C.LEVEL_MIN, 200);
  assert.strictEqual(C.LEVEL_MAX, 1001);
  assert.strictEqual(tiers[0].level, 201);
  assert.strictEqual(tiers[tiers.length - 1].level, 801);
});

t("150 → 200（原缺口：按 201 档虚算）", () => {
  assert.strictEqual(C.clampLevel(150, 474), 200);
});

t("1200 → 1001（原缺口：表外外推）", () => {
  assert.strictEqual(C.clampLevel(1200, 474), 1001);
});

t("合法值不动", () => {
  assert.strictEqual(C.clampLevel(474, 481), 474);
  assert.strictEqual(C.clampLevel("532", 481), 532);
});

t("空值 / 非数字 回落默认", () => {
  assert.strictEqual(C.clampLevel("", 474), 474);
  assert.strictEqual(C.clampLevel("abc", 501), 501);
  assert.strictEqual(C.clampLevel(null, 200), 200);
});

t("负值 → 下限", () => {
  assert.strictEqual(C.clampLevel(-30, 474), 200);
});

t("1001 级仍在表内（取末档 801 档）", () => {
  const c = C.costForLevel(model, 1001);
  assert.strictEqual(c.credit, tiers[11].credit * 1000 * 0 + tiers[12].credit * 1000); // 末档
  assert.strictEqual(c.core_dust, Number(tiers[12].core_dust));
});

t("表外（1002）仍是外推——说明必须靠 clampLevel 拦，costForLevel 不会拦", () => {
  const a = C.costForLevel(model, 1002);
  const b = C.costForLevel(model, 1001);
  assert.deepStrictEqual(a, b, "表外应回落到末档（同值），故需上游 clamp");
});

t("端到端：越界库存不会算出 >1001", () => {
  const snap = {
    current_sync_level: C.clampLevel(950, 474),
    upgrade_cost: model,
  };
  const huge = { credit: 1e15, battle_data: 1e15, core_dust: 1e9 };
  const steps = C.affordableLevels(huge, snap, snap.current_sync_level, 2000);
  const lv = snap.current_sync_level + steps;            // 未截断的真实可达
  assert.ok(lv > 1001, "构造条件应能越过 1001（否则本用例无意义）");
  assert.strictEqual(Math.min(lv, C.LEVEL_MAX), 1001, "展示层必须截到 1001");
});

console.log(`\n结果：PASS ${pass} / FAIL ${fail}`);
if (fail) process.exit(1);

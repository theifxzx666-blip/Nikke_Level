/* test_level_bounds.js — 等级边界回归（2026-12-07）
 * 国际服原表最后一行 1400 对应 1400 → 1401。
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

t("常数对齐消耗表覆盖范围 200~1401", () => {
  assert.strictEqual(C.LEVEL_MIN, 200);
  assert.strictEqual(C.LEVEL_MAX, 1401);
  assert.strictEqual(tiers[0].level, 201);
  assert.strictEqual(tiers[tiers.length - 1].level, 1201);
});

t("150 → 200（原缺口：按 201 档虚算）", () => {
  assert.strictEqual(C.clampLevel(150, 474), 200);
});

t("国际服高等级及表外输入", () => {
  assert.strictEqual(C.clampLevel(1200, 474), 1200);
  assert.strictEqual(C.clampLevel(1500, 474), 1401);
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

t("国际服跨档与末行", () => {
  const snap = { upgrade_cost: model };
  for (const [level, credit, battle_data, core_dust] of [
    [1000,11491166,105826915,20000], [1001,12985017,119584414,22000],
    [1200,12985017,119584414,22000], [1201,14555024,134043257,24000],
    [1400,14555024,134043257,24000],
  ]) {
    const cost = { credit, battle_data, core_dust };
    assert.deepStrictEqual(C.costForLevel(model, level), cost);
    assert.strictEqual(C.affordableLevels(cost, snap, level), 1);
    assert.strictEqual(C.affordableLevels({ ...cost, core_dust: core_dust - 1 }, snap, level), 0);
  }
  assert.strictEqual(C.costForLevels(snap, 1000, 202).core_dust, 4444000);
});

t("桌面和移动端三个等级输入与核心一致", () => {
  for (const file of ["index.html", "mobile.html"]) {
    const html = fs.readFileSync(path.join(__dirname, file), "utf8");
    for (const id of ["f_current", "f_target", "f_alternate"]) {
      const input = html.match(new RegExp('id="' + id + '"[^>]*'))[0];
      assert.ok(input.includes('min="200"') && input.includes('max="' + C.LEVEL_MAX + '"'), file + id);
    }
  }
});

t("超范围目标预览不外推", () => {
  const app = fs.readFileSync(path.join(__dirname, "js/app.js"), "utf8");
  const wrap = {};
  const values = { f_current: "1400", f_target: "1600", f_alternate: "1500" };
  require("vm").runInNewContext(app.slice(app.indexOf("function tierValueAt"), app.indexOf("/* ---------- 构建 snapshot")) + "renderCostPreview()", {
    C, COST_TIERS: tiers, $: () => wrap, val: id => values[id], isMobileShell: () => false,
  });
  assert.ok(wrap.innerHTML.includes("1400 → 1401"));
});

t("301、474 级与原表精确到个位", () => {
  assert.deepStrictEqual(C.costForLevel(model, 301), { credit: 3809800, battle_data: 50478800, core_dust: 10000 });
  assert.deepStrictEqual(C.costForLevel(model, 474), { credit: 7441016, battle_data: 67170726, core_dust: 13000 });
});

t("自动预填后读回保留个位", () => {
  const app = fs.readFileSync(path.join(__dirname, "js/app.js"), "utf8");
  const fmt = require("vm").runInNewContext("(" + app.match(/function fmtK\(v\) \{[^}]+\}/)[0] + ")");
  for (const row of tiers) for (const k of ["credit", "battle_data"]) {
    const units = Math.round(row[k] * 1000);
    assert.strictEqual(C.num(fmt(units)), units);
  }
});

t("库存和单资源求解均遵守等级上限", () => {
  const snap = { upgrade_cost: model };
  const huge = { credit: 1e15, battle_data: 1e15, core_dust: 1e9 };
  for (const start of [200, 400, 950, 1000, 1001, 1201, 1400, 1401]) {
    assert.strictEqual(C.affordableLevels(huge, snap, start), 1401 - start);
    for (const k of Object.keys(huge))
      assert.strictEqual(C.affordableLevelsSingle(huge, snap, start, k), 1401 - start);
  }
  assert.strictEqual(C.affordableLevels(huge, snap, 950, 0), 0);
  assert.strictEqual(C.affordableLevels(huge, snap, 950, 2), 2);
});

console.log(`\n结果：PASS ${pass} / FAIL ${fail}`);
if (fail) process.exit(1);

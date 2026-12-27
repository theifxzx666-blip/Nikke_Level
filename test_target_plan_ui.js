"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { test } = require("node:test");

class Element {
  constructor() { this.children = []; this.style = {}; }
  appendChild(child) { this.children.push(child); }
  querySelector(selector) { return selector === ".ft" ? new Element() : null; }
  setAttribute() {}
  insertAdjacentHTML() {}
  focus() { this.focused = true; }
  dispatchEvent(event) { this.event = event.type; }
  all(cls) {
    return (String(this.className).split(" ").includes(cls) ? [this] : [])
      .concat(this.children.flatMap(child => child.all(cls)));
  }
  get html() { return (this.innerHTML || "") + this.children.map(child => child.html).join(""); }
}

function loadApp(planForTarget, core = { RESOURCES: [] }) {
  const calls = [], alerts = [], current = new Element();
  const document = {
    readyState: "loading", addEventListener() {}, createElement: () => new Element(), querySelector: () => null,
    getElementById: id => id === "f_current" ? current : null,
  };
  const context = {
    window: { NikkeCore: core, NikkeScenarios: { planForTarget(...args) {
      calls.push(args.slice(1));
      return planForTarget(...args);
    } }, NikkeBoxes: {} },
    document, alert: message => alerts.push(message), Event,
  };
  const src = fs.readFileSync(path.join(__dirname, "js/app.js"), "utf8");
  vm.runInNewContext(src.replace(/\}\)\(\);\s*$/, "globalThis.app = { renderTargetPlans, calculate };})();"), context);
  return { ...context.app, current, calls, alerts };
}

const snap = { current_sync_level: 500, target_sync_level: 501, alternate_target_level: 502, income_per_hour: {} };
const fixed = { "信用点盒": { 1: 2 } };
const chal = { name: "挑战者成长宝箱", used: 3, keep: 7, choices: { 芯尘: 2, 战斗数据辑: 1 } };
const ark = { name: "方舟官方补给物资Ⅰ", used: 1, keep: 4, choices: { 信用点: 1 } };
const noBoxes = { feasible: true, fixed_used: {}, selectable: [{ ...chal, used: 0, keep: 10, choices: {} }] };
const mixed = { feasible: true, fixed_used: fixed, selectable: [chal, ark] };
const failed = { feasible: false, fixed_used: {}, selectable: [] };
const result = { selectable: { level: 501 }, future_main_story: { available: true, result: { level: 502 } } };

test("目标与追求目标读取各自最终明细；开放日不沿用现状方案", () => {
  const app = loadApp((_, target, mode) => target === 501 ? noBoxes : mode === "future" ? mixed : failed);
  const [first, second] = app.renderTargetPlans(result, snap).all("summary-block");
  assert.deepEqual(app.calls, [[501, "now"], [502, "now"], [501, "now"], [502, "future"]]);
  assert.match(first.html, /无需开箱/);
  assert.equal(first.all("box-card").length, 0);
  assert.match(second.html, /智能配平后的资源缺口/);
  assert.match(second.html, /开放日.*可达/);
  assert.match(second.all("fixed-table")[0].html, /信用点盒.*<td class="on">2<\/td>/);
  assert.deepEqual(second.all("bc-nums").map(node => node.html), [
    "<span>使用 <b>3</b></span><span>保留 <b>7</b></span>",
    "<span>使用 <b>1</b></span><span>保留 <b>4</b></span>",
  ]);
  assert.match(second.all("bc-pick")[0].html, /芯尘<\/span> x2、.*战斗数据辑<\/span> x1/);
  assert.doesNotMatch(second.html, /挑战者成长宝箱全开|只开挑战者/);
});

test("即使单项或全箱上限不同，现状判定仍以最终方案为准", () => {
  const app = loadApp((_, target) => target === 501 ? mixed : failed);
  const [first, second] = app.renderTargetPlans({ ...result, selectable: { level: 500 },
    future_main_story: { available: false } }, snap).all("summary-block");
  assert.match(first.html, /✓/);
  assert.equal(first.all("box-card").length, 2);
  assert.match(second.html, /×/);
  assert.equal(second.all("box-card").length, 0);
});

test("目标方案判定不可达时，不用等级上限报出矛盾的零级差距", () => {
  const app = loadApp(() => failed);
  const levels = { level: 502 };
  const card = app.renderTargetPlans({ selectable: levels, future_main_story: { available: true, result: levels } }, snap);
  assert.match(card.html, /现状不可达：请看下方资源缺口/);
  assert.match(card.html, /开放日.*也不可达：请看下方资源缺口/);
  assert.doesNotMatch(card.html, /距目标还差 0 级|上限 <b>同步器 502/);
});

test("空等级、零及非整数在构建快照前被阻止", () => {
  const app = loadApp(() => { throw new Error("无效等级不应触发计算"); });
  for (const value of ["", "0", "500.5"]) {
    app.current.value = value;
    app.calculate();
    assert.match(app.alerts.at(-1), /当前同步器等级/);
    assert.equal(app.current.event, "nikke:invalid-current");
    assert.equal(app.current.focused, true);
  }
  assert.equal(app.alerts.length, 3);
});

test("芯尘缺口按已有小时与补箱合并取整，现状与开放日一致", () => {
  const C = require("./js/core");
  require("./js/boxes");
  const S = require("./js/scenarios");
  const rate = { credit: 57260, battle_data: 570220, core_dust: 88.18 };
  const s = { ...snap, current_sync_level: 474, target_sync_level: 475, alternate_target_level: 475,
    upgrade_cost: require("./data/level_cost_table.json"), income_per_hour: rate,
    bare_resources: { credit: 7441016, battle_data: 67170726, core_dust: 12471 },
    fixed_boxes: { 芯尘盒: { 1: 5 } }, selectable_boxes: [] };
  const plan = S.planForTarget(s,475,"now");
  assert.equal(plan.remaining_shortage.core_dust,89);
  const projected = S.planForTarget(s,475,"future",{snapshot:s,base:s.bare_resources});
  const app = loadApp((_,target,mode) => mode === "future" ? projected : plan, C);
  const levels = { level: 474 };
  const card = app.renderTargetPlans({ selectable: levels, future_main_story: { available:true, result:levels } },s).all("summary-block")[0];
  assert.equal((card.html.match(/还缺 <b>1<\/b> 个 1H 箱/g) || []).length, 2);
  s.fixed_boxes.芯尘盒[1]++;
  assert.equal(S.planForTarget(s,475,"now").feasible,true);
});

/* node sim/verify_optimum.js — 独立验证正式箱型。使用数据与场景入口，不调用生产分配器作判据。 */
'use strict';
const assert = require('node:assert/strict');
const { makeCase, COST_TIERS, BOX_DEFS } = require('./cases');
require('../js/core');
require('../js/boxes');
const S = require('../js/scenarios');
const { upperBound } = require('./alt');
const keys = ['credit', 'battle_data', 'core_dust'];

function minimum(s, target) {
  const cost = [0, 0, 0];
  for (let lv = s.current_sync_level; lv < target; lv++) {
    const t = COST_TIERS.findLast(t => t.level <= lv) || COST_TIERS[0];
    cost[0] += Math.round(t.credit * 1000);
    cost[1] += Math.round(t.battle_data * 1000);
    cost[2] += t.core_dust;
  }
  const fixed = name => Object.entries(s.fixed_boxes[name] || {}).reduce((v,[h,n]) => v + h*n, 0);
  const hours = ['信用点盒','战斗数据辑盒','芯尘盒'].map(n => fixed(n) + fixed('成长套组'));
  const rates = keys.map(k => Math.round(100 * s.income_per_hour[k]));
  const gaps = keys.map((k,i) => cost[i] - Math.floor(s.bare_resources[k]));
  const [ark, growth, challenger] = BOX_DEFS.map(def =>
    s.selectable_boxes.find(b => b.name === def.name)?.quantity || 0);
  // 以百分之一为单位，反推各资源缺少的方舟箱数。固定小时与自选小时合计后只取整一次。
  function need(i, units) {
    const rest = 100 * (gaps[i] - units) - rates[i] * hours[i];
    return rest <= 0 ? 0 : Math.ceil(rest / (rates[i] * (i === 0 ? 3 : 1)));
  }
  const c = need(0,0);
  let best = Infinity;
  for (let b = 0; b <= (s.challenger_pref === 'dust' ? 0 : challenger); b++) {
    const e = need(1, 88458*b);
    for (let d = 0; d <= (s.challenger_pref === 'battle' ? 0 : challenger-b); d++) {
      const f = need(2,16*d);
      if (c+e+f > ark+10*growth || b+d >= best) continue;
      // 枚举成长箱信用点、经验分配。剩下的箱补芯尘，每用一个至少替代一个小箱，故取足不增加箱数。
      for (let x = 0; x <= Math.min(growth, Math.ceil(c/10)); x++) {
        for (let y = 0; y <= Math.min(growth-x, Math.ceil(e/10)); y++) {
          const z = Math.min(growth-x-y, Math.ceil(f/10));
          const small = Math.max(0,c-10*x)+Math.max(0,e-10*y)+Math.max(0,f-10*z);
          if (small <= ark) best = Math.min(best, b+d+x+y+z+small);
        }
      }
    }
  }
  return best;
}

let belowBound = 0, checked = 0, atCap = 0;
for (let i = 0; i < 2000; i++) {
  const s = makeCase(i,20261207).snapshot;
  const lv = S.immediateLevels(s,true,true).level;
  const plan = S.planForTarget(s,lv,'now');
  const expected = minimum(s,lv);
  assert.ok(lv <= 1401 && Number.isFinite(expected) && plan.feasible, '不可达 #'+i);
  assert.equal(plan.boxes_used,expected,'自选箱数量 #'+i);
  if (lv < 1401) {
    assert.equal(minimum(s,lv+1),Infinity,'还能升级 #'+i);
    checked++;
  } else atCap++;
  if (upperBound(s,global.NikkeCore,global.NikkeBoxes,s.income_per_hour) > lv) belowBound++;
}
console.log({checked,atCap,belowBound});

// 474→475、483 级满学院。小库存逐箱枚举所有合法奖励和保留动作，独立计算最短自然等待时间。
const rates = [57260,570220,88.18];
const totals = [7441016,67170726,13000];
const wait = deficits => Math.max(0,...deficits.map((n,i) => n / rates[i]));
// 离线候选方案：保持箱量与时产不变，查找最早可达的整数秒，同秒沿用最少自选箱。
// 上界由完全不开箱的自然产出给出。仅用于三项时产均为正的本组样本。
function earliest(s, gap) {
  let lo = 0, hi = Math.ceil(wait(gap)*3600);
  function at(t) {
    const bare_resources = {};
    keys.forEach((k,i) => {
      const accrued = Math.floor(Math.round(rates[i]*100)*t/360000);
      bare_resources[k] = s.bare_resources[k]+accrued;
    });
    return S.planForTarget({...s,bare_resources},475,'now');
  }
  while (lo < hi) {
    const mid = Math.floor((lo+hi)/2);
    if (at(mid).feasible) hi = mid;
    else lo = mid+1;
  }
  const plan = at(lo);
  assert.ok(plan.feasible);
  return { seconds:lo, used:plan.boxes_used };
}
let feasible = 0, unreachable = 0, slower = 0, worstHours = 0, worst;
const qty = [0,1,2];
for (const pref of ['auto','battle','dust']) for (const a of qty) for (const g of qty) for (const h of qty) {
  const boxes = BOX_DEFS.map((b,i) => ({...b, quantity:[a,g,h][i]}));
  const options = [];
  function enumerate(i, credit, battle, dustHours, dustUnits, used) {
    if (i === a+g+h) {
      options.push({gain:[credit,battle,Math.floor(dustHours*8818/100)+dustUnits],used});
      return;
    }
    enumerate(i+1,credit,battle,dustHours,dustUnits,used);
    if (i < a+g) {
      const size = i<a ? 1 : 10;
      enumerate(i+1,credit+3*size*rates[0],battle,dustHours,dustUnits,used+1);
      enumerate(i+1,credit,battle+size*rates[1],dustHours,dustUnits,used+1);
      enumerate(i+1,credit,battle,dustHours+size,dustUnits,used+1);
    } else {
      if (pref !== 'dust') enumerate(i+1,credit,battle+88458,dustHours,dustUnits,used+1);
      if (pref !== 'battle') enumerate(i+1,credit,battle,dustHours,dustUnits+16,used+1);
    }
  }
  enumerate(0,0,0,0,0,0);
  for (const c of [0,10000,171780,200000,1700000])
    for (const e of [0,88458,150000,570220,5800000])
      for (const d of [0,1,16,89,881]) {
        const gap = [c,e,d];
        const s = {current_sync_level:474,upgrade_cost:{tiers:COST_TIERS},challenger_pref:pref,
          fixed_boxes:{},selectable_boxes:boxes, income_per_hour:Object.fromEntries(keys.map((k,i)=>[k,rates[i]])),
          bare_resources:Object.fromEntries(keys.map((k,i)=>[k,totals[i]-gap[i]]))};
        let least = Infinity, fastest = Infinity, seconds = Infinity, fewest = Infinity;
        for (const o of options) {
          const time = wait(gap.map((n,i)=>n-o.gain[i]));
          if (!time) least = Math.min(least,o.used);
          fastest = Math.min(fastest,time);
          const t = Math.ceil(time*3600-1e-8);
          if (t < seconds) { seconds = t; fewest = o.used; }
          else if (t === seconds) fewest = Math.min(fewest,o.used);
        }
        const p = S.planForTarget(s,475,'now');
        assert.equal(minimum(s,475),least);
        assert.equal(p.feasible,fastest===0);
        if (p.feasible) { feasible++; assert.equal(p.boxes_used,least); continue; }
        unreachable++;
        assert.deepEqual(earliest(s,gap),{seconds,used:fewest});
        const actual = wait(keys.map(k=>p.remaining_shortage[k]));
        assert.ok(actual >= fastest-1e-9);
        if (actual > fastest+1e-9) slower++;
        if (actual-fastest > worstHours) {
          worstHours = actual-fastest;
          worst = {pref,a,g,h,gap,actual,fastest,allocation:p.selectable.map(row=>row.choices)};
        }
      }
}
console.log(JSON.stringify({feasible,unreachable,slower,worstHours,worst},null,2));

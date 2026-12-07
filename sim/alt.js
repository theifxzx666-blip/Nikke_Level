/* alt.js — 独立「另一种分配策略」求解器（用于检验我方贪心是否次优）
   与 js/boxes.js 共用同一份底盘（bare + 固定小时箱），差别只在「自选箱怎么分」：
   固定优先级顺序 + 挑战者拆分枚举。
   若本文件能到更高等级，说明我方 ratio 贪心落到了次优解。 */
'use strict';

const RES = ['credit', 'battle_data', 'core_dust'];
const ORDERS = [
  ['core_dust', 'credit', 'battle_data'],
  ['core_dust', 'battle_data', 'credit'],
  ['credit', 'core_dust', 'battle_data'],
  ['credit', 'battle_data', 'core_dust'],
  ['battle_data', 'core_dust', 'credit'],
  ['battle_data', 'credit', 'core_dust'],
];

function valueOf(opt, resource, rate) {
  const v = (opt.rewards || {})[resource] || 0;
  return opt.mode === 'units' ? v : v * (rate[resource] || 0);
}

/* 逐箱按固定顺序倒进缺口：每箱整份给「顺序里第一个还有缺口的资源」 */
function pourBoxes(box, left, rate, order) {
  if (!box || box.quantity <= 0) return;
  for (let n = 0; n < box.quantity; n++) {
    let target = null;
    for (const r of order) {
      if (left[r] > 1e-6 && valueOf(box.options[0], r, rate) > 0) { target = r; break; }
    }
    if (!target) break;
    const opt = box.options.find((o) => valueOf(o, target, rate) > 0);
    left[target] = Math.max(0, left[target] - valueOf(opt, target, rate));
  }
}

function feasibleAt(snapshot, C, B, need, rate) {
  const supply = C.addRes(snapshot.bare_resources, B.fixedBoxResources(snapshot, rate));
  const base = {};
  RES.forEach((r) => { base[r] = Math.max(0, (need[r] || 0) - (supply[r] || 0)); });
  if (RES.every((r) => base[r] <= 1e-6)) return { ok: true, rule: 'bare' };

  const chal = snapshot.selectable_boxes.find((b) => b.quantity > 0 && b.options.length === 2 && b.options.every((o) => o.mode === 'units')) || null;
  const ark = snapshot.selectable_boxes.find((b) => b.name.indexOf('方舟') >= 0) || null;
  const growth = snapshot.selectable_boxes.find((b) => b.name.indexOf('30天') >= 0) || null;

  const splits = [];
  if (chal) { for (let cb = 0; cb <= chal.quantity; cb++) splits.push(cb); } else splits.push(0);

  for (const cb of splits) {
    const left = Object.assign({}, base);
    if (chal) {
      const cd = chal.quantity - cb;
      left.battle_data = Math.max(0, left.battle_data - cb * valueOf(chal.options[0], 'battle_data', rate));
      left.core_dust = Math.max(0, left.core_dust - cd * valueOf(chal.options[1], 'core_dust', rate));
    }
    for (const order of ORDERS) {
      const L2 = Object.assign({}, left);
      pourBoxes(growth, L2, rate, order);
      pourBoxes(ark, L2, rate, order);
      if (RES.every((r) => L2[r] <= 1e-6)) return { ok: true, rule: order.join('>'), split: cb };
    }
  }
  return { ok: false };
}

/* 松弛上界：每个箱同时服务三种资源（不可能，但保证是真上界） */
function upperBound(snapshot, C, B, rate) {
  const supply = C.addRes(snapshot.bare_resources, B.fixedBoxResources(snapshot, rate));
  const pool = { credit: supply.credit, battle_data: supply.battle_data, core_dust: supply.core_dust };
  snapshot.selectable_boxes.forEach((b) => {
    if (b.quantity <= 0) return;
    RES.forEach((r) => {
      let best = 0;
      b.options.forEach((o) => { best = Math.max(best, valueOf(o, r, rate)); });
      pool[r] += best * b.quantity;
    });
  });
  return snapshot.current_sync_level + C.affordableLevels(pool, snapshot, snapshot.current_sync_level, 2000);
}

function solve(snapshot, C, B) {
  const rate = snapshot.income_per_hour;
  const U = upperBound(snapshot, C, B, rate);
  for (let L = U; L > snapshot.current_sync_level; L--) {
    const need = C.costForLevels(snapshot, snapshot.current_sync_level, L - snapshot.current_sync_level);
    const r = feasibleAt(snapshot, C, B, need, rate);
    if (r.ok) return { level: L, rule: r.rule, split: r.split };
  }
  return { level: snapshot.current_sync_level, rule: 'none' };
}

module.exports = { solve, feasibleAt, upperBound };

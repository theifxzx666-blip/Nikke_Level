/* ref_pinkuro.js — pinkuro.top/nikke/syncLevelCal 求解算法的独立复刻
   用途：作为「对方口径」参与对拍。只复刻算法，不引用对方站点资源。
   boundaryMode：
     'upper'  —— 对方原样：LEVEL_COSTS 按上界取档（find(target <= upper)）
     'start'  —— 换成我方档位起点语义，用于把「表口径差」与「求解差」分离
*/
'use strict';

const { LEVEL_MAX } = require("../js/core.js");
const RES = ['credit', 'battle_data', 'core_dust'];
const HOURS = [24, 12, 8, 4, 2, 1];
const FIXED_NAME = { '芯尘盒': 'core_dust', '信用点盒': 'credit', '战斗数据辑盒': 'battle_data' };

/* 把本仓 tiers 转成对方的 [upper, creditK, expK, dust] 形式：
   对方首行 upper = 我方第 2 档起点，末行按本站可推算目标封顶 */
function buildLevelCosts(tiers) {
  const rows = tiers.map((t, i) => {
    const upper = i + 1 < tiers.length ? tiers[i + 1].level : LEVEL_MAX;
    return [upper, t.credit, t.battle_data, Number(t.core_dust)];
  });
  return rows;
}

function boxYield(hours, rate) { return Math.floor(rate * hours + 1e-9); }
function boxLossCoefficient(hours, rate) {
  return Math.round((rate * hours - boxYield(hours, rate)) * (24 / hours) * 100);
}

function make(tiers) {
  const LEVEL_COSTS = buildLevelCosts(tiers);
  const MIN_LEVEL = tiers[0].level;

  function costForTarget(targetLevel, boundaryMode) {
    if (boundaryMode === 'start') {
      let chosen = LEVEL_COSTS[0];
      for (let i = 0; i < LEVEL_COSTS.length; i++) {
        if (tiers[i].level <= targetLevel) chosen = LEVEL_COSTS[i]; else break;
      }
      return { credit: chosen[1] * 1000, battle_data: chosen[2] * 1000, core_dust: chosen[3] };
    }
    const hit = LEVEL_COSTS.find((row) => targetLevel <= row[0]);
    if (!hit) throw new Error('未配置升到 ' + targetLevel + ' 级');
    return { credit: hit[1] * 1000, battle_data: hit[2] * 1000, core_dust: hit[3] };
  }

  function costsBetween(cur, target, mode) {
    const total = { credit: 0, battle_data: 0, core_dust: 0 };
    for (let lv = cur + 1; lv <= target; lv++) {
      const c = costForTarget(lv, mode);
      RES.forEach((r) => { total[r] += c[r]; });
    }
    return total;
  }

  /* 固定小时箱 → 每小时产量池（对方是「逐桶 floor 后 × 数量」） */
  function boxResources(snapshot, rate) {
    const out = { credit: 0, battle_data: 0, core_dust: 0 };
    Object.keys(snapshot.fixed_boxes || {}).forEach((name) => {
      const map = snapshot.fixed_boxes[name] || {};
      const targets = name === '成长套组' ? RES : [FIXED_NAME[name]].filter(Boolean);
      targets.forEach((r) => {
        HOURS.forEach((h) => {
          const n = Number(map[h] || 0);
          if (n > 0) out[r] += boxYield(h, rate[r] || 0) * n;
        });
      });
    });
    return out;
  }

  function maxLevelForResources(cur, available) {
    const rem = { credit: available.credit, battle_data: available.battle_data, core_dust: available.core_dust };
    let level = cur;
    const last = LEVEL_COSTS[LEVEL_COSTS.length - 1][0];
    while (level < last) {
      const next = costForTarget(level + 1, 'upper');
      if (RES.some((r) => rem[r] + 1e-9 < next[r])) break;
      RES.forEach((r) => { rem[r] -= next[r]; });
      level += 1;
    }
    return level;
  }

  /* 三选一配平：容量取 1H 产量的 3/1/1，逐级上扫 + 箱数上限约束（对方 triChoicePlan） */
  function triChoicePlan(cur, available, rate, choiceCount, mode) {
    const cap = {
      credit: boxYield(1, rate.credit) * 3,
      battle_data: boxYield(1, rate.battle_data),
      core_dust: boxYield(1, rate.core_dust),
    };
    const last = LEVEL_COSTS[LEVEL_COSTS.length - 1][0];
    let best = cur, bestPlan = { credit: 0, battle_data: 0, core_dust: 0 };
    for (let target = cur + 1; target <= last; target++) {
      const need = costsBetween(cur, target, mode);
      let sum = 0;
      const plan = {};
      for (const r of RES) {
        const n = Math.max(0, Math.ceil((need[r] - available[r] - 1e-9) / (cap[r] || Infinity)));
        plan[r] = n; sum += n;
      }
      if (sum > choiceCount) break;
      best = target; bestPlan = plan;
    }
    return { level: best, plan: bestPlan };
  }

  /* 对方完整口径：可用 = 裸资源 + 固定小时箱；三选一箱数 = 方舟 + 30天×10 */
  function solve(snapshot, opts) {
    const o = opts || {};
    const mode = o.boundaryMode || 'upper';
    const rate = snapshot.income_per_hour;
    /* 挑战者箱（units 二选一）在对方模型里没有对应物，公平起见单独喂进来 */
    const chal = { credit: 0, battle_data: 0, core_dust: 0 };
    if (o.challenger === 'dust' || o.challenger === 'battle') {
      snapshot.selectable_boxes.forEach((b) => {
        if (b.quantity <= 0 || b.options.length !== 2) return;
        if (!b.options.every((x) => x.mode === 'units')) return;
        const opt = o.challenger === 'dust' ? b.options[1] : b.options[0];
        RES.forEach((r) => { chal[r] += ((opt.rewards || {})[r] || 0) * b.quantity; });
      });
    }

    const boxed = boxResources(snapshot, rate);
    const available = {
      credit: snapshot.bare_resources.credit + boxed.credit + (chal.credit || 0),
      battle_data: snapshot.bare_resources.battle_data + boxed.battle_data + (chal.battle_data || 0),
      core_dust: snapshot.bare_resources.core_dust + boxed.core_dust + (chal.core_dust || 0),
    };
    const arkBox = snapshot.selectable_boxes.find((b) => b.name.indexOf('方舟') >= 0);
    const growthBox = snapshot.selectable_boxes.find((b) => b.name.indexOf('30天') >= 0);
    const choiceCount = (arkBox ? arkBox.quantity : 0) + (growthBox ? growthBox.quantity : 0) * 10;

    const plain = maxLevelForResources(snapshot.current_sync_level, available);
    if (choiceCount <= 0) return { level: plain, plan: null, via: 'no-choice' };
    const tri = triChoicePlan(snapshot.current_sync_level, available, rate, choiceCount, mode);
    return { level: Math.max(plain, tri.level), plan: tri.plan, via: tri.level >= plain ? 'tri' : 'plain' };
  }

  return { solve, costForTarget, costsBetween, boxLossCoefficient, boxYield, MIN_LEVEL, LEVEL_COSTS, maxLevelForResources };
}

module.exports = { make };

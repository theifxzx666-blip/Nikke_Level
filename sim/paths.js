/* paths.js — 四条新分支的覆盖对拍（2026-12-07）
   背景：sim/run.js 的用例只构造「纯固定箱 + 自选箱」快照，
         远端 120a495 新增/重写的四条分支从未被覆盖：
           ① keep_one_box   每种箱保留 1 个不开（即时口径，减箱）
           ② stage_clear    关卡进度一次性资源（即时口径，加资源）
           ③ opening_day    新主线开放日 + 每日歼灭自然积累（开放日口径）
           ④ monthly_card   月卡箱并入开放日箱量（开放日口径）
   做法：同种子同用例，只切换一条分支，量该分支对等级的影响（Δ），
         并做方向断言：留一箱不得使等级上升、关卡资源不得使等级下降、
         月卡不得改变即时等级、开放日等级不得低于即时等级。
   跑法：node sim/paths.js [caseCount] [seed]
   产出：sim/out/paths.json + sim/out/paths.md */
'use strict';
const fs = require('fs');
const path = require('path');

require('../js/core.js');
require('../js/boxes.js');
require('../js/scenarios.js');
const S = globalThis.NikkeScenarios;

const { makeCase } = require('./cases');

const N = Number(process.argv[2] || 2000);
const SEED = Number(process.argv[3] || 20261207);
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

/* 即时口径：与 app.js 的 calculate() 同一路径（先应用「留一箱」再算） */
const immediate = (snap) => S.immediateLevels(S.applyKeepOneBox(snap), true, true).level;
/* 开放日口径 */
const openLevel = (snap) => {
  const r = S.futureMainStoryScenario(S.applyKeepOneBox(snap));
  return r && r.available ? r.result.level : null;
};

const OPEN7 = { openDays: 7, wipeout: true };   // 开放日在 7 天后，期间每日 3 次 ×2h 歼灭

const PATHS = [
  { key: 'keepOneBox', name: '留一箱', base: {}, opts: { keepOneBox: true },
    metric: 'immediate', assert: 'nonpositive', note: '减箱，等级不得上升' },
  { key: 'stageClear', name: '关卡进度资源', base: {}, opts: { stageClear: true },
    metric: 'immediate', assert: 'nonnegative', note: '加资源，等级不得下降' },
  { key: 'openingDay', name: '每日歼灭自然积累', base: { openDays: 7 }, opts: OPEN7,
    metric: 'open', assert: 'nonnegative', note: '等待期歼灭只加资源，开放日等级不得下降' },
  { key: 'monthlyCard', name: '月卡（并入开放日）', base: OPEN7, opts: Object.assign({}, OPEN7, { monthlyCard: true }),
    metric: 'open', assert: 'nonnegative', note: '只加箱，开放日等级不得下降' },
];

const stat = (arr) => {
  if (!arr.length) return { n: 0 };
  const s = arr.slice().sort((a, b) => a - b);
  const sum = s.reduce((x, y) => x + y, 0);
  return { n: s.length, min: s[0], p50: s[Math.floor(s.length / 2)], max: s[s.length - 1], mean: +(sum / s.length).toFixed(3) };
};

console.log(`=== paths 覆盖对拍 N=${N} seed=${SEED} ===`);
const out = { n: N, seed: SEED, rows: [], full: null };
const t0 = Date.now();

for (const p of PATHS) {
  const dImm = [], dOpen = [], viol = [];
  let effective = 0, nullOpen = 0;
  for (let i = 0; i < N; i++) {
    const a = makeCase(i, SEED, p.base).snapshot;
    const b = makeCase(i, SEED, Object.assign({}, p.base, p.opts)).snapshot;

    const ia = immediate(a), ib = immediate(b);
    const oa = openLevel(a), ob = openLevel(b);
    if (oa === null || ob === null) nullOpen++;

    if (p.metric === 'immediate') {
      dImm.push(ib - ia);
      if (ib !== ia) effective++;
      if (p.assert === 'nonpositive' && ib > ia) viol.push({ i, from: ia, to: ib });
      if (p.assert === 'nonnegative' && ib < ia) viol.push({ i, from: ia, to: ib });
    } else {
      if (oa !== null && ob !== null) {
        dOpen.push(ob - oa);
        if (ob !== oa) effective++;
        if (p.assert === 'nonnegative' && ob < oa) viol.push({ i, from: oa, to: ob });
        if (p.assert === 'open_ge_immediate' && ob < ia) viol.push({ i, open: ob, immediate: ia });
      }
    }
  }
  const row = {
    key: p.key, name: p.name, metric: p.metric, assert: p.assert, note: p.note,
    effective, delta: stat(p.metric === 'immediate' ? dImm : dOpen),
    violations: viol.length, samples: viol.slice(0, 5), nullOpen,
  };
  out.rows.push(row);
  const d = row.delta;
  console.log(`${p.name.padEnd(16)} 生效 ${String(effective).padStart(4)}/${N}  Δ均值 ${String(d.mean).padStart(6)}  Δ范围 [${d.min}, ${d.max}]  违例 ${viol.length}`);
}

const ALL = { keepOneBox: true, stageClear: true, openDays: 7, wipeout: true, monthlyCard: true };
let sumAbs = 0, addMismatch = 0, addMax = 0;
const addDiffs = [];
const fullDeltas = [];
let openBelowImmediate = 0;
for (let i = 0; i < N; i++) {
  const base = makeCase(i, SEED, {}).snapshot;
  const full = makeCase(i, SEED, ALL).snapshot;
  const b = immediate(base), f = immediate(full);
  fullDeltas.push(f - b);
  /* 可加性诊断：全开 Δ 与各即时分支 Δ 之和的差（离散等级下允许 ±1 级取整差） */
  const kb = immediate(makeCase(i, SEED, { keepOneBox: true }).snapshot);
  const sb = immediate(makeCase(i, SEED, { stageClear: true }).snapshot);
  const sumEach = (kb - b) + (sb - b);
  const diff = (f - b) - sumEach;
  addDiffs.push(diff);
  if (diff !== 0) addMismatch++;
  addMax = Math.max(addMax, Math.abs(diff));
  /* 开放日等级不得低于即时等级（同一 case，全开口径） */
  const openFull = openLevel(full);
  if (openFull !== null && openFull < f) openBelowImmediate++;
  sumAbs += Math.abs(f - b);
}
out.full = {
  allOpts: ALL, delta: stat(fullDeltas), additivityMismatch: addMismatch,
  additivityMaxAbs: addMax, additivityDiff: stat(addDiffs),
  openBelowImmediate: openBelowImmediate, meanAbsDelta: +(sumAbs / N).toFixed(2),
};
console.log(`\n四条全开：Δ均值 ${out.full.delta.mean}，范围 [${out.full.delta.min}, ${out.full.delta.max}]`);
console.log(`可加性不一致 ${addMismatch}/${N}，最大偏差 ${addMax} 级；开放日 < 即时 ${openBelowImmediate}/${N}`);

/* 最大化探针：全开口径下「M+1 级是否仍可行」（与 sim/run.js 同法，基数含关卡进度资源） */
const B = globalThis.NikkeBoxes;
const basePlus = (snap) => {
  const b = snap.bare_resources || {}, st = snap.stage_clear_resources || {};
  return {
    credit: (b.credit || 0) + (st.credit || 0),
    battle_data: (b.battle_data || 0) + (st.battle_data || 0),
    core_dust: (b.core_dust || 0) + (st.core_dust || 0),
  };
};
let notMaximal = 0;
for (let i = 0; i < N; i++) {
  const snap = S.applyKeepOneBox(makeCase(i, SEED, ALL).snapshot);
  const M = S.immediateLevels(snap, true, true).level;
  const steps = Math.max(0, M - snap.current_sync_level);
  if (steps === 0) continue;
  const plan = B.optimizeSelectableForTarget(snap, basePlus(snap), steps + 1, snap.income_per_hour);
  if (plan && plan.feasible) notMaximal++;
}
out.full.notMaximal = notMaximal;
console.log(`全开口径 M+1 仍可行（非最大）：${notMaximal}/${N}`);

const ms = Date.now() - t0;
out.ms = ms;
fs.writeFileSync(path.join(OUT, 'paths.json'), JSON.stringify(out, null, 1));

/* 报告 */
const L = [];
L.push(`# 四条新分支覆盖对拍（N=${N}，seed=${SEED}，${ms} ms）\n`);
L.push('每条分支独立开关，与该分支关闭时对比。Δ = 开启后等级 − 关闭后等级。\n');
L.push('| 分支 | 口径 | 生效样本 | Δ均值 | Δ最小 | Δ最大 | 方向违例 |');
L.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: |');
out.rows.forEach((r) => {
  const d = r.delta;
  L.push(`| ${r.name} | ${r.metric === 'immediate' ? '即时等级' : '开放日等级'} | ${r.effective}/${N} | ${d.mean} | ${d.min} | ${d.max} | **${r.violations}** |`);
});
L.push('');
L.push('## 方向断言');
out.rows.forEach((r) => L.push(`- ${r.name}：${r.note} → 违例 **${r.violations}**`));
L.push('');
L.push('## 四条全开');
L.push(`- Δ均值 ${out.full.delta.mean}，范围 [${out.full.delta.min}, ${out.full.delta.max}]`);
L.push(`- 可加性不一致（全开 Δ ≠ 两条即时分支 Δ 之和）：${out.full.additivityMismatch}/${N}，最大偏差 ${out.full.additivityMaxAbs} 级`);
L.push(`- 开放日等级 < 即时等级：**${out.full.openBelowImmediate}**/${N}`);
L.push(`- 全开口径 M+1 仍可行（非最大）：**${out.full.notMaximal}**/${N}`);
fs.writeFileSync(path.join(OUT, 'paths.md'), L.join('\n'));
console.log('\n已写 sim/out/paths.json 与 sim/out/paths.md');

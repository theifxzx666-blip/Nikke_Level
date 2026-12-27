/* run.js — 三方差分对拍：我方求解器 / pinkuro 复刻 / 独立分配策略
   用法：node sim/run.js [caseCount] [seed]
   产出：sim/out/summary.json + sim/out/report.md + sim/out/samples.json */
'use strict';
const fs = require('fs');
const path = require('path');

require('../js/core.js');
require('../js/boxes.js');
require('../js/scenarios.js');
const C = globalThis.NikkeCore;
const B = globalThis.NikkeBoxes;
const S = globalThis.NikkeScenarios;

const { makeCase, COST_TIERS } = require('./cases');
const REF = require('./ref_pinkuro').make(COST_TIERS);
const ALT = require('./alt');

const N = Number(process.argv[2] || 2000);
const SEED = Number(process.argv[3] || 20261207);
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

const hist = (arr) => {
  const h = {};
  arr.forEach((v) => { h[v] = (h[v] || 0) + 1; });
  return Object.keys(h).map(Number).sort((a, b) => a - b).map((k) => `${k}:${h[k]}`).join('  ');
};
const stat = (arr) => {
  if (!arr.length) return { n: 0 };
  const s = arr.slice().sort((a, b) => a - b);
  const sum = s.reduce((x, y) => x + y, 0);
  return { n: s.length, min: s[0], p50: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1], mean: +(sum / s.length).toFixed(3) };
};

const rows = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const { snapshot } = makeCase(i, SEED);
  const cur = snapshot.current_sync_level;

  /* M：我方真实求解器 */
  const mres = S.immediateLevels(snapshot, true, true);
  const M = mres.level;

  /* A：独立分配策略（判定我方是否次优） */
  const ares = ALT.solve(snapshot, C, B);
  const A = ares.level;
  /* UB：松弛上界（每箱可同时服务三资源）。UB == M 即证明我方已最优 */
  const UB = ALT.upperBound(snapshot, C, B, snapshot.income_per_hour);

  /* R1：对方原样（上界取档）；R2：换成我方档位语义，隔离表口径差 */
  const r1b = REF.solve(snapshot, { boundaryMode: 'upper', challenger: 'battle' });
  const r1d = REF.solve(snapshot, { boundaryMode: 'upper', challenger: 'dust' });
  const r2b = REF.solve(snapshot, { boundaryMode: 'start', challenger: 'battle' });
  const r2d = REF.solve(snapshot, { boundaryMode: 'start', challenger: 'dust' });
  const R1 = Math.max(r1b.level, r1d.level);
  const R2 = Math.max(r2b.level, r2d.level);

  /* 单调性 + 最大化探针：我方在 [M-2, M+3] 上的可行性 */
  const steps = Math.max(0, M - cur);
  const flags = [];
  for (let k = Math.max(1, steps - 2); k <= steps + 3 && cur + k <= C.LEVEL_MAX; k++) {
    const need = C.costForLevels(snapshot, cur, k);
    const plan = B.optimizeSelectableForTarget(snapshot, snapshot.bare_resources, k, snapshot.income_per_hour);
    flags.push({ k, ok: !!plan.feasible });
  }
  const okAt = (k) => { const f = flags.find((x) => x.k === k); return f ? f.ok : null; };
  let violation = false;
  for (let a = 0; a < flags.length; a++) {
    for (let b = a + 1; b < flags.length; b++) if (!flags[a].ok && flags[b].ok) violation = true;
  }
  const nextFeasible = okAt(steps + 1) === true;

  const Mc = Math.min(M, C.LEVEL_MAX);
  rows.push({ i, cur, M, Mc, A, UB, R1, R2, ubGap: UB - M, overCap: M > C.LEVEL_MAX, dMA: A - M, dMA_neg: M - A, dMR: M - R1, violation, nextFeasible, rule: ares.rule });
}

const ms = Date.now() - t0;
const pick = (f) => rows.map(f);

const summary = {
  n: N, seed: SEED, ms,
  M_lt_A: rows.filter((r) => r.M < r.A).length,       // 我方低估（次优实锤）
  M_gt_A: rows.filter((r) => r.M > r.A).length,       // 我方高于独立策略（对方策略更弱）
  M_lt_R1: rows.filter((r) => r.Mc < r.R1).length,
  M_gt_R1: rows.filter((r) => r.Mc > r.R1).length,
  M_lt_R2: rows.filter((r) => r.Mc < r.R2).length,
  M_gt_R2: rows.filter((r) => r.Mc > r.R2).length,
  provenOptimal: rows.filter((r) => r.ubGap <= 0).length,
  overCap: rows.filter((r) => r.overCap).length,
  monoViolation: rows.filter((r) => r.violation).length,
  notMaximal: rows.filter((r) => r.nextFeasible).length,
  stats: {
    A_minus_M: stat(pick((r) => r.A - r.M)),
    ubGap: stat(pick((r) => r.ubGap)),
    M_minus_R1: stat(pick((r) => r.Mc - r.R1)),
    M_minus_R2: stat(pick((r) => r.Mc - r.R2)),
  },
  hist: {
    A_minus_M: hist(pick((r) => r.A - r.M).filter((v) => v !== 0)),
    M_minus_R1: hist(pick((r) => r.Mc - r.R1).filter((v) => v !== 0)),
  },
};

const samples = rows.filter((r) => r.M < r.A || r.nextFeasible || r.violation).slice(0, 20);
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(samples, null, 1));
fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify(rows));

const L = [];
L.push(`# 三方对拍结果（N=${N}，seed=${SEED}，${ms} ms）\n`);
L.push('| 指标 | 值 |');
L.push('| :--- | ---: |');
L.push(`| 我方 < 独立策略（我方次优） | **${summary.M_lt_A}** |`);
L.push(`| 我方 > 独立策略 | ${summary.M_gt_A} |`);
L.push(`| 我方 < pinkuro 原样（统一国际服档位） | ${summary.M_lt_R1} |`);
L.push(`| 我方 > pinkuro 原样（统一国际服档位） | ${summary.M_gt_R1} |`);
L.push(`| 我方 < pinkuro（换我方档位语义） | ${summary.M_lt_R2} |`);
L.push(`| 我方 > pinkuro（换我方档位语义） | ${summary.M_gt_R2} |`);
L.push(`| 可行性非单调（二分假设失效） | **${summary.monoViolation}** |`);
L.push(`| 我方答案非最大（M+1 仍可行） | **${summary.notMaximal}** |`);
L.push(`| M 已达松弛上界（已证最优） | ${summary.provenOptimal} / ${N} |`);
L.push(`| M 超过 表内可推算等级 | **${summary.overCap}** |`);
L.push('');
L.push('差值为 0 的样本已从直方图剔除。');
L.push('');
L.push('```');
L.push('A-M : ' + summary.hist.A_minus_M);
L.push('Mc-R1: ' + summary.hist.M_minus_R1);
L.push('```');
fs.writeFileSync(path.join(OUT, 'report.md'), L.join('\n'));

console.log(JSON.stringify(summary, null, 1));
console.log('samples:', samples.length);

/* cases.js — 仿真用例生成（固定种子，可复算）
   数据源全部取自本仓 data/，不写死任何消耗或收益数值。 */
'use strict';
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');
const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

const COST_TIERS = readJSON('level_cost_table.json').tiers;
const INCOME = readJSON('outpost_income.json').by_level;

/* 盒型定义：与 js/app.js 的 BOX_DEFS 逐字一致（改了那边要同步） */
const BOX_DEFS = [
  { id: 'ark', name: '方舟官方补给物资Ⅰ', options: [
    { label: '芯尘', rewards: { core_dust: 1 }, mode: 'hours' },
    { label: '信用点', rewards: { credit: 3 }, mode: 'hours' },
    { label: '战斗数据辑', rewards: { battle_data: 1 }, mode: 'hours' } ] },
  { id: 'growth', name: '30天成长补给箱', options: [
    { label: '芯尘', rewards: { core_dust: 10 }, mode: 'hours' },
    { label: '信用点', rewards: { credit: 30 }, mode: 'hours' },
    { label: '战斗数据辑', rewards: { battle_data: 10 }, mode: 'hours' } ] },
  { id: 'challenger', name: '挑战者成长宝箱', options: [
    { label: '战斗数据辑', rewards: { battle_data: 88458 }, mode: 'units' },
    { label: '芯尘', rewards: { core_dust: 16 }, mode: 'units' } ] },
];

/* mulberry32：定种子可复现 */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R = 6;                     // 固定档位：24/12/8/4/2/1
function incomeOf(base) {
  const row = INCOME[String(base)] || INCOME[base];
  if (!row) throw new Error('outpost_income 缺等级 ' + base);
  return { credit: Number(row.credit_mul), battle_data: Number(row.battle_data_mul), core_dust: Number(row.core_dust_mul) };
}

/* 生成一组随机但贴近真实的库存 */
function makeCase(i, seed) {
  const rnd = rng(seed + i * 7919);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

  const level = int(200, 950);
  const base = int(1, 800);
  const income = incomeOf(base);

  /* 裸资源：0 ~ 2.5 倍「100 级跨度」的成本，覆盖「赤贫」到「富裕」 */
  const span = (lv) => {
    let s = { credit: 0, battle_data: 0, core_dust: 0 };
    for (let k = 0; k < 100; k++) {
      const t = COST_TIERS.reduce((acc, x) => (x.level <= lv + k ? x : acc), COST_TIERS[0]);
      s.credit += t.credit * 1000; s.battle_data += t.battle_data * 1000; s.core_dust += Number(t.core_dust);
    }
    return s;
  };
  const s100 = span(level);
  const bare = {
    credit: s100.credit * rnd() * 2.5,
    battle_data: s100.battle_data * rnd() * 2.5,
    core_dust: Math.floor(s100.core_dust * rnd() * 2.5),
  };

  const fixed = {
    '芯尘盒': {}, '信用点盒': {}, '战斗数据辑盒': {}, '成长套组': {},
  };
  [24, 12, 8, 4, 2, 1].forEach((h) => {
    fixed['芯尘盒'][h] = int(0, h >= 8 ? 40 : 400);
    fixed['信用点盒'][h] = int(0, h >= 8 ? 20 : 300);
    fixed['战斗数据辑盒'][h] = int(0, h >= 8 ? 10 : 200);
    fixed['成长套组'][h] = int(0, 3);
  });

  const qty = { ark: int(0, 150), growth: int(0, 40), challenger: int(0, 8) };
  const selectable = BOX_DEFS.map((d) => ({ name: d.name, quantity: qty[d.id], options: d.options }));

  return {
    id: i,
    snapshot: {
      recorded_at: new Date(2026, 10, 1 + (i % 28)),
      current_sync_level: level,
      bare_resources: bare,
      income_per_hour: income,
      future_income_per_hour: income,
      future_base_level: base,
      main_story_open_at: null,
      stage_clear_resources: { credit: 0, battle_data: 0, core_dust: 0 },
      fixed_boxes: fixed,
      selectable_boxes: selectable,
      challenger_pref: 'auto',
      monthly_card_boxes: 0,
      daily_wipeout_count: 0,
      wipeout_hours_each: 0,
      daily_full: false,
      extra_daily: { credit: 0, battle_data: 0, core_dust: 0 },
      upgrade_cost: { per_level: { credit: 0, battle_data: 0, core_dust: 0 }, range_start: null, range_end: null, range_total: null, tiers: COST_TIERS },
    },
  };
}

module.exports = { makeCase, COST_TIERS, INCOME, BOX_DEFS, incomeOf, rng };

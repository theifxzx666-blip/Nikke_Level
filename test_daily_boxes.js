"use strict";
const assert = require("node:assert/strict");
const C = require("./js/core");
require("./js/boxes");
const S = require("./js/scenarios");
const { BOX_DEFS } = require("./sim/cases");
const res = (credit,battle_data,core_dust) => ({ credit,battle_data,core_dust });
const date = day => new Date(day+"T00:00:00");
const s = {
  current_sync_level:474, upgrade_cost:require("./data/level_cost_table.json"),
  bare_resources:res(7441016,67170726-176916,13000-32), income_per_hour:res(57260,570220,88.18),
  selectable_boxes:BOX_DEFS.map((box,i)=>({...box,quantity:[20,2,12][i]})),
  fixed_boxes:{战斗数据辑盒:{1:9},芯尘盒:{1:10}}, challenger_pref:"auto",box_policy:"fixed_first",
  recorded_at:date("2026-12-29"),main_story_open_at:date("2027-01-05"),simulation_room:"cn",
};
const now = x => S.planForTarget(x,475,"now");
const chal = x => now(x).selectable.find(b=>b.name==="挑战者成长宝箱");
assert.deepEqual(chal(s).choices,{芯尘:2,战斗数据辑:2});
assert.deepEqual(now(s).fixed_used,{});
assert.equal(chal({...s,box_policy:"fewest"}).used,0);
assert.equal(chal({...s,bare_resources:res(0,67170726,13000)}).used,0);
assert.deepEqual(chal({...s,challenger_pref:"battle"}).choices,{战斗数据辑:2});
assert.equal(chal(S.applyKeepOneBox({...s,keep_one_box:true,selectable_boxes:[{...s.selectable_boxes[2],quantity:3}]})).used,2);
const fixedEnough = {...s,selectable_boxes:[{...s.selectable_boxes[2],quantity:12}]};
const max = S.immediateLevels(fixedEnough,true,true);
assert.equal(max.level,475);
assert.equal(max.selectable?.selectable[0].used,4);
const projected = S.futureSnapshot(s);
assert.equal(projected.fixed_boxes.战斗数据辑盒[1],9+252);
assert.equal(s.fixed_boxes.战斗数据辑盒[1],9);
assert.equal(S.simulationCount(s,0),0);
assert.equal(S.simulationCount(s,7),252);
assert.equal(S.simulationCount(s,8),270);
assert.equal(S.simulationCount({...s,simulation_room:"normal"},7),126);
assert.equal(S.simulationCount({...s,simulation_room:"off"},7),0);
assert.equal(S.simulationCount({...s,recorded_at:date("2027-01-08")},3),90);
const e={...s,selectable_boxes:[],fixed_boxes:{},income_per_hour:res(0,100,0),
  bare_resources:res(7441016,67170726-6000,13000)};
assert.equal(S.earliestTarget(e,475).seconds,86400);
assert.equal(S.earliestTarget({...e,simulation_room:"off"},475).seconds,216000);
assert.deepEqual(S.earliestTarget(e,475).plan.fixed_used,{战斗数据辑盒:{1:36}});
console.log("PASS challenger priority, simulation calendar, projection, earliest target");

/* scenarios.js — 场景 A-F 与总评估（自 Python calculator/scenarios 移植） */
(function (global) {
  "use strict";

  var C = global.NikkeCore;
  var O = global.NikkeOutpost;
  var B = global.NikkeBoxes;
  var EV = global.NikkeEvents;   // 活动收益（事件模块未加载时按「无活动」处理，行为与本改动前逐项一致）
  var RESOURCES = C.RESOURCES;
  var addRes = C.addRes;
  var subRes = C.subRes;

  /* ---------- 月卡（默认关闭） ----------
     月卡每日到账 1 个「30 天成长补给箱」，属自选箱（芯尘 10h / 信用 30h / 战斗 10h 三选一）。
     计入区间 = [数据日期, 新主线开放日]，天数与等待期自然积累同口径（等待 N 天 → N 个）。
     只并入「开放日快照」（future 口径）；现状四档与 box_gain_vs_now 均不涉及。 */
  var MONTHLY_CARD_BOX = "30天成长补给箱";
  var MONTHLY_CARD_OPTIONS = [
    { label: "芯尘", rewards: { core_dust: 10 }, mode: "hours" },
    { label: "信用点", rewards: { credit: 30 }, mode: "hours" },
    { label: "战斗数据辑", rewards: { battle_data: 10 }, mode: "hours" },
  ];
  /* 等待期天数 → 月卡箱总数（未开启/天数为 0 或负 → 0） */
  function monthlyCardBoxCount(snapshot, days) {
    if (!snapshot || !snapshot.monthly_card) return 0;
    var per = snapshot.monthly_card_per_day;
    if (per === undefined || per === null || per === "") per = 1;
    per = Number(per);
    if (!isFinite(per) || per <= 0) return 0;
    return Math.round(Math.max(0, Math.round(days)) * per);   // 箱数取整，避免出现小数个箱
  }
  /* 把月卡箱并入快照的自选箱（就地改副本，调用方保证是副本） */
  function addMonthlyCardBoxes(snap, count) {
    if (!(count > 0)) return snap;
    var list = snap.selectable_boxes || (snap.selectable_boxes = []);
    var hit = null;
    list.forEach(function (b) { if (b.name === MONTHLY_CARD_BOX) hit = b; });
    if (hit) hit.quantity = (hit.quantity || 0) + count;
    else list.push({ name: MONTHLY_CARD_BOX, quantity: count, options: MONTHLY_CARD_OPTIONS });
    return snap;
  }

  /* 「每种箱保留 1 个」：对固定小时箱（箱型 × 档位）与自选箱（按名称）各减 1，下限 0。
     返回新快照（浅拷贝 + 箱对象深拷贝），不改原快照 —— 供「收藏向」开关使用。
     注意不能用 JSON 深拷贝（会把 recorded_at 等 Date 转成字符串）。 */
  function applyKeepOneBox(snapshot) {
    if (!snapshot || !snapshot.keep_one_box) return snapshot;
    var out = Object.assign({}, snapshot);
    out.fixed_boxes = {};
    Object.keys(snapshot.fixed_boxes || {}).forEach(function (label) {
      var row = snapshot.fixed_boxes[label] || {}, copy = {};
      Object.keys(row).forEach(function (h) { copy[h] = Math.max(0, (row[h] || 0) - 1); });
      out.fixed_boxes[label] = copy;
    });
    out.selectable_boxes = (snapshot.selectable_boxes || []).map(function (b) {
      return Object.assign({}, b, { quantity: Math.max(0, (b.quantity || 0) - 1) });
    });
    out.keep_one_box_applied = true;
    return out;
  }

  function daysToTarget(shortage, daily) {
    var days = {};
    RESOURCES.forEach(function (r) {
      days[r] = shortage[r] <= 0 ? 0 : ((daily[r] || 0) > 0 ? shortage[r] / daily[r] : Infinity);
    });
    var bottleneck = RESOURCES.reduce(function (mx, r) { return days[r] > days[mx] ? r : mx; }, RESOURCES[0]);
    return { days_by_resource: days, days: days[bottleneck], bottleneck: bottleneck };
  }

  function noBoxToTarget(snapshot, target) {
    target = target || snapshot.target_sync_level;
    var steps = Math.max(0, target - snapshot.current_sync_level);
    var required = C.costForLevels(snapshot, snapshot.current_sync_level, steps);
    var daily = C.dailyIncome(snapshot, snapshot.daily_wipeout_count, snapshot.wipeout_hours_each);
    var sched = EV ? EV.schedule(snapshot) : null;
    var t0 = (EV && snapshot.recorded_at) ? EV.localISO(new Date(snapshot.recorded_at)) : null;
    function solve(evRes) {
      var shortage = {};
      RESOURCES.forEach(function (r) {
        shortage[r] = Math.max(0.0, required[r] - snapshot.bare_resources[r] - ((evRes && evRes[r]) || 0));
      });
      return daysToTarget(shortage, daily);
    }
    var result = solve(null);
    var evRes = null;
    if (sched && sched.dates.length && t0 && isFinite(result.days)) {
      // 活动直接资源计入（本口径不开箱，箱子不计入）：等待天数与活动到账天数互为前提，迭代到自洽
      var d = result.days;
      for (var it = 0; it < 8; it++) {
        var e = EV.totalsForWindow(sched, EV.addDays(t0, 1), EV.addDays(t0, Math.ceil(d))).res;
        var trial = solve(e);
        evRes = e;
        if (!isFinite(trial.days)) { d = trial.days; break; }
        if (trial.days >= d - 1e-9) { d = trial.days; break; }   // 不再下降 → 收敛
        d = trial.days;
      }
      result = solve(evRes);
    }
    var shortage2 = {};
    RESOURCES.forEach(function (r) {
      shortage2[r] = Math.max(0.0, required[r] - snapshot.bare_resources[r] - ((evRes && evRes[r]) || 0));
    });
    result.target = target; result.steps = steps; result.required = required; result.shortage = shortage2;
    result.daily_income = daily; result.uses_boxes = false;
    result.event_resources = evRes || C.zeroRes();
    var start = new Date(snapshot.recorded_at.getTime());
    var estimated = new Date(start.getTime() + result.days * 86400000);
    result.estimated_at = isFinite(estimated.getTime()) ? C.isoMinutes(estimated) : null;
    return result;
  }

  function boxRewards(hours, units, income) {
    var rewards = C.zeroRes();
    RESOURCES.forEach(function (r) {
      var value = hours[r] * (income[r] || 0);
      rewards[r] = Math.floor(value + Math.min(1e-9, Math.abs(value) * Number.EPSILON)) + units[r];
    });
    return rewards;
  }

  function fixedHoursOf(fixedBoxes) {
    // 单位速率下，固定小时箱折算值就是未取整损失的总小时数。
    return B.fixedBoxResources({ fixed_boxes: fixedBoxes }, { credit: 1, battle_data: 1, core_dust: 1 });
  }

  /* 单资源上界：假设方舟等自选箱可以同时给三种资源各自最优的奖励，实际可达等级仍由分配方案决定。 */
  function boxResourcesOf(snapshot, income, fixedOnly) {
    var hours = fixedHoursOf(snapshot.fixed_boxes);
    var units = C.zeroRes();
    if (!fixedOnly) {
      (snapshot.selectable_boxes || []).forEach(function (box) {
        if (!(box.quantity > 0)) return;
        RESOURCES.forEach(function (r) {
          var best = 0, bestHours = 0, bestUnits = 0;
          (box.options || []).forEach(function (opt) {
            var amount = (opt.rewards && opt.rewards[r]) || 0;
            var value = opt.mode === "units" ? amount : amount * (income[r] || 0);
            if (value > best) {
              best = value;
              bestHours = opt.mode === "units" ? 0 : amount;
              bestUnits = opt.mode === "units" ? amount : 0;
            }
          });
          hours[r] += bestHours * box.quantity;
          units[r] += bestUnits * box.quantity;
        });
      });
    }
    return boxRewards(hours, units, income);
  }

  function solveBoxPlan(snapshot, base, steps, income) {
    var needed = C.costForLevels(snapshot, snapshot.current_sync_level, steps);
    var solverBase = Object.assign({}, base);
    // 裸资源可能含小数，但箱奖励为整数；求解时把正缺口向上取整，避免小数小时奖励虚报达标。
    RESOURCES.forEach(function (r) {
      var gap = needed[r] - base[r];
      if (gap > 0) solverBase[r] = needed[r] - Math.ceil(gap - 1e-9);
    });
    var plan = B.optimizeSelectableForTarget(snapshot, solverBase, steps, income);
    plan.fixed = boxResourcesOf(snapshot, income, true);
    if (plan.error) return plan;
    var hours = fixedHoursOf(plan.fixed_used), units = C.zeroRes();
    var rows = (plan.selectable || []).slice();
    (snapshot.selectable_boxes || []).forEach(function (box) {
      if (!(box.quantity > 0)) return;
      var index = rows.findIndex(function (entry) { return entry.name === box.name; });
      if (index < 0) return;
      var used = rows.splice(index, 1)[0];
      (box.options || []).forEach(function (opt) {
        var count = (used.choices && used.choices[opt.label]) || 0;
        var into = opt.mode === "units" ? units : hours;
        if (count) RESOURCES.forEach(function (r) { into[r] += ((opt.rewards && opt.rewards[r]) || 0) * count; });
      });
    });
    var available = addRes(base, boxRewards(hours, units, income));
    // 结算余额仅供本页扣除，保持导出和云端方案结构不变。
    Object.defineProperty(plan, "balance", {value: C.zeroRes()});
    RESOURCES.forEach(function (r) { plan.balance[r] = Math.max(0, available[r] - needed[r]); });
    RESOURCES.forEach(function (r) { plan.remaining_shortage[r] = Math.max(0, needed[r] - available[r]); });
    plan.feasible = RESOURCES.every(function (r) { return plan.remaining_shortage[r] <= 1e-9; });
    if (!plan.feasible) {
      // 补入的小时箱与方案内小时合计后才取整，直接用剩余缺口除以时产会丢掉进位。
      plan.extra_hour_boxes = C.zeroRes();
      RESOURCES.forEach(function (r) {
        var miss = plan.remaining_shortage[r];
        if (miss <= 1e-9 || !(income[r] > 0)) return;
        var lo = 1, hi = Math.ceil(Math.ceil(miss) / income[r]) + 1;
        if (!Number.isSafeInteger(hi)) return;
        var trial = Object.assign({}, hours);
        while (lo < hi) {
          var mid = lo + Math.floor((hi - lo) / 2);
          trial[r] = hours[r] + mid;
          if (needed[r] - (base[r] + boxRewards(trial, units, income)[r]) <= 1e-9) hi = mid;
          else lo = mid + 1;
        }
        plan.extra_hour_boxes[r] = lo;
      });
    }
    return plan;
  }

  function levelsFrom(snapshot, base, includeFixed, includeSelectable, income) {
    var boxSnapshot = includeFixed ? snapshot : Object.assign({}, snapshot, { fixed_boxes: {} });
    var fixed = includeFixed ? boxResourcesOf(snapshot, income, true) : C.zeroRes();
    var resources = addRes(base, fixed);
    var steps = C.affordableLevels(resources, snapshot, snapshot.current_sync_level);
    var result = { level: snapshot.current_sync_level + steps, steps: steps, resources_before_selectable: resources, fixed: fixed, selectable: null };
    if (includeSelectable) {
      // 固定箱和自选箱先合计小时再取整；若先取整固定箱，二分上界可能漏掉可达等级。
      var pool = addRes(base, boxResourcesOf(boxSnapshot, income));
      var low = steps + 1, high = C.affordableLevels(pool, snapshot, snapshot.current_sync_level);
      while (low <= high) {
        var mid = Math.floor((low + high) / 2);
        var plan = solveBoxPlan(boxSnapshot, base, mid, income);
        if (plan.feasible) {
          result.level = snapshot.current_sync_level + mid;
          result.steps = mid;
          result.selectable = plan;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      // 固定箱已经够到最高级时，仍需重建优先使用定量箱的明细。
      if (!result.selectable && steps && snapshot.box_policy === "fixed_first") {
        result.selectable = solveBoxPlan(boxSnapshot, base, steps, income);
      }
    }
    return result;
  }

  function immediateLevels(snapshot, includeFixed, includeSelectable, incomePerHour) {
    var base = addRes(snapshot.bare_resources, snapshot.stage_clear_resources || {});
    return levelsFrom(snapshot, base, includeFixed, includeSelectable, incomePerHour || snapshot.income_per_hour);
  }

  /* 开放日当天的快照：裸资源按等待期自然积累（当前收益 + 每日歼灭），收益切换到新基地收益 */
  // 国服普通模拟室 1-A 至 5-C：道具 9120001 共 18 个。只计数据日次日起的完整游戏日。
  // 制作组笔记第 12 期 https://www.taptap.cn/moment/885177901660504078
  function simulationCount(snapshot, days) {
    var mode = snapshot.simulation_room;
    if (!days || days < 0 || !snapshot.recorded_at || (mode !== "cn" && mode !== "normal")) return 0;
    if (mode === "normal") return 18 * days;
    var start = new Date(snapshot.recorded_at);
    var first = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate() + 1) / 86400000;
    var weeks = Math.floor(days / 7);
    var doubleDays = 2 * weeks;
    function weekend(day) { return (day + 4) % 7 === 0 || (day + 4) % 7 === 6; }
    for (var d = first + 7 * weeks; d < first + days; d++) if (weekend(d)) doubleDays++;
    // 跨年活动只增补工作日，避免周末叠到四倍。
    var last = Math.min(first + days - 1, Date.UTC(2027, 0, 5) / 86400000);
    for (var day = Math.max(first, Date.UTC(2026, 11, 30) / 86400000); day <= last; day++) {
      if (!weekend(day)) doubleDays++;
    }
    return 18 * (days + doubleDays);
  }

  function withSimulation(snapshot, days) {
    var count = simulationCount(snapshot, days);
    if (!count) return snapshot;
    var fixed = Object.assign({}, snapshot.fixed_boxes);
    var boxes = fixed["战斗数据辑盒"] = Object.assign({}, fixed["战斗数据辑盒"]);
    boxes[1] = (Number(boxes[1]) || 0) + count;
    return Object.assign({}, snapshot, { fixed_boxes: fixed, simulation_boxes: count });
  }

  function futureSnapshot(snapshot) {
    var openAt = new Date(snapshot.main_story_open_at.getTime());
    var start = new Date(snapshot.recorded_at.getTime());
    var natural = C.incomeBetween(snapshot, start, openAt);
    var wipeoutHours = dailyWipeoutHours(snapshot);
    /* R62（2026-10-26）口径统一：歼灭次数与月卡箱都只能按「完整过去的天数」计
       —— 7.5 天只做得了 7 天的歼灭、只领得到 7 天的月卡箱。
       此处原为 Math.round（7.5→8），与 scenarioPlans 里 floor(daysF) 的同一指标相差 1 次歼灭，
       导致「全箱梭哈」与「场景对比」两块给出不同的开放日等级。 */
    var days = Math.max(0, Math.floor((openAt.getTime() - start.getTime()) / 86400000 + 1e-9));
    RESOURCES.forEach(function (r) {
      natural[r] += (snapshot.income_per_hour[r] || 0.0) * wipeoutHours * days;
    });
    var future = JSON.parse(JSON.stringify(snapshot));
    future.bare_resources = addRes(snapshot.bare_resources, natural);
    future.income_per_hour = snapshot.future_income_per_hour || snapshot.income_per_hour;
    // 活动收益：等待期内（到开放日当天为止）到账的活动资源 + 箱量并入开放日快照
    if (EV) {
      var sched = EV.schedule(snapshot);
      if (sched.dates.length) future = EV.inject(future, sched, EV.localISO(openAt));
    }
    // 月卡（默认关闭）：等待期每日 1 个「30 天成长补给箱」并入开放日箱量
    var mcCount = monthlyCardBoxCount(snapshot, days);
    if (mcCount > 0) addMonthlyCardBoxes(future, mcCount);
    future.monthly_card_boxes = mcCount;
    return withSimulation(future, days);
  }

  function openingDay(snapshot, stageClear) {
    if (!snapshot.main_story_open_at || !snapshot.future_base_level) return null;
    var future = futureSnapshot(snapshot);
    return {
      snapshot: future,
      base: addRes(future.bare_resources, stageClear || future.stage_clear_resources || {}),
      natural: subRes(future.bare_resources, snapshot.bare_resources),
      days: Math.max(0, (snapshot.main_story_open_at.getTime() - snapshot.recorded_at.getTime()) / 86400000),
    };
  }

  function futureMainStoryScenario(snapshot, projection) {
    if (projection === undefined) projection = openingDay(snapshot);
    if (!projection) {
      return { available: false, reason: "未填写新主线开放时间或未来基地收益" };
    }
    var future = projection.snapshot;
    var result = levelsFrom(future, projection.base, true, true, future.income_per_hour);
    /* 开箱收益对比：同一批箱子（现状库存）按新基地收益 vs 当前收益折算出的资源差额，
       再除以箱子落地等级的单级消耗 —— 只反映「箱子更值钱」这部分，不含等待期自然积累。
       R60：改成**连续口径（小数级）**。旧口径是「两次整数等级之差」，1.85% 的收益差折合 ≈0.9 级，
             正好压在 0/1 边界上：实测同一库存 10-16~10-26 恒为 0，而箱量 ±3% 就能在 0/1 之间来回翻，
             表现为「多赚 1 级」忽然变「多赚 0 级」。连续值不再受取整边界影响。 */
    var boxGain = 0;
    if (snapshot.future_income_per_hour) {
      var boxNow = boxResourcesOf(snapshot, snapshot.income_per_hour);
      var boxFut = boxResourcesOf(snapshot, snapshot.future_income_per_hour);
      var costAt = C.costForLevel(snapshot.upgrade_cost, result.level) || {};
      var minLv = Infinity;
      RESOURCES.forEach(function (r) {
        var d = (boxFut[r] || 0) - (boxNow[r] || 0);
        if (d > 0 && (costAt[r] || 0) > 0) minLv = Math.min(minLv, d / costAt[r]);
      });
      boxGain = isFinite(minLv) ? Math.max(0, minLv) : 0;
    }
    return {
      available: true, open_at: C.isoMinutes(snapshot.main_story_open_at),
      natural_before_open: projection.natural,
      projected_bare: future.bare_resources, result: result,
      box_gain_vs_now: boxGain,
      monthly_card_boxes: future.monthly_card_boxes || 0,   // 月卡并入开放日快照的箱数（0 = 未开启）
      projected_snapshot: future,   // 开放日快照（含活动箱；供 future 口径算箱量）
    };
  }

  /* 指定目标等级的「开够即停」自选箱方案
     mode = "now"（当前基地收益，**不含推图收益**）| "future"（开放日新基地收益 + 等待期自然积累 + 推图收益）
     与 immediateLevels 同口径：可用资源 = 裸资源 + 固定小时箱
     推图收益（stage_clear_resources）只在 future 口径计入，且**只计一次** ——
     现状口径一律不计（项目铁律 5），boxes.js 侧也不再叠加（2026-10-14 修 ×2） */
  function planForTarget(snapshot, targetLevel, mode, projection) {
    var steps = Math.max(0, targetLevel - snapshot.current_sync_level);
    if (mode !== "future") return solveBoxPlan(snapshot, snapshot.bare_resources, steps, snapshot.income_per_hour);
    if (projection === undefined) projection = openingDay(snapshot);
    if (!projection) return null;
    var future = projection.snapshot;
    return solveBoxPlan(future, projection.base, steps, future.income_per_hour);
  }

  // 当前时产与模拟室箱累计单调不减，求最早可行整数秒。
  function earliestTarget(snapshot, target) {
    var rate = snapshot.income_per_hour, base = snapshot.bare_resources;
    var steps = Math.max(0, target - snapshot.current_sync_level);
    var cost = C.costForLevels(snapshot, snapshot.current_sync_level, steps);
    var lo = 0, hi = 0;
    RESOURCES.forEach(function (r) {
      if (rate[r] > 0) hi = Math.max(hi, Math.ceil(Math.ceil(cost[r] - base[r]) * 3600 / rate[r]) + 1);
    });
    function at(t) {
      var balance = C.zeroRes();
      RESOURCES.forEach(function (r) {
        var yieldPerHour = Math.max(0, rate[r] || 0);
        var raw = yieldPerHour * t / 3600;
        balance[r] = base[r] + Math.floor(raw + raw * Number.EPSILON);
      });
      return solveBoxPlan(withSimulation(snapshot, Math.floor(t / 86400)), balance, steps, rate);
    }
    if (!Number.isSafeInteger(hi)) return null;
    var plan = at(hi);
    if (!plan.feasible) return null;
    while (lo < hi) {
      var mid = lo + Math.floor((hi - lo) / 2);
      var trial = at(mid);
      if (trial.feasible) { hi = mid; plan = trial; }
      else lo = mid + 1;
    }
    return { seconds: hi, plan: plan, simulation_boxes: simulationCount(snapshot, Math.floor(hi / 86400)) };
  }

  function dailyWipeoutHours(snapshot) {
    return snapshot.daily_full === false ? 0 : Math.max(0, snapshot.daily_wipeout_count || 0) * (snapshot.wipeout_hours_each || 0);
  }

  function effectiveRate(snapshot, when) {
    var source = snapshot.income_per_hour;
    if (snapshot.main_story_open_at && when >= snapshot.main_story_open_at) {
      source = snapshot.future_income_per_hour || source;
    }
    var factor = 1.0 + (dailyWipeoutHours(snapshot) / 24.0);
    return { credit: (source.credit || 0.0) * factor, battle_data: (source.battle_data || 0.0) * factor, core_dust: (source.core_dust || 0.0) * factor };
  }

  function naturalToTarget(snapshot, target) {
    var level = snapshot.current_sync_level;
    var balance = { credit: snapshot.bare_resources.credit, battle_data: snapshot.bare_resources.battle_data, core_dust: snapshot.bare_resources.core_dust };
    var when = new Date(snapshot.recorded_at.getTime());
    var start = when.getTime();
    var sched = EV ? EV.schedule(snapshot) : null;
    var eventTotal = C.zeroRes();
    /* 时间轴推进时把「凌晨 04:00 到账」的活动日产出入账 */
    function harvestTo(toMs) {
      if (!sched || !sched.dates.length) return;
      var h = EV.harvest(sched, when.getTime(), toMs);
      if (!h.days) return;
      balance = addRes(balance, h.res);
      eventTotal = addRes(eventTotal, h.res);
    }
    var guard = 0;
    while (level < target && guard < 10000) {
      guard += 1;
      var cost = C.costForLevel(snapshot.upgrade_cost, level);
      if (balance.credit >= cost.credit && balance.battle_data >= cost.battle_data && balance.core_dust >= cost.core_dust) {
        balance = subRes(balance, cost);
        level += 1;
        continue;
      }
      var rate = effectiveRate(snapshot, when);
      var waits = [];
      RESOURCES.forEach(function (r) {
        if (cost[r] > balance[r] && rate[r] > 0) waits.push((cost[r] - balance[r]) / rate[r]);
      });
      if (!waits.length) break;
      var waitHours = Math.max.apply(null, waits);
      var nextSwitch = snapshot.main_story_open_at ? new Date(snapshot.main_story_open_at.getTime()) : null;
      if (nextSwitch && when < nextSwitch && nextSwitch.getTime() < when.getTime() + waitHours * 3600000) {
        var hours = (nextSwitch.getTime() - when.getTime()) / 3600000.0;
        var rate2 = effectiveRate(snapshot, when);
        balance = addRes(balance, { credit: rate2.credit * hours, battle_data: rate2.battle_data * hours, core_dust: rate2.core_dust * hours });
        harvestTo(nextSwitch.getTime());
        when = new Date(nextSwitch.getTime());
      } else {
        balance = addRes(balance, { credit: rate.credit * waitHours, battle_data: rate.battle_data * waitHours, core_dust: rate.core_dust * waitHours });
        harvestTo(when.getTime() + waitHours * 3600000);
        when = new Date(when.getTime() + waitHours * 3600000);
      }
    }
    return {
      level: level, target: target,
      estimated_at: C.isoMinutes(when),
      days: (when.getTime() - start) / 86400000.0,
      remaining: balance, uses_boxes: false,
      event_resources: eventTotal,
    };
  }

  /* 场景 F（三方案对比）：立即行不计推图，开放日行使用统一投影与推图 ×1 的底盘。 */
  function scenarioF(snapshot, target, stageClear, projection, openingResult) {
    target = target || snapshot.alternate_target_level;
    var start = new Date(snapshot.recorded_at.getTime());
    if (projection === undefined) projection = openingDay(snapshot, stageClear);

    var immediatePlan = planForTarget(snapshot, target, "now");
    var immediateFixed = immediatePlan.fixed;
    var fixedRes = addRes(snapshot.bare_resources, immediateFixed);
    var immediateLevelAfter = snapshot.current_sync_level + C.affordableLevels(fixedRes, snapshot, snapshot.current_sync_level);
    if (immediatePlan.feasible) immediateLevelAfter = Math.max(immediateLevelAfter, target);
    var immediate = {
      name: "现在立即开箱冲级", target: target,
      feasible: immediatePlan.feasible,
      level: immediateLevelAfter,
      date: C.isoMinutes(start),
      days: 0.0,
      boxes: immediatePlan.selectable || [],
      fixed_box_resources: immediateFixed,
      assumption: "不动现有箱子，直接按当前仓库道具数量在当前基地收益下开箱升级，得到开箱后的预计等级",
    };

    var post;
    if (projection) {
      var future = projection.snapshot;
      var postPlan = planForTarget(snapshot, target, "future", projection);
      var postResult = openingResult || levelsFrom(future, projection.base, true, true, future.income_per_hour);
      post = {
        name: "等新主线开放后再开箱", target: target, feasible: postPlan.feasible,
        date: C.isoMinutes(snapshot.main_story_open_at),
        days: postPlan.feasible ? projection.days : null,
        level: postResult.level,
        boxes: postPlan.selectable || [],
        fixed_box_resources: postResult.fixed,
        natural_before_open: projection.natural,
        assumption: "等待期计入自然积累（含每日歼灭）、活动和月卡；开放日计一次推图收益，并按新基地收益估算全开等级",
      };
    } else {
      post = { name: "等新主线开放后再开箱", target: target, feasible: false, level: snapshot.current_sync_level, days: null, assumption: "未填写新主线开放日期或未来基地收益，无法计算此方案" };
    }

    var naturalRow = naturalToTarget(snapshot, target);
    naturalRow.name = "先升级再自然增长";
    naturalRow.assumption = "完全不开箱子，先用现有资源升到当前能到的等级，之后靠每日收益和一举歼灭自然增长到目标等级";
    return {
      target: target,
      rows: [immediate, post, naturalRow],
      recommendation: post.feasible ? "等新主线开放后再开箱" : "先升级再自然增长",
    };
  }

  /* 活动收益汇总（供结果区渲染）
     计入区间 = [max(活动开始日, 数据日期+1), 活动结束日]；已结束的活动贡献恒为 0 */
  function eventSummary(snapshot) {
    var out = { available: false, meta: [], totals: null, days: 0, level_gain: 0,
                hits_future: false, future_open: null, income: null };
    if (!EV) return out;
    var sched = EV.schedule(snapshot);
    out.meta = sched.meta;
    out.totals = sched.totals;
    out.days = sched.dates.length;
    out.available = out.days > 0;
    if (!out.available) return out;
    // 折合等级增量：同一底盘（裸资源 + 全部箱）下「有活动 vs 无活动」的全箱梭哈等级差
    var withEv = EV.inject(snapshot, sched, null);
    var lv1 = immediateLevels(withEv, true, true, withEv.income_per_hour).level;
    var lv0 = immediateLevels(snapshot, true, true, withEv.income_per_hour).level;
    out.level_gain = Math.max(0, lv1 - lv0);
    out.with_event_level = lv1;
    out.without_event_level = lv0;
    // 活动到账与新主线开放日的关系（影响等待期积累 / 开放日后的收益）
    if (snapshot.main_story_open_at) {
      var od = EV.localISO(new Date(snapshot.main_story_open_at));
      out.future_open = od;
      out.days_before_open = sched.dates.filter(function (d) { return d < od; }).length;
      out.days_after_open = sched.dates.filter(function (d) { return d >= od; }).length;
      out.hits_future = out.days_before_open > 0 || out.days_after_open > 0;
      out.before_open = EV.sumThrough(sched, EV.addDays(od, -1));
      out.after_open = EV.totalsForWindow(sched, od, null);
    }
    return out;
  }

  function evaluate(snapshot) {
    // 「预计新主线推图收益」是新主线开放后才拿得到的一次性资源：
    // 现状口径（不开箱 / 仅固定箱 / 全箱梭哈）一律不计入；新主线（future）口径保留
    var stage = snapshot.stage_clear_resources || {};
    var hasStage = RESOURCES.some(function (r) { return (stage[r] || 0) > 1e-9; });
    var snapNow = hasStage ? Object.assign({}, snapshot, { stage_clear_resources: C.zeroRes() }) : snapshot;
    // 「现状」四档（no_box / bare / fixed / selectable）一律不注入活动收益：
    // 活动从「数据日期次日」才到账，今天能拿到的东西里没有活动剩余产出（详见提示词 3.1-4 / 7.1）
    var hasAct = !!(snapshot.activities && snapshot.activities.length);
    var snapNowPlain = hasAct ? Object.assign({}, snapNow, { activities: [] }) : snapNow;
    var noBox = noBoxToTarget(snapNowPlain, snapshot.target_sync_level);
    var bare = immediateLevels(snapNow);
    var fixed = immediateLevels(snapNow, true);
    var selectable = immediateLevels(snapNow, true, true);
    var projection = openingDay(snapshot);
    var future = futureMainStoryScenario(snapshot, projection);
    var bareRes = bare.resources_before_selectable;
    var fixedRes = fixed.resources_before_selectable;
    var selRes = addRes(bareRes, boxResourcesOf(snapNow, snapNow.income_per_hour));
    var perResource = {
      bare: {}, fixed: {}, selectable: {},
      // 三资源的「全箱梭哈口径可用量」（与上面三组单资源等级同源）：
      // 供上层做缺口折算（还缺多少个 1H 箱）与配平诊断；不参与任何既有数值。
      //   bare     = 裸资源（现状口径：不含推图收益、不含活动）
      //   fixed    = 裸资源 + 固定小时箱全开
      //   selectable = 裸资源 + 固定小时箱全开 + 自选箱（每箱按该资源最优选项）
      _res: { bare: bareRes, fixed: fixedRes, selectable: selRes }
    };
    RESOURCES.forEach(function (r) {
      perResource.bare[r] = snapshot.current_sync_level + C.affordableLevelsSingle(bareRes, snapshot, snapshot.current_sync_level, r);
      perResource.fixed[r] = snapshot.current_sync_level + C.affordableLevelsSingle(fixedRes, snapshot, snapshot.current_sync_level, r);
      perResource.selectable[r] = snapshot.current_sync_level + C.affordableLevelsSingle(selRes, snapshot, snapshot.current_sync_level, r);
    });
    // 按「目标同步器等级」优化的自选箱分配（当前收益）：到 target 需要怎么开箱
    var targetSteps = Math.max(0, snapshot.target_sync_level - snapshot.current_sync_level);
    var targetPlanNow = targetSteps > 0 ? planForTarget(snapNow, snapshot.target_sync_level, "now") : null;
    // 按「目标同步器等级」优化的自选箱分配（新主线开放后，未来收益 + 等待期自然积累）
    var targetPlanFuture = targetSteps > 0 ? planForTarget(snapshot, snapshot.target_sync_level, "future", projection) : null;
    // 各类资源最大等级复用开放日投影与完整底盘。
    if (projection) {
      var fSnap = projection.snapshot;
      var fBare = projection.base;
      var fFixed = future.result.resources_before_selectable;
      var fSel = addRes(fBare, boxResourcesOf(fSnap, fSnap.income_per_hour));
      perResource.future_bare = {};
      perResource.future_fixed = {};
      perResource.future_selectable = {};
      // 未来口径的三资源可用量（裸 + 等待期积累 + 推图 ×1 + 固定箱全开 + 自选箱全给该项）
      // 供「三资源配平诊断」开放日口径折算 1H 箱；不参与任何既有数值。
      perResource._res.future_selectable = fSel;
      RESOURCES.forEach(function (r) {
        perResource.future_bare[r] = snapshot.current_sync_level + C.affordableLevelsSingle(fBare, snapshot, snapshot.current_sync_level, r);
        perResource.future_fixed[r] = snapshot.current_sync_level + C.affordableLevelsSingle(fFixed, snapshot, snapshot.current_sync_level, r);
        perResource.future_selectable[r] = snapshot.current_sync_level + C.affordableLevelsSingle(fSel, snapshot, snapshot.current_sync_level, r);
      });
    }
    /* scenarioF 的三组方案（立即 / 开放日后 / 自然增长）最重，里面含 naturalToTarget 的逐级推进。
       旧实现把「备选目标」这一份算了两遍（scenario_f 与 scenario_f_alt 参数完全相同），
       而 scenario_f 在任何地方都没被读取 —— 白算一整份。现在算一次、两处引用。 */
    var scenAlt = scenarioF(snapNow, snapshot.alternate_target_level, stage, projection, future.result);
    var scenTarget = snapshot.target_sync_level === snapshot.alternate_target_level
      ? Object.assign({}, scenAlt)
      : scenarioF(snapNow, snapshot.target_sync_level, stage, projection, future.result);
    return {
      no_box: noBox, bare: bare, fixed: fixed, selectable: selectable,
      future_main_story: future,
      scenario_f: Object.assign({}, scenAlt),
      scenario_f_target: scenTarget,
      scenario_f_alt: scenAlt,
      per_resource: perResource,
      // 目标等级口径的自选箱分配（当前收益 / 新主线后）
      target_selectable_now: targetPlanNow,
      target_selectable_future: targetPlanFuture,
      // 活动收益汇总（供结果区渲染；无活动时 available=false）
      event_summary: eventSummary(snapshot),
    };
  }

  global.NikkeScenarios = {
    noBoxToTarget: noBoxToTarget,
    immediateLevels: immediateLevels,
    futureSnapshot: futureSnapshot,
    futureMainStoryScenario: futureMainStoryScenario,
    monthlyCardBoxCount: monthlyCardBoxCount,
    applyKeepOneBox: applyKeepOneBox,
    planForTarget: planForTarget,
    earliestTarget: earliestTarget,
    simulationCount: simulationCount,
    scenarioF: scenarioF,
    naturalToTarget: naturalToTarget,
    evaluate: evaluate,
    eventSummary: eventSummary,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.NikkeScenarios;
})(typeof window !== "undefined" ? window : globalThis);

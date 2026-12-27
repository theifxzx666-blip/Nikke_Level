/* boxes.js — 固定箱折算与自选箱库存分配 */
(function (global) {
  "use strict";

  var C = global.NikkeCore;
  var RESOURCES = C.RESOURCES;
  var EPS = 1e-9;
  var FIXED = { "芯尘盒": ["core_dust"], "信用点盒": ["credit"],
    "战斗数据辑盒": ["battle_data"], "成长套组": RESOURCES };
  var CHALLENGER_REWARD_KEY = { battle: "battle_data", dust: "core_dust" };

  function stock(n) {
    var value = Math.floor(Number(n));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
  function rate(inc, r) { return (inc && inc[r]) || 0; }
  function hourYield(hours, inc, r) {
    var v = hours * rate(inc, r);
    // 仅修正乘法落在整数下方的浮点尾差；不按单箱或箱种取整。
    return Math.floor(v + Math.min(EPS, Math.abs(v) * Number.EPSILON));
  }
  function fixedGroups(fixed) {
    var groups = [];
    Object.keys(FIXED).forEach(function (name) {
      var map = (fixed && fixed[name]) || {};
      Object.keys(map).sort(function (a, b) { return Number(b) - Number(a); }).forEach(function (key) {
        var h = Number(key), n = stock(map[key]);
        if (h > 0 && n) groups.push({ name: name, key: key, hours: h, quantity: n, resources: FIXED[name] });
      });
    });
    return groups;
  }
  function hoursOfFixed(groups) {
    var hours = C.zeroRes();
    groups.forEach(function (g) {
      g.resources.forEach(function (r) { hours[r] += g.hours * g.quantity; });
    });
    return hours;
  }
  function fixedBoxResources(snapshot, inc) {
    var hours = hoursOfFixed(fixedGroups(snapshot.fixed_boxes));
    var out = C.zeroRes();
    RESOURCES.forEach(function (r) { out[r] = hourYield(hours[r], inc, r); });
    return out;
  }
  function subtract(needed, base) {
    var gaps = C.zeroRes();
    RESOURCES.forEach(function (r) { gaps[r] = Math.max(0, (needed[r] || 0) - ((base && base[r]) || 0)); });
    return gaps;
  }
  function missing(gap, hours, units, inc, r) {
    var rest = (gap[r] || 0) - (hourYield(hours, inc, r) + units);
    return rest > EPS ? rest : 0;
  }
  // 若本堆不够就开到上限；否则用与最终重放一致的判据取最小整数箱数。
  function countToCover(max, covers) {
    var lo = 0, hi = max;
    while (lo < hi) {
      var mid = lo + Math.floor((hi - lo) / 2);
      if (covers(mid)) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
  function fillFixed(groups, gaps, inc, startHours, units) {
    var hours = Object.assign({}, startHours), used = {};
    groups.forEach(function (g) {
      var take = 0;
      g.resources.forEach(function (r) {
        if (rate(inc, r) <= 0 || !missing(gaps, hours[r], units[r], inc, r)) return;
        take = Math.max(take, countToCover(g.quantity, function (n) {
          return !missing(gaps, hours[r] + g.hours * n, units[r], inc, r);
        }));
      });
      if (!take) return;
      if (!used[g.name]) used[g.name] = {};
      used[g.name][g.key] = take;
      g.resources.forEach(function (r) { hours[r] += g.hours * take; });
    });
    var remaining = C.zeroRes();
    RESOURCES.forEach(function (r) { remaining[r] = missing(gaps, hours[r], units[r], inc, r); });
    return { used: used, remaining_shortage: remaining };
  }
  function fixedFillGaps(snapshot, gaps, inc) {
    return fillFixed(fixedGroups(snapshot.fixed_boxes), gaps, inc, C.zeroRes(), C.zeroRes());
  }
  function fixedBoxesNeeded(snapshot, baseResources, targetSteps, inc, preConsumed) {
    var needed = C.costForLevels(snapshot, snapshot.current_sync_level, targetSteps);
    return fillFixed(fixedGroups(snapshot.fixed_boxes), subtract(needed, baseResources), inc,
      C.zeroRes(), preConsumed ? C.addRes(C.zeroRes(), preConsumed) : C.zeroRes());
  }

  function rewardKey(option) {
    var keys = Object.keys(option.rewards || {}).filter(function (r) { return option.rewards[r] > 0; });
    return keys.length === 1 ? keys[0] : null;
  }
  function isChallenger(box) {
    var opts = box.options || [];
    if (opts.length !== 2 || !opts.every(function (o) { return o.mode === "units" && rewardKey(o); })) return false;
    var keys = opts.map(rewardKey).sort();
    return box.name === "挑战者成长宝箱" && keys[0] === "battle_data" && keys[1] === "core_dust";
  }
  function duplicateLabel(box) {
    var seen = Object.create(null);
    return (box.options || []).some(function (o) {
      if (Object.prototype.hasOwnProperty.call(seen, o.label)) return true;
      seen[o.label] = true;
      return false;
    });
  }
  function challengerOptions(box, pref, idx) {
    var opts = box.options || [];
    if (!isChallenger(box)) return opts;
    var key = typeof idx === "number" ? (idx === 1 ? "core_dust" : "battle_data") : CHALLENGER_REWARD_KEY[pref];
    if (!key) return opts;
    // 手动方向逐堆按奖励解析，不能复用别堆下标，也不能回落到反方向。
    var opt = opts.find(function (o) { return rewardKey(o) === key; });
    return opt ? [opt] : [];
  }
  function challengerUnitsResources(snapshot, idx) {
    var res = C.zeroRes(), pref = snapshot.challenger_pref;
    (snapshot.selectable_boxes || []).forEach(function (box) {
      if (duplicateLabel(box)) return;
      if (!isChallenger(box)) return;
      var opt = challengerOptions(box, pref, idx)[0];
      if (!opt) return;
      RESOURCES.forEach(function (r) { res[r] += ((opt.rewards || {})[r] || 0) * stock(box.quantity); });
    });
    return res;
  }
  function single(option) {
    var rs = Object.keys(option.rewards || {}).filter(function (r) { return option.rewards[r] > 0; });
    return rs.length === 1 ? [rs[0], option.rewards[rs[0]]] : null;
  }
  function optionValue(option, resource, inc) {
    var value = (option.rewards && option.rewards[resource]) || 0;
    return option.mode === "units" ? value : value * rate(inc, resource);
  }
  function collect(piles, selectable) {
    var hours = C.zeroRes(), units = C.zeroRes();
    selectable.forEach(function (row, i) {
      if (duplicateLabel(piles[i].box)) return;
      (piles[i].box.options || []).forEach(function (o) {
        if (!Object.prototype.hasOwnProperty.call(row.choices, o.label)) return;
        var n = row.choices[o.label];
        if (!n) return;
        var dest = o.mode === "units" ? units : hours;
        RESOURCES.forEach(function (r) { dest[r] += ((o.rewards || {})[r] || 0) * n; });
      });
    });
    return { hours: hours, units: units };
  }
  function finish(piles, selectable, fixedUsed, fixedTotal, gaps, needed, inc, targetSteps) {
    // 不沿用搜索器的中间缺口：从返回明细重新累加，每资源只 floor 一次。
    var totals = collect(piles, selectable);
    var fixedHours = hoursOfFixed(fixedGroups(fixedUsed));
    var remaining = C.zeroRes();
    RESOURCES.forEach(function (r) {
      remaining[r] = missing(gaps, fixedHours[r] + totals.hours[r], totals.units[r], inc, r);
    });
    return { target_steps: targetSteps, needed: needed, fixed: fixedTotal, fixed_used: fixedUsed,
      selectable: selectable, boxes_used: selectable.reduce(function (sum, row) { return sum + row.used; }, 0),
      remaining_shortage: remaining, feasible: RESOURCES.every(function (r) { return !remaining[r]; }) };
  }

  // 标准小时箱各方向都是 10:1。固定单向 units 数后，把缺口换成小箱数：
  // 大箱先替代完整的十箱，再按各方向的余数从大到小替代，所得小箱数最少。
  function standardMinimum(piles, gaps, fixedHours, inc, pref, idx, seededUnits) {
    if (piles.length !== 3 || seededUnits) return null;
    var chal = piles[0], direction = challengerOptions(chal.box, pref, idx);
    if (!isChallenger(chal.box) || direction.length !== 1) return null;
    var ark = piles.find(function (p) { return p.box.name === "方舟官方补给物资Ⅰ"; });
    var growth = piles.find(function (p) { return p.box.name === "30天成长补给箱"; });
    function standard(p, size) {
      return p && p.box.options.length === 3 && RESOURCES.every(function (r) {
        return p.box.options.some(function (o) {
          return o.mode === "hours" && Object.keys(o.rewards).length === 1 && o.rewards[r] === size * (r === "credit" ? 3 : 1);
        });
      });
    }
    if (!standard(ark, 1) || !standard(growth, 10) || chal.left > 4096) return null;
    var capacity = ark.left + 10 * growth.left, reward = direction[0].rewards, key = rewardKey(direction[0]);
    if (Object.keys(reward).length !== 1 || !Number.isSafeInteger(reward[key] * chal.left) ||
        !RESOURCES.every(function (r) { return Number.isSafeInteger(fixedHours[r]) &&
          Number.isSafeInteger(fixedHours[r] + 3 * capacity) && rate(inc, r) >= 0; })) return null;
    function tokens(r, n) {
      var units = (reward[r] || 0) * n, step = r === "credit" ? 3 : 1;
      function covers(k) { return !missing(gaps, fixedHours[r] + step * k, units, inc, r); }
      return covers(capacity) ? countToCover(capacity, covers) : Infinity;
    }
    var demand = RESOURCES.map(function (r) { return tokens(r, 0); });
    var j = RESOURCES.indexOf(key);
    function hourBoxes(n) {
      demand[j] = tokens(key, n);
      if (!demand.every(Number.isFinite)) return Infinity;
      var blocks = 0, small = 0;
      demand.forEach(function (v) { blocks += Math.floor(v / 10); small += v; });
      var big = Math.min(blocks, growth.left);
      small -= 10 * big;
      var tails = demand.map(function (v) { return v % 10; }).sort(function (a, b) { return b - a; });
      for (var k = 0; k < tails.length && big < growth.left && tails[k]; k++, big++) small -= tails[k];
      return small <= ark.left ? big + small : Infinity;
    }
    if (!Number.isFinite(hourBoxes(chal.left))) return Infinity;
    var first = countToCover(chal.left, function (n) { return Number.isFinite(hourBoxes(n)); });
    var minimum = first + hourBoxes(first);
    // 增加定量箱只会降低小时需求；全开时的小时箱数是余下所有方案的下界。
    var floorBoxes = hourBoxes(chal.left);
    for (var n = first + 1; n <= chal.left && n + floorBoxes < minimum; n++) {
      minimum = Math.min(minimum, n + hourBoxes(n));
    }
    return minimum;
  }

  /* 整数分配：每个选项一个数量区间，同堆共享库存。按箱数预算二分，区间拆分查可行解。
     剪枝用未取整收益和各维独享库存的上界；实际判定仍用总小时 floor + units。
     只有证明不可达后才用尽力方案；没有按 100/101 或箱种数切换到贪心的边界。 */
  function allocate(piles, gaps, fixedHours, inc, pref, idx, seededUnits) {
    var options = [];
    piles.forEach(function (pile, i) {
      if (duplicateLabel(pile.box)) return;
      challengerOptions(pile.box, pref, idx).forEach(function (opt) {
        var values = RESOURCES.map(function (r) { return Math.max(0, (opt.rewards || {})[r] || 0); });
        var units = opt.mode === "units";
        var cap = 0;
        RESOURCES.forEach(function (r, j) {
          var v = values[j];
          if (!v || (!units && rate(inc, r) <= 0)) return;
          cap = Math.max(cap, countToCover(pile.left, function (n) {
            return !missing(gaps, fixedHours[r] + (units ? 0 : v * n),
              ((seededUnits && seededUnits[r]) || 0) + (units ? v * n : 0), inc, r);
          }));
        });
        if (cap) options.push({ pile: i, label: opt.label, values: values, units: units, cap: cap,
          priority: !isChallenger(pile.box) ? 1 : (opt.rewards.core_dust > 0 ? 0 : 2) });
      });
    });
    var deficits = RESOURCES.map(function (r) {
      return missing(gaps, fixedHours[r], (seededUnits && seededUnits[r]) || 0, inc, r);
    });
    var bestGain = RESOURCES.map(function (r, j) {
      return options.reduce(function (m, o) { return Math.max(m, o.values[j] * (o.units ? 1 : rate(inc, r))); }, 0);
    });
    options.forEach(function (o) {
      o.strength = RESOURCES.reduce(function (total, r, j) {
        var scale = Math.min(deficits[j], bestGain[j]);
        var value = o.values[j] * (o.units ? 1 : rate(inc, r));
        return total + (scale ? Math.min(value, scale) / scale : 0);
      }, 0);
    });
    // 已补满的溢出不增加优先级，同等贡献时让挑战者补芯尘。
    options.sort(function (a, b) { return b.strength - a.strength || a.priority - b.priority; });
    var gains = options.map(function (o) {
      return RESOURCES.map(function (r, j) { return o.values[j] * (o.units ? 1 : rate(inc, r)); });
    });
    var byResource = RESOURCES.map(function (_, j) {
      return options.map(function (_, i) { return i; }).filter(function (i) {
        return gains[i][j] > 0;
      }).sort(function (a, b) { return gains[b][j] - gains[a][j]; });
    });
    // 每种箱提供一组资源权重：检测共享库存不足，尤其是小时箱与 units 箱抢同一批名额时。
    var weightSets = [];
    function addWeights(w) {
      if (w.some(Boolean) && !weightSets.some(function (x) { return x.join() === w.join(); })) weightSets.push(w);
    }
    var byPile = piles.map(function (_, p) {
      return RESOURCES.map(function (_, j) {
        return gains.reduce(function (max, gain, i) { return options[i].pile === p ? Math.max(max, gain[j]) : max; }, 0);
      });
    });
    byPile.forEach(function (vals) {
      var w = vals.map(function (v) { return v ? 1 / v : 0; });
      addWeights(w);
      byPile.forEach(function (other) {
        for (var j = 0; j < 3; j++) {
          for (var k = j + 1; k < 3; k++) {
            if (!other[j] || !other[k]) continue;
            if (w[j]) { var a = w.slice(); a[k] = w[j] * other[j] / other[k]; addWeights(a); }
            if (w[k]) { var b = w.slice(); b[j] = w[k] * other[k] / other[j]; addWeights(b); }
          }
        }
      });
    });
    var weights = weightSets.map(function (w) {
      var weighted = gains.map(function (gain) {
        return gain.reduce(function (sum, v, j) { return sum + v * w[j]; }, 0);
      });
      return { weights: w, gains: weighted, order: options.map(function (_, i) { return i; })
        .sort(function (a, b) { return weighted[b] - weighted[a]; }) };
    });
    var singleOnly = options.every(function (o) { return o.values.filter(function (v) { return v > 0; }).length === 1; });
    var baseHours = RESOURCES.map(function (r) { return fixedHours[r]; });
    var baseUnits = RESOURCES.map(function (r) { return (seededUnits && seededUnits[r]) || 0; });
    var inventory = piles.map(function (p) { return p.left; });
    var zero = options.map(function () { return 0; });
    var caps = options.map(function (o) { return o.cap; });

    function search(lo, hi, budget) {
      var left = inventory.slice(), hours = baseHours.slice(), units = baseUnits.slice(), spare = budget;
      for (var i = 0; i < options.length; i++) {
        var o = options[i], n = lo[i];
        left[o.pile] -= n;
        spare -= n;
        if (spare < 0 || left[o.pile] < 0) return null;
        if (!n) continue;
        for (var j = 0; j < RESOURCES.length; j++) (o.units ? units : hours)[j] += n * o.values[j];
      }
      var needs = RESOURCES.map(function (r, j) { return missing(gaps, hours[j], units[j], inc, r); });
      if (!needs.some(Boolean)) return lo;
      if (!spare) return null;

      var extra = options.map(function (o, i) { return Math.min(hi[i] - lo[i], spare, left[o.pile]); });
      var rawNeeds = RESOURCES.map(function (r, j) {
        // 上界比较要比重放更宽松：给 floor 尾差、达标容差和累加保留余量。
        var gap = gaps[r] || 0, current = hours[j] * rate(inc, r) + units[j];
        var margin = 2 * EPS + Math.max(gap, current) * Number.EPSILON * (options.length + 2);
        return Math.max(0, gap - current - margin);
      });
      for (var w = 0; w < weights.length; w++) {
        var bound = weights[w], wanted = rawNeeds.reduce(function (sum, v, j) { return sum + v * bound.weights[j]; }, 0);
        var available = left.slice(), slots = spare;
        for (var k = 0; k < bound.order.length && slots && wanted > EPS; k++) {
          var b = bound.order[k], pile = options[b].pile;
          var n = Math.min(extra[b], available[pile], slots);
          wanted -= n * bound.gains[b];
          available[pile] -= n;
          slots -= n;
        }
        if (wanted > EPS) return null;
      }
      var minTotal = 0;
      for (var j = 0; j < RESOURCES.length; j++) {
        if (!needs[j]) continue;
        var r = RESOURCES[j];
        // 不取整的收益是上界；保留未用的小时小数，避免把 floor 的进位剪掉。
        var need = (gaps[r] || 0) - (hours[j] * rate(inc, r) + units[j]);
        if (need <= EPS) continue;
        var leftForResource = left.slice(), free = spare, count = 0;
        var list = byResource[j];
        for (var k = 0; k < list.length && free && need > EPS; k++) {
          var ix = list[k], opt = options[ix], v = gains[ix][j];
          var cap = Math.min(extra[ix], leftForResource[opt.pile], free);
          var take = countToCover(cap, function (n) { return need - n * v <= EPS; });
          need -= take * v;
          leftForResource[opt.pile] -= take;
          free -= take;
          count += take;
        }
        if (need > EPS) return null;
        minTotal = singleOnly ? minTotal + count : Math.max(minTotal, count);
        if (minTotal > spare) return null;
      }

      var pick = options.findIndex(function (o, i) {
        return extra[i] && o.values.some(function (v, j) {
          return v > 0 && needs[j] && (o.units || rate(inc, RESOURCES[j]) > 0);
        });
      });
      if (pick < 0) return null;
      var mid = lo[pick] + Math.floor(extra[pick] / 2);
      var lower = lo.slice(), upper = hi.slice();
      lower[pick] = mid + 1;
      upper[pick] = mid;
      // 同箱数时优先让挑战者补芯尘，战斗方向若无必要则保留库存。
      if (options[pick].priority === 2) return search(lo, upper, budget) || search(lower, hi, budget);
      return search(lower, hi, budget) || search(lo, upper, budget);
    }

    var limit = inventory.reduce(function (a, b) { return a + b; }, 0);
    var minimum = standardMinimum(piles, gaps, fixedHours, inc, pref, idx, seededUnits);
    // 用原搜索顺序重建最少箱方案，保留同箱数时的既有择优顺序。
    if (Number.isFinite(minimum)) {
      var exact = search(zero, caps, minimum);
      if (exact) return makeRows(piles, options, exact);
    }
    var best = minimum === Infinity ? null : search(zero, caps, limit);
    if (best) {
      var lo = 0, hi = best.reduce(function (a, b) { return a + b; }, 0);
      while (lo < hi) {
        var mid = lo + Math.floor((hi - lo) / 2);
        var hit = search(zero, caps, mid);
        if (!hit) lo = mid + 1;
        else { best = hit; hi = hit.reduce(function (a, b) { return a + b; }, 0); }
      }
      return makeRows(piles, options, best);
    }

    // 不可达：按能补的实际缺口选用同一套合法库存，仅用于展示尽力后的缺口。
    var counts = zero.slice(), left = inventory.slice(), hours = baseHours.slice(), units = baseUnits.slice();
    while (true) {
      var pick = -1, take = 0, score = 0;
      options.forEach(function (o, i) {
        var cap = Math.min(o.cap - counts[i], left[o.pile]), maxTake = 0, gain = 0, rawGain = 0;
        if (!cap) return;
        RESOURCES.forEach(function (r, j) {
          var v = o.values[j], rest = missing(gaps, hours[j], units[j], inc, r);
          if (!v || !rest || (!o.units && rate(inc, r) <= 0)) return;
          var shortageAfter = function (n) {
            return missing(gaps, hours[j] + (o.units ? 0 : v * n), units[j] + (o.units ? v * n : 0), inc, r);
          };
          var n = countToCover(cap, function (n) { return !shortageAfter(n); });
          maxTake = Math.max(maxTake, n);
          gain += (rest - shortageAfter(n)) / (rate(inc, r) || 1);
          rawGain += Math.min(rest, gains[i][j] * n) / (rate(inc, r) || 1);
        });
        // 单堆的零整数收益可能与下一堆的小时合并进位，不能一概丢弃。
        var value = (gain || rawGain) / maxTake;
        if (maxTake && value > score) { pick = i; take = maxTake; score = value; }
      });
      if (pick < 0) break;
      var chosen = options[pick];
      left[chosen.pile] -= take;
      counts[pick] += take;
      chosen.values.forEach(function (v, j) { (chosen.units ? units : hours)[j] += take * v; });
    }
    return makeRows(piles, options, counts);
  }

  function makePiles(boxes) {
    return boxes.map(function (box, i) {
      return { box: box, left: stock(box.quantity), index: i, choices: {} };
    }).filter(function (p) { return p.left > 0; }).sort(function (a, b) {
      return Number(isChallenger(b.box)) - Number(isChallenger(a.box)) || a.index - b.index;
    });
  }
  function makeRows(piles, options, counts) {
    var rows = piles.map(function (p) {
      var used = Object.keys(p.choices).reduce(function (sum, label) { return sum + p.choices[label]; }, 0);
      return { name: p.box.name, used: used, keep: stock(p.box.quantity) - used, choices: Object.assign({}, p.choices) };
    });
    options.forEach(function (o, i) {
      var n = counts[i], row = rows[o.pile];
      if (!n) return;
      row.choices[o.label] = (row.choices[o.label] || 0) + n;
      row.used += n;
      row.keep -= n;
    });
    return rows;
  }

  /* 底盘由调用方给齐；这里不再叠加等待收益或推图收益。 */
  function optimizeSelectableForTarget(snapshot, baseResources, targetSteps, inc, chalForceIdx) {
    var needed = C.costForLevels(snapshot, snapshot.current_sync_level, targetSteps);
    var unsafe = (snapshot.selectable_boxes || []).some(duplicateLabel);
    var gaps = subtract(needed, baseResources);
    var piles = makePiles(snapshot.selectable_boxes || []), groups = fixedGroups(snapshot.fixed_boxes);
    var hours = hoursOfFixed(groups);
    var selectable = unsafe ? [] : allocate(piles, gaps, hours, inc, snapshot.challenger_pref, chalForceIdx);
    // 保留已验证可行的挑战者分向，再用剩余定量箱填补裸资源缺口。
    // 先扣定量奖励，小时箱只对余缺重新求解，不把会随基地增长的箱子预先当成余额。
    if (!unsafe && snapshot.box_policy === "fixed_first" && piles.length && isChallenger(piles[0].box)) {
      var fixedValue = collect(piles, selectable).units;
      var start = 0;
      while (start < piles.length && isChallenger(piles[start].box)) {
        var row = selectable[start];
        var directions = challengerOptions(piles[start].box, snapshot.challenger_pref, chalForceIdx);
        directions.slice().sort(function (a, b) {
          return Number(rewardKey(b) === "core_dust") - Number(rewardKey(a) === "core_dust");
        }).forEach(function (opt) {
          var r = rewardKey(opt), value = opt.rewards[r];
          var add = Math.min(row.keep, Math.ceil((gaps[r] - fixedValue[r] - EPS) / value));
          if (!(add > 0)) return;
          row.choices[opt.label] = (row.choices[opt.label] || 0) + add;
          row.used += add;
          row.keep -= add;
          fixedValue[r] += add * value;
        });
        start++;
      }
      selectable = selectable.slice(0, start).concat(allocate(piles.slice(start), gaps, hours, inc,
        snapshot.challenger_pref, chalForceIdx, fixedValue));
    }
    var contrib = collect(piles, selectable);
    var fixed = fillFixed(groups, gaps, inc, contrib.hours, contrib.units);
    var plan = finish(piles, selectable, fixed.used, fixedBoxResources(snapshot, inc), gaps, needed, inc, targetSteps);
    if (unsafe) { plan.feasible = false; plan.error = "自选箱存在重复选项标签，拒绝重复计奖"; }
    return plan;
  }

  /* 旧快速入口：shortage 是传入明细已消费后的缺口，left 才是剩余库存。
     继续按原签名返回可达方案或 null，但共享同一个求解器，不写回调用者的箱堆。 */
  function fastThreeTwoFlexiblePlan(boxes, shortage, needed, fixedUsed, inc, targetSteps) {
    var piles = makePiles(boxes.map(function (p) { return p.box; }));
    if (piles.length !== 3 || boxes.some(function (p) { return duplicateLabel(p.box); })) return null;
    for (var i = 0; i < piles.length; i++) {
      var p = piles[i], source = boxes[p.index];
      p.choices = Object.assign({}, source.choices);
      p.left = stock(source.left);
      var labels = Object.keys(p.choices);
      if (labels.some(function (key) {
        return p.choices[key] !== stock(p.choices[key]) || !(p.box.options || []).some(function (o) { return o.label === key; });
      })) return null;
      var used = labels.reduce(function (sum, key) { return sum + p.choices[key]; }, 0);
      if (used + p.left !== stock(p.box.quantity)) return null;
      if (source.locked) p.left = 0;
    }
    var seed = collect(piles, makeRows(piles, [], []));
    var fixedHours = hoursOfFixed(fixedGroups(fixedUsed));
    var gaps = C.zeroRes();
    RESOURCES.forEach(function (r) {
      fixedHours[r] += seed.hours[r];
      gaps[r] = (shortage[r] || 0) + hourYield(fixedHours[r], inc, r) + seed.units[r];
    });
    var selectable = allocate(piles, gaps, fixedHours, inc, undefined, undefined, seed.units);
    var plan = finish(piles, selectable, fixedUsed, undefined, gaps, needed, inc, targetSteps);
    return plan.feasible ? plan : null;
  }

  function bestEffortPlan(snapshot, baseResources, targetSteps, inc) {
    var lo = 1, hi = Math.max(0, targetSteps - 1), best = null;
    while (lo <= hi) {
      var mid = lo + Math.floor((hi - lo) / 2);
      var p = optimizeSelectableForTarget(snapshot, baseResources, mid, inc);
      if (p.feasible) { best = p; lo = mid + 1; }
      else hi = mid - 1;
    }
    return best ? { found: true, steps: best.target_steps, plan: best } : { found: false, steps: 0, plan: null };
  }

  global.NikkeBoxes = {
    fixedBoxResources: fixedBoxResources,
    fixedBoxesNeeded: fixedBoxesNeeded,
    fixedFillGaps: fixedFillGaps,
    challengerUnitsResources: challengerUnitsResources,
    optionValue: optionValue,
    single: single,
    optimizeSelectableForTarget: optimizeSelectableForTarget,
    bestEffortPlan: bestEffortPlan,
    fastThreeTwoFlexiblePlan: fastThreeTwoFlexiblePlan,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.NikkeBoxes;
})(typeof window !== "undefined" ? window : globalThis);

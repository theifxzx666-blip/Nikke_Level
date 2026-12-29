(function(){const module={exports:{}};
/*
MIT License

Copyright (c) 2024 zbxzbx98

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Source: https://github.com/zbxzbx98/zbxzbx98.github.io/blob/d796a62ed77b98d9b907a7173daa312cd097e1db/src/affix_solver.js
*/
'use strict'

/**
 * 随机装备洗词条最优策略求解器
 *
 * 主入口：
 *
 *   solve(currentState, target, options?)
 *
 * 示例：
 *
 *   const result = solve(
 *     '0gj11,1uy11,0wd0',
 *     'gj13,uy13,dr13'
 *   );
 *
 *   console.log(result.cost);
 *   console.log(result.action);
 *
 * 当前状态格式：
 *
 *   0gj11,1uy11,0wd0
 *
 * 每个栏位：
 *
 *   [锁定状态][词条代号][阶数]
 *
 *   0 = 未锁
 *   1 = 石头永久锁
 *
 * 目标格式：
 *
 *   gj13,uy13,dr13
 *
 * 表示：
 *
 *   攻击力 >= 13
 *   优越代码伤害 >= 13
 *   最大装弹数 >= 13
 *
 * options.p（可选，默认 0.1）：
 *
 *   秘钥使用概率阈值。秘钥策略下，只有当本次洗练有超过 p 的概率
 *   到达一个“更优”的状态时才允许使用秘钥锁；否则回退到石头锁动作
 *   （p=1 时秘钥策略退化为全石头策略）。
 *
 * 返回：
 *
 * {
 *   cost: "全石头期望/允许秘钥后的石头期望-秘钥期望",
 *   action: "s1,s2,xg",
 *
 *   // 如果需要先免费解除已有永久锁，会列在这里
 *   preUnlock: [1],
 *
 *   // 允许秘钥策略中新增加的秘钥锁
 *   keyLockSlots: [2],
 *
 *   stoneOnlyAction: "...",
 *   stoneOnlyPreUnlock: [...],
 *
 *   expected: {
 *      stoneOnly: ...,
 *      withKeysStone: ...,
 *      withKeysKeys: ...
 *   }
 * }
 */

const EFFECT = {
  uy: '优越',
  gj: '攻击',
  bs: '暴伤',
  fy: '防御',
  xl: '蓄伤',
  xs: '蓄速',
  bj: '暴率',
  mz: '命中',
  dr: '装弹',
}
const weight = (name) => (['uy', 'gj', 'bs', 'fy'].includes(name) ? 10 : 12)
const frequency = (tier) => (tier <= 5 ? 12 : tier <= 10 ? 7 : 1)
const rate = [1, 0.5, 0.3]
const pop = [0, 1, 1, 2, 1, 2, 2, 3]
const prices = [0, 2, 5] // 累计石锁价格，秘钥为十倍
const masks = Array.from({ length: 8 }, (_, occupied) =>
  [0, 1, 2, 3, 4, 5, 6].filter((mask) => !(mask & ~occupied)),
)
const bits = (mask) => [1, 2, 3].filter((i) => mask & (1 << (i - 1)))
const fmt = (x, digits) => String(Number(x.toFixed(digits)))

function parse(current, target, sum) {
  const used = new Set()
  const targets = target.trim()
    ? target.split(',').map((token) => {
        const match = token.trim().match(/^((?:uy|gj|bs|fy|xl|xs|bj|mz|dr)+)(\d+)$/)
        if (!match) throw Error('非法目标词条: ' + token)
        const names = match[1].match(/../g)
        const req = +match[2]
        for (const name of names) {
          if (used.has(name)) throw Error('目标词条重复: ' + name)
          used.add(name)
        }
        const limit = sum ? 15 * Math.min(3, names.length) : 15
        if (req < 1 || req > limit) throw Error('目标阶数必须为 1..' + limit + ': ' + token)
        return { names, req, sum: sum && names.length > 1 }
      })
    : []
  if (targets.reduce((n, t) => n + Math.ceil(t.req / 15), 0) > 3) throw Error('装备只有 3 个栏位。')
  if (targets.length === 3) {
    // 三个不同目标各需一栏，无法由同一目标的多成员一起达标。
    for (const t of targets) t.sum = false
  }
  used.clear()
  let lock = 0
  const slots = current.split(',').map((token, i) => {
    const match = token.trim().match(/^([01])(wd|uy|gj|bs|fy|xl|xs|bj|mz|dr)(\d+)$/)
    if (!match) throw Error('非法栏位: ' + token)
    const name = match[2],
      tier = +match[3]
    if (name === 'wd' ? tier !== 0 : tier < 1 || tier > 15) throw Error('非法阶数: ' + token)
    if (name !== 'wd') {
      if (used.has(name)) throw Error('当前装备存在重复词条: ' + name)
      used.add(name)
      if (+match[1]) lock |= 1 << i
    }
    return { name, tier }
  })
  if (slots.length !== 3) throw Error('当前装备必须恰好 3 个栏位。')
  if (lock === 7) throw Error('系统最多只能锁 2 个栏位。')
  return { slots, lock, targets }
}

// 一个状态只存三栏编号和锁掩码。只合并同目标、同权重的可交换成员。
// 单件目标按“任一达标”分组，角色合并目标按各成员的阶数相加。
function buildShapes(input, globalRules, level, options) {
  const { slots, targets } = input
  const groups = []
  const codes = [{ id: 0, group: 0, label: '空', mass: 1, target: -1 }]
  for (const name of Object.keys(EFFECT)) {
    const target = targets.findIndex((t) => t.names.includes(name))
    const w = weight(name)
    let g = groups.find((x) => x.target === target && x.w === w)
    if (!g) {
      g = { id: groups.length + 1, names: [], target, w, classes: [] }
      groups.push(g)
    }
    g.names.push(name)
  }
  for (const g of groups) {
    const t = targets[g.target]
    const label = t ? g.names.map((n) => EFFECT[n]).join('或') : '其他' + g.w + '%'
    // 同一阶出现率相同且对达标条件等价，排除旧阶后的转移也相同。
    // 大型合并目标按下界计贡献，保留实际起点和达标分界，避免高估。
    const cuts = new Set([1])
    if (t) {
      for (const boundary of t.thresholds || [t.req]) cuts.add(boundary)
      if (t.sum) for (const slot of slots) if (g.names.includes(slot.name)) cuts.add(slot.tier)
      if (level < 3) {
        if (globalRules && t.req !== 1) {
          cuts.add(6)
          cuts.add(11)
        }
        if (t.sum) {
          if (level < 2) {
            const step = level === 0 ? 1 : 3
            for (let i = 1; i < Math.min(16, t.req); i += step) cuts.add(i)
          }
        }
      }
      if (t.req > 15) {
        cuts.add(15)
        cuts.add(Math.ceil(t.req / Math.ceil(t.req / 15)))
      }
    }
    let c
    for (let i = 1; i <= 15; i++) {
      if (cuts.has(i)) {
        c = { id: codes.length, group: g.id, target: g.target, low: i, mass: 0 }
        g.classes.push(c)
        codes.push(c)
      }
      c.high = i
      c.mass += frequency(i)
    }
    for (const cls of g.classes) {
      cls.label = t ? label + cls.low + (cls.high === cls.low ? '' : '–' + cls.high) + '阶' : label
      cls.mass /= 100
    }
  }
  const initial = slots.map((slot) => {
    if (!slot.tier) return 0
    const g = groups.find((group) => group.names.includes(slot.name))
    return g.classes.find((c) => c.low <= slot.tier && slot.tier <= c.high).id
  })
  // 先计数，再分配数组。排除同一成员在两栏或三栏中重复出现的组合。
  const n = codes.length - 1
  let count = n * (1 + n) ** 2
  for (const g of groups) {
    const k = g.classes.length
    if (g.names.length === 1) count -= (2 + 3 * n) * k * k - 2 * k ** 3
    if (g.names.length === 2) count -= k ** 3
  }
  if (!initial[0])
    count += initial.reduce((v, x) => (x ? v * groups[codes[x].group - 1].classes.length : v), 1)
  if (count > 4300) return null
  if (level < 2 && count > options.sumLimit && targets.some((t) => t.sum)) return null
  if (options.acceptSize && !options.acceptSize(count, level)) return false
  const shapes = []
  let start = -1
  const left = [3, ...groups.map((g) => g.names.length)]
  const a = [0, 0, 0]
  function visit(i) {
    if (i < 3) {
      for (const c of codes) {
        if (!left[c.group]) continue
        // 第一栏空只能来自输入，之后只有洗数值才能保持这个效果组合。
        if (i === 0 && !c.id && initial[0]) continue
        if ((i ? a[0] === 0 : !c.id) && c.group !== codes[initial[i]].group) continue
        a[i] = c.id
        left[c.group]--
        if (!visit(i + 1)) return false
        left[c.group]++
      }
      return true
    }
    const values = targets.map((t, j) => {
      let v = 0
      for (const x of a) if (codes[x].target === j) v = t.sum ? v + codes[x].low : Math.max(v, codes[x].low)
      return v
    })
    // 当前件可随时停手。每个出口给出该件最低贡献和改洗剩余装备的成本。
    // 两种资源策略独立选择出口，满足多个条件时不能平均或重复计算。
    let exitStone, exitKey
    if (input.exits) {
      for (const exit of input.exits) {
        if (!exit.need.every((x, j) => values[j] >= x)) continue
        if (!exitStone || exit.stone < exitStone.stone) exitStone = exit
        if (
          !exitKey ||
          exit.keyStone < exitKey.keyStone - 1e-9 ||
          (Math.abs(exit.keyStone - exitKey.keyStone) <= 1e-9 && exit.keys < exitKey.keys)
        )
          exitKey = exit
      }
    }
    const goal = input.exits ? exitStone?.stone === 0 : targets.every((t, j) => values[j] >= t.req)
    if (a.every((x, k) => x === initial[k])) start = shapes.length
    const occ = (a[0] ? 1 : 0) | (a[1] ? 2 : 0) | (a[2] ? 4 : 0)
    shapes.push({ index: shapes.length, a: a.slice(), occ, goal, exitStone, exitKey, blocks: [] })
    return shapes.length <= 4300
  }
  if (!visit(0)) return null
  return { shapes, codes, groups, start, level }
}

// 固定保护掩码和洗法后，所有起点共用一个结果表。表中只存每个结果的
// 无条件概率，原阶排除在访问时计算。空间随状态数而非转移条数增长。
function buildBlocks(model, globalRules) {
  const { shapes, codes, groups } = model
  const B = codes.length
  const tables = Array.from({ length: 14 }, () => new Map())
  const byGroup = [null, ...groups]
  const group = Int16Array.from(codes, (c) => c.group)
  const count = [0, ...groups.map((g) => g.names.length)]
  const delta = new Float64Array(B * B)
  for (const old of codes) {
    if (!globalRules || old.target < 0) continue
    for (const next of byGroup[old.group].classes) {
      // 同成员的条件概率 / 边缘概率 - 1。粗分组仅用于超大组合。
      let prob = 0
      for (let t = old.low; t <= old.high; t++) {
        const p = frequency(t) / 100
        prob += ((p / old.mass) * (next.mass - (old === next ? p : 0))) / (1 - p)
      }
      delta[old.id * B + next.id] = Math.max(-1, prob / next.mass - 1)
    }
  }
  const repeated = groups.some((g) => g.target >= 0 && g.names.length > 1)
  for (const s of shapes) {
    const { a } = s
    for (const protect of masks[s.occ]) {
      for (let sz = 0; sz <= 1; sz++) {
        const d = protect * 2 + sz
        if (sz && !a.some((x, i) => codes[x].target >= 0 && !((protect >> i) & 1))) continue
        let sig = 0
        const left = count.slice()
        let w = 100
        for (let i = 0; i < 3; i++) {
          const fixed = (protect >> i) & 1,
            g = group[a[i]]
          sig = sig * (B + 1) + (fixed ? a[i] : sz ? g : 0)
          if (fixed) {
            left[g]--
            w -= byGroup[g].w
          }
        }
        let block = tables[d].get(sig)
        if (!block) {
          block = { rows: [], free: left.slice() }
          tables[d].set(sig, block)
        }
        s.blocks[d] = block
        let p = 1,
          blank = 1
        for (let i = 0; i < 3; i++) {
          if ((protect >> i) & 1) continue
          const c = codes[a[i]]
          if (!sz) {
            if (!c.id) {
              p *= 1 - rate[i]
              blank *= 1 - rate[i]
              continue
            }
            const g = byGroup[c.group]
            const hit = (rate[i] * left[c.group]-- * g.w) / w
            p *= hit
            blank *= hit
            if (c.target >= 0 && (c.low > 11 || c.high < 11)) blank = 0
            w -= g.w
          }
          p *= c.mass
        }
        s.base ??= new Float64Array(14)
        s.base[d] = p
        if (!d) s.blank = blank
        block.rows.push(s.index)
      }
    }
  }
  // 多个同权重的合并成员同时重现时，匹配事件不独立。按无放回
  // 匹配 k 个指定成员的概率 1/(n*(n-1)*...) 展开，最多三栏。
  function mergedRatio(a, block, x, y, z) {
    const i = group[a[0]],
      j = group[a[1]],
      k = group[a[2]]
    const n = block.free[i],
      m = block.free[j],
      l = block.free[k]
    const u = x ? x / n : 0,
      v = y ? y / m : 0,
      w = z ? z / l : 0
    const uv = u && v ? (u * y) / (m - (i === j)) : 0
    const uw = u && w ? (u * z) / (l - (i === k)) : 0
    const vw = v && w ? (v * z) / (l - (j === k)) : 0
    const uvw = uv && w ? (uv * z) / (l - (i === k) - (j === k)) : 0
    return Math.max(0, 1 + u + v + w + uv + uw + vw + uvw)
  }
  return function probability(s, t, d) {
    if (!s.occ) return t.blank
    const base = t.base[d]
    if (!globalRules || !base) return base
    const a = s.a,
      b = t.a
    const x = d & 2 ? 0 : delta[a[0] * B + b[0]]
    const y = d & 4 ? 0 : delta[a[1] * B + b[1]]
    const z = d & 8 ? 0 : delta[a[2] * B + b[2]]
    if (repeated && !(d & 1)) return base * mergedRatio(a, s.blocks[d], x, y, z)
    return base * (1 + x) * (1 + y) * (1 + z)
  }
}

// 同栏位、不同永久锁集合之间的前置费用。策略穷举所有保护集合，
// 包括免费解除旧锁。双新增锁允许混用，按模拟器先石锁再秘钥锁计费。
const plans = masks.map((valid) =>
  valid.map((lock) => {
    const actions = []
    for (const protect of valid) {
      const kept = protect & lock
      const buy = prices[pop[protect]] - prices[pop[kept]]
      for (let d = protect * 2; d <= protect * 2 + 1; d++) {
        const wash = 1 + pop[protect]
        actions.push({ d, keep: protect, stone: wash + buy, key: 0 })
        if (buy) actions.push({ d, keep: kept, stone: wash, key: buy * 10 })
        if (buy === 5) {
          for (const keep of [1, 2, 4]) {
            if (protect & keep) actions.push({ d, keep, stone: wash + 2, key: 30 })
          }
        }
      }
    }
    // 每个原锁集合至多 24 个秘钥动作，一位记录一个固定门槛判断。
    let bit = 1
    for (const a of actions) {
      if (!a.key) continue
      a.bit = bit
      bit *= 2
    }
    return actions
  }),
)

// 只为“永久锁是保护集合的子集”的组合分配累加器。
// 全石头每种三栏状态 14 项，含秘钥 38 项，避免为 7 × 14 项全部留内存。
const accumulator = masks[7].map(() => new Int8Array(14))
let keyStride = 0
for (const lock of masks[7]) {
  for (let d = 0; d < 14; d++) {
    if (((d >> 1) & lock) === lock) accumulator[lock][d] = keyStride++
  }
}

// 原地洗练允许拒绝较差结果。按后续成本升序确定状态，增量计算
// (洗练费用 + Σ已接受 pV) / Σ已接受 p。单独购锁/解锁只用于初值，
// 最终必须回到原动作集合校正。堆中每个状态至多出现一次。
function initialize(shapes, probability, ref, p, V, K, better, scratch) {
  const n = V.length
  const heap = new Int32Array(n),
    pos = new Int32Array(n).fill(-1)
  const stride = ref ? keyStride : 14
  const capacity = shapes.length * stride
  // 同一次请求内，全石头、秘钥以及其他候选串行复用，结果不引用这块内存。
  const length = (ref ? 3 : 2) * capacity
  if (!scratch.buffer || scratch.buffer.length < length) {
    scratch.buffer = new Float64Array(length)
  } else {
    scratch.buffer.fill(0, 0, length)
  }
  const sum = scratch.buffer.subarray(0, capacity)
  const mass = scratch.buffer.subarray(capacity, 2 * capacity)
  const keys = ref ? scratch.buffer.subarray(2 * capacity, length) : null
  let size = 0
  // 堆与动作选择使用相同的浮点并列规则，避免先确定石耗相等但秘钥更多的状态。
  const less = (u, v) => better(V[u], K[u], V[v], K[v])
  function place(i, u) {
    heap[i] = u
    pos[u] = i
  }
  function offer(u, v, k) {
    if (pos[u] === -2 || !better(v, k, V[u], K[u])) return
    V[u] = v
    K[u] = k
    let i = pos[u] < 0 ? size++ : pos[u]
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!less(u, heap[parent])) break
      place(i, heap[parent])
      i = parent
    }
    place(i, u)
  }
  for (const s of shapes) {
    if (!s.occ) continue
    for (const lock of masks[s.occ]) {
      const id = s.index * 7 + lock
      if (s.goal) {
        offer(id, 0, 0)
        continue
      }
      if (s.exitStone) {
        if (ref) offer(id, s.exitKey.keyStone, s.exitKey.keys)
        else offer(id, s.exitStone.stone, 0)
      }
      for (const protect of masks[s.occ]) {
        if ((protect & lock) !== lock) continue
        const price = 10 * (prices[pop[protect]] - prices[pop[lock]])
        if (price && (!ref || p === 1)) continue
        for (let d = protect * 2; d <= protect * 2 + 1; d++) {
          const block = s.blocks[d]
          if (!block) continue
          const a = s.index * stride + (ref ? accumulator[lock][d] : d)
          if (price) {
            let chance = 0
            const bound = ref[id] - 1e-11 * Math.max(1, ref[id])
            for (const t of block.rows) {
              if (ref[t * 7 + lock] < bound) chance += probability(s, shapes[t], d)
            }
            if (chance <= p + 1e-14) continue
            keys[a] = price
          }
          sum[a] = 1 + pop[protect]
        }
      }
    }
  }
  while (size) {
    const u = heap[0],
      last = heap[--size]
    let i = 0
    while (2 * i + 1 < size) {
      let next = 2 * i + 1
      if (next + 1 < size && less(heap[next + 1], heap[next])) next++
      if (!less(heap[next], last)) break
      place(i, heap[next])
      i = next
    }
    if (size) place(i, last)
    pos[u] = -2
    const target = shapes[Math.floor(u / 7)],
      lock = u % 7
    for (const mask of masks[target.occ]) {
      const id = target.index * 7 + mask
      if (pos[id] !== -2) offer(id, V[u] + prices[pop[lock]] - prices[pop[lock & mask]], K[u])
    }
    for (let d = 0; d < 14; d++) {
      if (!target.blocks[d] || ((d >> 1) & lock) !== lock || (!ref && d >> 1 !== lock)) continue
      const offset = ref ? accumulator[lock][d] : d
      for (const row of target.blocks[d].rows) {
        const id = row * 7 + lock,
          a = row * stride + offset
        if (pos[id] === -2 || !sum[a]) continue
        const q = probability(shapes[row], target, d)
        if (!q) continue
        mass[a] += q
        sum[a] += q * V[u]
        if (keys) keys[a] += q * K[u]
        offer(id, sum[a] / mass[a], keys ? keys[a] / mass[a] : 0)
      }
    }
  }
}

// 每次扫描对同一内容只算一次 (保留锁集合,保护集合,洗法) 的期望，
// 再给不同原锁状态复用。保留状态与起点相同时解析消去自环。
function optimize(model, probability, input, options, ref) {
  const { shapes } = model
  const p = options.p >= 0 && options.p <= 1 && typeof options.p === 'number' ? options.p : 0.1
  const V = new Float64Array(shapes.length * 7).fill(Infinity),
    K = new Float64Array(V.length)
  const eps = options.tieEps ?? 1e-11
  function better(v, k, w, l) {
    const tol = eps * Math.max(1, v, w)
    return w === Infinity || v < w - tol || (Math.abs(v - w) <= tol && k < l - eps * Math.max(1, k, l))
  }
  initialize(shapes, probability, ref, p, V, K, better, options.scratch || {})
  const sums = new Float64Array(98),
    keys = new Float64Array(98),
    mass = new Float64Array(98)
  const active = new Uint8Array(98)
  let iterations = 0,
    residual
  // 混锁先扣永久锁，不能把购锁本身当成洗出更好结果。
  const gateLimit = (id, retained) => {
    const v = Math.min(ref[id], ref[retained])
    return v - eps * Math.max(1, v)
  }
  // 先校正剩余成本低的状态，让它们在同一轮就能被前驱使用。
  const ordered = shapes.slice().sort((a, b) => V[a.index * 7] - V[b.index * 7])
  const blocked = ref ? new Uint32Array(V.length) : null
  const choices = new Array(V.length)
  do {
    residual = 0
    for (const s of ordered) {
      if (s.goal) continue
      active.fill(0)
      const offset = s.index * 7
      const valid = masks[s.occ]
      for (let index = 0; index < valid.length; index++) {
        const id = offset + valid[index]
        let best = (ref ? s.exitKey?.keyStone : s.exitStone?.stone) ?? Infinity
        let bestKeys = ref ? (s.exitKey?.keys ?? Infinity) : 0
        let chosen
        for (const a of plans[s.occ][index]) {
          const { d, keep, key } = a,
            block = s.blocks[d]
          if (!block || (key && (!ref || p === 1 || blocked[id] & a.bit))) continue
          const b = keep * 14 + d,
            retained = offset + keep
          if (key && !iterations) {
            const bound = gateLimit(id, retained)
            let chance = 0
            for (const row of block.rows) {
              if (ref[row * 7 + keep] < bound) chance += probability(s, shapes[row], d)
              if (chance > p + 1e-14) break
            }
            if (chance <= p + 1e-14) {
              blocked[id] |= a.bit
              continue
            }
          }
          if (!active[b]) {
            let den = 0,
              value = 0,
              token = 0
            const cap = V[retained],
              cost = K[retained]
            for (const row of block.rows) {
              const next = row * 7 + keep
              if (s.occ && !better(V[next], K[next], cap, cost)) continue
              const q = probability(s, shapes[row], d)
              if (!q) continue
              den += q
              value += q * V[next]
              token += q * K[next]
            }
            active[b] = 1
            mass[b] = den
            sums[b] = value
            keys[b] = token
          }
          let v = sums[b] + a.stone,
            k = keys[b] + key
          if (id === retained) {
            if (mass[b] < 1e-14) continue
            v /= mass[b]
            k /= mass[b]
          } else {
            v += (1 - mass[b]) * V[retained]
            k += (1 - mass[b]) * K[retained]
          }
          if (better(v, k, best, bestKeys)) {
            best = v
            bestKeys = k
            chosen = a
          }
        }
        if (!Number.isFinite(best)) throw Error('当前分配无法达成，请检查目标。')
        // 空装只可能是起点，首洗必出第一栏，没有转移会回到空装。
        if (s.occ) residual = Math.max(residual, Math.abs(best - V[id]), Math.abs(bestKeys - K[id]))
        V[id] = best
        K[id] = bestKeys
        choices[id] = chosen
      }
    }
    iterations++
    if (iterations >= (options.maxIterations ?? 500) && residual > 1e-8) throw Error('洗练策略未收敛。')
  } while (residual > Math.max(1e-8, options.epsilon ?? 0))
  return { V, K, ref, gateLimit, choices, iterations, better }
}

// 按“洗出什么”列出原始结果；是否应用由本轮结算后的锁状态决定。
function forecast(rows, baseline, forced) {
  rows.sort((a, b) => b.probability - a.probability)
  let improved = 0,
    done = 0,
    best = null,
    bestProbability = 0
  for (const row of rows) {
    if (row.remaining === 0) done += row.probability
    if (row.remaining < baseline - 1e-8) {
      improved += row.probability
      if (!best || row.remaining < best.remaining - 1e-8) {
        best = row
        bestProbability = row.probability
      } else if (Math.abs(row.remaining - best.remaining) < 1e-8) bestProbability += row.probability
    }
  }
  return { rows, improved, done, best, bestProbability, baseline, forced }
}

function describe(run, input, model, probability, preview) {
  const root = model.start * 7 + input.lock
  const a = run.choices[root]
  if (!a) return { action: '', unlock: [], newLocks: [] }
  const protect = a.d >> 1
  const newLocks = bits(protect & ~a.keep)
  const tokens = [...bits(a.keep & ~input.lock).map((n) => 'S' + n), ...newLocks.map((n) => 's' + n)]
  tokens.push(a.d & 1 ? 'sz' : 'xg')
  const plan = { action: tokens.join(','), unlock: bits(input.lock & ~protect), newLocks }
  if (preview) {
    const s = model.shapes[model.start],
      keep = s.index * 7 + a.keep
    const rows = []
    let hit = 0,
      gate = 0
    for (const row of s.blocks[a.d].rows) {
      const t = model.shapes[row],
        next = row * 7 + a.keep
      const q = probability(s, t, a.d)
      if (q <= 1e-15) continue
      if (t.a.some((x) => model.codes[x].target >= 0)) hit += q
      if (a.key && run.ref[next] < run.gateLimit(root, keep)) gate += q
      const label = t.a
        .map((x, i) => {
          const slot = input.slots[i],
            c = model.codes[x]
          if (!x) return '空'
          if ((protect >> i) & 1) return EFFECT[slot.name] + slot.tier + '阶'
          const g = model.groups[c.group - 1]
          if (!s.occ && c.target >= 0) return g.names.map((n) => EFFECT[n]).join('或') + '11阶'
          if (a.d & 1) {
            if (c.target < 0) return EFFECT[slot.name]
            return EFFECT[slot.name] + c.low + (c.low === c.high ? '' : '–' + c.high) + '阶'
          }
          return c.label
        })
        .join(' / ')
      const apply = !s.occ || run.better(run.V[next], run.K[next], run.V[keep], run.K[keep])
      const savesKeys =
        apply && s.occ && Math.abs(run.V[next] - run.V[keep]) < 1e-8 && run.K[next] < run.K[keep]
      rows.push({ label, probability: q, remaining: run.V[next], apply, savesKeys: !!savesKeys })
    }
    plan.preview = forecast(rows, s.occ ? run.V[keep] : run.V[root], !s.occ)
    plan.preview.hit = hit
    if (a.key) plan.preview.gate = gate
  }
  return plan
}

function solve(current, target, options = {}) {
  const input = parse(current, target, options.sumMembers === true)
  if (options.continuation) {
    const { targets, exits } = options.continuation
    const active = targets.map((_, j) => j).filter((j) => exits.some((exit) => exit.need[j]))
    input.exits = exits.map((exit, index) => ({ ...exit, index, need: active.map((j) => exit.need[j]) }))
    input.targets = active.map((j) => {
      const thresholds = [...new Set(exits.map((exit) => exit.need[j]).filter(Boolean))]
      const names = targets[j].names
      const sum = names.length > 1 && exits.some((e) => e.need[j] && e.need.filter(Boolean).length < 3)
      return { names, thresholds, req: Math.max(...thresholds), sum }
    })
  }
  const done =
    !input.exits &&
    input.targets.every(({ names, sum, req }) => {
      const tiers = input.slots.filter((s) => names.includes(s.name)).map((s) => s.tier)
      return sum ? tiers.reduce((v, x) => v + x, 0) >= req : tiers.some((x) => x >= req)
    })
  if (done) {
    return {
      cost: '0/0-0',
      action: '',
      text: '0/0-0|',
      preUnlock: [],
      keyLockSlots: [],
      stoneOnlyAction: '',
      stoneOnlyPreUnlock: [],
      expected: { stoneOnly: 0, withKeysStone: 0, withKeysKeys: 0 },
      iterations: { stoneOnly: 0, withKeys: 0 },
      stateCount: 1,
      approx: false,
    }
  }
  const globalRules = options.ruleVersion === 'global'
  // 4300 种三栏组合最多 30100 个含锁状态。普通独立目标只需第 0 级。
  // 超限只在大型合并组中发生，逐级减小分档数并在结果上标明近似。
  let model
  for (let level = 0; level <= 3 && !model; level++) {
    model = buildShapes(input, globalRules, level, options)
    if (model === false) return null
  }
  if (!model && options.continuation) return null
  if (!model) throw Error('合并目标组合超出计算规模。')
  const probability = buildBlocks(model, globalRules)
  const stone = optimize(model, probability, input, options, null)
  const key = options.p === 1 ? stone : optimize(model, probability, input, options, stone.V)
  const stateCount = model.shapes.reduce((n, s) => n + masks[s.occ].length, 0)
  function result(parsed, start) {
    const preview = options.preview !== false
    const context = { ...model, start }
    const stonePlan = describe(stone, parsed, context, probability, preview)
    const keyPlan = key === stone ? stonePlan : describe(key, parsed, context, probability, preview)
    const digits = options.digits ?? 6
    const root = start * 7 + parsed.lock
    const cost = fmt(stone.V[root], digits) + '/' + fmt(key.V[root], digits) + '-' + fmt(key.K[root], digits)
    return {
      cost,
      action: keyPlan.action,
      text: cost + '|' + keyPlan.action,
      preUnlock: keyPlan.unlock,
      keyLockSlots: keyPlan.newLocks,
      stoneOnlyAction: stonePlan.action,
      stoneOnlyPreUnlock: stonePlan.unlock,
      expected: { stoneOnly: stone.V[root], withKeysStone: key.V[root], withKeysKeys: key.K[root] },
      iterations: { stoneOnly: stone.iterations, withKeys: key === stone ? 0 : key.iterations },
      stateCount,
      approx: model.level > 0,
      preview: keyPlan.preview,
      stonePreview: stonePlan.preview,
      stoneExit: model.shapes[start].exitStone?.index,
      keyExit: model.shapes[start].exitKey?.index,
    }
  }
  // 同一子目标的其他初始装备共用价值表，只取所需的几行，随后释放整张图。
  if (options.batch && !input.exits && !model.level) {
    for (const other of options.batch) {
      if (other === current) continue
      const parsed = parse(other, target, options.sumMembers === true)
      const ids = parsed.slots.map((slot) => {
        if (!slot.tier) return 0
        const g = model.groups.find((group) => group.names.includes(slot.name))
        return g.classes.find((c) => c.low <= slot.tier && slot.tier <= c.high).id
      })
      const index = model.shapes.findIndex((s) => s.a.every((x, i) => x === ids[i]))
      if (index >= 0) options.onBatch(other, result(parsed, index))
    }
  }
  return result(input, model.start)
}

module.exports = { solve, forecast, EFFECT }

window.laplaceSolve19=module.exports.solve;})();
/* app.js — NIKKE 战力计算器 前端 */
(function () {
  "use strict";
  var D = window.NIKKE_POWER_DATA;
  var C = window.NikkePowerCore;
  var P = window.NikkePanel;
  var PK = window.NikkePinkuro;
  var R = window.NikkeReroll;   // 洗词条概率 / 消耗模型（js/reroll.js）
  var KEY = "nikke_power_calc_v2";
  /* Pinkuro Key 单独一个 localStorage 键：**不放进 state**，因此不会出现在「导出 JSON」和云同步里 */
  var PKEY = "nikke_pinkuro_key";
  var SLOT_LABEL = { head: "头部", body: "衣服", arms: "手部", legs: "鞋子" };
  /* 企业与职业枚举：取自 CharacterTable.Corporation / .Class（实测取值 1/2/3/4/7 与 1/2/3） */
  var CORP = { 1: "极乐净土", 2: "米西利斯", 3: "泰特拉", 4: "朝圣者", 5: "反常", 6: "反常", 7: "反常" };
  var CLS = { 1: "火力型", 2: "防御型", 3: "辅助型" };
  var WEAPON = { 1: "AR 步枪", 2: "RL 发射器", 3: "SR 狙击", 4: "MG 机枪", 5: "SG 霰弹", 9: "SMG 冲锋" };
  /* 稀有度：OriginalRare 1/2/3 → R/SR/SSR（拆包实地取值） */
  var RARITY = { 1: "R", 2: "SR", 3: "SSR" };
  var EMPTY = { key: "", level: 0 };
  /* 手填面板已屏蔽（2026-10-13）：面板三围一律由练度参数推导，输入层不再暴露 manual 模式。
     改成 true 即可恢复双模式（DOM 里的 #mode-switch / 标定按钮已保留，仅 hidden）。 */
  var MANUAL_MODE_ENABLED = false;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); };
  var fmt = function (v) { return Number(v || 0).toLocaleString("zh-CN"); };
  var sfmt = function (v) { return (v > 0 ? "+" : "") + fmt(v); };
  function num(v, d) { var n = Number(v); return Number.isFinite(n) ? n : (d === undefined ? 0 : d); }

  /* 装备等级（= 游戏内装备强化等级）上限：EquipmentGradeTable 里 T9/T10 的 MaxLevel = 5 */
  var GEAR_LV_MAX = 5;
  /* 游戏内过载词条档位配色（实证口径）：
   *   1 ~ 11 阶 → 默认色；12 ~ 14 阶 → 蓝字（Blue Label）；15 阶 → 黑底白字（Black Label）。
   *   来源：Prydwen / Rappy-World / vortexgaming 的过载装备攻略，与游戏内显示一致。 */
  function tierCls(level) {
    var lv = Math.trunc(num(level));
    if (lv >= 15) return "t-max";
    if (lv >= 12) return "t-hi";
    return "";
  }
  function blankGear() {
    var g = {};
    C.SLOTS.forEach(function (s) {
      g[s] = { lv: GEAR_LV_MAX, before: [clone(EMPTY), clone(EMPTY), clone(EMPTY)], after: [clone(EMPTY), clone(EMPTY), clone(EMPTY)] };
    });
    return g;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /** 清洗任意来源的装备结构（存档 / byChar）为规范形状，缺项补空；lv = 该部位的装备等级 0~5。
   *  ① 当前装备（before）侧额外去重：同一件装备不可能出现重复词条，重复的保留首个、其余置空。
   *  ② 洗练目标（after）侧不去重 —— 洗练时词条位置可能被打乱，重复类型是允许的。 */
  function normalizeGear(g) {
    var out = blankGear();
    C.SLOTS.forEach(function (s) {
      if (!g || !g[s]) return;
      out[s].lv = Math.max(0, Math.min(GEAR_LV_MAX, Math.trunc(num(g[s].lv, GEAR_LV_MAX))));
      ["before", "after"].forEach(function (side) {
        var seen = {};
        ((g[s] && g[s][side]) || []).slice(0, 3).forEach(function (row, i) {
          if (!row) return;
          var key = String(row.key || "");
          var lv = Math.max(0, Math.min(15, Math.trunc(num(row.level))));
          if (side === "before" && key) {
            if (seen[key]) { key = ""; lv = 0; }
            else seen[key] = 1;
          }
          out[s][side][i] = { key: key, level: lv };
        });
      });
    });
    return out;
  }
  /** state.gear 按位分开存，内核按 {head:[…],body:[…],…} 取用，这里做扁平化 */
  function flatGear(side) {
    var o = {};
    C.SLOTS.forEach(function (s) { o[s] = state.gear[s][side]; });
    return o;
  }

  function defaults() {
    return {
      schemaVersion: 2,
      mode: "loadout",
      char: "拉毗：小红帽",
      loadout: {
        rid: 16, level: 492, bt: 10, attr: 40,
        cubeId: 1000301, cubeLv: 15, coll: "SR", collLv: 15,
        rp: 100, rc: 100, rk: 100, corpBonus: false, auto: true
      },
      /* 角色级参数按 rid 记忆：切换角色时不会因为新角色档位更少而被清空
         （R 只有 1 档 / SR 只有 3 档，切过去会把突破压到 0，切回来必须能恢复）；
         gear 一并按角色记忆 —— 每个角色各有自己的整套装备（4 个部位的装备等级 + 词条）。 */
      byChar: {},
      gearByChar: {},
      /* 账号级研究表（Pinkuro 同步写入）：企业研究 corp{1..7} / 职业研究 cls{1,2,3}。
         auto = true 时，切角色会按该角色的企业与职业自动取对应等级填入 l-rk / l-rc。 */
      account: { enabled: false, auto: true, qq: null, level: null, corp: {}, cls: {}, syncedAt: null },
      fav: [],              // 收藏角色 rid 列表（检索区「★ 收藏」范围用）
      scope: "all",         // 角色检索范围：all | fav | recorded
      panel: { attack: "", hp: "", defense: "", critRate: 15, critDamage: 150, extraBP: "", skill1: 10, skill2: 10, burst: 10 },
      gear: blankGear(),
      /* 洗练模拟（按部位 · 目标驱动）：给某一件装备设 1~3 条目标词条，算「洗到目标要多少石头」。
         mode = auto（先洗词条出名 → 再洗数值拉档位，实际最省）｜change（只洗词条）｜value（只洗数值）；
         rule = cn（更新前模型）｜global（更新后模型，排除与当前相同的档位后重抽）；
         target[部位][行] = { key, level }，level 是「最低档数」（≥ 口径）。 */
      sim: {
        slot: "head",
        mode: "auto",
        rule: "global", ruleVersion:2,
        rolls: 4000,
        target: {}
      }
    };
  }

  var state = defaults();

  /* ---------------- 状态读写 ---------------- */
  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (!raw) return;
      var d = defaults();
      if (raw.char) d.char = raw.char;
      Object.keys(d.panel).forEach(function (k) { if (raw.panel && raw.panel[k] !== undefined && raw.panel[k] !== null) d.panel[k] = raw.panel[k]; });
      d.gear = normalizeGear(raw.gear);
      // 旧存档迁移：装备等级原先存在 loadout.e1..e4（不随角色记忆），现统一进 gear[slot].lv
      if (raw.loadout) {
        var legacyEq = [raw.loadout.e1, raw.loadout.e2, raw.loadout.e3, raw.loadout.e4];
        C.SLOTS.forEach(function (s, i) {
          var had = raw.gear && raw.gear[s] && raw.gear[s].lv !== undefined && raw.gear[s].lv !== null;
          if (!had && legacyEq[i] !== undefined && legacyEq[i] !== null) {
            d.gear[s].lv = Math.max(0, Math.min(GEAR_LV_MAX, Math.trunc(num(legacyEq[i], GEAR_LV_MAX))));
          }
        });
      }
      if (raw.sim) {
        if (C.SLOTS.indexOf(raw.sim.slot) >= 0) d.sim.slot = raw.sim.slot;   // 旧存档无 slot → 默认 head
        d.sim.rolls = Math.max(200, Math.min(200000, Math.trunc(num(raw.sim.rolls, d.sim.rolls))));
        // mode 取值集变了（旧版只有 change / value，勾选锁定那套已废弃）→ 只认白名单
        if (raw.sim.mode === "change" || raw.sim.mode === "value") d.sim.mode = raw.sim.mode;
        d.sim.rule="global";
        /* 旧目标结构带 autoKey / autoLevel（跟随「当前装备」），新版只留 key + level；
           顺手丢掉已经不存在的 active（勾选锁定）字段。 */
        if (raw.sim.target && typeof raw.sim.target === "object") {
          C.SLOTS.forEach(function (s) {
            var arr = raw.sim.target[s];
            if (!Array.isArray(arr)) return;
            var out = [];
            for (var i = 0; i < 3; i++) {
              var t = arr[i] || {};
              out.push({
                key: String(t.key || ""),
                level: Math.max(0, Math.min(15, Math.trunc(num(t.level))))
              });
            }
            d.sim.target[s] = out;
          });
        }
      }
      if (raw.mode) d.mode = raw.mode;
      if (raw.byChar && typeof raw.byChar === "object") d.byChar = raw.byChar;
      if (raw.gearByChar && typeof raw.gearByChar === "object") d.gearByChar = raw.gearByChar;
      if (raw.account && typeof raw.account === "object") {
        var ac = raw.account;
        d.account.enabled = !!ac.enabled;
        d.account.auto = ac.auto !== false;
        d.account.qq = ac.qq || null;
        d.account.level = ac.level || null;
        d.account.syncedAt = ac.syncedAt || null;
        if (ac.corp && typeof ac.corp === "object") d.account.corp = ac.corp;
        if (ac.cls && typeof ac.cls === "object") d.account.cls = ac.cls;
      }
      if (Array.isArray(raw.fav)) d.fav = raw.fav;
      if (raw.scope === "fav" || raw.scope === "recorded") d.scope = raw.scope;
      if (raw.loadout) {
        Object.keys(d.loadout).forEach(function (k) {
          if (raw.loadout[k] !== undefined && raw.loadout[k] !== null) d.loadout[k] = raw.loadout[k];
        });
      }
      state = d;
      // 装备词条按角色恢复：该角色有记录就用它；没有则把工作副本回写成它的记录（兼容旧存档）
      var gb = state.gearByChar[String(state.loadout.rid)];
      if (gb) state.gear = normalizeGear(gb);
      else state.gearByChar[String(state.loadout.rid)] = clone(state.gear);
    } catch (e) { /* 忽略损坏存档 */ }
  }
  function save(silent) {
    collectPanel();
    // 落盘前把「当前角色的工作副本」写回按角色的记录，保证云同步/导出都带上整套装备词条
    state.gearByChar[String(state.loadout.rid)] = clone(state.gear);
    try { localStorage.setItem(KEY, JSON.stringify(state)); if (!silent) setNotice("已保存到本机浏览器", "ok"); }
    catch (e) { setNotice("保存失败：" + e.message, "error"); }
  }
  function setNotice(t, k) { var el = $("notice"); el.textContent = t || ""; el.className = "notice" + (k ? " " + k : ""); }

  /* ---------------- 面板 ---------------- */
  function panelFields() {
    return [
      ["attack", "p-attack"], ["hp", "p-hp"], ["defense", "p-defense"],
      ["critRate", "p-critRate"], ["critDamage", "p-critDamage"], ["extraBP", "p-extraBP"],
      ["skill1", "p-skill1"], ["skill2", "p-skill2"], ["burst", "p-burst"]
    ];
  }
  function renderPanelValues() {
    panelFields().forEach(function (p) { $(p[1]).value = state.panel[p[0]] === 0 ? 0 : (state.panel[p[0]] || ""); });
  }
  function renderPanel() {
    renderPanelValues();
    renderLoadout();
  }
  function collectPanel() {
    panelFields().forEach(function (p) {
      var el = $(p[1]);
      state.panel[p[0]] = el.value === "" ? "" : num(el.value);
    });
    if (state.mode !== "loadout") state.char = $("char-input").value.trim();
  }
  function profile() {
    // 客户端静态表常量：CriticalRatio=1500 / CriticalDamage=15000（全部 1927 角色一致）
    // 界面按「百分比」输入（15 / 150），此处 ×100 还原为表值。
    return {
      attack: state.panel.attack, hp: state.panel.hp, defense: state.panel.defense,
      critRatio: num(state.panel.critRate) * 100,
      critDamage: num(state.panel.critDamage) * 100,
      skill1: state.panel.skill1, skill2: state.panel.skill2, burst: state.panel.burst,
      extraBP: state.panel.extraBP
    };
  }
  function hasPanel() {
    return state.panel.attack !== "" && state.panel.hp !== "" && state.panel.defense !== "";
  }

  function renderCharMeta() {
    var rid = currentRid();
    var hit = P.findRoster(D, rid);
    if (!hit) {
      $("char-meta").textContent = "未在角色目录中匹配到（请从搜索结果里选一个）";
      $("anchor-cls").textContent = "—"; $("anchor-corp").textContent = "—";
      return;
    }
    var corpName = CORP[hit.corp] || ("企业" + hit.corp);
    var clsName = CLS[hit.cls] || ("职业" + hit.cls);
    $("char-meta").textContent = [(RARITY[hit.rarity] || ""), corpName, clsName,
      WEAPON[hit.weapon] || ("武器" + hit.weapon), "增强组 " + hit.enh].filter(Boolean).join(" · ");
    // 循环室「职业研究 / 企业研究」按当前角色自动锚定
    $("anchor-cls").textContent = clsName;
    $("anchor-corp").textContent = corpName;
  }
  function currentRid() {
    var name = $("char-input").value.trim();
    for (var i = 0; i < D.roster.length; i++) if (D.roster[i].name === name) return D.roster[i].rid;
    return state.loadout.rid;
  }

  /* ---------------- 角色选择器（整合式搜索框） ----------------
   * 旧实现是「筛选框 + 原生 <select>」两段式：先打关键词、再去下拉里翻第二次，用户反馈很别扭。
   * 现在合并成一个控件：#char-search 输入即筛、#char-pop 浮层直接列候选、点一下就是选中。
   * 原 #char-input（<select>）保留但隐藏 —— 它是「当前选中角色」的状态载体，
   * currentRid() / collectLoadout() 等既有调用点一行都不用改。 */
  var CORP_ORDER = ["极乐净土", "米西利斯", "泰特拉", "朝圣者", "反常"];

  /* ---- 归一化：小写 + 全角转半角 + 丢弃分隔符（保留中文 / 字母 / 数字）----
   * 「拉毗：小红帽」「拉毗 小红帽」「拉毗:小红帽」「拉毗小红帽」归一化后都是「拉毗小红帽」。 */
  function normChar(ch) {
    var c = String(ch).toLowerCase();
    if (c.charCodeAt(0) === 0x3000) return "";                       // 全角空格
    var code = c.charCodeAt(0);
    if (code >= 0xff01 && code <= 0xff5e) c = String.fromCharCode(code - 0xfee0);  // 全角 → 半角
    return /[a-z0-9\u4e00-\u9fff]/.test(c) ? c : "";                 // 其余（冒号/括号/空白…）全丢
  }
  /** 归一化，并返回「归一化串下标 → 原串下标」的映射（用于在原文里做命中高亮） */
  function normMap(s) {
    var str = String(s == null ? "" : s), out = "", map = [];
    for (var i = 0; i < str.length; i++) {
      var n = normChar(str[i]);
      if (!n) continue;
      out += n;
      for (var k = 0; k < n.length; k++) map.push(i);
    }
    return { norm: out, map: map };
  }
  function normText(s) { return normMap(s).norm; }
  /** roster 每项挂上归一化串 / 全拼 / 首字母（只算一次，惰性） */
  function decorateRoster() {
    D.roster.forEach(function (r) {
      if (r._nrm !== undefined) return;
      var nm = String(r.name);
      r._nrm = normText(nm);
      r._py = String(r.py || r._nrm);
      r._ini = String(r.ini || "");
      r._py2 = String(r.py2 || "");     // 别名拼音（如「拉毗」圈内读「拉比」→ labi）
      r._ini2 = String(r.ini2 || "");
    });
  }
  /** 输入串 → 归一化关键词数组（空白 / 逗号 / 顿号 分隔，AND 关系） */
  function kwList(raw) {
    return String(raw || "").split(/[\s,，、]+/).map(normText).filter(Boolean);
  }
  /** 单关键词命中：归一化名字 / 全拼 / 首字母缩写 / 别名拼音 */
  function matchOne(r, kw) {
    return r._nrm.indexOf(kw) >= 0 || r._py.indexOf(kw) >= 0 || (r._ini && r._ini.indexOf(kw) >= 0)
      || (r._py2 && r._py2.indexOf(kw) >= 0) || (r._ini2 && r._ini2.indexOf(kw) >= 0);
  }
  function scoreOf(r, kws) {
    var s = 0;
    kws.forEach(function (k) {
      var a = r._nrm.indexOf(k), b = r._py.indexOf(k), c = r._ini ? r._ini.indexOf(k) : -1;
      var d = r._py2 ? r._py2.indexOf(k) : -1, e = r._ini2 ? r._ini2.indexOf(k) : -1;
      if (a === 0) s += 100;
      else if (a > 0) s += 60;
      else if (b === 0 || d === 0) s += 45;
      else if (c === 0 || e === 0) s += 35;
      else if (b > 0 || d > 0) s += 25;
      else if (c > 0 || e > 0) s += 15;
    });
    return s;
  }
  /* ---- 收藏 / 已记录 ---- */
  function favSet() { var o = {}; (state.fav || []).forEach(function (r) { o[String(r)] = 1; }); return o; }
  function isFav(rid) { return !!favSet()[String(rid)]; }
  function toggleFav(rid) {
    var id = String(rid), i = (state.fav || []).map(String).indexOf(id);
    if (!state.fav) state.fav = [];
    if (i >= 0) state.fav.splice(i, 1); else state.fav.push(rid);
    save(true);
  }
  /** 「已记录」= 存档里真有内容的角色（填过词条 / 动过装备等级 / 改过突破档 / 存过收藏品） */
  function recordedSet() {
    var out = {}, defBt = defaults().loadout.bt;
    function scanGear(g) {
      if (!g) return false;
      var hit = false;
      C.SLOTS.forEach(function (s) {
        if (!g[s]) return;
        if (g[s].lv !== undefined && Math.trunc(num(g[s].lv, GEAR_LV_MAX)) !== GEAR_LV_MAX) hit = true;
        ["before", "after"].forEach(function (side) {
          ((g[s] && g[s][side]) || []).forEach(function (r) { if (r && r.key) hit = true; });
        });
      });
      return hit;
    }
    Object.keys(state.byChar || {}).forEach(function (k) {
      var o = state.byChar[k]; if (!o) return;
      if (scanGear(o.gear) || (o.bt !== undefined && Math.trunc(num(o.bt, defBt)) !== defBt) || o.coll) out[k] = 1;
    });
    Object.keys(state.gearByChar || {}).forEach(function (k) { if (scanGear(state.gearByChar[k])) out[k] = 1; });
    return out;
  }
  /** 检索词：输入框平时显示的是「当前角色名」（选中回显）。
   *  若把它当检索词，一打开候选就只剩自己一个 → 切「已记录」后无法再挑别的角色（2026-10-28 修）。
   *  因此只有和当前角色名不同时才视为用户真的在搜。 */
  function searchQuery() {
    var si = $("char-search"), v = si ? String(si.value) : "";
    var cur = String(state.char || "");
    if (cur && v.trim() === cur) return "";
    return v;
  }
  /** 按「范围 + 关键词」筛出角色，并按命中质量 + 拼音序排序 */
  function filterRoster() {
    decorateRoster();
    var kws = kwList(searchQuery());
    var pool = D.roster.slice();
    if (state.scope === "fav") { var fs = favSet(); pool = pool.filter(function (r) { return fs[String(r.rid)]; }); }
    else if (state.scope === "recorded") { var rs = recordedSet(); pool = pool.filter(function (r) { return rs[String(r.rid)]; }); }
    var list = pool.filter(function (r) { return kws.every(function (k) { return matchOne(r, k); }); });
    list.sort(function (a, b) {
      var d = scoreOf(b, kws) - scoreOf(a, kws);
      return d ? d : String(a.name).localeCompare(String(b.name), "zh-Hans-CN");
    });
    return { list: list, total: pool.length, kws: kws };
  }
  /** 在原始名字里把命中的关键词包成 <mark>（归一化下标 → 原串下标回映射） */
  function highlightName(r, kws) {
    var nm = String(r.name);
    if (!kws.length) return esc(nm);
    var nmMap = normMap(nm), marks = [];
    kws.forEach(function (k) {
      var from = 0, p;
      while ((p = nmMap.norm.indexOf(k, from)) >= 0) {
        marks.push([nmMap.map[p], nmMap.map[p + k.length - 1] + 1]);
        from = p + 1;
      }
    });
    if (!marks.length) return esc(nm);
    marks.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var merged = [];
    marks.forEach(function (m) {
      var last = merged[merged.length - 1];
      if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
      else merged.push(m.slice());
    });
    var out = "", cur = 0;
    merged.forEach(function (m) {
      out += esc(nm.slice(cur, m[0])) + "<mark>" + esc(nm.slice(m[0], m[1])) + "</mark>";
      cur = m[1];
    });
    return out + esc(nm.slice(cur));
  }
  /** 角色计数标签 */
  function updateCharCount(f) {
    var el = $("char-count");
    if (!el) return;
    var raw = searchQuery().trim();
    el.textContent = (raw || (state.scope && state.scope !== "all"))
      ? (f.list.length + " / " + f.total + " 名")
      : (D.roster.length + " 名角色");
  }
  /** 渲染候选浮层（分组：★收藏置顶 + 按企业） */
  function renderPicker() {
    var pop = $("char-pop");
    if (!pop) return;
    var f = filterRoster();
    updateCharCount(f);
    var fs = favSet(), curRid = String(state.loadout.rid);
    var groupTitle = { fav: "★ 收藏（{n}）", rec: "已记录（{n}）" };

    function itemHTML(r) {
      var on = String(r.rid) === curRid;
      var fav = fs[String(r.rid)];
      return '<button type="button" class="roster-item' + (on ? " cur" : "") + '" data-rid="' + r.rid + '"'
        + ' role="option" aria-selected="' + (on ? "true" : "false") + '">'
        + '<span class="rar r' + num(r.rarity, 1) + '">' + esc(RARITY[r.rarity] || "?") + "</span>"
        + '<span class="nm">' + highlightName(r, f.kws) + "</span>"
        + '<i class="fav' + (fav ? " on" : "") + '" data-fav="' + r.rid + '" title="'
        + (fav ? "取消收藏" : "加入收藏") + '">' + (fav ? "★" : "☆") + "</i></button>";
    }
    var h = "";
    if (state.scope === "fav") {
      h = f.list.length ? f.list.map(itemHTML).join("") : "";
    } else if (state.scope === "recorded") {
      h = f.list.length ? f.list.map(itemHTML).join("") : "";
    } else {
      var favs = f.list.filter(function (r) { return fs[String(r.rid)]; });
      var recs = {}, rs2 = recordedSet();
      f.list.forEach(function (r) { if (rs2[String(r.rid)]) recs[String(r.rid)] = 1; });
      var rest = f.list.filter(function (r) { return !fs[String(r.rid)]; });
      if (favs.length) h += '<div class="roster-grp">' + groupTitle.fav.replace("{n}", favs.length) + "</div>" + favs.map(itemHTML).join("");
      var groups = {};
      rest.forEach(function (r) {
        var c = CORP[r.corp] || ("企业" + r.corp);
        (groups[c] = groups[c] || []).push(r);
      });
      CORP_ORDER.concat(Object.keys(groups).filter(function (c) { return CORP_ORDER.indexOf(c) < 0; }))
        .forEach(function (c) {
          var arr = groups[c];
          if (!arr || !arr.length) return;
          h += '<div class="roster-grp">' + esc(c) + "（" + arr.length + "）</div>" + arr.map(itemHTML).join("");
        });
    }
    if (!h) h = '<div class="roster-empty">没有匹配的角色</div>';
    pop.innerHTML = h;
    pop.querySelectorAll("button.roster-item").forEach(function (b) {
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });   // 保住输入框焦点
      b.addEventListener("click", function (e) {
        if (e.target.classList.contains("fav")) {          // 点星标只切收藏，不选中
          e.stopPropagation();
          toggleFav(e.target.dataset.fav);
          renderPicker();
          return;
        }
        pickRoster(Number(b.dataset.rid));
      });
    });
  }
  function openPicker() {
    var p = $("char-pop");
    if (!p) return;
    renderPicker();
    p.hidden = false;
    /* 没输检索词时把当前角色滚到浮层可视区，省得每次从头翻 */
    if (!searchQuery().trim()) {
      var cur = p.querySelector("button.roster-item.cur");
      if (cur) {
        var top = cur.offsetTop - p.clientHeight / 2 + cur.offsetHeight / 2;
        p.scrollTop = top > 0 ? top : 0;
      }
    }
  }
  function closePicker() { var p = $("char-pop"); if (p) p.hidden = true; }
  /** 选中某角色：写输入框 + 状态载体 → 走既有切角色流程 */
  function pickRoster(rid) {
    var hit = null;
    for (var i = 0; i < D.roster.length; i++) if (D.roster[i].rid === rid) { hit = D.roster[i]; break; }
    if (!hit) return;
    $("char-search").value = String(hit.name);
    $("char-input").value = String(hit.name);
    closePicker();
    onCharPicked();
  }
  /** ↑↓ 在候选里移动、Enter 选中、Esc 关闭 */
  function pickerKey(e) {
    var pop = $("char-pop");
    if (!pop || pop.hidden) {
      if (e.key === "ArrowDown") { openPicker(); e.preventDefault(); }
      return;
    }
    var items = Array.prototype.slice.call(pop.querySelectorAll("button.roster-item"));
    if (!items.length) return;
    var cur = items.findIndex(function (b) { return b.classList.contains("active"); });
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      var next = e.key === "ArrowDown" ? Math.min(items.length - 1, cur + 1) : Math.max(0, cur - 1);
      items.forEach(function (b) { b.classList.remove("active"); });
      items[next].classList.add("active");
      items[next].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      var t = cur >= 0 ? items[cur] : items[0];
      pickRoster(Number(t.dataset.rid));
    } else if (e.key === "Escape") {
      closePicker();
    }
  }
  /** 同步范围开关的选中态 */
  function renderScopeSwitch() {
    var box = $("char-scope");
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll("input"), function (r) {
      r.checked = (r.value === (state.scope || "all"));
    });
  }
  /** 切完角色后同步检索区：输入框文本 + 计数（浮层开着才重建浮层） */
  function syncPickerUI() {
    var si = $("char-search");
    if (si && document.activeElement !== si) si.value = state.char || "";
    var pop = $("char-pop");
    if (pop && !pop.hidden) renderPicker();
    else updateCharCount(filterRoster());
  }
  /* 角色级记忆：突破档 / 收藏品 / 好感 / 魔方等级 / 收藏等级 / 技能三项 / 整套装备词条
   * —— 全部随角色切换而存取。
   * 2026-10-28 扩展：原来只记 bt、coll，其余是全局字段；接 Pinkuro 同步后这些值都是**按角色**回来的，
   * 若不跟着切，拉完 25 个角色再切换就会把上一个角色的技能/魔方等级套到下一个角色身上。 */
  var CHAR_KEYS = ["bt", "coll", "attr", "cubeLv", "collLv"];
  function rememberChar(rid) {
    if (rid == null) return;
    var o = {};
    CHAR_KEYS.forEach(function (k) { o[k] = state.loadout[k]; });
    o.skills = { s1: state.panel.skill1, s2: state.panel.skill2, burst: state.panel.burst };
    o.gear = clone(state.gear);       // 该角色的整套装备：4 部位装备等级 + 当前词条 + 洗练目标
    state.byChar[String(rid)] = o;
  }
  function recallChar(rid) {
    var d = defaults().loadout, saved = state.byChar[String(rid)];
    CHAR_KEYS.forEach(function (k) {
      state.loadout[k] = (saved && saved[k] !== undefined && saved[k] !== null) ? saved[k] : d[k];
    });
    var dp = defaults().panel, sk = saved && saved.skills;
    state.panel.skill1 = (sk && sk.s1 !== undefined) ? sk.s1 : dp.skill1;
    state.panel.skill2 = (sk && sk.s2 !== undefined) ? sk.s2 : dp.skill2;
    state.panel.burst = (sk && sk.burst !== undefined) ? sk.burst : dp.burst;
    // 恢复该角色的整套装备（含装备等级）；没记录就从零录入（新角色各录各的，等级默认满级 5）
    state.gear = (saved && saved.gear) ? normalizeGear(saved.gear) : blankGear();
  }
  /** 切换角色：记住旧角色 → 落新 rid → 恢复新角色的档位/收藏品/装备 → 重挂下拉 → 重推面板 */
  function onCharPicked() {
    rememberChar(state.loadout.rid);
    state.char = $("char-input").value.trim();
    state.loadout.rid = currentRid();
    recallChar(state.loadout.rid);
    /* recall 恢复的是 state，输入框还是上一个角色的值 —— 必须先回写，否则随后的 collectLoadout
       会把旧值又抄回 state，等于「切了角色但练度没切」（2026-10-28 修） */
    $("l-attr").value = state.loadout.attr;
    $("l-cubelv").value = state.loadout.cubeLv;
    $("l-colllv").value = state.loadout.collLv;
    renderPanelValues();
    applyAccountRecycle();
    renderBreakthroughOptions(); renderCollOptions(); renderCharMeta();
    renderGear(); gearDirty = false; renderGearState();
    collectLoadout();
    if (state.mode === "loadout" && state.loadout.auto) derivePanel();
    syncPickerUI();
    save(true);
  }

  /* ---------------- 练度模式 ---------------- */
  function renderLoadout() {
    var lo = state.loadout;
    var sel = $("char-input");
    sel.value = state.char || "";
    if (!sel.value) {                     // 存档里的名字对不上目录（旧存档）→ 落到目录第一名
      sel.value = (D.roster[0] && D.roster[0].name) || "";
      state.char = sel.value;
      lo.rid = currentRid();
    }
    decorateRoster();
    var si = $("char-search"); if (si) si.value = state.char || "";
    renderScopeSwitch();
    updateCharCount(filterRoster());
    $("l-level").value = lo.level;
    $("l-attr").value = lo.attr;
    $("l-cubelv").value = lo.cubeLv;
    $("l-colllv").value = lo.collLv;
    $("l-rp").value = lo.rp; $("l-rc").value = lo.rc; $("l-rk").value = lo.rk;
    $("l-auto").checked = lo.auto !== false;
    var ra = $("l-recycle-auto"); if (ra) ra.checked = state.account.auto !== false;
    renderBreakthroughOptions();
    renderCubeOptions();
    renderCollOptions();
    renderCharMeta();
    // 研究联动放最后：直接改 l-rk / l-rc 的输入值，随后的 collectLoadout 读到的就是联动结果
    applyAccountRecycle();
    renderPanelValues();          // 技能三项已随角色记忆恢复，回写到输入框
  }
  /** 账号研究表 → 当前角色的企业研究 / 职业研究（联动关闭或尚未同步时不动） */
  function applyAccountRecycle() {
    var ac = state.account;
    if (!ac || !ac.enabled || ac.auto === false) return false;
    var ch = P.findRoster(D, currentRid());
    if (!ch) return false;
    var hit = false;
    var rk = ac.corp[String(ch.corp)], rc = ac.cls[String(ch.cls)];
    if (rk !== undefined && rk !== null) { state.loadout.rk = Math.trunc(num(rk)); $("l-rk").value = state.loadout.rk; hit = true; }
    if (rc !== undefined && rc !== null) { state.loadout.rc = Math.trunc(num(rc)); $("l-rc").value = state.loadout.rc; hit = true; }
    return hit;
  }
  function renderBreakthroughOptions() {
    var lim = P.limits(D, currentRid());
    if (!lim) { $("l-bt").innerHTML = ""; return; }
    $("l-bt").innerHTML = lim.map(function (x) {
      var star = x.breakthrough + 1;
      var tag = x.core > 0 ? ("突破" + star + "（核心 +" + x.core + "）") : ("突破" + star);
      return '<option value="' + x.breakthrough + '"' + (x.breakthrough === Math.trunc(state.loadout.bt) ? " selected" : "") + ">" + tag + "</option>";
    }).join("");
  }
  function renderCubeOptions() {
    /* 魔方类型已屏蔽（2026-10-28）：静态表 16 款魔方的 stats/bp 逐元素相同，只保留等级。
       这个 hidden 的 #l-cube 仅作状态载体，collectLoadout 已不再读取它的值。 */
    $("l-cube").innerHTML = D.cubes.map(function (c) {
      var nm = String(c.name || "").replace(/^Locale_Item:/, "");
      return '<option value="' + c.id + '"' + (c.id === Math.trunc(state.loadout.cubeId) ? " selected" : "") + ">" + esc(nm) + "</option>";
    }).join("");
  }
  function renderCollOptions() {
    var ch = P.findRoster(D, currentRid());
    var opts = [['<option value="">无</option>']];
    if (ch && ch.coll) {
      if (ch.coll.R) opts.push('<option value="R">R 级收藏品</option>');
      if (ch.coll.SR) opts.push('<option value="SR">SR 级收藏品</option>');
      if (ch.coll.SSR) opts.push('<option value="SSR">SSR 专属收藏品</option>');
    }
    $("l-coll").innerHTML = opts.join("");
    $("l-coll").value = state.loadout.coll || "";
    if (!$("l-coll").value && state.loadout.coll) state.loadout.coll = "";
  }
  function collectLoadout() {
    var lo = state.loadout;
    state.char = $("char-input").value.trim();
    lo.rid = currentRid();
    lo.level = Math.max(1, Math.trunc(num($("l-level").value, 492)));
    lo.bt = Math.max(0, Math.min(10, Math.trunc(num($("l-bt").value, 0))));
    lo.attr = Math.max(0, Math.trunc(num($("l-attr").value, 0)));
    /* 魔方类型不参与计算（16 款数值一致），固定第一款；字段保留只为兼容旧存档与导出结构 */
    lo.cubeId = 1000301;
    lo.cubeLv = Math.max(0, Math.min(15, Math.trunc(num($("l-cubelv").value, 0))));
    lo.coll = $("l-coll").value || null;
    lo.collLv = Math.max(0, Math.trunc(num($("l-colllv").value, 0)));
    lo.rp = Math.max(0, Math.trunc(num($("l-rp").value, 0)));
    lo.rc = Math.max(0, Math.trunc(num($("l-rc").value, 0)));
    lo.rk = Math.max(0, Math.trunc(num($("l-rk").value, 0)));
    /* 装备同厂加成开关已移除（2026-10-28）：UI 不再提供，固定关闭（panel.js 仍保留该分支以便日后复核） */
    lo.corpBonus = false;
    lo.auto = $("l-auto").checked;
    var ra = $("l-recycle-auto");
    if (ra) state.account.auto = ra.checked;
  }
  function loadoutOf() {
    var lo = state.loadout;
    return {
      rid: lo.rid, level: lo.level, breakthrough: lo.bt, attrLv: lo.attr,
      /* 装备等级（每部位 0~5）取自「① 当前装备」的按角色记录 —— 它进装备基础属性 → 面板三围 → 战力 */
      equip: { 1: state.gear.head.lv, 2: state.gear.body.lv, 3: state.gear.arms.lv, 4: state.gear.legs.lv },
      cubeId: lo.cubeId, cubeLv: lo.cubeLv,
      collRarity: lo.coll, collLv: lo.collLv,
      recycle: { personal: lo.rp, cls: lo.rc, corp: lo.rk },
      corpBonus: lo.corpBonus
    };
  }
  var lastDerive = null;
  function derivePanel(silent) {
    var d = P.derive(D, loadoutOf());
    if (d.error) { $("derive-note").textContent = "推导失败：" + d.error; return null; }
    lastDerive = d;
    state.panel.attack = d.atk;
    state.panel.hp = d.hp;
    state.panel.defense = d.def;
    state.panel.extraBP = d.extraBP;
    // 暴击取自角色静态表
    var ch = P.findRoster(D, state.loadout.rid);
    if (ch) { state.panel.critRate = ch.critR / 100; state.panel.critDamage = ch.critD / 100; }
    renderPanelValues();
    $("derive-note").innerHTML = "已按练度推导面板　·　魔方技能 " + fmt(d.detail.cubeBP) + " + 收藏技能 " + fmt(d.detail.collBP)
      + " = 附加效果战力 <b>" + fmt(d.extraBP) + "</b>"
      + (d.warn && d.warn.length ? "　⚠ " + esc(d.warn.join("；")) : "");
    renderTiers();
    if (!silent) compute();
    return d;
  }
  /** 4 档位预览：tier2 = ceil(level/20)*20+1，其后 +20 / +40（规则实测自参考站） */
  function tierLevels(level) {
    var base = Math.ceil(level / 20) * 20 + 1;
    return [level, base, base + 20, base + 40];
  }
  /** 4 档位预览（A 方案 · 双行横条）：上行「档位 + 战力（+ 较当前增量）」，下行「攻 / 生 / 防」完整展开。
   *  左栏内容宽只有 270px，5 列大数字表会溢出把「战力」列裁掉，故改为两行横条。 */
  function renderTiers() {
    var lo = loadoutOf();
    var lv = [lo.level].concat(tierLevels(lo.level).slice(1));
    var res = P.tierPreview(D, Object.assign({}, lo, {
      skill1: Math.trunc(num(state.panel.skill1, 1)), skill2: Math.trunc(num(state.panel.skill2, 1)), burst: Math.trunc(num(state.panel.burst, 1))
    }), D.config, C, lv);
    var base = 0, found = false;
    res.forEach(function (r) { if (r.level === lo.level && !r.error) { base = r.bp; found = true; } });
    if (!found && res.length && !res[0].error) base = res[0].bp;
    $("tier-list").innerHTML = res.map(function (r) {
      if (r.error) return '<div class="tier-item"><div class="tier-top"><span class="tier-lv">' + r.level + "</span><b class=\"tier-bp\">" + esc(r.error) + "</b></div></div>";
      var isCur = r.level === lo.level;
      return '<div class="tier-item' + (isCur ? " cur" : "") + '">'
        + '<div class="tier-top"><span class="tier-lv">' + r.level + (isCur ? '<i class="tier-cur">当前</i>' : "") + "</span>"
        + '<b class="tier-bp">' + fmt(r.bp) + "</b>"
        + (isCur ? "" : '<span class="tier-delta">' + sfmt(r.bp - base) + "</span>")
        + "</div>"
        + '<div class="tier-sub"><span>攻 ' + fmt(r.atk) + "</span><span>生 " + fmt(r.hp) + "</span><span>防 " + fmt(r.def) + "</span></div>"
        + "</div>";
    }).join("");
  }
  function setMode(m) {
    if (!MANUAL_MODE_ENABLED) m = "loadout";   // 手填面板已屏蔽：任何来源都被拉回练度模式
    state.mode = m;
    var load = m === "loadout";
    $("loadout-box").hidden = !load;
    var mb = $("manual-box"); if (mb) mb.hidden = true;   // 旧 DOM 兜底（现已移除该容器）
    $("mode-tag").textContent = load ? "练度模式" : "手填面板";
    var sw = $("mode-switch");
    if (sw) Array.prototype.forEach.call(sw.querySelectorAll("input"), function (r) { r.checked = (r.value === m); });
    if (load) derivePanel(true);
    compute();
  }

  /* ---------------- 词条编辑 ---------------- */
  /** 词条类型下拉。
   *  exclude = 同部位其它行已占用的 key —— 同一件装备不可能出现重复词条，这些项置灰不可选。
   *  仅 ① 当前装备（before）侧传 exclude；② 洗练目标（after）侧不传 —— 洗练时词条位置可能被打乱，
   *  重复类型在目标侧是允许的，不做限制。 */
  function typeOptions(selected, exclude) {
    var ex = {};
    (exclude || []).forEach(function (k) { if (k && k !== selected) ex[k] = 1; });
    var h = '<option value="">空（无词条）</option>';
    D.overload.forEach(function (g) {
      h += '<option value="' + esc(g.key) + '"' + (g.key === selected ? " selected" : "") + (ex[g.key] ? " disabled" : "") + '>' + esc(g.name) + "</option>";
    });
    return h;
  }
  /** 阶数下拉：选项文本「N 阶 · X.XX%」；数值 = 静态表 FunctionValue ÷ 100（游戏内显示口径）。
   *  选项带游戏内档位配色类：T12~14 蓝字、T15 黑底白字。 */
  function levelOptions(key, selected) {
    var sel = Math.max(0, Math.min(15, Math.trunc(num(selected))));
    var h = '<option value="0"' + (sel === 0 ? " selected" : "") + ">— 无阶数</option>";
    if (!key) return h;
    for (var lv = 1; lv <= 15; lv++) {
      var vt = C.statValueText(D, key, lv);
      var tc = tierCls(lv);
      h += '<option value="' + lv + '"' + (tc ? ' class="' + tc + '"' : "") + (lv === sel ? " selected" : "") + ">" + lv + "阶·" + esc(vt) + "</option>";
    }
    return h;
  }
  function lvlText(r) { return r.level ? (r.level + " 阶 " + (r.valueText || "")) : "空"; }
  function overloadName(key) {
    for (var i = 0; i < D.overload.length; i++) if (D.overload[i].key === key) return D.overload[i].name;
    return "";
  }
  /** 洗练面板左列的「当前装备」只读参照文本 */
  function curRefText(r) {
    if (!r || !r.level || !r.key) return "空";
    var vt = C.statValueText(D, r.key, r.level);
    return (overloadName(r.key) || "—") + " " + r.level + " 阶" + (vt ? " · " + vt : "");
  }
  /* 当前装备记录的保存状态（「未录入 / 未保存 / 已保存」） */
  var gearDirty = false;
  function gearFilled() {
    var any = false;
    C.SLOTS.forEach(function (s) {
      state.gear[s].before.forEach(function (r) { if (r.key && r.level) any = true; });
    });
    return any;
  }
  function renderGearState() {
    var el = $("gear-save-tag");
    if (!el) return;
    var txt, warn = false;
    if (!gearFilled()) txt = "未录入";
    else if (gearDirty) { txt = "未保存"; warn = true; }
    else txt = "已保存";
    el.textContent = txt;
    el.className = "tag" + (warn ? " warn" : "");
  }
  function renderGear() { renderGearCurrent(); renderGearTarget(); }
  /** 装备等级下拉（0 ~ 5；T9/T10 的 MaxLevel = 5，取自 EquipmentGradeTable） */
  function gearLvOptions(sel) {
    var s = Math.max(0, Math.min(GEAR_LV_MAX, Math.trunc(num(sel, GEAR_LV_MAX))));
    var h = "";
    for (var lv = 0; lv <= GEAR_LV_MAX; lv++) h += '<option value="' + lv + '"' + (lv === s ? " selected" : "") + ">" + lv + "</option>";
    return h;
  }
  /** 部位卡头部的「装备等级」控件（挂在 ① 的每张部位卡上） */
  function gearLvControl(slot, cur) {
    return '<span class="lv-wrap"><em>装备等级</em><select class="slot-lv" data-slot="'
      + slot + '" aria-label="' + SLOT_LABEL[slot] + '装备等级">' + gearLvOptions(cur) + "</select></span>";
  }
  /** 同一部位里「除第 idx 行以外」已被占用的词条类型（用于把类型下拉里的重复项置灰） */
  function beforeSiblingKeys(slot, idx) {
    var out = [];
    for (var j = 0; j < 3; j++) {
      if (j === idx) continue;
      var k = state.gear[slot].before[j] && state.gear[slot].before[j].key;
      if (k) out.push(k);
    }
    return out;
  }
  /* ① 当前装备：整块可编辑，是洗练的锚点记录（每部位 = 装备等级 + 3 条词条，词条类型同部位不重复） */
  function renderGearCurrent() {
    var html = "";
    C.SLOTS.forEach(function (slot) {
      html += '<article class="gear-card" data-grid="before" data-slot="' + slot + '"><h3>'
        + SLOT_LABEL[slot] + gearLvControl(slot, state.gear[slot].lv) + "</h3>";
      for (var i = 0; i < 3; i++) {
        var b = state.gear[slot].before[i];
        html += '<div class="opt-row" data-index="' + i + '"><div class="opt-idx" data-label>' + (i + 1) + "</div>"
          + '<div class="opt-side solo before">'
          + '<select class="ty" data-side="before" data-index="' + i + '" aria-label="当前装备词条类型">' + typeOptions(b.key, beforeSiblingKeys(slot, i)) + "</select>"
          + '<select class="lv ' + tierCls(b.level) + '" data-side="before" data-index="' + i + '" aria-label="当前装备阶数">' + levelOptions(b.key, b.level) + "</select>"
          + "</div></div>";
      }
      html += "</article>";
    });
    $("gear-current").innerHTML = html;
    bindGearSelects($("gear-current"));
  }
  /** ① 当前装备：某行类型变化后，重算同部位各行的类型下拉（刷新「已被占用」的置灰项） */
  function refreshBeforeTypes(slot) {
    var card = $("gear-current").querySelector('[data-slot="' + slot + '"]');
    if (!card) return;
    for (var i = 0; i < 3; i++) {
      var row = card.querySelectorAll(".opt-row")[i];
      if (!row) continue;
      var ty = row.querySelector('select.ty[data-side="before"]');
      if (!ty) continue;
      ty.innerHTML = typeOptions(state.gear[slot].before[i].key, beforeSiblingKeys(slot, i));
    }
  }
  /* ② 装备词条洗练：左=当前（只读参照） → 右=洗练目标（可编辑） */
  function renderGearTarget() {
    var html = "";
    C.SLOTS.forEach(function (slot) {
      html += '<article class="gear-card" data-grid="after" data-slot="' + slot + '"><h3>' + SLOT_LABEL[slot] + "</h3>";
      for (var i = 0; i < 3; i++) {
        var b = state.gear[slot].before[i], a = state.gear[slot].after[i];
        var ref = curRefText(b);
        html += '<div class="opt-row" data-index="' + i + '"><div class="opt-idx" data-label>' + (i + 1) + "</div>"
          + '<div class="opt-cmp">'
          + '<span class="cur-ref ' + tierCls(b.level) + (b.level ? "" : " empty") + '" title="当前装备：' + esc(ref) + '">' + esc(ref) + "</span>"
          + '<span class="arrow">→</span>'
          + '<div class="opt-side solo after">'
          + '<select class="ty" data-side="after" data-index="' + i + '" aria-label="洗练目标词条类型">' + typeOptions(a.key) + "</select>"
          + '<select class="lv ' + tierCls(a.level) + '" data-side="after" data-index="' + i + '" aria-label="洗练目标阶数">' + levelOptions(a.key, a.level) + "</select>"
          + "</div></div></div>";
      }
      html += '<div class="gear-foot"><span>内部战力 / 战力变化</span><b data-gear-delta>--</b></div></article>';
    });
    $("gear-target").innerHTML = html;
    bindGearSelects($("gear-target"));
  }
  function bindGearSelects(root) {
    root.querySelectorAll("select").forEach(function (el) { el.addEventListener("change", onGearChange); });
  }
  function onGearChange(e) {
    var card = e.target.closest(".gear-card");
    // 部位卡头部的「装备等级」：进 state.gear[slot].lv → 直接影响面板三围 → 战力
    if (e.target.classList.contains("slot-lv")) {
      var sl = (card && card.dataset.slot) || e.target.dataset.slot;
      state.gear[sl].lv = Math.max(0, Math.min(GEAR_LV_MAX, Math.trunc(num(e.target.value, 0))));
      gearDirty = true; renderGearState();
      collectLoadout();
      if (state.loadout.auto) derivePanel(); else { renderTiers(); compute(); }
      save(true);
      return;
    }
    var slot = card.dataset.slot;
    var side = e.target.dataset.side;
    var idx = Number(e.target.dataset.index);
    var row = card.querySelectorAll('.opt-row[data-index="' + idx + '"]')[0];
    var ty = row.querySelector('select.ty[data-side="' + side + '"]');
    var lv = row.querySelector('select.lv[data-side="' + side + '"]');
    // 类型变化 → 重算该行阶数下拉（文本带数值）；越界阶数自动收敛
    if (e.target.classList.contains("ty")) {
      lv.innerHTML = levelOptions(ty.value, Math.trunc(num(lv.value)));
    }
    if(side==='after')$('gear-target').dataset.slot=slot;const follow=side==='before'&&JSON.stringify(state.gear[slot].before[idx])===JSON.stringify(state.gear[slot].after[idx]);
    state.gear[slot][side][idx] = { key: ty.value, level: Math.max(0, Math.min(15, Math.trunc(num(lv.value)))) };
    // 阶数下拉本体也带上档位配色（T12~14 蓝字 / T15 黑底白字），与游戏内显示一致
    lv.className = "lv " + tierCls(state.gear[slot][side][idx].level);
    // 当前装备被改动 → 标记「未保存」；同步刷新洗练面板左列的参照文本；
    // 并重算同部位各行的类型下拉（把被占用的重复类型置灰 / 释放）
    if (side === "before") {
      if(follow){state.gear[slot].after[idx]=clone(state.gear[slot].before[idx]);renderGearTarget()}
      gearDirty = true; renderGearState(); syncTargetRef(slot, idx);
      if (e.target.classList.contains("ty")) refreshBeforeTypes(slot);
    }
    compute();
  }
  /** 只更新洗练面板某一行的「当前」参照文本，避免整块重绘打断编辑 */
  function syncTargetRef(slot, idx) {
    var card = $("gear-target").querySelector('[data-slot="' + slot + '"]');
    if (!card) return;
    var row = card.querySelectorAll('.opt-row[data-index="' + idx + '"]')[0];
    var ref = row && row.querySelector(".cur-ref");
    if (!ref) return;
    var b = state.gear[slot].before[idx], txt = curRefText(b);
    ref.textContent = txt;
    ref.title = "当前装备：" + txt;
    ref.className = "cur-ref " + tierCls(b.level) + (b.level ? "" : " empty");
  }

  /* ---------------- 计算与渲染 ---------------- */
  const names19={'优越代码伤害':'uy','攻击力':'gj','暴击伤害':'bs','防御力':'fy','蓄力伤害':'xl','蓄力时间':'xs','暴击率':'bj','命中率':'mz','最大装弹数':'dr'};
const cache19=new Map();
function routes19(model,rows,targets,paid=[]){
 const lines=rows.map(({key,level})=>({key:key||'',level:level||0}));
 const code=k=>names19[overloadName(k)];
 const before=lines.map((x,i)=>x.key?(paid[i]?'1':'0')+code(x.key)+x.level:'0wd0').join(',');
 const goal=targets.map(x=>code(x.key)+x.minTier).join(',');
 const id=before+'|'+goal;
 if(cache19.has(id))return cache19.get(id);
 const routes=[];
 const fresh=lines.every(x=>!x.key);
 try{
  const r=window.laplaceSolve19(before,goal,{ruleVersion:'global',p:1,preview:false});
  const steps=r.stoneOnlyPreUnlock.map(i=>'解锁第'+i+'栏');
  for(const a of r.stoneOnlyAction.split(',').filter(Boolean))steps.push(a==='xg'?'变更效果':a==='sz'?'重设数值':'锁第'+a.slice(1)+'栏');
  routes.push({ok:true,total:r.expected.stoneOnly,label:'动态策略',advice:steps.join(' → ')});
 }catch(e){console.warn('动态策略不可用',e.message)}
 if(!fresh&&!paid.some(Boolean))
 for(const [mode,label] of [['auto','先效果后数值'],['value','只重设数值'],['change','只变更效果']]){
  const r=R.plan(model,{lines,targets,mode,rule:'global'});
  if(!r.ok||!Number.isFinite(r.total))continue;
  const names=mode==='change'?r.total:r.nameStones;
  const values=mode==='value'?r.total:r.valueStones;
  const advice=[names>0?'变更效果 '+names.toFixed(1):'',values>0?'重设数值 '+values.toFixed(1):''].filter(Boolean).join(' → ');
  routes.push({...r,label,advice});
  if(!r.total)break;
 }
 if(cache19.size>=128)cache19.clear();
 cache19.set(id,routes);
 return routes;
}

function budget(res,pf){
 const rule='global',model=simModel();
 const parts=[],items=$('pieces');items.replaceChildren();
 let total=0,valid=true,any=false;
 $('planRule').value=rule;
 $('planRule').onchange=()=>{$('m-rule').value=$('planRule').value;$('m-rule').dispatchEvent(new Event('change'))};
 const line=r=>({stat:overloadName(r.key).replace('蓄力时间','蓄力速度')+'增加',tier:r.level});
 C.SLOTS.forEach(slot=>{
  const before=res.before.slots[slot].rows,after=res.after.slots[slot].rows;
  const goals=after.filter(r=>r.level&&r.key);
  const targets=goals.map(r=>({key:r.key,minTier:r.level}));
  const duplicate=new Set(targets.map(t=>t.key)).size!==targets.length;
  const options=targets.length&&!duplicate?routes19(model,before,targets):[];
  const plan=options[0];
  const ok=plan?.ok&&Number.isFinite(plan.total);
  if(targets.length){any=true;if(ok)total+=plan.total;else valid=false}
  const gain=C.calcBattlePower(D.config,pf,res.before.bp+res.after.slots[slot].bp-res.before.slots[slot].bp).value-res.beforePower.value;
  const b=document.createElement('button');b.dataset.slot=slot;b.setAttribute('aria-pressed',slot===$('gear-target').dataset.slot);
  b.innerHTML='<span>'+SLOT_LABEL[slot]+'</span><b>'+(!targets.length?'未设目标':duplicate?'词条重复':!ok?'检查目标':plan.total===0?'已达标':plan.total.toFixed(1)+' 颗')+'</b><small>战力 '+sfmt(gain)+'</small>';
  b.onclick=()=>{
   $('gear-target').dataset.slot=slot;studioRefresh()
  };
  b.dataset.plan=!targets.length?'选择目标词条和最低档位':!ok?'检查重复或无效目标':!plan.total?'当前装备已达标':plan.advice+' · '+plan.total.toFixed(1)+' 颗';b.dataset.routes=options.map(x=>x.label+' '+x.total.toFixed(1)+' 颗').join('　');
 items.append(b);
  parts.push({label:SLOT_LABEL[slot],lines:before.map(line),goals:goals.map(line)});
 });
 $('sumCost').textContent=!valid?'请检查目标':any?'期望 '+total.toFixed(1)+' 颗':'请设置目标';
 $('toRoll').disabled=!valid;
 $('toRoll').onclick=()=>{
  if(parent===window){location.href='../index.html#combat_power_beta';return}
  parent.postMessage({kind:'sendGear',name:$('char-search').value,parts,rule,delta:res.powerDelta},'*');
 };
 if(parent===window)$('toRoll').textContent='打开整合版';
}
  var studioRefresh;
window.addEventListener('load',()=>{
 const root=document.createElement('section');
 root.id='workbench';
 root.innerHTML=`<nav id="toolModes"><button id="powerMode">战力计算</button><button id="tryMode">模拟洗练</button></nav>
 <div id="trial" hidden>
 <div id="parts"></div>
 <div class="trialHead"><div><b id="trialTitle"></b><small>锁定保留词条，也可直接手动选择类型与档位。</small></div><select id="trialRule"><option value="global">更新后</option></select></div>
 <div class="powerStrip"><div>当前战力<b id="initialPower"></b></div><div>模拟战力<b id="trialPower"></b></div><div>战力变化<b id="trialDelta"></b></div></div>
 <div id="trialRows"></div>
 <div id="effectList"></div><div class="trialNote">1–11 阶普通　<b>12–14 阶蓝字</b>　<em>15 阶黑标</em></div>
 <div class="trialCost"><span id="totalSpent"></span><span id="nextCost"></span></div>
 <div class="trialActions"><button id="resetTrial">重置模拟</button><button id="changeStats">效果变更</button><button id="changeValues">重设数值</button><button id="applyTrial">送入战力对比 ›</button></div>
 <small>模拟不消耗游戏资源。手动调整免费，按模组计费，不抵扣自订密钥。送入对比仅更新目标装备。</small></div>`;
 document.querySelector('.charBar').after(root);
 let gear,slot='head',last='',spent=0,rounds=0,locks={},lockSpent=0;
 function reset(){
  if($('keep19'))$('keep19').hidden=true;gear=clone(flatGear('before'));lockSpent=spent=rounds=0;
  C.SLOTS.forEach(k=>{locks[k]=[false,false,false]});
 }
 function amount(){
  const n=locks[slot].filter(Boolean).length;
  return R.rerollCost(n);
 }
 function draw(){
  const rows=gear[slot],p=profile(),bp=g=>C.calcBattlePower(D.config,p,C.gearSummary(D,g).bp).value;
  const old=bp(flatGear('before')),now=bp(gear);
  $('trialTitle').textContent=state.char+' · '+SLOT_LABEL[slot];
  $('trialRule').value=state.sim.rule;
  $('initialPower').textContent=fmt(old);$('trialPower').textContent=fmt(now);$('trialDelta').textContent=sfmt(now-old);
  $('parts').innerHTML=C.SLOTS.map(k=>'<button data-id="'+k+'" aria-pressed="'+(slot===k)+'">'+SLOT_LABEL[k]+'</button>').join('');
  $('trialRows').innerHTML=rows.map((r,i)=>`<div class="socket" data-i="${i}"><span>0${i+1}</span><select aria-label="词条 ${i+1}" class="ty ${tierCls(r.level)}" ${locks[slot][i]?'disabled':''}>${typeOptions(r.key,rows.map(x=>x.key))}</select><select class="lv ${tierCls(r.level)}" aria-label="档位 ${i+1}" ${!r.key||locks[slot][i]?'disabled':''}>${levelOptions(r.key,r.level)}</select><button aria-pressed="${locks[slot][i]}" ${!r.key||(!locks[slot][i]&&locks[slot].filter(Boolean).length>=2)?'disabled':''}>${locks[slot][i]?'解锁':'锁定 +'+(2+locks[slot].filter(Boolean).length)}</button></div>`).join('');
  const totals=g=>{
   const result={};Object.values(g).flat().forEach(r=>{const item=D.overload.find(x=>x.key===r.key);if(item&&r.level)result[item.name]=(result[item.name]||0)+Math.abs(item.levels[r.level].value)});
   return result;
  };
  const a=totals(flatGear('before')),b=totals(gear);
  $('effectList').innerHTML=Array.from(new Set([...Object.keys(a),...Object.keys(b)])).filter(k=>(a[k]||0)!==(b[k]||0)).map(k=>'<span>'+k+' '+((a[k]||0)/100).toFixed(2)+'% → <b>'+((b[k]||0)/100).toFixed(2)+'%</b></span>').join('');
  $('totalSpent').textContent=rounds+' 次 · 累计 '+spent+' 颗';
  $('nextCost').textContent='下次 '+amount()+' 颗 · 解锁不退';
  $('changeStats').disabled=locks[slot].every(Boolean);
  $('changeValues').disabled=!rows.some((r,i)=>r.key&&!locks[slot][i]);
 }
 studioRefresh=()=>{
  const id=JSON.stringify([state.loadout.rid,flatGear('before')]);
  if(last!==id){
    last=id;reset();window.refresh20?.();window.clear21?.();
    if($('preset17')){$('preset17').value='';$('floor17').disabled=false;$('msg17').textContent=''}
  }
  if($('keep19')&&slot!==$('gear-target').dataset.slot)$('keep19').hidden=true;slot=$('gear-target').dataset.slot||slot;
  if(!$('trial').hidden)draw();
 };
 function mode(sim){
  document.body.classList.toggle('trying',sim);$('trial').hidden=!sim;
  $('powerMode').setAttribute('aria-pressed',!sim);$('tryMode').setAttribute('aria-pressed',sim);studioRefresh();
 }
 $('powerMode').onclick=()=>mode(false);$('tryMode').onclick=()=>mode(true);mode(false);
 $('parts').onclick=e=>{if(e.target.dataset.id){slot=e.target.dataset.id;draw()}};
 $('trialRule').onchange=()=>{$('planRule').value=$('trialRule').value;$('planRule').onchange()};
 $('trialRows').onchange=e=>{
  $('keep19').hidden=true;const i=+e.target.closest('.socket').dataset.i,r=gear[slot][i];
  if(e.target.classList.contains('ty')){r.key=e.target.value;r.level=r.key?10:0}
  else{r.level=+e.target.value;if(!r.level)r.key=''}
  draw();
 };
 $('trialRows').onclick=e=>{
  if(e.target.tagName!=='BUTTON')return;
  const i=+e.target.closest('.socket').dataset.i;
  $('keep19').hidden=true;if(!locks[slot][i]){
   const n=locks[slot].filter(Boolean).length,fee=R.lockUpCost(n,n+1);
   spent+=fee;lockSpent+=fee;
  }
  locks[slot][i]=!locks[slot][i];draw();
 };
 function roll(kind){
  const lines=gear[slot];
  if(lines.some((r,i)=>r.level===15&&!locks[slot][i])&&!confirm('未锁定的 15 阶词条可能丢失，继续模拟？'))return;

  const result=R.drawOnce(simModel(),{lines,locks:locks[slot],mode:kind,rule:state.sim.rule},Math.random);
  spent+=amount();rounds++;
  const first=!lines.some(x=>x.key);
  if(first)result.forEach(x=>{if(x.key)x.level=11});
  const prev=clone(lines),part=slot;gear[slot]=result;draw();if(first)return;
  const keep=$('keep19');keep.hidden=false;keep.onclick=()=>{gear[part]=prev;slot=part;keep.hidden=true;draw()};
 }
 $('changeStats').onclick=()=>roll('change');$('changeValues').onclick=()=>roll('value');
 $('resetTrial').onclick=()=>{reset();draw()};
function flow(){
 const q=s=>document.querySelector(s),nav=document.createElement('div');
 nav.id='flow';
 nav.innerHTML=`<nav id="steps17"><button>01　练度统计</button><button>02　词条方案</button><button>03　模拟洗练</button></nav>
 <section id="base17"></section>
 <section id="templates"><b>词条模板</b><select id="preset17"><option value="">选择模板</option><option value="攻击力">四件攻击</option><option value="优越代码伤害">四件优越</option><option value="最大装弹数">四件装弹</option><option value="pair">攻击 + 优越</option><option value="saved">我的四件模板</option></select>
 <select id="floor17" aria-label="最低档位">${Array.from({length:15},(_,i)=>'<option '+(i===9?'selected':'')+' value="'+(i+1)+'">'+(i+1)+' 阶</option>').join('')}</select><button id="use17">套用目标</button>
 <details><summary>管理模板</summary><button id="store17">保存当前目标</button><button id="share17">导出 JSON</button><label>导入 JSON<input type="file" accept=".json" id="file17"></label></details><small id="msg17" role="status"></small></section>
 <div id="goal17"></div>`;
 q('.charBar').before(nav);nav.querySelector('nav').after(q('.charBar'));

 const box=$('gear-current').closest('.panel');
 const report=q('.rail'),layout=q('.layout');
 $('desk-2').click();layout.firstElementChild.hidden=false;box.hidden=false;
 $('steps17').hidden=true;
 const showTrial=()=>window.try20?.();
 const showTarget=()=>$('budget').scrollIntoView({block:'start'});
 $('steps17').children[2].onclick=showTrial;
 $('steps17').children[1].onclick=showTarget;
 function update(){
  if(!hasPanel()){$('base17').textContent='请先填写练度并推导面板';return}
  const pf=profile(),bare=P.derive({...D,equipT10:{}},loadoutOf()),equipped=P.derive(D,loadoutOf());
  const power=(p,v)=>C.calcBattlePower(D.config,p,v).value;
  const curr=power(pf,C.gearSummary(D,flatGear('before')).bp),plain=power(pf,0);
  const ready=!bare.error&&!equipped.error&&['attack','hp','defense'].every((x,i)=>+pf[x]===equipped[['atk','hp','def'][i]]);
  const base=ready?power({...pf,attack:bare.atk,hp:bare.hp,defense:bare.def},0):null;
  $('base17').innerHTML=[['当前战力',fmt(curr)],['装备总加成',ready?sfmt(curr-base):'待推导'],['装备属性',ready?sfmt(plain-base):'待推导'],['词条加成',sfmt(curr-plain)]].map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')+(ready?'':'<small>请重新推导面板以核对装备属性。</small>');
  const targetPower=power(pf,C.gearSummary(D,flatGear('after')).bp);
  const selected=slot;
  for(const b of $('pieces').children){
   b.setAttribute('aria-pressed',b.dataset.slot===selected);
   if(b.dataset.slot===selected&&$('plan19')){
    $('plan19').textContent=b.dataset.plan;
    $('routes19').hidden=!b.dataset.routes;
    $('routes19').lastChild.textContent=b.dataset.routes;
   }
  }
  
  const goals=state.gear[slot].after.filter(x=>x.key&&x.level),current=gear[slot];
  const ok=x=>current.some(y=>x.key===y.key&&y.level>=x.level);
  let need=goals.filter(x=>!ok(x));
  const missing=need.some(x=>!current.some(y=>y.key===x.key));
  const advice=goals.length&&new Set(goals.map(x=>x.key)).size===goals.length&&need.length?routes19(simModel(),current,goals.map(x=>({key:x.key,minTier:x.level})),locks[slot])[0]:null;
  let remaining=0,planned=false;
  for(const k of C.SLOTS){
   const targets=state.gear[k].after.filter(x=>x.key&&x.level).map(x=>({key:x.key,minTier:x.level}));
   if(!targets.length)continue;
   planned=true;
   if(new Set(targets.map(t=>t.key)).size!==targets.length){remaining=NaN;break}
   if(targets.every(t=>gear[k].some(r=>r.key===t.key&&r.level>=t.minTier)))continue;
   remaining+=routes19(simModel(),gear[k],targets,locks[k])[0]?.total??NaN;
  }
  const estimate=planned&&Number.isFinite(remaining)?' · 预计还需 '+remaining.toFixed(1)+' 颗 · 合计约 '+(spent+remaining).toFixed(1)+' 颗':'';
  const ledger='试洗已用 '+spent+' 颗（锁定 '+lockSpent+'，重洗 '+(spent-lockSpent)+'）'+estimate;
  $('stoneLedger').textContent=ledger;
  const action=advice?advice.advice+' · 本件剩余期望 '+advice.total.toFixed(1)+' 颗':!goals.length?'可直接模拟，或先套用模板':new Set(goals.map(x=>x.key)).size!==goals.length?'目标重复，请返回修改':!need.length?'本部位已达标':missing?'保留已获得的目标类型，再变更效果':'锁定达标项，再重设数值';
  $('goal17').innerHTML='<b>'+SLOT_LABEL[slot]+'目标</b> '+goals.map(x=>'<span class="'+(ok(x)?'done':'')+'">'+(ok(x)?'✓ ':'')+esc(overloadName(x.key))+' ≥ '+x.level+'阶</span>').join('')+'<small>'+action+' · 四件目标 '+fmt(targetPower)+'<br>'+ledger+'</small>';
 }
 const old=studioRefresh;studioRefresh=()=>{old();update()};
 const initialDraw=draw;draw=()=>{initialDraw();update();window.sync20?.()};
 function snapshot(){return C.SLOTS.map(s=>state.gear[s].after.map(r=>[r.key||'',r.level||0]))}
 const storage='laplace.gear.template.v1';
 function validate20(data){
  if(!Array.isArray(data)||data.length!==4||data.some(rows=>!Array.isArray(rows)||rows.length!==3||rows.some(r=>!Array.isArray(r)||r.length!==2||!(r[0]===''&&r[1]===0||D.overload.some(g=>g.key===r[0])&&Number.isInteger(r[1])&&r[1]>=1&&r[1]<=15))||new Set(rows.filter(r=>r[0]).map(r=>r[0])).size!==rows.filter(r=>r[0]).length))throw Error();
 }
 function apply(data){validate20(data);
  C.SLOTS.forEach((s,i)=>state.gear[s].after=data[i].map(([key,level])=>({key,level})));
  renderAll();save(true);$('msg17').textContent='已更新目标，当前装备未变。';
 }
window.mount20=()=>{
 const add=(tag,id,html)=>{const el=document.createElement(tag);el.id=id;el.innerHTML=html;return el};
 const bar=q('.charBar'),toolbar=q('.toolbar'),left=q('.layout>.panel'),current=$('gear-current').closest('.panel'),rail=q('.rail');
 const old=$('templates');old.hidden=true;
 const host=add('section','box20','<header><b>词条模板</b><button id="new20">从目标新建</button></header><div id="pick20"><select aria-label="选择词条模板" id="select20"></select><select id="grade20" aria-label="模板最低档位">'+$('floor17').innerHTML+'</select></div><div id="cards20"></div><div id="preview20"></div><footer><button id="edit20">编辑模板</button><label>导入<input type="file" accept=".json" id="import20" hidden></label><button id="export20">导出</button><button id="load20">载入目标</button></footer><small role="status" id="notice20"></small>');
 const pop=add('dialog','pop20','<button id="close20" aria-label="关闭">×</button>');
 const edit=add('dialog','editor20','<header>编辑词条模板<button id="cancel20">取消</button></header><label>模板名称 <input id="name20" maxlength="28"></label><div id="rows20"></div><footer><small role="status" id="warn20"></small><button id="save20">保存模板</button></footer>');
 const open=add('button','open20','选择词条模板');
 document.body.append(pop,edit,host);
 current.querySelector('.gear-ops').append(open);
 const sel=$('select20'),grade=$('grade20'),note=$('notice20'),key='laplace.templates.v20';
 let saved=[],draft,working,editing,mode;
 try{saved=JSON.parse(localStorage.getItem(key)||'[]');const prev=JSON.parse(localStorage.getItem(storage)||'null');if(prev&&!saved.length){validate20(prev);saved.push({name:'我的四件模板',rows:prev})}}catch{saved=[]}
 const presets=[['pair','攻击 + 优越'],['攻击力','四件攻击'],['优越代码伤害','四件优越'],['最大装弹数','四件装弹']];
 function list(){
  sel.replaceChildren(...presets.map(([v,n])=>new Option(n,v)),...saved.map((x,i)=>new Option(x.name,'m'+i)));
  $('cards20').replaceChildren(...[...sel.options].map(o=>{
   const b=document.createElement('button');b.textContent=o.text;b.dataset.v=o.value;
   b.onclick=()=>{sel.value=o.value;preview()};return b;
  }));
 }
 function builtin(val){
    const names=val==='pair'?['攻击力','优越代码伤害']:[val];
   const data=C.SLOTS.map(k=>{
    const rows=state.gear[k].before.map(x=>[x.key,x.level]);
    for(const name of names){
     const key=D.overload.find(g=>g.name===name).key;
     let i=rows.findIndex(r=>r[0]===key);
     if(i<0)i=rows.findIndex(r=>!r[0]);
     if(i<0)i=rows.map((r,j)=>j).filter(j=>!names.includes(overloadName(rows[j][0]))).sort((a,b)=>rows[a][1]-rows[b][1])[0];
     rows[i]=[key,Math.max(+ $('grade20').value,rows[i][0]===key?rows[i][1]:0)];
    }
    return rows;
   });

 return data;
 }
 function preview(){
  const custom=sel.value.startsWith('m');grade.disabled=custom;
  draft=custom?clone(saved[+sel.value.slice(1)].rows):builtin(sel.value);
  for(const b of $('cards20').children)b.setAttribute('aria-pressed',b.dataset.v===sel.value);
  const before=snapshot();let changes=0;
  const lines=draft.map((rows,i)=>{
   const diff=JSON.stringify(rows)!==JSON.stringify(before[i]);if(diff)changes++;
   return '<div><b>'+SLOT_LABEL[C.SLOTS[i]]+'</b>'+rows.filter(x=>x[0]).map(([k,l])=>'<span>'+esc(overloadName(k))+' '+l+'阶</span>').join('')+(!rows.some(r=>r[0])?'无词条':'')+'</div>';
  });
  $('preview20').innerHTML=lines.join('');
  note.textContent=changes?'预览中 · 将修改 '+changes+' 件目标，当前装备保留':'与当前目标一致';
  $('load20').disabled=!changes;
 }
 sel.onchange=grade.onchange=preview;
 window.refresh20=preview;
 $('load20').onclick=()=>{
  apply(draft);preview();note.textContent='已载入「'+sel.selectedOptions[0].text+'」 · 当前装备未变';
  if(pop.open)pop.close();open.textContent='词条模板';sync20();$('message21').textContent='已载入 · '+sel.selectedOptions[0].text;
 };
 function render(){
  $('rows20').innerHTML=working.map((rows,i)=>'<section><b>'+SLOT_LABEL[C.SLOTS[i]]+'</b>'+rows.map(([k,l],j)=>'<div data-i="'+i+'" data-j="'+j+'"><select aria-label="词条">'+typeOptions(k,rows.map(x=>x[0]))+'</select><select aria-label="阶数">'+levelOptions(k,l)+'</select></div>').join('')+'</section>').join('');
 }
 $('rows20').onchange=e=>{
  const row=e.target.parentNode,r=working[row.dataset.i][row.dataset.j];
  if(e.target===row.firstChild){r[0]=e.target.value;r[1]=r[0]?r[1]||10:0}
  else{r[1]=+e.target.value;if(!r[1])r[0]=''}
  render();
 };
 function editor(data,name,index=-1){
  editing=index;working=clone(data);
  edit.querySelector('header').firstChild.textContent=index===-2?'编辑四件目标':'编辑词条模板';
  edit.querySelector('label').hidden=index===-2;
$('name20').value=name;$('warn20').textContent='保存后可预览，载入后才改变目标。';
  $('save20').textContent=index<0?'保存新模板':'保存修改';if(index===-2){$('save20').textContent='同步目标并重算';$('warn20').textContent='更新战力预览与洗练方案，保留试洗结果。'}
  render();edit.showModal()
 }
 $('edit20').onclick=()=>editor(draft,sel.selectedOptions[0].text+(grade.disabled?'':' · '+grade.value+'阶'),grade.disabled?+sel.value.slice(1):-1);
 $('new20').onclick=()=>editor(snapshot(),'');
 $('cancel20').onclick=()=>edit.close();
 $('save20').onclick=()=>{
  if(editing===-2){try{validate20(working)}catch{return $('warn20').textContent='请检查重复词条'} apply(working);edit.close();preview();return}
  const name=$('name20').value.trim();
  if(!name||saved.some((x,i)=>i!==editing&&x.name===name))return $('warn20').textContent='请填写不重复的模板名称';
  try{validate20(working)}catch{return $('warn20').textContent='同一件装备的词条不能重复'}
  const next=saved.slice(),index=editing<0?saved.length:editing;next[index]={name,rows:working};
  try{localStorage.setItem(key,JSON.stringify(next))}catch{return $('warn20').textContent='本机存储不可用'}
  saved=next;list();sel.value='m'+index;preview();edit.close();$('message21').textContent='已保存模板 · '+name;$('toast21').textContent='已保存模板 · '+name;note.textContent='「'+name+'」已保存 · 尚未载入';
 };
 $('import20').onchange=async e=>{
  try{const data=JSON.parse(await e.target.files[0].text());validate20(data);editor(data,e.target.files[0].name.replace(/\.json$/i,'').slice(0,28))}
  catch{note.textContent='模板格式错误，原目标保留'}e.target.value='';
 };
 $('export20').onclick=()=>{const a=document.createElement('a');a.download=sel.selectedOptions[0].text+'.json';a.href='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(draft));a.click()};
 $('close20').onclick=()=>pop.close();
 function show(){preview();if(mode==='C')pop.showModal();else host.scrollIntoView({block:'center'})}
 open.onclick=$('choose19').onclick=show;
 $('gear-target').addEventListener('change',()=>{preview();$('message21').textContent='';save(true)});
 $('btn-copy-before').addEventListener('click',preview);
 document.body.dataset.v=mode='C';
 toolbar.querySelector('.toolbar-actions').before(bar);
 const target=$('gear-target'),pane=target.closest('.panel');
 const heading=pane.querySelector('.panel-head');
 heading.querySelector('h2').textContent='② 装备词条洗练';
 current.querySelector('h2').firstChild.textContent='① 当前装备';
 const msg=add('div','message21','');msg.role='status';
 const actions=pane.querySelector('.gear-ops');
 const saveGoal=add('button','saveGoal21','保存目标为模板');
 const launch=add('button','launch21','按目标模拟洗练 ›');
 actions.append(open,saveGoal,launch);actions.after(msg);
 open.textContent='词条模板';pop.append(host);
 list();preview();
 q('.gear-tip').textContent='灰色为当前词条。编辑目标后，战力和洗练预算同步更新。';
 $('budget').append($('plan19'),$('routes19'));
 $('start17').textContent='模拟洗练 ›';
 const sheet=add('dialog','sheet20','<header><b>模拟洗练</b><span id="who21"></span><button id="exit21">返回编辑</button></header><section id="test20"></section>');
 document.body.append(sheet);
 const trial=$('trial'),test=$('test20');
 test.append($('workbench'));$('sim19').hidden=true;
 const tools=add('div','tools21','<button id="modify21">编辑目标</button><button id="load21">载入模板</button><button id="store21">保存目标模板</button>');
 $('parts').after(tools);
 const foot=add('div','foot21','<button id="storeResult21">保存试洗模板</button><select id="range21" aria-label="同步范围"><option value="one">仅本件</option><option value="all">全部四件</option></select>');
 const copy=$('applyTrial');trial.append(foot);foot.append(copy);
 copy.textContent='回填战力对比';
 const toast=add('div','toast21','');toast.role='status';trial.append(toast);
 const result=()=>C.SLOTS.map(k=>gear[k].map(x=>[x.key||'',x.level||0]));
 const bp=g=>C.calcBattlePower(D.config,profile(),C.gearSummary(D,g).bp).value;
 const rowsDifferent=(a,b)=>a.some((r,i)=>r.key!==b[i].key||r.level!==b[i].level);
 const scope=()=> $('range21').value==='all'?C.SLOTS:[slot];
 let previous=null;
 const undo=add('button','undo21','撤销回填');undo.hidden=true;actions.after(undo);
 const invalidate=()=>{previous=null;undo.hidden=true;msg.textContent=''};
 window.clear21=invalidate;
 for(const el of [target,$('btn-copy-before'),$('load20')])el.addEventListener(el===target?'change':'click',invalidate);
 function sync20(){
  const name=SLOT_LABEL[slot];
  $('who21').textContent=$('char-search').value+' / '+name;
  $('range21').options[0].text='仅'+name;
  copy.disabled=!scope().some(k=>rowsDifferent(gear[k],state.gear[k].after))||!scope().some(k=>rowsDifferent(gear[k],state.gear[k].before));
  $('storeResult21').disabled=!C.SLOTS.some(k=>gear[k].some(r=>r.key));
  for(const [i,row] of [...$('trialRows').children].entries()){
   const r=gear[slot][i],g=state.gear[slot].after.find(x=>x.key===r.key&&x.key);
   let out=row.querySelector('output');
   if(!out){out=document.createElement('output');row.lastElementChild.before(out)}
   out.className=tierCls(r.level);
   const status=g?(r.level>=g.level?'已达标':'差 '+(g.level-r.level)+' 阶'):'';
   out.innerHTML='<b>'+esc(r.key?curRefText(r):'空词条')+'</b>'+(status?'<em>'+status+'</em>':'');
  }
  for(const card of target.children){
   const k=card.dataset.slot;
   card.classList.toggle('selected21',slot===k);
   let b=card.querySelector('.try21');
   if(!b){
    b=document.createElement('button');b.className='try21';card.querySelector('h3').append(b);
    b.onclick=()=>begin(k);
   }
   const cost=$('pieces').querySelector('[data-slot="'+k+'"] b');
   b.textContent=(cost?cost.textContent+'　':'')+'试洗 ›';
  }
  const compare=flatGear('after');
  for(const k of scope())compare[k]=gear[k];
  const price=bp(compare);
  toast.textContent=copy.disabled?'试洗不会修改当前装备或目标。':'回填后目标战力 '+fmt(price)+'（'+sfmt(price-bp(flatGear('after')))+'）';
 }
 window.sync20=sync20;
 function begin(k){
  if(!hasPanel()){msg.textContent='请先填写练度并推导面板';return}
  if(C.SLOTS.some(s=>state.gear[s].before.some(r=>r.key&&!r.level))){msg.textContent='当前装备有词条未选阶数，请先补全。';msg.scrollIntoView({block:'center'});return}
  target.dataset.slot=k;studioRefresh();
  $('range21').value='one';sync20();sheet.showModal();sheet.scrollTop=0;
 }
 window.try20=launch.onclick=$('start17').onclick=()=>begin(slot);
 $('range21').onchange=sync20;
 $('exit21').onclick=()=>sheet.close();
 $('modify21').onclick=()=>editor(snapshot(),'',-2);
 $('load21').onclick=show;
 saveGoal.onclick=$('store21').onclick=()=>editor(snapshot(),$('char-search').value+' · 目标');
 $('storeResult21').onclick=()=>editor(result(),$('char-search').value+' · 试洗');
 $('resetTrial').textContent='重置四件';
 $('resetTrial').onclick=()=>{if(spent&&!confirm('清空四件试洗记录和累计消耗？目标和当前装备保留。'))return;reset();draw()};
 copy.onclick=()=>{
  const keys=scope(),label=keys.length===4?'四件':SLOT_LABEL[slot];
  if(!confirm('把'+label+'试洗结果写入战力对比？仅替换对应目标，当前装备保持不变。'))return;
  previous=snapshot();const next=snapshot(),rolled=result();
  C.SLOTS.forEach((k,i)=>{if(keys.includes(k))next[i]=rolled[i]});
  apply(next);sheet.close();preview();undo.hidden=false;
  msg.textContent='已回填'+label+' · 目标战力 '+fmt(bp(flatGear('after')))+' · 当前装备未变';
  pane.scrollIntoView({block:'start'});
 };
 undo.onclick=()=>{if(previous)apply(previous);invalidate();preview();msg.textContent='已恢复回填前目标'};
 $('btn-copy-before').addEventListener('click',e=>{if(!confirm('将四件目标重置为当前装备？'))e.stopImmediatePropagation()},true);
 $('commit19').querySelector('summary').textContent='已在游戏中完成洗练？更新装备记录';
 $('save20').addEventListener('click',()=>{if(editing===-2&&!edit.open)invalidate()});
 sync20();
 document.addEventListener('click',e=>{if(!$('filter18').contains(e.target))$('filter18').open=false});
};

 $('parts').after($('goal17'));
 $('toRoll').textContent='高级分析';

 const start=document.createElement('button');start.id='start17';start.textContent='模拟洗练 ›';start.onclick=showTrial;$('toRoll').after(start);
 const sim=document.createElement('details');sim.id='sim19';sim.innerHTML='<summary>模拟洗练</summary>';report.prepend(sim);sim.append(root);
 $('trial').hidden=false;
 $('gear-target').dataset.slot=slot;
 $('parts').onclick=e=>{if(e.target.dataset.id){$('keep19').hidden=true;slot=e.target.dataset.id;$('gear-target').dataset.slot=slot;draw()}};
 studioRefresh();
}

 flow(); setupFiles();compact();mount20();
 addEventListener('message',e=>{if(e.source===parent&&e.data==='startTrial')$('steps17').children[2].click()});
 if(parent!==window)parent.postMessage('studioReady','*');
});
function compact(){
 const q=s=>document.querySelector(s),make=(tag,html)=>{const e=document.createElement(tag);e.innerHTML=html;return e};
 const dlg=q('.importDialog'),tabs=make('nav','<button>国服 · 阿卡</button><button>国际服 · Blablalink</button><button>本地备份</button>');
 tabs.id='sources18';q('.importHead').after(tabs);
 q('.importHead b').textContent='练度与存档';q('.importBtn').textContent='导入与备份';
 const backup=make('section','<b>本机存档</b><div></div><b>练度备份 · JSON</b><div></div><hr>');
 backup.id='backups18';dlg.append(backup);
 for(const id of ['btn-save','btn-load'])backup.children[1].append($(id));
 for(const id of ['btn-import','btn-export'])backup.children[3].append($(id));
 backup.append($('btn-reset'));q('.toolbar-actions .manage')?.remove();
 const panes=[$('sync-box'),$('bla'),backup];
 [...tabs.children].forEach((b,i)=>b.onclick=()=>panes.forEach((p,j)=>{p.hidden=i!==j;tabs.children[j].setAttribute('aria-pressed',i===j)}));tabs.children[0].click();
 $('bla').querySelector('b').textContent='国际服角色详情';
 const char=q('.charBar'),filters=make('details','<summary>筛选</summary>');filters.id='filter18';filters.append($('char-scope'),$('char-meta'));char.append(filters);
 const more=make('details','<summary>面板明细与推导选项</summary>');more.id='more18';
 q('.derive-row').before(more);more.append(q('.derive-row'),$('derive-note'),$('derived-box'));
 const rail=q('.rail'),center=q('.center');
 const report=make('section','<h2>基础战力</h2>');report.id='result19';
 center.firstElementChild.after(report);report.append($('base17'));
 const compare=q('.scoreboard'),template=$('templates');
 const pane=$('gear-target').closest('.panel');
 pane.querySelector('h2').textContent='词条预览与编辑';
 pane.querySelector('.panel-head').after(compare,template,$('budget'));
 const keep=make('button','保留上次结果（不退模组）');keep.id='keep19';keep.hidden=true;
 const apply=$('applyTrial');q('.trialActions').after(keep,apply);apply.textContent='将四件试洗结果设为目标';
 const shortcut=make('button','套用模板');shortcut.id='choose19';$('parts').before(shortcut);
 const dock=()=>{$('budget').before(template);shortcut.textContent='套用模板'};
 shortcut.onclick=()=>{if(template.parentElement===$('trial'))return dock();shortcut.after(template);shortcut.textContent='收起模板'};
 $('sim19').ontoggle=()=>{if(!$('sim19').open)dock()};
 const wide=matchMedia('(min-width:1240px)');
 currentCard();
 function currentCard(){
  const gear=$('gear-current').closest('.panel');
  gear.querySelector('.gear-ops').after($('base17'));
  report.remove();pane.classList.add('edit21');
  const align=()=>{if(wide.matches)rail.prepend(compare,$('budget'));else{pane.querySelector('.panel-head').after(compare);pane.append($('budget'))}};
  wide.onchange=align;align();
 }
 const tiers=$('tier-list'),preview=make('details','<summary>同步器档位预览</summary>');preview.id='tiers19';
 tiers.previousElementSibling.replaceWith(preview);preview.append(tiers);
 const detail=make('details','<summary>部位归因与战力明细</summary>');detail.id='break19';
 rail.append(detail);detail.append(rail.querySelector('.panel'));
 const target=$('gear-target');target.dataset.slot='head';
 const plan=make('div','');plan.id='plan19';const routes=make('details','<summary>查看策略期望</summary><div></div>');routes.id='routes19';target.before(plan,routes);
 const t=$('templates'),tools=t.querySelector('details');
 tools.querySelector('summary').textContent='保存 / 导入';
 $('store17').textContent='保存四件目标';$('share17').textContent='导出模板';
 const file=$('file17');file.parentElement.firstChild.textContent='导入模板';file.hidden=true;
 $('preset17').options[0].text='套用词条模板';
 $('preset17').addEventListener('change',()=>{if($('preset17').value)$('use17').click()});
 $('floor17').onchange=()=>{if($('preset17').value)$('use17').click()};
 file.addEventListener('change',()=>{tools.open=false;$('preset17').value='';$('floor17').disabled=false});
 target.addEventListener('change',()=>{$('preset17').value='';$('floor17').disabled=false;$('msg17').textContent='自定义方案'});
 $('budget').querySelector(':scope > small').textContent='动态策略 · 空装首洗按 11 阶，不抵扣密钥。';
 $('budget').querySelector('details').hidden=true;
 q('.gear-tip').textContent='灰色为当前词条。修改目标即可预览战力与消耗。';
 $('btn-copy-before').textContent='按当前装备重填四件';
 const commit=make('details','<summary>更新装备记录</summary>');commit.id='commit19';target.after(commit);commit.append($('btn-commit-after'));
 $('btn-commit-after').textContent='用四件目标覆盖当前装备';
 $('start17').textContent='试洗此部位 ›';
 q('.scoreboard .kv:nth-child(2) span').textContent='目标战力';
 studioRefresh();
}

function setupFiles(){
 const codes={"cn":{"1007":40,"1010":100,"1012":282,"1013":300,"1014":301,"1015":302,"1016":303,"1017":304,"1018":305,"1019":290,"1020":111,"1021":281,"1022":112,"1023":308,"1024":307,"1025":306,"3003":20,"3004":240,"3006":161,"3007":60,"3008":61,"3009":120,"3010":291,"3011":193,"3012":802,"3013":822,"3014":833,"3016":852,"3018":862,"3019":872,"5001":102,"5002":140,"5003":210,"5004":191,"5005":90,"5006":160,"5008":270,"5009":271,"5010":142,"5011":82,"5012":220,"5013":231,"5014":150,"5015":22,"5016":30,"5017":32,"5018":70,"5019":71,"5022":91,"5023":92,"5024":101,"5025":110,"5026":130,"5027":131,"5028":141,"5029":171,"5030":172,"5031":180,"5032":181,"5033":190,"5034":200,"5035":201,"5036":202,"5037":212,"5038":241,"5039":242,"5040":221,"5041":222,"5042":230,"5043":232,"5044":260,"5045":280,"5046":310,"5048":321,"5049":272,"5050":311,"5051":312,"5053":361,"5054":381,"5055":400,"5056":261,"5059":401,"5061":233,"5063":351,"5064":132,"5065":330,"5066":352,"5068":380,"5069":392,"5070":432,"5071":14,"5074":430,"5075":431,"5077":391,"5078":402,"5079":350,"5081":192,"5082":33,"5085":121,"5087":203,"5088":390,"5089":800,"5090":801,"5092":382,"5094":810,"5095":811,"5096":812,"5097":15,"5098":353,"5099":450,"5100":451,"5101":470,"5102":224,"5103":194,"5104":62,"5105":225,"5106":313,"5107":500,"5108":820,"5109":821,"5110":43,"5111":550,"5112":501,"5113":314,"5114":195,"5115":551,"5116":283,"5117":284,"5118":830,"5119":831,"5120":832,"5121":403,"5122":580,"5123":226,"5124":511,"5125":514,"5126":411,"5127":183,"5128":182,"5129":16,"5130":354,"5131":355,"5135":520,"5136":521,"5137":513,"5138":162,"5139":590,"5142":850,"5143":851,"5145":234,"5146":502,"5147":93,"5148":94,"5149":95,"5150":143,"5151":315,"5155":223,"5156":262,"5157":331,"5158":74,"5159":75,"5160":73,"5164":860,"5165":861,"5168":620,"5179":870,"5180":871,"5300":8004,"5301":8005},"intl":{"1007":40,"1010":100,"1012":282,"1013":300,"1014":301,"1015":302,"1016":303,"1017":304,"1018":305,"1019":290,"1020":111,"1021":281,"1022":112,"1023":308,"1024":307,"1025":306,"3001":10,"3002":11,"3003":20,"3004":240,"3005":12,"3006":161,"3007":60,"3008":61,"3009":120,"3010":291,"3011":193,"3012":802,"3013":822,"3014":833,"3015":836,"3016":852,"3017":842,"3018":862,"3019":872,"5001":102,"5002":140,"5003":210,"5004":191,"5005":90,"5006":160,"5007":170,"5008":270,"5009":271,"5010":142,"5011":82,"5012":220,"5013":231,"5014":150,"5015":22,"5016":30,"5017":32,"5018":70,"5019":71,"5020":72,"5021":80,"5022":91,"5023":92,"5024":101,"5025":110,"5026":130,"5027":131,"5028":141,"5029":171,"5030":172,"5031":180,"5032":181,"5033":190,"5034":200,"5035":201,"5036":202,"5037":212,"5038":241,"5039":242,"5040":221,"5041":222,"5042":230,"5043":232,"5044":260,"5045":280,"5046":310,"5048":321,"5049":272,"5050":311,"5051":312,"5053":361,"5054":381,"5055":400,"5056":261,"5059":401,"5061":233,"5063":351,"5064":132,"5065":330,"5066":352,"5068":380,"5069":392,"5070":432,"5071":14,"5074":430,"5075":431,"5077":391,"5078":402,"5079":350,"5081":192,"5082":33,"5085":121,"5087":203,"5088":390,"5089":800,"5090":801,"5092":382,"5094":810,"5095":811,"5096":812,"5097":15,"5098":353,"5099":450,"5100":451,"5101":470,"5102":224,"5103":194,"5104":62,"5105":225,"5106":313,"5107":500,"5108":820,"5109":821,"5110":43,"5111":550,"5112":501,"5113":314,"5114":195,"5115":551,"5116":283,"5117":284,"5118":830,"5119":831,"5120":832,"5121":403,"5122":580,"5123":226,"5124":511,"5125":514,"5126":411,"5127":183,"5128":182,"5129":16,"5130":354,"5131":355,"5132":834,"5133":835,"5134":412,"5135":520,"5136":521,"5137":513,"5138":162,"5139":590,"5140":581,"5141":41,"5142":850,"5143":851,"5144":532,"5145":234,"5146":502,"5147":93,"5148":94,"5149":95,"5150":143,"5151":315,"5152":840,"5153":841,"5154":23,"5155":223,"5156":262,"5157":331,"5158":74,"5159":75,"5160":73,"5161":471,"5162":582,"5163":316,"5164":860,"5165":861,"5166":113,"5167":583,"5168":620,"5169":17,"5170":18,"5171":441,"5172":600,"5173":601,"5174":570,"5175":515,"5176":322,"5177":103,"5178":105,"5179":870,"5180":871}};
 const form=document.createElement('section');form.id='bla';
 form.innerHTML='<b>Blablalink</b> <select id="blaServer" aria-label="练度来源"><option value="intl">国际服</option></select><p>选择角色详情 JSON（character_details）。仅读取本地文件，未提供的研究与角色字段沿用原值。</p><input id="blaFile" type="file" accept=".json"><p id="blaInfo" role="status"></p><button id="blaApply" disabled>确认导入</button>';
 document.querySelector('.importDialog').append(form);
 const effects=new Map();
 D.overload.forEach(g=>Object.entries(g.levels).forEach(([n,v])=>effects.set(String(v.seId),{key:g.key,level:+n})));
 let list=[];
 $('blaServer').onchange=()=>{list=[];$('blaFile').value='';$('blaApply').disabled=true;$('blaInfo').textContent=''};
 $('blaFile').onchange=async e=>{
  const file=e.target.files[0],source=$('blaServer').value;list=[];$('blaApply').disabled=true;
  if(!file)return;
  try{
   const obj=JSON.parse(await file.text()),rows=obj.data?.character_details??obj.character_details??obj;
   if(file!==e.target.files[0]||source!==$('blaServer').value)return;
   if(!Array.isArray(rows))throw Error();
   const bad=[];
   for(const x of rows){
    const rid=codes.intl[x.name_code],ch=D.roster.find(r=>r.rid===rid);
    if(!ch||list.some(y=>y.rid===rid)){bad.push(x.name_code??'缺少编号');continue}
    const gear={},patch={},skills={};let error=false;
    const bt=P.limits(D,rid).find(b=>b.grade===x.grade&&b.core===x.core);
    if(bt)patch.bt=bt.breakthrough;
    for(const [dest,key] of [['attr','attractive_lv'],['cubeLv','harmony_cube_lv']])if(Number.isInteger(x[key])&&x[key]>=0)patch[dest]=x[key];
    for(const [dest,key] of [['s1','skill1_lv'],['s2','skill2_lv'],['burst','ulti_skill_lv']])if(Number.isInteger(x[key])&&x[key]>=1&&x[key]<=10)skills[dest]=x[key];
    const item=String(x.favorite_item_tid||'');
    if(item.startsWith('2')||item.startsWith('1')&&/[12]$/.test(item)){
     patch.coll=item.startsWith('2')?'SSR':item.endsWith('2')?'SR':'R';
     if(Number.isInteger(x.favorite_item_lv))patch.collLv=x.favorite_item_lv;
    }
    ['head','torso','arm','leg'].forEach((k,i)=>{
     const lv=x[k+'_equip_lv'],ids=[1,2,3].map(n=>x[k+'_equip_option'+n+'_id']);
     if(lv==null&&ids.every(v=>v==null))return;
     const g=gear[C.SLOTS[i]]={};
     if(Number.isInteger(lv)&&lv>=0&&lv<=5)g.lv=lv;
     if(ids.some(v=>v!=null)){
      g.before=ids.map(v=>{if(v==null||Number(v)===0)return clone(EMPTY);const r=effects.get(String(v));if(!r)error=true;return r});
     }
    });
    if(error||!Object.keys(gear).length&&!Object.keys(patch).length&&!Object.keys(skills).length&&!(x.lv>0)){bad.push(x.name_code);continue}
    list.push({rid,name:ch.name,patch,skills,gear,level:x.lv});
   }
   $('blaInfo').textContent='可导入 '+list.length+' 名 · '+list.slice(0,4).map(x=>x.name).join('、')+'。将更新同名角色练度和当前装备，最高角色等级用作同步器参考。'+(bad.length?'跳过 '+bad.length+' 名（角色或效果未匹配） '+bad.slice(0,10).join('、'):'');
   $('blaApply').disabled=!list.length;
  }catch{list=[];$('blaInfo').textContent='无法读取，请检查角色详情 JSON。'}
 };
 $('blaApply').onclick=()=>{
  if(!list.length)return;
  rememberChar(state.loadout.rid);
  let lv=0;
  for(const x of list){
   const rec=state.byChar[x.rid]??={};
   Object.assign(rec,x.patch);rec.skills={...rec.skills,...x.skills};
   const gear=normalizeGear(rec.gear||state.gearByChar[x.rid]);
   for(const [k,g] of Object.entries(x.gear))Object.assign(gear[k],g);
   rec.gear=state.gearByChar[x.rid]=normalizeGear(gear);
   if(Number.isInteger(x.level)&&x.level>0&&x.level<=1400)lv=Math.max(lv,x.level);
  }
  const ch=list.find(x=>x.rid===state.loadout.rid)||list[0];
  state.char=ch.name;state.loadout.rid=ch.rid;recallChar(ch.rid);
  if(lv)state.loadout.level=lv;
  renderAll();setMode('loadout');derivePanel();save(true);$('blaApply').disabled=true;
  $('blaInfo').textContent='已导入 '+list.length+' 名，当前角色为 '+ch.name+'。请核对同步器、魔方和研究等级。';
 };
}

function compute() { $("budget").hidden=!hasPanel();
    collectPanel();
    if (!hasPanel()) {
      if($("base17"))$("base17").textContent="请先填写练度并推导面板";
      $("r-before").textContent = $("r-after").textContent = $("r-delta").textContent = "--";
      $("r-bp").textContent = $("r-totallevel").textContent = $("r-skillfactor").textContent = "--";
      $("r-gear-table").querySelector("tbody").innerHTML = "";
      $("r-lines").innerHTML = '<p class="hint">请先完成「角色练度」中的参数填写，面板三围为自动推导，无需手工输入。</p>';
      $("unit-table").innerHTML = "";
      $("m-cur").textContent = $("m-slotcur").textContent = $("m-minmax").textContent = "--";
      $("m-pct").textContent = $("m-mean").textContent = $("m-vs").textContent = $("m-pctgain").textContent = "--";
      $("m-hist").innerHTML = "";
      $("c-goal").textContent = $("c-per").textContent = $("c-p").textContent = "--";
      $("c-route").textContent = $("c-exp").textContent = "--";
      setNotice("等待面板数据：请先在「角色练度」中选择角色并填写练度（面板三围会自动推导）", "");
      return;
    }
    // 面板已就绪：清掉初始化阶段留下的「等待面板数据」提示
    if ($("notice").textContent.indexOf("等待面板数据") === 0) setNotice("", "");
    var pf = profile();
    var res = C.compare(D.config, pf, D, flatGear("before"), flatGear("after"));

    budget(res,pf);if(studioRefresh)studioRefresh(); $("r-before").textContent = fmt(res.beforePower.value);
    $("r-after").textContent = fmt(res.afterPower.value);
    var dEl = $("r-delta");
    dEl.textContent = sfmt(res.powerDelta);
    dEl.className = res.powerDelta > 0 ? "pos" : (res.powerDelta < 0 ? "neg" : "");
    $("r-bp").textContent = fmt(res.before.bp) + " → " + fmt(res.after.bp) + "（" + sfmt(res.bpDelta) + "）";
    $("r-totallevel").textContent = res.totalLevelBefore.toFixed(1) + " → " + res.totalLevelAfter.toFixed(1);
    $("r-skillfactor").textContent = "技能系数 " + res.afterPower.skillFactor.toFixed(4);

    // 部位归因
    $("r-gear-table").querySelector("tbody").innerHTML = res.gearRows.map(function (r) {
      return "<tr><td>" + SLOT_LABEL[r.slot] + "</td><td>" + sfmt(r.bpDelta) + "</td><td class='"
        + (r.powerDelta > 0 ? "pos" : r.powerDelta < 0 ? "neg" : "") + "'>" + sfmt(r.powerDelta) + "</td></tr>";
    }).join("");

    // 词条行明细
    var lines = [];
    C.SLOTS.forEach(function (slot) {
      for (var i = 0; i < 3; i++) {
        var b = res.before.slots[slot].rows[i], a = res.after.slots[slot].rows[i];
        var d = a.bp - b.bp;
        if (b.level === 0 && a.level === 0) continue;
        lines.push('<div class="line"><span class="nm">' + SLOT_LABEL[slot] + " 词条" + (i + 1) + "　" + esc(b.name) + " " + lvlText(b) + " → "
          + '<span class="' + tierCls(a.level) + '">' + esc(a.name) + " " + lvlText(a) + "</span></span><b class=\""
          + (d > 0 ? "pos" : d < 0 ? "neg" : "") + '">参数 ' + sfmt(d) + "</b></div>");
      }
    });
    $("r-lines").innerHTML = lines.length ? lines.join("") : '<p class="hint">尚未设置任何词条。</p>';

    // 每个部位脚的汇总（挂在洗练面板的部位卡上）
    C.SLOTS.forEach(function (slot) {
      var card = $("gear-target").querySelector('[data-slot="' + slot + '"]');
      var row = res.gearRows.filter(function (x) { return x.slot === slot; })[0];
      var b = card.querySelector("[data-gear-delta]");
      b.textContent = sfmt(row.bpDelta) + " / " + sfmt(row.powerDelta);
      b.className = row.powerDelta > 0 ? "pos" : row.powerDelta < 0 ? "neg" : "";
    });

    renderUnitTable(pf);
    renderSimTargets();
    renderSim(pf);
  }

  /* ---------------- 单价表 ---------------- */
  function renderUnitTable(pf) {
    var tbl = C.unitTable(D.config, pf, D);
    var head = "<thead><tr><th>词条类型</th>";
    for (var lv = 1; lv <= 15; lv++) head += '<th class="' + tierCls(lv) + '">' + lv + "</th>";
    head += "</tr></thead><tbody>";
    var body = tbl.map(function (g) {
      var tr = "<tr><td>" + esc(g.name) + (g.isElement ? " ★" : "") + "</td>";
      g.rows.forEach(function (r) {
        var vt = C.statValueText(D, g.key, r.level);
        tr += "<td>" + fmt(r.powerDelta) + (vt ? '<span class="sub ' + tierCls(r.level) + '">' + esc(vt) + "</span>" : "") + "</td>";
      });
      return tr + "</tr>";
    }).join("");
    $("unit-table").innerHTML = head + body + "</tbody>";
    $("unit-sub").textContent = "上排战力增量 / 下排词条数值";
  }

  /* ---------------- 洗练模拟（按部位 · 目标驱动） ----------------
   * 概率与消耗口径全部交给 js/reroll.js（对齐 ChrisLu7899/NIKKE-Workshop），
   * 这里只做三件事：收输入 → 调求解 → 把结果铺到 DOM。
   *
   * 与旧实现的差别，正是「反直觉」的根因：
   *   旧：期望总消耗 = 上锁一次性 + 每次重洗 × (1 / 一次性全命中率)
   *       —— 口径是「所有目标必须同一把同时命中」，三目标会算出几百颗，跟实际手感差一个量级。
   *   新：洗出一条就锁一条、逐条推进（子集 DP，精确值），三目标通常只有几十颗。
   *       同时区分更新前模型（可能抽出与当前完全相同的档位）与更新后模型（排除原档位后重新归一）。
   */
  var SIM_MIN_TIER_DEFAULT = 10;   // 新设一条目标时，最低档数默认按 T10（通用毕业线）
  function renderSimSlotOptions() {
    $("m-slot").innerHTML = C.SLOTS.map(function (s) {
      return '<option value="' + s + '"' + (s === state.sim.slot ? " selected" : "") + ">" + SLOT_LABEL[s] + "</option>";
    }).join("");
  }
  /** 该部位的目标（最多 3 条：类型 + 最低档数）。
   *  ⚠ **必须原地维护并返回同一个数组引用** —— 渲染出来的下拉闭包持有它，
   *  若每次都新建数组，闭包写进的是旧数组、`renderSim()` 读的是新数组，用户设定会被静默丢弃。 */
  function ensureTargets(slot) {
    if (!state.sim.target || typeof state.sim.target !== "object") state.sim.target = {};
    var arr = state.sim.target[slot];
    if (!Array.isArray(arr)) { arr = []; state.sim.target[slot] = arr; }
    while (arr.length > 3) arr.pop();
    for (var i = 0; i < 3; i++) {
      if (!arr[i] || typeof arr[i] !== "object") arr[i] = {};
      var t = arr[i];
      t.key = String(t.key || "");
      t.level = Math.max(0, Math.min(15, Math.trunc(num(t.level))));
      if (!t.key) t.level = 0;
      else if (!(t.level > 0)) t.level = SIM_MIN_TIER_DEFAULT;
    }
    return arr;
  }
  /** 目标类型下拉：空 = 不设；同一部位其它目标已选走的类型置灰（同一件装备不会出现重复词条） */
  function targetTypeOptions(selected, exclude) {
    var ex = {};
    (exclude || []).forEach(function (k) { if (k && k !== selected) ex[k] = 1; });
    var h = '<option value="">— 不设 —</option>';
    D.overload.forEach(function (g) {
      h += '<option value="' + esc(g.key) + '"' + (g.key === selected ? " selected" : "") + (ex[g.key] ? " disabled" : "") + ">" + esc(g.name) + "</option>";
    });
    return h;
  }
  /** 最低档数下拉（1 ~ 15，「≥」口径：洗到更高档也算达成） */
  function minTierOptions(key, selected) {
    var sel = Math.max(1, Math.min(15, Math.trunc(num(selected, SIM_MIN_TIER_DEFAULT))));
    var h = "";
    for (var lv = 1; lv <= 15; lv++) {
      var vt = key ? C.statValueText(D, key, lv) : "";
      var tc = tierCls(lv);
      h += '<option value="' + lv + '"' + (tc ? ' class="' + tc + '"' : "") + (lv === sel ? " selected" : "") + ">≥ " + lv + " 阶" + (vt ? " · " + esc(vt) : "") + "</option>";
    }
    return h;
  }
  /** 3 行「目标词条 + 最低档数」 */
  function renderSimTargets() {
    var el = $("m-target");
    if (!el) return;
    var slot = state.sim.slot;
    var tgt = ensureTargets(slot);
    var html = "";
    for (var i = 0; i < 3; i++) {
      var sib = [];
      for (var j = 0; j < 3; j++) if (j !== i && tgt[j].key) sib.push(tgt[j].key);
      html += '<div class="trow' + (tgt[i].key ? " on" : "") + '" title="第 ' + (i + 1) + ' 条目标">'
        + '<label class="tchk"><em>' + (i + 1) + "</em></label>"
        + '<select class="ty" data-idx="' + i + '" aria-label="目标词条 ' + (i + 1) + '">' + targetTypeOptions(tgt[i].key, sib) + "</select>"
        + '<select class="lv ' + tierCls(tgt[i].level) + '" data-lv="' + i + '" aria-label="最低档数 ' + (i + 1) + '"'
        + (tgt[i].key ? "" : " disabled") + ">" + minTierOptions(tgt[i].key, tgt[i].level) + "</select>"
        + "</div>";
    }
    el.innerHTML = html;
    el.querySelectorAll("select.ty").forEach(function (s) {
      s.addEventListener("change", function () {
        var i = Number(s.dataset.idx);
        tgt[i].key = s.value;
        tgt[i].level = s.value ? Math.max(1, tgt[i].level || SIM_MIN_TIER_DEFAULT) : 0;
        renderSimTargets();                          // 兄弟行的置灰状态要跟着变
        renderSim(profile()); save(true);
      });
    });
    el.querySelectorAll("select.lv").forEach(function (s) {
      s.addEventListener("change", function () {
        var i = Number(s.dataset.lv);
        tgt[i].level = Math.max(1, Math.min(15, Math.trunc(num(s.value, 1))));
        s.className = "lv " + tierCls(tgt[i].level);
        renderSim(profile()); save(true);
      });
    });
  }
  /* 洗练权重（社区实测口径，非官方）：优越/攻击/暴伤/防御 = 10，其余 = 12。
     reroll.js 不硬编码词条 key，权重由这里从静态表映射后传进去。 */
  var TYPE_WNAMES = { "优越代码伤害": 10, "命中率": 12, "最大装弹数": 12, "攻击力": 10, "蓄力伤害": 12,
    "蓄力时间": 12, "暴击率": 12, "暴击伤害": 10, "防御力": 10 };
  function typeWeights() {
    var o = {};
    D.overload.forEach(function (g) { o[g.key] = TYPE_WNAMES[g.name] !== undefined ? TYPE_WNAMES[g.name] : 12; });
    return o;
  }
  function simModel() {
    return R.makeModel(D.overload.map(function (g) { return g.key; }), typeWeights());
  }
  /** 稳定哈希（FNV-1a 32 位）→ 模拟种子：同输入必得同输出，改其它地方时抽样序列不跳变 */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  /** mulberry32：小而够用的可复现随机数发生器 */
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** 石头数：< 100 留一位小数，≥ 100 取整（几千颗时小数没意义） */
  function stones(v) {
    if (!Number.isFinite(v)) return "—";
    return v >= 100 ? fmt(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1);
  }
  /** 蒙特卡洛：在当前记录上把这个部位重洗一次，抽 rolls 次看战力分布 */
  function sampleSlot(pf, base, slot, lines, targets, mode, rule, rolls, seed) {
    var model = simModel();
    var rng = mulberry32(hashStr(seed));
    var otherBP = base.bp - base.slots[slot].bp;    // 另外三个部位；本部位每次重算后加回来
    var bpCache = {};
    function rowBP(k, lv) {
      var kk = k + "@" + lv;
      if (bpCache[kk] === undefined) bpCache[kk] = C.resolveOption(D, k, lv).bp;
      return bpCache[kk];
    }
    var vals = new Array(rolls), i, j;
    for (i = 0; i < rolls; i++) {
      var out = R.drawOnce(model, { lines: lines, targets: targets, mode: mode, rule: rule }, rng);
      var sbp = 0;
      for (j = 0; j < 3; j++) sbp += rowBP(out[j].key, out[j].level);
      vals[i] = C.calcBattlePower(D.config, pf, otherBP + sbp).value;
    }
    vals.sort(function (a, b) { return a - b; });
    function q(p) { return vals[Math.max(0, Math.min(vals.length - 1, Math.round((vals.length - 1) * p)))]; }
    var sum = 0;
    for (i = 0; i < vals.length; i++) sum += vals[i];
    return { values: vals, min: vals[0], max: vals[vals.length - 1], p10: q(0.1), p50: q(0.5), p90: q(0.9), mean: sum / vals.length };
  }
  var SIM_MODE_TXT = { auto: "自动（先洗词条 → 再洗数值）", change: "只洗词条", value: "只洗数值" };
  var SIM_NOTE = {
    auto: "口径：洗出一条就锁一条、逐条推进 —— 不是「三条必须同一把同时命中」，所以消耗比按概率相乘估的小一个量级。",
    change: "只洗词条（变更效果）：类型和档位要同一把抽到位，已达标的那几条自动锁住。",
    value: "只洗数值（重置属性）：类型不变，只重抽目标词条的档位。"
  };
  var lastSimKey = null, lastSim = null;
  function renderSim(pf) {
    var IDS = ["m-cur", "m-slotcur", "m-minmax", "m-pct", "m-mean", "m-vs", "m-pctgain",
      "c-goal", "c-per", "c-p", "c-route", "c-exp"];
    function blank() {
      IDS.forEach(function (id) { var el = $(id); if (el) el.textContent = "--"; });
      $("m-hist").innerHTML = "";
      $("c-note").textContent = "…";
      lastSimKey = null; lastSim = null;
    }
    if (!hasPanel()) { blank(); return; }

    var slot = state.sim.slot;
    var mode = state.sim.mode === "change" ? "change" : (state.sim.mode === "value" ? "value" : "auto");
    var rule = "global";
    var tgt = ensureTargets(slot);
    var rolls = Math.max(200, Math.min(200000, Math.trunc(num($("m-rolls").value, 4000))));

    var base = C.gearSummary(D, flatGear("before"));
    var cur = C.calcBattlePower(D.config, pf, base.bp).value;
    var slotCur = base.slots[slot];
    var lines = slotCur.rows.map(function (r) { return { key: r.key || "", level: r.level || 0 }; });

    var targets = [];
    for (var i = 0; i < 3; i++) {
      if (tgt[i].key) targets.push({ key: tgt[i].key, minTier: Math.max(1, Math.min(15, tgt[i].level || 1)) });
    }

    $("m-cur").textContent = fmt(cur);
    $("m-slotcur").textContent = SLOT_LABEL[slot] + " · 内部 " + fmt(slotCur.bp) + " · 词条 "
      + slotCur.rows.map(function (r) { return r.level ? (overloadName(r.key) + " " + r.level + "阶") : "空"; }).join(" / ");
    $("c-per").textContent = "1 颗起（每锁 1 条 +1，锁满 3 条 4 颗）";

    /* ---- 消耗：精确求解（DP），不是「概率相乘取倒数」 ---- */
    if (!targets.length) {
      $("c-goal").textContent = "—";
      $("c-p").textContent = "—"; $("c-p").className = "";
      $("c-route").textContent = "—";
      $("c-exp").textContent = "—";
      $("c-note").textContent = "先给这个部位设 1 ~ 3 条目标词条（类型 + 最低档数），才会算「洗到目标要多少石头」。";
    } else {
      var res = R.plan(simModel(), { lines: lines, targets: targets, mode: mode, rule: rule });
      $("c-goal").textContent = targets.length + " 条 · 已达成 " + (res.has || 0) + " 条 · "
        + (rule === "global" ? "更新后模型" : "更新前模型");
      if (res.firstHitProb !== undefined && Number.isFinite(res.firstHitProb)) {
        $("c-p").textContent = (res.firstHitProb * 100).toFixed(res.firstHitProb < 0.01 ? 3 : 1) + "%";
        $("c-p").className = res.firstHitProb > 0 ? "pos" : "neg";
      } else { $("c-p").textContent = "—"; $("c-p").className = ""; }

      if (!res.ok) {
        $("c-route").textContent = "—";
        $("c-exp").textContent = "—";
        $("c-note").textContent = res.reason === "missing-name"
          ? "「" + (res.missing || []).map(overloadName).join("、") + "」还不在这个部位的盘面上 —— "
            + "只洗数值改不了词条类型，得先用「自动」或「只洗词条」把它洗出来。"
          : "这个目标组合不可达（最低档数设得过高或盘面冲突），把档数调低再试。";
      } else if (res.done) {
        $("c-route").textContent = "—";
        $("c-exp").textContent = "0 颗";
        $("c-note").textContent = "当前记录的" + SLOT_LABEL[slot] + "已经满足全部目标，不用洗。";
      } else {
        $("c-route").textContent = mode === "auto"
          ? ((res.nameStones < 0.05 ? "词条阶段 无需（名字已在盘上）" : "词条阶段 " + stones(res.nameStones) + " 颗")
            + " → 数值阶段 " + stones(res.valueStones) + " 颗")
          : "重洗 " + stones(res.rerollStones) + " 颗（≈ "
            + (Number.isFinite(res.rerolls) ? res.rerolls.toFixed(1) : "—") + " 次）+ 上锁 " + stones(res.lockStones) + " 颗";
        $("c-exp").textContent = "≈ " + stones(res.total) + " 颗";
        $("c-note").textContent = SIM_NOTE[mode] + (rule === "global"
          ? "　更新后模型：抽到与当前完全相同的档位会被排除后重抽，所以洗数值阶段更快。"
          : "　更新前模型：抽到与当前完全相同的档位也算一次结果。");
      }
    }

    /* ---- 「洗一次会变成什么样」：蒙特卡洛 ---- */
    var mcMode = (mode === "value" && targets.length) ? "value" : "change";
    var seedKey = [state.loadout.rid, slot, mode, rule, mcMode,
      targets.map(function (t) { return t.key + ">=" + t.minTier; }).join(","),
      lines.map(function (l) { return l.key + "@" + l.level; }).join(","), rolls].join("|");
    var cacheKey = seedKey + "|" + base.bp
      + "|" + Math.round(num(pf.attack)) + "|" + Math.round(num(pf.hp)) + "|" + Math.round(num(pf.defense))
      + "|" + Math.round(num(pf.critRatio)) + "|" + Math.round(num(pf.critDamage))
      + "|" + Math.round(num(pf.skill1)) + "|" + Math.round(num(pf.skill2)) + "|" + Math.round(num(pf.burst))
      + "|" + Math.round(num(pf.extraBP));
    if (cacheKey !== lastSimKey) {
      lastSimKey = cacheKey;
      lastSim = sampleSlot(pf, base, slot, lines, targets, mcMode, rule, rolls, seedKey);
    }
    var sim = lastSim;

    $("m-minmax").textContent = fmt(sim.min) + " / " + fmt(sim.max);
    $("m-pct").textContent = fmt(sim.p10) + " / " + fmt(sim.p50) + " / " + fmt(sim.p90);
    $("m-mean").textContent = fmt(Math.round(sim.mean));
    var dv = Math.round(sim.mean) - cur;
    var vsEl = $("m-vs");
    vsEl.textContent = sfmt(dv);
    vsEl.className = dv > 0 ? "pos" : dv < 0 ? "neg" : "";
    var gEl = $("m-pctgain");
    gEl.textContent = sfmt(sim.p10 - cur) + " / " + sfmt(sim.p50 - cur) + " / " + sfmt(sim.p90 - cur);
    gEl.className = (sim.p50 - cur) > 0 ? "pos" : (sim.p50 - cur) < 0 ? "neg" : "";
    // 直方图（20 桶，横轴 = 洗后战力，从最低到最高）
    var B = 20, lo = sim.min, hi = sim.max, span = (hi - lo) || 1;
    var buckets = new Array(B).fill(0);
    sim.values.forEach(function (v) { var k = Math.min(B - 1, Math.floor((v - lo) / span * B)); buckets[k]++; });
    var mx = Math.max.apply(null, buckets) || 1;
    $("m-hist").innerHTML = buckets.map(function (c) { return '<i style="height:' + Math.max(2, Math.round(c / mx * 100)) + 'px"></i>'; }).join("");
  }

  /* ---------------- 标定 ---------------- */
  function calibrate() {
    collectPanel();
    if (!hasPanel()) { setNotice("请先填写攻击力 / 生命 / 防御力", "error"); return; }
    var target = window.prompt("输入游戏内当前显示的战力（整数）：", "");
    if (target === null) return;
    var t = Math.trunc(num(target));
    if (!t) { setNotice("战力需为正整数", "error"); return; }
    var beforeBP = C.gearSummary(D, flatGear("before")).bp;
    var r = C.calibrate(D.config, profile(), t, beforeBP);
    state.panel.extraBP = r.extraBP;
    renderPanel();
    setNotice(r.exact
      ? ("标定成功：附加效果战力 = " + r.extraBP + "（复算战力 " + fmt(r.achieved) + "）")
      : ("已按解析值填入 " + r.extraBP + "，但无法完全命中 " + fmt(t) + "（复算 " + fmt(r.achieved) + "）请核对面板三围。"),
      r.exact ? "ok" : "error");
    compute();
    save(true);
  }

  /* ---------------- 导入导出 ---------------- */
  function exportJson() {
    collectPanel();
    var blob = new Blob([JSON.stringify({ schemaVersion: 1, dataVersion: D.generatedAt, config: state }, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "NIKKE战力计算配置.json";
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function importJson(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var raw = JSON.parse(String(reader.result || "{}"));
        var cfg = raw.config || raw;
        localStorage.setItem(KEY, JSON.stringify(cfg));
        load(); renderAll(); save(true);
        setNotice("导入成功", "ok");
      } catch (e) { setNotice("导入失败：" + e.message, "error"); }
    };
    reader.readAsText(file, "utf-8");
  }

  /* ---------------- 初始化 ---------------- */
  function renderAll() {
    renderPanel();
    renderGear();
    renderGearState();
    renderSimSlotOptions();
    renderSimTargets();
    $("m-rolls").value = state.sim.rolls;
    $("m-mode").value = state.sim.mode || "auto";
    $("m-rule").value = "global";
    compute();
  }
  /* ---------------- 信息窗（InfoTip） ----------------
   *  说明类长文案不再常驻页面，收进分组标题旁的 ⓘ 浮层，点开才看。
   *  HTML 端只留 <button type="button" class="info-tip" data-tip="tip-xxx" aria-expanded="false">，
   *  图标 SVG 与正文都写在本文件 —— 文案集中一处，免得 HTML / JS 两头漂移。
   *  交互：点图标开/关、点面板外收起、Esc 收起、同一时刻只开一个。 */
  var INFO_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">'
    + '<circle cx="8" cy="8" r="6.4"/><path d="M8 7.4v4" stroke-linecap="round"/>'
    + '<circle cx="8" cy="4.9" r="0.95" fill="currentColor" stroke="none"/></svg>';
  var INFO_TEXTS = {
    "tip-sync": {
      title: "导入阿卡数据",
      html: "Key 在<b>顶栏</b>填写，保存一次长期有效、不用每次重填。<br>"
        + "走阿卡官方接口 <code>getUserInfo</code>，浏览器直连、不需要任何中转或本地服务。<br>"
        + "导入回填：<b>词条明细 / 装备等级 / 突破 / 收藏 / 技能</b>，以及<b>同步器等级 + 企业·职业研究等级</b>。<br>"
        + "接口<b>不返回好感度与魔方</b>，这两项保留你本地填的值。<br>"
        + "Key 只存<b>本机浏览器</b>，不写进导出文件、不进链接、不写日志。"
    },
    "tip-gear": {
      title: "① 当前装备怎么录",
      html: "先选好角色，再把该角色在游戏里的<b>整套装备</b>录入这里并<b>保存</b>：每个部位先填<b>装备等级</b>"
        + "（强化 0 ~ 5，每级 +10% 装备基础属性），再填 3 条<b>装备词条</b>"
        + "（T12~14 蓝字、T15 黑底白字，与游戏内一致）。<br>"
        + "同一件装备<b>不会出现重复词条</b>，被本部位其它行选走的类型会自动置灰。<br>"
        + "这份记录是下方「② 装备词条洗练」与右栏「洗练模拟」的<b>基准</b>，且<b>按角色分别记录</b>。"
    },
    "tip-sim": {
      title: "洗练模拟的算法口径",
      html: "概率模型对齐开源实现 <b>ChrisLu7899/NIKKE-Workshop</b>，不是「概率相乘取倒数」那种估算。<br>"
        + "<b>每次重洗</b>：1 / 2 / 3 号词条位出词条的概率分别是 <b>100% / 50% / 30%</b>；"
        + "阶数 1~5 各占 12、6~10 各占 7、11~15 各占 1（合计 100）；"
        + "九类词条里优越 / 攻击 / 暴伤 / 防御权重 10，其余 12；同一次重洗<b>类型不重复</b>。<br>"
        + "<b>石头</b>：每次重洗 <b>锁定条数 + 1</b> 颗；点锁定本身一次性付费，锁到 1 / 2 / 3 条累计 <b>2 / 5 / 9</b> 颗，解锁不退。<br>"
        + "<b>打法</b>：洗出一条就锁一条、逐条推进 —— 所以三条目标的期望消耗是几十颗，不是几百颗。<br>"
        + "<b>版本差异</b>：更新前结果直接覆盖，可能抽出与当前完全相同的档位；"
        + "更新后模型会把与当前完全相同的档位排除后重新归一，因此<b>洗数值阶段更快</b>。"
    }
  };
  var _openTip = null;
  function closeInfoPanel() {
    if (!_openTip) return;
    try { if (_openTip.panel.parentNode) _openTip.panel.parentNode.removeChild(_openTip.panel); } catch (e) { /* 已被移除 */ }
    try { _openTip.btn.setAttribute("aria-expanded", "false"); } catch (e) { }
    _openTip = null;
  }
  function openInfoPanel(btn) {
    var def = INFO_TEXTS[btn.getAttribute("data-tip")];
    if (!def) return;
    var host = btn.parentNode;
    while (host && host !== document.body && !(host.classList && host.classList.contains("tip-host"))) host = host.parentNode;
    if (!host || host === document.body) host = btn.parentNode;
    var p = document.createElement("div");
    p.className = "info-panel";
    p.setAttribute("role", "dialog");
    p.innerHTML = '<div class="ip-title">' + def.title + "</div>"
      + '<button type="button" class="ip-close" aria-label="关闭">✕</button>'
      + '<div class="ip-body">' + def.html + "</div>";
    host.appendChild(p);
    p.querySelector(".ip-close").addEventListener("click", function (e) { e.stopPropagation(); closeInfoPanel(); });
    btn.setAttribute("aria-expanded", "true");
    _openTip = { btn: btn, panel: p };
  }
  function initInfoTips(root) {
    var list = (root || document).querySelectorAll(".info-tip[data-tip]");
    Array.prototype.forEach.call(list, function (btn) {
      if (btn._tipBound) return;
      btn._tipBound = true;
      if (!btn.firstChild) btn.innerHTML = INFO_SVG;
      btn.addEventListener("click", function (e) {
        e.stopPropagation(); e.preventDefault();
        if (_openTip && _openTip.btn === btn) { closeInfoPanel(); return; }
        closeInfoPanel();
        openInfoPanel(btn);
      });
    });
  }
  document.addEventListener("click", function (e) {
    if (!_openTip) return;
    if (_openTip.btn && _openTip.btn.contains(e.target)) return;   // 图标自身交给它的 handler toggle
    closeInfoPanel();
  }, true);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Esc") closeInfoPanel();
  });

  /* ---------------- 导入阿卡数据（官方接口，浏览器直连） ----------------
   *  通路：页面 →（GET，带 X-API-KEY）pinkuro.top:9984/third/bot/nikke/v1/getUserInfo
   *  2026-11-09 起改用官方文档接口：/third/bot/** 带 Access-Control-Allow-Origin: *，
   *  预检也放行 X-API-KEY，所以浏览器可以直连 —— 原来那套「本机 8785 代理 / 公网中转」
   *  双通道（旧 /api/nikke/public/combat/import 没有 CORS 头）整套撤掉。
   *  Key 存单独 localStorage 键，不进 state ⇒ 不进「导出 JSON」、不进云同步。
   */
  function pkGetKey() { try { return String(localStorage.getItem(PKEY) || ""); } catch (e) { return ""; } }
  function pkSetKey(v) { try { if (v) localStorage.setItem(PKEY, String(v)); else localStorage.removeItem(PKEY); } catch (e) { /* 隐私模式忽略 */ } }
  function pkStatus(t, k) {
    var el = $("pk-status");
    if (!el) return;
    el.textContent = t || "";
    el.className = "hint tight" + (k ? " " + k : "");
  }
  function pkMaskedKey(k) { return k ? ("已保存 Key · " + k.slice(0, 4) + "…" + k.slice(-3) + " · " + k.length + " 位") : "未保存 Key"; }
  function pkRefreshUI() {
    var k = pkGetKey(), inp = $("pk-key"), tag = $("sync-tag");
    /* Key 输入框在顶栏（2026-10-28），宽度有限 → placeholder 只说要点，细节交给下方状态行 */
    if (inp) inp.placeholder = k ? "已保存 · 覆盖请输入" : "粘贴 Key";
    if (tag) tag.textContent = state.account && state.account.enabled ? "已导入" : "未导入";
    pkStatus(k ? pkMaskedKey(k) : "未保存 Key · 每次打开都要重新填", k ? "ok" : "");
  }
  /* ---------------- URL ?k= 自动填入阿卡Key（2026-11-17） ----------------
     分享链接形如 .../combat_power_beta/index.html?k=XXXX，打开即填入顶栏，
     省掉「复制 → 粘贴 → 保存」三步。链接优先：显式给出的值就是要用的，
     填完存进 localStorage，刷新/换标签页都不丢。
     填完把 k 从地址栏抹掉（replaceState）—— Key 不该留在浏览历史里被截图或转发带走；
     其它参数（如 demo=1）原样保留。 */
  function applyKeyFromQuery() {
    var m = /[?&]k=([^&#]*)/.exec(window.location.search || "");
    if (!m) return;
    var v = "";
    try { v = decodeURIComponent(m[1] || "").replace(/\+/g, " ").trim(); }
    catch (e) { v = String(m[1] || "").trim(); }
    if (!v) return;
    var inp = $("pk-key");
    if (inp) inp.value = v;
    pkSetKey(v);
    pkRefreshUI();
    try {
      var q = (window.location.search || "").replace(/[?&]k=[^&#]*/g, "").replace(/^&/, "?");
      if (q === "?") q = "";
      var url = window.location.pathname + q + (window.location.hash || "");
      if (window.history && window.history.replaceState) window.history.replaceState(null, "", url);
    } catch (e) { /* 部分环境限制 replaceState —— Key 已填入，不影响使用 */ }
    setNotice("已从链接填入阿卡Key（" + v.length + " 位，已保存到本机）", "ok");
  }
  /** 清掉「没有归属」的可选键，避免脏数据把 state 撑大 */
  function pkApply(raw, from) {
    if (!PK) { setNotice("映射模块 pinkuro.js 未加载", "error"); return; }
    var res = PK.mapBundle(raw, D);
    if (!res.ok) { pkStatus("响应无法识别：" + (res.message || ""), "error"); setNotice("阿卡数据无法识别", "error"); return; }
    var ac = res.account || {};
    if (ac.level) state.loadout.level = ac.level;
    state.account = {
      enabled: true,
      auto: state.account.auto !== false,
      qq: ac.qq || null,
      level: ac.level || null,
      corp: ac.corp || {},
      cls: ac.cls || {},
      syncedAt: Date.now()
    };
    var applied = 0, noAttr = 0, noCube = 0;
    res.characters.forEach(function (c) {
      if (c.rid === null) return;                 // 站点角色表里没有 → 无法入库
      var k = String(c.rid), rec = state.byChar[k] || {};
      rec.bt = c.patch.bt;
      /* 好感度 / 魔方：官方接口不返回就不覆盖，保留用户本地填的值 */
      if (c.patch.attr === undefined) noAttr++; else rec.attr = c.patch.attr;
      if (c.patch.cubeLv === undefined) noCube++; else rec.cubeLv = c.patch.cubeLv;
      rec.coll = c.patch.coll;
      rec.collLv = c.patch.collLv;
      rec.skills = { s1: c.patch.skill1, s2: c.patch.skill2, burst: c.patch.burst };
      rec.gear = normalizeGear(c.gear);
      state.byChar[k] = rec;
      state.gearByChar[k] = normalizeGear(c.gear);
      applied++;
    });
    /* 落到「当前角色」若它也在同步结果里，否则落到第一个可用角色 */
    var cur = res.characters.filter(function (c) { return c.rid !== null && c.rid === state.loadout.rid; })[0]
      || res.characters.filter(function (c) { return c.rid !== null; })[0];
    if (cur) {
      state.char = cur.name;
      state.loadout.rid = cur.rid;
      recallChar(cur.rid);
    }
    renderAll();
    setMode("loadout");
    save(true);
    pkRefreshUI();
    var rep = res.report, miss = rep.missing || [];
    var msg = from + "成功 · " + applied + "/" + rep.total + " 个角色已回填";
    if (miss.length) msg += " · 角色表缺 " + miss.join("、");
    var tail = " · 词条总阶数 " + rep.statTotalSum;
    if (noAttr || noCube) tail += " · 好感度/魔方保留本地";
    pkStatus(msg + tail, "ok");
    setNotice(msg + " · 同步器 Lv." + (ac.level || "-") + " · 企业/职业研究随角色自动取值", "ok");
  }
  function pkPull() {
    var key = ($("pk-key").value || "").trim() || pkGetKey();
    if (!key) { pkStatus("请先在顶栏填写阿卡 Key（填一次保存即可）", "error"); setNotice("请先填写阿卡 Key", "error"); return; }
    if (!PK || !PK.API_URL) { pkStatus("映射模块 pinkuro.js 未加载", "error"); return; }
    var btn = $("btn-sync-pull");
    if (btn) btn.disabled = true;
    pkStatus("正在读取阿卡数据…（只发一次，不重试）", "");
    /* 官方接口自带 CORS（Access-Control-Allow-Origin: *），浏览器直连即可 */
    fetch(PK.API_URL, {
      method: "GET",
      headers: { "X-API-KEY": key, "Accept": "application/json" },
      cache: "no-store"
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) throw new Error("Key 无效或无权限（HTTP " + r.status + "）");
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (json) {
      if (json && json.success === false) throw new Error(json.message || "接口返回失败");
      var n = (json && json.data && Array.isArray(json.data.characterList)) ? json.data.characterList.length : 0;
      if (!n) {
        pkStatus("这个 Key 下还没有角色数据 —— 先在阿卡里同步一次练度，或确认 Key 是否属于国服账号", "error");
        setNotice("阿卡返回空数据", "error");
        return;
      }
      pkSetKey(key);
      pkApply(json, "导入");
    }).catch(function (e) {
      var m = String((e && e.message) || e), hint;
      if (/Failed to fetch|NetworkError|load failed/i.test(m)) {
        hint = "连不上阿卡接口（pinkuro.top:9984）—— 检查网络或代理后重试，也可用下方「粘贴 JSON 兜底」";
      } else {
        hint = "请求失败：" + m;
      }
      pkStatus(hint, "error");
      setNotice("阿卡数据导入未完成", "error");
    }).then(function () { if (btn) btn.disabled = false; });
  }
  function pkPaste() {
    var txt = ($("pk-json").value || "").trim();
    if (!txt) { pkStatus("请先粘贴接口原始响应", "error"); return; }
    var json;
    try { json = JSON.parse(txt); }
    catch (e) { pkStatus("不是合法 JSON：" + e.message, "error"); return; }
    pkApply(json, "粘贴导入");
  }
  function pkBind() {
    var btnSave = $("btn-key-save"), btnClear = $("btn-key-clear"), btnPull = $("btn-sync-pull"),
      btnPaste = $("btn-sync-paste"), btnEye = $("btn-key-eye"), inp = $("pk-key");
    if (btnSave) btnSave.addEventListener("click", function () {
      var v = (inp.value || "").trim();
      if (!v) { pkStatus("输入框为空：要清除 Key 请点右侧「×」", "error"); return; }
      pkSetKey(v);
      pkRefreshUI();
      setNotice("Key 已保存到本机浏览器（不写进导出文件、不进链接、不写日志）", "ok");
    });
    if (btnClear) btnClear.addEventListener("click", function () {
      if (!window.confirm("清除本机保存的阿卡 Key？已导入的练度数据不会删除。")) return;
      pkSetKey(""); inp.value = ""; pkRefreshUI();
      setNotice("已清除本机 Key", "ok");
    });
    if (btnEye) btnEye.addEventListener("click", function () {
      if (inp.type === "password") {
        if (!inp.value) inp.value = pkGetKey();     // 输入框空 → 把已保存的 Key 调出来看
        inp.type = "text";
        btnEye.textContent = "🙈";
      } else { inp.type = "password"; btnEye.textContent = "👁"; }
    });
    if (btnPull) btnPull.addEventListener("click", pkPull);
    if (btnPaste) btnPaste.addEventListener("click", pkPaste);
    /* 研究联动：手动改 rk / rc 就视为「不想联动」，自动关掉勾选，避免下次切角色被覆盖 */
    ["l-rk", "l-rc"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener("change", function () {
        var box = $("l-recycle-auto");
        if (box && box.checked && state.account.enabled) {
          box.checked = false;
          state.account.auto = false;
          setNotice("已关闭「企业/职业研究自动取值」，当前为手动值", "");
        }
      });
    });
    var box = $("l-recycle-auto");
    if (box) box.addEventListener("change", function () {
      state.account.auto = box.checked;
      if (box.checked) { collectLoadout(); applyAccountRecycle(); collectLoadout(); derivePanel(); save(true); }
      else { save(true); }
    });
    pkRefreshUI();
  }

  /* ---------------- 示例数据（?demo=1）---------------- */
  function keyOf(name) {
    var g = D.overload.filter(function (x) { return x.name === name; })[0];
    return g ? g.key : "";
  }
  function applyDemo() {
    function opt(name, lv) { return { key: keyOf(name), level: lv }; }
    var d = defaults();
    d.char = "拉毗：小红帽";
    d.mode = "loadout";
    d.loadout = { rid: 16, level: 492, bt: 10, attr: 40,
      cubeId: 1000301, cubeLv: 15, coll: "SR", collLv: 15, rp: 100, rc: 100, rk: 100, corpBonus: false, auto: true };
    d.gear.head.before = [opt("优越代码伤害", 15), opt("攻击力", 12), opt("暴击伤害", 8)];
    d.gear.body.before = [opt("攻击力", 14), opt("最大装弹数", 10), opt("防御力", 5)];
    d.gear.arms.before = [opt("攻击力", 13), opt("命中率", 9), opt("蓄力伤害", 6)];
    d.gear.legs.before = [opt("攻击力", 11), opt("优越代码伤害", 15), opt("暴击率", 4)];
    d.gear.head.after = [opt("优越代码伤害", 15), opt("攻击力", 15), opt("暴击伤害", 12)];
    d.gear.body.after = [opt("攻击力", 15), opt("最大装弹数", 14), opt("防御力", 5)];
    d.gear.arms.after = [opt("攻击力", 15), opt("命中率", 13), opt("蓄力伤害", 6)];
    d.gear.legs.after = [opt("攻击力", 15), opt("优越代码伤害", 15), opt("暴击率", 12)];
    d.gearByChar = { "16": clone(d.gear) };   // 装备词条按角色记录，示例角色 rid=16
    return d;
  }

  /* ---------------- 云端同步（同源 iframe 内直连父页面的账号同步模块） ----------------
   * 本页在「工具箱」里是以同源 iframe 打开的，父页面（资源规划计算器）的 js/sync.js 通过
   * window.__nikkeSync 暴露了账号状态与「快速上传」。因此这里不需要重复一套登录 UI：
   *   · 「保存」右侧一个圆形云开关（与资源规划计算器同款交互）：
   *       开 → 点「保存」时本地落盘后顺手推云端；关 → 只留本机；
   *   · 「👤 账号面板」→ 唤起父页面账号面板（登录 / 下载覆盖 / 看云端时间，面板会定位到本 Tab 的卡片）；
   *   · 单独打开本页（没有父页面接口）→ 这两个入口保持隐藏，不误导用户。
   *   2026-10-28：原独立「☁ 同步到云端」按钮按需求移除，功能并入保存。
   */
  var CLOUD_FID = "combat_power_beta";
  var CLOUD_TOG = "nikke_power_cloud_auto";   // 开关本身也存本机，刷新后保持上次选择
  var cloudApiRef = null;

  function cloudApi() {
    try {
      if (window.parent && window.parent !== window && window.parent.__nikkeSync) return window.parent.__nikkeSync;
    } catch (e) { /* 跨域等异常：视为不可用 */ }
    return null;
  }
  function cloudStatus(api) {
    try { return (api && api.status) ? api.status() : null; } catch (e) { return null; }
  }
  function cloudAutoOn() { try { return localStorage.getItem(CLOUD_TOG) !== "0"; } catch (e) { return true; } }
  function setCloudAuto(v) { try { localStorage.setItem(CLOUD_TOG, v ? "1" : "0"); } catch (e) { /* 隐私模式忽略 */ } }

  /** 重绘云开关：可点状态只看 [data-on]，文案（含未登录提示）只放 hover 气泡里 */
  function paintCloudUI() {
    var tog = $("cloud-tog"), chk = $("chk-cloud-auto"), btnAcct = $("btn-account");
    if (!tog) return;
    var st = cloudStatus(cloudApiRef);
    var logged = !!(st && st.loggedIn), want = cloudAutoOn();
    tog.dataset.on = want ? "1" : "0";
    if (chk) chk.checked = want;
    var txt = !want ? "云同步已关：保存只留在本机"
      : (logged ? "已开启：点「保存」时同步到云端" + (st.email ? "（" + st.email + "）" : "")
                : "已开启，但还没登录：点「账号面板」登录后生效");
    var tip = tog.querySelector(".cloud-tip");
    if (tip) tip.textContent = txt;
    tog.title = txt;
    if (btnAcct) btnAcct.title = logged ? "打开账号云同步面板（可下载覆盖 / 查看云端时间）" : "登录并管理云端数据";
  }

  /** 保存之后的云同步尾巴：开关关着 / 没登录 / 不在工具箱里 → 静默跳过，不打扰 */
  function cloudPushAfterSave() {
    var api = cloudApiRef;
    if (!api || !cloudAutoOn()) return;
    var st = cloudStatus(api);
    if (!st || !st.configured) return;                       // 云端组件没就绪：当纯本地保存
    if (!st.loggedIn) { setNotice("已保存到本机浏览器 · 未登录，未上传云端", ""); return; }
    setNotice("已保存，正在同步到云端…", "");
    var p = api.quickUpload(CLOUD_FID);
    if (p && typeof p.then === "function") {
      p.then(function (r) {
        paintCloudUI();
        if (r && r.ok) setNotice("已保存并同步到云端 · " + new Date().toLocaleTimeString("zh-CN", { hour12: false }), "ok");
        else if (r && (r.reason === "nologin" || r.reason === "noconfig" || r.reason === "noclient")) setNotice("已保存到本机 · 云端未登录，未同步", "");
        else if (r && r.reason === "empty") setNotice("已保存到本机浏览器（云端：本机暂无数据）", "error");
        else setNotice("已保存到本机，云端同步失败：" + ((r && r.message) || "未知错误"), "error");
      });
    }
  }

  function initCloudSync() {
    var api = cloudApi();
    var tog = $("cloud-tog"), chk = $("chk-cloud-auto"), btnAcct = $("btn-account");
    cloudApiRef = api;
    if (!tog && !btnAcct) return;
    if (!api) {                              // 独立打开：本页不适用云同步入口
      if (tog) tog.hidden = true;
      if (btnAcct) btnAcct.hidden = true;
      return;
    }
    if (tog) tog.hidden = false;
    if (btnAcct) btnAcct.hidden = false;
    paintCloudUI();
    window.addEventListener("focus", paintCloudUI);
    document.addEventListener("visibilitychange", paintCloudUI);

    if (chk) chk.addEventListener("change", function () {
      setCloudAuto(chk.checked);
      paintCloudUI();
      setNotice(chk.checked ? "已开启云同步：点「保存」时会同时上传到云端" : "已关闭云同步：保存只留在本机浏览器", "");
    });
    if (btnAcct) btnAcct.addEventListener("click", function () { api.open(CLOUD_FID); });
  }

  function init() {
    window.addEventListener("error", function (e) {
      setNotice("运行错误：" + e.message + " @ " + String(e.filename || "").split("/").pop() + ":" + e.lineno, "error");
    });
    if (!D || !C || !P) { setNotice("数据或内核加载失败", "error"); return; }
    load();
    if (/[?&]demo=1/.test(window.location.search)) state = applyDemo();
    decorateRoster();       // 角色目录必须在 load() 之后装饰（存档里选中的角色得能命中）
    renderAll();
    applyKeyFromQuery();   // URL ?k= 自动填入阿卡Key（2026-11-17）
    setMode(state.mode || "loadout");
    if (/[?&]demo=1/.test(window.location.search)) setNotice("已载入示例（拉毗：小红帽 · 同步器 492 · SR15 收藏 · 魔方15）—— 左上「角色」可切换全部 " + D.roster.length + " 名角色，改中间栏词条即可看战力变化", "ok");

    panelFields().forEach(function (p) { $(p[1]).addEventListener("input", compute); });

    // 练度模式联动
    ["l-level", "l-attr", "l-cubelv", "l-colllv", "l-rp", "l-rc", "l-rk", "l-cube", "l-coll", "l-bt"].forEach(function (id) {
      $(id).addEventListener("input", function () { collectLoadout(); if (state.loadout.auto) derivePanel(); else { renderTiers(); compute(); } save(true); });
      $(id).addEventListener("change", function () { collectLoadout(); if (state.loadout.auto) derivePanel(); else { renderTiers(); compute(); } save(true); });
    });
    $("l-auto").addEventListener("change", function () { collectLoadout(); if (state.loadout.auto) derivePanel(); });
    $("btn-derive").addEventListener("click", function () { collectLoadout(); derivePanel(); save(true); setNotice("已按练度参数重新推导面板", "ok"); });
    // 整合式角色搜索：输入即筛 → 浮层点选。#char-input 只作状态载体，change 仍触发切角色
    $("char-input").addEventListener("change", onCharPicked);
    var si = $("char-search"), pop = $("char-pop");
    if (si) {
      si.addEventListener("focus", function () {
        openPicker();
        /* 回显态整段选中 → 直接打字就替换，退格也不会把名字拆成检索词 */
        if (state.char && si.value.trim() === String(state.char)) { try { si.select(); } catch (e) { } }
      });
      si.addEventListener("click", openPicker);
      si.addEventListener("input", function () { renderPicker(); openPicker(); });
      si.addEventListener("keydown", pickerKey);
    }
    if (pop) pop.addEventListener("mousedown", function (e) { e.preventDefault(); });
    document.addEventListener("mousedown", function (e) {
      var pk = $("char-picker");
      if (pk && !pk.contains(e.target)) closePicker();
    });
    var scopeBox = $("char-scope");
    if (scopeBox) Array.prototype.forEach.call(scopeBox.querySelectorAll("input"), function (r) {
      r.addEventListener("change", function () {
        state.scope = r.value; save(true); renderPicker(); openPicker();
      });
    });
    var sw = $("mode-switch");
    if (sw) Array.prototype.forEach.call(sw.querySelectorAll("input"), function (r) {
      r.addEventListener("change", function () { collectLoadout(); setMode(r.value); save(true); });
    });

    $("btn-copy-before").addEventListener("click", function () {
      C.SLOTS.forEach(function (s) { state.gear[s].after = clone(state.gear[s].before); });
      renderGear(); compute(); save(true); setNotice("已把「当前装备」复制到「洗练目标」", "ok");
    });
    /* ① 保存「当前装备词条」记录（每角色一套，随存档 / 云同步一起走） */
    $("btn-save-gear").addEventListener("click", function () {
      collectLoadout();
      gearDirty = false;
      save(false);
      renderGearState();
      setNotice("已保存「" + (state.char || "当前角色") + "」的当前装备（4 部位的装备等级 + 3 条词条，按角色分别记录）", "ok");
    });
    $("btn-clear-gear").addEventListener("click", function () {
      if (!window.confirm("清空「" + (state.char || "当前角色") + "」的整套装备？装备等级会恢复为满级 5，词条清空。")) return;
      state.gear = blankGear(); gearDirty = false;
      renderGear(); derivePanel(); renderGearState(); save(true);
      setNotice("已清空当前角色的装备（词条清空，装备等级回到 5）", "ok");
    });
    /* 洗练满意 → 把「洗练目标」固化为「当前装备」并保存（装备套装随存档一起落盘） */
    $("btn-commit-after").addEventListener("click", function () {
      if (!hasPanel()) { setNotice("请先在「角色练度」中选择角色并填写练度（面板三围会自动推导）", "error"); return; }
      if (!window.confirm((C.SLOTS.some(s=>state.gear[s].before.some(b=>b.level===15&&!state.gear[s].after.some(a=>a.key===b.key&&a.level===15)))?"注意：将失去 15 阶词条。":"")+"把「洗练目标」覆盖为「当前装备」并保存？原「当前装备」词条将被替换。")) return;
      C.SLOTS.forEach(function (s) { state.gear[s].before = clone(state.gear[s].after); });
      gearDirty = false;
      renderGear(); derivePanel(); renderGearState(); save(true);
      setNotice("已用洗练结果覆盖「当前装备」——练度 + 整套装备（等级 + 词条）已一并保存", "ok");
    });
    /* 保存 = 本地落盘（+ 云开关打开且已登录时顺手上传）。同厂加成已移除，不再参与联动 */
    $("btn-save").addEventListener("click", function () { save(false); cloudPushAfterSave(); });
    $("btn-load").addEventListener("click", function () { load(); renderAll(); setMode(state.mode || "loadout"); setNotice("已读取本机保存", "ok"); });
    $("btn-export").addEventListener("click", exportJson);
    $("btn-import").addEventListener("click", function () { $("file-import").click(); });
    $("file-import").addEventListener("change", function () { if (this.files && this.files[0]) importJson(this.files[0]); this.value = ""; });
    $("btn-reset").addEventListener("click", function () {
      if (!window.confirm("清空当前全部输入并重置？")) return;
      localStorage.removeItem(KEY); state = defaults(); gearDirty = false;
      renderAll(); setMode(state.mode); setNotice("已重置", "ok");
    });
    $("btn-calibrate").addEventListener("click", calibrate);

    /* 洗练模拟（按部位 · 目标驱动）：切部位 → 重绘该部位的目标行 → 重算；操作类型同理 */
    $("m-slot").addEventListener("change", function () {
      state.sim.slot = C.SLOTS.indexOf($("m-slot").value) >= 0 ? $("m-slot").value : "head";
      collectPanel(); renderSimTargets(); renderSim(profile()); save(true);
    });
    $("m-mode").addEventListener("change", function () {
      var v = $("m-mode").value;
      state.sim.mode = (v === "value" || v === "change") ? v : "auto";
      renderSimTargets(); renderSim(profile()); save(true);
    });
    $("m-rule").addEventListener("change", function () {
      state.sim.rule = "global";
      compute(); save(true);
    });
    $("m-rolls").addEventListener("input", function () {
      state.sim.rolls = Math.max(200, Math.min(200000, Math.trunc(num($("m-rolls").value, 4000))));
      collectPanel(); renderSim(profile());
    });

    var s = D.sources || {};
    $("src-line").innerHTML = "数据版本 " + esc(D.generatedAt) + "（" + esc(D.sourcePack || "") + "） · 角色 " + D.roster.length
      + " 人 · 词条 " + D.overload.length + " 类 × 15 阶 · 魔方 " + D.cubes.length + " · 属性曲线组 "
      + Object.keys(D.curves).length + " · CharacterStatTable <code>" + esc((s.CharacterStatTable || "").slice(0, 8))
      + "</code> · ConfigGameTable <code>" + esc((s.ConfigGameTable || "").slice(0, 8)) + "</code>";

    initCloudSync();
    pkBind();     // 导入阿卡数据：Key 存取 / 导入 / 粘贴导入 / 研究联动
    initInfoTips(document);   // 分组标题旁的说明浮层
  }
  document.addEventListener("DOMContentLoaded", init);
})();

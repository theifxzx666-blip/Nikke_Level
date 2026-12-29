/*
 * 物品栏识别 · 纯浏览器移植（对应 Python inv_scan.py）
 * ------------------------------------------------------------------
 * 依赖：NikkeOCRWeb（_ort/web/ocr_web.js）提供逐格 det+rec
 * 不依赖：OpenCV / Python / 任何后端
 *
 * 与 Python 版一一对应：参数名、判定阈值、输出字段全部同名，
 * 便于两边跑同一批样本逐格比对（见 web/README.md 的验收表）。
 */
(function (global) {
  'use strict';

  /* ================= 常量（与 inv_scan.py 同值） ================= */

  var DROP_BOTTOM = 1.0;      // 裁掉底部导航栏
  var PAD = 10;                // Canny 前补白边，避免贴边轮廓丢失
  var CANNY_LO = 40, CANNY_HI = 120;

  var X_ALIASES = 'xX×￥¥艾乂';
  var HOUR_RE = /^(\d{1,2})\s*小时$/;
  var COUNT_RE = /[xX×￥¥艾乂]\s*(\d[\d,\s]*)|^(\d[\d,\s]*)$/;
  // 容量型道具底部的「已用/上限」药丸（630/960、10/50）。OCR 会把上限读成数量，
  // 判据用「文本里出现 N/M」——对比过「底部横贯长条」，后者误伤 10~14 格（品质条本身横贯）。
  var COUNT_RANGE_RE = /\d\s*[/]\s*\d/;
  var LOOSE_RE = /^[xX×￥¥艾乂]?\s*[\dliboxzBOZ]{1,4}$/;

  /* 跨分辨率不能只用绝对阈值：本样本 94px 与另一台设备 97px 的分数差很大。
     改为「最低分 + 相对优势」双条件，另加蓝色像素门槛（真 cbs 141~151，假阳性 0~11）。
     RATIO 由 Python 版的 1.6 收紧到 2.2：本移植的提格允许 ±2px 波动，NCC 随之漂 ±0.03，
     绝对分卡不住边界（实测样本3 R5C1 方舟=0.573 但真值应判空）。实测 8 个样本点的
     cbs/gold 比值：真箱 ≥2.9、假阳性 1.89，取 2.2 两侧都有余量。 */
  var GOLD_MIN = 0.65, CBS_MIN = 0.56, RATIO = 2.2;
  /* 蓝色像素门槛按「格子面积」归一化到 100x100 基准。
     绝对阈值 60 只在原尺寸（格宽 ~100px）成立：实测把样本缩到 70%（格宽 71）后
     挑战者箱的 blue 从 150 掉到 58，直接判空、整格丢失。
     2026-12-09 真机实测再降一档：横屏 66px 卡的挑战者箱 blue=15，
     换算到 100x100 后 blueNorm ≈ 34，仍被 60 挡住 → 漏判。
     真机四张样本的密度（blue / side²）：挑战者 0.0033~0.0080、方舟 0.0187~0.045、
     绿角箱与普通箱恒为 0。2026-12-09 又降一档：PC 1080p（格 67px）的主机宝箱
     blue=8（dens 0.0018）被 0.002 挡掉，而 117px 同箱 blue=111（0.0082）——
     差的是缩略图抗锯齿，不是图标不同。161 格实测：真特殊件 dens>=0.0018，
     非特殊件 dens<=0.0011，取 0.0015（blueNorm = 15）。余量薄，跨设备不保证。 */
  var BLUE_MIN = 15, BLUE_REF_AREA = 10000;
  /* 方舟箱蓝面积比挑战者/主机大一个数量级：实测 blueNorm 方舟 190~500、
     挑战者/主机 17~80、普通道具 0~21。取 63（对两侧各留 3 倍余量）。 */
  var ARK_BLUE_MIN = 63;
  var SPECIAL_NAME = {
    gold: '30天成长补给箱', challenger: '挑战者成长宝箱',
    host: '主机宝箱', ark: '方舟补给物资', cbs: '蓝边宝箱'
  };
  var ORDER_NAMES = { red: '芯尘', blue: '战斗', yellow: '信用' };

  var TPL = null;              // {cbs: Float32Array(72*72), gold: ...}

  /* ================= 基础图像 ================= */

  function dimsOf(src) {
    if (src.naturalWidth) return { w: src.naturalWidth, h: src.naturalHeight };
    return { w: src.width, h: src.height };
  }

  function imageDataOf(src) {
    var d = dimsOf(src);
    var c = new OffscreenCanvas(1, 1);
    c.width = d.w; c.height = d.h;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff';                       // 透明区按白算，与 cv2.imread 一致
    g.fillRect(0, 0, d.w, d.h);
    g.drawImage(src, 0, 0, d.w, d.h);
    return g.getImageData(0, 0, d.w, d.h);
  }

  /* 灰度用 OpenCV 的定点公式 (77R+150G+29B+128)>>8，
     别用 0.299/0.587/0.114 浮点：差 1 个灰阶就够让 NCC 漂 0.02。 */
  function grayOf(id) {
    var n = id.width * id.height, d = id.data, out = new Uint8Array(n);
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      out[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29 + 128) >> 8;
    }
    return out;
  }

  /* ================= 边缘 → 闭运算 → 连通域 ================= */

  /* Canny 简化版：Sobel → 非极大抑制 → 双阈值滞后。
     NMS 不能省：没有它边缘粗 2~3px，外接矩形会整体外扩，
     实测三张样本格宽比 Python 版大 3px，连带裁切偏移、NCC 掉 0.15。 */
  function cannyLite(g, w, h, lo, hi) {
    var mag = new Uint16Array(w * h);
    var gxA = new Int16Array(w * h), gyA = new Int16Array(w * h);
    var x, y, i;
    for (y = 1; y < h - 1; y++) {
      for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        var gx = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1])
               - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
        var gy = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1])
               - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
        gxA[i] = gx; gyA[i] = gy;
        mag[i] = Math.abs(gx) + Math.abs(gy);
      }
    }
    // 沿梯度方向做非极大抑制（粗量化到 0 / 45 / 90 / 135 四向）
    var thin = new Uint16Array(w * h);
    for (y = 1; y < h - 1; y++) {
      for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        var m = mag[i];
        if (!m) continue;
        var ax = Math.abs(gxA[i]), ay = Math.abs(gyA[i]), n1, n2;
        if (ax >= ay * 2.414) { n1 = mag[i - 1]; n2 = mag[i + 1]; }
        else if (ay >= ax * 2.414) { n1 = mag[i - w]; n2 = mag[i + w]; }
        else if ((gxA[i] > 0) === (gyA[i] > 0)) { n1 = mag[i - w + 1]; n2 = mag[i + w - 1]; }
        else { n1 = mag[i - w - 1]; n2 = mag[i + w + 1]; }
        if (m >= n1 && m >= n2) thin[i] = m;
      }
    }
    var strong = new Uint8Array(w * h);
    for (i = 0; i < thin.length; i++) if (thin[i] >= hi) strong[i] = 1;
    var out = strong.slice();
    for (y = 1; y < h - 1; y++) {
      for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        if (strong[i] || thin[i] < lo) continue;
        if (strong[i - w - 1] || strong[i - w] || strong[i - w + 1] ||
            strong[i - 1] || strong[i + 1] ||
            strong[i + w - 1] || strong[i + w] || strong[i + w + 1]) out[i] = 1;
      }
    }
    return out;
  }

  /* 3x3 形态学：close = 膨胀后腐蚀（补断边），dilate = 单次膨胀 */
  function morph3(bin, w, h, op) {
    var tmp = new Uint8Array(w * h), out = new Uint8Array(w * h), x, y, i;
    function dil(src, dst) {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          if (!src[y * w + x]) continue;
          for (var dy = -1; dy <= 1; dy++) {
            var yy = y + dy; if (yy < 0 || yy >= h) continue;
            for (var dx = -1; dx <= 1; dx++) {
              var xx = x + dx; if (xx < 0 || xx >= w) continue;
              dst[yy * w + xx] = 1;
            }
          }
        }
      }
    }
    function ero(src, dst) {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          i = y * w + x;
          if (!src[i]) continue;
          var keep = 1;
          for (var dy = -1; dy <= 1 && keep; dy++) {
            var yy = y + dy; if (yy < 0 || yy >= h) { keep = 0; break; }
            for (var dx = -1; dx <= 1; dx++) {
              var xx = x + dx; if (xx < 0 || xx >= w) { keep = 0; break; }
              if (!src[yy * w + xx]) { keep = 0; break; }
            }
          }
          if (keep) dst[i] = 1;
        }
      }
    }
    if (op === 'close') { dil(bin, tmp); ero(tmp, out); return out; }
    dil(bin, out); return out;
  }

  /* 4 邻域连通域 → 外接矩形 + 像素数（等价 findContours 的 boundingRect） */
  function components(bin, w, h, minArea) {
    var label = new Int32Array(w * h), parent = [0], next = 1, x, y, i, k;

    function find(a) {
      while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
      return a;
    }
    function union(a, b) {
      a = find(a); b = find(b);
      if (a !== b) parent[b] = a;
    }
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        if (!bin[i]) continue;
        var up = y > 0 ? label[i - w] : 0;
        var left = x > 0 ? label[i - 1] : 0;
        if (up && left) { label[i] = up; union(up, left); }
        else if (up) label[i] = up;
        else if (left) label[i] = left;
        else { parent[next] = next; label[i] = next++; }
      }
    }
    var stats = {};
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        if (!label[i]) continue;
        k = find(label[i]);
        var s = stats[k];
        if (!s) s = stats[k] = { x0: x, y0: y, x1: x, y1: y, n: 0 };
        if (x < s.x0) s.x0 = x;
        if (x > s.x1) s.x1 = x;
        if (y < s.y0) s.y0 = y;
        if (y > s.y1) s.y1 = y;
        s.n++;
      }
    }
    var out = [];
    for (var key in stats) {
      var st = stats[key];
      if (st.n < (minArea || 1)) continue;
      out.push({ x: st.x0, y: st.y0, w: st.x1 - st.x0 + 1, h: st.y1 - st.y0 + 1 });
    }
    return out;
  }

  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (p, q) { return p - q; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /* ================= 提格 ================= */

  /* 轮廓检测提格（对应 inv_scan.detect_grid）
     返回 [{row, col, x, y, w, h}]，坐标为原图像素 */
  function detectGridOnce(id, dropBottom) {
    dropBottom = dropBottom || DROP_BOTTOM;
    var W = id.width, H = id.height;
    var roiH = Math.floor(H * dropBottom);
    var g = grayOf(id);

    // 补白边：四周 10px 纯白，处理完把坐标减回来
    var pw = W + PAD * 2, ph = roiH + PAD * 2;
    var pg = new Uint8Array(pw * ph);
    pg.fill(255);
    for (var y = 0; y < roiH; y++) {
      var src = y * W, dst = (y + PAD) * pw + PAD;
      for (var x = 0; x < W; x++) pg[dst + x] = g[src + x];
    }

    var edges = cannyLite(pg, pw, ph, CANNY_LO, CANNY_HI);
    edges = morph3(edges, pw, ph, 'close');
    var rects = components(edges, pw, ph, 1);

    var short = Math.min(H, W), long_ = Math.max(H, W);
    var cands = [];
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (r.w < 20 || r.h < 20) continue;
      var ar = r.w / r.h;
      if (ar < 0.6 || ar > 1.5) continue;
      if (r.w < short * 0.04 || r.w > long_ * (W/H>2.6 && W/H<3.6 ? .34 : .25)) continue;
      cands.push([r.x - PAD, r.y - PAD, r.w, r.h]);
    }
    if (!cands.length) return [];

    // ① 宽度必须接近中位数（排除图标、文字块）
    var medW = median(cands.map(function (c) { return c[2]; }));
    cands = cands.filter(function (c) { return c[2] >= 0.8 * medW && c[2] <= 1.2 * medW; });

    // ② 面积降序去重：卡片外框面积最大，内部图标因中心距过近被剔除
    cands.sort(function (a, b) { return b[2] * b[3] - a[2] * a[3]; });
    var keep = [], tol = 0.3 * medW;
    for (var ci = 0; ci < cands.length; ci++) {
      var c = cands[ci];
      var cx = c[0] + c[2] / 2, cy = c[1] + c[3] / 2, ok = true;
      for (var ki = 0; ki < keep.length; ki++) {
        var k = keep[ki];
        var dx2 = cx - (k[0] + k[2] / 2), dy2 = cy - (k[1] + k[3] / 2);
        if (dx2 * dx2 + dy2 * dy2 < tol * tol) { ok = false; break; }
      }
      if (ok) keep.push(c);
    }

    /* ③ 列聚类：真网格每列有多格，UI 杂框（顶栏按钮、图标）通常自成一列。
       实测样本2 顶部一个 85x57 的框混进来，把整张网格挤错一行（35→36 格、7→8 行）。 */
    var xs = keep.slice().sort(function (a, b) { return a[0] - b[0]; });
    var colCl = [];
    for (var xi = 0; xi < xs.length; xi++) {
      var last = colCl[colCl.length - 1];
      if (last && Math.abs(xs[xi][0] - last.sum / last.n) <= 15) { last.n++; last.sum += xs[xi][0]; }
      else colCl.push({ n: 1, sum: xs[xi][0] });
    }
    var colXs = colCl.filter(function (g) { return g.n >= 2; })
                     .map(function (g) { return g.sum / g.n; });
    if (colXs.length >= 2) {
      keep = keep.filter(function (cc3) {
        for (var vi = 0; vi < colXs.length; vi++) if (Math.abs(cc3[0] - colXs[vi]) <= 15) return true;
        return false;
      });
    }

    // ③ 按 y 分行，行内按 x 排序
    keep.sort(function (a, b) { return a[1] - b[1]; });
    var avgH = median(keep.map(function (c) { return c[3]; }));
    var rows = [], cur = [], lastY = null;
    for (var j = 0; j < keep.length; j++) {
      var cc = keep[j];
      if (lastY === null || Math.abs(cc[1] - lastY) <= avgH * 0.5) {
        cur.push(cc);
        if (lastY === null) lastY = cc[1];
      } else {
        rows.push(cur.sort(function (a, b) { return a[0] - b[0]; }));
        cur = [cc]; lastY = cc[1];
      }
    }
    if (cur.length) rows.push(cur.sort(function (a, b) { return a[0] - b[0]; }));

    // Within each row, a missing contour must not shift later column IDs.
    const reference=rows.reduce((best,row)=>row.length>best.length?row:best,[]);
    const regular=reference.length>=4 && reference.every((box,i)=>!i||
      Math.abs(box[0]-reference[i-1][0]-medW*1.2)<medW*.22);
    var boxes = [];
    for (var ri = 0; ri < rows.length; ri++) {
      for (var cj = 0; cj < rows[ri].length; cj++) {
        var b = rows[ri][cj];
        const slot=regular?reference.findIndex(ref=>Math.abs(ref[0]-b[0])<medW*.3):-1;
        if(slot>=0 && (b[2]<medW*.92 || b[3]<avgH*.90)){
          b=[reference[slot][0],median(rows[ri].map(cell=>cell[1])),medW,avgH];
        }
        boxes.push({
          row: ri + 1, col: slot>=0?slot+1:cj+1,
          x: Math.round(b[0]), y: Math.round(b[1]),
          w: Math.round(b[2]), h: Math.round(b[3])
        });
      }
    }

    /* 网格补全：边缘检测偶发丢格（实测样本1 丢右下角 1 格，坐标与 Python 版逐像素一致，
       只差这一格）。物品栏是规整满格，按已检出的行 y / 列 x 中位数把缺位补回来。 */
    if (boxes.length) {
      var seen = {}, colX = {}, rowY = {};
      boxes.forEach(function (bx) {
        seen[bx.row + '-' + bx.col] = 1;
        (colX[bx.col] = colX[bx.col] || []).push(bx.x);
        (rowY[bx.row] = rowY[bx.row] || []).push(bx.y);
      });
      var mw = Math.round(median(boxes.map(function (o) { return o.w; })));
      var mh = Math.round(median(boxes.map(function (o) { return o.h; })));
      var nR = boxes.reduce(function (a, o) { return Math.max(a, o.row); }, 0);
      var nC = boxes.reduce(function (a, o) { return Math.max(a, o.col); }, 0);
      for (var rr = 1; rr <= nR; rr++) {
        for (var cc2 = 1; cc2 <= nC; cc2++) {
          if (seen[rr + '-' + cc2]) continue;
          if ((rowY[rr] || []).length < 3 || (colX[cc2] || []).length < 3) continue;
          boxes.push({
            row: rr, col: cc2,
            x: Math.round(median(colX[cc2])), y: Math.round(median(rowY[rr])),
            w: mw, h: mh, filled: true
          });
        }
      }
      boxes.sort(function (p, q2) { return p.row - q2.row || p.col - q2.col; });
    }
    return boxes;
  }

  /* ================= 小格 / 宽屏版式：品质条锚点提格 =================
     对应 inv_scan.detect_grid_bars。轮廓法在格宽 <60 时会碎格
     （实测 PC 宽屏样本 81 格 / bar_w=52 / 4 行，与真值 24×4 全错），
     而品质条每张卡片恰好一条、纯色、贴底、尺寸随格宽缩放。 */

  /* 细长饱和色横条 = 卡片底部品质条。约束宽高比与绝对上下限，不写死条宽。 */
  function qualityBars(id) {
    var W = id.width, H = id.height, d = id.data, n = W * H;
    var bin = new Uint8Array(n), i, p;
    for (i = 0, p = 0; i < n; i++, p += 4) {
      var r = d[p], g = d[p + 1], b = d[p + 2];
      var mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (mx <= 90) continue;                       // v > 90（0..255）
      var mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if ((mx - mn) / mx * 255 <= 110) continue;    // s > 110/255
      bin[i] = 1;
    }
    // 水平开运算（21×1）：按行保留 >=21 的连续段，块状图标会被宽度上限筛掉
    var opened = new Uint8Array(n), y, x;
    for (y = 0; y < H; y++) {
      var ro = y * W, run = 0, start = 0;
      for (x = 0; x <= W; x++) {
        var v = (x < W) ? bin[ro + x] : 0;
        if (v) { if (run === 0) start = x; run++; }
        else {
          if (run >= 21) for (var xx = start; xx < start + run; xx++) opened[ro + xx] = 1;
          run = 0;
        }
      }
    }
    var rects = components(opened, W, H, 1), out = [];
    for (var k = 0; k < rects.length; k++) {
      var q = rects[k];
      if (q.w < 32 || q.w > 180 || q.h < 3 || q.h > 26) continue;
      if (q.w / q.h < 3.2) continue;
      out.push(q);
    }
    return out;
  }

  /* 估周期：最小差值的 1.6 倍以内取中位数（缺格产生 2step/3step，不影响最小簇） */
  function estStep(vals, lo) {
    lo = lo || 20;
    var v = vals.slice().sort(function (a, b) { return a - b; });
    var uniq = [];
    for (var i = 0; i < v.length; i++) if (!i || v[i] !== v[i - 1]) uniq.push(v[i]);
    var d = [];
    for (var j = 1; j < uniq.length; j++) if (uniq[j] - uniq[j - 1] >= lo) d.push(uniq[j] - uniq[j - 1]);
    if (!d.length) return null;
    d.sort(function (a, b) { return a - b; });
    var small = d.filter(function (x) { return x <= d[0] * 1.6; });
    return small.length ? median(small) : null;
  }

  /* 按步距归到整数索引（以最小值为基准，避免绝对相位漂移） */
  function cluster1d(vals, step) {
    var v = vals.slice().sort(function (a, b) { return a - b; });
    var base = v[0], tol = step * 0.3, groups = {};
    for (var i = 0; i < v.length; i++) {
      var k = Math.round((v[i] - base) / step);
      var cands = [k, k - 1, k + 1];
      for (var c = 0; c < cands.length; c++) {
        var g = groups[cands[c]];
        if (g && Math.abs(v[i] - median(g)) <= tol) { k = cands[c]; break; }
      }
      (groups[k] = groups[k] || []).push(v[i]);
    }
    return groups;
  }

  function detectGridBars(id) {
    var W = id.width, H = id.height, bars = qualityBars(id);
    if (bars.length < 8) return { boxes: [], why: '品质条仅 ' + bars.length + ' 条（<8）' };

    var bw = median(bars.map(function (b) { return b.w; }));
    var bots = bars.map(function (b) { return b.y + b.h; });
    var stepX = estStep(bars.map(function (b) { return b.x; }));
    var stepY = estStep(bots);
    if (stepX && stepX < bw) stepX = estStep(bars.map(b => b.x), Math.floor(bw * .9));
    if (!stepX) return { boxes: [], why: '拍不出横向步距' };
    // 卡片是正方形（手机 100、宽屏 51），行列步距必然一致；纵向差 >3px 视为被假条带偏
    var stepYFixed = false;
    if (!stepY || Math.abs(stepY - stepX) > 3) { stepY = stepX; stepYFixed = true; }

    var gx = cluster1d(bars.map(function (b) { return b.x; }), stepX);
    var gy = cluster1d(bots, stepY);
    var rowK = [], colK = [], kk;
    for (kk in gy) if (gy[kk].length >= 3) rowK.push(+kk);
    for (kk in gx) if (gx[kk].length >= 2) colK.push(+kk);
    rowK.sort(function (a, b) { return a - b; });
    colK.sort(function (a, b) { return a - b; });
    if (rowK.length < 2 || colK.length < 2) {
      return { boxes: [], why: '行支撑 ' + rowK.length + ' / 列支撑 ' + colK.length + ' 不足' };
    }

    var y0 = median(gy[rowK[0]]), x0 = median(gx[colK[0]]);
    var ratio = bw / stepX, side, pad;
    if (ratio >= 0.90) { side = Math.round(stepX); pad = 0; }
    else { side = Math.round(bw + 2); pad = 1; }
    if (side < 30) return { boxes: [], why: '卡片边长仅 ' + side + 'px（<30），物理不可读' };

    var nrow = rowK[rowK.length - 1] - rowK[0] + 1;
    var ncol = colK[colK.length - 1] - colK[0] + 1;
    var gco = grayOf(id);
    // 背景取全图中位灰度（物品区是浅灰渐变，中位足够）
    var sample = [];
    for (var si = 0; si < gco.length; si += 97) sample.push(gco[si]);
    var bg = median(sample);

    var boxes = [], emptyThr = 0.10;
    for (var ry = 0; ry < nrow; ry++) {
      var bottom = y0 + ry * stepY;
      for (var cx = 0; cx < ncol; cx++) {
        const hits = gx[colK[0] + cx];
        var left = (hits && hits.length >= 2 ? median(hits) : x0 + cx * stepX) - pad;
        var x1 = Math.round(left), y1 = Math.round(bottom - side);
        var x2 = x1 + side, y2 = y1 + side;
        if (x1 < 2 || y1 < 2 || x2 > W - 2 || y2 > H - 2) continue;
        // 空位剔除：整格几乎就是背景色
        var cnt = 0, tot = 0;
        for (var yy = y1; yy < y2; yy++) {
          var ro2 = yy * W;
          for (var xx2 = x1; xx2 < x2; xx2++) { tot++; if (Math.abs(gco[ro2 + xx2] - bg) > 30) cnt++; }
        }
        if (!tot || cnt / tot < emptyThr) continue;
        boxes.push({ row: ry + 1, col: cx + 1, x: x1, y: y1, w: side, h: side });
      }
    }
    if (boxes.length < 8) return { boxes: [], why: '枚举后仅 ' + boxes.length + ' 格' };
    return {
      boxes: boxes,
      meta: {
        step_x: Math.round(stepX * 10) / 10, step_y: Math.round(stepY * 10) / 10,
        bar_w: Math.round(bw), side: side, cols: ncol, rows: nrow,
        step_y_fixed: stepYFixed, bars: bars.length, locator: 'quality-bar',
        cells_total: nrow * ncol
      }
    };
  }

  /* 末行完整度 = 末行格数 / 总列数（对应 Python 版 _last_row_fill） */
  /* 新增末行是否真是卡片行（对应 Python 版 _last_row_is_cards）。
     底部导航图标也是圆角方块，会被轮廓法当卡片；实测竖屏真机样本导航行 4/5 格，
     完整度正好 0.80 == fillMin，光靠「末行是否完整」挡不住。
     判据 = 行底 > 0.94 图高 且 有条格数 < 半数 → 非卡片行。
     单看「有没有品质条」不够：导航里被选中的那格（物品栏）是红白高亮块，
     qualityBars 会在它上面误检出 2 条。 */
  function lastRowIsCards(id, boxes, rowNo) {
    var row = boxes.filter(function (b) { return b.row === rowNo; });
    if (!row.length) return false;
    var withBar = 0;
    row.forEach(function (b) {
      var sub = cropRGBA(id, b.x, b.y, b.w, b.h);
      if (sub && qualityBars(sub).length) withBar++;
    });
    var bottom = 0;
    row.forEach(function (b) { if (b.y + b.h > bottom) bottom = b.y + b.h; });
    if (bottom / id.height > 0.94 && withBar * 2 < row.length) return false;
    return withBar > 0;
  }

  function lastRowFill(boxes) {
    if (!boxes.length) return { n: 0, fill: 0 };
    var cnt = {}, last = 0, cols = 0;
    boxes.forEach(function (b) {
      cnt[b.row] = (cnt[b.row] || 0) + 1;
      if (b.row > last) last = b.row;
      if (b.col > cols) cols = b.col;
    });
    var n = cnt[last] || 0;
    return { n: n, fill: cols ? n / cols : 0 };
  }

  /* 双档位提格取优。
     原版固定按「底部 12% 是导航栏」裁掉，这个假设只在原尺寸整屏截图成立：
     实测把底部导航裁掉后（1150×808）仍按 0.88 裁，最后一行整排被切，30 格只剩 25。
     但**不能取「格数多者」**：带导航时 1.0 档会把只剩半截的末行也收进来
     （实测 总览1/2 35→37，末行 2/5；总览3 34→36，末行 2/5；70% 缩放 35→38，末行 3/5），
     半截格本身读不出内容，收进来只是噪音。真丢失的那一档末行是满的（去导航样本 6 行全满）。
     故判据：1.0 档格数更多 **且** 末行完整度 >= 0.80 **且** 格宽与 0.88 档一致，才采用。 */
  function detectGridBest(id, dropBottom, fillMin) {
    dropBottom = dropBottom || DROP_BOTTOM;
    fillMin = fillMin || 0.80;
    var a = detectGridOnce(id, dropBottom);
    var b = detectGridOnce(id, 1.0);
    if (!b.length || b.length <= a.length) return a;
    if (lastRowFill(b).fill < fillMin) return a;
    /* 末行若是底部导航图标：只删这一行，其余保留。
       不能整档退回 a —— 真机竖屏样本的 0.88 档会连带丢掉上方那行真材料卡片。 */
    var lastRow = 0;
    b.forEach(function (o) { if (o.row > lastRow) lastRow = o.row; });
    if (!lastRowIsCards(id, b, lastRow)) {
      var trimmed = b.filter(function (o) { return o.row !== lastRow; });
      return trimmed.length > a.length ? trimmed : a;
    }
    var bwA = a.length ? Math.round(median(a.map(function (o) { return o.w; }))) : 0;
    var bwB = Math.round(median(b.map(function (o) { return o.w; })));
    if (bwA && Math.abs(bwB - bwA) > Math.max(2, bwA * 0.05)) return a;
    return b;
  }

  function detectGrid(id, dropBottom) {
    return detectGridBest(id, dropBottom);
  }

  /* 带版式分流的提格：轮廓法格宽 <60 时改用品质条锚点（对应 Python 版 scan 的分流）。
     返回 {boxes, locator, mode, barMeta}；mode 按列数判定（>=12 为宽屏版式），
     不能用格宽 —— 70% 缩放的竖屏图格宽只有 69，按格宽判会把它误当宽屏。 */
  function detectGridEx(id) {
    var byContour = detectGrid(id);
    var cw = byContour.length ? Math.round(median(byContour.map(function (o) { return o.w; }))) : 0;
    if (byContour.length && cw >= 60) {
      var cc = Math.max.apply(null, byContour.map(function (o) { return o.col; }));
      return { boxes: byContour, locator: 'contour', mode: cc >= 12 ? 'wide' : 'portrait', barMeta: null };
    }
    var byBar = detectGridBars(id);
    if (byBar.boxes.length) {
      return { boxes: byBar.boxes, locator: 'quality-bar',
               mode: 'wide', barMeta: byBar.meta };
    }
    var cc2 = byContour.length ? Math.max.apply(null, byContour.map(function (o) { return o.col; })) : 0;
    return { boxes: byContour, locator: 'contour',
             mode: cc2 >= 12 ? 'wide' : 'portrait', barMeta: null };
  }

  /* ================= 颜色 ================= */

  function hueOfRgb(r, g, b) {
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) return 0;
    var d = mx - mn, h;
    if (mx === r) h = (60 * ((g - b) / d) + 360) % 360;
    else if (mx === g) h = 60 * ((b - r) / d) + 120;
    else h = 60 * ((r - g) / d) + 240;
    return h;
  }

  /* OpenCV 的 H 是 0~179（度/2，四舍五入），Python 侧再用 *2 还原成偶数。
     逐像素投票必须照这个量化来，否则边界像素归类不同（实测蓝边箱 blue 少 1~9 个，
     正好卡在 60 的阈值下）。 */
  function hueQ(h) { return Math.round(h / 2) * 2; }

  function bandOfHue(h) {
    if (h < 24 || h > 336) return 'red';
    if (h >= 28 && h <= 66) return 'yellow';
    if (h >= 170 && h <= 230) return 'blue';
    if (h >= 250 && h <= 310) return 'purple';
    return null;
  }

  /* 宽屏放宽版色相带（只在 mode==='wide' 用）。
     实测 PC 样本里芯尘 334.9、战斗数据 238.7 落在窄带外，但 contentColors
     票数仍明确指向正确资源；手机版继续用窄带（金标准 3 张靠窄带零差异）。 */
  function bandOfHueWide(h) {
    if (h === null || h === undefined) return null;
    if (h < 28 || h > 330) return 'red';
    if (h >= 24 && h <= 72) return 'yellow';
    if (h >= 165 && h <= 248) return 'blue';
    if (h >= 255 && h <= 315) return 'purple';
    return null;
  }

  /* 取 rect 内一块的 ImageData（复用全图 ImageData，避免重复 drawImage） */
  function cropRGBA(id, rx, ry, rw, rh) {
    rx = Math.max(0, rx | 0); ry = Math.max(0, ry | 0);
    rw = Math.min(id.width - rx, rw | 0); rh = Math.min(id.height - ry, rh | 0);
    if (rw <= 0 || rh <= 0) return null;
    var out = new Uint8ClampedArray(rw * rh * 4);
    for (var y = 0; y < rh; y++) {
      var s = ((ry + y) * id.width + rx) * 4;
      out.set(id.data.subarray(s, s + rw * 4), y * rw * 4);
    }
    return { data: out, width: rw, height: rh };
  }

  /* 中间横条平均色 + 色相投票（对应 strip_stats，band=40%~60%） */
  function stripStats(id, rect) {
    var h = rect[3];
    var y1 = Math.floor(h * 0.40), y2 = Math.floor(h * 0.60);
    var sub = cropRGBA(id, rect[0], rect[1] + y1, rect[2], y2 - y1);
    if (!sub) return { mean: null, sat: 0, hue: null, votes: {} };

    var d = sub.data, n = sub.width * sub.height;
    var sr = 0, sg = 0, sb = 0, cnt = 0;
    var hueList = new Float32Array(n), hn = 0;
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      var R = d[p], G = d[p + 1], B = d[p + 2];
      var mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (!(mx > 50 && mn < 210)) continue;      // 去太黑太白
      sr += R; sg += G; sb += B; cnt++;
      hueList[hn++] = hueQ(hueOfRgb(R, G, B));
    }
    if (cnt < 20) return { mean: null, sat: 0, hue: null, votes: {} };

    var r = sr / cnt, g = sg / cnt, b = sb / cnt;
    var mmx = Math.max(r, g, b);
    var sat = mmx === 0 ? 0 : (mmx - Math.min(r, g, b)) / mmx;
    var votes = { red: 0, yellow: 0, blue: 0, purple: 0 };
    for (var k = 0; k < hn; k++) {
      var hh = hueList[k];
      if (hh < 24 || hh > 336) votes.red++;
      else if (hh >= 28 && hh <= 66) votes.yellow++;
      else if (hh >= 170 && hh <= 230) votes.blue++;
      else if (hh >= 250 && hh <= 310) votes.purple++;
    }
    return { mean: [r, g, b], sat: sat, hue: hueOfRgb(r, g, b), votes: votes };
  }

  /* 品质条色相：格底 94% 高、25% 宽处取 5x5 均值 */
  function barHue(id, rect) {
    var h = rect[3], w = rect[2];
    var yy = Math.min(h - 3, Math.floor(h * 0.94));
    var xx = Math.floor(w * 0.25);
    var sub = cropRGBA(id, rect[0] + xx - 2, rect[1] + yy - 2, 5, 5);
    if (!sub) return null;
    var d = sub.data, n = sub.width * sub.height, r = 0, g = 0, b = 0;
    for (var i = 0, p = 0; i < n; i++, p += 4) { r += d[p]; g += d[p + 1]; b += d[p + 2]; }
    if (!n) return null;
    return Math.round(hueOfRgb(r / n, g / n, b / n) * 10) / 10;
  }

  /* 内容色统计（对应 contentCounts：右上区 x30~95% / y8~56%） */
  function contentColors(id, rect) {
    var x1 = Math.floor(rect[2] * 0.30), x2 = Math.floor(rect[2] * 0.95);
    var y1 = Math.floor(rect[3] * 0.08), y2 = Math.floor(rect[3] * 0.56);
    var sub = cropRGBA(id, rect[0] + x1, rect[1] + y1, x2 - x1, y2 - y1);
    var out = { red: 0, yellow: 0, blue: 0, purple: 0 };
    if (!sub) return out;
    var d = sub.data, n = sub.width * sub.height;
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      var R = d[p], G = d[p + 1], B = d[p + 2];
      var mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (mx <= 70) continue;
      if ((mx - mn) / mx <= 0.353) continue;
      var hh = hueQ(hueOfRgb(R, G, B));
      if (hh < 24 || hh > 336) out.red++;
      else if (hh >= 28 && hh <= 66) out.yellow++;
      else if (hh >= 170 && hh <= 230) out.blue++;
      else if (hh >= 250 && hh <= 310) out.purple++;
    }
    return out;
  }

  /* 图标区蓝色像素（对应 iconScore 前置的 counts 门槛） */
  function iconBluePx(id, rect) {
    var roiH = Math.floor(rect[3] * 0.90) - 2 - 2;
    var sub = cropRGBA(id, rect[0] + 2, rect[1] + 2, rect[2] - 4, roiH);
    if (!sub || !sub.width) return 0;
    var d = sub.data, n = sub.width * sub.height, cnt = 0;
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      var R = d[p], G = d[p + 1], B = d[p + 2];
      var mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (mx === 0) continue;
      if (mn / mx >= 0.647) continue;            // 低饱和（对应 OpenCV S ≤ 90）
      var hh = hueQ(hueOfRgb(R, G, B));
      if (hh >= 170 && hh <= 230 && mx > 60) cnt++;
    }
    return cnt;
  }

  /* 右上角红点 = 未读标记（对应 Python 版 unread_dot，B8）。
     实测：红点外接恒为格宽的 12%~17%，质心恒在 rx≈0.88~0.97 / ry≈0.06~0.08
     （宽屏 51px 格：6×6 / 面积 30 / rx 0.93；竖屏 101px 格：12×9 / 面积 69 / rx 0.88）。
     故尺寸门槛按格宽归一，绝不能写死 px —— 写死 w<=10 会在竖屏漏掉 12px 的。
     位置门槛（右上角）是分辨「红点」与「图标主体大红块」的唯一可靠判据：
     后者质心 ry 0.30~0.50、面积 172~582。 */
  function unreadDot(id, rect) {
    var empty = { isUnread: false, area: 0, at: null };
    var sub = cropRGBA(id, rect[0], rect[1], rect[2], rect[3]);
    if (!sub) return empty;
    var w = sub.width, h = sub.height, d = sub.data;
    if (w < 12 || h < 12) return empty;
    var side = Math.min(w, h);
    var wcap = Math.max(10, Math.round(side * 0.18));       // 51→10  101→18
    var acap = Math.max(80, Math.round(0.025 * side * side)); // 51→80  101→255
    var n = w * h, mask = new Uint8Array(n), i, p;
    for (i = 0, p = 0; i < n; i++, p += 4) {
      var R = d[p], G = d[p + 1], B = d[p + 2];
      var mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (!(mx >= 100)) continue;                          // V >= 100
      if (mx === 0 || 255 * (mx - mn) / mx < 120) continue; // S >= 120
      var hh = hueQ(hueOfRgb(R, G, B));
      if (hh <= 24 || hh >= 336) mask[i] = 1;              // 红跨 0 两侧
    }
    /* 8 邻域连通域（并查集）。格子最大 100×100，直接扫两遍即可。 */
    var lab = new Int32Array(n);
    var best = empty;
    var next = 0;
    for (var y0 = 0; y0 < h; y0++) {
      for (var x0 = 0; x0 < w; x0++) {
        var idx = y0 * w + x0;
        if (!mask[idx] || lab[idx]) continue;
        next++;
        var stack = [idx], sx = 0, sy = 0, cnt = 0;
        var bx0 = w, bx1 = -1, by0 = h, by1 = -1;
        lab[idx] = next;
        while (stack.length) {
          var cur = stack.pop();
          var cy = (cur / w) | 0, cx = cur - cy * w;
          cnt++; sx += cx; sy += cy;
          if (cx < bx0) bx0 = cx;
          if (cx > bx1) bx1 = cx;
          if (cy < by0) by0 = cy;
          if (cy > by1) by1 = cy;
          for (var dy = -1; dy <= 1; dy++) {
            var ny = cy + dy;
            if (ny < 0 || ny >= h) continue;
            for (var dx = -1; dx <= 1; dx++) {
              var nx = cx + dx;
              if (nx < 0 || nx >= w) continue;
              var ni = ny * w + nx;
              if (mask[ni] && !lab[ni]) { lab[ni] = next; stack.push(ni); }
            }
          }
        }
        var bw = bx1 - bx0 + 1, bhh = by1 - by0 + 1;
        if (cnt < 8 || cnt > acap) continue;
        if (bw > wcap || bhh > wcap) continue;
        if (cnt / (bw * bhh) < 0.35) continue;
        var rx = (sx / cnt) / w, ry = (sy / cnt) / h;
        if (rx < 0.85 || ry > 0.15) continue;
        if (cnt > best.area) {
          best = { isUnread: true, area: cnt, at: [Math.round(rx * 1000) / 1000, Math.round(ry * 1000) / 1000] };
        }
      }
    }
    return best;
  }

  global.NikkeLayout = { components, grayOf, detectGridEx: detectGridEx, imageDataOf: imageDataOf, stripStats: stripStats, contentColors: contentColors, bandOfHue: bandOfHue };
})(self);

/*
 * 纯浏览器 OCR（onnxruntime-web + PP-OCRv6 tiny）
 * ------------------------------------------------------------------
 * 只做一件事：把一张游戏截图变成「一行行文字 + 坐标」。
 * 刻意不依赖任何构建工具，直接 <script> 引入，方便塞进现有页面。
 *
 * 与 Python 版 _mini_ocr.py 一一对应，参数同名，便于两边对照调试。
 */
(function (global) {
  'use strict';

  var DET_LIMIT = 736;      // det 输入短边基准（rapidocr 默认）
  var DET_THRESH = 0.3;     // 概率图二值化
  var DET_DILATE = 9;       // 横向膨胀，把同一行的字连起来
  var REC_H = 48;           // rec 输入高
  var BLANK = 0;

  var state = { det: null, rec: null, dict: null, ready: false };

  /* ---------------- 工具 ---------------- */

  function makeCanvas(w, h) {
    var c = new OffscreenCanvas(1, 1);
    c.width = w; c.height = h;
    return c;
  }

  /* 把任意图源画到 canvas，返回 ImageData */
  function toImageData(src, w, h, smooth) {
    var c = makeCanvas(w, h);
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = !!smooth;
    ctx.imageSmoothingQuality = 'high';
    // 先铺白底：截图可能带透明通道，透明区会被当成黑色
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  /* ImageData → NCHW Float32（RGB，归一化 (x/255-0.5)/0.5） */
  function toNCHW(id) {
    var w = id.width, h = id.height, d = id.data;
    var out = new Float32Array(3 * h * w);
    var hw = h * w;
    for (var i = 0, p = 0; i < hw; i++, p += 4) {
      out[i]        = (d[p]     / 255 - 0.5) / 0.5;
      out[hw + i]   = (d[p + 1] / 255 - 0.5) / 0.5;
      out[hw * 2 + i] = (d[p + 2] / 255 - 0.5) / 0.5;
    }
    return out;
  }

  /* ---------------- 连通域（两遍扫描 + union-find） ---------------- */

  function components(bin, w, h, minArea) {
    var labels = new Int32Array(w * h);
    var parent = [0];
    var next = 1;

    function find(x) {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    }
    function union(a, b) {
      a = find(a); b = find(b);
      if (a !== b) { parent[b] = a; }
    }

    // 第一遍
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = y * w + x;
        if (!bin[i]) continue;
        var up = y > 0 ? labels[i - w] : 0;
        var left = x > 0 ? labels[i - 1] : 0;
        if (!up && !left) {
          parent[next] = next;
          labels[i] = next++;
        } else if (up && left) {
          labels[i] = Math.min(up, left);
          union(up, left);
        } else {
          labels[i] = up || left;
        }
      }
    }

    // 第二遍：归并 + 统计
    var stats = {};
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        var idx = yy * w + xx;
        if (!labels[idx]) continue;
        var root = find(labels[idx]);
        labels[idx] = root;
        var s = stats[root];
        if (!s) {
          s = stats[root] = { x0: xx, y0: yy, x1: xx, y1: yy, n: 0 };
        }
        if (xx < s.x0) s.x0 = xx;
        if (xx > s.x1) s.x1 = xx;
        if (yy < s.y0) s.y0 = yy;
        if (yy > s.y1) s.y1 = yy;
        s.n++;
      }
    }

    var out = [];
    for (var k in stats) {
      var st = stats[k];
      if (st.n < (minArea || 12)) continue;
      out.push({ x: st.x0, y: st.y0, w: st.x1 - st.x0 + 1, h: st.y1 - st.y0 + 1 });
    }
    return out;
  }

  /* ---------------- det ---------------- */

  async function detBoxes(src, limit) {
    // 注意：<img>.width 是 CSS 布局宽度，必须用 naturalWidth 才是像素尺寸
    var sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
    var minSide = Math.min(sw, sh);
    var LIM = limit || DET_LIMIT;              // 逐格识别时传小值，避免小图被无谓放大
    var ratio = minSide < LIM ? LIM / minSide : 1.0;
    var nh = Math.max(32, Math.round(sh * ratio / 32) * 32);
    var nw = Math.max(32, Math.round(sw * ratio / 32) * 32);

    var id = toImageData(src, nw, nh, true);
    var input = new ort.Tensor('float32', toNCHW(id), [1, 3, nh, nw]);
    var res;
    try { res = await state.det.run({ x: input }); } finally { input.dispose(); }
    var prob = res[state.det.outputNames[0]];
    var pm = prob.data;                       // [1,1,nh,nw]

    // 诊断
    var mx = 0, sum = 0, over = 0;
    for (var ii = 0; ii < pm.length; ii++) {
      if (pm[ii] > mx) mx = pm[ii];
      sum += pm[ii];
      if (pm[ii] > DET_THRESH) over++;
    }
    state.diag = { inW: nw, inH: nh, max: mx.toFixed(3), mean: (sum / pm.length).toFixed(4),
                   overRatio: (over / pm.length).toFixed(4), total: pm.length };

    // 二值化 + 横向膨胀
    var bin = new Uint8Array(nw * nh);
    for (var i = 0; i < pm.length; i++) bin[i] = pm[i] > DET_THRESH ? 1 : 0;
    var dHalf = (DET_DILATE - 1) >> 1;
    var dil = new Uint8Array(nw * nh);
    for (var y = 0; y < nh; y++) {
      for (var x = 0; x < nw; x++) {
        if (!bin[y * nw + x]) continue;
        for (var dx = -dHalf; dx <= dHalf; dx++) {
          var xx2 = x + dx;
          if (xx2 >= 0 && xx2 < nw) dil[y * nw + xx2] = 1;
        }
      }
    }

    var sx = sw / nw, sy = sh / nh;
    var rects = components(dil, nw, nh, 12).map(function (b) {
      var pad = Math.round(Math.max(b.w, b.h) * 0.12);
      var X = Math.max(0, Math.round(b.x * sx) - pad);
      var Y = Math.max(0, Math.round(b.y * sy) - pad);
      var W = Math.min(sw - X, Math.round(b.w * sx) + pad * 2);
      var H = Math.min(sh - Y, Math.round(b.h * sy) + pad * 2);
      return { x: X, y: Y, w: W, h: H };
    }).filter(function (b) { return b.w >= 6 && b.h >= 6; });

    // 阅读顺序：先按行（y 容差 12px），再按 x
    rects.sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 12) return a.y - b.y;
      return a.x - b.x;
    });
    Object.keys(res).forEach(function(k) { res[k].dispose(); });
    return rects;
  }

  /* ---------------- rec ---------------- */

  async function recOne(src, box) {
    var nh = REC_H;
    var nw = Math.max(4, Math.round(box.w * nh / box.h));
    var region=cropOf(src, box);
    var id = toImageData(region, nw, nh, true);
    region.width=region.height=1;
    var input = new ort.Tensor('float32', toNCHW(id), [1, 3, nh, nw]);
    var res;
    try { res = await state.rec.run({ x: input }); } finally { input.dispose(); }
    var logits = res[state.rec.outputNames[0]];
    var dims = logits.dims;                  // [1, T, C]
    var T = dims[1], C = dims[2], data = logits.data;

    var txt = '', prev = -1, confSum = 0, charSum=0, charMin=1, charCount=0;
    for (var t = 0; t < T; t++) {
      var base = t * C, best = 0, bestI = 0;
      for (var c = 0; c < C; c++) {
        var v = data[base + c];
        if (v > best) { best = v; bestI = c; }
      }
      confSum += best;
      if (bestI !== BLANK && bestI !== prev) {
        var ch = state.dict[bestI - 1];
        if (ch != null) {txt += ch;charSum+=best;charMin=Math.min(charMin,best);charCount++;}
      }
      prev = bestI;
    }
    Object.keys(res).forEach(function(k) { res[k].dispose(); });
    return { text: txt, conf: confSum / Math.max(1, T), charConf:charSum/Math.max(1,charCount), minCharConf:charCount?charMin:0 };
  }

  /* 从任意图源裁一块，返回可直接 drawImage 的 canvas */
  function cropOf(src, box) {
    var c = makeCanvas(box.w, box.h);
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return c;
  }

  /* ---------------- 文本归一化 ----------------
   * OCR 会把 x 认成 ￥ / X / × / 艾，全角数字也要转半角。
   * 与 Python 端 inv_scan.norm_count_text() 保持一致。
   */
  var X_ALIASES = 'xX×￥¥艾乂';

  function normalizeText(t) {
    var out = '';
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      out += X_ALIASES.indexOf(ch) >= 0 ? 'x' : ch;
    }
    // 全角数字/逗号 → 半角
    return out.replace(/[０-９，]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    });
  }

  /* ---------------- 对外 ---------------- */

  async function init(opts) {
    opts = opts || {};
    var base = opts.base || './';
    ort.env.wasm.numThreads = 1;             // 单线程，免 COOP/COEP
    ort.env.wasm.wasmPaths = base;
    // wasm 预压缩（CF Pages 25 MiB 单文件上限）：原始 wasm 直接走原逻辑，gzip 时浏览器原生解压
    var wasmResp = await fetch(base + 'ort-wasm-simd-threaded.jsep.wasm');
    if (!wasmResp.ok) throw new Error('wasm 加载失败: ' + wasmResp.status);
    var wasmBuf = await wasmResp.arrayBuffer();
    if (wasmBuf.byteLength > 2 && new DataView(wasmBuf).getUint16(0, true) === 0x8b1f) {
      wasmBuf = await new Response(
        new Blob([wasmBuf]).stream().pipeThrough(new DecompressionStream('gzip'))
      ).arrayBuffer();
    }
    ort.env.wasm.wasmBinary = wasmBuf;
    var t0 = Date.now();
    var detP = base + '../models/' + (opts.det || 'PP-OCRv6_det_tiny.onnx');
    var recP = base + '../models/' + (opts.rec || 'PP-OCRv6_rec_tiny.onnx');
    if (!opts.recognitionOnly && !state.det) state.det = await ort.InferenceSession.create(detP, { executionProviders: ['wasm'] });
    if (!state.rec) state.rec = await ort.InferenceSession.create(recP, { executionProviders: ['wasm'] });
    // tiny 6904 字 / small 18708 字，两套字典不能混用
    state.dict = /small/i.test(recP)
      ? (global.NIKKE_DICT_SMALL || [])
      : (global.NIKKE_DICT || []);
    if (state.dict.length !== 18708) throw new Error('识别字典版本不匹配');
    state.ready = true;
    return { ms: Date.now() - t0, dictSize: state.dict.length, detP: detP, recP: recP };
  }

  async function recognize(src, opts) {
    if (!state.ready) throw new Error('OCR 未初始化');
    opts = opts || {};
    var t0 = Date.now();
    var boxes = await detBoxes(src, opts.detLimit);
    var t1 = Date.now();
    var lines = [];
    for (var i = 0; i < boxes.length; i++) {
      var r = await recOne(src, boxes[i]);
      if (r.text.trim()) {
        lines.push({ text: r.text, norm: normalizeText(r.text), conf: r.conf, charConf:r.charConf, minCharConf:r.minCharConf, box: boxes[i] });
      }
    }
    return { lines: lines, detMs: t1 - t0, recMs: Date.now() - t1 };
  }

  global.NikkeOCRWeb = {
    init: init, recognize: recognize, normalizeText: normalizeText, state: state,
    detBoxes: detBoxes, recOne: recOne
  };
})(self);

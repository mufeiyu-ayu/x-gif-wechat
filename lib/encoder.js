/* X 单 GIF 助手 - 纯浏览器 GIF89a 自适应编码器 (exposes window.__XGifEncoder) */
(function (root) {
  'use strict';

  var MAX_DURATION_SEC = 12.0;
  var SEEK_TIMEOUT_MS = 1500;
  var META_TIMEOUT_MS = 10000;
  var MAX_SINGLE_FRAME_PIXELS = 480 * 480; // 单帧像素上限（防超长竖屏视频高内存）
  var MAX_CAPTURE_DIM = 640; // 单边采集像素上限
  var MAX_TOTAL_CACHE_PIXELS = 16 * 1024 * 1024; // 全帧缓存总像素上限（~64 MiB RGBA）

  var PRESETS = {
    sticker: {
      name: 'sticker',
      label: '表情包',
      maxBytes: 950 * 1024, // 严格 <= 950 KB（微信/QQ 1MB 表情包安全线）
      preferredMinWidth: 120,
      hardMinWidth: 72,
      minFps: 5,
      forceMinFps: 4,
      minColors: 32,
    },
    hd: {
      name: 'hd',
      label: '高清动图',
      maxBytes: Math.floor(4.5 * 1024 * 1024), // 严格 <= 4.5 MB（微信/QQ 5MB 动图安全线）
      preferredMinWidth: 180,
      hardMinWidth: 96,
      minFps: 6,
      forceMinFps: 4,
      minColors: 32,
    },
  };

  // 4x4 归一化 Bayer 矩阵，范围 [-0.5, +0.5]
  var BAYER_4X4 = [
    [-0.5, 0.0, -0.375, 0.125],
    [0.25, -0.25, 0.375, -0.125],
    [-0.3125, 0.1875, -0.4375, 0.0625],
    [0.4375, -0.0625, 0.3125, -0.1875],
  ];

  function getGifenc() {
    var g = (typeof window !== 'undefined' && window.__Gifenc) || (root && root.__Gifenc);
    if (!g && typeof require === 'function') {
      try {
        g = require('./gifenc-bundle.js');
      } catch (_) {
        // ignore in browser
      }
    }
    if (!g || typeof g.GIFEncoder !== 'function') {
      throw new Error('gifenc-bundle.js 未加载，找不到 window.__Gifenc');
    }
    return g;
  }

  function toEven(n, minVal) {
    var v = Math.floor(n / 2) * 2;
    if (minVal && v < minVal) v = Math.ceil(minVal / 2) * 2;
    return Math.max(2, v);
  }

  function toStep8(n, minVal, maxVal) {
    var v = Math.floor(n / 8) * 8;
    if (v < minVal) v = toEven(minVal, 2);
    if (v > maxVal) v = toEven(maxVal, 2);
    return toEven(v, 2);
  }

  function calcEvenHeight(srcW, srcH, targetW) {
    return toEven(Math.round((srcH * targetW) / srcW), 2);
  }

  function yieldToUi() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  // 厘秒(10ms)误差累积帧延时计算，消除非整除帧率(如 7/8/12fps)导致的时长漂移
  function computeCentisecondDelays(frameCount, fps, duration) {
    var delaysMs = new Array(frameCount);
    var accCs = 0;
    var totalCs = (duration > 0 ? duration : frameCount / fps) * 100;
    for (var i = 0; i < frameCount; i++) {
      var targetCs = Math.round(((i + 1) * totalCs) / frameCount);
      var cs = Math.max(2, targetCs - accCs);
      accCs += cs;
      delaysMs[i] = cs * 10; // gifenc 内部按 delay / 10 四舍五入写入厘秒
    }
    return {
      delaysMs: delaysMs,
      totalDuration: Number((accCs / 100).toFixed(2)),
    };
  }

  // 分块转 Base64 DataURL，避免大文件 String.fromCharCode(...arr) 触发调用栈溢出
  function uint8ArrayToDataUrl(bytes, mime) {
    var type = mime || 'image/gif';
    if (typeof Buffer !== 'undefined' && typeof btoa !== 'function') {
      return 'data:' + type + ';base64,' + Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    var CHUNK = 0x8000;
    var parts = [];
    for (var i = 0; i < bytes.length; i += CHUNK) {
      var sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      var str = '';
      for (var j = 0; j < sub.length; j++) {
        str += String.fromCharCode(sub[j]);
      }
      parts.push(str);
    }
    return 'data:' + type + ';base64,' + btoa(parts.join(''));
  }

  function pickInitialPlan(srcW, srcH, duration, presetCfg) {
    var isSticker = presetCfg.name === 'sticker';
    var fps;
    var colors;
    var captureMaxW;

    if (isSticker) {
      fps = duration <= 3 ? 10 : duration <= 6 ? 8 : duration <= 10 ? 7 : 6;
      colors = duration <= 3 ? 96 : duration <= 10 ? 64 : 48;
      captureMaxW = duration <= 2.5 ? 440 : duration <= 5 ? 320 : duration <= 9 ? 256 : 208;
    } else {
      fps = duration <= 4 ? 12 : duration <= 10 ? 10 : 8;
      colors = duration <= 4 ? 256 : duration <= 10 ? 128 : 96;
      captureMaxW = duration <= 3.5 ? 640 : duration <= 8.5 ? 440 : 384;
    }

    var aspect = srcH / srcW;
    var estFrames = Math.max(2, Math.round(duration * fps));

    // 限制采集缓存像素预算：单边 <= 640、单帧 <= 480*480、总缓冲 <= ~64 MiB RGBA
    var captureW = Math.min(toEven(srcW, 2), captureMaxW, MAX_CAPTURE_DIM);
    if (aspect > 0 && captureW * aspect > MAX_CAPTURE_DIM) {
      captureW = toEven(Math.floor(MAX_CAPTURE_DIM / aspect), 2);
    }
    var maxFramePixels = Math.min(
      MAX_SINGLE_FRAME_PIXELS,
      Math.max(64 * 64, Math.floor(MAX_TOTAL_CACHE_PIXELS / estFrames))
    );
    if (aspect > 0 && captureW * (captureW * aspect) > maxFramePixels) {
      captureW = toEven(Math.floor(Math.sqrt(maxFramePixels / aspect)), 2);
    }
    if (captureW < 2) captureW = 2;

    var bayerStrength = 6;
    var diffThresh = 12;

    // 实测 gifenc + bayer(6) + diff(12) 的经验每像素帧字节率 (bppf)
    var estBppf = colors >= 200 ? 0.44 : colors >= 96 ? 0.37 : 0.34;
    var estW = Math.sqrt((presetCfg.maxBytes * 0.9) / (estFrames * aspect * estBppf));
    var initMinW = Math.min(captureW, presetCfg.hardMinWidth);
    var initWidth = toStep8(estW, initMinW, captureW);

    return {
      captureW: captureW,
      baseFps: fps,
      width: initWidth,
      fps: fps,
      colors: colors,
      bayerStrength: bayerStrength,
      diffThresh: diffThresh,
    };
  }

  /**
   * 核心 GIF89a 编码函数（支持传入 RGBA 帧数组或按索引拉取帧的回调函数以降低内存峰值）
   * @param {Uint8Array[] | Uint8ClampedArray[] | function(number): (Uint8Array|Uint8ClampedArray)} frameSource
   * @param {number} frameCount
   * @param {number} width
   * @param {number} height
   * @param {number} fps
   * @param {object} [options]
   */
  async function encodeRgbaFramesAsync(frameSource, frameCount, width, height, fps, options) {
    var gifenc = getGifenc();
    var opts = options || {};
    var maxColors = Math.max(4, Math.min(256, opts.maxColors || 64));
    var bayerStrength = typeof opts.bayerStrength === 'number' ? opts.bayerStrength : 6;
    var diffThresh = typeof opts.diffThresh === 'number' ? opts.diffThresh : 12;
    var onFrameProgress = typeof opts.onFrameProgress === 'function' ? opts.onFrameProgress : null;
    var yieldEvery = typeof opts.yieldEvery === 'number' ? opts.yieldEvery : 12;

    var getFrame = typeof frameSource === 'function'
      ? frameSource
      : function (idx) { return frameSource[idx]; };

    var pixelCount = width * height;
    var frameBytes = pixelCount * 4;

    // 1. 全时间轴均匀抽样最多 12 帧生成全局调色板（强制包含首帧与尾帧），预留 1 个透明索引位
    var maxSample = Math.min(12, frameCount);
    var sampleIndices = [];
    if (maxSample <= 1) {
      sampleIndices.push(0);
    } else {
      var seenSample = {};
      for (var s = 0; s < maxSample; s++) {
        var sampleIdx = Math.round((s * (frameCount - 1)) / (maxSample - 1));
        if (!seenSample[sampleIdx]) {
          seenSample[sampleIdx] = true;
          sampleIndices.push(sampleIdx);
        }
      }
    }
    var MAX_SAMPLE_PIXELS = 65536;
    var perFrameSamples = Math.min(pixelCount, Math.floor(MAX_SAMPLE_PIXELS / sampleIndices.length));
    var sampleBuf = new Uint8Array(sampleIndices.length * perFrameSamples * 4);
    // 每个像素区间取一个样本。固定种子保证可复现，区间内错开采样避免与条纹周期重合。
    var seed = 0x9e3779b9;
    var writeOff = 0;
    var seen565 = new Uint8Array(65536);
    var unique565 = 0;
    for (var si = 0; si < sampleIndices.length; si++) {
      var sf = getFrame(sampleIndices[si]);
      for (var n = 0; n < perFrameSamples; n++) {
        var px = n;
        if (perFrameSamples < pixelCount) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          px = Math.floor(((n + seed / 4294967296) * pixelCount) / perFrameSamples);
        }
        var srcOff = px * 4;
        var sr = sf[srcOff];
        var sg = sf[srcOff + 1];
        var sb = sf[srcOff + 2];
        sampleBuf[writeOff] = sr;
        sampleBuf[writeOff + 1] = sg;
        sampleBuf[writeOff + 2] = sb;
        sampleBuf[writeOff + 3] = 255;
        writeOff += 4;
        var k565 = ((sr << 8) & 63488) | ((sg << 2) & 992) | (sb >> 3);
        if (!seen565[k565]) {
          seen565[k565] = 1;
          unique565++;
        }
      }
    }

    var useDiff = frameCount > 1;
    var paletteColors = useDiff ? Math.max(2, maxColors - 1) : maxColors;
    // 当画面色彩离散度极高（>6000 个 rgb565 桶，如噪点/彩带）时改用 rgb444 量化防主线程卡顿
    var quantFormat = unique565 > 6000 ? 'rgb444' : 'rgb565';
    var palette = gifenc.quantize(sampleBuf, paletteColors, { format: quantFormat });
    // 保留仅含真实不透明颜色的调色板给 applyPalette，防止纯黑 [0,0,0] 等像素误映射到透明槽
    var opaquePalette = palette.slice();
    var transparentIndex = palette.length;
    if (useDiff) {
      palette.push([0, 0, 0]);
    }
    var colorDepth = Math.max(2, Math.ceil(Math.log2(Math.max(2, palette.length))));

    // 释放抽样大数组引用
    sampleBuf = null;

    var timing = computeCentisecondDelays(frameCount, fps, opts.duration);
    var delaysMs = timing.delaysMs;
    var gif = gifenc.GIFEncoder();

    var ditherBuf = bayerStrength > 0 ? new Uint8Array(frameBytes) : null;
    var prevIdx = null;
    var prevRgb = null;
    var outIdx = useDiff ? new Uint8Array(pixelCount) : null;

    var lastYield = Date.now();
    if (yieldEvery > 0) await yieldToUi();
    for (var i = 0; i < frameCount; i++) {
      var raw = getFrame(i);
      // 保证传入 applyPalette 的 buffer byteOffset === 0（gifenc 内部用 new Uint32Array(t.buffer)）
      var rgba;
      if (raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength && raw.length === frameBytes) {
        rgba = raw;
      } else {
        rgba = new Uint8Array(frameBytes);
        rgba.set(raw.subarray(0, frameBytes));
      }

      var mapInput = rgba;
      if (bayerStrength > 0) {
        var off = 0;
        for (var y = 0; y < height; y++) {
          var brow = BAYER_4X4[y & 3];
          for (var x = 0; x < width; x++) {
            var d = brow[x & 3] * bayerStrength;
            var r = rgba[off] + d;
            var g = rgba[off + 1] + d;
            var b = rgba[off + 2] + d;
            ditherBuf[off] = r < 0 ? 0 : r > 255 ? 255 : r;
            ditherBuf[off + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
            ditherBuf[off + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
            ditherBuf[off + 3] = 255;
            off += 4;
          }
        }
        mapInput = ditherBuf;
      }

      var idx = gifenc.applyPalette(mapInput, opaquePalette, 'rgb565');

      if (i === 0) {
        if (useDiff) {
          prevIdx = new Uint8Array(idx);
          prevRgb = new Uint8Array(pixelCount * 3);
          for (var p0 = 0; p0 < pixelCount; p0++) {
            var c0 = palette[idx[p0]];
            prevRgb[p0 * 3] = c0[0];
            prevRgb[p0 * 3 + 1] = c0[1];
            prevRgb[p0 * 3 + 2] = c0[2];
          }
        }
        gif.writeFrame(idx, width, height, {
          palette: palette,
          delay: delaysMs[0],
          repeat: 0, // 无限循环（微信/QQ/飞书/TG 通用）
          dispose: 1, // Do Not Dispose：保留画布供后续帧差分叠加
          colorDepth: colorDepth,
        });
      } else {
        for (var p = 0; p < pixelCount; p++) {
          var ci = idx[p];
          if (ci === prevIdx[p]) {
            outIdx[p] = transparentIndex;
          } else if (diffThresh > 0) {
            var p4 = p * 4;
            var p3 = p * 3;
            var dr = rgba[p4] - prevRgb[p3];
            var dg = rgba[p4 + 1] - prevRgb[p3 + 1];
            var db = rgba[p4 + 2] - prevRgb[p3 + 2];
            if (dr < 0) dr = -dr;
            if (dg < 0) dg = -dg;
            if (db < 0) db = -db;
            if (dr + dg + db <= diffThresh) {
              outIdx[p] = transparentIndex;
            } else {
              outIdx[p] = ci;
              prevIdx[p] = ci;
              var c = palette[ci];
              prevRgb[p3] = c[0];
              prevRgb[p3 + 1] = c[1];
              prevRgb[p3 + 2] = c[2];
            }
          } else {
            outIdx[p] = ci;
            prevIdx[p] = ci;
          }
        }
        gif.writeFrame(outIdx, width, height, {
          transparent: true,
          transparentIndex: transparentIndex,
          dispose: 1, // 必须为 1，防止 gifenc 默认 dispose=2 清除背景导致闪烁
          delay: delaysMs[i],
          colorDepth: colorDepth,
        });
      }

      if (onFrameProgress) {
        onFrameProgress(i + 1, frameCount);
      }
      if (yieldEvery > 0 && i + 1 < frameCount && ((i + 1) % yieldEvery === 0 || Date.now() - lastYield >= 32)) {
        await yieldToUi();
        lastYield = Date.now();
      }
    }

    gif.finish();
    var bytes = gif.bytes();
    return {
      bytes: bytes,
      width: width,
      height: height,
      fps: fps,
      frameCount: frameCount,
      duration: timing.totalDuration,
      sizeBytes: bytes.byteLength,
    };
  }

  /**
   * 自适应体积收敛，最多 7 轮（可在浏览器与 Node 测试中共用）
   * @param {{ srcW: number, srcH: number, duration: number, truncated: boolean, captureW?: number, baseFps?: number }} meta
   * @param {function(number, number, number): { frameCount: number, getFrame: function(number): (Uint8Array|Uint8ClampedArray) }} frameProvider
   * @param {'sticker' | 'hd'} presetName
   * @param {function} [onProgress]
   */
  async function adaptiveEncodeFromProvider(meta, frameProvider, presetName, onProgress) {
    var presetCfg = PRESETS[presetName] || PRESETS.sticker;
    var report = function (stage, percent, text) {
      if (typeof onProgress === 'function') {
        try {
          onProgress({
            stage: stage,
            percent: Math.max(0, Math.min(100, Math.round(percent))),
            text: text,
          });
        } catch (_) {
          // ignore progress callback error
        }
      }
    };

    var plan = pickInitialPlan(meta.srcW, meta.srcH, meta.duration, presetCfg);
    var captureW = meta.captureW ? toEven(meta.captureW, 2) : plan.captureW;
    var width = Math.min(plan.width, captureW);
    var fps = meta.baseFps ? Math.min(plan.fps, meta.baseFps) : plan.fps;
    var colors = plan.colors;
    var bayerStrength = plan.bayerStrength;
    var diffThresh = plan.diffThresh;

    var maxBytes = presetCfg.maxBytes;
    var bestValid = null;
    var lastResult = null;
    var maxAttempts = 7;
    var triedUpscale = false;
    var usedPasses = 0;

    for (var attempt = 1; attempt <= maxAttempts; attempt++) {
      usedPasses = attempt;
      // Never exceed the capture budget when a narrow portrait falls below the preferred width.
      width = Math.min(width, captureW);
      var height = calcEvenHeight(meta.srcW, meta.srcH, width);
      var stage = attempt === 1 ? 'encoding' : 'optimizing';
      var basePct = attempt === 1 ? 55 : Math.min(92, 74 + (attempt - 2) * 4);
      var spanPct = attempt === 1 ? 19 : 4;

      report(
        stage,
        basePct,
        attempt === 1
          ? '正在编码 ' + presetCfg.label + ' (' + width + '×' + height + ')...'
          : '正在优化体积 (第 ' + attempt + ' 轮 · ' + width + '×' + height + ')...'
      );

      var provided = frameProvider(width, height, fps);
      var res = await encodeRgbaFramesAsync(
        provided.getFrame,
        provided.frameCount,
        width,
        height,
        fps,
        {
          maxColors: colors,
          duration: meta.duration,
          bayerStrength: bayerStrength,
          diffThresh: diffThresh,
          onFrameProgress: function (done, total) {
            report(
              stage,
              basePct + (done / total) * spanPct,
              attempt === 1
                ? '正在编码 ' + presetCfg.label + ' ' + Math.round((done / total) * 100) + '%'
                : '正在优化体积 (第 ' + attempt + ' 轮) ' + Math.round((done / total) * 100) + '%'
            );
          },
        }
      );

      lastResult = res;

      if (res.sizeBytes <= maxBytes) {
        if (!bestValid || res.width > bestValid.width || (res.width === bestValid.width && res.sizeBytes > bestValid.sizeBytes)) {
          bestValid = res;
        }
        // 首轮若远小于预算(<65%)且还有分辨率余量，仅尝试 1 次正向升清晰度
        if (attempt === 1 && !triedUpscale && res.sizeBytes < maxBytes * 0.65 && width < captureW) {
          triedUpscale = true;
          var upRatio = Math.sqrt((maxBytes * 0.88) / Math.max(1, res.sizeBytes));
          var upW = toStep8(width * upRatio, width, captureW);
          if (upW >= width + 16) {
            width = upW;
            continue;
          }
        }
        break;
      }

      // 如果已经试过正向放大后超限，直接采用之前已达标的最优结果
      if (triedUpscale && bestValid) {
        break;
      }

      if (attempt >= maxAttempts) {
        break;
      }

      // 超限：按经验幂律 S ~ width^1.85 一步预测收敛宽度
      var ratio = (maxBytes * 0.90) / res.sizeBytes;
      var nextW = toStep8(width * Math.pow(ratio, 1 / 1.85), presetCfg.hardMinWidth, captureW);

      if (attempt <= 4) {
        // 前 4 轮：画质优先渐进收敛
        if (nextW < width && nextW >= presetCfg.preferredMinWidth) {
          width = nextW;
        } else if (bayerStrength > 0) {
          bayerStrength = 0;
          if (nextW < width && ratio < 0.84) {
            width = Math.max(
              presetCfg.preferredMinWidth,
              toStep8(width * Math.pow(ratio / 0.87, 1 / 1.85), presetCfg.preferredMinWidth, captureW)
            );
          }
        } else if (fps > presetCfg.minFps) {
          fps = Math.max(presetCfg.minFps, fps - 1);
          if (nextW < width) {
            width = Math.max(presetCfg.preferredMinWidth, nextW);
          }
        } else if (colors > presetCfg.minColors) {
          colors = Math.max(presetCfg.minColors, colors - 16);
        } else if (nextW < width) {
          width = nextW;
        } else {
          width = toEven(Math.max(presetCfg.hardMinWidth, width - 16), 2);
        }
      } else if (attempt === 5) {
        // 第 5->6 轮：强制收敛模式（关抖动 + 最低色数 + 最低帧率 + 幂律直达安全宽）
        var prevFps = fps;
        var prevColors = colors;
        var prevBayer = bayerStrength;
        bayerStrength = 0;
        colors = Math.min(colors, presetCfg.minColors);
        fps = Math.min(fps, presetCfg.forceMinFps);
        diffThresh = Math.max(diffThresh, 16);

        var paramFactor =
          (prevBayer > 0 ? 0.87 : 1.0) *
          (fps / Math.max(1, prevFps)) *
          Math.pow(colors / Math.max(1, prevColors), 0.35);
        var estSizeAtCurW = res.sizeBytes * paramFactor;
        var remRatio = (maxBytes * 0.88) / Math.max(1, estSizeAtCurW);
        if (remRatio < 1) {
          var forcedW = toStep8(width * Math.pow(remRatio, 1 / 1.85), presetCfg.hardMinWidth, captureW);
          width = forcedW < width ? forcedW : toEven(Math.max(presetCfg.hardMinWidth, width - 16), 2);
        } else if (prevFps === fps && prevColors === colors && prevBayer === bayerStrength) {
          width = nextW < width ? nextW : toEven(Math.max(presetCfg.hardMinWidth, width - 16), 2);
        }
      } else {
        // 第 6->7 轮：最终底线强制收敛
        var alreadyAtFloor =
          width <= presetCfg.hardMinWidth &&
          fps <= presetCfg.forceMinFps &&
          colors <= presetCfg.minColors &&
          bayerStrength === 0 &&
          diffThresh >= 18;
        if (alreadyAtFloor) {
          break;
        }
        bayerStrength = 0;
        colors = presetCfg.minColors;
        fps = Math.min(fps, presetCfg.forceMinFps);
        diffThresh = 18;
        width = nextW < width ? Math.max(presetCfg.hardMinWidth, nextW) : presetCfg.hardMinWidth;
      }
    }

    // 严格守住体积上限：绝不返回任何超过 maxBytes 的结果
    if (!bestValid || bestValid.sizeBytes > maxBytes) {
      var limitErr = new Error(
        'GIF 体积超出限制 (' + (lastResult ? lastResult.sizeBytes : 0) + ' > ' + maxBytes + ')'
      );
      limitErr.code = 'EXCEED_SIZE_LIMIT';
      limitErr.sizeBytes = lastResult ? lastResult.sizeBytes : 0;
      limitErr.maxBytes = maxBytes;
      throw limitErr;
    }

    report('optimizing', 98, '正在打包 GIF...');
    return {
      bytes: bestValid.bytes,
      width: bestValid.width,
      height: bestValid.height,
      fps: bestValid.fps,
      frameCount: bestValid.frameCount,
      duration: bestValid.duration,
      sizeBytes: bestValid.sizeBytes,
      truncated: Boolean(meta.truncated),
      passes: usedPasses,
    };
  }

  function waitVideoMetadata(video) {
    return new Promise(function (resolve, reject) {
      if (video.readyState >= 1 && video.videoWidth > 0) {
        resolve();
        return;
      }
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('视频元数据加载超时'));
      }, META_TIMEOUT_MS);

      function cleanup() {
        clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('error', onError);
      }
      function onLoaded() {
        if (done || video.videoWidth <= 0) return;
        done = true;
        cleanup();
        resolve();
      }
      function onError() {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('视频解码失败，浏览器无法读取该 MP4'));
      }

      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('error', onError);
    });
  }

  function attemptSeekOnce(video, clamped) {
    return new Promise(function (resolve, reject) {
      if (video.error) {
        reject(new Error('视频解码出错'));
        return;
      }
      var nearCurrent = Math.abs(video.currentTime - clamped) < 0.005;
      // Chrome 在 currentTime 未变化且帧已就绪、未处于 seeking 状态时不会触发 seeked
      if (nearCurrent && video.readyState >= 2 && !video.seeking) {
        resolve();
        return;
      }
      var waitFirstDecode = (clamped < 0.005 || nearCurrent) && video.readyState < 2;
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanup();
        var err = new Error('视频帧定位超时');
        err.code = 'SEEK_TIMEOUT';
        reject(err);
      }, SEEK_TIMEOUT_MS);

      function cleanup() {
        clearTimeout(timer);
        video.removeEventListener('seeked', onReady);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('error', onErr);
      }
      function onReady() {
        if (settled) return;
        if (video.error) {
          onErr();
          return;
        }
        if (video.readyState < 2 || video.seeking) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      }
      function onErr() {
        if (settled) return;
        settled = true;
        cleanup();
        var err = new Error('视频帧解码失败');
        err.code = 'VIDEO_DECODE_ERROR';
        reject(err);
      }

      video.addEventListener('seeked', onReady);
      video.addEventListener('error', onErr, { once: true });
      if (waitFirstDecode) {
        video.addEventListener('loadeddata', onReady);
        video.addEventListener('canplay', onReady);
      }
      if (!waitFirstDecode || Math.abs(video.currentTime - clamped) >= 0.005) {
        try {
          video.currentTime = clamped;
        } catch (e) {
          if (!settled) {
            settled = true;
            cleanup();
            reject(e instanceof Error ? e : new Error('设置视频播放位置失败'));
          }
        }
      }
    });
  }

  async function seekVideoFrame(video, targetTime) {
    var clamped = Math.max(0, targetTime);
    try {
      await attemptSeekOnce(video, clamped);
    } catch (err) {
      if (err && err.code === 'SEEK_TIMEOUT') {
        // 单帧超时最多重试 1 次（上次监听器已彻底清理防串帧），仍失败则直接拒绝
        var retryTime = clamped > 0.002 ? Math.max(0, clamped - 0.001) : 0;
        await attemptSeekOnce(video, retryTime);
        return;
      }
      throw err;
    }
  }

  /**
   * 将 MP4 二进制转码为适配微信/QQ/飞书/TG 的标准 GIF89a
   * @param {Uint8Array | ArrayBuffer} mp4Input
   * @param {'sticker' | 'hd'} [preset='sticker']
   * @param {function} [onProgress]
   */
  async function convertMp4ToGif(mp4Input, preset, onProgress) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
      throw new Error('convertMp4ToGif 需要在浏览器环境中运行');
    }

    var presetName = preset === 'hd' ? 'hd' : 'sticker';
    var presetCfg = PRESETS[presetName];
    var mp4Bytes = mp4Input instanceof Uint8Array ? mp4Input : new Uint8Array(mp4Input);
    if (!mp4Bytes || mp4Bytes.byteLength === 0) {
      throw new Error('输入的 MP4 数据为空');
    }

    var report = function (stage, percent, text) {
      if (typeof onProgress === 'function') {
        try {
          onProgress({
            stage: stage,
            percent: Math.max(0, Math.min(100, Math.round(percent))),
            text: text,
          });
        } catch (_) {
          // ignore
        }
      }
    };

    var blobUrl = URL.createObjectURL(new Blob([mp4Bytes], { type: 'video/mp4' }));
    var video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';

    var capturedFrames = [];
    var workCanvas = null;

    try {
      report('decoding', 2, '正在加载视频信息...');
      video.src = blobUrl;
      video.load();
      await waitVideoMetadata(video);

      var srcW = video.videoWidth;
      var srcH = video.videoHeight;
      var rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5.0;
      var truncated = rawDuration > MAX_DURATION_SEC;
      var effectiveDuration = Math.min(rawDuration, MAX_DURATION_SEC);

      var initPlan = pickInitialPlan(srcW, srcH, effectiveDuration, presetCfg);
      var captureW = initPlan.captureW;
      var captureH = calcEvenHeight(srcW, srcH, captureW);
      var baseFps = initPlan.baseFps;
      var baseFrameCount = Math.max(2, Math.round(effectiveDuration * baseFps));

      // 单次精确 seek 抽帧并缓存在轻量 Canvas 数组中，后续自适应缩图/降帧零重复 seek
      var maxSeekTime = Math.max(0, effectiveDuration - 0.004);
      for (var i = 0; i < baseFrameCount; i++) {
        var t = baseFrameCount > 1 ? Math.min(maxSeekTime, (i * effectiveDuration) / baseFrameCount) : 0;
        await seekVideoFrame(video, t);
        if (video.error || video.readyState < 2 || video.seeking) {
          throw new Error('视频帧未就绪，无法安全绘制');
        }

        var fc = document.createElement('canvas');
        fc.width = captureW;
        fc.height = captureH;
        var fctx = fc.getContext('2d');
        fctx.imageSmoothingEnabled = true;
        fctx.imageSmoothingQuality = 'high';
        fctx.drawImage(video, 0, 0, captureW, captureH);
        capturedFrames.push({ canvas: fc, time: t });

        report(
          'decoding',
          5 + ((i + 1) / baseFrameCount) * 48,
          '正在解码画面 ' + (i + 1) + '/' + baseFrameCount + '...'
        );
      }

      // 解码完成即释放 video 与 ObjectURL，降低峰值内存占用
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;

      workCanvas = document.createElement('canvas');
      var workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

      var frameProvider = function (targetW, targetH, targetFps) {
        workCanvas.width = targetW;
        workCanvas.height = targetH;
        workCtx.imageSmoothingEnabled = true;
        workCtx.imageSmoothingQuality = 'high';

        // 当目标帧率低于采样帧率时，从已缓存帧中按最近时间点均匀抽帧
        var selected;
        if (targetFps >= baseFps) {
          selected = capturedFrames;
        } else {
          var targetCount = Math.max(2, Math.round(effectiveDuration * targetFps));
          selected = new Array(targetCount);
          var lastIdx = capturedFrames.length - 1;
          for (var k = 0; k < targetCount; k++) {
            var approxIdx = Math.min(lastIdx, Math.round(k * baseFrameCount / targetCount));
            selected[k] = capturedFrames[approxIdx];
          }
        }

        return {
          frameCount: selected.length,
          getFrame: function (idx) {
            workCtx.clearRect(0, 0, targetW, targetH);
            workCtx.drawImage(selected[idx].canvas, 0, 0, targetW, targetH);
            return workCtx.getImageData(0, 0, targetW, targetH).data;
          },
        };
      };

      var encoded = await adaptiveEncodeFromProvider(
        {
          srcW: srcW,
          srcH: srcH,
          duration: effectiveDuration,
          truncated: truncated,
          captureW: captureW,
          baseFps: baseFps,
        },
        frameProvider,
        presetName,
        onProgress
      );

      var gifBlob = new Blob([encoded.bytes], { type: 'image/gif' });
      var dataUrl = uint8ArrayToDataUrl(encoded.bytes, 'image/gif');
      report('optimizing', 100, '转码完成');

      return {
        bytes: encoded.bytes,
        blob: gifBlob,
        dataUrl: dataUrl,
        width: encoded.width,
        height: encoded.height,
        fps: encoded.fps,
        frameCount: encoded.frameCount,
        duration: encoded.duration,
        sizeBytes: encoded.sizeBytes,
        truncated: encoded.truncated,
      };
    } finally {
      if (blobUrl) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
          URL.revokeObjectURL(blobUrl);
        } catch (_) {
          // ignore
        }
      }
      for (var c = 0; c < capturedFrames.length; c++) {
        capturedFrames[c].canvas.width = 0;
        capturedFrames[c].canvas.height = 0;
      }
      capturedFrames = [];
      if (workCanvas) {
        workCanvas.width = 0;
        workCanvas.height = 0;
      }
    }
  }

  var api = {
    convertMp4ToGif: convertMp4ToGif,
    encodeRgbaFramesAsync: encodeRgbaFramesAsync,
    adaptiveEncodeFromProvider: adaptiveEncodeFromProvider,
    computeCentisecondDelays: computeCentisecondDelays,
    uint8ArrayToDataUrl: uint8ArrayToDataUrl,
    pickInitialPlan: pickInitialPlan,
    PRESETS: PRESETS,
  };

  if (typeof window !== 'undefined') window.__XGifEncoder = api;
  if (root && typeof root === 'object') root.__XGifEncoder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));

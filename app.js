(() => {
  "use strict";

  // ---------- DOM ----------
  const drawCanvas = document.getElementById("drawCanvas");
  const ctx = drawCanvas.getContext("2d");

  const xtCanvas = document.getElementById("xtCanvas");
  const ytCanvas = document.getElementById("ytCanvas");
  const scopeCanvas = document.getElementById("scopeCanvas");

  const undoBtn = document.getElementById("undoBtn");
  const undoStepsInput = document.getElementById("undoSteps");
  const clearBtn = document.getElementById("clearBtn");

  const samplesPerSegmentSlider = document.getElementById("samplesPerSegment");
  const samplesPerSegmentVal = document.getElementById("samplesPerSegmentVal");

  const sampleRateSlider = document.getElementById("sampleRate");
  const sampleRateNum = document.getElementById("sampleRateNum");
  const sampleRateVal = document.getElementById("sampleRateVal");

  const amplitudeSlider = document.getElementById("amplitude");
  const amplitudeNum = document.getElementById("amplitudeNum");
  const amplitudeVal = document.getElementById("amplitudeVal");

  const frameTimeSlider = document.getElementById("frameTime");
  const frameTimeNum = document.getElementById("frameTimeNum");
  const frameTimeVal = document.getElementById("frameTimeVal");

  const periodsInput = document.getElementById("periods");
  const exportWavBtn = document.getElementById("exportWavBtn");
  const exportCsvBtn = document.getElementById("exportCsvBtn");

  const infoLine = document.getElementById("infoLine");

  // ---------- State ----------
  // actions: array of actions, each action is an array of {x,y} points (canvas pixel space)
  let actions = [];
  let currentAction = null;
  let isDrawing = false;

  let settings = {
    samplesPerSegment: Number(samplesPerSegmentSlider.value),
    sampleRate: Number(sampleRateSlider.value),
    amplitude: Number(amplitudeSlider.value),
    frameTime: Number(frameTimeSlider.value)
  };

  const MIN_DRAG_DIST = 2; // px, throttle freehand point density

  // ---------- Canvas point helpers ----------
  function getCanvasPoint(evt) {
    const rect = drawCanvas.getBoundingClientRect();
    const scaleX = drawCanvas.width / rect.width;
    const scaleY = drawCanvas.height / rect.height;
    let x = (evt.clientX - rect.left) * scaleX;
    let y = (evt.clientY - rect.top) * scaleY;
    x = Math.max(0, Math.min(drawCanvas.width, x));
    y = Math.max(0, Math.min(drawCanvas.height, y));
    return { x, y };
  }

  function getAllPoints() {
    const pts = [];
    for (const action of actions) {
      for (const p of action) pts.push(p);
    }
    return pts;
  }

  // ---------- Drawing / rendering the click canvas ----------
  function drawGraticule() {
    const w = drawCanvas.width, h = drawCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#fdfdfb";
    ctx.fillRect(0, 0, w, h);

    const divisions = 10;
    ctx.strokeStyle = "#dcdcd6";
    ctx.lineWidth = 1;
    for (let i = 1; i < divisions; i++) {
      const x = (w / divisions) * i;
      const y = (h / divisions) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, y); ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "#b8b8b0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
    ctx.stroke();
  }

  function redrawDrawCanvas() {
    drawGraticule();
    const pts = getAllPoints();
    if (pts.length === 0) return;

    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();

    ctx.fillStyle = "#000";
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- Pointer interaction ----------
  function onPointerDown(evt) {
    evt.preventDefault();
    isDrawing = true;
    const pt = getCanvasPoint(evt);
    currentAction = [pt];
    actions.push(currentAction);
    if (drawCanvas.setPointerCapture) {
      try { drawCanvas.setPointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
    }
    redrawDrawCanvas();
    scheduleWaveformUpdate();
  }

  function onPointerMove(evt) {
    if (!isDrawing || !currentAction) return;
    evt.preventDefault();
    const pt = getCanvasPoint(evt);
    const last = currentAction[currentAction.length - 1];
    const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
    if (dist < MIN_DRAG_DIST) return;
    currentAction.push(pt);
    redrawDrawCanvas();
    scheduleWaveformUpdate();
  }

  function onPointerUp(evt) {
    if (!isDrawing) return;
    isDrawing = false;
    currentAction = null;
    scheduleWaveformUpdate();
  }

  drawCanvas.addEventListener("pointerdown", onPointerDown);
  drawCanvas.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  // ---------- Undo / Clear ----------
  undoBtn.addEventListener("click", () => {
    let steps = parseInt(undoStepsInput.value, 10);
    if (!Number.isFinite(steps) || steps < 1) steps = 1;
    for (let i = 0; i < steps && actions.length > 0; i++) actions.pop();
    redrawDrawCanvas();
    scheduleWaveformUpdate();
  });

  clearBtn.addEventListener("click", () => {
    actions = [];
    currentAction = null;
    redrawDrawCanvas();
    scheduleWaveformUpdate();
  });

  // ---------- Curve fitting (Catmull-Rom) ----------
  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return {
      x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
    };
  }

  function buildSmoothPath(points, samplesPerSegment) {
    if (points.length === 0) return [];
    if (points.length === 1) return [points[0]];
    const n = points.length;
    const dense = [];
    for (let i = 0; i < n - 1; i++) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(n - 1, i + 2)];
      const startJ = (i === 0) ? 0 : 1;
      for (let j = startJ; j <= samplesPerSegment; j++) {
        const t = j / samplesPerSegment;
        dense.push(catmullRom(p0, p1, p2, p3, t));
      }
    }
    return dense;
  }

  function toVolts(pt, amplitude) {
    const nx = (pt.x / drawCanvas.width) * 2 - 1;
    const ny = -(((pt.y / drawCanvas.height) * 2) - 1);
    return { x: nx * amplitude, y: ny * amplitude };
  }

  function resampleByArcLength(densePts, N) {
    if (densePts.length === 0) return new Array(N).fill({ x: 0, y: 0 });
    if (densePts.length === 1) return new Array(N).fill(densePts[0]);

    const cum = [0];
    for (let i = 1; i < densePts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(
        densePts[i].x - densePts[i - 1].x,
        densePts[i].y - densePts[i - 1].y
      ));
    }
    const total = cum[cum.length - 1];
    if (total === 0) return new Array(N).fill(densePts[0]);

    const out = [];
    let segIdx = 0;
    for (let k = 0; k < N; k++) {
      const target = (k / N) * total;
      while (segIdx < cum.length - 2 && cum[segIdx + 1] < target) segIdx++;
      const segStart = cum[segIdx], segEnd = cum[segIdx + 1];
      const segLen = segEnd - segStart;
      const localT = segLen > 0 ? (target - segStart) / segLen : 0;
      const a = densePts[segIdx], b = densePts[segIdx + 1];
      out.push({ x: a.x + (b.x - a.x) * localT, y: a.y + (b.y - a.y) * localT });
    }
    return out;
  }

  function computeWaveform() {
    const rawPts = getAllPoints();
    const N = Math.max(1, Math.round(settings.sampleRate * settings.frameTime));

    if (rawPts.length === 0) {
      const zero = new Array(N).fill(0);
      return { N, x: zero, y: zero, t: Array.from({ length: N }, (_, k) => k / settings.sampleRate) };
    }

    const dense = buildSmoothPath(rawPts, settings.samplesPerSegment)
      .map(p => toVolts(p, settings.amplitude));
    const resampled = resampleByArcLength(dense, N);

    const x = resampled.map(p => p.x);
    const y = resampled.map(p => p.y);
    const t = Array.from({ length: N }, (_, k) => k / settings.sampleRate);
    return { N, x, y, t };
  }

  // ---------- Preview rendering ----------
  function drawAxes(canvas, cctx, opts) {
    const w = canvas.width, h = canvas.height;
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = "#05140b";
    cctx.fillRect(0, 0, w, h);

    cctx.strokeStyle = "#123322";
    cctx.lineWidth = 1;
    const divs = opts.divs || 8;
    for (let i = 1; i < divs; i++) {
      const gx = (w / divs) * i;
      const gy = (h / divs) * i;
      cctx.beginPath(); cctx.moveTo(gx, 0); cctx.lineTo(gx, h); cctx.stroke();
      cctx.beginPath(); cctx.moveTo(0, gy); cctx.lineTo(w, gy); cctx.stroke();
    }
    cctx.strokeStyle = "#1e4a30";
    cctx.lineWidth = 1.5;
    cctx.beginPath(); cctx.moveTo(0, h / 2); cctx.lineTo(w, h / 2); cctx.stroke();
    if (opts.centerV) {
      cctx.beginPath(); cctx.moveTo(w / 2, 0); cctx.lineTo(w / 2, h); cctx.stroke();
    }
  }

  function drawTimeSeries(canvas, tArr, valArr, amplitude, color) {
    const cctx = canvas.getContext("2d");
    drawAxes(canvas, cctx, { divs: 8, centerV: false });
    if (tArr.length === 0) return;

    const w = canvas.width, h = canvas.height;
    const tMax = tArr[tArr.length - 1] || 1e-9;
    const vRange = amplitude <= 0 ? 1 : amplitude;

    cctx.strokeStyle = color;
    cctx.lineWidth = 1.5;
    cctx.beginPath();
    for (let i = 0; i < tArr.length; i++) {
      const px = (tArr[i] / tMax) * w;
      const py = h / 2 - (valArr[i] / vRange) * (h / 2) * 0.9;
      if (i === 0) cctx.moveTo(px, py); else cctx.lineTo(px, py);
    }
    cctx.stroke();
  }

  function drawScopeXY(canvas, xArr, yArr, amplitude) {
    const cctx = canvas.getContext("2d");
    drawAxes(canvas, cctx, { divs: 10, centerV: true });
    if (xArr.length === 0) return;

    const w = canvas.width, h = canvas.height;
    const vRange = amplitude <= 0 ? 1 : amplitude;

    cctx.strokeStyle = "#4fd18b";
    cctx.lineWidth = 2;
    cctx.lineJoin = "round";
    cctx.shadowColor = "#4fd18b";
    cctx.shadowBlur = 4;
    cctx.beginPath();
    for (let i = 0; i < xArr.length; i++) {
      const px = (xArr[i] / vRange) * (w / 2) * 0.9 + w / 2;
      const py = h / 2 - (yArr[i] / vRange) * (h / 2) * 0.9;
      if (i === 0) cctx.moveTo(px, py); else cctx.lineTo(px, py);
    }
    cctx.stroke();
    cctx.shadowBlur = 0;
  }

  function updatePreviews() {
    const { N, x, y, t } = computeWaveform();

    // show two periods for the time-domain charts so periodicity is visible
    const t2 = t.concat(t.map(v => v + settings.frameTime));
    const x2 = x.concat(x);
    const y2 = y.concat(y);

    drawTimeSeries(xtCanvas, t2, x2, settings.amplitude, "#4fb8d1");
    drawTimeSeries(ytCanvas, t2, y2, settings.amplitude, "#d1a04f");
    drawScopeXY(scopeCanvas, x, y, settings.amplitude);

    const totalPts = getAllPoints().length;
    infoLine.textContent =
      `${totalPts} clicked point(s), ${actions.length} action(s) • ` +
      `${N} samples/period • period = ${settings.frameTime.toFixed(4)}s • ` +
      `sample rate = ${settings.sampleRate} Hz • amplitude = ±${settings.amplitude.toFixed(2)} V`;
  }

  let rafHandle = null;
  function scheduleWaveformUpdate() {
    if (rafHandle) cancelAnimationFrame(rafHandle);
    rafHandle = requestAnimationFrame(() => {
      rafHandle = null;
      updatePreviews();
    });
  }

  // ---------- Slider wiring ----------
  function syncSlider(slider, numInput, valLabel, key, formatFn) {
    function apply(v) {
      settings[key] = v;
      if (valLabel) valLabel.textContent = formatFn ? formatFn(v) : String(v);
      scheduleWaveformUpdate();
    }
    slider.addEventListener("input", () => {
      const v = Number(slider.value);
      if (numInput) numInput.value = v;
      apply(v);
    });
    if (numInput) {
      numInput.addEventListener("input", () => {
        const v = Number(numInput.value);
        if (!Number.isFinite(v)) return;
        const clamped = Math.min(Number(slider.max) * 4, Math.max(Number(slider.min), v));
        slider.value = Math.min(Number(slider.max), Math.max(Number(slider.min), clamped));
        apply(v > 0 ? v : Number(slider.min));
      });
    }
  }

  samplesPerSegmentSlider.addEventListener("input", () => {
    settings.samplesPerSegment = Number(samplesPerSegmentSlider.value);
    samplesPerSegmentVal.textContent = settings.samplesPerSegment;
    scheduleWaveformUpdate();
  });

  syncSlider(sampleRateSlider, sampleRateNum, sampleRateVal, "sampleRate", v => `${Math.round(v)}`);
  syncSlider(amplitudeSlider, amplitudeNum, amplitudeVal, "amplitude", v => v.toFixed(2));
  syncSlider(frameTimeSlider, frameTimeNum, frameTimeVal, "frameTime", v => v.toFixed(4));

  // ---------- Export ----------
  function buildMultiPeriod(periods) {
    const single = computeWaveform();
    const N = single.N;
    const totalN = N * periods;
    const x = new Array(totalN);
    const y = new Array(totalN);
    const t = new Array(totalN);
    for (let p = 0; p < periods; p++) {
      for (let i = 0; i < N; i++) {
        const idx = p * N + i;
        x[idx] = single.x[i];
        y[idx] = single.y[i];
        t[idx] = idx / settings.sampleRate;
      }
    }
    return { N: totalN, x, y, t };
  }

  function getPeriods() {
    let periods = parseInt(periodsInput.value, 10);
    if (!Number.isFinite(periods) || periods < 1) periods = 1;
    return periods;
  }

  function writeString(view, offset, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  }

  function floatTo16BitPCM(view, offset, value) {
    const v = Math.max(-1, Math.min(1, value));
    view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }

  function encodeWavStereo(xSamples, ySamples, sampleRate, amplitude) {
    const numSamples = xSamples.length;
    const numChannels = 2;
    const bytesPerSample = 2;
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sampleRate * blockAlign;
    const dataSize = numSamples * blockAlign;

    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    writeString(view, 0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeString(view, 8, "WAVE");
    writeString(view, 12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeString(view, 36, "data");
    view.setUint32(40, dataSize, true);

    // 1V is treated as full digital scale; amplitudes beyond that clip.
    const ref = 1.0;
    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      floatTo16BitPCM(view, offset, xSamples[i] / ref);
      offset += 2;
      floatTo16BitPCM(view, offset, ySamples[i] / ref);
      offset += 2;
    }
    return new Blob([buffer], { type: "audio/wav" });
  }

  function buildCsv(t, x, y) {
    const lines = ["time,x,y"];
    for (let i = 0; i < t.length; i++) {
      lines.push(`${t[i]},${x[i]},${y[i]}`);
    }
    return lines.join("\n");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  exportWavBtn.addEventListener("click", () => {
    const periods = getPeriods();
    const { x, y } = buildMultiPeriod(periods);
    const blob = encodeWavStereo(x, y, settings.sampleRate, settings.amplitude);
    downloadBlob(blob, `oscilloscope_xy_${periods}p.wav`);
  });

  exportCsvBtn.addEventListener("click", () => {
    const periods = getPeriods();
    const { t, x, y } = buildMultiPeriod(periods);
    const csv = buildCsv(t, x, y);
    const blob = new Blob([csv], { type: "text/csv" });
    downloadBlob(blob, `oscilloscope_xy_${periods}p.csv`);
  });

  // ---------- Init ----------
  redrawDrawCanvas();
  updatePreviews();
})();

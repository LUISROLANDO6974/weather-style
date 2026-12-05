/* =====================================================================
 * core/visual.js — 화면을 위한 순수 계산 (픽셀·색·날씨 테마)
 *
 *   ① removeBackground : 쇼핑몰 상품 사진의 단색 배경 지우기 (가장자리에서 퍼져 나가는 영역 채우기)
 *   ② paletteFromPixels: 옷 사진에서 대표색 1~3개 뽑기 (k-평균)
 *   ③ harmony          : 코디 색 조합을 말로 (기본색 + 포인트 / 톤온톤 / 보색 대비 …)
 *   ④ weatherTheme     : 날씨·체감온도에 맞는 화면 색
 *   ⑤ hourlySeries     : 시간별 예보 → 오늘 체감 곡선 자료
 *
 * 화면(DOM)·인터넷을 쓰지 않아 node 로 테스트합니다. 실제 사진 읽기·쓰기는 services/cutout.js 가 합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  WS.core = WS.core || {};

  const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  function fromHex(hex) {
    const h = String(hex || "").replace("#", "");
    if (!/^[0-9a-fA-F]{6}/.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

  // -------------------------------------------------------------------
  // ① 배경 지우기
  //   1. 사진 가장자리 픽셀의 중앙값을 '배경색'으로 봄. 가장자리의 60% 이상이 그 색과 비슷해야 상품 사진으로 판단
  //   2. 가장자리에서 시작해, 배경색과 비슷한 픽셀만 따라 안쪽으로 퍼져 나감 (옷 안의 흰 로고는 가장자리와
  //      이어져 있지 않아 지워지지 않음)
  //   3. 옷과 배경의 경계는 한 겹 반투명하게 (계단 현상 완화)
  //   모델 사진·실내 사진처럼 배경이 복잡하면 ok:false → 화면에서는 원본 사진을 그대로 씁니다.
  // -------------------------------------------------------------------
  function estimateBackground(data, w, h, tol) {
    const samples = [];
    const step = Math.max(1, Math.floor((2 * (w + h)) / 1600));
    const push = (x, y) => { const i = (y * w + x) * 4; if (data[i + 3] >= 16) samples.push([data[i], data[i + 1], data[i + 2]]); };
    for (let x = 0; x < w; x += step) { push(x, 0); push(x, h - 1); }
    for (let y = 0; y < h; y += step) { push(0, y); push(w - 1, y); }
    if (!samples.length) return { color: [255, 255, 255], uniformity: 1, transparent: true };
    const median = [0, 1, 2].map((c) => { const v = samples.map((p) => p[c]).sort((a, b) => a - b); return v[v.length >> 1]; });
    const close = samples.filter((p) => dist2(p, median) <= tol * tol).length;
    return { color: median, uniformity: close / samples.length, transparent: false };
  }

  /**
   * @param {Uint8ClampedArray|number[]} data RGBA 픽셀 (canvas getImageData().data)
   * @param {{tol?:number, minUniform?:number, protect?:string}} opts protect = 옷의 대표색 (배경과 비슷하면 지우지 않음)
   * @returns {{ok:boolean, reason:string, alpha:Uint8ClampedArray|null, bbox:{x,y,w,h}|null, fgRatio:number, bg:string}}
   */
  function removeBackground(data, w, h, { tol = 30, minUniform = 0.6, protect = null } = {}) {
    const n = w * h;
    const est = estimateBackground(data, w, h, tol);
    const result = (ok, reason, alpha = null, bbox = null, fgRatio = 0) => ({ ok, reason, alpha, bbox, fgRatio, bg: toHex(est.color) });
    if (est.uniformity < minUniform) return result(false, "배경이 한 가지 색이 아니에요 (모델·실내 사진)");
    // 흰 배경의 흰 셔츠처럼 옷 색이 배경과 비슷하면 옷까지 지워질 수 있어 원본을 씀
    const keep = protect ? fromHex(protect) : null;
    if (keep && dist2(keep, est.color) <= (tol * 1.6) ** 2) return result(false, "옷 색이 배경과 비슷해 원본을 써요");
    const bg = est.color, tol2 = tol * tol, soft2 = (tol * 1.7) ** 2, step2 = (tol / 3) ** 2;
    const isBg = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    const px = (i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    const transparent = (i) => data[i * 4 + 3] < 16;
    const seed = (i) => { if (!isBg[i] && (transparent(i) || dist2(px(i), bg) <= tol2)) { isBg[i] = 1; queue[tail++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (head < tail) {
      const i = queue[head++];
      const x = i % w, y = (i / w) | 0;
      const here = px(i);
      const visit = (j) => {
        if (isBg[j]) return;
        if (transparent(j)) { isBg[j] = 1; queue[tail++] = j; return; }
        const p = px(j), d = dist2(p, bg);
        // 배경색과 가깝거나, 옆 배경 픽셀과 거의 같고 배경색에서 아주 멀지 않으면(옅은 그림자·그라데이션) 배경
        if (d <= tol2 || (d <= soft2 && dist2(p, here) <= step2)) { isBg[j] = 1; queue[tail++] = j; }
      };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (y > 0) visit(i - w);
      if (y < h - 1) visit(i + w);
    }
    const alpha = new Uint8ClampedArray(n);
    let fg = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < n; i++) {
      if (isBg[i]) continue;
      fg++;
      const x = i % w, y = (i / w) | 0;
      const edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w]);
      alpha[i] = edge ? 150 : 255;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const fgRatio = fg / n;
    if (fgRatio < 0.04) return result(false, "옷이 너무 작게 남았어요 (배경과 색이 비슷함)", null, null, fgRatio);
    if (fgRatio > 0.97) return result(false, "지울 배경이 거의 없어요", null, null, fgRatio);
    return result(true, "", alpha, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, fgRatio);
  }

  // -------------------------------------------------------------------
  // ② 대표색 (k-평균) — 밝기 순으로 고른 시작점에서 출발해 항상 같은 결과
  // -------------------------------------------------------------------
  /**
   * @param {Array<[number,number,number]>} pixels
   * @returns {Array<{hex:string, weight:number}>} 비율이 큰 순
   */
  function paletteFromPixels(pixels, k = 3, iterations = 12) {
    if (!pixels.length) return [];
    const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
    const sorted = [...pixels].sort((a, b) => lum(a) - lum(b));
    k = Math.min(k, pixels.length);
    let centers = Array.from({ length: k }, (_, i) => [...sorted[Math.floor(((i + 0.5) / k) * sorted.length)]]);
    let assign = new Int32Array(pixels.length);
    for (let it = 0; it < iterations; it++) {
      const sums = centers.map(() => [0, 0, 0, 0]);
      pixels.forEach((p, i) => {
        let best = 0, bd = Infinity;
        centers.forEach((c, j) => { const d = dist2(p, c); if (d < bd) { bd = d; best = j; } });
        assign[i] = best;
        const s = sums[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
      });
      centers = centers.map((c, j) => (sums[j][3] ? [sums[j][0] / sums[j][3], sums[j][1] / sums[j][3], sums[j][2] / sums[j][3]] : c));
    }
    const counts = centers.map((_, j) => 0);
    assign.forEach((a) => counts[a]++);
    let out = centers.map((c, j) => ({ rgb: c, weight: counts[j] / pixels.length })).filter((c) => c.weight > 0);
    // 거의 같은 색은 합침
    out.sort((a, b) => b.weight - a.weight);
    const merged = [];
    for (const c of out) {
      const same = merged.find((m) => dist2(m.rgb, c.rgb) < 28 * 28);
      if (same) same.weight += c.weight; else merged.push({ ...c });
    }
    return merged.sort((a, b) => b.weight - a.weight).map((c) => ({ hex: toHex(c.rgb), weight: Math.round(c.weight * 100) / 100 }));
  }

  /** 옷마다의 대표색 목록 → 코디 팔레트 (겹치는 색은 한 번만, 최대 5색) */
  function outfitPalette(lists, max = 5) {
    const picks = [];
    const add = (hex, weight) => {
      const rgb = fromHex(hex);
      if (!rgb || picks.some((p) => dist2(p.rgb, rgb) < 30 * 30)) return;
      picks.push({ hex, rgb, weight });
    };
    for (const l of lists) if (l && l[0]) add(l[0].hex, l[0].weight);                  // 옷마다 가장 많은 색 먼저
    for (const l of lists) for (const c of (l || []).slice(1)) if (c.weight >= 0.25) add(c.hex, c.weight);
    return picks.slice(0, max).map((p) => p.hex);
  }

  // -------------------------------------------------------------------
  // ③ 색 조합 말하기
  // -------------------------------------------------------------------
  function hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let hue;
    if (max === r) hue = (g - b) / d + (g < b ? 6 : 0); else if (max === g) hue = (b - r) / d + 2; else hue = (r - g) / d + 4;
    return [hue * 60, s, l];
  }
  const NEUTRAL_NAMES = ["black", "white", "gray", "navy", "beige", "brown", "khaki"];
  const isNeutral = (hex) => {
    const rgb = fromHex(hex);
    if (!rgb) return true;
    const [, s, l] = hsl(rgb);
    if (s < 0.15 || l < 0.12 || l > 0.93) return true;
    return WS.core.colors ? NEUTRAL_NAMES.includes(WS.core.colors.hexToColorName(hex)) : false;
  };
  const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  /** @returns {{kind:string, title:string, text:string}} */
  function harmony(hexes) {
    const list = (hexes || []).filter(Boolean);
    if (!list.length) return { kind: "none", title: "", text: "" };
    const chroma = list.filter((x) => !isNeutral(x));
    if (!chroma.length) return { kind: "neutral", title: "기본색 조합", text: "무채색·기본색끼리 맞춘 차분한 조합이에요. 실패가 적고 어디에나 어울려요." };
    if (chroma.length === 1) return { kind: "accent", title: "기본색 + 포인트 한 색", text: "기본색 위에 한 가지 색만 더해 시선이 한 곳에 모여요. 정돈돼 보이는 조합이에요." };
    const hues = chroma.map((x) => hsl(fromHex(x))[0]);
    let maxGap = 0;
    for (let i = 0; i < hues.length; i++) for (let j = i + 1; j < hues.length; j++) maxGap = Math.max(maxGap, hueGap(hues[i], hues[j]));
    if (maxGap <= 40) return { kind: "tone", title: "톤온톤", text: "같은 계열의 색을 밝기만 달리해 맞췄어요. 부드럽고 통일감 있게 보여요." };
    if (maxGap >= 150) return { kind: "contrast", title: "보색 대비", text: "반대되는 색끼리라 개성이 강해요. 차분하게 입고 싶으면 한 벌을 기본색으로 바꿔 보세요." };
    return { kind: "multi", title: "여러 색 조합", text: "색이 여러 개라 활기차 보여요. 복잡해 보이면 한 벌을 기본색으로 바꾸면 정리돼요." };
  }

  // -------------------------------------------------------------------
  // ④ 날씨 테마 — 화면 맨 위 카드의 색 (날씨 종류 × 체감온도)
  // -------------------------------------------------------------------
  const KIND_OF_CODE = (code) => {
    const c = Number(code);
    if ([71, 73, 75, 77, 85, 86].includes(c)) return "snow";
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95) return "rain";
    if (c === 45 || c === 48) return "fog";
    if (c === 3) return "cloud";
    if (c === 1 || c === 2) return "partly";
    return "clear";
  };
  const THEMES = {
    "clear-cold": { from: "#dbe8f6", to: "#f4f8fc", accent: "#2c5d93", ink: "#16263a" },
    "clear-cool": { from: "#e2ecf3", to: "#f7f4ec", accent: "#35627f", ink: "#1b2a36" },
    "clear-mild": { from: "#eef0de", to: "#fbf6ea", accent: "#5c7a3a", ink: "#25301a" },
    "clear-hot": { from: "#fde5cf", to: "#fff6ea", accent: "#b3582a", ink: "#3a2112" },
    "cloud": { from: "#e3e6ea", to: "#f5f5f3", accent: "#4d5b6b", ink: "#1f2630" },
    "rain": { from: "#d5dde6", to: "#eef1f4", accent: "#33536f", ink: "#18232e" },
    "snow": { from: "#e8f0f8", to: "#ffffff", accent: "#4a6f96", ink: "#1b2735" },
    "fog": { from: "#e6e4df", to: "#f5f4f1", accent: "#6a655b", ink: "#2a2823" },
  };
  function weatherTheme(code, feels) {
    const kind = KIND_OF_CODE(code);
    let key = kind;
    if (kind === "clear" || kind === "partly") {
      const t = Number(feels);
      key = t < 5 ? "clear-cold" : t < 15 ? "clear-cool" : t < 23 ? "clear-mild" : "clear-hot";
    }
    return { key, kind, ...THEMES[key] };
  }

  // -------------------------------------------------------------------
  // ⑤ 오늘 체감 곡선 자료
  // -------------------------------------------------------------------
  /** Open-Meteo hourly → 그 날짜 fromHour~toHour 의 [{hour, temp, feels, code}] */
  function hourlySeries(hourly, date, fromHour = 6, toHour = 22) {
    if (!hourly || !Array.isArray(hourly.time)) return [];
    const out = [];
    hourly.time.forEach((t, i) => {
      if (!String(t).startsWith(date)) return;
      const hour = Number(String(t).slice(11, 13));
      if (hour < fromHour || hour > toHour) return;
      const v = (name) => { const a = hourly[name] || []; return a[i] === null || a[i] === undefined ? null : Number(a[i]); };
      out.push({ hour, temp: v("temperature_2m"), feels: v("apparent_temperature") ?? v("temperature_2m"), code: (hourly.weather_code || [])[i] });
    });
    return out;
  }

  WS.core.visual = { toHex, fromHex, estimateBackground, removeBackground, paletteFromPixels, outfitPalette, hsl, isNeutral, harmony, weatherTheme, hourlySeries, KIND_OF_CODE };
})();

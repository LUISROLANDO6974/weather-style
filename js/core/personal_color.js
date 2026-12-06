/* =====================================================================
 * core/personal_color.js — 🎨 사람 사진(증명사진)으로 '어울리는 색' 참고 (순수 계산 — node 로 테스트)
 *
 *   사진은 이 기기 안에서만 계산하고 저장하지 않습니다 (결과 한 줄만 저장).
 *   ① 사람 사진인지: 가운데 위쪽(얼굴 자리)에 피부색 픽셀이 많고, 아래쪽(옷 자리)은 적으면 사람 사진으로 봄
 *      — 베이지 니트 상품 사진처럼 화면 전체가 피부색 비슷하면 '옷 사진'으로 남김
 *   ② 피부색: 얼굴 자리의 피부 픽셀 '중간값' → CIELAB (L* 밝기, a* 붉은기, b* 노란기)
 *      - 색상각 h = atan2(b*, a*) : 노란 쪽(크면) 웜, 붉은·분홍 쪽(작으면) 쿨
 *      - L* : 밝으면 '밝은 톤', 어두우면 '깊은 톤'
 *      → 봄 웜(밝은 웜) · 가을 웜(깊은 웜) · 여름 쿨(밝은 쿨) · 겨울 쿨(깊은 쿨)
 *   ③ 조명·보정·화이트밸런스에 크게 흔들리므로 **참고용**이고, 사용자가 버튼으로 바로 고칠 수 있게 합니다.
 *   ④ 얼굴 가까운 옷(상의·겉옷)의 색이 잘 받는지 → 옷장 점검 · 살 옷 색 순서 · "이 옷 어때?" 판정에 반영
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;

  // ---------------------------------------------------------------- 색 계산
  const srgbToLinear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  function rgbToLab([r, g, b]) {
    const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
    const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  }
  /** 피부색 픽셀인지 (YCbCr 범위 — 밝기가 너무 낮거나 높은 픽셀은 뺌) */
  function isSkin(r, g, b) {
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    return y > 45 && y < 245 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b;
  }
  const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  /** 사각 영역(0~1 비율)의 피부 픽셀 */
  function skinIn(data, w, h, [x0, y0, x1, y1]) {
    const px = [];
    let total = 0;
    for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y++) {
      for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] < 128) continue;
        total++;
        if (isSkin(data[i], data[i + 1], data[i + 2])) px.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
    return { px, ratio: total ? px.length / total : 0 };
  }

  const FACE = [0.25, 0.12, 0.75, 0.62];       // 증명사진의 얼굴 자리
  const BODY = [0.1, 0.8, 0.9, 1.0];           // 아래쪽(옷 자리)
  const HUE_SPLIT = 56;                         // 피부 색상각 기준 (도) — 크면 웜
  const L_SPLIT = 68;                           // 밝기 기준 — 크면 밝은 톤 (증명사진은 조명이 밝아 L* 70~85가 흔함)

  const TYPES = {
    "봄 웜": { warm: true, light: true, emoji: "🌷", text: "노란 기가 도는 밝은 피부 — 맑고 따뜻한 밝은 색이 얼굴을 환하게 해요." },
    "가을 웜": { warm: true, light: false, emoji: "🍂", text: "노란 기가 도는 깊은 피부 — 차분하고 따뜻한 흙빛 색이 잘 받아요." },
    "여름 쿨": { warm: false, light: true, emoji: "🌊", text: "붉은·분홍 기가 도는 밝은 피부 — 부드럽고 시원한 파스텔·회색 계열이 잘 받아요." },
    "겨울 쿨": { warm: false, light: false, emoji: "❄️", text: "붉은 기가 도는 깊은 피부 — 대비가 선명한 무채색·진한 원색이 잘 받아요." },
  };
  // 앱의 색 이름(16가지 기본색 + 몇 가지)으로 — best: 얼굴 가까이 추천, avoid: 얼굴 가까이는 피하기
  const PALETTES = {
    "봄 웜": { best: ["아이보리", "베이지", "오렌지", "옐로우", "스카이블루"], ok: ["브라운", "카키", "그린", "화이트", "네이비"], avoid: ["블랙", "그레이", "퍼플", "버건디"] },
    "가을 웜": { best: ["브라운", "카키", "올리브", "베이지", "오렌지"], ok: ["아이보리", "그린", "옐로우", "네이비", "버건디"], avoid: ["핑크", "스카이블루", "퍼플", "화이트"] },
    "여름 쿨": { best: ["스카이블루", "핑크", "그레이", "화이트", "퍼플"], ok: ["네이비", "블루", "연청", "베이지"], avoid: ["오렌지", "브라운", "카키", "올리브", "옐로우"] },
    "겨울 쿨": { best: ["블랙", "화이트", "네이비", "버건디", "블루"], ok: ["그레이", "퍼플", "레드", "진청", "핑크"], avoid: ["베이지", "오렌지", "카키", "올리브", "브라운"] },
  };
  const typeOf = (warm, light) => (warm ? (light ? "봄 웜" : "가을 웜") : (light ? "여름 쿨" : "겨울 쿨"));

  /**
   * RGBA 픽셀로 사람 사진인지 + 피부 톤
   * @param {Uint8ClampedArray|number[]} data RGBA
   * @returns {{person:boolean, faceRatio:number, bodyRatio:number, n:number, rgb?:number[], lab?:number[], hue?:number,
   *            warm?:boolean, light?:boolean, type?:string, confidence?:string}}
   */
  function analyzePixels(data, w, h) {
    const face = skinIn(data, w, h, FACE), body = skinIn(data, w, h, BODY);
    const person = face.ratio >= 0.22 && body.ratio < face.ratio * 0.6 && face.px.length >= 30;
    const out = { person, faceRatio: face.ratio, bodyRatio: body.ratio, n: face.px.length };
    if (face.px.length < 30) return out;
    const rgb = [0, 1, 2].map((k) => median(face.px.map((p) => p[k])));
    const lab = rgbToLab(rgb);
    const hue = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
    const warm = hue >= HUE_SPLIT, light = lab[0] >= L_SPLIT;
    const margin = Math.min(Math.abs(hue - HUE_SPLIT) / 6, Math.abs(lab[0] - L_SPLIT) / 6);
    return { ...out, rgb, lab: lab.map((v) => Math.round(v * 10) / 10), hue: Math.round(hue * 10) / 10, warm, light,
      type: typeOf(warm, light), confidence: margin >= 1 ? "뚜렷" : margin >= 0.4 ? "보통" : "약함" };
  }

  // ---------------------------------------------------------------- 옷과 색
  const FACE_ROLES = ["상의", "겉옷", "원피스"];
  /** 옷 한 벌의 색이 그 톤에 맞는지: 1 잘 받음 · 0 무난 · -1 얼굴 가까이는 피하기 */
  function colorFit(colorName, type) {
    const p = PALETTES[type];
    if (!p || !colorName) return 0;
    if (p.best.includes(colorName)) return 1;
    if (p.avoid.includes(colorName)) return -1;
    return 0;
  }
  const nameOfItem = (it) => C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || "";
  /** 옷 한 벌이 그 톤에 맞는지: 1 잘 받음 · 0 무난 · -1 피하기 */
  const itemFit = (it, type) => colorFit(nameOfItem(it), type);
  /** 코디 고를 때 얼굴 가까운 옷에 주는 가산점 크기 (❤️ 한 번 = 0.6 보다 작게 — 취향이 먼저) */
  const PICK_BONUS = 0.4;

  /** 옷장 점검: 얼굴 가까운 옷(상의·겉옷)이 잘 받는지 */
  function wardrobeFit(items, type) {
    const near = (items || []).filter((it) => FACE_ROLES.includes(it.category));
    const good = [], neutral = [], avoid = [];
    for (const it of near) {
      const f = colorFit(nameOfItem(it), type);
      (f > 0 ? good : f < 0 ? avoid : neutral).push(it);
    }
    return { good, neutral, avoid, total: near.length };
  }

  /** 색 이름 목록을 그 톤에 맞게 다시 줄 세움 (잘 받는 색 먼저, 피할 색은 다른 후보가 있으면 뺌) */
  function reorder(names, type) {
    if (!PALETTES[type]) return names;
    const score = (n) => colorFit(n, type);
    const sorted = [...names].sort((a, b) => score(b) - score(a));
    const kept = sorted.filter((n) => score(n) >= 0);
    return kept.length ? kept : sorted;
  }

  /** 저장된 결과 한 줄 */
  const summary = (pc) => (pc && TYPES[pc.type] ? `${TYPES[pc.type].emoji} ${pc.type}${pc.source === "photo" ? ` (사진 참고${pc.confidence ? ` · ${pc.confidence}` : ""})` : " (직접 고름)"}` : "");

  WS.core.personalColor = { rgbToLab, isSkin, analyzePixels, TYPES, PALETTES, typeOf, colorFit, itemFit, PICK_BONUS, wardrobeFit, reorder, summary, FACE_ROLES, HUE_SPLIT, L_SPLIT };
})();

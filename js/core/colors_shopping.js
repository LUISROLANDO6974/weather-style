/* =====================================================================
 * core/colors_shopping.js — 대표색 계산·색 이름, 쇼핑 바로가기, 착장샷 프롬프트
 *   (파이썬 버전 core/colors.py + core/shopping.py + core/lookshot_prompt.py)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;

  // -------------------------------------------------------------------
  // 색 (core/colors.py)
  // -------------------------------------------------------------------
  const DEFAULT_COLOR = "#9aa0a6";

  /**
   * 픽셀 목록 → 대표색 hex. 흰 배경·검은 배경으로 보이는 픽셀은 가능하면 뺍니다.
   * (사진의 가운데 60%를 64px 로 줄여 넘겨주는 일은 services/image_tools.js 가 합니다)
   * @param {Array<[number,number,number]>} pixels
   */
  function dominantColorFromPixels(pixels, fallback = DEFAULT_COLOR) {
    if (!pixels.length) return fallback;
    const filtered = pixels.filter(([r, g, b]) => !(r > 240 && g > 240 && b > 240) && !(r < 15 && g < 15 && b < 15));
    const use = filtered.length > pixels.length * 0.2 ? filtered : pixels;
    const n = use.length;
    const avg = [0, 1, 2].map((i) => Math.floor(use.reduce((s, p) => s + p[i], 0) / n));
    return "#" + avg.map((v) => v.toString(16).padStart(2, "0")).join("");
  }

  /** sRGB → CIELAB (D65) — 사람 눈에 가까운 밝기(L)·채도(C)·색상각(H)으로 색 이름을 정하기 위함 */
  function rgbToLab([r, g, b]) {
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const R = lin(r), G = lin(g), B = lin(b);
    const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(X), fy = f(Y), fz = f(Z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  /**
   * '#rrggbb' → 기본색 이름(영어).
   * 예전에는 RGB 거리로 가장 가까운 색을 골라서 차콜·검정이 '네이비'로, 옅은 민트·핑크가 '화이트'로 잡혔습니다.
   * 이제는 CIELAB 의 밝기(L)·채도(C)·색상각(H)으로 나눕니다.
   *   1. 채도가 아주 낮으면 무채색 → 밝기로 블랙 / 그레이 / 화이트
   *   2. 채도가 낮아도 노란 쪽(따뜻한 회색)이면 베이지·카키·브라운
   *   3. 나머지는 색상각으로 색 계열을 정하고, 밝기로 네이비/블루/스카이블루 같은 진하기를 나눔
   */
  function hexToColorName(hex) {
    const h = String(hex || "").replace("#", "");
    if (!/^[0-9a-fA-F]{6}/.test(h)) return "neutral";
    const rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    const [L, a, b] = rgbToLab(rgb);
    const C = Math.hypot(a, b);
    const H = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
    const warm = H >= 40 && H < 115;                       // 노랑~주황 쪽 (베이지·카키·브라운 계열)
    // 0. 아주 어두운 색 — 색상각이 흔들리기 쉬워서 네이비·다크그린·브라운만 따로 봄 (나머지는 블랙)
    if (L < 28) {
      if (H >= 235 && H < 300 && C >= 6) return "navy";
      if (H >= 140 && H < 235 && C >= 5) return "green";
      if (warm && C >= 6) return H >= 90 ? "olive" : "brown";
      if ((H >= 345 || H < 40) && C >= 12) return "red";
      return "black";
    }
    // 1. 무채색
    if (C < 4 || (C < 7 && !warm)) return L > 80 ? "white" : "gray";
    // 2. 채도 낮은 따뜻한 색
    if (warm && C < 16) {
      if (L > 80 && C < 7) return "white";                 // 아이보리에 가까운 흰색
      if (L >= 62) return "beige";
      if (L >= 40) return H >= 85 ? "khaki" : "brown";
      return H >= 85 ? "olive" : "brown";
    }
    // 3. 색상각으로 계열
    if (H >= 345 || H < 35) {                              // 빨강·분홍
      if (L >= 62) return "pink";
      return L < 42 && C < 40 ? "brown" : "red";
    }
    if (H < 75) {                                          // 주황·갈색·베이지
      if (L >= 70) return C > 40 ? "orange" : "beige";
      if (L >= 50 && C > 40) return "orange";
      return L >= 55 ? "khaki" : "brown";
    }
    if (H < 105) {                                         // 노랑·카멜·카키·올리브
      if (L >= 72) return C > 45 ? "yellow" : "beige";
      if (H < 88 && L >= 55) return "beige";               // 카멜·탠
      return L >= 45 ? "khaki" : "olive";
    }
    if (H < 140) return L >= 60 ? "green" : "olive";                               // 연두·올리브
    if (H < 230) return "green";                                                   // 초록·민트·다크그린
    if (H < 300) return L < 32 && C < 35 ? "navy" : L >= 56 ? "light blue" : "blue";        // 파랑
    return L >= 65 ? "pink" : "purple";                                            // 보라·라벤더
  }

  const itemColor = (item) => (item ? item.color || null : null);

  // -------------------------------------------------------------------
  // 쇼핑 바로가기 (core/shopping.py) — 크롤링 없이 검색 결과 주소만 만듭니다.
  // -------------------------------------------------------------------
  const NEUTRAL = "neutral";
  const FALLBACK_SWATCH = "#9aa0a6";

  /** '상의와', '겉옷과' 처럼 받침에 맞는 조사 */
  function josaWa(word) {
    const code = word ? word.charCodeAt(word.length - 1) : 0;
    if (code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28) return "과";
    return "와";
  }

  function colorKey(item) {
    if (!item) return NEUTRAL;
    const hex = itemColor(item);
    return hex ? hexToColorName(hex) : NEUTRAL;
  }

  function matchingColorNames(baseKey, itemType) {
    let names = C.MATCHING_COLORS[baseKey] || C.MATCHING_COLORS[NEUTRAL];
    const palette = C.TYPE_PALETTE[itemType];
    if (palette) names = names.filter((n) => palette.includes(n)).concat(palette.filter((p) => !names.includes(p)));
    return names.slice(0, C.SUGGESTIONS_PER_ITEM);
  }

  /** 파이썬 urllib.parse.quote 와 같은 결과 (공백 → %20) */
  const quote = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

  const shopLinks = (query) => C.SHOP_SITES.map(([name, url]) => [name, url.replace("{q}", quote(query))]);

  function referenceItem(outfit, role) {
    const refRole = C.REFERENCE_ROLE[role];
    if (refRole && outfit[refRole]) return [refRole, outfit[refRole]];
    for (const other of C.OUTFIT_ROLES) if (other !== role && outfit[other]) return [other, outfit[other]];
    return [null, null];
  }

  /** 추천 코디의 옷마다 어울리는 색 3가지와 쇼핑몰 검색 링크 */
  function buildShoppingSuggestions(outfit) {
    const result = [];
    for (const role of C.OUTFIT_ROLES) {
      const item = outfit[role];
      if (!item || !item.type) continue;
      const itemType = item.type;
      const currentKo = C.COLOR_NAME_KO[colorKey(item)] || "";
      const [refRole, refItem] = referenceItem(outfit, role);
      const baseKey = colorKey(refItem);
      const reason = !refItem || baseKey === NEUTRAL
        ? "어디에나 무난한 기본 색"
        : `${refRole}(${C.COLOR_NAME_KO[baseKey]})${josaWa(refRole)} 어울리는 색`;
      const colors = matchingColorNames(baseKey, itemType).map((name) => {
        const query = `${name} ${itemType}`;
        return { name, swatch: C.SWATCH_HEX[name] || FALLBACK_SWATCH, query, links: shopLinks(query), sameAsCurrent: name === currentKo };
      });
      result.push({ role, itemType, currentColor: currentKo, reason, colors });
    }
    return result;
  }

  // -------------------------------------------------------------------
  // 착장샷 이미지 프롬프트 (core/lookshot_prompt.py)
  // -------------------------------------------------------------------
  const NEGATIVE_PROMPT = "blurry, deformed, disfigured, extra limbs, extra fingers, missing limbs, cropped head, " +
    "cropped feet, text, watermark, logo, multiple people, nsfw, nude, low quality, distorted face";
  const DESCRIBE_ORDER = ["겉옷", "상의", "하의", "신발"];

  function calcBmi(heightCm, weightKg) {
    const h = Number(heightCm || WS.config.DEFAULT_HEIGHT_CM) / 100;
    const w = Number(weightKg || WS.config.DEFAULT_WEIGHT_KG);
    const bmi = w / (h * h);
    return Number.isFinite(bmi) ? bmi : 22.0;
  }

  function bodyBuildText(heightCm, weightKg) {
    const bmi = calcBmi(heightCm, weightKg);
    if (bmi < 19) return "slim build";
    if (bmi < 25) return "average build";
    return "sturdy build";
  }

  /** 옷 하나 → 'a navy knitted sweater' 같은 묘사 */
  function describeItem(item) {
    if (!item) return null;
    const eng = C.CLOTHING_TYPES[item.type] || "clothing";
    const color = hexToColorName(itemColor(item) || DEFAULT_COLOR);
    if (eng.startsWith("a ")) return `a ${color} ${eng.slice(2)}`;
    if (eng.startsWith("an ")) return `an ${color} ${eng.slice(3)}`;
    return `${color} ${eng}`;
  }

  /** 추천 코디 + 스타일 무드 → [prompt, negative] */
  function buildOutfitImagePrompt(outfit, dress, styleKey, temp, heightCm, weightKg) {
    const stylePrompt = (C.STYLE_PRESETS[styleKey] || {}).prompt || "casual everyday style";
    const items = dress ? [dress] : DESCRIBE_ORDER.map((r) => outfit[r]);
    const pieces = items.map(describeItem).filter(Boolean);
    const wearing = pieces.length ? pieces.join(", ") : "a simple casual outfit";
    const prompt = "full-body front-facing fashion lookbook photo of one young Korean adult " +
      `with a ${bodyBuildText(heightCm, weightKg)}, standing straight and facing the camera, ` +
      `wearing ${wearing}, ${stylePrompt}, dressed for ${W.seasonForTemp(temp)} weather, ` +
      "plain light-gray studio background, soft even lighting, photorealistic, " +
      "sharp focus, high detail, entire body visible from head to shoes";
    return [prompt, NEGATIVE_PROMPT];
  }

  WS.core.colors = { DEFAULT_COLOR, dominantColorFromPixels, hexToColorName, itemColor };
  WS.core.shopping = { NEUTRAL, josaWa, colorKey, matchingColorNames, quote, shopLinks, buildShoppingSuggestions };
  WS.core.lookshot = { NEGATIVE_PROMPT, calcBmi, bodyBuildText, describeItem, buildOutfitImagePrompt };
})();

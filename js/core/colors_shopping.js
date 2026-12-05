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
  const COLOR_ANCHORS = {
    "black": [20, 20, 20], "white": [240, 240, 240], "gray": [128, 128, 128],
    "navy": [30, 40, 80], "blue": [50, 90, 200], "light blue": [120, 170, 220],
    "red": [200, 50, 50], "pink": [230, 150, 175], "orange": [230, 140, 50],
    "yellow": [225, 205, 70], "green": [70, 150, 80], "olive": [110, 110, 60],
    "beige": [215, 195, 160], "brown": [120, 85, 55], "khaki": [150, 140, 100],
    "purple": [130, 80, 160],
  };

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

  /** '#rrggbb' → 가장 가까운 기본색 이름(영어) */
  function hexToColorName(hex) {
    const h = String(hex || "").replace("#", "");
    if (!/^[0-9a-fA-F]{6}/.test(h)) return "neutral";
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    let best = "neutral", bestD = 1e9;
    for (const [name, [cr, cg, cb]] of Object.entries(COLOR_ANCHORS)) {
      const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
      if (d < bestD) { bestD = d; best = name; }
    }
    return best;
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

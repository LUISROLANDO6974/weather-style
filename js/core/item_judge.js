/* =====================================================================
 * core/item_judge.js — 🧐 "이 옷 어때?" 판정 (순수 계산 — node 로 테스트)
 *
 *   살까 고민하는 옷(사진에서 알아낸 종류·두께·색, 또는 "검정 가죽자켓" 같은 말)을 내 옷장과 비교해
 *     ① 겹침     : 같은 종류·같은 두께가 이미 몇 벌? 같은 색까지 같은 옷은?
 *     ② 빈자리   : 옷장에 넣어 보면 1년 내내 상황별 준비도가 얼마나 오르나 (구매 추천과 같은 계산)
 *     ③ 계절     : 기온표로 이 두께가 맞는 하루 평균기온, 창원에서 대략 몇 월
 *     ④ 상황     : 데일리·출근·캠퍼스·데이트에 맞는 정도 (◎ ○ △ ✕)
 *     ⑤ 스타일   : 이 옷이 어떤 스타일인지, 지금 옷장 성향과 같은지 / 넓혀 주는지
 *     ⑥ 색       : 내 옷 중 이 색과 잘 맞는 옷이 몇 벌인지
 *     ⑦ 코디     : 내 옷으로 실제 코디 2~3개 (그 옷을 꼭 넣고 '오늘 코디'와 같은 방법으로 고름)
 *   → 10점 만점 점수와 ✅ 사도 좋아요 / 🤔 고민 / ❌ 비추, 그리고 비추면 같은 역할의 더 나은 옷
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;
  const K = () => WS.core.comfort;
  const I = () => WS.core.insight;
  const S = () => WS.core.shopping;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round1 = (v) => Math.round(v * 10) / 10;
  const DEFAULT_COLOR = "#808080";
  // 창원 월평균기온(℃, 평년 근사) — 이 옷을 몇 월에 입는지 말할 때만 씀
  const CHANGWON_MONTH_MEAN = { 1: 2.5, 2: 4.5, 3: 9, 4: 14, 5: 18.5, 6: 22, 7: 25.5, 8: 26.5, 9: 22.5, 10: 17, 11: 10.5, 12: 4.5 };

  /** 말로 설명한 옷 → 가상의 옷 ("검정 가죽자켓" → 가죽자켓·중간·검정) */
  function fromRef(ref, { thickness = null } = {}) {
    const type = ref.types[0];
    const ko = ref.color ? C.COLOR_NAME_KO[ref.color] : null;
    return {
      id: "judge:candidate", type, category: W.categoryOf(type),
      thickness: thickness || ref.thickness || "중간", thicknessGuessed: !thickness && !ref.thickness,
      color: (ko && C.SWATCH_HEX[ko]) || DEFAULT_COLOR, colorGuessed: !ref.color, type_score: 0.6, virtual: true,
      label: `${ko ? `${ko} ` : ""}${ref.word}`,
    };
  }

  const occMark = (w) => (w >= 2 ? "◎" : w >= 1 ? "○" : w > -1 ? "△" : "✕");

  /** 이 옷 하나의 스타일 (옷 종류 점수 + 색) */
  function itemStyle(cand) {
    const v = I().vibe([cand]);
    const key = WS.core.shopping.colorKey(cand);
    const mood = ["black", "white", "gray", "navy"].includes(key) ? "무채색" : ["beige", "brown", "khaki", "olive"].includes(key) ? "어스톤" : "포인트 색";
    return { top: v[0], second: v[1], mood };
  }

  /** 1년(달마다 보통 날) × 상황으로 '이 옷을 넣었을 때' 얼마나 좋아지는지 */
  function yearValue(items, cand, { model, occasions }) {
    const scenarios = I().seasonScenarios(1, 12, { shifts: [0] });
    const base = I().evaluate(items, { scenarios, occasions, model });
    const withIt = I().evaluate([...items, cand], { scenarios, occasions, model });
    const byOcc = {};
    for (const o of occasions) byOcc[o] = withIt.byOcc[o].value - base.byOcc[o].value;
    return { gain: withIt.value - base.value, picks: withIt.picks[cand.id] || 0, cells: withIt.cells.length, byOcc };
  }

  /** 내 옷 중 이 색과 어울리는 옷 (다른 역할에서) */
  function colorPartners(cand, items) {
    const good = new Set(S().matchingColorNames(S().colorKey(cand), cand.type));
    const roles = C.OUTFIT_ROLES.filter((r) => r !== cand.category);
    const list = items.filter((it) => roles.includes(it.category) && it.color && (good.has(C.COLOR_NAME_KO[S().colorKey(it)]) || WS.core.visual.isNeutral(it.color)));
    return { count: list.length, total: items.filter((it) => roles.includes(it.category)).length };
  }

  /** 내 옷으로 코디 2~3개: 이 옷이 잘 맞는 상황 순서대로, 제철 한가운데 날씨에서 */
  function combos(cand, items, { model, occasions, range }) {
    const mid = range && range.ideal ? Math.round((Math.max(range.ideal.lo, -6) + Math.min(range.ideal.hi, 28)) / 2)
      : range && range.ok ? Math.round((Math.max(range.ok.lo, -6) + Math.min(range.ok.hi, 28)) / 2) : 12;
    const order = occasions.slice().sort((a, b) => (C.OCCASIONS[b].weights[cand.type] || 0) - (C.OCCASIONS[a].weights[cand.type] || 0));
    const out = [], seen = new Set();
    const used = {}, exclude = new Set();
    for (const occ of order) {
      const slots = K().slotsFromDaily(mid - 4, mid + 4);
      // 앞 코디에 쓴 옷은 빼서 코디마다 다른 옷이 보이게 (모자라면 빼지 않고 다시)
      let r = K().pickComfortOutfit([...items, cand], { slots, model, occasion: occ, require: { [cand.category]: [cand] }, usedCounts: used, exclude, roleCap: 6 });
      if (!r.outfit["상의"] || !r.outfit["하의"]) r = K().pickComfortOutfit([...items, cand], { slots, model, occasion: occ, require: { [cand.category]: [cand] }, usedCounts: used, roleCap: 6 });
      if (!r.outfit["상의"] && !r.outfit["하의"]) continue;
      const key = K().comboKey(r.outfit);
      if (seen.has(key)) continue;
      seen.add(key);
      WS.core.outfit.markAsUsed(used, r.outfit);
      for (const it of Object.values(r.outfit)) if (it && it.id !== cand.id) exclude.add(it.id);
      const hm = WS.core.visual.harmony(C.OUTFIT_ROLES.map((x) => r.outfit[x] && r.outfit[x].color).filter(Boolean));
      out.push({ occasion: occ, temp: mid, outfit: r.outfit, comfort: r.comfort, plan: r.plan, harmony: hm.title });
      if (out.length >= 3) break;
    }
    return out;
  }

  /** 창원에서 이 기온대가 되는 달 */
  function monthsIn(range) {
    if (!range) return [];
    return Object.entries(CHANGWON_MONTH_MEAN).filter(([, t]) => t >= range.lo - 0.5 && t <= range.hi + 0.5).map(([m]) => Number(m));
  }
  const monthsText = (ms) => {
    if (!ms.length) return "";
    if (ms.length >= 11) return "거의 1년 내내";
    const set = new Set(ms);
    const next = (m) => (m === 12 ? 1 : m + 1), prev = (m) => (m === 1 ? 12 : m - 1);
    // 이어지는 달 묶기 (12월 → 1월도 이어짐): 앞달이 없는 달에서 시작
    const starts = [...set].filter((m) => !set.has(prev(m))).sort((a, b) => a - b);
    return starts.map((st) => { let e = st; while (set.has(next(e))) e = next(e); return e === st ? `${st}월` : `${st}~${e}월`; }).join(", ");
  };

  /**
   * @param {Object} cand  {type, thickness, color, category, label?}
   * @param {Object[]} items  옷장 (안 입는 옷 규칙을 뺀 것 — 겹침 계산은 allItems 로)
   * @param {{allItems?:Object[], model?:Object, prefs?:Object, occasions?:string[]}} opts
   */
  function judge(cand, items, { allItems = null, model = null, prefs = null, occasions = Object.keys(C.OCCASIONS), look = null } = {}) {
    cand = { ...cand, category: cand.category || W.categoryOf(cand.type), color: cand.color || DEFAULT_COLOR, id: cand.id && !String(cand.id).startsWith("judge:") && !cand.virtual ? cand.id : "judge:candidate" };
    const owned = (allItems || items).filter((it) => it.id !== cand.id);
    const pool = items.filter((it) => it.id !== cand.id);
    const colorName = C.COLOR_NAME_KO[S().colorKey(cand)] || "";

    // ① 겹침
    // 두께를 말하지 않았으면(사진도 없음) 두께는 따지지 않고 종류로 비교
    const sameType = owned.filter((it) => it.type === cand.type);
    const sameExact = cand.thicknessGuessed ? sameType : sameType.filter((it) => it.thickness === cand.thickness);
    const sameColor = cand.colorGuessed ? [] : sameExact.filter((it) => C.COLOR_NAME_KO[S().colorKey(it)] === colorName);
    // ② 빈자리
    const value = yearValue(pool, cand, { model, occasions });
    // ③ 계절
    const range = WS.core.chat.comfortRange(cand, pool, { model });
    const season = range && (range.ideal || range.ok);
    const months = monthsIn(season);
    // ④ 상황
    const occ = occasions.map((o) => ({ occasion: o, weight: C.OCCASIONS[o].weights[cand.type] || 0, mark: occMark(C.OCCASIONS[o].weights[cand.type] || 0), gain: value.byOcc[o] }));
    // ⑤ 스타일
    const style = itemStyle(cand);
    const mine = I().vibe(pool).slice(0, 2).map((v) => v.key);
    const styleFit = mine.includes(style.top.key) ? "same" : "new";
    // ⑥ 색
    const colorFit = colorPartners(cand, pool);
    // ⑦ 코디
    const looks = combos(cand, pool, { model, occasions, range });
    const avoided = I().isAvoided(cand, prefs);

    // 점수 (10점 만점)
    let score = 5;
    const g = value.gain * 100;                      // 준비도 점수 (+1 = 1점)
    score += clamp(g / 1.2, -1, 3);
    if (sameColor.length >= 1) score -= 2;           // 거의 같은 옷이 이미 있음
    else if (sameExact.length >= 3) score -= 2;
    else if (sameExact.length >= 1) score -= 0.7;
    if (sameType.length >= 5) score -= 1.5;          // 같은 종류가 이미 많음 (운동화 10켤레 …)
    if (months.length >= 5) score += 1; else if (months.length <= 1) score -= 1;
    const share = colorFit.total ? colorFit.count / colorFit.total : 0;
    if (share >= 0.6) score += 0.7; else if (share < 0.25) score -= 0.7;
    if (looks.length >= 3) score += 0.3; else if (looks.length === 0) score -= 1;
    // 🎨 어울리는 색 (얼굴 가까운 옷만)
    const PCm = WS.core.personalColor, pcType = prefs && prefs.personal_color ? prefs.personal_color.type : null;
    const pcFit = pcType && PCm && PCm.FACE_ROLES.includes(cand.category) && !cand.colorGuessed ? PCm.colorFit(colorName, pcType) : 0;
    score += 0.6 * pcFit;
    // 👀 AI가 사진으로 본 소재·핏·디자인·격식 (사진을 보여 줬을 때만)
    const lookAdj = lookAdjust(look, cand, pool, occasions);
    score += lookAdj.delta;
    if (avoided) score = Math.min(score, 2);
    score = round1(clamp(score, 0, 10));
    const verdict = avoided ? "skip" : score >= 7.5 ? "buy" : score >= 5 ? "think" : "skip";

    // 이유 (중요한 것부터)
    const reasons = [];
    if (avoided) reasons.push(`'안 입는 옷' 규칙(${(prefs.avoid || []).filter((r) => r.type === cand.type).map(I().ruleText).join(", ") || "이 옷"})에 걸려요 — 사도 잘 안 입을 가능성이 커요.`);
    if (sameType.length >= 5) reasons.push(`${I().josa(cand.type, "이", "가")} 이미 ${sameType.length}${cand.category === "신발" ? "켤레" : "벌"}예요 — 하나 더 사도 추천에 나올 일이 거의 없어요.`);
    if (sameColor.length) reasons.push(`거의 같은 옷이 이미 있어요: ${colorName} ${cand.type}${cand.thicknessGuessed ? "" : `(${cand.thickness})`} ${sameColor.length}벌.`);
    else if (sameExact.length >= 3) reasons.push(`같은 종류·두께가 이미 ${sameExact.length}벌이라 추천에서 서로 구별되지 않아요 (색만 달라요).`);
    else if (sameExact.length) reasons.push(`같은 종류·두께가 ${sameExact.length}벌 있어요 — 색(${colorName})이 다르면 코디 폭은 넓어져요.`);
    else if (!sameType.length) reasons.push(`옷장에 ${I().josa(cand.type, "이", "가")} 한 벌도 없어요 — 새 자리를 채워요.`);
    if (g >= 0.8) {
      const bestOcc = occ.slice().sort((a, b) => b.gain - a.gain)[0];
      reasons.push(`넣어 보면 1년 준비도 +${g.toFixed(1)}점 — 특히 ${bestOcc.occasion} 코디가 좋아져요. 1년 코디 ${value.cells}벌 중 ${value.picks}벌에 들어가요.`);
    } else if (value.picks === 0) reasons.push("넣어 봐도 1년 동안 추천에 한 번도 뽑히지 않아요 — 지금 옷장의 다른 옷이 더 잘 맞아요.");
    else reasons.push(`넣어 보면 1년 준비도 +${Math.max(0, g).toFixed(1)}점 (코디 ${value.cells}벌 중 ${value.picks}벌에 들어감) — 큰 변화는 아니에요.`);
    if (season) reasons.push(`하루 평균 ${season.lo <= -10 ? "−10° 이하" : `${season.lo}°`} ~ ${season.hi >= 32 ? "32° 이상" : `${season.hi}°`}에 맞아요${months.length ? ` — 창원에선 ${monthsText(months)}` : ""}.`);
    if (pcFit) reasons.push(pcFit > 0 ? `🎨 ${I().josa(colorName, "은", "는")} ${pcType}에 잘 받는 색이라 얼굴이 환해 보여요.` : `🎨 ${I().josa(colorName, "은", "는")} ${pcType}에겐 얼굴 가까이 두면 칙칙해 보일 수 있어요 — ${PCm.PALETTES[pcType].best.slice(0, 2).join("·")} 쪽이 더 잘 받아요.`);
    reasons.push(`색: 내 ${cand.category === "신발" ? "옷" : "다른 역할 옷"} ${colorFit.total}벌 중 ${colorFit.count}벌과 잘 맞아요${share >= 0.6 ? " (어디에나 잘 어울려요)" : share < 0.25 ? " (맞춰 입을 옷이 적어요)" : ""}.`);
    reasons.push(...lookAdj.reasons);

    // 비추·고민이면 같은 역할의 더 나은 옷 (구매 추천 계산을 그 역할만)
    let better = null;
    if (verdict !== "buy") {
      const cands = I().candidateItems(pool, { prefs }).filter((x) => x.category === cand.category && !(x.type === cand.type && x.thickness === cand.thickness));
      const scenarios = I().seasonScenarios(1, 12, { shifts: [0] });
      const base = I().evaluate(pool, { scenarios, occasions, model });
      let best = null;
      for (const x of cands) {
        const gain = I().evaluate([...pool, x], { scenarios, occasions, model }).value - base.value;
        if (!best || gain > best.gain) best = { x, gain };
      }
      if (best && best.gain > value.gain + 0.004) {
        const tw = W.isShoeType(best.x.type) ? (best.x.thickness === "두꺼움" ? "보온 " : best.x.thickness === "얇음" ? "여름 " : "") : best.x.thickness === "얇음" ? "얇은 " : best.x.thickness === "두꺼움" ? "두꺼운 " : "";
        const title = `${tw}${best.x.type}`;
        better = { title, type: best.x.type, thickness: best.x.thickness, gain: best.gain, musinsa: S().shopLinks(title)[0][1] };
      }
    }

    return {
      cand: { ...cand, colorName }, score, verdict,
      verdictText: { buy: "✅ 사도 좋아요", think: "🤔 고민해 보세요", skip: "❌ 비추예요" }[verdict],
      reasons, overlap: { exact: sameExact.length, sameColor: sameColor.length, sameType: sameType.length },
      value, season, months, monthsText: monthsText(months), occasions: occ,
      style: { ...style, fit: styleFit, mine },
      styleText: `${style.top.emoji} ${style.top.key}${style.second && style.second.share > 0.25 ? ` · ${style.second.key}` : ""} (${style.mood}) — ${styleFit === "same" ? `지금 옷장 성향(${mine.join(" + ")})과 같은 쪽이라 바로 섞어 입기 쉬워요` : `지금 옷장(${mine.join(" + ")})에 없던 쪽이라 스타일을 넓혀 줘요`}`,
      colorFit, looks, better, avoided, look, lookDelta: lookAdj.delta,
      musinsa: S().shopLinks(`${colorName} ${cand.type}`.trim())[0][1],
    };
  }

  // -------------------------------------------------------------------
  // 👀 사진을 AI(VLM)에게 보여 주고 본 것 (v4.9) — 소재·핏·디자인·격식
  //   CLIP 은 종류·두께만 알아서, 같은 셔츠라도 옥스퍼드 셔츠인지 하와이안 셔츠인지 몰랐습니다.
  //   AI 답은 정해진 칸만 받고(JSON), 칸마다 검사해서 앱이 아는 값만 씁니다.
  // -------------------------------------------------------------------
  const LOOK_DESIGNS = ["무지", "스트라이프", "체크", "로고", "그래픽", "꽃무늬", "도트", "니트 짜임", "워싱", "기타 무늬"];
  const SEASONS = ["봄", "여름", "가을", "겨울"];
  function lookPrompt() {
    return "너는 패션 MD다. 사진 속 옷 한 벌(가장 크게 보이는 옷)을 보고 아래 JSON만 한국어로 출력해라. 다른 문장은 쓰지 마라.\n" +
      `종류는 [${Object.keys(C.CLOTHING_TYPES).join(", ")}] 중 하나, 두께는 [얇음, 중간, 두꺼움] 중 하나, ` +
      `색은 [${Object.values(C.COLOR_NAME_KO).filter((x) => x !== "기본색").join(", ")}] 중 하나, 디자인은 [${LOOK_DESIGNS.join(", ")}] 중 하나, ` +
      "격식은 1(아주 캐주얼)~5(아주 단정) 숫자, 계절은 [봄, 여름, 가을, 겨울] 중 입기 좋은 것들.\n" +
      '{"종류": "", "두께": "", "색": "", "소재": "예: 울/면/데님/나일론/린넨/폴리/가죽/플리스", "핏": "예: 오버핏/레귤러/슬림/와이드/크롭", ' +
      '"디자인": "", "격식": 3, "계절": ["가을", "겨울"], "장점": "한 문장", "아쉬운점": "한 문장", "한줄평": "이 옷을 어떻게 입으면 좋은지 한 문장"}';
  }

  /** AI 답 → 검사한 값만 (모르는 값은 null) */
  function parseLook(text) {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    if (!m) throw new Error("JSON이 없는 응답");
    const d = JSON.parse(m[0]);
    if (!d || typeof d !== "object") throw new Error("JSON이 아님");
    const str = (v, max = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const ko2en = Object.fromEntries(Object.entries(C.COLOR_NAME_KO).map(([en, ko]) => [ko, en]));
    const type = str(d["종류"], 10), thick = str(d["두께"], 5), color = str(d["색"], 10), design = str(d["디자인"], 10);
    const formal = Math.round(Number(d["격식"]));
    const out = {
      type: type && C.CLOTHING_TYPES[type] ? type : null,
      thickness: ["얇음", "중간", "두꺼움"].includes(thick) ? thick : null,
      colorKey: color && ko2en[color] && color !== "기본색" ? ko2en[color] : null,
      material: str(d["소재"], 20), fit: str(d["핏"], 12),
      design: design ? (LOOK_DESIGNS.find((x) => design.includes(x.replace(" 짜임", ""))) || "기타 무늬") : null,
      formality: formal >= 1 && formal <= 5 ? formal : null,
      seasons: Array.isArray(d["계절"]) ? SEASONS.filter((x) => d["계절"].includes(x)) : [],
      pros: str(d["장점"], 120), cons: str(d["아쉬운점"], 120), oneLine: str(d["한줄평"], 140),
    };
    if (!out.type && !out.material && !out.fit && !out.design) throw new Error("필요한 칸이 비어 있는 응답");
    return out;
  }

  const MATERIAL_NOTES = [
    [/(울|캐시미어|모직|램스)/, "울 계열이라 보온이 좋고 고급스러워요 — 드라이나 손세탁이 필요할 수 있어요"],
    [/린넨|마/, "린넨이라 여름에 시원하지만 구김이 잘 가요"],
    [/(나일론|폴리|고어|방수)/, "나일론·폴리 계열이라 가볍고 비에 강해요 — 비 오는 날 입기 좋아요"],
    [/(가죽|스웨이드|레더)/, "가죽·스웨이드는 비에 약해요 — 비 오는 날은 피하기"],
    [/(플리스|후리스|보아)/, "플리스라 가볍고 따뜻해요 — 보풀·정전기는 조금 생겨요"],
    [/데님/, "데님이라 튼튼하고 어디에나 맞춰 입기 쉬워요"],
    [/(면|코튼)/, "면이라 무난하고 세탁이 쉬워요"],
  ];

  /**
   * AI가 본 것 → 점수 조정(−1 ~ +1)과 이유
   * @param {Object} look parseLook 결과
   * @param {Object} cand 판정할 옷
   * @param {Object[]} pool 내 옷장
   * @param {string[]} occasions 주요 상황
   */
  function lookAdjust(look, cand, pool, occasions) {
    if (!look) return { delta: 0, reasons: [] };
    let delta = 0;
    const reasons = [];
    const formalTypes = ["셔츠", "블라우스", "슬랙스", "자켓", "코트", "트렌치코트", "구두", "로퍼"];
    if (look.formality !== null) {
      if (look.formality >= 4 && occasions.includes("출근")) { delta += 0.4; reasons.push(`👀 격식 ${look.formality}/5 — 출근·격식 있는 자리에도 입을 만큼 단정해요.`); }
      else if (look.formality <= 2 && formalTypes.includes(cand.type)) { delta -= 0.3; reasons.push(`👀 격식 ${look.formality}/5 — 같은 ${cand.type}라도 캐주얼한 디자인이라 출근룩엔 덜 맞아요.`); }
    }
    if (look.design) {
      const analyzed = pool.filter((it) => it.vlm && it.vlm["디자인"]);
      const patterned = analyzed.filter((it) => !String(it.vlm["디자인"]).includes("무지")).length;
      if (look.design === "무지") { delta += 0.3; reasons.push("👀 무지라 내 옷 어디에나 맞춰 입기 쉬워요."); }
      else if (analyzed.length >= 5 && patterned / analyzed.length >= 0.4) { delta -= 0.4; reasons.push(`👀 ${look.design} — 내 옷장에 무늬 있는 옷이 이미 많아서(${patterned}벌) 맞춰 입기 어려워질 수 있어요.`); }
      else { reasons.push(`👀 ${look.design} — 포인트가 되는 옷이에요. 함께 입는 옷은 무지로 맞추면 좋아요.`); }
    }
    if (look.fit) {
      const fits = pool.map((it) => it.vlm && it.vlm["핏"]).filter(Boolean);
      const wide = /(오버|와이드|루즈|박시)/.test(look.fit), slim = /(슬림|스키니|크롭)/.test(look.fit);
      const wideMine = fits.filter((f) => /(오버|와이드|루즈|박시)/.test(f)).length, slimMine = fits.filter((f) => /(슬림|스키니)/.test(f)).length;
      if (fits.length >= 5 && ((wide && slimMine > fits.length / 2) || (slim && wideMine > fits.length / 2))) {
        delta -= 0.3;
        reasons.push(`👀 핏(${look.fit})이 지금 옷장(${wide ? "슬림" : "오버·와이드"} 위주)과 달라 처음엔 맞춰 입기 어려울 수 있어요.`);
      } else if (wide && ["상의", "겉옷"].includes(cand.category)) reasons.push(`👀 ${look.fit} — 하의는 스트레이트·와이드가 잘 어울리고, 슬림한 바지면 위아래 균형이 좋아요.`);
      else if (look.fit) reasons.push(`👀 핏: ${look.fit}.`);
    }
    if (look.material) { const n = MATERIAL_NOTES.find(([rx]) => rx.test(look.material)); reasons.push(`👀 소재(${look.material}): ${n ? n[1] : "사진으로 본 추정이에요"}.`); }
    return { delta: clamp(delta, -1, 1), reasons };
  }

  WS.core.judge = { judge, fromRef, itemStyle, monthsIn, monthsText, CHANGWON_MONTH_MEAN, lookPrompt, parseLook, lookAdjust, LOOK_DESIGNS };
})();

/* =====================================================================
 * core/insight.js — 🪞 스타일 진단과 '뭘 사면 좋을까' (순수 계산 — 화면·인터넷 없이 동작, node 로 테스트)
 *
 *   ① 내 옷장 진단
 *      - 색 팔레트       : 옷마다 대표색 → 기본색 이름으로 묶어 비율 (블랙 30% · 그레이 20% …)
 *      - 색 분위기       : 무채색 · 어스톤 · 파스텔 · 비비드 비율 → '무채색 미니멀' 같은 한 줄
 *      - 스타일 성향     : 옷 종류마다 6가지 스타일 점수를 더해 비율 (데일리 캐주얼 45% · 스트릿 30% …)
 *      - 상황별 준비도   : 다가오는 3개월 평년 날씨 × 상황(TPO) 마다 실제로 코디를 골라 보고
 *                          '딱 좋을 확률'과 '상황에 맞는 정도'를 숫자로 (core/comfort.js 의 같은 알고리즘)
 *      - 활용도·정리     : 착용 기록에 나온 횟수, 1년 내내 추천에 한 번도 안 뽑히는 옷, 분류가 의심스러운 옷
 *   ② 구매 추천 (빈자리 분석)
 *      옷장에 '가상의 옷' 한 벌을 넣어 보고 ①의 상황별 점수가 얼마나 오르는지 계산 → 가장 많이 오르는 옷부터.
 *      그래서 "니트(두꺼움)를 사면 12~2월 출근 코디의 '딱 좋을' 확률이 41% → 63%" 처럼 이유가 숫자로 나옵니다.
 *   ③ 안 입는 옷 규칙
 *      "경량패딩은 안 입어요"(패딩·얇음), "이 회색 코트는 빼 주세요"(옷 하나) → 추천·구매 추천 모두에서 뺌
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;
  const K = () => WS.core.comfort;
  const colors = () => WS.core.colors;
  const V = () => WS.core.visual;

  const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sum = (arr) => arr.reduce((s, v) => s + v, 0);
  const mean = (arr) => (arr.length ? sum(arr) / arr.length : 0);
  const THICK = ["얇음", "중간", "두꺼움"];
  /** 받침에 맞는 조사: josa("상의","이","가") → "상의가", josa("맨투맨","으로","로") → "맨투맨으로" */
  function josa(word, withBatchim, without) {
    const code = word ? word.charCodeAt(word.length - 1) : 0;
    if (code < 0xac00 || code > 0xd7a3) return word + without;
    const jong = (code - 0xac00) % 28;
    if (withBatchim === "으로") return word + (jong && jong !== 8 ? "으로" : "로");   // ㄹ 받침은 '로'
    return word + (jong ? withBatchim : without);
  }

  // ===================================================================
  // ③ 안 입는 옷 규칙
  // ===================================================================
  /** prefs = { avoid: [{type, thickness|null, label}], skip_ids: [id] } */
  function isAvoided(item, prefs) {
    if (!item || !prefs) return false;
    if ((prefs.skip_ids || []).includes(item.id)) return true;
    return (prefs.avoid || []).some((r) => r && r.type === item.type && (!r.thickness || r.thickness === item.thickness));
  }
  /** 추천에 쓸 옷만 (안 입는 옷 규칙을 뺀 옷장) */
  const usable = (items, prefs) => (items || []).filter((it) => !isAvoided(it, prefs));
  const ruleText = (r) => r.label || `${r.type}${r.thickness ? `(${r.thickness})` : ""}`;

  /** ❤️ 저장한 코디에 들어간 옷 → 가산점 (한 번 0.6, 최대 1.5) */
  function likeBonus(likes) {
    const n = {};
    for (const l of likes || []) for (const id of Object.values(l.items || {}).concat(l.dress || [])) if (id) n[id] = (n[id] || 0) + 1;
    return Object.fromEntries(Object.entries(n).map(([id, k]) => [id, Math.min(1.5, 0.6 * k)]));
  }

  // ===================================================================
  // ① 진단 — 색
  // ===================================================================
  const nameOf = (hex) => colors().hexToColorName(hex);
  const koName = (key) => C.COLOR_NAME_KO[key] || "기본색";

  /** 옷 색을 기본색 이름으로 묶기 → [{key, name, hex(평균), count, share}] 많은 순 */
  function colorGroups(items) {
    const groups = new Map();
    const withColor = (items || []).filter((it) => it && it.color);
    for (const it of withColor) {
      const key = nameOf(it.color);
      const g = groups.get(key) || { key, name: koName(key), rgb: [0, 0, 0], count: 0, ids: [] };
      const rgb = V().fromHex(it.color) || [128, 128, 128];
      g.rgb = g.rgb.map((v, i) => v + rgb[i]);
      g.count++;
      g.ids.push(it.id);
      groups.set(key, g);
    }
    return [...groups.values()].map((g) => ({
      key: g.key, name: g.name, count: g.count, ids: g.ids, share: g.count / withColor.length,
      hex: V().toHex(g.rgb.map((v) => Math.round(v / g.count))),
    })).sort((a, b) => b.count - a.count);
  }

  const EARTH = ["beige", "brown", "khaki", "olive"];
  /** 색 분위기: 무채색 · 어스톤 · 파스텔 · 비비드 */
  function colorMood(items) {
    const list = (items || []).filter((it) => it && it.color);
    const kinds = { mono: 0, earth: 0, pastel: 0, vivid: 0 };
    for (const it of list) {
      const rgb = V().fromHex(it.color);
      const key = nameOf(it.color);
      const [, s, l] = rgb ? V().hsl(rgb) : [0, 0, 0.5];
      if (EARTH.includes(key)) kinds.earth++;
      else if (s < 0.18 || ["black", "white", "gray", "navy"].includes(key)) kinds.mono++;
      else if (l > 0.68) kinds.pastel++;
      else kinds.vivid++;
    }
    const n = Math.max(1, list.length);
    const share = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v / n]));
    let label, text;
    if (!list.length) { label = "-"; text = "색 정보가 있는 옷이 없어요."; }
    else if (share.mono >= 0.7) { label = "무채색 미니멀"; text = "블랙·그레이·네이비 같은 무채색이 대부분이에요. 어떤 조합도 실패가 적은 대신 단조로워 보일 수 있어, 포인트 색 한 벌(상의나 신발)이 있으면 코디 폭이 넓어져요."; }
    else if (share.mono + share.earth >= 0.75 && share.earth >= 0.2) { label = "무채색 + 어스톤"; text = "무채색에 베이지·카키·브라운 같은 흙빛 색이 섞인 차분한 옷장이에요. 톤온톤 코디가 잘 나와요."; }
    else if (share.pastel >= 0.3) { label = "파스텔 포인트"; text = "밝고 부드러운 색이 많아요. 아래를 무채색으로 받쳐 주면 정돈돼 보여요."; }
    else if (share.vivid >= 0.3) { label = "컬러 포인트"; text = "선명한 색이 많은 편이에요. 한 코디에 선명한 색은 한 벌만 두면 깔끔해요."; }
    else { label = "고르게 섞인 색"; text = "무채색과 색 있는 옷이 고르게 섞여 있어요."; }
    return { share, label, text, n: list.length };
  }

  // ===================================================================
  // ① 진단 — 스타일 성향 (옷 종류 → 6가지 스타일 점수)
  // ===================================================================
  const VIBE_WEIGHTS = {
    "데일리 캐주얼": { "반팔티": 1, "긴팔티": 1, "맨투맨": 1, "면바지": 1, "청바지": 1, "운동화": 0.6, "가디건": 0.8, "니트": 0.5, "셔츠": 0.3 },
    "힙합 / 스트릿": { "후드티": 1, "맨투맨": 0.6, "야상": 1, "패딩": 0.7, "가죽자켓": 1, "반바지": 0.4, "청바지": 0.4, "운동화": 0.6 },
    "미니멀 시크": { "코트": 1, "슬랙스": 1, "니트": 0.8, "셔츠": 0.6, "로퍼": 0.8, "긴팔티": 0.4, "트렌치코트": 0.6 },
    "포멀 / 오피스": { "셔츠": 1, "블라우스": 1, "슬랙스": 1, "자켓": 1, "트렌치코트": 0.8, "코트": 0.6, "구두": 1, "로퍼": 0.7 },
    "스포티 / 애슬레저": { "반팔티": 0.6, "반바지": 1, "운동화": 0.8, "후드티": 0.5, "패딩": 0.4, "민소매": 0.8, "슬리퍼": 0.6, "샌들": 0.4 },
    "러블리 데이트": { "블라우스": 1, "치마": 1, "원피스": 1, "가디건": 0.6, "니트": 0.5, "로퍼": 0.3 },
  };
  function vibe(items) {
    const list = items || [];
    const score = Object.fromEntries(Object.keys(VIBE_WEIGHTS).map((k) => [k, 0]));
    for (const it of list) for (const [k, w] of Object.entries(VIBE_WEIGHTS)) score[k] += w[it.type] || 0;
    // 색이 거의 무채색이면 '미니멀' 쪽으로, 파스텔이 많으면 '러블리' 쪽으로 조금 더
    const mood = colorMood(list);
    score["미니멀 시크"] += mood.share.mono * list.length * 0.35;
    score["러블리 데이트"] += mood.share.pastel * list.length * 0.35;
    const total = sum(Object.values(score)) || 1;
    return Object.entries(score).map(([key, s]) => ({ key, emoji: (C.STYLE_PRESETS[key] || {}).emoji || "", vibe: (C.STYLE_PRESETS[key] || {}).vibe || "", share: s / total }))
      .sort((a, b) => b.share - a.share);
  }

  // ===================================================================
  // ① 진단 — 수량
  // ===================================================================
  function inventory(items) {
    const byCat = Object.fromEntries(C.CATEGORY_ORDER.map((c) => [c, []]));
    for (const it of items || []) (byCat[it.category] || byCat["기타"]).push(it);
    const byType = {};
    for (const it of items || []) {
      const t = (byType[it.type] = byType[it.type] || { type: it.type, category: it.category, count: 0, thickness: { "얇음": 0, "중간": 0, "두꺼움": 0 } });
      t.count++;
      if (t.thickness[it.thickness] !== undefined) t.thickness[it.thickness]++;
    }
    return { total: (items || []).length, byCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.length])), byType: Object.values(byType).sort((a, b) => b.count - a.count) };
  }

  /** 착용 기록 → 옷마다 입은 날 수·마지막 날 */
  function usage(reviews, items) {
    const days = {}, last = {};
    for (const r of reviews || []) {
      if (!r || !r.date) continue;
      const ids = [r.top_id, r.bottom_id, r.outer_id, r.shoes_id, r.dress_id].filter(Boolean);
      for (const id of ids) {
        days[id] = days[id] || new Set();
        days[id].add(r.date);
        if (!last[id] || r.date > last[id]) last[id] = r.date;
      }
    }
    const count = Object.fromEntries(Object.entries(days).map(([id, s]) => [id, s.size]));
    const known = (items || []).filter((it) => count[it.id]);
    return { count, last, worn: known.length, total: (items || []).length };
  }

  /** 정리가 필요해 보이는 점 (분류 의심 · 한쪽으로 몰린 두께 · 겨울/여름 신발) */
  function qualityChecks(items) {
    const out = [];
    const list = items || [];
    const unsure = list.filter((it) => it.type_score !== undefined && it.type_score !== 1 && Number(it.type_score) < 0.45);
    if (unsure.length) out.push({ level: "info", ids: unsure.map((x) => x.id), text: `AI가 종류를 자신 없게 고른 옷이 ${unsure.length}벌 있어요 (신뢰도 45% 미만). '👕 내 옷장 관리'에서 종류를 확인해 주세요.` });
    const inv = inventory(list);
    for (const t of inv.byType) {
      if (t.count >= 5) {
        const top = Object.entries(t.thickness).sort((a, b) => b[1] - a[1])[0];
        if (top[1] === t.count) {
          const word = W.isShoeType(t.type) ? W.shoeSeasonText(top[0]) : top[0];
          out.push({ level: "warn", ids: list.filter((it) => it.type === t.type).map((x) => x.id),
            text: `${t.type} ${t.count}개가 모두 '${word}'${josa(word, "으로", "로").slice(word.length)} 등록돼 있어요. 실제로 두께가 다르면 고쳐 주세요 — 두께가 맞아야 보온력 계산이 정확해져요.` });
        }
      }
    }
    const shoes = list.filter((it) => it.category === "신발");
    if (shoes.length && !shoes.some((s) => s.thickness !== "얇음")) out.push({ level: "warn", ids: [], text: "신발이 모두 '통풍형'이에요. 겨울에 발이 시리면 보온형(부츠·두꺼운 운동화)을 하나 두거나, 겨울용 신발의 계절감을 '보온형'으로 고쳐 주세요." });
    return out;
  }

  // ===================================================================
  // ① 진단 — 상황별 준비도 (실제로 코디를 골라 봄)
  // ===================================================================
  const monthOf = (m) => ((m - 1 + 12) % 12) + 1;
  /**
   * 다가오는 몇 달의 평년 날씨로 '하루' 여러 개 만들기 (추운 날 · 보통 날 · 따뜻한 날)
   *   아침 ≈ 평년 최저, 점심 ≈ 평년 최고, 저녁 ≈ 둘의 평균  (예보 탭의 slotsFromDaily 와 같은 규칙)
   */
  function seasonScenarios(month, months = 3, { shifts = [-4, 0, 4] } = {}) {
    const out = [];
    for (let i = 0; i < months; i++) {
      const m = monthOf(month + i);
      const [lo, hi] = C.KOREAN_MONTHLY_TEMPS[m];
      for (const d of shifts) {
        out.push({ month: m, shift: d, label: `${m}월 ${d < 0 ? "추운 날" : d > 0 ? "따뜻한 날" : "보통 날"}`, slots: K().slotsFromDaily(lo + d, hi + d) });
      }
    }
    return out;
  }
  const monthsLabel = (scens) => {
    const ms = [...new Set(scens.map((s) => s.month))];
    return ms.length > 1 ? `${ms[0]}~${ms[ms.length - 1]}월` : `${ms[0]}월`;
  };

  /** 고른 코디가 상황에 얼마나 맞는지: 옷마다 상황 가산점(최대 3)을 −1~1로 → 평균 */
  function occasionFit(outfit, occasion) {
    const w = ((C.OCCASIONS[occasion] || {}).weights) || {};
    const items = C.OUTFIT_ROLES.map((r) => outfit[r]).filter(Boolean);
    if (!items.length) return -1;
    return mean(items.map((it) => clamp((w[it.type] || 0) / 3, -1, 1)));
  }
  const OCC_WEIGHT = 0.25;     // 칸 하나의 값 = 딱 좋을 확률(0~1) + 0.25 × 상황 맞음(−1~1)

  /**
   * 상황 × 날씨마다 코디를 골라 점수 매기기
   * @returns {{value:number, cells:Array, picks:Object, byOcc:Object}}
   */
  function evaluate(items, { scenarios, occasions = Object.keys(C.OCCASIONS), model = null, roleCap = 6, bonus = null } = {}) {
    const cells = [];
    const picks = {};
    for (const occ of occasions) {
      for (const sc of scenarios) {
        const r = K().pickComfortOutfit(items, { slots: sc.slots, model, occasion: occ, roleCap, bonus });
        const fit = occasionFit(r.outfit, occ);
        const empty = !r.outfit["상의"] || !r.outfit["하의"];
        const comfort = empty ? 0 : r.comfort;
        cells.push({ occ, scen: sc, comfort, fit, value: comfort + OCC_WEIGHT * fit, outfit: r.outfit, plan: r.plan });
        for (const it of Object.values(r.outfit)) if (it) picks[it.id] = (picks[it.id] || 0) + 1;
      }
    }
    const byOcc = {};
    for (const occ of occasions) {
      const list = cells.filter((c) => c.occ === occ);
      byOcc[occ] = { comfort: mean(list.map((c) => c.comfort)), fit: mean(list.map((c) => c.fit)), value: mean(list.map((c) => c.value)) };
    }
    return { value: mean(cells.map((c) => c.value)), cells, picks, byOcc };
  }

  /** 추천에서는 서로 구별되지 않는 옷 묶음 (같은 종류·같은 두께가 3벌 이상 — 색만 다름) */
  function lookAlikes(items) {
    const groups = {};
    for (const it of items || []) (groups[`${it.type}|${it.thickness}`] = groups[`${it.type}|${it.thickness}`] || []).push(it);
    return Object.values(groups).filter((g) => g.length >= 3).sort((a, b) => b.length - a.length)
      .map((g) => ({ type: g[0].type, thickness: g[0].thickness, count: g.length, ids: g.map((x) => x.id),
        colors: colorGroups(g).map((c) => c.name) }));
  }

  // ===================================================================
  // ② 구매 추천 — 가상의 옷을 넣어 보고 점수가 얼마나 오르는지
  // ===================================================================
  const LADIES = ["치마", "원피스", "블라우스"];
  // 현실에 거의 없는 조합은 후보에서 뺌 (두꺼운 반팔티, 두꺼운 슬리퍼 …)
  const IMPLAUSIBLE = { "민소매": ["두꺼움"], "반팔티": ["두꺼움"], "반바지": ["두꺼움"], "샌들": ["중간", "두꺼움"], "슬리퍼": ["중간", "두꺼움"], "코트": ["얇음"], "패딩": [] };
  const MIN_GAIN = 0.006;          // 이보다 덜 오르면 '살 이유가 약함'
  const FAMILY = { "구두": "로퍼" };  // 비슷한 역할의 종류는 하나만 (로퍼·구두 = 단정한 신발)
  const PER_CATEGORY = 2;          // 같은 역할(신발 등)은 최대 2개까지만 추천
  /** 후보: 옷 종류 × 두께 (안 입는 옷 규칙, 이미 같은 옷이 3벌 이상 있는 경우, 가지고 있지 않은 치마·원피스·블라우스는 기본적으로 뺌) */
  function candidateItems(items, { prefs = null, includeAll = false } = {}) {
    const have = {};
    for (const it of items || []) { const k = `${it.type}|${it.thickness}`; have[k] = (have[k] || 0) + 1; }
    const ownedTypes = new Set((items || []).map((it) => it.type));
    const out = [];
    for (const type of Object.keys(C.CLOTHING_TYPES)) {
      if (!includeAll && LADIES.includes(type) && !ownedTypes.has(type)) continue;
      for (const thickness of THICK) {
        if ((IMPLAUSIBLE[type] || []).includes(thickness)) continue;
        const v = { id: `virtual:${type}:${thickness}`, type, thickness, category: W.categoryOf(type), type_score: 0.5, virtual: true };
        if (isAvoided(v, prefs)) continue;
        if ((have[`${type}|${thickness}`] || 0) >= 3) continue;
        out.push(v);
      }
    }
    return out;
  }

  /** 새 옷과 어울릴 색 (그 코디에서 짝이 되는 옷의 색 기준) — 이미 같은 종류·같은 색이 있으면 다음 색 */
  function suggestColors(cand, outfit, items, pcType = null) {
    const refRole = C.REFERENCE_ROLE[cand.category] || "상의";
    const ref = (outfit && outfit[refRole]) || null;
    const base = ref ? WS.core.shopping.colorKey(ref) : "neutral";
    const owned = new Set((items || []).filter((it) => it.type === cand.type && it.color).map((it) => koName(nameOf(it.color))));
    const names = WS.core.shopping.matchingColorNames(base, cand.type);
    let fresh = names.filter((n) => !owned.has(n));
    if (!fresh.length) fresh = names;
    // 🎨 어울리는 색이 있으면 얼굴 가까운 옷(상의·겉옷)은 잘 받는 색부터, 피할 색은 빼기 (+ 잘 받는 색 하나 더 후보로)
    const PC = WS.core.personalColor;
    if (pcType && PC && PC.FACE_ROLES.includes(cand.category)) {
      const extra = PC.PALETTES[pcType].best.filter((n) => !owned.has(n) && !fresh.includes(n)).slice(0, 1);
      fresh = PC.reorder([...fresh, ...extra], pcType);
    }
    return { names: fresh.slice(0, 3), ref, refRole };
  }

  // 검색어 앞말: 구두·로퍼는 '보온 구두'처럼 이상해지니 두께 말을 붙이지 않음
  const thickWord = (cand) => (W.isShoeType(cand.type)
    ? (["구두", "로퍼"].includes(cand.type) ? "" : cand.thickness === "두꺼움" ? "보온 " : cand.thickness === "얇음" ? "여름 " : "")
    : cand.thickness === "얇음" ? "얇은 " : cand.thickness === "두꺼움" ? "두꺼운 " : "");

  /**
   * 구매 추천 계산을 조금씩 나눠 실행하는 생성기 (화면이 멈추지 않도록 — ui 에서 setTimeout 으로 이어서 돌림)
   *   yield {done, total} 를 내보내고, 마지막에 return 으로 결과를 돌려줍니다.
   * @param {Object[]} items 안 입는 옷 규칙을 뺀 옷장
   * @param {{month:number, months?:number, occasions?:string[], model?:Object, prefs?:Object, includeAll?:boolean, top?:number}} opts
   */
  function* gapSteps(items, { month, months = 3, occasions = Object.keys(C.OCCASIONS), model = null, prefs = null, includeAll = false, top = 5,
    perCategory = PER_CATEGORY, minGain = MIN_GAIN } = {}) {
    // months 12 = 1년 내내: 달마다 '보통 날' 하루씩 (계산량을 3개월 × 3가지 날과 비슷하게)
    const scenarios = months >= 12 ? seasonScenarios(month, 12, { shifts: [0] }) : seasonScenarios(month, months);
    const base = evaluate(items, { scenarios, occasions, model });
    const cands = candidateItems(items, { prefs, includeAll });
    const results = [];
    for (let i = 0; i < cands.length; i++) {
      if (i % 4 === 0) yield { done: i, total: cands.length };
      const cand = cands[i];
      const ev = evaluate([...items, cand], { scenarios, occasions, model });
      const gain = ev.value - base.value;
      if (gain < minGain || !ev.picks[cand.id]) continue;
      // 이 옷이 들어간 칸 중 가장 크게 좋아진 칸 → 이유
      const used = ev.cells.map((c, k) => ({ c, b: base.cells[k] })).filter(({ c }) => Object.values(c.outfit).some((it) => it && it.id === cand.id));
      used.sort((x, y) => (y.c.value - y.b.value) - (x.c.value - x.b.value));
      const best = used[0];
      results.push({ cand, gain, ev, best, uses: used.length, cells: used.length / ev.cells.length });
    }
    // 같은 종류는 가장 좋은 두께 하나만
    results.sort((a, b) => b.gain - a.gain);
    const seen = new Set(), perCat = {}, picked = [];
    for (const r of results) {
      const fam = FAMILY[r.cand.type] || r.cand.type;
      if (seen.has(fam) || (perCat[r.cand.category] || 0) >= perCategory) continue;
      seen.add(fam);
      perCat[r.cand.category] = (perCat[r.cand.category] || 0) + 1;
      picked.push(r);
      if (picked.length >= top) break;
    }
    const occs = (list) => [...new Set(list)].join("·");
    const suggestions = picked.map((r) => {
      const { c, b } = r.best;
      const col = suggestColors(r.cand, c.outfit, items, prefs && prefs.personal_color ? prefs.personal_color.type : null);
      const partners = C.OUTFIT_ROLES.map((role) => c.outfit[role]).filter((it) => it && it.id !== r.cand.id);
      const reasons = [];
      const dComfort = c.comfort - b.comfort, dFit = c.fit - b.fit;
      if (dComfort >= 0.03) {
        const coldSlot = (b.plan || []).slice().sort((x, y) => y.probs.cold - x.probs.cold)[0];
        reasons.push(`${c.scen.label} ${c.occ} 코디의 '딱 좋을' 확률 ${Math.round(b.comfort * 100)}% → ${Math.round(c.comfort * 100)}%` +
          (coldSlot && coldSlot.probs.cold > 0.3 ? ` (지금은 ${coldSlot.key} 체감 ${Math.round(coldSlot.feels)}°에 추울 확률 ${Math.round(coldSlot.probs.cold * 100)}%)` : ""));
      }
      if (dFit >= 0.1) {
        const replaced = b.outfit[r.cand.category];
        reasons.push(`${c.occ} 상황에 맞는 ${josa(r.cand.category, "이", "가")} ${replaced ? `없어 지금은 ${josa(replaced.type, "으로", "로")} 대신하고 있어요` : "옷장에 없어요"}`);
      }
      const usedOcc = occs(r.ev.cells.filter((x) => Object.values(x.outfit).some((it) => it && it.id === r.cand.id)).map((x) => x.occ));
      reasons.push(`${monthsLabel(scenarios)} 평년 날씨로 고른 코디 ${r.ev.cells.length}벌 중 ${r.uses}벌에 들어가요 (${usedOcc})`);
      const query = `${col.names[0] || ""} ${thickWord(r.cand)}${r.cand.type}`.replace(/\s+/g, " ").trim();
      return {
        type: r.cand.type, thickness: r.cand.thickness, category: r.cand.category,
        title: `${thickWord(r.cand)}${r.cand.type}`.trim(),
        gain: round(r.gain, 3), uses: r.uses, reasons, partners,
        colors: col.names.map((name) => ({ name, swatch: C.SWATCH_HEX[name] || "#9aa0a6", query: `${name} ${thickWord(r.cand)}${r.cand.type}`.replace(/\s+/g, " ").trim() })),
        query, links: WS.core.shopping.shopLinks(query),
        musinsa: WS.core.shopping.shopLinks(query)[0][1],          // 옷 이름을 누르면 바로 무신사 검색
        clo: K().itemClo(r.cand.type, r.cand.thickness),
      };
    });
    // 역할(상의·하의·겉옷·신발)별 순위 — 역할 안에서 점수가 많이 오르는 순으로 1, 2, 3 …
    const byCategory = {};
    for (const sg of suggestions) (byCategory[sg.category] = byCategory[sg.category] || []).push(sg);
    for (const list of Object.values(byCategory)) list.forEach((sg, k) => { sg.rank = k + 1; });
    suggestions.forEach((sg, k) => { sg.overall = k + 1; });
    yield { done: cands.length, total: cands.length };
    return { base, scenarios, months: monthsLabel(scenarios), suggestions, byCategory, candidates: cands.length };
  }

  // ===================================================================
  // ④ 이 코디가 마음에 안 들면 — 오늘(그날) 날씨·상황에서 코디를 바꿔 줄 새 옷
  //    가상의 옷을 한 벌씩 '꼭 넣고' 코디를 다시 골라 봄 → 지금 코디보다 날씨·상황이 나빠지지 않는 것만,
  //    점수(딱 좋을 확률 + 0.25 × 상황 맞음) 높은 순, 역할마다 3개까지
  // ===================================================================
  function scoreOutfit(outfit, occasion, comfort) {
    const fit = occasionFit(outfit, occasion);
    return { fit, value: comfort + OCC_WEIGHT * fit };
  }

  /**
   * @param {Object[]} items 안 입는 옷 규칙을 뺀 옷장
   * @param {{slots, occasion, model?, prefs?, outfit?, bonus?, avoidCombos?, perCategory?, includeAll?, tolerance?}} opts
   *   outfit: 마음에 안 드는 지금 코디 (없으면 옷장에서 가장 좋은 코디를 기준으로)
   */
  function upgradeOptions(items, { slots, occasion = "데일리", model = null, prefs = null, outfit = null, bonus = null, avoidCombos = null,
    perCategory = 3, includeAll = false, tolerance = 0.05 } = {}) {
    // 기준: 지금 코디 (그 옷들을 꼭 넣고 계산 → 겉옷 입기·열기·벗기 계획까지 같은 방법으로)
    let base;
    if (outfit) {
      const req = {};
      for (const r of C.OUTFIT_ROLES) req[r] = outfit[r] ? [outfit[r]] : r === "겉옷" ? "none" : undefined;
      base = K().pickComfortOutfit(items, { slots, model, occasion, require: req });
    } else {
      base = K().pickComfortOutfit(items, { slots, model, occasion, bonus, avoidCombos });
    }
    const baseScore = scoreOutfit(base.outfit, occasion, base.comfort);
    const cur = base.outfit;
    const results = [];
    const owned = {};
    for (const it of items) owned[it.type] = (owned[it.type] || 0) + 1;
    const meanFeels = mean(slots.map((x) => Number(x.feels)));
    const order = W.THICKNESS_ORDER;
    for (const cand of candidateItems(items, { prefs, includeAll })) {
      if (cand.category === "원피스") continue;
      const now = cur[cand.category];
      if (now && now.type === cand.type) continue;                     // 지금 입는 옷과 같은 종류는 '바꾸는' 의미가 작음
      if ((owned[cand.type] || 0) >= 3) continue;                       // 옷장에 이미 많은 종류는 새 옷으로 안 봄 (운동화 10켤레 …)
      if (K().offSeason(cand, slots)) continue;                         // 추운 날 반바지·샌들 …
      const want = W.thicknessForTemp(meanFeels, cand.category);
      if (want && Math.abs(order.indexOf(cand.thickness) - order.indexOf(want)) >= 2) continue;   // 그날 기온과 두께가 두 단계 차이
      if (!want && cand.category === "겉옷") continue;                  // 겉옷이 필요 없는 더운 날
      const r = K().pickComfortOutfit([...items, cand], { slots, model, occasion, require: { [cand.category]: [cand] }, roleCap: 6, bonus, avoidCombos });
      if (!r.outfit["상의"] || !r.outfit["하의"]) continue;
      const sc = scoreOutfit(r.outfit, occasion, r.comfort);
      if (sc.value < baseScore.value - tolerance) continue;                               // 오늘 날씨·상황엔 더 나빠지는 옷은 뺌
      results.push({ cand, comfort: r.comfort, fit: sc.fit, value: sc.value, outfit: r.outfit, plan: r.plan });
    }
    results.sort((a, b) => b.value - a.value);
    const FAM = { "구두": "로퍼" };
    const seen = new Set(), perCat = {}, picked = [];
    for (const x of results) {
      const fam = FAM[x.cand.type] || x.cand.type;
      if (seen.has(fam) || (perCat[x.cand.category] || 0) >= perCategory) continue;
      seen.add(fam);
      perCat[x.cand.category] = (perCat[x.cand.category] || 0) + 1;
      picked.push(x);
    }
    const options = picked.map((x) => {
      const now = cur[x.cand.category];
      const col = suggestColors(x.cand, x.outfit, items, prefs && prefs.personal_color ? prefs.personal_color.type : null);
      const title = `${thickWord(x.cand)}${x.cand.type}`.trim();
      const query = `${col.names[0] || ""} ${title}`.trim();
      // 화면에서 새 옷 칸을 추천 색으로 칠하도록
      x.outfit = { ...x.outfit, [x.cand.category]: { ...x.cand, color: C.SWATCH_HEX[col.names[0]] || "#9aa0a6" } };
      const changed = C.OUTFIT_ROLES.filter((r) => (cur[r] ? cur[r].id : null) !== (x.outfit[r] ? x.outfit[r].id : null));
      const reasons = [];
      const dc = x.comfort - base.comfort;
      reasons.push(Math.abs(dc) >= 0.03
        ? `날씨: '딱 좋을' 확률 ${Math.round(base.comfort * 100)}% → ${Math.round(x.comfort * 100)}%`
        : `날씨: 지금 코디와 비슷하게 맞아요 ('딱 좋을' 확률 ${Math.round(x.comfort * 100)}%)`);
      const w = (C.OCCASIONS[occasion] || {}).weights || {};
      if (x.fit - baseScore.fit >= 0.1) reasons.push(`${occasion}: 지금보다 잘 맞아요${now ? ` (${now.type} → ${x.cand.type})` : ""}`);
      else if ((w[x.cand.type] || 0) >= 1.5) reasons.push(`${occasion}: ${josa(x.cand.type, "이", "가")} ${occasion}에 잘 맞아요`);
      const v = vibe([x.cand])[0];
      reasons.push(`느낌: ${v.emoji} ${v.key.replace(" / ", "/")} 쪽으로 바뀌어요`);
      return {
        type: x.cand.type, thickness: x.cand.thickness, category: x.cand.category, title, query,
        musinsa: WS.core.shopping.shopLinks(query)[0][1],
        colors: col.names.map((name) => ({ name, swatch: C.SWATCH_HEX[name] || "#9aa0a6", query: `${name} ${title}`, musinsa: WS.core.shopping.shopLinks(`${name} ${title}`)[0][1] })),
        comfort: x.comfort, fit: x.fit, value: x.value, dValue: x.value - baseScore.value,
        outfit: x.outfit, plan: x.plan, changed, reasons, virtualId: x.cand.id,
      };
    });
    const byCategory = {};
    for (const o of options) (byCategory[o.category] = byCategory[o.category] || []).push(o);
    return { base: { outfit: cur, comfort: base.comfort, fit: baseScore.fit, value: baseScore.value }, options, byCategory };
  }

  /** '살 옷 순위' 화면용 설정 — 역할마다 5위까지, 조금이라도 오르면 순위에 넣음 */
  const RANKING_OPTS = { top: 99, perCategory: 5, minGain: 0.001 };

  /** 생성기를 한 번에 끝까지 (테스트·node 용) */
  function gapAnalysis(items, opts) {
    const it = gapSteps(items, opts);
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
  }

  // ===================================================================
  // 한 번에: 진단 요약
  // ===================================================================
  function diagnose(items, { reviews = [], month = new Date().getMonth() + 1, model = null, occasions = Object.keys(C.OCCASIONS) } = {}) {
    const scenarios = seasonScenarios(month, 3);
    const ready = evaluate(items, { scenarios, occasions, model });
    const vibes = vibe(items);
    const mood = colorMood(items);
    const top = vibes.filter((v) => v.share >= 0.12).slice(0, 2);
    const headline = items.length
      ? `${mood.label} · ${top.map((v) => v.key.replace(" / ", "/")).join(" + ") || vibes[0].key}`
      : "옷장이 비어 있어요";
    return {
      headline, colors: colorGroups(items), mood, vibes, inventory: inventory(items), usage: usage(reviews, items),
      checks: qualityChecks(items), lookAlikes: lookAlikes(items), ready, months: monthsLabel(scenarios), scenarios,
    };
  }

  WS.core.insight = {
    isAvoided, usable, ruleText, likeBonus,
    colorGroups, colorMood, VIBE_WEIGHTS, vibe, inventory, usage, qualityChecks,
    seasonScenarios, monthsLabel, occasionFit, OCC_WEIGHT, evaluate, lookAlikes, josa,
    candidateItems, suggestColors, gapSteps, gapAnalysis, RANKING_OPTS, upgradeOptions, diagnose,
  };
})();

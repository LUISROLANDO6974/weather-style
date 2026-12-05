/* =====================================================================
 * core/outfit.js — 옷장에서 코디 한 벌(상의·하의·겉옷·신발 + 원피스 대안)을 고르는 알고리즘
 *   (파이썬 버전 core/outfit.py 와 같은 규칙·같은 결과)
 *
 * 점수 기준 (중요한 순서)
 *   1) 기온 적합도      : 두께가 딱 맞으면 +4, 한 단계 차이면 +1.5, 그 외는 후보 제외
 *   2) 상황(TPO) 가산점 : OCCASIONS[상황].weights
 *   3) 스타일 궁합      : 같은 계열 +1, 캐주얼↔포멀 충돌 -1.5, 공용은 0
 *   4) 돌려입기         : 최근 추천된 옷은 추천 횟수 × -2
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;

  const TOP_CANDIDATES = 6;      // 역할별 상위 6벌 × 4역할 = 최대 1296 조합 (충분히 빠름)
  const REPEAT_PENALTY = 2.0;
  const TYPE_SCORE_WEIGHT = 0.5;
  const NO_ITEM = [[0, null]];

  function itemFitScore(item, target) {
    if (target === null || target === undefined) return 0;
    const t = item.thickness;
    if (t === target) return 4.0;
    if (W.isAdjacentThickness(t, target)) return 1.5;
    return -10.0;
  }

  function stylePairScore(s1, s2) {
    if (s1 === "공용" || s2 === "공용") return 0;
    if (s1 === s2) return 1.0;
    return -1.5;
  }

  const styleOf = (item) => C.STYLE_OF_TYPE[item.type] || "공용";

  /** 한 역할(예: 상의)에서 기온에 맞는 옷을 점수순으로 정렬 → [[점수, 옷], ...] */
  function rankCandidates(wardrobe, role, temp, weights, usedCounts) {
    const target = W.thicknessForTemp(temp, role);
    const ranked = [];
    for (const item of wardrobe) {
      if (item.category !== role) continue;
      const fit = itemFitScore(item, target);
      if (fit < 0) continue;                                   // 기온에 안 맞으면 제외
      let score = fit + TYPE_SCORE_WEIGHT * Number(item.type_score || 0);
      score += weights[item.type] || 0;                         // 상황별 가산/감점
      score -= REPEAT_PENALTY * (usedCounts[item.id] || 0);     // 돌려입기 감점
      ranked.push([score, item]);
    }
    ranked.sort((a, b) => b[0] - a[0]);   // 안정 정렬: 같은 점수는 등록 순서 유지 (파이썬과 동일)
    return ranked;
  }

  /** 조합 총점 = 개별 점수 합 + 모든 쌍의 스타일 궁합 */
  function combinationScore(picked) {
    const items = picked.filter(([, it]) => it !== null);
    let score = items.reduce((s, [v]) => s + v, 0);
    const styles = items.map(([, it]) => styleOf(it));
    for (let a = 0; a < styles.length; a++) {
      for (let b = a + 1; b < styles.length; b++) score += stylePairScore(styles[a], styles[b]);
    }
    return score;
  }

  function pickDress(wardrobe, temp, occ, usedCounts) {
    let dress = null, best = -1e9;
    for (const item of wardrobe) {
      if (item.category !== "원피스" || !W.dressFitsTemp(item.thickness, temp)) continue;
      const sc = (occ.dress || 0) - REPEAT_PENALTY * (usedCounts[item.id] || 0);
      if (sc > best) { dress = item; best = sc; }
    }
    return dress;
  }

  /** 모든 역할의 후보 조합을 차례로 만듭니다 (itertools.product 와 같은 순서). */
  function* product(lists, i = 0, acc = []) {
    if (i === lists.length) { yield acc; return; }
    for (const x of lists[i]) yield* product(lists, i + 1, [...acc, x]);
  }

  /**
   * 기온 + 상황(TPO) + 스타일 궁합으로 상의·하의·겉옷·신발을 한 벌씩 고릅니다.
   * @returns {{outfit: Object, needOuter: boolean, dress: Object|null}}
   */
  function pickOneOutfit(wardrobe, temp, occasion = null, usedCounts = {}) {
    const occ = (occasion && C.OCCASIONS[occasion]) || {};
    const weights = occ.weights || {};
    const needOuter = W.thicknessForTemp(temp, "겉옷") !== null;

    const candidates = C.OUTFIT_ROLES.map((role) => {
      if (role === "겉옷" && !needOuter) return NO_ITEM;
      const ranked = rankCandidates(wardrobe, role, temp, weights, usedCounts).slice(0, TOP_CANDIDATES);
      return ranked.length ? ranked : NO_ITEM;
    });

    let best = null, bestScore = -1e9;
    for (const combo of product(candidates)) {
      const score = combinationScore(combo);
      if (score > bestScore) {
        bestScore = score;
        best = Object.fromEntries(C.OUTFIT_ROLES.map((role, i) => [role, combo[i][1]]));
      }
    }
    if (!best) best = Object.fromEntries(C.OUTFIT_ROLES.map((r) => [r, null]));
    return { outfit: best, needOuter, dress: pickDress(wardrobe, temp, occ, usedCounts) };
  }

  /** 추천된 옷들의 사용 횟수 +1 ('다른 코디 보기'·돌려입기용) */
  function markAsUsed(usedCounts, outfit, dress = null) {
    for (const it of [...Object.values(outfit), dress]) {
      if (it) usedCounts[it.id] = (usedCounts[it.id] || 0) + 1;
    }
  }

  function outfitStyleSummary(outfit) {
    const real = Object.values(outfit).filter(Boolean).map(styleOf).filter((s) => s !== "공용");
    if (!real.length) return "어디에나 무난한 기본 코디예요.";
    if (real.every((s) => s === "캐주얼")) return "전체적으로 캐주얼하게 맞춘 코디예요.";
    if (real.every((s) => s === "포멀")) return "깔끔하고 단정한 톤으로 맞춘 코디예요.";
    return "캐주얼과 단정함을 적당히 섞은 코디예요.";
  }

  /** 코디 + 스타일 조합의 고유 키 (같은 조합이면 이미지·평가를 다시 쓰기 위함) */
  function outfitSignature(outfit, dress, styleKey) {
    const parts = [String(styleKey), dress ? `dress:${dress.id}` : "dress:-"];
    for (const role of C.OUTFIT_ROLES) parts.push(`${role}:${outfit[role] ? outfit[role].id : "-"}`);
    return parts.join("|");
  }

  WS.core.outfit = {
    TOP_CANDIDATES, REPEAT_PENALTY, itemFitScore, stylePairScore, styleOf,
    pickOneOutfit, markAsUsed, outfitStyleSummary, outfitSignature,
  };
})();

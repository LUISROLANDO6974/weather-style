/* =====================================================================
 * core/validation.js — 내 실제 착용 기록으로 검증 (순수 계산, node 로 테스트)
 *
 *   모의실험(가상 사용자)이 아니라 **내가 남긴 평가**로 "앱이 내 체감을 맞히는가"를 봅니다.
 *
 *   ① 날짜순 검증   comfort.backtest — 그날 전 기록으로만 배워 그날 평가를 맞혀 봄 (미래를 안 봄, 가장 엄격)
 *   ② 하루 빼고 검증 leaveOneDayOut — 하루를 빼고 나머지 날로 배워 뺀 날을 맞혀 봄 (기록이 적을 때 모든 칸을 씀)
 *        비교: 기본 규칙(보정 없음) · 기존 방식(℃ 보정값) · 새 모델(clo + 시간대)
 *        점수: 맞힌 비율 · 실제 평가에 준 확률 평균 · 로그 손실(작을수록 좋음, 확률을 자신 있게 틀리면 크게 벌점)
 *   ③ 그날 다시 골랐다면 counterfactual — 하루를 빼고 배운 모델로 그날 날씨에 코디를 다시 골라,
 *        '추웠다'였던 칸엔 더 따뜻하게, '더웠다'였던 칸엔 더 가볍게, '딱 좋았다'였던 칸엔 비슷하게 골랐는지
 *
 *   휴대폰 기록(드라이브 phone_records)은 겉옷을 그 시간에 입었는지 모르므로 두 가지로 계산합니다.
 *     outer: "on"       — 하루 종일 다 잠가 입었다고 봄
 *     outer: "sensible" — 기본 규칙(보정 없음)으로 그 시간 가장 편한 쪽(입기·앞 열기·벗기)을 골랐다고 봄
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const K = () => WS.core.comfort;
  const F = () => WS.core.feedback;

  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

  /**
   * 휴대폰 기록 → 앱의 착용 기록 형식
   * @param {{reviews:Object[], outfits:Object<string,string[]>}} data  outfits: 날짜 → 그날 입은 옷 id
   * @param {Object} itemsById
   */
  function phoneToRecords(data, itemsById, { outer = "sensible" } = {}) {
    const out = [];
    for (const r of data.reviews || []) {
      const ids = (data.outfits || {})[r.date];
      if (!ids) continue;
      const rec = { date: r.date, slot: r.slot, verdict: r.verdict, temp: r.temp ?? null, feels_like: r.feels_like ?? r.temp ?? null, followed: true, worn_known: true, note: r.note || "", source: "phone" };
      const outfit = {};
      for (const id of ids) {
        const it = itemsById[id];
        if (!it || !C.ROLE_FIELD[it.category]) continue;
        const f = C.ROLE_FIELD[it.category];
        rec[`${f}_id`] = it.id; rec[`${f}_type`] = it.type; rec[`${f}_thickness`] = it.thickness;
        outfit[it.category] = it;
      }
      if (outfit["겉옷"] && rec.feels_like !== null) {
        if (outer === "on") rec.outer_state = "on";
        else {
          const c = K().outfitClo(outfit);
          rec.outer_state = K().planDay(K().emptyModel(), c.base, c.outer, [{ key: r.slot, feels: rec.feels_like }])[0].outerState;
        }
        rec.outer_on = rec.outer_state !== "off";
      }
      out.push(rec);
    }
    return out;
  }

  /** ② 하루 빼고 검증 */
  function leaveOneDayOut(records, { itemsById = null } = {}) {
    const rows = K().trainingRows(records, itemsById);
    const days = [...new Set(rows.map((r) => r.date))];
    const methods = { base: [], old: [], new: [] };
    const detail = [];
    for (const day of days) {
      const train = rows.filter((r) => r.date !== day);
      const trainRecords = (records || []).filter((r) => r && r.date !== day);
      const theta = train.length >= K().MIN_ROWS ? K().fitRows(train).theta : [0, 0, 0, 0];
      const oldDelta = -K().NEED_B * F().personalOffset(trainRecords);
      for (const row of rows.filter((r) => r.date === day)) {
        const preds = { base: K().verdictProbs(row.surplus), old: K().verdictProbs(row.surplus - oldDelta), new: K().verdictProbs(K().uOf(row, theta)) };
        const pick = (p) => p[row.score < 0 ? "cold" : row.score > 0 ? "hot" : "good"];
        for (const k of Object.keys(methods)) methods[k].push({ hit: K().mostLikely(preds[k]) === row.score, prob: pick(preds[k]) });
        detail.push({ date: row.date, slot: row.slot, verdict: row.verdict, feels: row.feels, clo: row.clo, need: row.need,
          base: K().VERDICT_BY_SCORE[K().mostLikely(preds.base)], old: K().VERDICT_BY_SCORE[K().mostLikely(preds.old)], new: K().VERDICT_BY_SCORE[K().mostLikely(preds.new)],
          probNew: pick(preds.new), probBase: pick(preds.base), theta: theta.map((v) => round(v)) });
      }
    }
    const summarize = (list) => ({ n: list.length, acc: mean(list.map((x) => (x.hit ? 1 : 0))), avgProb: mean(list.map((x) => x.prob)),
      logLoss: list.length ? -mean(list.map((x) => Math.log(Math.max(1e-9, x.prob)))) : null });
    return { n: detail.length, days: days.length, base: summarize(methods.base), old: summarize(methods.old), new: summarize(methods.new), detail };
  }

  /**
   * ③ 그날 다시 골랐다면 — 하루를 빼고 배운 모델로 그날의 시간대 체감온도에 코디를 다시 고름
   *   칸마다: 입은 보온력 vs 다시 고른 코디의 그 시간 보온력(겉옷 입기·앞 열기·벗기 반영) → 평가 방향과 맞는지
   */
  function counterfactual(records, wardrobe, { itemsById = null, occasion = "데일리" } = {}) {
    const rows = K().trainingRows(records, itemsById);
    const days = [...new Set(rows.map((r) => r.date))];
    const out = [];
    for (const day of days) {
      const train = rows.filter((r) => r.date !== day);
      const model = K().emptyModel();
      if (train.length >= K().MIN_ROWS) {
        const th = K().fitRows(train).theta;
        model.delta = th[0];
        K().MODEL_SLOTS.forEach((k, i) => { model.slot[k] = th[1 + i]; });
        model.ready = true; model.n = train.length;
      }
      const dayRows = rows.filter((r) => r.date === day);
      const slots = dayRows.map((r) => ({ key: r.slot, feels: r.feels }));
      const rec = K().pickComfortOutfit(wardrobe, { slots, model, occasion });
      dayRows.forEach((row, i) => {
        const p = rec.plan[i];
        const diff = p.clo - row.clo;
        const ok = row.score < 0 ? diff > 0.02 : row.score > 0 ? diff < -0.02 : Math.abs(diff) <= K().BAND;
        out.push({ date: day, slot: row.slot, feels: row.feels, verdict: row.verdict, worn: row.clo, picked: p.clo, diff: round(diff), ok,
          outfit: rec.outfit, state: p.outerState, goodPicked: p.probs.good,
          goodWorn: K().predict(model, row.clo, row.feels, row.slot).good });
      });
    }
    const by = (score) => out.filter((x) => (score < 0 ? x.verdict === "추웠다" : score > 0 ? x.verdict === "더웠다" : x.verdict === "딱 좋았다"));
    const rate = (list) => (list.length ? list.filter((x) => x.ok).length / list.length : null);
    return { rows: out, okRate: rate(out), cold: { n: by(-1).length, ok: rate(by(-1)) }, good: { n: by(0).length, ok: rate(by(0)) }, hot: { n: by(1).length, ok: rate(by(1)) },
      goodWorn: mean(out.map((x) => x.goodWorn)), goodPicked: mean(out.map((x) => x.goodPicked)) };
  }

  /**
   * ④ 옷별로 보기 — 같은 역할의 다른 옷을 입은 칸과 비교
   *   여유 보온력(입은 clo − 필요 clo, 내 체감 보정 전)이 비슷하거나 더 많은데 '추웠다'가 훨씬 많으면
   *   → 이름표(두께)보다 덜 따뜻한 옷일 수 있음 (예: 회색 코트). 반대면 더 따뜻한 옷일 수 있음.
   *   한 사람의 체감 차이(내 추가분)는 모든 옷에 똑같이 붙으니, 같은 역할 옷끼리 비교하면 옷 자체의 차이만 남습니다.
   */
  function itemReport(records, { itemsById = null, roles = ["겉옷", "하의", "상의"] } = {}) {
    const rows = K().trainingRows(records, itemsById);
    const out = [];
    for (const role of roles) {
      const f = C.ROLE_FIELD[role];
      const ids = [...new Set(rows.map((r) => r.record[`${f}_id`]).filter(Boolean))];
      if (ids.length < 2) continue;                       // 비교할 다른 옷이 없음
      for (const id of ids) {
        const withIt = rows.filter((r) => r.record[`${f}_id`] === id);
        const others = rows.filter((r) => r.record[`${f}_id`] && r.record[`${f}_id`] !== id);
        if (withIt.length < 2 || others.length < 2) continue;
        const rate = (list, sc) => list.filter((r) => r.score === sc).length / list.length;
        const e = { id, role, type: withIt[0].record[`${f}_type`], thickness: withIt[0].record[`${f}_thickness`], n: withIt.length,
          cold: rate(withIt, -1), hot: rate(withIt, 1), coldOthers: rate(others, -1), hotOthers: rate(others, 1),
          surplus: round(mean(withIt.map((r) => r.surplus))), surplusOthers: round(mean(others.map((r) => r.surplus))), flag: null };
        if (e.cold - e.coldOthers >= 0.5 && e.surplus >= e.surplusOthers - 0.15) e.flag = "덜 따뜻함";
        if (e.hot - e.hotOthers >= 0.5 && e.surplus <= e.surplusOthers + 0.15) e.flag = "더 따뜻함";
        e.keys = withIt.map((r) => `${r.date}|${r.slot}`);
        out.push(e);
      }
    }
    // 같이 입은 옷 가리기: 표시된 옷의 칸이 다른 표시된 옷의 칸에 모두 들어 있으면 (항상 같이 입음) 원인을 구별할 수 없음
    //   → 더 여러 날에 걸쳐 같은 결과를 보인 옷(칸이 많은 쪽)을 원인 후보로 남김
    const flagged = out.filter((e) => e.flag);
    for (const e of flagged) {
      const sup = flagged.find((o) => o !== e && o.flag === e.flag && o.keys.length > e.keys.length && e.keys.every((k) => o.keys.includes(k)));
      if (sup) { e.flag = null; e.sameAs = `${sup.type}(${sup.thickness})`; }
    }
    out.forEach((e) => delete e.keys);
    return out.sort((a, b) => (b.flag ? 1 : 0) - (a.flag ? 1 : 0) || b.n - a.n);
  }

  /** 한 번에: 두 가지 겉옷 가정 × (날짜순 · 하루 빼고 · 다시 고르기) */
  function realCheck(data, wardrobe) {
    const itemsById = Object.fromEntries((wardrobe || []).map((it) => [it.id, it]));
    const res = {};
    for (const outer of ["sensible", "on"]) {
      const records = phoneToRecords(data, itemsById, { outer });
      const all = K().fitModel(records, { itemsById });
      res[outer] = { records, model: all, chrono: K().backtest(records, { itemsById }), lodo: leaveOneDayOut(records, { itemsById }), cf: counterfactual(records, wardrobe, { itemsById }), items: itemReport(records, { itemsById }) };
    }
    return res;
  }

  WS.core.validation = { phoneToRecords, leaveOneDayOut, counterfactual, itemReport, realCheck };
})();

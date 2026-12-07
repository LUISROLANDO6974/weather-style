/* =====================================================================
 * core/phone_import.js — 📱 휴대폰으로 남긴 착용 평가 → 앱의 착용 기록 (v4.10)
 *
 *   PC를 못 켜는 날 휴대폰으로 답한 평가는 구글 드라이브 phone_records 폴더에 파일 하나씩 쌓였습니다.
 *     2026-11-26_아침_0819.json  {"kind":"review", "date", "slot", "verdict", "temp"?, "feels_like"?, "note"? …}
 *     2026-11-26_추천.json       {"kind":"recommendation", "date", "items": [그날 추천받은 옷 id …]}
 *   이 파일들을 읽어 앱의 착용 기록과 같은 모양으로 바꿉니다.
 *     · 입은 옷 = 그날 아침 추천받은 코디 (휴대폰 흐름이 '추천 → 입고 → 평가'였으므로)
 *     · 날씨가 빈 칸은 불러온 뒤 시간별 지난 날씨로 채움 (services/review_store.js fillMissingWeather)
 *     · 겉옷은 '입은 채로 평가했다'고 봄 (core/validation.js 의 outer:"on")
 *       — 휴대폰 답장에 "패딩을 입었으면 저녁에 더웠다"처럼 겉옷을 입고 평가한 말이 있고,
 *         11월 검증에서도 이 가정일 때만 새 모델이 기본 규칙보다 잘 맞혔습니다 (README 3-10)
 *
 * 화면·인터넷을 쓰지 않아 node 로 테스트합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  WS.core = WS.core || {};
  const C = WS.constants;
  const F = () => WS.core.feedback;

  const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  /**
   * JSON 여러 개(파일 내용) → { reviews, outfits, ignored }
   *   같은 날짜·시간대 평가가 여러 번이면 나중에 쓴 것(written_at)을 씀
   */
  function collect(objects) {
    const reviews = new Map(), outfits = {}, outfitAt = {};
    let ignored = 0;
    for (const d of objects || []) {
      if (!d || typeof d !== "object") { ignored++; continue; }
      if (d.kind === "recommendation" && d.date && Array.isArray(d.items)) {
        if (!outfitAt[d.date] || String(d.written_at || "") >= outfitAt[d.date]) { outfits[d.date] = d.items.map(String); outfitAt[d.date] = String(d.written_at || ""); }
      } else if (d.kind === "review" && d.date && F().VERDICTS[d.verdict] && F().SLOT_KEYS.includes(d.slot)) {
        const key = `${d.date}|${d.slot}`;
        const old = reviews.get(key);
        if (!old || String(d.written_at || "") >= String(old.written_at || "")) reviews.set(key, d);
      } else ignored++;
    }
    return { reviews: [...reviews.values()].sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot)), outfits, ignored };
  }

  /**
   * 앱 기록 모양으로 바꾸기
   * @param {{reviews:Object[], outfits:Object}} data collect() 결과
   * @param {Object<string,Object>} itemsById 내 옷장 (id → 옷)
   * @returns {{records:Object[], withOutfit:number, missingItems:number}}
   */
  function toRecords(data, itemsById = {}) {
    const records = [];
    let withOutfit = 0, missingItems = 0;
    for (const r of data.reviews || []) {
      const rec = {
        date: r.date, slot: r.slot, verdict: r.verdict, score: F().VERDICTS[r.verdict].score,
        followed: true, note: String(r.note || "").slice(0, 200), reviewed_at: String(r.written_at || ""), source: "phone",
        temp: num(r.temp), feels_like: num(r.feels_like) ?? num(r.temp), humidity: num(r.humidity), wind: num(r.wind),
        weather: r.weather || "", eval_time: r.eval_time || "", weather_source: r.temp !== undefined && r.temp !== null ? (r.weather_source || "휴대폰 답장") : "",
      };
      for (const role of C.OUTFIT_ROLES) for (const f of ["id", "type", "thickness"]) rec[`${C.ROLE_FIELD[role]}_${f}`] = "";
      const ids = (data.outfits || {})[r.date] || [];
      let found = 0;
      for (const id of ids) {
        const it = itemsById[id];
        if (!it) { missingItems++; continue; }
        const key = C.ROLE_FIELD[it.category];
        if (!key) continue;
        rec[`${key}_id`] = it.id; rec[`${key}_type`] = it.type; rec[`${key}_thickness`] = it.thickness;
        found++;
      }
      if (found && rec.top_id && rec.bottom_id) { rec.worn_known = true; withOutfit++; }
      else rec.followed = false;                          // 입은 옷을 모르면 학습에서 빼고 기록으로만 남김
      records.push(rec);
    }
    settleOuter(records);
    return { records, withOutfit, missingItems };
  }

  /** 겉옷 상태 정하기 — 휴대폰 기록은 '입은 채로 평가' (이미 정한 건 그대로) → 정한 개수 */
  function settleOuter(records) {
    let n = 0;
    for (const rec of records || []) {
      if (rec.source !== "phone" || rec.outer_state || !rec.outer_id) continue;
      rec.outer_state = "on";
      rec.outer_on = true;
      n++;
    }
    return n;
  }

  /** 파일 이름으로 휴대폰 기록인지 대강 보기 (폴더를 통째로 고를 때 다른 파일 건너뛰기) */
  const looksLikePhoneFile = (name) => /^\d{4}-\d{2}-\d{2}_.+\.json$/i.test(String(name || ""));

  WS.core.phone = { collect, toRecords, settleOuter, looksLikePhoneFile };
})();

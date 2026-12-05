/* =====================================================================
 * core/feedback.js — 착용 기록(리뷰)으로 '내 체감 보정값'을 배우고, 추천이 맞았는지 검증
 *
 * 흐름
 *   ① 추천한 날의 날씨 + 추천한 옷 + 그때 적용한 보정값을 '스냅샷'으로 남김   (makeSnapshot)
 *   ② 입어 본 뒤 하루 세 번(🌅 아침 7:40 · ☀️ 점심 12:15 · 🌆 저녁 17:15)
 *      "추웠다 / 딱 좋았다 / 더웠다" 를 붙여 기록 한 줄씩 완성                    (makeRecord)
 *      → 기록 한 줄 = 날짜 + 시간대 + 그 시각 날씨 + 그날 입은 옷 + 평가
 *   ③ 기록이 쌓이면 보정값(℃)을 계산해 다음 추천에 반영                          (personalOffset)
 *   ④ 적중률·조건별 통계로 추천이 실제로 맞았는지 확인                            (hitRate, breakdown ...)
 *
 * 보정값이 뜻하는 것
 *   추천에 쓰는 기온 = 실제 기온 + 보정값
 *   보정값 -2℃ = "나는 남들보다 2℃ 더 춥게 느낀다" → 2℃ 더 추운 날처럼 옷을 고름
 *
 * 보정값 계산 (단순하고 설명 가능한 규칙)
 *   기록 한 줄의 '정답 보정값' = 그날 적용한 보정값 + STEP × 평가점수
 *       추웠다 -1 → 그날보다 2℃ 더 낮췄어야 함 / 딱 좋았다 0 → 그대로가 정답 / 더웠다 +1 → 2℃ 더 높였어야 함
 *   내 보정값 = 최근 기록일수록 크게 반영한 '정답 보정값'의 가중 평균 (0.5℃ 단위, ±MAX_OFFSET 범위)
 *   그날 적용한 보정값을 함께 저장하기 때문에, 보정이 맞아 "딱 좋았다"가 이어지면 값이 그대로 유지됩니다.
 *
 * 이 파일은 화면·인터넷·저장소를 쓰지 않는 순수 계산이라 node 로 단독 테스트할 수 있습니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;

  const VERDICTS = {
    "추웠다": { score: -1, emoji: "🥶" },
    "딱 좋았다": { score: 0, emoji: "😊" },
    "더웠다": { score: 1, emoji: "🥵" },
  };
  const VERDICT_KEYS = Object.keys(VERDICTS);

  // 하루 세 번 기록하는 시간대 (time = 알림 시각, from~to = 그 시간대로 보는 범위)
  const SLOTS = [
    { key: "아침", emoji: "🌅", time: "07:40", from: 4 * 60, to: 10 * 60 },
    { key: "점심", emoji: "☀️", time: "12:15", from: 10 * 60, to: 15 * 60 },
    { key: "저녁", emoji: "🌆", time: "17:15", from: 15 * 60, to: 28 * 60 },   // 밤·새벽(~04:00)까지 저녁으로 봄
  ];
  const SLOT_KEYS = SLOTS.map((s) => s.key);
  const LEGACY_SLOT = "하루";   // 시간대 없이 하루 한 번 남긴 예전 기록

  const STEP = 2.0;            // 추웠다·더웠다 한 번이 뜻하는 보정 폭 (℃)
  const DECAY = 0.9;           // 한 기록 전의 반영 비율 (최근 기록일수록 크게, 하루 3개라 천천히 줄임)
  const MIN_REVIEWS = 3;       // 이만큼 쌓이기 전에는 보정하지 않음 (우연한 하루에 흔들리지 않게)
  const MAX_OFFSET = 6.0;      // 보정 한계 (℃)
  const WINDY_MS = 5.0;        // 이 풍속부터 '바람 센 날'
  const RAINY_PROB = 30;       // 이 강수확률부터 '비 예보'
  const SNAPSHOT_KEEP_DAYS = 14;

  const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
  const round1 = (v) => Math.round(v * 10) / 10;
  const roundHalf = (v) => { const r = Math.round(v * 2) / 2; return r === 0 ? 0 : r; };   // '-0' 방지
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** 'YYYY-MM-DD' (그 PC의 날짜) */
  function dateKey(d = new Date()) {
    const p = (v) => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // -------------------------------------------------------------------
  // 시간대
  // -------------------------------------------------------------------
  const slotInfo = (key) => SLOTS.find((s) => s.key === key) || { key: LEGACY_SLOT, emoji: "📅", time: "", from: 0, to: 0 };
  const slotOf = (r) => (r && SLOT_KEYS.includes(r.slot) ? r.slot : LEGACY_SLOT);
  const slotOrder = (key) => { const i = SLOT_KEYS.indexOf(key); return i < 0 ? -1 : i; };
  const slotLabel = (key) => { const s = slotInfo(key); return s.time ? `${s.emoji} ${s.key} ${s.time.replace(/^0/, "")}` : `${s.emoji} ${s.key}`; };

  /** 지금 시각이 어느 시간대인지 (04~10시 아침, 10~15시 점심, 그 외 저녁) */
  function slotForTime(d = new Date()) {
    let m = d.getHours() * 60 + d.getMinutes();
    if (m < 4 * 60) m += 24 * 60;
    return (SLOTS.find((s) => m >= s.from && m < s.to) || SLOTS[2]).key;
  }

  /** 그 날짜의 그 시간대 시각(Date) */
  function slotDate(date, key) {
    const s = slotInfo(key);
    return new Date(`${date}T${s.time || "12:00"}:00`);
  }

  /** 기록 한 줄을 구분하는 열쇠: '2026-11-20|아침' */
  const recordKey = (r) => `${r.date}|${slotOf(r)}`;
  const compareRecords = (a, b) => String(a.date).localeCompare(String(b.date)) || slotOrder(slotOf(a)) - slotOrder(slotOf(b));

  /**
   * 시간별 예보에서 그 시각의 날씨 (분 단위는 앞뒤 시각 사이를 직선으로 보간)
   * @param {{time:string[], temperature_2m:number[], ...}} hourly  Open-Meteo 'hourly' 응답 그대로
   * @param {Date} when
   * @returns {{temp, feelsLike, humidity, wind, weatherCode, time}|null}
   */
  function weatherAtTime(hourly, when) {
    if (!hourly || !Array.isArray(hourly.time) || !hourly.time.length) return null;
    const p = (v) => String(v).padStart(2, "0");
    const hourKey = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`;
    const base = new Date(when); base.setMinutes(0, 0, 0);
    const next = new Date(base); next.setHours(base.getHours() + 1);
    const i = hourly.time.indexOf(hourKey(base));
    if (i < 0) return null;
    const j = hourly.time.indexOf(hourKey(next));
    const frac = j < 0 ? 0 : new Date(when).getMinutes() / 60;
    const at = (name) => {
      const arr = hourly[name] || [];
      const a = num(arr[i]), b = j < 0 ? null : num(arr[j]);
      if (a === null) return null;
      return b === null ? a : round1(a + (b - a) * frac);
    };
    const codes = hourly.weather_code || [];
    return {
      temp: at("temperature_2m"), feelsLike: at("apparent_temperature"), humidity: at("relative_humidity_2m"),
      wind: at("wind_speed_10m"), weatherCode: frac >= 0.5 && j >= 0 ? codes[j] : codes[i],
      time: `${hourKey(new Date(when)).slice(0, 11)}${p(new Date(when).getHours())}:${p(new Date(when).getMinutes())}`,
    };
  }

  /** 두 날짜('YYYY-MM-DD') 사이 일수: daysBetween('2026-11-20', '2026-11-23') = 3 */
  function daysBetween(from, to) {
    return Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000);
  }

  /** 지난 날 기록을 넣을 수 있는 기간 (오늘 포함 최근 며칠) */
  const BACKFILL_DAYS = 30;

  /** 날씨가 비어 있고 시간대가 있어 나중에 채울 수 있는 기록 */
  const missingWeather = (records) => (records || []).filter((r) => r && num(r.temp) === null && SLOT_KEYS.includes(r.slot));

  /** 기록에 입은 옷 정보가 있는지 */
  const hasOutfit = (r) => C.OUTFIT_ROLES.some((role) => r && r[`${C.ROLE_FIELD[role]}_type`]);

  /** 스냅샷·기록에서 옷 정보 열만 꺼내기 (그날 다른 기록에 옮겨 적을 때) */
  function outfitFields(snap) {
    const out = {};
    for (const role of C.OUTFIT_ROLES) {
      const key = C.ROLE_FIELD[role];
      for (const f of ["id", "type", "thickness"]) out[`${key}_${f}`] = snap[`${key}_${f}`] || "";
    }
    for (const f of ["dress_id", "dress_type", "dress_thickness"]) out[f] = snap[f] || "";
    for (const f of ["clo_base", "clo_outer"]) if (snap[f] !== undefined) out[f] = snap[f];
    return out;
  }

  /** 기록 한 줄에서 '그날 입은 옷' 스냅샷만 다시 만들기 (같은 날 다른 시간대를 넣을 때) */
  function snapshotFromRecord(r) {
    return {
      date: r.date, rec_time: r.rec_time || "", occasion: r.occasion || "",
      temp: null, feels_like: null, humidity: null, wind: null, rain_prob: num(r.rain_prob), weather: "",
      offset_applied: Number(r.offset_applied) || 0, used_temp: num(r.used_temp),
      rec_temp: r.rec_temp !== undefined ? num(r.rec_temp) : num(r.temp),
      ...outfitFields(r),
    };
  }

  /** 추천에 쓸 기온 = 실제 기온 + 보정값 */
  const effectiveTemp = (temp, offset) => Number(temp) + (Number(offset) || 0);

  // -------------------------------------------------------------------
  // ① 스냅샷: 그날 추천한 내용 (표의 한 줄처럼 평평한 형태 — CSV 로 바로 내보낼 수 있음)
  // -------------------------------------------------------------------
  /**
   * @param {{date:string, time:string, occasion:string, current:Object, rainProb:number,
   *          offset:number, outfit:Object, dress:Object|null}} p
   */
  /**
   * @param {Object} p
   * @param {{method?:string, delta?:number, slot?:Object, base?:number, outer?:number}|null} [p.comfort]
   *   보온력(clo) 모델로 추천했을 때: 추천 방식·그때 쓴 내 추가 보온력·기본 옷/겉옷 보온력 (검증·CSV용)
   */
  function makeSnapshot({ date, time, occasion, current, rainProb, offset, outfit, dress = null, comfort = null }) {
    const temp = num(current.temp);
    const applied = Number(offset) || 0;
    const snap = {
      date, rec_time: time || "", occasion: occasion || "",
      temp, feels_like: num(current.feelsLike), humidity: num(current.humidity), wind: num(current.wind),
      rain_prob: num(rainProb) ?? 0, weather: current.weather || "",
      offset_applied: applied,
      used_temp: temp === null ? null : round1(effectiveTemp(temp, applied)),
    };
    for (const role of C.OUTFIT_ROLES) {
      const it = outfit ? outfit[role] : null;
      const key = C.ROLE_FIELD[role];
      snap[`${key}_id`] = it ? it.id : "";
      snap[`${key}_type`] = it ? it.type : "";
      snap[`${key}_thickness`] = it ? it.thickness : "";
    }
    snap.dress_id = dress ? dress.id : "";
    snap.dress_type = dress ? dress.type : "";
    snap.dress_thickness = dress ? dress.thickness : "";
    const K = WS.core.comfort;
    if (K) {
      const c = K.outfitClo(outfit || {}, dress && !(outfit && outfit["상의"]) ? dress : null);
      snap.clo_base = c.base;
      snap.clo_outer = c.outer;
    }
    snap.rec_method = (comfort && comfort.method) || "band";
    if (comfort && comfort.method === "clo") snap.model_delta = Number(comfort.delta) || 0;
    return snap;
  }

  /** 스냅샷의 옷을 한 줄로: '니트(두꺼움) · 슬랙스(중간) · 코트(두꺼움) · 로퍼(중간)' */
  function outfitText(rec) {
    const parts = [];
    for (const role of C.OUTFIT_ROLES) {
      const key = C.ROLE_FIELD[role];
      if (rec[`${key}_type`]) parts.push(`${rec[`${key}_type`]}(${rec[`${key}_thickness`]})`);
    }
    return parts.length ? parts.join(" · ") : "옷 정보 없음";
  }

  // -------------------------------------------------------------------
  // ② 기록 한 줄 = 스냅샷 + 내 평가
  // -------------------------------------------------------------------
  /**
   * @param {Object} snapshot 그날 추천 스냅샷 (입은 옷·추천 기온·적용 보정값)
   * @param {string} verdict 추웠다 / 딱 좋았다 / 더웠다
   * @param {{slot?:string, weather?:Object, followed?:boolean, note?:string, reviewedAt?:string}} opts
   *   weather: 평가한 시각의 날씨 { temp, feelsLike, humidity, wind, weather, time, source }
   *            → 기록의 temp·feels_like·humidity·wind 는 '그 시각 날씨', rec_temp 는 '추천할 때 기온'
   */
  function makeRecord(snapshot, verdict, { slot = null, weather = null, followed = true, note = "", reviewedAt = "", outerOn = null, wornKnown = false } = {}) {
    if (!VERDICTS[verdict]) throw new Error(`알 수 없는 평가: ${verdict}`);
    if (slot !== null && !SLOT_KEYS.includes(slot)) throw new Error(`알 수 없는 시간대: ${slot}`);
    const rec = {
      ...snapshot,
      rec_temp: snapshot.rec_temp !== undefined ? snapshot.rec_temp : snapshot.temp,
      verdict, score: VERDICTS[verdict].score,
      followed: Boolean(followed),                 // 추천대로 입었는지 (아니면 적중률에서 제외)
      note: String(note || "").trim().slice(0, 200),
      reviewed_at: reviewedAt,
    };
    // 평가할 때 겉옷을 입고 있었는지 — 보온력 모델은 '그때 실제로 입은 옷'으로 배웁니다 (겉옷 벗고 추웠다 ≠ 겉옷 입고 추웠다)
    if (outerOn !== null && snapshot.outer_type) rec.outer_on = Boolean(outerOn);
    // 지난 날 입력에서 입은 옷을 직접 골랐다면 (추천과 달라도) 입은 옷은 정확함 → 보온력 모델 학습에는 씀
    if (wornKnown) rec.worn_known = true;
    if (slot) rec.slot = slot;
    if (weather) {
      rec.temp = num(weather.temp);
      rec.feels_like = num(weather.feelsLike);
      rec.humidity = num(weather.humidity);
      rec.wind = num(weather.wind);
      if (weather.weather) rec.weather = weather.weather;
      rec.eval_time = weather.time || "";
      rec.weather_source = weather.source || "";
    }
    return rec;
  }

  /** 같은 날짜·시간대 기록은 새 것으로 바꾸고, 날짜·시간대 순으로 정렬한 새 배열 */
  function upsertRecord(records, record) {
    const key = recordKey(record);
    return [...records.filter((r) => recordKey(r) !== key), record].sort(compareRecords);
  }

  /** 그 날짜의 시간대별 기록 { 아침: 기록|null, 점심: …, 저녁: …, 하루: … } */
  function dayRecords(records, date) {
    const out = { [LEGACY_SLOT]: null };
    for (const k of SLOT_KEYS) out[k] = null;
    for (const r of records || []) if (r && r.date === date) out[slotOf(r)] = r;
    return out;
  }

  /** 학습·적중률에 쓰는 기록: 추천대로 입었고 평가가 있는 것 (날짜순) */
  function usable(records) {
    return (records || [])
      .filter((r) => r && r.followed !== false && VERDICTS[r.verdict] && num(r.offset_applied) !== null)
      .sort(compareRecords);
  }

  // -------------------------------------------------------------------
  // ③ 내 체감 보정값
  // -------------------------------------------------------------------
  const targetOffset = (r) => Number(r.offset_applied) + STEP * VERDICTS[r.verdict].score;

  /** @returns {number} 보정값(℃). 기록이 MIN_REVIEWS 보다 적으면 0 */
  function personalOffset(records) {
    const rows = usable(records);
    if (rows.length < MIN_REVIEWS) return 0;
    let sum = 0, weightSum = 0;
    rows.forEach((r, i) => {
      const w = Math.pow(DECAY, rows.length - 1 - i);   // 가장 최근 기록의 가중치가 1
      sum += w * targetOffset(r);
      weightSum += w;
    });
    return clamp(roundHalf(sum / weightSum), -MAX_OFFSET, MAX_OFFSET);
  }

  /** 보정값을 사람 말로 */
  function offsetText(offset) {
    if (!offset) return "보정 없음 (0℃)";
    const sign = offset > 0 ? "+" : "−";
    return `${sign}${Math.abs(offset).toFixed(1)}℃ · ${offset < 0 ? "남들보다 춥게 느끼는 편" : "남들보다 덥게 느끼는 편"}`;
  }

  /** 학습 상태 요약 */
  function learningStatus(records) {
    const n = usable(records).length;
    const offset = personalOffset(records);
    return {
      count: n, offset, ready: n >= MIN_REVIEWS, remaining: Math.max(0, MIN_REVIEWS - n),
      text: n >= MIN_REVIEWS
        ? `기록 ${n}개로 계산한 내 보정값: ${offsetText(offset)}`
        : `기록 ${n}개 — ${MIN_REVIEWS - n}개 더 쌓이면 보정을 시작합니다.`,
    };
  }

  // -------------------------------------------------------------------
  // ④ 검증: 추천이 실제로 맞았는가
  // -------------------------------------------------------------------
  function tally(rows) {
    const t = { n: rows.length, cold: 0, good: 0, hot: 0 };
    for (const r of rows) {
      if (r.score < 0) t.cold++; else if (r.score > 0) t.hot++; else t.good++;
    }
    t.rate = t.n ? t.good / t.n : null;      // 적중률 = '딱 좋았다' 비율
    return t;
  }

  const hitRate = (records) => tally(usable(records)).rate;
  const pct = (rate) => (rate === null || rate === undefined ? "-" : `${Math.round(rate * 100)}%`);

  /** 보정을 적용하기 전(보정값 0)과 적용한 뒤의 적중률 비교 */
  function beforeAfter(records) {
    const rows = usable(records);
    return {
      before: tally(rows.filter((r) => Number(r.offset_applied) === 0)),
      after: tally(rows.filter((r) => Number(r.offset_applied) !== 0)),
    };
  }

  /** 기온대 이름 (상의 두께 기준 구간) */
  function tempBand(temp) {
    const band = W.thicknessForTemp(temp, "상의");
    return { [W.THIN]: "더운 날 (23℃ 이상)", [W.MEDIUM]: "선선한 날 (12~23℃)", [W.THICK]: "추운 날 (12℃ 미만)" }[band];
  }

  /** 조건별 표: [{조건, 기록, 추웠다, 딱 좋았다, 더웠다, 적중률}] — 기록이 없는 조건은 뺌 */
  function breakdown(records) {
    const rows = usable(records);
    const groups = [["전체", rows]];
    const add = (label, fn) => groups.push([label, rows.filter(fn)]);
    for (const k of [...SLOT_KEYS, LEGACY_SLOT]) add(`시간대: ${slotLabel(k)}`, (r) => slotOf(r) === k);
    add(`바람 센 날 (${WINDY_MS} m/s 이상)`, (r) => num(r.wind) !== null && r.wind >= WINDY_MS);
    add(`바람 약한 날 (${WINDY_MS} m/s 미만)`, (r) => num(r.wind) !== null && r.wind < WINDY_MS);
    add(`비 예보 (강수확률 ${RAINY_PROB}% 이상)`, (r) => (num(r.rain_prob) ?? 0) >= RAINY_PROB);
    for (const label of ["더운 날 (23℃ 이상)", "선선한 날 (12~23℃)", "추운 날 (12℃ 미만)"]) {
      add(label, (r) => num(r.temp) !== null && tempBand(r.temp) === label);
    }
    for (const occ of [...new Set(rows.map((r) => r.occasion).filter(Boolean))]) add(`상황: ${occ}`, (r) => r.occasion === occ);
    return groups.filter(([, g]) => g.length).map(([label, g]) => {
      const t = tally(g);
      return { "조건": label, "기록": t.n, "추웠다": t.cold, "딱 좋았다": t.good, "더웠다": t.hot, "적중률": pct(t.rate) };
    });
  }

  /** 틀린 날에서 보이는 경향 (조건마다 기록이 3개 이상일 때만 말함) */
  function insights(records) {
    const rows = usable(records);
    const out = [];
    const MIN = 3;
    const windy = tally(rows.filter((r) => num(r.wind) !== null && r.wind >= WINDY_MS));
    const calm = tally(rows.filter((r) => num(r.wind) !== null && r.wind < WINDY_MS));
    if (windy.n >= MIN && calm.n >= MIN && windy.cold / windy.n - calm.cold / calm.n >= 0.3) {
      out.push(`바람 센 날에 '추웠다'가 많아요 (${windy.cold}/${windy.n}회 · 바람 약한 날은 ${calm.cold}/${calm.n}회). 풍속을 추천 기온에 반영하는 규칙을 검토해 볼 만합니다.`);
    }
    const bySlot = Object.fromEntries(SLOT_KEYS.map((k) => [k, tally(rows.filter((r) => slotOf(r) === k))]));
    const coldSlots = SLOT_KEYS.filter((k) => bySlot[k].n >= MIN && bySlot[k].cold / bySlot[k].n >= 0.5);
    const hotSlots = SLOT_KEYS.filter((k) => bySlot[k].n >= MIN && bySlot[k].hot / bySlot[k].n >= 0.5);
    if (coldSlots.length && hotSlots.length) {
      out.push(`${coldSlots.join("·")}엔 '추웠다', ${hotSlots.join("·")}엔 '더웠다'가 많아요. 같은 옷으로 하루를 버티기 어려운 일교차 문제예요. ` +
        "기온 하나로 고르는 지금 방식 대신 '아침 기온으로 겉옷, 낮 기온으로 상의'를 고르는 규칙이 다음 개선 과제입니다.");
    } else {
      for (const k of coldSlots) out.push(`${slotLabel(k)}에 '추웠다'가 많아요 (${bySlot[k].cold}/${bySlot[k].n}회).`);
      for (const k of hotSlots) out.push(`${slotLabel(k)}에 '더웠다'가 많아요 (${bySlot[k].hot}/${bySlot[k].n}회).`);
    }
    const all = tally(rows);
    if (all.n >= MIN && all.cold / all.n >= 0.5) out.push(`전체의 절반 이상(${all.cold}/${all.n}회)이 '추웠다'예요. 보정값을 낮추는 쪽으로 반영됩니다.`);
    if (all.n >= MIN && all.hot / all.n >= 0.5) out.push(`전체의 절반 이상(${all.hot}/${all.n}회)이 '더웠다'예요. 보정값을 높이는 쪽으로 반영됩니다.`);
    const recent = tally(rows.slice(-5));
    if (rows.length >= 8 && recent.rate !== null && all.rate !== null && recent.rate - all.rate >= 0.15) {
      out.push(`최근 5번의 적중률(${pct(recent.rate)})이 전체(${pct(all.rate)})보다 높아요. 보정이 효과를 내고 있습니다.`);
    }
    return out;
  }

  // -------------------------------------------------------------------
  // 내보내기 (엑셀·파이썬 분석용 CSV)
  // -------------------------------------------------------------------
  function csvColumns() {
    const cols = ["date", "slot", "eval_time", "verdict", "score", "followed", "occasion", "temp", "feels_like", "humidity", "wind",
      "rain_prob", "weather", "weather_source", "rec_temp", "offset_applied", "used_temp"];
    for (const role of C.OUTFIT_ROLES) {
      const key = C.ROLE_FIELD[role];
      cols.push(`${key}_type`, `${key}_thickness`, `${key}_id`);
    }
    return [...cols, "dress_id", "dress_type", "dress_thickness", "outer_on", "worn_known", "clo_base", "clo_outer", "rec_method", "model_delta",
      "note", "rec_time", "reviewed_at"];
  }

  function toCsv(records) {
    const cols = csvColumns();
    const cell = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(",")];
    for (const r of records || []) lines.push(cols.map((c) => cell(c === "slot" ? slotOf(r) : r[c])).join(","));
    return lines.join("\r\n") + "\r\n";
  }

  /** 오래된 스냅샷 지우기 (기록으로 남지 않은 추천은 2주만 보관) */
  function pruneSnapshots(snapshots, today = dateKey()) {
    const limit = new Date(`${today}T00:00:00`);
    limit.setDate(limit.getDate() - SNAPSHOT_KEEP_DAYS);
    const cut = dateKey(limit);
    return Object.fromEntries(Object.entries(snapshots || {}).filter(([d]) => d >= cut));
  }

  WS.core.feedback = {
    VERDICTS, VERDICT_KEYS, STEP, DECAY, MIN_REVIEWS, MAX_OFFSET, WINDY_MS, RAINY_PROB,
    SLOTS, SLOT_KEYS, LEGACY_SLOT, slotInfo, slotOf, slotLabel, slotForTime, slotDate, recordKey, compareRecords, weatherAtTime,
    BACKFILL_DAYS, daysBetween, missingWeather, hasOutfit, outfitFields, snapshotFromRecord,
    dateKey, effectiveTemp, makeSnapshot, outfitText, makeRecord, upsertRecord, dayRecords, usable,
    targetOffset, personalOffset, offsetText, learningStatus,
    tally, hitRate, pct, beforeAfter, tempBand, breakdown, insights, csvColumns, toCsv, pruneSnapshots,
  };
})();

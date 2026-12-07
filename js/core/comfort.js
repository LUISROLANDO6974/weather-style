/* =====================================================================
 * core/comfort.js — 보온력(clo) 기반 체감 모델 · 겹쳐입기 코디 · 검증
 *
 * 왜 바꿨나
 *   기존 방식은 '기온 → 두께 3단계(얇음·중간·두꺼움)'로 옷을 골랐습니다.
 *   그래서 보정값이 바뀌어도 기온이 구간 경계 근처가 아니면 추천이 그대로였고,
 *   아침엔 춥고 점심엔 더운 '일교차'를 옷 한 벌로 풀 방법이 없었습니다.
 *
 * 이 파일이 하는 일
 *   ① 옷마다 보온력(clo)을 붙입니다.        1 clo ≈ 정장 한 벌 (ISO 9920·ASHRAE 55 단위)
 *   ② 날씨마다 필요한 보온력을 계산합니다.   필요 clo = 1.55 − 0.05 × 체감온도
 *   ③ 착용 기록으로 '나에게 더 필요한 보온력'을 배웁니다.  (순서형 로지스틱 모델, 시간대별)
 *        여유 보온력 u = 입은 clo − 필요 clo − 내 추가분 − 시간대 추가분
 *        u 가 −0.12 보다 작으면 '추웠다', +0.12 보다 크면 '더웠다' 쪽으로 확률이 기웁니다.
 *   ④ 시간대마다 필요한 보온력을 맞추도록 코디를 고릅니다.
 *        기본 옷(상의·하의·신발)은 벗을 수 없고, 겉옷은 시간대마다 입거나 벗을 수 있다고 보고
 *        아침·점심·저녁 '딱 좋을 확률'의 평균이 가장 높은 조합을 고릅니다.
 *   ⑤ 검증: 지난 기록으로 '예측이 맞았는지'(시간 순서 백테스트)와 가상 사용자 모의실험.
 *
 * 숫자(옷별 clo, 필요 clo 식)는 표준표의 비슷한 옷 값과 '기온별 옷차림' 표에 맞춘 시작값이고,
 * 사람마다 다른 부분은 ③에서 기록으로 고쳐 나갑니다.
 *
 * 화면·인터넷·저장소를 쓰지 않는 순수 계산이라 node 로 단독 테스트할 수 있습니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;
  const O = WS.core.outfit;
  const F = () => WS.core.feedback;

  // -------------------------------------------------------------------
  // ① 옷 보온력 표 (clo) — [얇음, 중간, 두꺼움]
  //   ISO 9920 / ASHRAE 55 표에서 가장 비슷한 옷의 값을 참고한 근사값입니다.
  //   예) 반팔티 0.08 · 긴팔 셔츠 0.25 · 두꺼운 스웨터 0.36 · 얇은 바지 0.15 · 두꺼운 바지 0.24 · 코트 약 0.6
  // -------------------------------------------------------------------
  const CLO_TABLE = {
    "민소매": [0.05, 0.06, 0.08], "반팔티": [0.08, 0.09, 0.12], "긴팔티": [0.12, 0.17, 0.25],
    "셔츠": [0.19, 0.25, 0.30], "블라우스": [0.15, 0.20, 0.27], "맨투맨": [0.25, 0.34, 0.40],
    "후드티": [0.28, 0.37, 0.45], "니트": [0.25, 0.30, 0.36],
    "반바지": [0.06, 0.08, 0.10], "면바지": [0.15, 0.20, 0.24], "청바지": [0.18, 0.22, 0.26],
    "슬랙스": [0.15, 0.20, 0.24], "치마": [0.10, 0.14, 0.23],
    "원피스": [0.23, 0.33, 0.47],
    "가디건": [0.20, 0.28, 0.36], "자켓": [0.30, 0.36, 0.44], "트렌치코트": [0.40, 0.50, 0.60],
    "야상": [0.40, 0.48, 0.60], "코트": [0.50, 0.60, 0.75], "패딩": [0.45, 0.65, 0.85], "가죽자켓": [0.30, 0.40, 0.50],
    "운동화": [0.02, 0.03, 0.04], "구두": [0.02, 0.02, 0.03], "로퍼": [0.02, 0.02, 0.03],
    "부츠": [0.06, 0.08, 0.10], "샌들": [0.01, 0.02, 0.02], "슬리퍼": [0.01, 0.02, 0.03],
  };
  const BASE_CLO = 0.06;          // 속옷·양말 (항상 입는다고 봄)
  const UNKNOWN_CLO = 0.15;       // 표에 없는 옷

  // ② 필요 보온력 = NEED_A − NEED_B × 체감온도  (체감 1℃ 내려갈 때마다 0.05 clo 더)
  //    0℃ ≈ 1.55 clo (두꺼운 니트+청바지+패딩) · 12℃ ≈ 0.95 (니트+청바지+자켓) · 20℃ ≈ 0.55 (긴팔+면바지)
  const NEED_A = 1.55, NEED_B = 0.05, NEED_MIN = 0.2, NEED_MAX = 2.0;

  // ③ 체감 모델 — 여유 보온력이 ±BAND 안이면 '딱 좋았다' 쪽, SCALE 은 경계가 얼마나 흐릿한지
  const BAND = 0.12, SCALE = 0.05;
  const PRIOR_SD = 0.25;          // 내 추가 보온력의 처음 믿음: 0 ± 0.25 clo (≈ ±5℃)
  const SLOT_PRIOR_SD = 0.10;     // 시간대 추가분의 처음 믿음: 0 ± 0.10 clo (기록이 적으면 0 근처로 당김)
  const MODEL_SLOTS = ["아침", "점심", "저녁"];
  const MIN_ROWS = 3;

  // ④ 코디 점수
  const COMFORT_WEIGHT = 30;      // '딱 좋을 확률' 평균(0~1) × 30 → 상황(TPO) 가산점보다 먼저
  const TYPE_SCORE_WEIGHT = 0.5;
  const OCCASION_SCALE = 0.6;     // 상황 가산점은 기존 표의 0.6배 — 기존 표는 '두께가 맞는 옷' 안에서만 쓰던 값이라 그대로 쓰면 계절감을 덮음
  const REPEAT_PENALTY = 2.0;
  const OPEN_RATIO = 0.5;         // 겉옷 앞을 열면 보온력이 절반쯤 (지퍼·단추를 연 패딩·코트)
  const OPEN_MIN_CLO = 0.45;      // 앞 열기는 두꺼운 겉옷만 (가디건·얇은 자켓은 열어도 차이가 작아 그냥 벗음)
  const ROLE_CAP = 10;            // 역할별 후보 최대 개수 (조합 수 제한)
  // 계절감: 기존 '기온→두께' 표를 부드러운 점수로 재사용 (영하 아침에 반팔티+패딩 같은 어색한 조합 방지)
  //   기본 옷(상의·하의·원피스)은 하루 중 가장 따뜻한 때, 겉옷은 가장 추운 때, 신발은 하루 평균 기준
  const SEASON_PENALTY = { 0: 0, 1: -1.5, 2: -6 };
  // 두께와 상관없이 여름에만 입는 종류 — 하루 중 가장 따뜻한 때도 이 온도 아래면 계절감 크게 감점 (v4: '신발 바꿔줘'에 영하 샌들이 나오던 문제)
  const SUMMER_TYPES = ["샌들", "슬리퍼", "반바지", "민소매"];
  const SUMMER_MIN = 18;
  /** 그날 날씨에 계절이 안 맞는 종류인지 (대화의 '바꿔줘'에서 대안 고를 때) */
  const offSeason = (it, slots) => SUMMER_TYPES.includes(it.type) && Math.max(...slots.map((x) => Number(x.feels))) < SUMMER_MIN;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round2 = (v) => Math.round(v * 100) / 100;
  const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
  const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));
  const logSigmoid = (z) => (z >= 0 ? -Math.log1p(Math.exp(-z)) : z - Math.log1p(Math.exp(z)));

  // -------------------------------------------------------------------
  // 보온력 계산
  // -------------------------------------------------------------------
  function itemClo(type, thickness) {
    const row = CLO_TABLE[type];
    if (!row) return UNKNOWN_CLO;
    const i = W.THICKNESS_ORDER.indexOf(thickness);
    return row[i < 0 ? 1 : i];
  }
  const cloOf = (item) => (item ? itemClo(item.type, item.thickness) : 0);

  /**
   * 코디 한 벌의 보온력. 원피스가 있으면 상의·하의 대신 원피스로 계산합니다.
   * @returns {{base:number, outer:number, total:number, parts:Array<{role,type,thickness,clo}>}}
   */
  function outfitClo(outfit, dress = null) {
    const parts = [];
    const add = (role, it) => { if (it) parts.push({ role, type: it.type, thickness: it.thickness, clo: cloOf(it) }); };
    if (dress) add("원피스", dress);
    else { add("상의", outfit && outfit["상의"]); add("하의", outfit && outfit["하의"]); }
    add("신발", outfit && outfit["신발"]);
    const base = round2(BASE_CLO + parts.reduce((s, p) => s + p.clo, 0));
    const outer = round2(cloOf(outfit && outfit["겉옷"]));
    if (outfit && outfit["겉옷"]) add("겉옷", outfit["겉옷"]);
    return { base, outer, total: round2(base + outer), parts };
  }

  /** 체감온도 → 필요 보온력 (clo) */
  const needClo = (feels) => clamp(NEED_A - NEED_B * Number(feels), NEED_MIN, NEED_MAX);
  /** clo 차이 → 체감온도 차이(℃): 0.05 clo ≈ 1℃ */
  const cloToC = (clo) => clo / NEED_B;

  // -------------------------------------------------------------------
  // 체감 확률 (순서형 로지스틱)
  // -------------------------------------------------------------------
  /** 여유 보온력 u → { cold, good, hot } (합 1) */
  function verdictProbs(u) {
    const cold = sigmoid(-(u + BAND) / SCALE);
    const hot = sigmoid((u - BAND) / SCALE);
    return { cold, good: Math.max(1e-12, 1 - cold - hot), hot };
  }

  /** log P(평가 | u) — 평가점수: 추웠다 −1 · 딱 좋았다 0 · 더웠다 +1 */
  function logProb(score, u) {
    if (score < 0) return logSigmoid(-(u + BAND) / SCALE);
    if (score > 0) return logSigmoid((u - BAND) / SCALE);
    return Math.log(verdictProbs(u).good);
  }

  /** d/du log P(평가 | u) */
  function dLogProb(score, u) {
    const p = verdictProbs(u);
    if (score < 0) return -(1 - p.cold) / SCALE;
    if (score > 0) return (1 - p.hot) / SCALE;
    return (p.cold * (1 - p.cold) - p.hot * (1 - p.hot)) / (SCALE * p.good);
  }
  const d2LogProb = (score, u, eps = 1e-4) => (dLogProb(score, u + eps) - dLogProb(score, u - eps)) / (2 * eps);

  const VERDICT_BY_SCORE = { "-1": "추웠다", 0: "딱 좋았다", 1: "더웠다" };
  function mostLikely(p) {
    if (p.good >= p.cold && p.good >= p.hot) return 0;
    return p.cold > p.hot ? -1 : 1;
  }

  // -------------------------------------------------------------------
  // 착용 기록 → 학습용 줄
  // -------------------------------------------------------------------
  /** 실제로 입은 옷을 아는 기록인지: 추천대로 입었거나, 지난 날 입력에서 입은 옷을 직접 고른 기록 */
  function wornKnown(r) {
    if (!r) return false;
    if (r.followed !== false) return true;
    if (r.worn_known === true) return true;
    return !r.rec_time && !r.occasion && F().hasOutfit(r);   // 예전 '지난 날 입력' 기록 (입은 옷을 직접 고름)
  }

  /** 기록 한 줄의 입은 보온력. 상의·하의(또는 원피스)를 모르면 null */
  function recordClo(r, itemsById = null) {
    const field = (role, f) => r[`${C.ROLE_FIELD[role]}_${f}`];
    // v4.10: 옷장에 같은 옷이 있으면 '지금 두께'를 씀 — 두께를 고치면(예: 회색 코트 두꺼움 → 중간) 지난 기록에도 반영되도록.
    //        옷을 지웠으면 기록에 남은 두께를 씀
    const item = (role) => {
      const id = field(role, "id"), cur = id && itemsById ? itemsById[id] : null;
      if (cur && cur.type === field(role, "type")) return { type: cur.type, thickness: cur.thickness };
      return field(role, "type") ? { type: field(role, "type"), thickness: field(role, "thickness") } : null;
    };
    let dress = null;
    if (r.dress_type) dress = { type: r.dress_type, thickness: r.dress_thickness };
    else if (r.dress_id && itemsById && itemsById[r.dress_id]) dress = itemsById[r.dress_id];
    const top = item("상의"), bottom = item("하의");
    if (!dress && !(top && bottom)) return null;
    const outfit = { "상의": top, "하의": bottom, "겉옷": item("겉옷"), "신발": item("신발") };
    const c = outfitClo(outfit, dress && !top ? dress : null);
    // outer_state: "on" | "open" | "off" (v4 — 앞을 열었는지까지 아는 기록). 없으면 예전처럼 outer_on 으로
    const state = ["on", "open", "off"].includes(r.outer_state) ? r.outer_state : r.outer_on !== false ? "on" : "off";
    const add = state === "on" ? c.outer : state === "open" ? OPEN_RATIO * c.outer : 0;
    return { base: c.base, outer: c.outer, worn: round2(c.base + add), outerOn: state !== "off", outerState: state };
  }

  /**
   * 학습에 쓸 수 있는 기록 → [{date, slot, s, feels, need, clo, surplus, score, verdict, record}]
   *   s = 시간대 번호(아침 0 · 점심 1 · 저녁 2, 시간대 없는 예전 기록은 −1)
   */
  function trainingRows(records, itemsById = null) {
    const out = [];
    for (const r of records || []) {
      if (!r || !F().VERDICTS[r.verdict] || !wornKnown(r)) continue;
      const feels = num(r.feels_like) ?? num(r.temp);
      if (feels === null) continue;
      const c = recordClo(r, itemsById);
      if (!c) continue;
      const slot = F().slotOf(r);
      const need = needClo(feels);
      out.push({ date: r.date, slot, s: MODEL_SLOTS.indexOf(slot), feels, need: round2(need), clo: c.worn, outerOn: c.outerOn,
        surplus: c.worn - need, score: F().VERDICTS[r.verdict].score, verdict: r.verdict, record: r });
    }
    return out.sort((a, b) => F().compareRecords(a.record, b.record));
  }

  // -------------------------------------------------------------------
  // 학습 — 최대 사후 확률(MAP) · 뉴턴법
  //   모수 θ = [내 추가분 δ, 아침 δ, 점심 δ, 저녁 δ] (clo)
  //   목적함수 = Σ log P(평가 | u) − δ²/(2·0.25²) − Σ δ시간대²/(2·0.10²)   (오목 함수라 한 점으로 수렴)
  // -------------------------------------------------------------------
  const NP = 1 + MODEL_SLOTS.length;
  const priorPrec = (i) => 1 / ((i === 0 ? PRIOR_SD : SLOT_PRIOR_SD) ** 2);
  const uOf = (row, th) => row.surplus - th[0] - (row.s >= 0 ? th[1 + row.s] : 0);

  function objective(th, rows) {
    let v = 0;
    for (const r of rows) v += logProb(r.score, uOf(r, th));
    for (let i = 0; i < NP; i++) v -= 0.5 * priorPrec(i) * th[i] * th[i];
    return v;
  }

  /** 작은 연립방정식 풀기 (가우스 소거) */
  function solve(A, b) {
    const n = b.length, M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c || !M[c][c]) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  function fitRows(rows, start = null) {
    let th = start ? [...start] : new Array(NP).fill(0);
    let obj = objective(th, rows), it = 0;
    for (; it < 50; it++) {
      const g = new Array(NP).fill(0);
      const H = Array.from({ length: NP }, () => new Array(NP).fill(0));
      for (const r of rows) {
        const u = uOf(r, th), d1 = dLogProb(r.score, u), d2 = d2LogProb(r.score, u);
        const J = r.s >= 0 ? [0, 1 + r.s] : [0];          // du/dθ = −1 (해당 모수만)
        for (const i of J) { g[i] -= d1; for (const j of J) H[i][j] += d2; }
      }
      for (let i = 0; i < NP; i++) { g[i] -= priorPrec(i) * th[i]; H[i][i] -= priorPrec(i); }
      const step = solve(H, g);                            // θ_new = θ − H⁻¹g (H 는 음의 정부호)
      let t = 1, next, nextObj;
      do {
        next = th.map((v, i) => v - t * step[i]);
        nextObj = objective(next, rows);
        t /= 2;
      } while (nextObj < obj - 1e-12 && t > 1e-4);
      const moved = Math.max(...next.map((v, i) => Math.abs(v - th[i])));
      th = next; obj = nextObj;
      if (moved < 1e-7) break;
    }
    return { theta: th, logPost: obj, iterations: it + 1 };
  }

  const emptyModel = () => ({ delta: 0, slot: Object.fromEntries(MODEL_SLOTS.map((k) => [k, 0])), n: 0, ready: false, iterations: 0, counts: {} });

  /**
   * 착용 기록으로 체감 모델 학습.
   * @returns {{delta:number, slot:Object, n:number, ready:boolean, counts:Object, iterations:number}}
   *   delta > 0 → 기본값보다 보온력이 더 필요 (= 남들보다 춥게 느낌)
   */
  function fitModel(records, { itemsById = null, rows = null } = {}) {
    rows = rows || trainingRows(records, itemsById);
    const m = emptyModel();
    m.n = rows.length;
    m.counts = Object.fromEntries(MODEL_SLOTS.map((k, i) => [k, rows.filter((r) => r.s === i).length]));
    if (rows.length < MIN_ROWS) return m;
    const fit = fitRows(rows);
    m.delta = round2(fit.theta[0]);
    MODEL_SLOTS.forEach((k, i) => { m.slot[k] = round2(fit.theta[1 + i]); });
    m.ready = true;
    m.iterations = fit.iterations;
    m.logPost = fit.logPost;
    return m;
  }

  /** 기존 방식(℃ 보정값)을 같은 틀로 옮긴 모델: 보정 −2℃ = 0.1 clo 더 필요 */
  function modelFromOffset(offsetC) {
    const m = emptyModel();
    m.delta = round2(-NEED_B * (Number(offsetC) || 0));
    m.ready = true;
    return m;
  }

  const slotDelta = (model, slot) => (model && model.slot && model.slot[slot]) || 0;
  /** 그 시간대·체감온도에서 내게 필요한 보온력 */
  const targetClo = (model, feels, slot = null) => clamp(needClo(feels) + ((model && model.delta) || 0) + slotDelta(model, slot), NEED_MIN, NEED_MAX + 0.5);
  /** 입은 보온력이 그 시간대에 어떻게 느껴질지 */
  const predict = (model, clo, feels, slot = null) => verdictProbs(clo - targetClo(model, feels, slot));

  function deltaText(delta) {
    if (Math.abs(delta) < 0.005) return "기본값 그대로 (0 clo)";
    const c = Math.abs(cloToC(delta)).toFixed(1);
    return delta > 0 ? `+${delta.toFixed(2)} clo · 남들보다 약 ${c}℃ 춥게 느끼는 편`
      : `−${Math.abs(delta).toFixed(2)} clo · 남들보다 약 ${c}℃ 덥게 느끼는 편`;
  }

  // -------------------------------------------------------------------
  // ④ 시간대별 겹쳐입기 코디
  // -------------------------------------------------------------------
  /**
   * 시간대 목록 만들기
   *   slotsFromHourly : 오늘 시간별 예보에서 아침 7:40 · 점심 12:15 · 저녁 17:15 의 체감온도
   *   slotsFromDaily  : 일별 예보뿐일 때 (아침 ≈ 최저기온, 점심 ≈ 최고기온, 저녁 ≈ 평균)
   */
  function slotsFromHourly(hourly, date) {
    const f = F();
    const out = [];
    for (const key of MODEL_SLOTS) {
      const w = f.weatherAtTime(hourly, f.slotDate(date, key));
      if (!w || (w.feelsLike === null && w.temp === null)) continue;
      out.push({ key, time: f.slotInfo(key).time, feels: w.feelsLike ?? w.temp, temp: w.temp, wind: w.wind });
    }
    return out;
  }
  function slotsFromDaily(tMin, tMax) {
    const lo = Number(tMin), hi = Number(tMax);
    return [
      { key: "아침", time: "07:40", feels: lo, temp: lo },
      { key: "점심", time: "12:15", feels: hi, temp: hi },
      { key: "저녁", time: "17:15", feels: (lo + hi) / 2, temp: (lo + hi) / 2 },
    ];
  }

  /**
   * 기본 옷 보온력 + 겉옷 보온력이 시간대마다 어떻게 느껴지는지
   *   겉옷은 세 가지로: 입기(on) · 앞 열기(open, 보온력의 OPEN_RATIO 만큼) · 벗기(off) — '딱 좋을' 확률이 가장 큰 쪽
   *   (v4) 앞 열기가 없으면 '아침 −1° · 점심 9°' 같은 날 패딩 대신 얇은 겉옷을 고르는 문제가 있었음
   *   wearOuter = 완전히 입었는지(on), outerOpen = 앞을 열고 걸쳤는지(open)
   */
  function planDay(model, base, outer, slots, allowOpen = true) {
    const plan = slots.map((s) => {
      const target = targetClo(model, s.feels, s.key);
      const states = [["off", 0]];
      if (outer > 0) states.push(["on", outer]);
      if (allowOpen && outer >= OPEN_MIN_CLO) states.push(["open", OPEN_RATIO * outer]);
      let best = null;
      for (const [state, add] of states) {
        const probs = verdictProbs(base + add - target);
        if (!best || probs.good > best.probs.good + 1e-9) best = { state, add, probs };
      }
      return { ...s, need: round2(needClo(s.feels)), target: round2(target), wearOuter: best.state === "on", outerOpen: best.state === "open",
        outerState: best.state, clo: round2(base + best.add), probs: best.probs };
    });
    // 앞 열기는 '그날 한 번은 다 잠가 입는' 두꺼운 겉옷일 때만 — 하루 종일 열고만 다닐 패딩은 고르지 않게
    if (allowOpen && plan.some((p) => p.outerState === "open") && !plan.some((p) => p.outerState === "on")) return planDay(model, base, outer, slots, false);
    return plan;
  }
  /** 화면용: 시간대 계획의 겉옷 말 */
  const outerWord = (p) => (p.outerState === "on" ? "겉옷 입기" : p.outerState === "open" ? "겉옷 앞 열기" : "겉옷 벗기");
  /** 조합 이름표 (상의|하의|겉옷|신발 id) — '별로였던 조합' 기억용 */
  const comboKey = (outfit) => ["상의", "하의", "겉옷", "신발"].map((r) => (outfit && outfit[r] ? outfit[r].id : "-")).join("|");
  const meanGood = (plan) => (plan.length ? plan.reduce((t, p) => t + p.probs.good, 0) / plan.length : 0);

  /** 역할별 후보를 줄이기: 상황 점수 상위 7벌 + 보온력이 가장 낮은·중간·높은 옷 (다양한 두께가 빠지지 않게) */
  function capCandidates(list, plain, cap = ROLE_CAP) {
    if (list.length <= cap) return list;
    const byScore = [...list].sort((a, b) => plain(b) - plain(a)).slice(0, Math.max(1, cap - 3));
    const byClo = [...list].sort((a, b) => cloOf(a) - cloOf(b));
    const picks = [byClo[0], byClo[Math.floor(byClo.length / 2)], byClo[byClo.length - 1]];
    return [...new Set([...byScore, ...picks])];
  }

  /**
   * 시간대별 필요 보온력에 맞춰 코디 한 벌 고르기
   * @param {Object[]} wardrobe
   * @param {{slots:Array<{key,feels}>, model?:Object, occasion?:string, usedCounts?:Object,
   *          exclude?:Set<string>, require?:Object, bonus?:Object, avoidCombos?:Set<string>, roleCap?:number}} opts
   *   exclude     : 고르지 않을 옷 id (안 입는 옷 · 대화에서 '이거 말고')
   *   require     : 역할별로 꼭 이 옷들 중에서 고르기 — { "하의": [청바지들], "겉옷": "none" } ('이 청바지랑 뭐 입어?')
   *   bonus       : 옷 id → 가산점 (❤️ 저장한 코디에 들어간 옷)
   *   avoidCombos : comboKey() 로 만든 '별로였던 조합'은 고르지 않음
   *   roleCap     : 역할별 후보 수 (구매 추천처럼 여러 번 계산할 때 줄여서 빠르게)
   *   minTotal / maxTotal : 기본 옷 + 겉옷 보온력 합의 범위 ('더 따뜻하게' = 방금 코디보다 큰 것만)
   * @returns {{outfit, dress, needOuter, plan, comfort, clo:{base,outer}, dressOption}}
   */
  function pickComfortOutfit(wardrobe, { slots, model = null, occasion = null, usedCounts = {}, exclude = null, require = null, bonus = null, avoidCombos = null, roleCap = ROLE_CAP, minTotal = null, maxTotal = null } = {}) {
    model = model || emptyModel();
    if (exclude && exclude.size) wardrobe = wardrobe.filter((it) => !exclude.has(it.id));
    const req = require || {};
    const occ = (occasion && C.OCCASIONS[occasion]) || {};
    const weights = occ.weights || {};
    const feelsList = slots.map((s) => Number(s.feels));
    const warm = Math.max(...feelsList), cold = Math.min(...feelsList), mean = feelsList.reduce((a, b) => a + b, 0) / feelsList.length;
    const season = (it) => {
      if (!it) return 0;
      if (SUMMER_TYPES.includes(it.type) && warm < SUMMER_MIN) return SEASON_PENALTY[2];   // 추운 날 샌들·슬리퍼·반바지·민소매
      const ref = it.category === "겉옷" ? cold : it.category === "신발" ? mean : warm;
      const want = W.thicknessForTemp(ref, it.category === "원피스" ? "상의" : it.category);
      if (want === null) return it.category === "겉옷" ? SEASON_PENALTY[1] : 0;       // 겉옷이 필요 없는 더운 날
      const gap = Math.abs(W.THICKNESS_ORDER.indexOf(it.thickness) - W.THICKNESS_ORDER.indexOf(want));
      return SEASON_PENALTY[Math.min(2, gap)] ?? 0;
    };
    const plain = (it) => (it ? TYPE_SCORE_WEIGHT * Number(it.type_score || 0) + OCCASION_SCALE * (weights[it.type] || 0) - REPEAT_PENALTY * (usedCounts[it.id] || 0) + season(it) + ((bonus && bonus[it.id]) || 0) : 0);
    const role = (r) => {
      if (Array.isArray(req[r]) && req[r].length) return capCandidates(req[r].filter((it) => it && (!exclude || !exclude.has(it.id))), plain, roleCap);
      return capCandidates(wardrobe.filter((it) => it.category === r), plain, roleCap);
    };
    const orNull = (list) => (list.length ? list : [null]);
    const tops = orNull(role("상의")), bottoms = orNull(role("하의")), shoes = orNull(role("신발"));
    const outers = req["겉옷"] === "none" ? [null] : Array.isArray(req["겉옷"]) && req["겉옷"].length ? role("겉옷") : [null, ...role("겉옷")];
    const styleScore = (items) => {
      const st = items.filter(Boolean).map(O.styleOf);
      let s = 0;
      for (let a = 0; a < st.length; a++) for (let b = a + 1; b < st.length; b++) s += O.stylePairScore(st[a], st[b]);
      return s;
    };

    // 겉옷마다 '어느 기본 보온력에 얼마나 맞는지'는 기본 옷 조합과 따로 계산할 수 있어 미리 묶어 둠
    let best = null;
    const consider = (baseItems, outer, isDress) => {
      const base = BASE_CLO + baseItems.reduce((s, it) => s + cloOf(it), 0);
      const total = base + cloOf(outer);
      if ((minTotal !== null && total <= minTotal + 1e-9) || (maxTotal !== null && total >= maxTotal - 1e-9)) return null;
      const plan = planDay(model, base, cloOf(outer), slots);
      if (outer && !plan.some((p) => p.outerState !== "off")) return null;   // 한 번도 안 입는 겉옷은 '겉옷 없음'과 같음
      const comfort = meanGood(plan);
      const items = [...baseItems, outer];
      const score = COMFORT_WEIGHT * comfort + items.reduce((s, it) => s + plain(it), 0) + styleScore(items) + (isDress ? OCCASION_SCALE * (occ.dress || 0) : 0);
      return { score, comfort, plan, base: round2(base), outer: round2(cloOf(outer)) };
    };

    for (const t of tops) for (const b of bottoms) for (const sh of shoes) for (const o of outers) {
      if (avoidCombos && avoidCombos.size && avoidCombos.has(comboKey({ "상의": t, "하의": b, "겉옷": o, "신발": sh }))) continue;
      const r = consider([t, b, sh], o, false);
      if (r && (!best || r.score > best.score)) best = { ...r, outfit: { "상의": t, "하의": b, "겉옷": o, "신발": sh } };
    }

    // 원피스 대안 (원피스 + 같은 신발 + 겉옷)
    let dressOption = null;
    const dressAllowed = !Array.isArray(req["상의"]) && !Array.isArray(req["하의"]);   // 상의·하의를 정해 달라고 했으면 원피스 대안은 빼기
    for (const d of dressAllowed ? wardrobe.filter((it) => it.category === "원피스") : []) {
      for (const o of outers) {
        const sh = best ? best.outfit["신발"] : shoes[0];
        const r = consider([d, sh], o, true);
        if (r && (!dressOption || r.score > dressOption.score)) dressOption = { ...r, dress: d, outer: o, outerClo: r.outer };
      }
    }

    if (!best) {
      const empty = Object.fromEntries(C.OUTFIT_ROLES.map((r) => [r, null]));
      return { outfit: empty, dress: null, needOuter: false, plan: planDay(model, BASE_CLO, 0, slots), comfort: 0, clo: { base: BASE_CLO, outer: 0 }, dressOption: null };
    }
    // 겉옷 없이 입었을 때 추운 시간대가 있으면 '겉옷이 필요한 날'
    const noOuter = planDay(model, best.base, 0, slots);
    const needOuter = noOuter.some((p) => p.probs.cold > Math.max(p.probs.good, p.probs.hot));
    return {
      outfit: best.outfit, dress: dressOption ? dressOption.dress : null, needOuter, plan: best.plan, comfort: best.comfort,
      clo: { base: best.base, outer: best.outer }, dressOption, method: "clo",
    };
  }

  // -------------------------------------------------------------------
  // ⑤-1 검증: 시간 순서 백테스트
  //   하루씩 앞으로 가면서 '그날 전 기록'으로만 학습하고, 그날 평가를 예측해 봅니다. (미래 기록을 보지 않음)
  //   비교: 기본 규칙(보정 없음) · 기존 방식(℃ 보정값) · 새 모델(clo + 시간대)
  // -------------------------------------------------------------------
  function backtest(records, { itemsById = null } = {}) {
    const rows = trainingRows(records, itemsById);
    const methods = { base: [], old: [], new: [] };
    const detail = [];
    const cache = new Map();
    let lastTheta = null;
    for (const row of rows) {
      const prior = rows.filter((r) => r.date < row.date);
      if (prior.length < MIN_ROWS) continue;
      if (!cache.has(row.date)) {
        const fit = fitRows(prior, lastTheta);
        lastTheta = fit.theta;
        const oldOffset = F().personalOffset((records || []).filter((r) => r && r.date < row.date));
        cache.set(row.date, { theta: fit.theta, oldDelta: -NEED_B * oldOffset, oldOffset });
      }
      const m = cache.get(row.date);
      const uNew = uOf(row, m.theta);
      const preds = { base: verdictProbs(row.surplus), old: verdictProbs(row.surplus - m.oldDelta), new: verdictProbs(uNew) };
      const pick = (p) => p[row.score < 0 ? "cold" : row.score > 0 ? "hot" : "good"];
      for (const k of Object.keys(methods)) methods[k].push({ hit: mostLikely(preds[k]) === row.score, prob: pick(preds[k]) });
      detail.push({ date: row.date, slot: row.slot, verdict: row.verdict, feels: row.feels, clo: row.clo,
        base: VERDICT_BY_SCORE[mostLikely(preds.base)], old: VERDICT_BY_SCORE[mostLikely(preds.old)], new: VERDICT_BY_SCORE[mostLikely(preds.new)],
        probNew: pick(preds.new) });
    }
    const summarize = (list) => ({ n: list.length, acc: list.length ? list.filter((x) => x.hit).length / list.length : null,
      avgProb: list.length ? list.reduce((s, x) => s + x.prob, 0) / list.length : null,
      logLoss: list.length ? -list.reduce((s, x) => s + Math.log(Math.max(1e-9, x.prob)), 0) / list.length : null });
    return { n: detail.length, trainable: rows.length, base: summarize(methods.base), old: summarize(methods.old), new: summarize(methods.new), detail };
  }

  // -------------------------------------------------------------------
  // ⑤-2 모의실험: 체감이 제각각인 가상 사용자로 네 방법을 30일 동안 비교
  //   사람마다 '진짜 추가 보온력'(평균 0, 표준편차 0.15 clo ≈ 3℃)과 시간대 차이(±0.08 clo)를 정해 두고,
  //   매일 아침·점심·저녁 평가를 만들어 각 방법이 얼마나 빨리 '딱 좋았다'에 가까워지는지 봅니다.
  //   같은 사람·같은 날씨·같은 변덕을 네 방법에 똑같이 줘서 방법 차이만 비교합니다.
  // -------------------------------------------------------------------
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SIM_BASE = [0.30, 0.40, 0.50, 0.60, 0.70, 0.80];           // 상의+하의+신발+속옷 조합의 보온력
  const SIM_OUTER = [0, 0.28, 0.36, 0.50, 0.60, 0.75, 0.85];       // 겉옷 없음 · 가디건 … 패딩
  const SIM_METHODS = [
    { key: "base", label: "기본 규칙 (보정 없음 · 기온 하나)", learn: "none", layering: false },
    { key: "old", label: "기존 방식 (℃ 보정 · 기온 하나)", learn: "offset", layering: false },
    { key: "clo", label: "새 모델 학습만 (기온 하나)", learn: "model", layering: false },
    { key: "new", label: "새 모델 + 시간대별 겹쳐입기", learn: "model", layering: true },
  ];

  /**
   * @param {{people?:number, days?:number, seed?:number, morning?:[number,number], lunchRise?:[number,number], eveningRise?:[number,number]}} opts
   *   morning: 아침 체감온도 범위 · lunchRise/eveningRise: 아침보다 몇 ℃ 높은지 범위 (일교차)
   *   takeOffWhenHot: 가상 사용자가 겉옷을 입고 벗으며 맞추는지 (기본 true · false 면 하루 종일 입음)
   */
  function simulate({ people = 100, days = 30, seed = 2026, morning = [-2, 8], lunchRise = [4, 10], eveningRise = [1, 6], takeOffWhenHot = true } = {}) {
    const rand = rng(seed);
    const normal = () => { const u = Math.max(rand(), 1e-12), v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const daily = Object.fromEntries(SIM_METHODS.map((m) => [m.key, new Array(days).fill(0)]));
    const slotHits = Object.fromEntries(SIM_METHODS.map((m) => [m.key, MODEL_SLOTS.map(() => 0)]));
    const dateOf = (d) => new Date(Date.UTC(2026, 10, 1 + d)).toISOString().slice(0, 10);

    for (let p = 0; p < people; p++) {
      const trueDelta = 0.15 * normal();
      const trueSlot = MODEL_SLOTS.map(() => 0.08 * normal());
      const weather = [], noise = [];
      for (let d = 0; d < days; d++) {
        const between = ([lo, hi]) => lo + (hi - lo) * rand();
        const m = between(morning);                                   // 기본: 11월 아침 체감 −2 ~ 8℃
        weather.push([m, m + between(lunchRise), m + between(eveningRise)]);   // 기본: 점심은 4~10℃, 저녁은 1~6℃ 높음
        noise.push(MODEL_SLOTS.map(() => 0.04 * normal()));           // 그날의 작은 변덕
      }
      for (const method of SIM_METHODS) {
        const oldRecords = [], rows = [];
        let theta = null;
        for (let d = 0; d < days; d++) {
          let model = emptyModel();
          if (method.learn === "offset") model = modelFromOffset(F().personalOffset(oldRecords));
          if (method.learn === "model" && rows.length >= MIN_ROWS) {
            const fit = fitRows(rows, theta);
            theta = fit.theta;
            model = { ...emptyModel(), delta: theta[0], slot: Object.fromEntries(MODEL_SLOTS.map((k, i) => [k, theta[1 + i]])), ready: true };
          }
          const slots = MODEL_SLOTS.map((key, i) => ({ key, feels: weather[d][i] }));
          // 옷 고르기
          let pick = null;
          for (const b of SIM_BASE) for (const o of SIM_OUTER) {
            let score;
            if (method.layering) score = meanGood(planDay(model, b, o, slots));
            else score = -Math.abs(b + o - targetClo(model, slots[0].feels, "아침"));   // 아침에 본 기온 하나에 맞춤
            if (!pick || score > pick.score + 1e-12) pick = { b, o, score };
          }
          // 가상 사용자가 하루를 보냄: 겉옷을 입은 쪽과 벗은 쪽 중 덜 불편한 쪽을 고름 (모든 방법에 같은 규칙)
          let good = 0;
          const off = (u) => Math.max(0, Math.abs(u) - BAND);          // '딱 좋은' 구간에서 벗어난 정도
          slots.forEach((s, i) => {
            const need = needClo(s.feels);
            const trueU = (c) => c - need - trueDelta - trueSlot[i] + noise[d][i];
            // 겉옷: 입기 · 앞 열기 · 벗기 중 덜 불편한 쪽 (takeOffWhenHot=false 면 하루 종일 입음)
            let worn = pick.b + pick.o;
            if (pick.o > 0 && takeOffWhenHot) {
              for (const c of [pick.o >= OPEN_MIN_CLO ? pick.b + OPEN_RATIO * pick.o : null, pick.b]) if (c !== null && off(trueU(c)) < off(trueU(worn))) worn = c;
            }
            const u = trueU(worn);
            const score = u < -BAND ? -1 : u > BAND ? 1 : 0;
            if (score === 0) { good++; slotHits[method.key][i]++; }
            const verdict = VERDICT_BY_SCORE[score];
            oldRecords.push({ date: dateOf(d), slot: s.key, verdict, score, followed: true, offset_applied: -model.delta / NEED_B });
            rows.push({ date: dateOf(d), slot: s.key, s: i, surplus: worn - need, score });
          });
          daily[method.key][d] += good / slots.length;
        }
      }
    }
    const avg = (arr, from, to) => arr.slice(from, to).reduce((s, v) => s + v, 0) / Math.max(1, Math.min(to, arr.length) - from);
    return {
      people, days, seed, morning, lunchRise, eveningRise, takeOffWhenHot,
      methods: SIM_METHODS.map((m) => {
        const series = daily[m.key].map((v) => v / people);
        return { key: m.key, label: m.label, daily: series,
          firstWeek: avg(series, 0, 7), lastWeek: avg(series, days - 7, days), overall: avg(series, 0, days),
          bySlot: Object.fromEntries(MODEL_SLOTS.map((k, i) => [k, slotHits[m.key][i] / (people * days)])) };
      }),
    };
  }

  WS.core.comfort = {
    CLO_TABLE, BASE_CLO, OPEN_RATIO, OPEN_MIN_CLO, NEED_A, NEED_B, NEED_MIN, NEED_MAX, BAND, SCALE, PRIOR_SD, SLOT_PRIOR_SD, MODEL_SLOTS, MIN_ROWS, COMFORT_WEIGHT,
    itemClo, cloOf, outfitClo, needClo, cloToC, verdictProbs, logProb, dLogProb, mostLikely, VERDICT_BY_SCORE,
    wornKnown, recordClo, trainingRows, fitRows, uOf, fitModel, emptyModel, modelFromOffset, slotDelta, targetClo, predict, deltaText,
    slotsFromHourly, slotsFromDaily, planDay, outerWord, offSeason, SUMMER_TYPES, meanGood, comboKey, pickComfortOutfit, backtest, simulate, SIM_METHODS, rng,
  };
})();

// 보온력(clo) 체감 모델 · 겹쳐입기 코디 · 검증 · 화면용 색/배경 계산 테스트
// 실행:  node --test            (이 폴더에서, 설치 패키지 없음)
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const { weather: W, comfort: K, feedback: F, visual: V } = WS.core;
const item = (id, type, thickness, extra = {}) =>
  ({ id, type, category: W.categoryOf(type), thickness, type_score: 0.5, ...extra });
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// 기록 한 줄 (입은 옷: 니트(두꺼움)+청바지(중간)+코트(중간)+운동화(중간) = 기본 0.67 + 겉옷 0.60)
const rec = (date, slot, verdict, feels, extra = {}) => ({
  date, slot, verdict, score: F.VERDICTS[verdict].score, followed: true, feels_like: feels, temp: feels + 2, offset_applied: 0,
  rec_time: `${date}T07:30:00`, occasion: "데일리",
  top_type: "니트", top_thickness: "두꺼움", bottom_type: "청바지", bottom_thickness: "중간",
  outer_type: "코트", outer_thickness: "중간", shoes_type: "운동화", shoes_thickness: "중간", ...extra,
});

// ---------------------------------------------------------------- 보온력
test("옷 보온력 합 = 속옷 0.06 + 옷마다의 clo, 겉옷은 따로", () => {
  const outfit = { "상의": item("t", "니트", "두꺼움"), "하의": item("b", "청바지", "중간"), "겉옷": item("o", "코트", "중간"), "신발": item("s", "운동화", "중간") };
  const c = K.outfitClo(outfit);
  assert.ok(near(c.base, 0.06 + 0.36 + 0.22 + 0.03, 1e-9));
  assert.strictEqual(c.outer, 0.6);
  assert.ok(near(c.total, c.base + c.outer, 1e-9));
  assert.strictEqual(K.itemClo("없는옷", "중간"), 0.15);
  // 원피스는 상의·하의 대신
  const d = K.outfitClo({ "신발": item("s", "구두", "중간") }, item("d", "원피스", "두꺼움"));
  assert.ok(near(d.base, 0.06 + 0.47 + 0.02, 1e-9));
});

test("필요 보온력: 체감 1℃ 내려갈 때마다 0.05 clo 더 (한계 안에서)", () => {
  assert.ok(near(K.needClo(0), 1.55));
  assert.ok(near(K.needClo(12), 0.95));
  assert.ok(near(K.needClo(20), 0.55));
  assert.strictEqual(K.needClo(40), K.NEED_MIN);
  assert.strictEqual(K.needClo(-40), K.NEED_MAX);
  assert.ok(near(K.cloToC(0.1), 2));
});

test("체감 확률: 세 평가 확률의 합은 1, 여유 0이면 '딱 좋다'가 가장 큼, 부족하면 '춥다'", () => {
  for (const u of [-0.5, -0.12, 0, 0.12, 0.5]) {
    const p = K.verdictProbs(u);
    assert.ok(near(p.cold + p.good + p.hot, 1, 1e-9));
  }
  const p0 = K.verdictProbs(0);
  assert.ok(p0.good > 0.8 && near(p0.cold, p0.hot, 1e-12));
  assert.strictEqual(K.mostLikely(K.verdictProbs(-0.3)), -1);
  assert.strictEqual(K.mostLikely(K.verdictProbs(0.3)), 1);
});

test("미분값이 수치 미분과 같다 (학습 계산 검증)", () => {
  for (const score of [-1, 0, 1]) for (const u of [-0.3, -0.05, 0.1, 0.25]) {
    const h = 1e-6;
    const numeric = (K.logProb(score, u + h) - K.logProb(score, u - h)) / (2 * h);
    assert.ok(Math.abs(numeric - K.dLogProb(score, u)) < 1e-4, `score ${score}, u ${u}`);
  }
});

// ---------------------------------------------------------------- 학습
test("기록 3개 전에는 학습하지 않고, 같은 옷으로 계속 추웠다면 '추가 보온력'이 +로 배워진다", () => {
  assert.strictEqual(K.fitModel([rec("2026-11-01", "아침", "추웠다", 3)]).ready, false);
  // 입은 옷 1.27 clo · 체감 5.6℃의 필요 보온력도 1.27 → 기본 모델이라면 '딱 좋았다'여야 하는 날
  const cold = [1, 2, 3, 4, 5, 6].map((d) => rec(`2026-11-0${d}`, "아침", "추웠다", 5.6));
  const m = K.fitModel(cold);
  assert.ok(m.ready && m.delta > 0.05, `delta ${m.delta}`);
  const hot = [1, 2, 3, 4, 5, 6].map((d) => rec(`2026-11-0${d}`, "점심", "더웠다", 5.6));
  assert.ok(K.fitModel(hot).delta < -0.05);
  // 옷이 이미 한참 두꺼운 날의 '더웠다'는 당연한 결과라 보정값을 크게 움직이지 않음
  const obvious = [1, 2, 3, 4, 5, 6].map((d) => rec(`2026-11-0${d}`, "점심", "더웠다", 18));
  assert.ok(Math.abs(K.fitModel(obvious).delta) < 0.05);
  assert.ok(K.deltaText(0.1).includes("2.0℃ 춥게"));
});

test("시간대 차이를 따로 배운다: 같은 여유 보온력인데 아침만 춥다면 아침 추가분이 크다", () => {
  const rows = [];
  for (let d = 1; d <= 8; d++) {
    const date = `2026-11-${String(d).padStart(2, "0")}`;
    rows.push(rec(date, "아침", "추웠다", 3), rec(date, "점심", "딱 좋았다", 3));
  }
  const m = K.fitModel(rows);
  assert.ok(m.slot["아침"] > m.slot["점심"] + 0.05, JSON.stringify(m.slot));
  assert.strictEqual(m.counts["아침"], 8);
});

test("겉옷을 벗고 평가한 기록은 기본 옷 보온력만으로 계산한다", () => {
  const on = K.recordClo(rec("2026-11-01", "점심", "추웠다", 10));
  const off = K.recordClo(rec("2026-11-01", "점심", "추웠다", 10, { outer_on: false }));
  assert.ok(near(on.worn - off.worn, 0.6, 1e-9));
  assert.strictEqual(off.outerOn, false);
  // 상의·하의를 모르면 학습에서 뺌
  assert.strictEqual(K.recordClo({ ...rec("2026-11-01", "아침", "추웠다", 3), top_type: "" }), null);
});

test("학습에 쓰는 기록: 추천과 다르게 입었으면 빼되, 지난 날 입력에서 입은 옷을 직접 고른 기록은 쓴다", () => {
  const rows = K.trainingRows([
    rec("2026-11-01", "아침", "추웠다", 3),
    rec("2026-11-01", "점심", "추웠다", 10, { followed: false }),                                  // 다르게 입음
    rec("2026-11-02", "아침", "딱 좋았다", 3, { followed: false, worn_known: true }),              // 직접 고름
    rec("2026-11-03", "아침", "딱 좋았다", 3, { followed: false, rec_time: "", occasion: "" }),   // 예전 '지난 날 입력'
    rec("2026-11-04", "아침", "딱 좋았다", null, { temp: null }),                                  // 날씨 없음
  ]);
  assert.deepStrictEqual(rows.map((r) => r.date), ["2026-11-01", "2026-11-02", "2026-11-03"]);
});

// ---------------------------------------------------------------- 코디
const WARDROBE = [item("t1", "반팔티", "얇음"), item("t2", "니트", "두꺼움"), item("t3", "긴팔티", "중간"), item("t4", "맨투맨", "중간"),
  item("b1", "반바지", "얇음"), item("b2", "청바지", "두꺼움"), item("b3", "면바지", "중간"),
  item("o1", "패딩", "두꺼움"), item("o2", "가디건", "중간"), item("o3", "자켓", "중간"), item("o4", "코트", "중간"),
  item("s1", "샌들", "얇음"), item("s2", "부츠", "두꺼움"), item("s3", "운동화", "중간")];

test("더운 날은 얇은 옷·겉옷 없이, 영하의 날은 두꺼운 옷 + 패딩", () => {
  const hot = K.pickComfortOutfit(WARDROBE, { slots: K.slotsFromDaily(24, 31), occasion: "데일리" });
  assert.deepStrictEqual([hot.outfit["상의"].id, hot.outfit["하의"].id, hot.outfit["겉옷"]], ["t1", "b1", null]);
  const cold = K.pickComfortOutfit(WARDROBE, { slots: K.slotsFromDaily(-3, 3), occasion: "데일리" });
  assert.strictEqual(cold.outfit["겉옷"].id, "o1");
  assert.notStrictEqual(cold.outfit["상의"].id, "t1", "영하에 반팔티는 고르지 않음");
  assert.strictEqual(cold.needOuter, true);
});

test("겹쳐입기: 아침엔 겉옷을 입고, 따뜻한 점심엔 벗는 계획을 세운다", () => {
  const r = K.pickComfortOutfit(WARDROBE, { slots: K.slotsFromDaily(10, 18), occasion: "데일리" });
  const plan = Object.fromEntries(r.plan.map((p) => [p.key, p]));
  assert.ok(r.outfit["겉옷"], "겉옷이 있어야 함");
  assert.strictEqual(plan["아침"].wearOuter, true);
  assert.strictEqual(plan["점심"].wearOuter, false);
  assert.ok(plan["아침"].clo > plan["점심"].clo);
});

test("내 추가 보온력이 크면 같은 날씨에도 더 따뜻하게 고른다", () => {
  const slots = K.slotsFromDaily(6, 12);
  const plainPick = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리" });
  const chilly = { ...K.emptyModel(), delta: 0.25, ready: true };
  const warmPick = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리", model: chilly });
  const total = (r) => r.clo.base + r.clo.outer;
  assert.ok(total(warmPick) > total(plainPick), `${total(plainPick)} → ${total(warmPick)}`);
});

test("시간대 목록: 시간별 예보에서 아침 7:40 · 점심 12:15 · 저녁 17:15 체감온도를 찾는다", () => {
  const time = [], feels = [], temp = [];
  for (let hh = 0; hh < 24; hh++) { time.push(`2026-11-23T${String(hh).padStart(2, "0")}:00`); temp.push(hh); feels.push(hh - 2); }
  const slots = K.slotsFromHourly({ time, temperature_2m: temp, apparent_temperature: feels, wind_speed_10m: temp.map(() => 2) }, "2026-11-23");
  assert.deepStrictEqual(slots.map((s) => [s.key, s.feels]), [["아침", 5.7], ["점심", 10.3], ["저녁", 15.3]]);
});

// ---------------------------------------------------------------- 검증
test("백테스트: 미래 기록을 보지 않고 예측하며, 춥게 느끼는 사람에게는 새 모델이 기본 규칙보다 잘 맞힌다", () => {
  // 가상의 사람: 기본값보다 0.2 clo(≈4℃) 더 필요 → 같은 옷으로 매일 아침 추웠다, 점심(따뜻)은 딱 좋았다
  const rows = [];
  for (let d = 1; d <= 12; d++) {
    const date = `2026-11-${String(d).padStart(2, "0")}`;
    rows.push(rec(date, "아침", "추웠다", 4 + (d % 3)), rec(date, "점심", "딱 좋았다", 9 + (d % 3)));
  }
  const bt = K.backtest(rows);
  assert.ok(bt.n > 0 && bt.n < rows.length, "첫 기록들은 학습용이라 예측하지 않음");
  assert.ok(bt.detail.every((x) => x.date > rows[0].date));
  assert.ok(bt.new.avgProb > bt.base.avgProb, `새 ${bt.new.avgProb} · 기본 ${bt.base.avgProb}`);
  assert.ok(bt.new.acc >= bt.base.acc);
});

test("모의실험: 일교차가 있는 날 '새 모델 + 겹쳐입기'가 가장 잘 맞고, 단순한 조건에서는 기존 방식도 보정 효과가 있다", () => {
  const s = K.simulate({ people: 30, days: 21, seed: 11 });
  const by = Object.fromEntries(s.methods.map((m) => [m.key, m]));
  assert.ok(by.new.lastWeek > by.base.lastWeek + 0.1, `새 ${by.new.lastWeek} · 기본 ${by.base.lastWeek}`);
  assert.ok(by.new.lastWeek > by.old.lastWeek);
  for (const m of s.methods) assert.strictEqual(m.daily.length, 21);
  // 대조 조건: 일교차 없음 + 겉옷을 벗지 않는 사람 → 기존 방식의 ℃ 보정도 기본보다 낫다 (기존 테스트와 같은 결론)
  const ctl = K.simulate({ people: 30, days: 21, seed: 11, lunchRise: [0, 1], eveningRise: [0, 1], takeOffWhenHot: false });
  const c = Object.fromEntries(ctl.methods.map((m) => [m.key, m]));
  assert.ok(c.old.lastWeek > c.base.lastWeek + 0.1, `기존 ${c.old.lastWeek} · 기본 ${c.base.lastWeek}`);
  // 같은 씨앗이면 같은 결과
  assert.deepStrictEqual(K.simulate({ people: 5, days: 5, seed: 3 }).methods[3].daily, K.simulate({ people: 5, days: 5, seed: 3 }).methods[3].daily);
});

// ---------------------------------------------------------------- 기록 형식
test("스냅샷에 보온력·추천 방식, 기록에 '겉옷을 입고 있었는지'가 남고 CSV 열에도 들어간다", () => {
  const outfit = { "상의": item("t2", "니트", "두꺼움"), "하의": item("b2", "청바지", "두꺼움"), "겉옷": item("o4", "코트", "중간"), "신발": item("s3", "운동화", "중간") };
  const snap = F.makeSnapshot({ date: "2026-11-23", time: "2026-11-23T07:30:00", occasion: "데일리", current: { temp: 5, feelsLike: 2 },
    rainProb: 0, offset: 0, outfit, comfort: { method: "clo", delta: 0.08 } });
  assert.deepStrictEqual([snap.clo_base, snap.clo_outer, snap.rec_method, snap.model_delta], [0.71, 0.6, "clo", 0.08]);
  const r = F.makeRecord(snap, "더웠다", { slot: "점심", outerOn: false });
  assert.strictEqual(r.outer_on, false);
  const noOuter = F.makeRecord({ ...snap, outer_type: "" }, "더웠다", { slot: "점심", outerOn: false });
  assert.strictEqual(noOuter.outer_on, undefined, "겉옷이 없는 날은 묻지 않음");
  for (const col of ["outer_on", "clo_base", "clo_outer", "rec_method", "worn_known"]) assert.ok(F.csvColumns().includes(col), col);
});

// ---------------------------------------------------------------- 화면용 계산
/** 가로 w × 세로 h 사진: 배경색 bg, 가운데 사각형(옷) fg, 옷 안에 배경과 같은 색 점(로고) */
function fakePhoto(w, h, bg, fg, rect) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    const logo = inside && Math.abs(x - (rect.x + rect.w / 2)) < 3 && Math.abs(y - (rect.y + rect.h / 2)) < 3;
    const c = inside && !logo ? fg : bg;
    const i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return data;
}

test("배경 지우기: 단색 배경은 지우고, 옷 안의 같은 색 로고는 남긴다", () => {
  const w = 60, h = 80, rect = { x: 15, y: 20, w: 30, h: 40 };
  const r = V.removeBackground(fakePhoto(w, h, [250, 250, 248], [40, 60, 120], rect), w, h);
  assert.strictEqual(r.ok, true, r.reason);
  assert.deepStrictEqual(r.bbox, rect);
  assert.strictEqual(r.alpha[0], 0);                                                   // 모서리 = 배경
  assert.strictEqual(r.alpha[(40) * w + 30], 255, "가운데 로고는 옷의 일부");
  assert.ok(r.alpha[20 * w + 15] > 0 && r.alpha[20 * w + 15] < 255, "경계는 반투명");
  assert.ok(Math.abs(r.fgRatio - (30 * 40) / (60 * 80)) < 0.01);
});

test("배경 지우기: 배경이 여러 색이면 지우지 않고 원본을 쓴다", () => {
  const w = 40, h = 40, data = fakePhoto(w, h, [250, 250, 250], [30, 30, 30], { x: 10, y: 10, w: 20, h: 20 });
  for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) { const i = (y * w + x) * 4; data[i] = 200; data[i + 1] = 40; data[i + 2] = 40; }
  const r = V.removeBackground(data, w, h);
  assert.strictEqual(r.ok, false);
  assert.ok(r.reason.length > 0);
});

test("배경 지우기: 옷 색이 배경과 비슷하면(흰 배경의 흰 셔츠) 지우지 않는다", () => {
  const w = 40, h = 40, data = fakePhoto(w, h, [250, 250, 250], [240, 240, 236], { x: 10, y: 10, w: 20, h: 20 });
  const r = V.removeBackground(data, w, h, { protect: "#f0f0ec" });
  assert.strictEqual(r.ok, false);
});

test("대표색: 두 색이 섞인 옷에서 비율이 큰 색부터", () => {
  const px = [...Array(70).fill([30, 50, 110]), ...Array(30).fill([230, 225, 215])];
  const pal = V.paletteFromPixels(px, 3);
  assert.strictEqual(pal[0].hex, "#1e326e");
  assert.ok(Math.abs(pal[0].weight - 0.7) < 0.01);
  assert.strictEqual(pal.length, 2, "같은 색은 합침");
  assert.deepStrictEqual(V.outfitPalette([pal, [{ hex: "#1f336f", weight: 1 }], [{ hex: "#b03030", weight: 1 }]]), ["#1e326e", "#b03030", "#e6e1d7"]);
});

test("색 조합 말하기: 기본색만 / 기본색 + 포인트 / 톤온톤 / 보색", () => {
  assert.strictEqual(V.harmony(["#1e1e1e", "#f5f5f2", "#1f2a4d"]).kind, "neutral");
  assert.strictEqual(V.harmony(["#1e1e1e", "#f5f5f2", "#c03a3a"]).kind, "accent");
  assert.strictEqual(V.harmony(["#c03a3a", "#e08a3a"]).kind, "tone");
  assert.strictEqual(V.harmony(["#3a5fbf", "#e08a3a"]).kind, "contrast");
});

test("날씨 테마와 오늘 체감 곡선 자료", () => {
  assert.strictEqual(V.weatherTheme(63, 10).kind, "rain");
  assert.strictEqual(V.weatherTheme(0, 2).key, "clear-cold");
  assert.strictEqual(V.weatherTheme(1, 27).key, "clear-hot");
  const hourly = { time: ["2026-11-22T23:00", "2026-11-23T05:00", "2026-11-23T06:00", "2026-11-23T12:00", "2026-11-23T23:00"],
    temperature_2m: [1, 2, 3, 12, 4], apparent_temperature: [0, 0, 1, null, 2], weather_code: [0, 0, 0, 3, 0] };
  assert.deepStrictEqual(V.hourlySeries(hourly, "2026-11-23"), [{ hour: 6, temp: 3, feels: 1, code: 0 }, { hour: 12, temp: 12, feels: 12, code: 3 }]);
});

// 실제 착용 기록 검증 (core/validation.js) 테스트 — 실행: node --test
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");
const { weather: W, comfort: K, validation: V } = WS.core;

const item = (id, type, thickness) => ({ id, type, category: W.categoryOf(type), thickness, type_score: 0.5 });
const WARDROBE = [
  item("t1", "맨투맨", "두꺼움"), item("t2", "맨투맨", "얇음"), item("b1", "면바지", "두꺼움"), item("b2", "청바지", "중간"),
  item("pad", "패딩", "두꺼움"), item("coat", "코트", "두꺼움"), item("s1", "운동화", "얇음"),
];
const byId = Object.fromEntries(WARDROBE.map((it) => [it.id, it]));
// 코트를 입은 날은 기온과 상관없이 추웠고, 패딩을 입은 날은 좋았던 기록 (실제 11월 기록과 같은 모양)
const DATA = {
  outfits: { d1: ["t1", "b1", "pad", "s1"], d2: ["t1", "b1", "coat", "s1"], d3: ["t1", "b2", "coat", "s1"], d4: ["t1", "b1", "pad", "s1"] },
  reviews: [
    { date: "d1", slot: "아침", verdict: "딱 좋았다", feels_like: -2 }, { date: "d1", slot: "점심", verdict: "딱 좋았다", feels_like: 8 },
    { date: "d2", slot: "아침", verdict: "추웠다", feels_like: 2 },
    { date: "d3", slot: "아침", verdict: "추웠다", feels_like: 10 }, { date: "d3", slot: "점심", verdict: "추웠다", feels_like: 12 }, { date: "d3", slot: "저녁", verdict: "추웠다", feels_like: 7 },
    { date: "d4", slot: "아침", verdict: "딱 좋았다", feels_like: 4 }, { date: "d4", slot: "저녁", verdict: "더웠다", feels_like: 16 },
    { date: "d5", slot: "아침", verdict: "추웠다", feels_like: 0 },           // 입은 옷을 모르는 날 → 빠짐
  ],
};

test("휴대폰 기록 → 앱 기록: 입은 옷이 채워지고, 옷을 모르는 날은 빠짐", () => {
  const recs = V.phoneToRecords(DATA, byId, { outer: "on" });
  assert.strictEqual(recs.length, 8);
  assert.deepStrictEqual([recs[0].top_type, recs[0].outer_type, recs[0].outer_state], ["맨투맨", "패딩", "on"]);
});

test("겉옷 가정 'sensible': 따뜻한 칸에선 기본 규칙대로 앞을 열거나 벗었다고 봄, 그 보온력으로 학습", () => {
  const recs = V.phoneToRecords(DATA, byId, { outer: "sensible" });
  const warm = recs.find((r) => r.date === "d4" && r.slot === "저녁");
  assert.notStrictEqual(warm.outer_state, "on");
  const rows = K.trainingRows(recs, byId);
  const row = rows.find((r) => r.date === "d4" && r.slot === "저녁");
  const c = K.outfitClo({ "상의": byId.t1, "하의": byId.b1, "겉옷": byId.pad, "신발": byId.s1 });
  assert.ok(row.clo < c.base + c.outer, "다 잠근 보온력보다 작음");
});

test("앞 연 겉옷 기록(outer_state: open)은 보온력의 절반으로 계산", () => {
  const r = { date: "x", slot: "점심", verdict: "딱 좋았다", feels_like: 10, top_type: "맨투맨", top_thickness: "두꺼움", bottom_type: "면바지", bottom_thickness: "두꺼움", outer_type: "패딩", outer_thickness: "두꺼움" };
  const on = K.recordClo({ ...r, outer_state: "on" }), open = K.recordClo({ ...r, outer_state: "open" }), off = K.recordClo({ ...r, outer_on: false });
  assert.ok(Math.abs((open.worn - off.worn) - K.OPEN_RATIO * (on.worn - off.worn)) < 0.011);
});

test("하루 빼고 검증: 날마다 그날을 뺀 기록으로만 배워 모든 칸을 맞혀 봄", () => {
  const recs = V.phoneToRecords(DATA, byId, { outer: "on" });
  const r = V.leaveOneDayOut(recs, { itemsById: byId });
  assert.strictEqual(r.n, 8);
  assert.strictEqual(r.days, 4);
  for (const k of ["base", "old", "new"]) assert.ok(r[k].acc >= 0 && r[k].acc <= 1 && r[k].logLoss > 0);
  // 뺀 날의 기록을 학습에 쓰지 않음: d1 을 맞힐 때의 θ 는 d1 을 뺀 학습 결과와 같아야 함
  const rows = K.trainingRows(recs, byId);
  const th = K.fitRows(rows.filter((x) => x.date !== "d1")).theta.map((v) => Math.round(v * 100) / 100);
  assert.deepStrictEqual(r.detail.find((d) => d.date === "d1").theta, th);
});

test("그날 다시 골랐다면: 칸마다 입은 보온력과 다시 고른 보온력, 평가 방향과 맞는지", () => {
  const recs = V.phoneToRecords(DATA, byId, { outer: "on" });
  const cf = V.counterfactual(recs, WARDROBE, { itemsById: byId });
  assert.strictEqual(cf.rows.length, 8);
  for (const c of cf.rows) {
    const expect = c.verdict === "추웠다" ? c.picked - c.worn > 0.02 : c.verdict === "더웠다" ? c.picked - c.worn < -0.02 : Math.abs(c.picked - c.worn) <= K.BAND;
    assert.strictEqual(c.ok, expect);
  }
  assert.strictEqual(cf.cold.n + cf.good.n + cf.hot.n, 8);
});

test("옷별로 보기: 늘 춥던 코트를 '덜 따뜻함'으로 짚고, 코트와 늘 같이 입은 옷은 원인을 구별 못 한다고 표시", () => {
  const recs = V.phoneToRecords(DATA, byId, { outer: "on" });
  const rep = V.itemReport(recs, { itemsById: byId });
  const coat = rep.find((e) => e.id === "coat");
  assert.strictEqual(coat.flag, "덜 따뜻함");
  assert.ok(coat.cold > coat.coldOthers);
  const pad = rep.find((e) => e.id === "pad");
  assert.strictEqual(pad.flag, null);
  const b2 = rep.find((e) => e.id === "b2");       // d3 에만, 늘 코트와 함께 입은 청바지
  assert.strictEqual(b2.flag, null);
  assert.strictEqual(b2.sameAs, "코트(두꺼움)");
});

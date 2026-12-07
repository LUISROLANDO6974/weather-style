// v4.10 — 📱 휴대폰 평가 파일 → 착용 기록 · 두께를 고치면 지난 기록에도 반영
// 실행:  node --test tests/*.test.js   (예시 데이터는 모두 가짜 — 실제 기록은 저장소에 없음)
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const P = WS.core.phone, K = WS.core.comfort;
const cat = (t) => WS.core.weather.categoryOf(t);
const items = [
  { id: "top1", type: "맨투맨", thickness: "두꺼움" }, { id: "bot1", type: "면바지", thickness: "두꺼움" },
  { id: "out1", type: "코트", thickness: "두꺼움" }, { id: "out2", type: "패딩", thickness: "두꺼움" }, { id: "sh1", type: "운동화", thickness: "얇음" },
].map((x) => ({ ...x, category: cat(x.type), color: "#333333" }));
const byId = () => Object.fromEntries(items.map((x) => [x.id, x]));

const files = [
  { kind: "recommendation", date: "2026-01-05", items: ["top1", "bot1", "out1", "sh1"], written_at: "2026-01-05T07:41:00+09:00" },
  { kind: "recommendation", date: "2026-01-06", items: ["top1", "bot1", "out2", "sh1"] },
  { kind: "review", date: "2026-01-05", slot: "아침", verdict: "추웠다", temp: 1, feels_like: 1, written_at: "2026-01-05T08:00:00+09:00", note: "다리가 추웠음" },
  { kind: "review", date: "2026-01-05", slot: "아침", verdict: "딱 좋았다", temp: 1, written_at: "2026-01-05T07:50:00+09:00" },   // 먼저 쓴 것 → 버림
  { kind: "review", date: "2026-01-05", slot: "저녁", verdict: "추웠다" },                                                       // 날씨 없음
  { kind: "review", date: "2026-01-06", slot: "점심", verdict: "딱 좋았다", temp: 8 },
  { kind: "review", date: "2026-01-07", slot: "아침", verdict: "더웠다", temp: 12 },                                              // 추천 파일 없음
  { kind: "memo", text: "다른 파일" },
];

test("파일 모으기: 같은 칸은 나중에 쓴 평가, 모르는 파일은 건너뜀", () => {
  const d = P.collect(files);
  assert.strictEqual(d.reviews.length, 4);
  assert.strictEqual(d.reviews.find((r) => r.date === "2026-01-05" && r.slot === "아침").verdict, "추웠다");
  assert.deepStrictEqual(d.outfits["2026-01-06"], ["top1", "bot1", "out2", "sh1"]);
  assert.strictEqual(d.ignored, 1);
});

test("기록으로 바꾸기: 추천받은 코디를 입은 것으로, 겉옷은 입은 채 평가", () => {
  const { records, withOutfit } = P.toRecords(P.collect(files), byId());
  assert.strictEqual(withOutfit, 3);
  const r = records.find((x) => x.date === "2026-01-05" && x.slot === "아침");
  assert.strictEqual(r.top_type, "맨투맨");
  assert.strictEqual(r.outer_type, "코트");
  assert.strictEqual(r.outer_state, "on");
  assert.strictEqual(r.note, "다리가 추웠음");
  assert.strictEqual(r.source, "phone");
  const noOutfit = records.find((x) => x.date === "2026-01-07");
  assert.strictEqual(noOutfit.followed, false);                 // 입은 옷을 모르면 학습에서 뺌
  const noWeather = records.find((x) => x.slot === "저녁");
  assert.strictEqual(noWeather.temp, null);
  assert.strictEqual(WS.core.feedback.missingWeather(records).length, 1);   // → 나중에 지난 날씨로 채움
  assert.strictEqual(K.trainingRows(records, byId()).length, 2);           // 날씨 있고 옷 아는 칸만
});

test("두께를 고치면 지난 기록의 보온력도 바뀜 (옷을 지웠으면 기록의 두께)", () => {
  const { records } = P.toRecords(P.collect(files), byId());
  const r = records.find((x) => x.date === "2026-01-05" && x.slot === "아침");
  const before = K.recordClo(r, byId()).worn;
  const fixed = byId();
  fixed.out1 = { ...fixed.out1, thickness: "중간" };
  assert.ok(K.recordClo(r, fixed).worn < before);
  const gone = byId(); delete gone.out1;
  assert.strictEqual(K.recordClo(r, gone).worn, before);
});

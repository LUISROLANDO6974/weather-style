// v4.9 — 세부 상황(결혼식 하객·면접·조문·등산 …)과 비 오는 날 테스트
// 실행:  node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const { scenes: SC, chat: P, comfort: K } = WS.core;
const C = WS.constants;
let n = 0;
const item = (type, thickness, color, extra = {}) => ({ id: `t${++n}`, type, thickness, color, type_score: 0.9, category: WS.core.weather.categoryOf(type), ...extra });

test("장면 표: 기본 상황·옷 종류 이름이 앱의 표와 맞음", () => {
  const types = new Set(Object.keys(C.CLOTHING_TYPES));
  for (const s of SC.SCENES) {
    assert.ok(C.OCCASIONS[s.base], `${s.key} 기본 상황`);
    for (const t of Object.keys(s.types)) assert.ok(types.has(t), `${s.key}: ${t}`);
    for (const r of s.colors) for (const c of r.colors) assert.ok(C.COLOR_NAME_KO[c], `${s.key}: ${c}`);
    assert.ok(s.tips.length >= 1);
  }
});

test("말 알아듣기: 장면·기본 상황·비", () => {
  const cases = [
    ["토요일 결혼식 하객룩", "하객", "출근", false],
    ["면접 뭐 입지?", "면접", "출근", false],
    ["장례식장 갈 때 뭐 입어", "조문", "출근", false],
    ["내일 등산 가는데", "등산", "데일리", false],
    ["헬스장 갈 때", "운동", "데일리", false],
    ["소개팅 코디 추천", "소개팅", "데이트", false],
    ["발표 날 코디", "발표", "캠퍼스", false],
    ["비 오는 날 출근룩", null, "출근", true],
  ];
  for (const [text, scene, occ, rain] of cases) {
    const p = P.parse(text, { items: [] });
    assert.strictEqual(p.intent, "recommend", text);
    assert.strictEqual(p.scene, scene, text);
    assert.strictEqual(p.occasion, occ, text);
    assert.strictEqual(p.rain, rain, text);
  }
  assert.strictEqual(P.parse("비교해 줘").rain, false);   // '비교'는 비가 아님
  assert.strictEqual(P.parse("이거 비싸?").rain, false);
});

const slots = [{ key: "아침", feels: 2 }, { key: "점심", feels: 8 }, { key: "저녁", feels: 4 }];
const pick = (items, sceneKey, occasion, rain = false) =>
  K.pickComfortOutfit(items, { slots, occasion, bonus: SC.bonusFor(items, sceneKey, { rain, warm: 8 }), exclude: SC.excludeFor(items, sceneKey, slots) }).outfit;

test("결혼식 하객: 겨울에도 패딩보다 코트, 운동화보다 구두", () => {
  const items = [item("셔츠", "중간", "#f5f5f2"), item("니트", "두꺼움", "#1f2a4d"), item("슬랙스", "중간", "#3d4045"), item("청바지", "중간", "#2c3e66"),
    item("패딩", "두꺼움", "#1e1e1e"), item("코트", "두꺼움", "#9a9a9a"), item("운동화", "중간", "#f5f5f2"), item("구두", "중간", "#1e1e1e")];
  const o = pick(items, "하객", "출근");
  assert.strictEqual(o["겉옷"].type, "코트");
  assert.strictEqual(o["신발"].type, "구두");
  assert.strictEqual(o["하의"].type, "슬랙스");
});

test("조문: 검정·남색 위주, 밝은 색은 뺌", () => {
  const items = [item("니트", "중간", "#e6a0b4"), item("니트", "중간", "#1e1e1e"), item("슬랙스", "중간", "#d8c3a0"), item("슬랙스", "중간", "#1f2a4d"),
    item("코트", "두꺼움", "#d8c3a0"), item("코트", "두꺼움", "#1e1e1e"), item("구두", "중간", "#1e1e1e")];
  const o = pick(items, "조문", "출근");
  for (const r of ["상의", "하의", "겉옷"]) assert.ok(["black", "navy"].includes(WS.core.shopping.colorKey(o[r])), `${r}: ${o[r].color}`);
  assert.match(SC.explain(o, "조문").join(" "), /조문/);
});

test("등산: 구두·코트 대신 운동화·야상", () => {
  const items = [item("맨투맨", "중간", "#9a9a9a"), item("면바지", "중간", "#7d7a50"), item("슬랙스", "중간", "#1e1e1e"),
    item("코트", "두꺼움", "#1e1e1e"), item("야상", "중간", "#6e6e3c"), item("패딩", "두꺼움", "#1e1e1e"), item("구두", "중간", "#1e1e1e"), item("운동화", "중간", "#9a9a9a")];
  const o = pick(items, "등산", "데일리");
  assert.strictEqual(o["신발"].type, "운동화");
  assert.notStrictEqual(o["겉옷"] && o["겉옷"].type, "코트");
});

test("비 오는 날: 밝은 바지보다 어두운 바지", () => {
  const items = [item("맨투맨", "중간", "#9a9a9a"), item("면바지", "중간", "#f1ebdc"), item("면바지", "중간", "#1f2a4d"), item("운동화", "중간", "#1e1e1e"), item("패딩", "두꺼움", "#1e1e1e")];
  const dry = pick(items, null, "데일리", false), wet = pick(items, null, "데일리", true);
  assert.strictEqual(WS.core.shopping.colorKey(wet["하의"]), "navy");
  assert.ok(dry["하의"]);
  assert.match(SC.explain(wet, null, { rain: true }).join(" "), /비/);
});

test("조문: 샘플 옷장(베이지 니트·브라운 코트가 더 따뜻해도)에서 어두운 색만", () => {
  const items = WS.core.sample.build("2026-12-07T00:00:00");
  const cold = [{ key: "저녁", feels: 3 }];
  const o = K.pickComfortOutfit(items, { slots: cold, occasion: "출근", bonus: SC.bonusFor(items, "조문", { warm: 3 }), exclude: SC.excludeFor(items, "조문", cold) }).outfit;
  for (const it of Object.values(o).filter(Boolean)) assert.ok(["black", "navy", "gray"].includes(WS.core.shopping.colorKey(it)), `${it.type} ${it.color}`);
});

test("꼭 지킬 색: 계절에 맞는 허용 색 옷이 없으면 빼지 않음", () => {
  const items = [item("자켓", "얇음", "#1e1e1e"), item("코트", "두꺼움", "#7a5434")];
  const ex = SC.excludeFor(items, "조문", [{ key: "저녁", feels: -2 }]);
  assert.strictEqual(ex.size, 0);      // 얇은 검정 자켓만 있으면 따뜻한 갈색 코트를 남김
});

// v4.7 — 스타일리스트 보완: AI 요청 분류 검사 · 퍼스널 컬러 · 새 상황 말 · 추천 가산점 · 취향 저장 테스트
// 실행:  node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const { weather: W, chat: P, intent: R, personalColor: PC, insight: I, judge: J } = WS.core;
const item = (id, type, thickness, color = "#808080", extra = {}) =>
  ({ id, type, category: W.categoryOf(type), thickness, color, type_score: 0.5, ...extra });

// ---------------------------------------------------------------- 🧭 AI 요청 분류
test("분류: 코드블록·앞뒤 말이 붙은 AI 답에서도 JSON 한 덩어리만 꺼낸다", () => {
  assert.deepStrictEqual(R.extractJson('네! ```json\n{"intent":"buy","day":null}\n``` 입니다'), { intent: "buy", day: null });
  assert.deepStrictEqual(R.extractJson('{"intent":"chat","x":{"y":1}} 그리고 {"z":2}'), { intent: "chat", x: { y: 1 } });
  assert.strictEqual(R.extractJson("JSON 없음"), null);
  assert.strictEqual(R.extractJson('{"intent": "recommend",'), null);
});

test("분류: 모르는 intent·범위 밖 날짜·모르는 상황은 버리고, 판정인데 옷 이름이 없으면 거절", () => {
  assert.strictEqual(R.validate({ intent: "hack" }).ok, false);
  assert.strictEqual(R.validate(null).ok, false);
  const v = R.validate({ intent: "recommend", day: 42, occasion: "파티", adjust: 5 });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.day, null);
  assert.strictEqual(v.occasion, null);
  assert.strictEqual(v.adjust, 0);
  assert.strictEqual(R.validate({ intent: "recommend", day: "3", occasion: "출근" }).day, 3);
  assert.strictEqual(R.validate({ intent: "judge", item: null }).ok, false);
  assert.strictEqual(R.validate({ intent: "judge", item: "우주복" }).ok, false);
  const j = R.validate({ intent: "judge", item: "베이지 트렌치코트" });
  assert.strictEqual(j.ok, true);
  assert.deepStrictEqual(j.ref.types, ["트렌치코트"]);
  assert.strictEqual(j.ref.color, "beige");
});

test("분류: 통과한 결과는 기존 답변 함수가 쓰는 parse 모양으로 바뀐다 (chat → 열린 질문)", () => {
  const rec = R.toParsed(R.validate({ intent: "recommend", day: 6, occasion: "출근" }), "토요일 하객룩");
  assert.strictEqual(rec.intent, "recommend");
  assert.strictEqual(rec.day, 6);
  assert.strictEqual(rec.occasion, "출근");
  assert.ok(Array.isArray(rec.exclude) && Array.isArray(rec.require));
  assert.strictEqual(rec.routed, true);
  const chat = R.toParsed(R.validate({ intent: "chat" }), "옷 잘 입는 법");
  assert.strictEqual(chat.intent, "unknown");
  assert.strictEqual(chat.open, true);
  const pc = R.toParsed(R.validate({ intent: "personal_color" }), "무슨 색 받아");
  assert.strictEqual(pc.intent, "personal_color");
  assert.match(R.describe(R.validate({ intent: "recommend", day: 1, occasion: "데이트" })), /내일 · 데이트 코디/);
});

test("분류 지시문: 오늘 날짜·허용 intent·사용자 말이 들어가고 사용자 말은 300자로 자른다", () => {
  const s = R.routerPrompt("가".repeat(500), { today: new Date(2026, 11, 6) });
  assert.match(s, /12월 6일 일요일/);
  for (const k of Object.keys(R.INTENTS)) assert.ok(s.includes(k), k);
  assert.ok(!s.includes("가".repeat(301)));
});

// ---------------------------------------------------------------- 💬 규칙 알아듣기
test("대화: 어울리는 색 질문은 personal_color, 새 상황 말(하객·도서관·기념일)은 알맞은 상황으로", () => {
  for (const t of ["나한테 어울리는 색은?", "퍼스널 컬러 알려줘", "나 웜톤이야 쿨톤이야?"]) assert.strictEqual(P.parse(t, { items: [] }).intent, "personal_color", t);
  const cases = [["결혼식 하객룩 추천해줘", "출근"], ["도서관 갈 때 뭐 입지", "캠퍼스"], ["기념일 레스토랑 뭐 입지", "데이트"], ["캠핑 갈 때 뭐 입어", "데일리"]];
  for (const [t, occ] of cases) {
    const p = P.parse(t, { items: [] });
    assert.strictEqual(p.intent, "recommend", t);
    assert.strictEqual(p.occasion, occ, t);
  }
  const open = P.parse("옷 잘 입는 사람들은 뭐가 달라?", { items: [] });
  assert.strictEqual(open.intent, "unknown");
  assert.strictEqual(open.open, true);
});

// ---------------------------------------------------------------- 🎨 퍼스널 컬러
/** 증명사진 흉내: 흰 배경 + 가운데 위 얼굴(피부색) + 아래 옷(남색) */
function portrait(skin, w = 40, h = 50) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inFace = ((x - w / 2) / (w * 0.22)) ** 2 + ((y - h * 0.37) / (h * 0.24)) ** 2 <= 1;
    const c = y > h * 0.72 ? [30, 40, 70] : inFace ? skin : [250, 250, 250];
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  return { d, w, h };
}
const flat = (c, w = 40, h = 50) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; } return { d, w, h }; };

test("퍼스널 컬러: 얼굴 자리에 피부색이 있고 아래는 옷이면 사람 사진, 화면 전체가 베이지면 옷 사진", () => {
  const p = portrait([240, 200, 165]);
  const a = PC.analyzePixels(p.d, p.w, p.h);
  assert.strictEqual(a.person, true);
  assert.ok(a.faceRatio > a.bodyRatio);
  const beige = flat([200, 185, 160]);
  assert.strictEqual(PC.analyzePixels(beige.d, beige.w, beige.h).person, false);
  const navy = flat([30, 40, 70]);
  const n = PC.analyzePixels(navy.d, navy.w, navy.h);
  assert.strictEqual(n.person, false);
  assert.strictEqual(n.type, undefined);
});

test("퍼스널 컬러: 노란 기 피부는 웜, 붉은 기 피부는 쿨 / 밝기로 봄·가을, 여름·겨울", () => {
  const t = (skin) => { const p = portrait(skin); return PC.analyzePixels(p.d, p.w, p.h); };
  const spring = t([240, 200, 165]), summer = t([235, 195, 195]), autumn = t([160, 110, 80]), winter = t([150, 100, 95]);
  assert.strictEqual(spring.type, "봄 웜");
  assert.strictEqual(summer.type, "여름 쿨");
  assert.strictEqual(autumn.type, "가을 웜");
  assert.strictEqual(winter.type, "겨울 쿨");
  assert.ok(["뚜렷", "보통", "약함"].includes(spring.confidence));
  assert.strictEqual(PC.typeOf(true, true), "봄 웜");
});

test("퍼스널 컬러: 색 맞춤(1·0·-1) · 줄 세우기 · 옷장 점검은 얼굴 가까운 옷만", () => {
  assert.strictEqual(PC.colorFit("블랙", "겨울 쿨"), 1);
  assert.strictEqual(PC.colorFit("블랙", "봄 웜"), -1);
  assert.strictEqual(PC.colorFit("기본색", "봄 웜"), 0);
  assert.strictEqual(PC.colorFit("블랙", null), 0);
  const order = PC.reorder(["블랙", "그레이", "베이지", "네이비"], "봄 웜");
  assert.strictEqual(order[0], "베이지");
  assert.ok(!order.includes("블랙") && !order.includes("그레이"));     // 피할 색은 다른 후보가 있으면 뺌
  assert.deepStrictEqual(PC.reorder(["블랙", "그레이"], "봄 웜"), ["블랙", "그레이"]);   // 다 피할 색이면 그대로 둠
  const items = [item("t1", "니트", "중간", "#1e1e1e"), item("t2", "셔츠", "얇음", "#e8dcc0"), item("b1", "청바지", "중간", "#1e1e1e"), item("s1", "운동화", "얇음", "#1e1e1e")];
  const fit = PC.wardrobeFit(items, "봄 웜");
  assert.strictEqual(fit.total, 2);                      // 하의·신발은 얼굴과 멀어서 제외
  assert.deepStrictEqual(fit.avoid.map((x) => x.id), ["t1"]);
  assert.strictEqual(PC.itemFit(items[0], "겨울 쿨"), 1);
});

test("퍼스널 컬러: 살 옷 색 추천은 얼굴 가까운 옷만 잘 받는 색부터 (하의는 그대로)", () => {
  const items = [item("t1", "맨투맨", "두꺼움", "#1e1e1e"), item("b1", "청바지", "두꺼움", "#2e4055")];
  const outfit = { 상의: items[0], 하의: items[1] };
  const knit = { type: "니트", category: "상의", thickness: "중간" };
  const plain = I.suggestColors(knit, outfit, items);
  const spring = I.suggestColors(knit, outfit, items, "봄 웜");
  const winter = I.suggestColors(knit, outfit, items, "겨울 쿨");
  assert.ok(spring.names.length && winter.names.length);
  assert.ok(!PC.PALETTES["봄 웜"].avoid.includes(spring.names[0]), spring.names.join(","));
  assert.notDeepStrictEqual(spring.names, winter.names);
  const pants = { type: "면바지", category: "하의", thickness: "중간" };
  assert.deepStrictEqual(I.suggestColors(pants, outfit, items, "봄 웜").names, I.suggestColors(pants, outfit, items).names);
  assert.ok(plain.names.length);
});

test("퍼스널 컬러: '이 옷 어때?' 판정에 잘 받는 색은 가산 + 🎨 이유, 안 받는 색은 감점", () => {
  const items = [item("t1", "맨투맨", "두꺼움", "#6f6f6f"), item("b1", "청바지", "두꺼움", "#2e4055"), item("s1", "운동화", "얇음", "#f5f5f5"), item("o1", "패딩", "두꺼움", "#222222")];
  const cand = { type: "니트", thickness: "중간", color: "#1e1e1e" };       // 블랙 니트
  const none = J.judge(cand, items, { occasions: ["데일리"] });
  const winter = J.judge(cand, items, { prefs: { personal_color: { type: "겨울 쿨" } }, occasions: ["데일리"] });
  const spring = J.judge(cand, items, { prefs: { personal_color: { type: "봄 웜" } }, occasions: ["데일리"] });
  assert.ok(winter.score > none.score && none.score > spring.score, `${winter.score} ${none.score} ${spring.score}`);
  assert.ok(winter.reasons.some((r) => r.startsWith("🎨") && r.includes("겨울 쿨")));
  assert.ok(spring.reasons.some((r) => r.startsWith("🎨") && /칙칙/.test(r)));
  // 신발은 얼굴과 멀어서 반영 안 함
  const shoe = { type: "운동화", thickness: "얇음", color: "#1e1e1e" };
  assert.strictEqual(J.judge(shoe, items, { prefs: { personal_color: { type: "봄 웜" } }, occasions: ["데일리"] }).score, J.judge(shoe, items, { occasions: ["데일리"] }).score);
});

// ---------------------------------------------------------------- 💾 취향 저장 (prefs_store)
function loadPrefs(saved, items = []) {
  WS.services = WS.services || {};
  WS.services.images = WS.services.images || { localIsoSeconds: () => "2026-12-06T12:00:00" };
  const written = {};
  WS.services.wardrobe = { items, backend: { readJson: async () => saved, writeJson: async (f, d) => { written[f] = d; } } };
  delete require.cache[require.resolve("../js/services/prefs_store.js")];
  require("../js/services/prefs_store.js");
  return { prefs: WS.services.prefs, written };
}

test("취향 저장: 어울리는 색·답 평가는 불러올 때 남고, 이상한 값은 버린다", async () => {
  const { prefs } = loadPrefs({ personal_color: { type: "가을 웜", hue: 60 }, answer_ratings: [{ q: "a", rating: 1 }, { q: "b", rating: 7 }, null] });
  await prefs.load();
  assert.strictEqual(prefs.personalType(), "가을 웜");
  assert.strictEqual(prefs.data.answer_ratings.length, 1);
  const bad = loadPrefs({ personal_color: { type: "외계인" } }).prefs;
  await bad.load();
  assert.strictEqual(bad.personalType(), null);
});

test("취향 저장: 답 평가는 최근 200개만 남긴다", async () => {
  const { prefs, written } = loadPrefs(null);
  await prefs.load();
  for (let i = 0; i < 205; i++) await prefs.rateAnswer({ q: `q${i}`, rating: i % 2 ? 1 : -1, score: 80 });
  assert.strictEqual(prefs.data.answer_ratings.length, 200);
  assert.strictEqual(prefs.data.answer_ratings[0].q, "q5");
  assert.strictEqual(written["style_prefs.json"].answer_ratings.length, 200);
});

test("추천 가산점: 어울리는 색을 정하면 얼굴 가까운 옷 중 잘 받는 색 +, 안 받는 색 −, 하의·신발은 그대로", async () => {
  const items = [item("t1", "니트", "중간", "#1e1e1e"), item("t2", "니트", "중간", "#e8dcc0"), item("b1", "청바지", "중간", "#1e1e1e")];
  const { prefs } = loadPrefs({ personal_color: { type: "봄 웜" }, likes: [{ items: { 상의: "t1" } }] }, items);
  await prefs.load();
  const { bonus, avoidCombos } = prefs.pickOptions();
  assert.ok(avoidCombos instanceof Set);
  assert.ok(Math.abs(bonus.t1 - (0.6 - PC.PICK_BONUS)) < 1e-9, String(bonus.t1));   // ❤️ 0.6 − 블랙(봄 웜 피할 색) 0.4
  assert.ok(Math.abs(bonus.t2 - PC.PICK_BONUS) < 1e-9, String(bonus.t2));
  assert.strictEqual(bonus.b1, undefined);
  const none = loadPrefs({ likes: [{ items: { 상의: "t1" } }] }, items).prefs;
  await none.load();
  assert.deepStrictEqual(none.pickOptions().bonus, { t1: 0.6 });
});

test("추천 가산점: 같은 조건이면 잘 받는 색 상의가 뽑힌다", () => {
  const items = [item("t1", "니트", "중간", "#1e1e1e"), item("t2", "니트", "중간", "#e8dcc0"), item("b1", "청바지", "중간", "#2e4055"), item("s1", "운동화", "얇음", "#f5f5f5"), item("o1", "코트", "중간", "#7f7f83")];
  const slots = [{ key: "아침", feels: 10 }, { key: "점심", feels: 14 }, { key: "저녁", feels: 11 }];
  const K = WS.core.comfort;
  const bonusFor = (type) => Object.fromEntries(items.filter((it) => PC.FACE_ROLES.includes(it.category)).map((it) => [it.id, PC.PICK_BONUS * PC.itemFit(it, type)]));
  assert.strictEqual(K.pickComfortOutfit(items, { slots, occasion: "데일리", bonus: bonusFor("봄 웜") }).outfit["상의"].id, "t2");
  assert.strictEqual(K.pickComfortOutfit(items, { slots, occasion: "데일리", bonus: bonusFor("겨울 쿨") }).outfit["상의"].id, "t1");
});

// ---------------------------------------------------------------- v4.8 처음 온 사람
test("📍 내 위치: 좌표에서 가장 가까운 시·군·구 (창원·서울 종로)", () => {
  const W2 = WS.core.weather;
  const a = W2.nearestRegion(35.2281, 128.6811);
  assert.deepStrictEqual([a.sido, a.sigungu], ["경상남도", "창원시"]);
  assert.ok(a.km < 5);
  const b = W2.nearestRegion(37.5729, 126.9794);
  assert.deepStrictEqual([b.sido, b.sigungu], ["서울특별시", "종로구"]);
  assert.ok(W2.nearestRegion(48.85, 2.35).km > 80);            // 파리 → 너무 멂 (화면에서 거절)
});

test("🧪 샘플 옷장: 사계절 18벌 · 모두 등록된 종류 · 이름과 색이 맞고 · 샘플만 골라 지울 수 있다", () => {
  const S = WS.core.sample, C = WS.constants;
  const items = S.build();
  assert.strictEqual(items.length, 18);
  assert.strictEqual(new Set(items.map((x) => x.id)).size, 18);
  for (const it of items) {
    assert.ok(C.CLOTHING_TYPES[it.type], it.type);
    assert.ok(it.filename.startsWith(`${C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)]} ${it.type}`), it.filename);
    assert.ok(S.isSample(it));
  }
  for (const cat of ["상의", "하의", "겉옷", "신발"]) assert.ok(items.filter((x) => x.category === cat).length >= 4, cat);
  assert.strictEqual(S.isSample({ id: "a7e7596b3363" }), false);
  assert.strictEqual(S.count([...items, { id: "x1" }]), 18);
  // 겨울 아침 −2° · 여름 낮 29° 모두 코디가 나온다
  const K = WS.core.comfort;
  const winter = K.pickComfortOutfit(items, { slots: [{ key: "아침", feels: -2 }, { key: "점심", feels: 4 }, { key: "저녁", feels: 1 }], occasion: "출근" });
  assert.ok(["패딩", "코트"].includes(winter.outfit["겉옷"].type) && winter.outfit["겉옷"].thickness === "두꺼움");
  const summer = K.pickComfortOutfit(items, { slots: [{ key: "아침", feels: 24 }, { key: "점심", feels: 29 }, { key: "저녁", feels: 26 }], occasion: "데일리" });
  assert.strictEqual(summer.outfit["상의"].type, "반팔티");
  assert.ok(!summer.outfit["겉옷"] || summer.outfit["겉옷"].thickness === "얇음");
});

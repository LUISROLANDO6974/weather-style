// v4 — 스타일 진단 · 구매 추천 · 대화 알아듣기 · 겉옷 앞 열기 · 추천 조건(빼기·꼭 넣기·가산점) 테스트
// 실행:  node --test            (이 폴더에서, 설치 패키지 없음)
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const { weather: W, comfort: K, insight: I, chat: P } = WS.core;
const item = (id, type, thickness, color = "#808080", extra = {}) =>
  ({ id, type, category: W.categoryOf(type), thickness, color, type_score: 0.5, ...extra });

// 겨울 옷장 — 단정한 신발이 없고(운동화만), 무채색 위주
const WARDROBE = [
  item("t1", "맨투맨", "두꺼움", "#6f6f6f"), item("t2", "셔츠", "중간", "#f2f2f0"), item("t3", "반팔티", "얇음", "#1e1e1e"),
  item("b1", "청바지", "두꺼움", "#2e4055"), item("b2", "면바지", "두꺼움", "#cfc8b6"), item("b3", "반바지", "얇음", "#555555"),
  item("o1", "패딩", "두꺼움", "#222222"), item("o2", "코트", "두꺼움", "#7f7f83"), item("o3", "야상", "중간", "#6e6e3c"),
  item("s1", "운동화", "얇음", "#f5f5f5"), item("s2", "운동화", "얇음", "#202020"),
];
const DAY = (m, l, e) => [{ key: "아침", feels: m }, { key: "점심", feels: l }, { key: "저녁", feels: e }];
const TODAY = new Date(2026, 11, 3);    // 2026-12-03 목요일

// ---------------------------------------------------------------- 겉옷 앞 열기
test("겉옷 앞 열기: 아침 −1° · 점심 9° 날엔 패딩을 입고 점심엔 앞을 연다 (얇은 겉옷으로 버티지 않음)", () => {
  const r = K.pickComfortOutfit(WARDROBE, { slots: DAY(-1, 9, 4), occasion: "데일리" });
  assert.strictEqual(r.outfit["겉옷"].id, "o1");
  const plan = Object.fromEntries(r.plan.map((p) => [p.key, p]));
  assert.strictEqual(plan["아침"].outerState, "on");
  assert.notStrictEqual(plan["점심"].outerState, "on");
  assert.strictEqual(K.outerWord(plan["아침"]), "겉옷 입기");
});

test("겉옷 앞 열기는 두꺼운 겉옷만, 그리고 그날 한 번은 다 잠가 입을 때만", () => {
  const thin = K.planDay(K.emptyModel(), 0.5, 0.28, DAY(14, 20, 17));       // 가디건(0.28) — 열기 없음
  assert.ok(thin.every((p) => p.outerState !== "open"));
  const warm = K.planDay(K.emptyModel(), 0.5, 0.85, DAY(12, 18, 15));       // 패딩을 열고만 다닐 날 → 열기 대신 입기/벗기만
  assert.ok(!(warm.some((p) => p.outerState === "open") && !warm.some((p) => p.outerState === "on")));
});

// ---------------------------------------------------------------- 추천 조건
test("추천 조건: 빼기(exclude) · 꼭 넣기(require) · 별로인 조합(avoidCombos) · 보온력 범위(minTotal)", () => {
  const slots = DAY(-1, 9, 4);
  const base = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리" });
  const noPadding = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리", exclude: new Set(["o1"]) });
  assert.notStrictEqual(noPadding.outfit["겉옷"] && noPadding.outfit["겉옷"].id, "o1");
  const withCoat = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리", require: { "겉옷": [WARDROBE[7]] } });
  assert.strictEqual(withCoat.outfit["겉옷"].id, "o2");
  const avoid = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리", avoidCombos: new Set([K.comboKey(base.outfit)]) });
  assert.notStrictEqual(K.comboKey(avoid.outfit), K.comboKey(base.outfit));
  const total = (r) => r.clo.base + r.clo.outer;
  const warmer = K.pickComfortOutfit(WARDROBE, { slots, occasion: "데일리", exclude: new Set(["o1"]), minTotal: total(noPadding) });
  if (warmer.outfit["상의"]) assert.ok(total(warmer) > total(noPadding));
});

test("❤️ 가산점: 저장한 코디의 옷은 한 번 0.6점, 최대 1.5점", () => {
  const likes = [{ items: { "상의": "t1", "하의": "b1" } }, { items: { "상의": "t1" } }, { items: { "상의": "t1" } }];
  assert.deepStrictEqual(I.likeBonus(likes), { t1: 1.5, b1: 0.6 });
});

// ---------------------------------------------------------------- 안 입는 옷
test("안 입는 옷 규칙: 종류+두께 규칙과 옷 하나 빼기", () => {
  const prefs = { avoid: [{ type: "패딩", thickness: "얇음" }, { type: "야상", thickness: null }], skip_ids: ["s2"] };
  const items = [...WARDROBE, item("o9", "패딩", "얇음")];
  const kept = I.usable(items, prefs).map((x) => x.id);
  assert.ok(!kept.includes("o9") && !kept.includes("o3") && !kept.includes("s2"));
  assert.ok(kept.includes("o1"), "두꺼운 패딩은 남음");
  assert.strictEqual(I.ruleText({ type: "패딩", thickness: "얇음", label: "경량패딩" }), "경량패딩");
});

// ---------------------------------------------------------------- 진단
test("진단: 색 묶음 비율의 합은 1, 무채색 옷장이면 '무채색' 분위기", () => {
  const g = I.colorGroups(WARDROBE);
  assert.ok(Math.abs(g.reduce((s, x) => s + x.share, 0) - 1) < 1e-9);
  assert.ok(g[0].count >= g[g.length - 1].count, "많은 순");
  const mood = I.colorMood(WARDROBE);
  assert.ok(mood.share.mono > 0.5);
  assert.ok(/무채색/.test(mood.label));
});

test("진단: 스타일 성향 비율의 합은 1, 셔츠·슬랙스·구두 옷장은 포멀이 1등", () => {
  const formal = [item("a", "셔츠", "중간"), item("b", "슬랙스", "중간"), item("c", "구두", "중간"), item("d", "자켓", "중간")];
  const v = I.vibe(formal);
  assert.ok(Math.abs(v.reduce((s, x) => s + x.share, 0) - 1) < 1e-9);
  assert.strictEqual(v[0].key, "포멀 / 오피스");
});

test("진단: 다가오는 3개월 평년 날씨 — 달마다 추운 날·보통 날·따뜻한 날", () => {
  const sc = I.seasonScenarios(12, 3);
  assert.strictEqual(sc.length, 9);
  assert.deepStrictEqual([...new Set(sc.map((s) => s.month))], [12, 1, 2]);
  assert.strictEqual(I.monthsLabel(sc), "12~2월");
  assert.ok(sc[0].slots[0].feels < sc[1].slots[0].feels, "추운 날이 더 추움");
});

test("진단: 상황 맞음 — 출근에 셔츠·면바지·코트는 +, 반팔티·반바지·슬리퍼는 −", () => {
  const good = I.occasionFit({ "상의": item("a", "셔츠", "중간"), "하의": item("b", "슬랙스", "중간"), "겉옷": item("c", "코트", "중간"), "신발": item("d", "구두", "중간") }, "출근");
  const bad = I.occasionFit({ "상의": item("a", "반팔티", "얇음"), "하의": item("b", "반바지", "얇음"), "신발": item("d", "슬리퍼", "얇음") }, "출근");
  assert.ok(good > 0.5 && bad < -0.3, `${good} / ${bad}`);
});

test("진단: 정리할 점 — 같은 종류가 모두 같은 두께면 알려 주고, 서로 구별 안 되는 옷을 묶는다", () => {
  const many = [...WARDROBE, item("s3", "운동화", "얇음"), item("s4", "운동화", "얇음"), item("s5", "운동화", "얇음")];
  const checks = I.qualityChecks(many);
  assert.ok(checks.some((c) => /운동화 5개가 모두/.test(c.text)));
  assert.ok(checks.some((c) => /신발이 모두 '통풍형'/.test(c.text)));
  const la = I.lookAlikes(many);
  assert.strictEqual(la[0].type, "운동화");
  assert.strictEqual(la[0].count, 5);
});

test("착용 기록 → 옷마다 입은 날 수 (같은 날 여러 시간대는 하루)", () => {
  const recs = [{ date: "2026-11-20", top_id: "t1", outer_id: "o1" }, { date: "2026-11-20", top_id: "t1" }, { date: "2026-11-21", top_id: "t1" }];
  const u = I.usage(recs, WARDROBE);
  assert.strictEqual(u.count.t1, 2);
  assert.strictEqual(u.count.o1, 1);
  assert.strictEqual(u.worn, 2);
});

// ---------------------------------------------------------------- 구매 추천
test("구매 추천: 출근 옷장에 단정한 신발이 없으면 로퍼·구두 쪽이 1등, 이유·짝·쇼핑 링크가 있다", () => {
  const g = I.gapAnalysis(WARDROBE, { month: 12, occasions: ["출근"] });
  assert.ok(g.suggestions.length > 0);
  const top = g.suggestions[0];
  assert.ok(["로퍼", "구두", "부츠"].includes(top.type), top.type);
  assert.ok(top.reasons.length >= 1 && top.partners.length >= 1);
  assert.ok(top.links.length === 2 && /musinsa/.test(top.links[0][1]));
  assert.ok(g.suggestions.every((s, i, a) => i === 0 || a[i - 1].gain >= s.gain), "오른 점수 순");
});

test("구매 추천: 안 입는 옷 규칙과 이상한 조합(두꺼운 반팔티)은 후보에 없다", () => {
  const c = I.candidateItems(WARDROBE, { prefs: { avoid: [{ type: "로퍼", thickness: null }] } });
  assert.ok(!c.some((x) => x.type === "로퍼"));
  assert.ok(!c.some((x) => x.type === "반팔티" && x.thickness === "두꺼움"));
  assert.ok(!c.some((x) => x.type === "치마"), "가지고 있지 않은 치마는 기본적으로 뺌");
  assert.ok(I.candidateItems(WARDROBE, { includeAll: true }).some((x) => x.type === "치마"));
  const g = I.gapAnalysis(WARDROBE, { month: 12, occasions: ["출근"], prefs: { avoid: [{ type: "로퍼" }, { type: "구두" }] } });
  assert.ok(!g.suggestions.some((s) => s.type === "로퍼" || s.type === "구두"));
});

test("받침에 맞는 조사", () => {
  assert.strictEqual(I.josa("상의", "이", "가"), "상의가");
  assert.strictEqual(I.josa("신발", "이", "가"), "신발이");
  assert.strictEqual(I.josa("맨투맨", "으로", "로"), "맨투맨으로");
  assert.strictEqual(I.josa("운동화", "으로", "로"), "운동화로");
  assert.strictEqual(I.josa("셔츠·슬랙스", "이", "가"), "셔츠·슬랙스가");
});

// ---------------------------------------------------------------- 대화 알아듣기
const parse = (t, last = null) => P.parse(t, { items: WARDROBE, last, today: TODAY });
const LAST = { day: 0, occasion: "데일리" };

test("대화: 날짜·상황 — 내일 출근 / 토요일 데이트 / 모레 학교", () => {
  let p = parse("내일 출근룩 추천해줘");
  assert.deepStrictEqual([p.intent, p.day, p.occasion], ["recommend", 1, "출근"]);
  p = parse("토요일 데이트 코디");
  assert.deepStrictEqual([p.intent, p.day, p.occasion], ["recommend", 2, "데이트"]);
  p = parse("모레 학교 갈 때 뭐 입지");
  assert.deepStrictEqual([p.day, p.occasion], [2, "캠퍼스"]);
  assert.strictEqual(P.parseDay("다음 주 목요일", TODAY), 7);
  assert.strictEqual(P.parseDay("3일 뒤", TODAY), 3);
});

test("대화: 옷 가리키기 — '회색 코트' '경량패딩' '트렌치코트'는 코트가 아님, '청바지'의 '바지'는 따로 안 잡음", () => {
  const r = P.findRefs("회색 코트랑 청바지");
  assert.deepStrictEqual(r.map((x) => [x.types[0], x.color]), [["코트", "gray"], ["청바지", null]]);
  assert.strictEqual(P.findRefs("경량패딩")[0].thickness, "얇음");
  assert.deepStrictEqual(P.findRefs("트렌치코트")[0].types, ["트렌치코트"]);
  assert.strictEqual(P.resolveRef(P.findRefs("회색 코트")[0], WARDROBE).items[0].id, "o2");
  assert.strictEqual(P.resolveRef(P.findRefs("검은 패딩")[0], WARDROBE).items[0].id, "o1");
});

test("대화: 꼭 넣기 vs 이번에만 빼기", () => {
  let p = parse("회색 코트랑 뭐 입어?");
  assert.strictEqual(p.intent, "recommend");
  assert.deepStrictEqual(p.require.map((r) => r.types[0]), ["코트"]);
  p = parse("패딩 말고 다른 거", LAST);
  assert.deepStrictEqual(p.exclude.map((r) => r.types[0]), ["패딩"]);
  assert.strictEqual(p.followUp, true);
  p = parse("검은 패딩 빼고 내일 학교 갈 옷", LAST);
  assert.deepStrictEqual([p.exclude.length, p.day, p.occasion, p.followUp], [1, 1, "캠퍼스", false]);
});

test("대화: 이어서 고치기 — 더 따뜻하게 / 더 가볍게 / 신발 바꿔줘", () => {
  assert.deepStrictEqual([parse("더 따뜻하게", LAST).adjust, parse("더 따뜻하게", LAST).followUp], [1, true]);
  assert.strictEqual(parse("좀 더 가볍게", LAST).adjust, -1);
  const p = parse("신발 바꿔줘", LAST);
  assert.deepStrictEqual([p.intent, p.swapRoles], ["recommend", ["신발"]]);
});

test("대화: 저장할 일은 따로 — 안 입는 옷 · 두께 고치기 · 다시 추천", () => {
  let p = parse("경량패딩은 추천하지 마");
  assert.deepStrictEqual([p.intent, p.target.types[0], p.target.thickness], ["avoid", "패딩", "얇음"]);
  p = parse("회색 코트 두께 중간으로 바꿔");
  assert.deepStrictEqual([p.intent, p.target.types[0], p.thickness], ["set_thickness", "코트", "중간"]);
  p = parse("패딩 다시 추천해줘");
  assert.strictEqual(p.intent, "unavoid");
  assert.strictEqual(parse("패딩 말고", LAST).intent, "recommend", "'말고'는 이번에만");
});

test("대화: 그 밖의 질문 — 구매 · 진단 · 언제 입나 · 날씨 · 저장 · 별로 · 모르는 말", () => {
  assert.strictEqual(parse("뭐 사면 좋을까?").intent, "buy");
  assert.strictEqual(parse("내 스타일 어때?").intent, "diagnose");
  assert.strictEqual(parse("청바지 언제 입어?").intent, "when_item");
  assert.deepStrictEqual([parse("내일 날씨 어때?").intent, parse("내일 날씨 어때?").day], ["weather", 1]);
  assert.strictEqual(parse("이거 좋아", LAST).intent, "save");
  assert.strictEqual(parse("이거 좋아").intent !== "save", true, "앞 코디가 없으면 저장 아님");
  assert.strictEqual(parse("별로야", LAST).intent, "dislike");
  assert.strictEqual(parse("안녕").intent, "unknown");
});

test("대화: 이유 말하기 — 보온·색·상황 줄이 나오고, 상황에 안 맞는 옷은 짚어 준다", () => {
  const rec = K.pickComfortOutfit(WARDROBE, { slots: DAY(-1, 9, 4), occasion: "출근" });
  const lines = P.explain(rec, { occasion: "출근" });
  assert.ok(lines.some((l) => /보온/.test(l)) && lines.some((l) => /색/.test(l)));
  assert.ok(lines.some((l) => /운동화/.test(l)), "출근에 운동화는 아쉽다고 말함");
});

test("대화: 언제 입나 — 두꺼운 패딩은 추운 날, 얇은 반팔티는 더운 날", () => {
  const pad = P.comfortRange(WARDROBE[6], WARDROBE);
  const tee = P.comfortRange(WARDROBE[2], WARDROBE);
  assert.ok(pad.ideal.hi < 10 && tee.ideal.lo >= 20, `${JSON.stringify(pad.ideal)} / ${JSON.stringify(tee.ideal)}`);
  assert.strictEqual(pad.best.outfit["겉옷"].id, "o1");
});

test("추운 날엔 샌들·반바지 같은 여름 종류를 고르지 않는다 (같은 두께라도)", () => {
  const items = [...WARDROBE.filter((x) => x.category !== "신발"), item("s7", "샌들", "얇음"), item("s8", "운동화", "얇음")];
  const r = K.pickComfortOutfit(items, { slots: DAY(-1, 9, 4), occasion: "데일리" });
  assert.strictEqual(r.outfit["신발"].id, "s8");
  assert.ok(!["반바지"].includes(r.outfit["하의"].type));
  assert.strictEqual(K.offSeason(items.find((x) => x.id === "s7"), DAY(-1, 9, 4)), true);
  assert.strictEqual(K.offSeason(items.find((x) => x.id === "s7"), DAY(22, 30, 26)), false);
});

test("살 옷 순위: 역할(상의·하의·겉옷·신발)마다 1위부터, 옷 이름 링크는 무신사 검색", () => {
  const g = I.gapAnalysis(WARDROBE, { month: 12, months: 12, occasions: ["출근", "데일리"], ...I.RANKING_OPTS });
  assert.ok(Object.keys(g.byCategory).length >= 2, Object.keys(g.byCategory).join(","));
  for (const [cat, list] of Object.entries(g.byCategory)) {
    assert.ok(list.length <= 5);
    list.forEach((s, k) => {
      assert.strictEqual(s.category, cat);
      assert.strictEqual(s.rank, k + 1);
      if (k) assert.ok(list[k - 1].gain >= s.gain, "역할 안에서 점수 순");
      assert.ok(s.musinsa.startsWith("https://www.musinsa.com/search/goods?keyword="));
      assert.ok(decodeURIComponent(s.musinsa).includes(s.type));
    });
  }
  assert.strictEqual(new Set(g.suggestions.map((s) => s.type)).size, g.suggestions.length, "같은 종류는 한 번만");
  assert.strictEqual(g.scenarios.length, 12, "1년 내내 = 달마다 하루");
});

// ---------------------------------------------------------------- 🧐 이 옷 어때?
const J = WS.core.judge;
test("이 옷 어때?: 말로 물으면 판정 의도와 가상의 옷 (색·종류·두께 모름 표시)", () => {
  const p = parse("검정 가죽자켓 어때?");
  assert.strictEqual(p.intent, "judge");
  const c = J.fromRef(p.target);
  assert.deepStrictEqual([c.type, c.category, c.thickness, c.thicknessGuessed, c.colorGuessed], ["가죽자켓", "겉옷", "중간", true, false]);
  assert.strictEqual(parse("베이지 니트 살까?").intent, "judge");
  assert.strictEqual(parse("이 옷 어때?").intent, "judge_photo");
  assert.strictEqual(parse("청바지에 어울리는 신발").intent, "recommend", "코디 질문은 판정이 아님");
  assert.strictEqual(parse("회색 코트랑 뭐 입어?").intent, "recommend");
});

test("이 옷 어때?: 옷장에 없던 단정한 신발은 높은 점수, 이미 많은 운동화는 낮은 점수, 안 입는 옷은 비추", () => {
  const many = [...WARDROBE, ...["#303030", "#606060", "#909090", "#202850"].map((c, i) => item(`sx${i}`, "운동화", "얇음", c))];
  const loafer = J.judge({ type: "로퍼", thickness: "중간", color: "#1f2a44" }, many, { occasions: ["출근", "데일리"] });
  const sneaker = J.judge({ type: "운동화", thickness: "얇음", color: "#f5f5f5" }, many, { occasions: ["출근", "데일리"] });
  assert.ok(loafer.score > sneaker.score, `${loafer.score} vs ${sneaker.score}`);
  assert.ok(sneaker.reasons.some((r) => /이미 6켤레/.test(r)));
  assert.ok(loafer.looks.length >= 1 && loafer.looks.every((l) => l.outfit["신발"].id === "judge:candidate"), "코디마다 그 옷이 들어감");
  const light = J.judge({ type: "패딩", thickness: "얇음", color: "#222222" }, WARDROBE, { prefs: { avoid: [{ type: "패딩", thickness: "얇음" }] }, occasions: ["데일리"] });
  assert.strictEqual(light.verdict, "skip");
  assert.ok(light.score <= 2);
});

test("이 옷 어때?: 몇 월에 입는지 (창원 월평균) 이어지는 달 묶기", () => {
  assert.deepStrictEqual(J.monthsIn({ lo: -10, hi: 5 }), [1, 2, 12]);
  assert.strictEqual(J.monthsText([12, 1, 2]), "12~2월");
  assert.strictEqual(J.monthsText([4, 5, 6, 9, 10]), "4~6월, 9~10월");
});

test("AI에게 줄 옷장 요약은 역할별로 종류(두께)·개수·색", () => {
  const sum = P.wardrobeSummary(WARDROBE);
  assert.ok(/- 신발: 운동화\(얇음\) 2벌/.test(sum), sum);
  assert.ok(/- 겉옷: .*패딩\(두꺼움\) 1벌/.test(sum));
});

test("대화: 열린 질문은 코디 한 벌이 아니라 자유 대화(AI)로", () => {
  assert.strictEqual(parse("겨울에 내 옷으로 어떻게 하면 덜 심심하게 입을 수 있어?").intent, "unknown");
  assert.strictEqual(parse("오늘 뭐 입지?").intent, "recommend");
  assert.strictEqual(parse("내일 출근룩 팁 알려줘").intent, "recommend", "날짜·상황이 있으면 코디");
});

// ---------------------------------------------------------------- 🛍️ 마음에 안 들면 새 옷으로
test("새 옷으로 바꿔 보기: 지금 코디보다 나빠지지 않고, 새 옷이 꼭 들어가고, 이미 많은 종류·계절 안 맞는 옷은 없다", () => {
  const many = [...WARDROBE, item("s9", "운동화", "중간"), item("s10", "운동화", "두꺼움")];   // 운동화 4켤레
  const slots = DAY(-1, 9, 4);
  const base = K.pickComfortOutfit(many, { slots, occasion: "출근" });
  const u = I.upgradeOptions(many, { slots, occasion: "출근", outfit: base.outfit });
  assert.ok(u.options.length > 0);
  for (const o of u.options) {
    assert.ok(o.value >= u.base.value - 0.05 - 1e-9, `${o.title} ${o.value} < ${u.base.value}`);
    assert.strictEqual(o.outfit[o.category].id, o.virtualId, "새 옷이 코디에 들어감");
    assert.notStrictEqual(o.type, "운동화", "이미 3켤레 이상인 종류는 빼기");
    assert.ok(!["반바지", "샌들", "슬리퍼", "민소매"].includes(o.type), "추운 날 여름 종류 빼기");
    assert.ok(o.musinsa.startsWith("https://www.musinsa.com/search/goods?keyword="));
    assert.ok(!/보온 (구두|로퍼)/.test(o.title), "구두·로퍼에는 '보온'을 붙이지 않음");
  }
  assert.ok(u.options.some((o) => ["로퍼", "구두"].includes(o.type)), "출근에 운동화뿐이면 단정한 신발이 나옴");
  const avoided = I.upgradeOptions(many, { slots, occasion: "출근", outfit: base.outfit, prefs: { avoid: [{ type: "로퍼" }, { type: "구두" }] } });
  assert.ok(!avoided.options.some((o) => ["로퍼", "구두"].includes(o.type)), "안 입는 옷 규칙 존중");
});

test("대화: '마음에 안 들어, 새 옷으로' → 새 옷 추천 의도", () => {
  assert.strictEqual(parse("마음에 안 들어, 새 옷으로 추천해줘", LAST).intent, "upgrade");
  assert.strictEqual(parse("옷장에 마음에 드는 게 없어").intent, "upgrade");
  assert.strictEqual(parse("🛍️ 새 옷으로 추천해줘", LAST).intent, "upgrade");
  assert.strictEqual(parse("별로야", LAST).intent, "dislike", "'별로'만이면 다른 조합");
  assert.strictEqual(parse("검정 가죽자켓 어때?").intent, "judge", "옷을 가리키면 판정");
});

// ---------------------------------------------------------------- 💬 답변 품질 (근거 · 형식 · 점검)
const A = WS.core.answer;
const FACTS = () => A.buildFacts({
  items: WARDROBE, prefs: { avoid: [{ type: "패딩", thickness: "얇음", label: "경량패딩" }] },
  wx: { label: "오늘", place: "창원", slots: DAY(1, 9, 5), rainProb: 0 }, occasion: "출근",
  rec: K.pickComfortOutfit(WARDROBE, { slots: DAY(1, 9, 5), occasion: "출근" }),
});

test("답변 품질: 근거 묶음에 옷장·안 입는 옷·날씨·앱이 고른 코디가 들어가고, 지시문에 형식·예시·질문이 있다", () => {
  const f = FACTS();
  const t = A.factsText(f);
  assert.ok(/\[내 옷장 11벌\]/.test(t) && /경량패딩/.test(t) && /아침 체감 1°/.test(t) && /딱 좋을' 확률/.test(t));
  const prompt = A.buildPrompt("주말에 뭐 입지?", f, [{ role: "user", text: "안녕" }]);
  assert.ok(prompt.includes("첫 줄에 결론") && prompt.includes("[좋은 답 예시]") && prompt.includes("[최근 대화]") && prompt.endsWith("답:"));
  assert.ok(prompt.indexOf("[근거]") < prompt.indexOf("[질문]"));
});

test("답변 점검: 좋은 답은 100점, 지어낸 옷·안 입는 옷·틀린 기온·영어는 감점과 '다시 쓰기' 대상", () => {
  const f = FACTS();
  const good = A.checkAnswer("그레이 셔츠에 베이지 면바지, 블랙 패딩이 가장 무난해요.\n아침 체감 1°라 패딩을 잠그고 점심 9°엔 열어 두세요.\n사면 좋은 옷은 로퍼예요.", f);
  assert.strictEqual(good.score, 100, JSON.stringify(good.checks.filter((c) => !c.ok)));
  const bad = A.checkAnswer("베이지 니트에 슬랙스와 로퍼를 매치해 보세요. 오늘은 20도라 가벼워요. 경량패딩을 걸치면 완벽해요. Great look!", f);
  assert.ok(bad.score <= 40, String(bad.score));
  assert.strictEqual(bad.critical.length, 2, "지어낸 옷 + 안 입는 옷");
  assert.ok(/니트/.test(bad.checks.find((c) => c.key === "invented").note));
  assert.ok(/20°/.test(bad.checks.find((c) => c.key === "temp").note));
  assert.ok(/다시 답해/.test(A.retryNote(bad)));
  const ask = A.checkAnswer("어디에 가시는지 알려 주시면 더 맞게 골라 드릴게요 — 동네 나들이인가요?", f);
  assert.ok(ask.checks.find((c) => c.key === "mine").ok, "되묻는 답은 '내 옷 사용' 통과");
  assert.ok(A.checkAnswer("경량패딩 말고 두꺼운 패딩을 입으세요.", f).checks.find((c) => c.key === "avoid").ok, "'말고'는 권한 게 아님");
});

test("AI가 안 될 때: 근거로 만든 답 · 품질 시험 질문 12개", () => {
  const t = A.factsAnswer("뭐 사야 해?", FACTS());
  assert.ok(/출근 코디는/.test(t) && /날씨:/.test(t));
  assert.strictEqual(A.EVAL_QUESTIONS.length, 12);
  for (const q of A.EVAL_QUESTIONS.slice(0, 8)) assert.ok(typeof q === "string" && q.length > 3);
});

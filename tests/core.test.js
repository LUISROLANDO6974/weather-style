// core/ 로직 단위 테스트 — 화면·인터넷 없이 실행됩니다.
// 실행:  node --test            (이 폴더에서, Node.js 18 이상, 설치 패키지 없음)
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const WS = require("./load.js");

const { weather: W, outfit: O, shopping: S, router: R, trends: T, stylist: ST, clip: CL } = WS.core;

const item = (id, type, thickness, extra = {}) =>
  ({ id, type, category: W.categoryOf(type), thickness, type_score: 0.5, ...extra });

// ---------------------------------------------------------------- 기온·두께
test("기온 구간별 두께", () => {
  assert.strictEqual(W.thicknessForTemp(25, "상의"), "얇음");
  assert.strictEqual(W.thicknessForTemp(15, "하의"), "중간");
  assert.strictEqual(W.thicknessForTemp(5, "상의"), "두꺼움");
  assert.strictEqual(W.thicknessForTemp(24, "겉옷"), null);
  assert.strictEqual(W.thicknessForTemp(26, "신발"), "얇음");
});

test("비어 있는 예보 기온은 평년값으로 추정", () => {
  assert.deepStrictEqual(W.estimateMissingTemps(5, 15, 11), [5, 15, 10, false]);
  assert.deepStrictEqual(W.estimateMissingTemps(null, 12, 11), [3, 12, 7.5, true]);
  assert.deepStrictEqual(W.estimateMissingTemps(null, null, 1), [-6, 2, -2, true]);
});

test("우산·바람막이·목도리 안내", () => {
  assert.deepStrictEqual(W.weatherExtras(-1, 50, 8), ["☔ 우산 추천: 강수확률 50%", "💨 바람막이 추천: 풍속 8.0 m/s", "🧣 목도리·장갑 필수"]);
  assert.deepStrictEqual(W.weatherExtras(20, 10, 1), []);
});

test("예보 날짜별 제목과 추정 안내", () => {
  const days = W.buildForecastDays([
    { "날짜": "2026-11-10", "요일": "화", "최저기온": 5, "최고기온": 15, "날씨": "⛅ 구름 조금", "강수확률": 20 },
    { "날짜": "2026-11-11", "요일": "수", "최저기온": null, "최고기온": 12, "날씨": "🌧️ 비", "강수확률": null },
  ], 11);
  assert.strictEqual(days[0].title, "2026-11-10(화) / ⛅ 구름 조금 / 5~15°C / 강수 20%");
  assert.strictEqual(days[0].note, null);
  assert.ok(days[1].title.includes("(일부 추정)") && days[1].note.includes("11월"));
});

test("지역 → 위도·경도", () => {
  const info = W.getRegionInfo("경상남도", "창원시");
  assert.deepStrictEqual([info.lat, info.lon], [35.228, 128.6817]);
  assert.ok(W.sigunguOptions("경상남도").includes("김해시"));
  assert.throws(() => W.getRegionInfo("없는도", "없는시"));
});

// ---------------------------------------------------------------- 코디
test("기온에 맞는 옷을 고른다", () => {
  const wd = [item("t1", "반팔티", "얇음"), item("t2", "니트", "두꺼움"), item("b1", "반바지", "얇음"),
    item("b2", "청바지", "두꺼움"), item("o1", "패딩", "두꺼움"), item("s1", "샌들", "얇음"), item("s2", "부츠", "두꺼움")];
  const hot = O.pickOneOutfit(wd, 28);
  assert.strictEqual(hot.outfit["상의"].id, "t1");
  assert.strictEqual(hot.outfit["겉옷"], null);
  assert.strictEqual(hot.needOuter, false);
  const cold = O.pickOneOutfit(wd, 2);
  assert.deepStrictEqual(["상의", "하의", "겉옷", "신발"].map((r) => cold.outfit[r].id), ["t2", "b2", "o1", "s2"]);
});

test("돌려입기: 같은 상황에서 다음 날은 다른 옷", () => {
  const wd = [item("a", "맨투맨", "중간"), item("b", "후드티", "중간"), item("p", "청바지", "중간")];
  const used = {};
  const day1 = O.pickOneOutfit(wd, 15, "캠퍼스", used);
  O.markAsUsed(used, day1.outfit, day1.dress);
  const day2 = O.pickOneOutfit(wd, 15, "캠퍼스", used);
  assert.notStrictEqual(day1.outfit["상의"].id, day2.outfit["상의"].id);
});

test("출근 상황은 셔츠·슬랙스를 우선", () => {
  const wd = [item("h", "후드티", "중간"), item("s", "셔츠", "중간"), item("j", "청바지", "중간"), item("k", "슬랙스", "중간")];
  const r = O.pickOneOutfit(wd, 15, "출근");
  assert.deepStrictEqual([r.outfit["상의"].id, r.outfit["하의"].id], ["s", "k"]);
});

// ---------------------------------------------------------------- 쇼핑
test("하의 색은 상의 색을 기준으로 추천", () => {
  const outfit = { "상의": item("t", "셔츠", "중간", { color: "#1f2a4d" }), "하의": item("b", "슬랙스", "중간", { color: "#9a9a9a" }), "겉옷": null, "신발": null };
  const [top, bottom] = S.buildShoppingSuggestions(outfit);
  assert.strictEqual(top.reason, "하의(그레이)와 어울리는 색");
  assert.deepStrictEqual(bottom.colors.map((c) => c.name), ["베이지", "그레이", "화이트"]);
  assert.ok(bottom.colors[1].sameAsCurrent);
  assert.strictEqual(bottom.colors[0].links[0][1], "https://www.musinsa.com/search/goods?keyword=%EB%B2%A0%EC%9D%B4%EC%A7%80%20%EC%8A%AC%EB%9E%99%EC%8A%A4");
});

test("청바지는 연청·중청·진청 안에서", () => {
  const outfit = { "상의": item("t", "셔츠", "중간", { color: "#f5f5f2" }), "하의": item("j", "청바지", "중간", { color: "#2c3e66" }), "겉옷": null, "신발": null };
  const jeans = S.buildShoppingSuggestions(outfit)[1];
  assert.ok(jeans.colors.every((c) => ["연청", "중청", "진청", "블랙"].includes(c.name)));
});

// ---------------------------------------------------------------- 사진 id (MD5)
test("MD5가 파이썬 hashlib.md5 와 같은 값", () => {
  for (const len of [0, 1, 55, 56, 63, 64, 65, 1000, 123457]) {
    const bytes = crypto.randomBytes(len);
    assert.strictEqual(WS.core.md5(new Uint8Array(bytes)), crypto.createHash("md5").update(bytes).digest("hex"));
  }
});

// ---------------------------------------------------------------- 라우터 에이전트
const fail = async () => { throw new Error("서버 응답 없음"); };

test("실패한 경로는 우회", async () => {
  const r = await new R.RouterAgent().run("t", [{ name: "A", fn: fail }, { name: "B", fn: async () => "ok" }]);
  assert.deepStrictEqual([r.value, r.provider], ["ok", "B"]);
  assert.ok(r.trace[0][1].startsWith("실패"));
});

test("연속 실패하면 차단, 시간이 지나면 스스로 복구", async () => {
  let now = 1000;
  const router = new R.RouterAgent({ cooldown: 120, failThreshold: 2, clock: () => now });
  let down = true;
  const chain = [{ name: "A", fn: async () => { if (down) throw new Error("down"); return "A"; } }, { name: "B", fn: async () => "B" }];
  await router.run("t", chain); await router.run("t", chain);
  assert.ok(router.isBlocked("A"));
  down = false;
  assert.strictEqual((await router.run("t", chain)).provider, "B");   // 아직 차단 시간
  now += 121;
  assert.strictEqual((await router.run("t", chain)).provider, "A");   // 복구 확인
});

test("프라이버시 모드는 사진을 외부로 보내는 경로를 호출하지 않음", async () => {
  const called = [];
  const cloud = { name: "클라우드", sendsPhoto: true, fn: async (x) => { called.push(x); return "c"; } };
  const local = { name: "로컬", sendsPhoto: true, local: true, fn: async () => "l" };
  const router = new R.RouterAgent();
  assert.strictEqual((await router.run("t", [cloud, local], ["사진"], { privacy: true })).provider, "로컬");
  assert.deepStrictEqual(called, []);
  assert.strictEqual((await router.run("t", [cloud, local], ["사진"], { privacy: false })).provider, "클라우드");
});

// ---------------------------------------------------------------- 트렌드 RAG·평가
test("트렌드 검색이 관련 자료를 찾음", () => {
  const idx = new T.TrendIndex(WS.constants.SEED_TRENDS);
  assert.strictEqual(idx.search("덥고 습한 여름 반팔티 린넨")[0][1].title, "여름 린넨과 통풍 소재");
  assert.strictEqual(idx.search("출근 슬랙스 자켓 로퍼")[0][1].title, "셋업 캐주얼");
  assert.deepStrictEqual(idx.search("zzz qqq"), []);
});

test("습한 날 울 소재 경고, 더운 날 두꺼운 옷 경고", () => {
  const coat = ST.garmentFacts(item("c", "코트", "두꺼움", { color: "#1f2a4d", vlm: { "소재": "울" } }), "겉옷");
  assert.ok(ST.weatherFitNotes([coat], 5, 85).some((n) => n.includes("눅눅")));
  const knit = ST.garmentFacts(item("k", "니트", "두꺼움", { color: "#9a9a9a" }), "상의");
  assert.ok(ST.weatherFitNotes([knit], 27, 50).some((n) => n.includes("더울")));
  assert.ok(ST.colorHarmony(["네이비", "그레이"]).includes("톤온톤"));
});

test("VLM 답변에서 JSON만 꺼냄", () => {
  const text = '분석 결과입니다.\n```json\n{"소재": "울", "핏": "오버핏", "스타일": "미니멀", "한줄평": "겨울용"}\n```';
  assert.deepStrictEqual(ST.parseVlmJson(text), { "소재": "울", "핏": "오버핏", "스타일": "미니멀", "한줄평": "겨울용" });
  assert.throws(() => ST.parseVlmJson("모르겠어요"));
});

// ---------------------------------------------------------------- CLIP 점수
test("CLIP 점수: 이미지와 가장 가까운 문장이 1등, 확률 합은 1", () => {
  const ranked = CL.rankLabels([1, 0, 0], [[0, 1, 0], [0.9, 0.1, 0], [0, 0, 1]], ["가", "나", "다"]);
  assert.strictEqual(ranked[0][0], "나");
  assert.ok(Math.abs(ranked.reduce((s, [, p]) => s + p, 0) - 1) < 1e-9);
  const res = CL.classificationResult([["니트", 0.8], ["코트", 0.1], ["셔츠", 0.05], ["반팔티", 0.05]], [["두꺼움", 0.7], ["중간", 0.3]]);
  assert.strictEqual(res.category, "상의");
  assert.strictEqual(res.type_top3.length, 3);
});

// ---------------------------------------------------------------- 착용 기록 · 내 체감 보정
const F = WS.core.feedback;
const rec = (date, verdict, extra = {}) => ({
  date, verdict, score: F.VERDICTS[verdict].score, followed: true,
  temp: 14, feels_like: 13, humidity: 50, wind: 2, rain_prob: 0, occasion: "출근", offset_applied: 0, used_temp: 14, ...extra,
});

test("스냅샷 → 기록: 날씨·옷·적용 보정값이 한 줄에 담긴다", () => {
  const outfit = { "상의": item("t1", "니트", "두꺼움"), "하의": item("b1", "청바지", "중간"), "겉옷": null, "신발": item("s1", "운동화", "중간") };
  const snap = F.makeSnapshot({ date: "2026-11-16", time: "2026-11-16T07:30:00", occasion: "출근",
    current: { temp: 14.2, feelsLike: 12.9, humidity: 55, wind: 3.1, weather: "⛅ 구름 조금" }, rainProb: 20, offset: -2, outfit });
  assert.strictEqual(snap.used_temp, 12.2);
  assert.deepStrictEqual([snap.top_type, snap.top_thickness, snap.outer_id, snap.shoes_id], ["니트", "두꺼움", "", "s1"]);
  const r = F.makeRecord(snap, "추웠다", { note: "  바람  " });
  assert.deepStrictEqual([r.score, r.followed, r.note, r.offset_applied], [-1, true, "바람", -2]);
  assert.strictEqual(F.outfitText(r), "니트(두꺼움) · 청바지(중간) · 운동화(중간)");
  assert.throws(() => F.makeRecord(snap, "모르겠다"));
});

test("같은 날짜 기록은 하나만 남고 날짜순으로 정렬", () => {
  let rows = F.upsertRecord([], rec("2026-11-02", "추웠다"));
  rows = F.upsertRecord(rows, rec("2026-11-01", "딱 좋았다"));
  rows = F.upsertRecord(rows, rec("2026-11-02", "더웠다"));
  assert.deepStrictEqual(rows.map((r) => [r.date, r.verdict]), [["2026-11-01", "딱 좋았다"], ["2026-11-02", "더웠다"]]);
});

test("기록 3개 전에는 보정하지 않고, 계속 추웠다면 보정값이 내려간다", () => {
  assert.strictEqual(F.personalOffset([rec("2026-11-01", "추웠다"), rec("2026-11-02", "추웠다")]), 0);
  const cold3 = [1, 2, 3].map((d) => rec(`2026-11-0${d}`, "추웠다"));
  assert.strictEqual(F.personalOffset(cold3), -2);
  const hot3 = [1, 2, 3].map((d) => rec(`2026-11-0${d}`, "더웠다"));
  assert.strictEqual(F.personalOffset(hot3), 2);
  assert.strictEqual(F.effectiveTemp(14, -2), 12);
  assert.strictEqual(F.learningStatus(cold3).ready, true);
  assert.strictEqual(F.learningStatus(cold3.slice(0, 1)).remaining, 2);
});

test("보정 후 '딱 좋았다'가 이어지면 보정값이 그대로 유지된다", () => {
  const rows = [1, 2, 3].map((d) => rec(`2026-11-0${d}`, "추웠다"));
  for (let d = 4; d <= 9; d++) rows.push(rec(`2026-11-0${d}`, "딱 좋았다", { offset_applied: F.personalOffset(rows) }));
  assert.strictEqual(F.personalOffset(rows), -2);
});

test("추천과 다르게 입은 날은 학습·적중률에서 제외", () => {
  const rows = [rec("2026-11-01", "딱 좋았다"), rec("2026-11-02", "딱 좋았다"), rec("2026-11-03", "딱 좋았다"),
    rec("2026-11-04", "추웠다", { followed: false }), rec("2026-11-05", "추웠다", { followed: false })];
  assert.strictEqual(F.usable(rows).length, 3);
  assert.strictEqual(F.personalOffset(rows), 0);
  assert.strictEqual(F.hitRate(rows), 1);
});

test("보정값은 한계(±6℃)를 넘지 않는다", () => {
  const rows = [];
  for (let d = 1; d <= 28; d++) rows.push(rec(`2026-10-${String(d).padStart(2, "0")}`, "추웠다", { offset_applied: F.personalOffset(rows) }));
  assert.strictEqual(F.personalOffset(rows), -F.MAX_OFFSET);
});

test("모의실험: 실제 체감이 -4℃인 사람의 기록으로 보정값이 -4℃ 근처에 수렴", () => {
  // 가상의 사용자: 추천에 쓴 기온이 자기 체감보다 1.5℃ 넘게 높으면 '추웠다', 1.5℃ 넘게 낮으면 '더웠다'
  const TRUE_OFFSET = -4;
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const rows = [];
  for (let d = 0; d < 30; d++) {
    const temp = 5 + rand() * 20;
    const applied = F.personalOffset(rows);
    const gap = applied - TRUE_OFFSET + (rand() - 0.5);          // 그날의 작은 변덕 ±0.5℃
    const verdict = gap > 1.5 ? "추웠다" : gap < -1.5 ? "더웠다" : "딱 좋았다";
    const day = new Date(Date.UTC(2026, 9, 1 + d)).toISOString().slice(0, 10);
    rows.push(rec(day, verdict, { temp, offset_applied: applied, used_temp: temp + applied }));
  }
  assert.ok(Math.abs(F.personalOffset(rows) - TRUE_OFFSET) <= 1.5, `수렴값 ${F.personalOffset(rows)}`);
  const ba = F.beforeAfter(rows);
  assert.ok(ba.after.rate > ba.before.rate, "보정 후 적중률이 보정 전보다 높아야 함");
  assert.ok(F.tally(F.usable(rows).slice(-10)).rate >= 0.8, "마지막 10일 적중률 80% 이상");
});

test("적중률·조건별 표·경향 문장", () => {
  const rows = [
    rec("2026-11-01", "추웠다", { wind: 7 }), rec("2026-11-02", "추웠다", { wind: 6 }), rec("2026-11-03", "추웠다", { wind: 8 }),
    rec("2026-11-04", "딱 좋았다"), rec("2026-11-05", "딱 좋았다"), rec("2026-11-06", "딱 좋았다", { rain_prob: 60 }),
    rec("2026-11-07", "더웠다", { temp: 25 }),
  ];
  assert.strictEqual(F.pct(F.hitRate(rows)), "43%");
  const table = F.breakdown(rows);
  const row = (label) => table.find((r) => r["조건"].startsWith(label));
  assert.deepStrictEqual([row("전체")["기록"], row("바람 센 날")["추웠다"], row("바람 약한 날")["적중률"]], [7, 3, "75%"]);
  assert.strictEqual(row("비 예보")["기록"], 1);
  assert.strictEqual(row("더운 날")["더웠다"], 1);
  assert.ok(F.insights(rows).some((t) => t.includes("바람 센 날")));
  assert.deepStrictEqual(F.insights([]), []);
});

test("CSV 내보내기: 쉼표·따옴표가 든 메모도 안전하게", () => {
  const csv = F.toCsv([rec("2026-11-01", "추웠다", { note: '저녁, "바람" 셈' })]);
  const lines = csv.trim().split("\r\n");
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0].split(",").length, F.csvColumns().length);
  assert.ok(lines[0].startsWith("date,slot,eval_time,verdict,"));
  assert.ok(lines[1].startsWith("2026-11-01,하루,,추웠다,-1,true,출근,14,13,50,2,0,"));
  assert.ok(lines[1].includes('"저녁, ""바람"" 셈"'));
});

test("오래된 스냅샷은 2주 뒤에 지운다", () => {
  const kept = F.pruneSnapshots({ "2026-10-01": {}, "2026-11-10": {}, "2026-11-16": {} }, "2026-11-16");
  assert.deepStrictEqual(Object.keys(kept), ["2026-11-10", "2026-11-16"]);
});

// ---------------------------------------------------------------- 구글 드라이브 이름표
const DM = WS.core.drive;
const shirt = { id: "ab12cd34ef56", filename: "image.png", filepath: "wardrobe_images/ab12cd34ef56.png", added_at: "2026-11-17T21:43:00",
  color: "#1e2850", type: "니트", type_score: 0.8312, thickness: "두꺼움", thickness_score: 0.7, category: "상의",
  type_top3: [{ label: "니트", score: 0.83 }], thickness_top3: [], purchase_note: "무신사 · 울 크루넥 니트" };

test("드라이브 파일 이름·설명", () => {
  assert.strictEqual(DM.driveFileName(shirt), "2026-11-17_니트_두꺼움_ab12cd34ef56.png");
  assert.strictEqual(DM.driveFileName({ ...shirt, type: "트렌치 코트/롱", filepath: "x/a.jpeg" }), "2026-11-17_트렌치-코트-롱_두꺼움_ab12cd34ef56.jpg");
  assert.ok(DM.driveDescription(shirt).includes("구매 메모: 무신사 · 울 크루넥 니트"));
});

test("숨은 꼬리표는 하나당 124바이트를 넘지 않고, 한글이 중간에 깨지지 않는다", () => {
  const long = { ...shirt, purchase_note: "무신사 ".repeat(40) };
  const p = DM.buildAppProperties(long);
  for (const [k, v] of Object.entries(p)) assert.ok(DM.utf8Bytes(k) + DM.utf8Bytes(v) <= 124, k);
  assert.ok(!p.note.includes("�") && p.note.startsWith("무신사"));
  assert.ok(Object.keys(p).length <= 30);
  assert.strictEqual(DM.truncateBytes("가나다", 7), "가나");
  assert.deepStrictEqual([p.app, p.ws_id, p.type, p.thick, p.ext, p.tscore], ["weather_style_web", "ab12cd34ef56", "니트", "두꺼움", "png", "0.831"]);
});

test("드라이브 파일 → 옷 정보로 되돌리기 (다른 PC에서 불러오기)", () => {
  const file = { id: "F1", name: DM.driveFileName(shirt), webViewLink: "https://drive.google.com/file/d/F1/view", appProperties: DM.buildAppProperties(shirt) };
  const it = DM.itemFromDriveFile(file, { account: "me@gmail.com" });
  assert.deepStrictEqual([it.id, it.type, it.thickness, it.category, it.color, it.added_at, it.purchase_note, it.filepath],
    ["ab12cd34ef56", "니트", "두꺼움", "상의", "#1e2850", "2026-11-17T21:43:00", "무신사 · 울 크루넥 니트", "wardrobe_images/ab12cd34ef56.png"]);
  assert.strictEqual(it.type_score, 0.831);
  assert.deepStrictEqual(it.drive, { file_id: "F1", link: "https://drive.google.com/file/d/F1/view", account: "me@gmail.com" });
  assert.strictEqual(DM.itemFromDriveFile({ id: "X", name: "다른파일.jpg", appProperties: {} }), null);
});

test("옷장과 드라이브 비교: 올린 옷 / 안 올린 옷 / 드라이브에만 있는 옷", () => {
  const a = { id: "a" }, b = { id: "b" };
  const files = [{ id: "1", appProperties: { ws_id: "a" } }, { id: "2", appProperties: { ws_id: "c" } }, { id: "3", appProperties: {} }];
  const r = DM.reconcile([a, b], files);
  assert.deepStrictEqual([[...r.remote.keys()], r.pending.map((x) => x.id), r.restorable.map((f) => f.id)], [["a", "c"], ["b"], ["2"]]);
});

test("multipart 업로드 본문: 파일 정보(JSON)와 사진이 경계로 나뉜다", async () => {
  const img = new Blob([new Uint8Array([0xff, 0xd8, 0x00, 0x01, 0xff, 0xd9])], { type: "image/jpeg" });
  const meta = DM.uploadMetadata({ ...shirt, filepath: "wardrobe_images/x.jpg" }, "FOLDER", "image/jpeg");
  const { body, contentType } = DM.multipartBody(meta, img, "BOUND");
  assert.strictEqual(contentType, "multipart/related; boundary=BOUND");
  const bytes = new Uint8Array(await body.arrayBuffer());
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.startsWith("--BOUND\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"));
  assert.ok(text.endsWith("\r\n--BOUND--"));
  const jsonPart = Buffer.from(bytes).toString("utf8").split("\r\n\r\n")[1].split("\r\n--BOUND")[0];
  assert.deepStrictEqual(JSON.parse(jsonPart).parents, ["FOLDER"]);
  const i = text.indexOf("Content-Type: image/jpeg\r\n\r\n") + "Content-Type: image/jpeg\r\n\r\n".length;
  assert.deepStrictEqual([...bytes.slice(i, i + 6)], [0xff, 0xd8, 0x00, 0x01, 0xff, 0xd9]);
});

test("구글 로그인을 쓸 수 있는 주소 · 클라이언트 ID 모양", () => {
  assert.strictEqual(DM.originAllowed({ protocol: "file:", hostname: "" }), false);
  assert.strictEqual(DM.originAllowed({ protocol: "http:", hostname: "localhost" }), true);
  assert.strictEqual(DM.originAllowed({ protocol: "http:", hostname: "192.168.0.5" }), false);
  assert.strictEqual(DM.originAllowed({ protocol: "https:", hostname: "me.github.io" }), true);
  assert.strictEqual(DM.looksLikeClientId("1234567890-abcdef123.apps.googleusercontent.com"), true);
  assert.strictEqual(DM.looksLikeClientId("AIzaSyA-api-key"), false);
});

// ---------------------------------------------------------------- 아침·점심·저녁 기록
test("시간대: 지금 시각 → 아침/점심/저녁", () => {
  const at = (hh, mm) => F.slotForTime(new Date(2026, 10, 20, hh, mm));
  assert.deepStrictEqual([at(7, 40), at(9, 59), at(10, 0), at(12, 15), at(14, 59), at(15, 0), at(17, 15), at(23, 30), at(1, 0), at(4, 0)],
    ["아침", "아침", "점심", "점심", "점심", "저녁", "저녁", "저녁", "저녁", "아침"]);
  assert.strictEqual(F.slotLabel("점심"), "☀️ 점심 12:15");
  assert.strictEqual(F.slotDate("2026-11-20", "아침").getHours(), 7);
});

test("하루 세 칸: 같은 날 다른 시간대는 따로, 같은 시간대는 바뀜", () => {
  let rows = [];
  rows = F.upsertRecord(rows, rec("2026-11-20", "추웠다", { slot: "저녁" }));
  rows = F.upsertRecord(rows, rec("2026-11-20", "딱 좋았다", { slot: "아침" }));
  rows = F.upsertRecord(rows, rec("2026-11-20", "더웠다", { slot: "점심" }));
  rows = F.upsertRecord(rows, rec("2026-11-19", "딱 좋았다"));                 // 예전 기록 (시간대 없음)
  rows = F.upsertRecord(rows, rec("2026-11-20", "딱 좋았다", { slot: "저녁" }));
  assert.deepStrictEqual(rows.map((r) => `${r.date} ${F.slotOf(r)} ${r.verdict}`),
    ["2026-11-19 하루 딱 좋았다", "2026-11-20 아침 딱 좋았다", "2026-11-20 점심 더웠다", "2026-11-20 저녁 딱 좋았다"]);
  const day = F.dayRecords(rows, "2026-11-20");
  assert.deepStrictEqual([day["아침"].verdict, day["점심"].verdict, day["저녁"].verdict, day["하루"]], ["딱 좋았다", "더웠다", "딱 좋았다", null]);
});

test("기록 한 줄: 입은 옷·추천 기온은 아침 스냅샷, 날씨는 평가한 시각", () => {
  const snap = F.makeSnapshot({ date: "2026-11-20", time: "2026-11-20T07:38:00", occasion: "출근",
    current: { temp: 3.2, feelsLike: 0.5, humidity: 60, wind: 2, weather: "☀️ 맑음" }, rainProb: 10, offset: 0,
    outfit: { "상의": item("t1", "니트", "두꺼움"), "하의": null, "겉옷": item("o1", "코트", "두꺼움"), "신발": null } });
  const r = F.makeRecord(snap, "더웠다", { slot: "점심",
    weather: { temp: 13.4, feelsLike: 12.1, humidity: 40, wind: 3.5, weather: "☀️ 맑음", time: "2026-11-20T12:15", source: "시간별 날씨" } });
  assert.deepStrictEqual([r.slot, r.temp, r.feels_like, r.wind, r.rec_temp, r.used_temp, r.eval_time, r.weather_source, r.top_type],
    ["점심", 13.4, 12.1, 3.5, 3.2, 3.2, "2026-11-20T12:15", "시간별 날씨", "니트"]);
  assert.throws(() => F.makeRecord(snap, "딱 좋았다", { slot: "새벽" }));
});

test("시간별 날씨에서 그 시각 값 찾기 (분은 앞뒤 시각 사이 보간)", () => {
  const hourly = { time: ["2026-11-20T07:00", "2026-11-20T08:00", "2026-11-20T12:00", "2026-11-20T13:00"],
    temperature_2m: [2, 5, 12, 14], apparent_temperature: [0, 3, 11, 13], relative_humidity_2m: [70, 60, 40, 38],
    wind_speed_10m: [1, 3, 4, 4], weather_code: [0, 1, 2, 3] };
  const m = F.weatherAtTime(hourly, new Date(2026, 10, 20, 7, 40));
  assert.deepStrictEqual([m.temp, m.feelsLike, m.wind, m.weatherCode, m.time], [4, 2, 2.3, 1, "2026-11-20T07:40"]);
  const l = F.weatherAtTime(hourly, new Date(2026, 10, 20, 12, 15));
  assert.deepStrictEqual([l.temp, l.humidity, l.weatherCode], [12.5, 39.5, 2]);
  assert.strictEqual(F.weatherAtTime(hourly, new Date(2026, 10, 21, 7, 40)), null);
  assert.strictEqual(F.weatherAtTime(null, new Date()), null);
});

test("시간대별 적중률과 일교차 경고", () => {
  const rows = [];
  for (let d = 1; d <= 4; d++) {
    const day = `2026-11-0${d}`;
    rows.push(rec(day, "추웠다", { slot: "아침", temp: 3 }), rec(day, "더웠다", { slot: "점심", temp: 15 }), rec(day, "딱 좋았다", { slot: "저녁", temp: 9 }));
  }
  const table = F.breakdown(rows);
  const row = (label) => table.find((r) => r["조건"].startsWith(label));
  assert.deepStrictEqual([row("시간대: 🌅 아침")["추웠다"], row("시간대: ☀️ 점심")["더웠다"], row("시간대: 🌆 저녁")["적중률"]], [4, 4, "100%"]);
  assert.ok(F.insights(rows).some((t) => t.includes("일교차")));
  assert.strictEqual(F.personalOffset(rows), 0);   // 아침 -2 · 점심 +2 · 저녁 0 이 섞이면 평균은 0 근처 → 보정만으로는 못 고침
  const csv = F.toCsv(rows).trim().split("\r\n");
  assert.ok(csv[1].startsWith("2026-11-01,아침,"));
});

// ---------------------------------------------------------------- 지난 날 기록 입력 · 빈 날씨 채우기
test("날짜 차이 · 날씨 빈 기록 · 옷 정보 유무", () => {
  assert.strictEqual(F.daysBetween("2026-11-20", "2026-11-23"), 3);
  assert.strictEqual(F.daysBetween("2026-10-31", "2026-11-01"), 1);
  const rows = [rec("2026-11-20", "딱 좋았다", { slot: "아침", temp: null }), rec("2026-11-20", "추웠다", { slot: "점심", temp: 9 }),
    rec("2026-11-19", "딱 좋았다", { temp: null })];          // 시간대 없는 예전 기록은 채울 시각을 모름
  assert.deepStrictEqual(F.missingWeather(rows).map((r) => r.slot), ["아침"]);
  assert.strictEqual(F.hasOutfit(rows[0]), false);
  assert.strictEqual(F.hasOutfit({ ...rows[0], top_type: "니트" }), true);
});

test("기록에서 그날 입은 옷만 다시 꺼내 다른 시간대 기록 만들기", () => {
  const r = { ...rec("2026-11-20", "추웠다", { slot: "아침", temp: 3, rec_temp: 4, offset_applied: -1 }),
    top_id: "t1", top_type: "니트", top_thickness: "두꺼움", outer_id: "o1", outer_type: "코트", outer_thickness: "두꺼움" };
  const snap = F.snapshotFromRecord(r);
  assert.deepStrictEqual([snap.top_type, snap.outer_id, snap.bottom_type, snap.temp, snap.rec_temp, snap.offset_applied], ["니트", "o1", "", null, 4, -1]);
  const lunch = F.makeRecord(snap, "더웠다", { slot: "점심", weather: { temp: 14, feelsLike: 13, humidity: 40, wind: 2, time: "2026-11-20T12:15" } });
  assert.deepStrictEqual([lunch.slot, lunch.temp, lunch.rec_temp, lunch.top_type, lunch.verdict], ["점심", 14, 4, "니트", "더웠다"]);
});

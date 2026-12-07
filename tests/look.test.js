// v4.9 — 👀 "이 옷 어때?" 사진을 AI가 보고 답한 것(JSON) 검사 · 판정 반영 테스트
// 실행:  node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const J = WS.core.judge;
let n = 0;
const item = (type, thickness, color, extra = {}) => ({ id: `w${++n}`, type, thickness, color, type_score: 0.9, category: WS.core.weather.categoryOf(type), ...extra });

test("AI 답 읽기: 정해진 값만 쓰고 모르는 값은 버림", () => {
  const look = J.parseLook('좋아요! {"종류":"셔츠","두께":"중간","색":"네이비","소재":"면 옥스퍼드","핏":"레귤러","디자인":"스트라이프 패턴","격식":4,"계절":["봄","가을","한여름"],"장점":"단정해요","아쉬운점":"구김","한줄평":"슬랙스와"}');
  assert.strictEqual(look.type, "셔츠");
  assert.strictEqual(look.colorKey, "navy");
  assert.strictEqual(look.design, "스트라이프");
  assert.strictEqual(look.formality, 4);
  assert.deepStrictEqual(look.seasons, ["봄", "가을"]);
  const odd = J.parseLook('{"종류":"점퍼","두께":"아주 두꺼움","색":"민트","소재":"나일론","격식":9}');
  assert.strictEqual(odd.type, null);
  assert.strictEqual(odd.thickness, null);
  assert.strictEqual(odd.colorKey, null);
  assert.strictEqual(odd.formality, null);
  assert.throws(() => J.parseLook("모르겠어요"));
});

test("프롬프트에 앱의 옷 종류·색 이름이 들어감", () => {
  const p = J.lookPrompt();
  for (const t of ["셔츠", "패딩", "로퍼"]) assert.ok(p.includes(t));
  assert.ok(p.includes("네이비") && !p.includes("기본색"));
});

test("판정 반영: 단정한 무지 셔츠는 점수가 오르고, 캐주얼한 셔츠는 내려감", () => {
  const items = [item("니트", "중간", "#1e1e1e"), item("슬랙스", "중간", "#3d4045"), item("청바지", "중간", "#2c3e66"), item("코트", "두꺼움", "#9a9a9a"), item("구두", "중간", "#1e1e1e"), item("운동화", "중간", "#f5f5f2")];
  const cand = { type: "셔츠", thickness: "중간", color: "#f5f5f2" };
  const opts = { occasions: ["데일리", "출근"] };
  const base = J.judge(cand, items, opts);
  const neat = J.judge(cand, items, { ...opts, look: { formality: 4, design: "무지", fit: "레귤러", material: "면", seasons: [] } });
  const loud = J.judge(cand, items, { ...opts, look: { formality: 1, design: "그래픽", fit: "오버핏", material: "폴리", seasons: [] } });
  assert.ok(neat.score > base.score, `${neat.score} > ${base.score}`);
  assert.ok(loud.score < neat.score);
  assert.ok(neat.reasons.some((r) => r.startsWith("👀") && r.includes("단정")));
  assert.ok(loud.reasons.some((r) => r.includes("캐주얼한 디자인")));
  assert.ok(Math.abs(neat.lookDelta) <= 1 && Math.abs(loud.lookDelta) <= 1);
  assert.ok(neat.reasons.some((r) => r.includes("소재(면)")));
});

// v4.9 — 옷 색 이름·대표색 테스트 (옷장 47벌에서 틀리게 잡히던 색)
// 실행:  node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const WS = require("./load.js");

const name = (hex) => WS.core.colors.hexToColorName(hex);

test("예전에 네이비로 잡히던 검정·차콜·다크그린", () => {
  assert.strictEqual(name("#212121"), "black");
  assert.strictEqual(name("#1d1b1e"), "black");     // 보랏빛이 살짝 도는 검정 면바지
  assert.strictEqual(name("#363636"), "black");     // 검정 자켓 (예전: 네이비)
  assert.strictEqual(name("#4b4c50"), "gray");      // 차콜 면바지
  assert.strictEqual(name("#313c3f"), "green");     // 다크그린 맨투맨 (예전: 네이비)
  assert.strictEqual(name("#21242d"), "navy");      // 진짜 네이비 면바지는 그대로
});

test("예전에 화이트로 잡히던 옅은 색", () => {
  assert.strictEqual(name("#b7e0da"), "green");     // 민트 반팔티
  assert.strictEqual(name("#e2c6e1"), "pink");      // 라벤더 반팔티
  assert.strictEqual(name("#ccdac4"), "green");     // 연두 셔츠
  assert.strictEqual(name("#bed2e9"), "light blue"); // 하늘색 셔츠
  assert.strictEqual(name("#d3ccba"), "beige");     // 베이지 맨투맨
  assert.strictEqual(name("#f5f5f2"), "white");
});

test("갈색·카멜·올리브·청바지", () => {
  assert.strictEqual(name("#4d352b"), "brown");
  assert.strictEqual(name("#33251f"), "brown");     // 진갈색 운동화
  assert.strictEqual(name("#54583b"), "olive");     // 야상
  assert.strictEqual(name("#a18a66"), "beige");     // 카멜 코트
  assert.strictEqual(name("#263a4e"), "navy");      // 진청
  assert.strictEqual(name("#135e98"), "blue");      // 파란 운동화
});

test("앱의 색 견본은 같은 이름으로 돌아옴 (직접 고친 색이 바뀌지 않게)", () => {
  const C = WS.constants;
  for (const [en, ko] of Object.entries(C.COLOR_NAME_KO)) {
    if (en === "neutral") continue;
    assert.strictEqual(name(C.SWATCH_HEX[ko]), en, ko);
  }
});

test("대표색: 흰 배경의 옷 사진에서 배경을 빼고 옷 색을 고름", () => {
  const V = WS.core.visual;
  const w = 60, h = 60, data = new Uint8ClampedArray(w * h * 4);
  const fill = (x0, y0, x1, y1, rgb) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; data.set([...rgb, 255], i); }
  };
  fill(0, 0, w, h, [250, 250, 250]);              // 흰 배경
  fill(15, 10, 45, 50, [180, 225, 215]);          // 민트 티
  fill(18, 12, 30, 22, [230, 235, 233]);          // 작은 하이라이트
  assert.strictEqual(name(V.garmentColor(data, w, h)), "green");
  fill(15, 10, 45, 50, [250, 250, 250]);          // 흰 티 (배경과 같은 색) + 검은 로고만
  fill(25, 25, 35, 30, [30, 30, 30]);
  assert.strictEqual(name(V.garmentColor(data, w, h)), "white");
});

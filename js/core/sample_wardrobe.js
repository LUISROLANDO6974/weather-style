/* =====================================================================
 * core/sample_wardrobe.js — 🧪 체험용 샘플 옷장 (순수 데이터 — node 로 테스트)
 *
 *   처음 온 사람(교수님·친구·다른 기기)은 옷장이 비어 있어 코디·스타일리스트·진단을 하나도 못 봅니다.
 *   그래서 사진 없이 '색 견본'으로 보이는 기본 옷 18벌을 넣어 바로 둘러볼 수 있게 합니다.
 *   - 사계절이 다 나오게 (반팔·반바지부터 패딩·부츠까지), 무채색 + 기본색 위주
 *   - id 가 "sample-" 로 시작 → 언제든 한 번에 지움 (내 옷과 섞여도 내 옷은 그대로)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const W = () => WS.core.weather;

  const PREFIX = "sample-";
  // [종류, 두께, 색, 이름]
  const ROWS = [
    ["반팔티", "얇음", "#f5f5f2", "화이트 반팔티"], ["반팔티", "얇음", "#1e1e1e", "블랙 반팔티"],
    ["셔츠", "얇음", "#a9c8e8", "스카이블루 셔츠"], ["긴팔티", "중간", "#7f7f83", "그레이 긴팔티"],
    ["맨투맨", "두꺼움", "#2f3a56", "네이비 맨투맨"], ["니트", "두꺼움", "#d8c8a8", "베이지 니트"],
    ["반바지", "얇음", "#6e6e3c", "올리브 반바지"], ["면바지", "중간", "#cfc0a0", "베이지 면바지"],
    ["청바지", "중간", "#2e4055", "네이비 청바지"], ["슬랙스", "중간", "#262626", "블랙 슬랙스"],
    ["가디건", "얇음", "#8a8a8e", "그레이 가디건"], ["자켓", "중간", "#2f3a56", "네이비 자켓"],
    ["코트", "두꺼움", "#7a5a40", "브라운 코트"], ["패딩", "두꺼움", "#1e1e1e", "블랙 패딩"],
    ["운동화", "얇음", "#f5f5f5", "화이트 운동화"], ["로퍼", "중간", "#1e1e1e", "블랙 로퍼"],
    ["부츠", "두꺼움", "#6a4a32", "브라운 부츠"], ["샌들", "얇음", "#222222", "블랙 샌들"],
  ];

  function build(now = "2026-01-01T00:00:00") {
    return ROWS.map(([type, thickness, color, name], i) => ({
      id: `${PREFIX}${String(i + 1).padStart(2, "0")}`, filename: `${name} (샘플)`, filepath: "", added_at: now,
      color, type, type_score: 1, thickness, thickness_score: 1, category: W().categoryOf(type), sample: true,
      purchase_note: "체험용 샘플",
    }));
  }
  const isSample = (it) => Boolean(it && (it.sample || String(it.id || "").startsWith(PREFIX)));
  const count = (items) => (items || []).filter(isSample).length;

  WS.core.sample = { PREFIX, ROWS, build, isSample, count };
})();

// 내 실제 착용 기록으로 검증 — 발표·보고서용 숫자를 다시 만들 때
// 실행:  node validation/run_real_check.js  [기록.json]  [옷장 백업.json]
//   기록.json   : 기본값 validation/phone_records_2026-11.json (드라이브 phone_records 를 모은 것)
//   옷장 백업   : 앱의 '💾 옷장 백업'으로 내려받은 wardrobe_backup_….json (사진 포함 파일도 됨)
const fs = require("fs"), path = require("path");
const WS = require(path.join(__dirname, "..", "tests", "load.js"));
const recPath = process.argv[2] || path.join(__dirname, "phone_records_2026-11.json");
const wbPath = process.argv[3];
if (!wbPath) { console.log("사용법: node validation/run_real_check.js [기록.json] 옷장백업.json"); process.exit(1); }
const data = JSON.parse(fs.readFileSync(recPath, "utf8"));
const wb = JSON.parse(fs.readFileSync(wbPath, "utf8"));
const wardrobe = Array.isArray(wb) ? wb : wb.items;
const V = WS.core.validation, K = WS.core.comfort;
const pct = (v) => (v == null ? "-" : `${Math.round(v * 100)}%`);
const r = V.realCheck(data, wardrobe);
for (const [k, x] of Object.entries(r)) {
  console.log(`\n=== 겉옷 가정: ${k === "on" ? "하루 종일 입음" : "기본 규칙대로 입기·앞 열기·벗기"} · 학습 칸 ${x.model.n}`);
  console.log(`배운 체감: ${K.deltaText(x.model.delta)} · 시간대 ${JSON.stringify(x.model.slot)}`);
  for (const [name, t] of [["날짜순", x.chrono], ["하루 빼고", x.lodo]]) {
    console.log(`${name} (${t.n}칸)`);
    for (const m of ["base", "old", "new"]) console.log(`  ${{ base: "기본 규칙", old: "기존 ℃ 보정", new: "새 모델" }[m].padEnd(8)} 맞힘 ${pct(t[m].acc)} · 실제 평가 확률 ${pct(t[m].avgProb)} · 로그 손실 ${t[m].logLoss == null ? "-" : t[m].logLoss.toFixed(2)}`);
  }
  console.log(`그날 다시 골랐다면: 방향 맞음 ${pct(x.cf.okRate)} (추웠다 ${pct(x.cf.cold.ok)} · 딱 좋았다 ${pct(x.cf.good.ok)} · 더웠다 ${pct(x.cf.hot.ok)})`);
  for (const e of x.items.filter((e) => e.flag || e.sameAs)) console.log(`  옷: ${e.type}(${e.thickness}) ${e.flag || `→ ${e.sameAs}와 늘 같이 입음`} · 추웠다 ${pct(e.cold)} vs 다른 ${e.role} ${pct(e.coldOthers)}`);
}

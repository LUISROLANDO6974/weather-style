/* =====================================================================
 * core/weather_logic.js — 기온·옷 두께 판단, 예보 정리, 일반 조언
 *   (파이썬 버전 core/temperature.py + core/advice.py + core/forecast.py + core/clothing.py + core/geo.py)
 *
 * core/ 의 파일은 화면(DOM)·인터넷에 의존하지 않는 순수 계산이라 node 로 단독 테스트할 수 있습니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  WS.core = WS.core || {};

  const THIN = "얇음", MEDIUM = "중간", THICK = "두꺼움";
  const THICKNESS_ORDER = [THIN, MEDIUM, THICK];

  const isMissing = (v) => v === null || v === undefined || (typeof v === "number" && Number.isNaN(v));
  const fmt0 = (v) => { const r = Math.round(Number(v)); return String(r === 0 ? 0 : r); };   // '-0' 대신 '0'
  const fmt1 = (v) => Number(v).toFixed(1);

  // -------------------------------------------------------------------
  // 기온 → 두께 (core/temperature.py)
  // -------------------------------------------------------------------
  /** 예보의 최저/최고기온 일부가 비었을 때 그 달의 평년값으로 추정. → [최저, 최고, 평균, 추정여부] */
  function estimateMissingTemps(tMin, tMax, month) {
    const [normalMin, normalMax, normalRange] = C.KOREAN_MONTHLY_TEMPS[month] || [10, 20, 10];
    const hasMin = !isMissing(tMin), hasMax = !isMissing(tMax);
    if (hasMin && hasMax) return [Number(tMin), Number(tMax), (Number(tMin) + Number(tMax)) / 2, false];
    if (hasMin) return [Number(tMin), Number(tMin) + normalRange, Number(tMin) + normalRange / 2, true];
    if (hasMax) return [Number(tMax) - normalRange, Number(tMax), Number(tMax) - normalRange / 2, true];
    return [normalMin, normalMax, (normalMin + normalMax) / 2, true];
  }

  /** 기온과 옷 역할에 맞는 두께. 겉옷이 필요 없는 더운 날에는 겉옷에 대해 null. */
  function thicknessForTemp(temp, role) {
    if (role === "겉옷") {
      if (temp >= 23) return null;
      if (temp >= 17) return THIN;
      if (temp >= 9) return MEDIUM;
      return THICK;
    }
    if (role === "신발") {             // 신발은 thickness 를 계절감으로 재사용 (얇음=통풍형 …)
      if (temp >= 25) return THIN;
      if (temp >= 10) return MEDIUM;
      return THICK;
    }
    if (temp >= 23) return THIN;        // 상의·하의·원피스 공통
    if (temp >= 12) return MEDIUM;
    return THICK;
  }

  /** 두 두께가 한 단계 차이인지 (얇음↔중간, 중간↔두꺼움) */
  function isAdjacentThickness(a, b) {
    const ia = THICKNESS_ORDER.indexOf(a), ib = THICKNESS_ORDER.indexOf(b);
    return ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1;
  }

  const dressFitsTemp = (thickness, temp) => thickness === thicknessForTemp(temp, "원피스");

  /** 기온대를 영어 계절 이름으로 (AI 이미지 프롬프트용) */
  function seasonForTemp(temp) {
    return { [THIN]: "summer", [MEDIUM]: "spring or autumn", [THICK]: "winter" }[thicknessForTemp(temp, "상의")];
  }

  // -------------------------------------------------------------------
  // 옷 종류 보조 함수 (core/clothing.py)
  // -------------------------------------------------------------------
  const categoryOf = (type) => C.TYPE_TO_CATEGORY[type] || "기타";
  const isShoeType = (type) => C.TYPE_TO_CATEGORY[type] === "신발";
  const shoeSeasonText = (thickness) => C.SHOE_SEASON_LABEL[thickness] || thickness;
  const thicknessOptionText = (thickness, isShoe) => (isShoe ? `${thickness} (${shoeSeasonText(thickness)})` : thickness);

  // -------------------------------------------------------------------
  // 일반 조언·날씨 경고 (core/advice.py)
  // -------------------------------------------------------------------
  function weatherExtras(temp, rainProb = 0, wind = 0) {
    const extras = [];
    if (rainProb && rainProb >= 30) extras.push(`☔ 우산 추천: 강수확률 ${fmt0(rainProb)}%`);
    if (wind && wind >= 7) extras.push(`💨 바람막이 추천: 풍속 ${fmt1(wind)} m/s`);
    if (temp <= 0) extras.push("🧣 목도리·장갑 필수");
    else if (temp <= 5) extras.push("🧤 목도리 추천");
    return extras;
  }

  const TEXT_GUIDE = [
    [28, { "상의": "민소매·반팔", "하의": "반바지", "겉옷": "불필요" }],
    [23, { "상의": "반팔·얇은 셔츠", "하의": "반바지·면바지", "겉옷": "불필요" }],
    [20, { "상의": "긴팔·블라우스", "하의": "면바지", "겉옷": "얇은 가디건" }],
    [17, { "상의": "맨투맨·얇은 니트", "하의": "면바지·청바지", "겉옷": "가디건·후드" }],
    [12, { "상의": "니트·맨투맨", "하의": "청바지", "겉옷": "자켓·트렌치코트" }],
    [9, { "상의": "니트·기모 맨투맨", "하의": "청바지", "겉옷": "야상·트렌치" }],
    [5, { "상의": "두꺼운 니트·히트텍", "하의": "기모바지", "겉옷": "코트·가죽자켓" }],
  ];
  const TEXT_GUIDE_COLDEST = { "상의": "히트텍·기모", "하의": "기모바지", "겉옷": "패딩·두꺼운 코트" };

  /** 옷장이 비었을 때의 기온별 일반 코디 문구 → [옷 dict, 안내 목록] */
  function recommendClothingText(temp, rainProb = 0, wind = 0) {
    let outfit = TEXT_GUIDE_COLDEST;
    for (const [minTemp, guide] of TEXT_GUIDE) {
      if (temp >= minTemp) { outfit = guide; break; }
    }
    return [{ ...outfit }, weatherExtras(temp, rainProb, wind)];
  }

  // -------------------------------------------------------------------
  // 예보 표 → 날짜별 코디 입력값 (core/forecast.py)
  //   rows: [{날짜, 요일, 최저기온, 최고기온, 날씨, 강수확률, 강수량}]
  // -------------------------------------------------------------------
  function buildForecastDays(rows, month) {
    return rows.map((r) => {
      const [tMin, tMax, avg, estimated] = estimateMissingTemps(r["최저기온"], r["최고기온"], month);
      const rp = isMissing(r["강수확률"]) ? 0 : Number(r["강수확률"]);
      let tempLabel = `${fmt0(tMin)}~${fmt0(tMax)}°C`;
      if (estimated) tempLabel += " (일부 추정)";
      return {
        title: `${r["날짜"]}(${r["요일"]}) / ${r["날씨"] || "-"} / ${tempLabel} / 강수 ${fmt0(rp)}%`,
        avgTemp: avg,
        tMin, tMax,
        rainProb: rp,
        note: estimated ? `ℹ️ 예보 데이터에 일부 기온이 비어있어, ${month}월 평년값을 참고해 추정했어요.` : null,
      };
    });
  }

  // -------------------------------------------------------------------
  // 지역 이름 → 위도·경도 (core/geo.py)
  // -------------------------------------------------------------------
  const koSort = (a, b) => a.localeCompare(b, "ko");
  const sidoOptions = () => [...new Set(C.REGIONS_DATA.map((r) => r[0]))].sort(koSort);
  const sigunguOptions = (sido) => C.REGIONS_DATA.filter((r) => r[0] === sido).map((r) => r[1]).sort(koSort);

  function getRegionInfo(sido, sigungu) {
    const row = C.REGIONS_DATA.find((r) => r[0] === sido && r[1] === sigungu);
    if (!row) throw new Error(`지역 미등록: ${sido} ${sigungu}`);
    return { sido: row[0], sigungu: row[1], lat: row[2], lon: row[3] };
  }

  /** 위도·경도에서 가장 가까운 등록 지역 (📍 내 위치로) — 대략 거리(km)도 함께 */
  function nearestRegion(lat, lon) {
    const rad = (d) => (d * Math.PI) / 180;
    let best = null;
    for (const [sido, sigungu, la, lo] of C.REGIONS_DATA) {
      const dLat = rad(la - lat), dLon = rad(lo - lon);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(la)) * Math.sin(dLon / 2) ** 2;
      const km = 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
      if (!best || km < best.km) best = { sido, sigungu, lat: la, lon: lo, km: Math.round(km * 10) / 10 };
    }
    return best;
  }

  WS.core.weather = {
    nearestRegion,
    THIN, MEDIUM, THICK, THICKNESS_ORDER, isMissing,
    estimateMissingTemps, thicknessForTemp, isAdjacentThickness, dressFitsTemp, seasonForTemp,
    categoryOf, isShoeType, shoeSeasonText, thicknessOptionText,
    weatherExtras, recommendClothingText, buildForecastDays,
    sidoOptions, sigunguOptions, getRegionInfo,
  };
})();

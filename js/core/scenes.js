/* =====================================================================
 * core/scenes.js — 세부 상황(TPO) 규칙 (v4.9)
 *
 *   기본 상황 4개(데일리·출근·캠퍼스·데이트) 위에 '결혼식 하객', '면접', '조문', '등산' 같은
 *   구체적인 자리를 얹습니다. 인터넷 AI 없이 규칙으로 바로 계산하므로 답이 빠르고 지어낸 옷이 없습니다.
 *
 *   장면 하나 = { base: 기본 상황, types: 옷 종류 가산점, colors: 색 규칙, tips: 입는 요령 }
 *     · types  : 기본 상황 가산점에 '더해서' 씀 (예: 하객 = 출근 + 패딩 감점 더 크게)
 *     · colors : { colors:[색 이름], roles?:[역할], types?:[종류], score } — 옷 색이 맞으면 score 만큼
 *       (코디는 '딱 좋을 확률 × 30'을 먼저 보므로, 조문처럼 색이 꼭 지켜야 하는 자리는 점수를 크게)
 *   ☔ 비 오는 날은 장면이 아니라 '날씨 조건'이라 어느 장면과도 함께 씁니다 (말에 '비'가 있거나 강수확률 60% 이상).
 *
 * 화면·인터넷을 쓰지 않아 node 로 테스트합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  WS.core = WS.core || {};
  const C = WS.constants;

  const BRIGHT = ["red", "pink", "orange", "yellow", "purple", "green", "light blue"];
  const FORMAL_SHOES = { "구두": 2, "로퍼": 1.5 };

  const SCENES = [
    {
      key: "하객", emoji: "💍", label: "결혼식 하객", base: "출근",
      words: /(결혼식|하객|웨딩|청첩|예식)/,
      types: { "자켓": 2, "코트": 1.5, "트렌치코트": 1, "슬랙스": 1.5, "셔츠": 1, "니트": 1, ...FORMAL_SHOES,
        "청바지": -2, "운동화": -2, "패딩": -2.5, "야상": -2.5, "후드티": -3, "맨투맨": -2, "반팔티": -2, "반바지": -4, "샌들": -3, "슬리퍼": -5 },
      colors: [{ colors: ["white"], roles: ["상의", "원피스", "겉옷"], types: ["블라우스", "니트", "원피스", "코트", "자켓", "긴팔티", "반팔티"], score: -4, note: "흰색 상의·원피스는 신부 색이라 피했어요" }],
      tips: ["흰색·아이보리 원피스나 상의는 신부 색이라 피해요 (흰 셔츠 + 자켓은 괜찮아요)", "겨울엔 패딩보다 코트가 예식장에 어울려요", "예식장 안은 따뜻하니 겉옷은 벗기 쉬운 걸로"],
    },
    {
      key: "면접", emoji: "🤝", label: "면접", base: "출근",
      words: /(면접|인터뷰|입사\s*시험|채용)/,
      types: { "자켓": 3, "셔츠": 2.5, "슬랙스": 2.5, "구두": 2.5, "로퍼": 1.5, "코트": 1, "블라우스": 2,
        "청바지": -3, "운동화": -2.5, "패딩": -2, "야상": -3, "맨투맨": -3, "후드티": -4, "반팔티": -3, "가죽자켓": -2, "반바지": -5, "슬리퍼": -5, "샌들": -4 },
      colors: [
        { colors: ["navy", "gray", "black"], roles: ["하의", "겉옷"], score: 1, note: "하의·겉옷은 네이비·그레이·블랙 같은 차분한 색으로" },
        { colors: ["white", "light blue"], roles: ["상의"], score: 1 },
        { colors: ["red", "pink", "orange", "yellow", "purple"], score: -3, note: "튀는 색은 피했어요" },
      ],
      tips: ["상·하의는 네이비·차콜·그레이, 셔츠는 흰색·하늘색이 무난해요", "겉옷은 대기실에서 벗어 들 수 있는 걸로", "구두는 전날 닦아 두기"],
    },
    {
      key: "조문", emoji: "🕯️", label: "조문 (장례식장)", base: "출근",
      words: /(장례|조문|빈소|문상|조의)/,
      types: { "자켓": 2, "코트": 2, "셔츠": 1.5, "슬랙스": 2, "니트": 0.5, ...FORMAL_SHOES,
        "청바지": -2, "반팔티": -2, "후드티": -3, "맨투맨": -2, "반바지": -5, "샌들": -4, "슬리퍼": -5, "야상": -1.5 },
      colors: [
        { colors: ["black"], score: 3 },
        { colors: ["navy"], score: 2 },
        { colors: ["gray"], score: 0.3 },
        { colors: ["white"], roles: ["상의"], types: ["셔츠"], score: 7 },   // 흰 셔츠는 괜찮음 (아래 감점을 되돌림)
        { colors: ["white", "beige", "brown", "khaki", "olive", ...BRIGHT], score: -6, note: "밝거나 화려한 색은 뺐어요" },
      ],
      // 꼭 지킬 색: 역할마다 이 색 옷이 (계절에 맞게) 하나라도 있으면 다른 색은 아예 후보에서 뺌
      hard: { colors: ["black", "navy", "gray"], extra: [{ types: ["셔츠"], colors: ["white"] }] },
      tips: ["검정·짙은 남색 위주로, 셔츠는 흰색도 괜찮아요", "화려한 무늬·밝은 색·반바지는 피해요", "신발도 어두운 색으로"],
    },
    {
      key: "상견례", emoji: "👪", label: "상견례·어른 뵙기", base: "출근",
      words: /(상견례|부모님\s*(뵙|만나|인사)|어른\s*(뵙|만나)|명절|세배|친척)/,
      types: { "니트": 2, "셔츠": 2, "슬랙스": 2, "코트": 2, "자켓": 1.5, "가디건": 1.5, "로퍼": 2, "구두": 1.5,
        "청바지": -1.5, "운동화": -1.5, "후드티": -3, "맨투맨": -2, "패딩": -1, "반바지": -4, "슬리퍼": -5, "가죽자켓": -2 },
      colors: [
        { colors: ["beige", "navy", "gray", "brown", "white"], score: 0.7 },
        { colors: ["red", "orange", "yellow", "purple"], score: -1.5 },
      ],
      tips: ["올블랙보다 베이지·네이비·그레이로 밝고 단정하게", "니트나 셔츠 + 슬랙스가 무난해요", "좌식 식당일 수 있으니 너무 붙는 바지는 피하기"],
    },
    {
      key: "소개팅", emoji: "💐", label: "소개팅·첫 만남", base: "데이트",
      words: /(소개팅|첫\s*만남|선\s*보|맞선)/,
      types: { "셔츠": 2, "니트": 2, "슬랙스": 1.5, "면바지": 1, "코트": 1.5, "가디건": 1, "로퍼": 1.5,
        "후드티": -2.5, "반바지": -2, "슬리퍼": -4, "패딩": -1, "야상": -1 },
      colors: [{ colors: ["beige", "white", "light blue", "navy", "gray"], roles: ["상의"], score: 0.7 }],
      tips: ["깔끔한 셔츠나 니트 + 슬랙스가 가장 무난해요", "얼굴 가까운 상의는 밝은 색이 인상이 좋아요", "신발은 깨끗한 것으로"],
    },
    {
      key: "발표", emoji: "🎤", label: "발표·중요한 수업", base: "캠퍼스",
      words: /(발표|프레젠테이션|PT|중간보고|최종보고|시연)/i,
      types: { "셔츠": 2.5, "니트": 1.5, "슬랙스": 1.5, "자켓": 1.5, "면바지": 1, "가디건": 1, "로퍼": 1,
        "후드티": -2, "반팔티": -1, "반바지": -2, "슬리퍼": -4, "샌들": -2 },
      colors: [],
      tips: ["셔츠나 니트에 면바지·슬랙스면 단정해 보여요", "앞에 서면 더워지니 겉옷은 벗기 쉬운 걸로"],
    },
    {
      key: "운동", emoji: "🏃", label: "운동·헬스", base: "데일리",
      words: /(운동|헬스|러닝|조깅|달리기|짐에|체육|축구|농구|배드민턴|자전거)/,
      types: { "운동화": 4, "반바지": 1.5, "반팔티": 1.5, "후드티": 1.5, "맨투맨": 1, "긴팔티": 1,
        "구두": -5, "로퍼": -4, "부츠": -3, "슬랙스": -3, "셔츠": -2.5, "블라우스": -3, "코트": -3, "트렌치코트": -3, "자켓": -2, "치마": -3, "청바지": -1.5, "니트": -1, "원피스": -4 },
      colors: [],
      tips: ["운동하면 몸이 금방 더워지니 겉옷은 벗기 쉬운 걸로", "끝나고 땀이 식으면 추우니 겉옷은 챙겨 가기"],
    },
    {
      key: "등산", emoji: "⛰️", label: "등산·캠핑 (야외)", base: "데일리",
      words: /(등산|산에|캠핑|트레킹|둘레길|낚시|글램핑|야외\s*활동)/,
      types: { "운동화": 3, "부츠": 2, "야상": 2.5, "패딩": 2, "후드티": 1.5, "맨투맨": 1, "긴팔티": 1, "면바지": 1,
        "구두": -5, "로퍼": -3, "슬랙스": -2, "코트": -3, "트렌치코트": -3, "셔츠": -1, "블라우스": -2, "치마": -3, "슬리퍼": -4, "샌들": -3, "원피스": -4 },
      colors: [],
      tips: ["산 위는 100m 오를 때마다 약 0.6° 낮아요 — 얇은 겉옷 하나 더 챙기기", "겹쳐 입고 더우면 하나씩 벗는 게 좋아요"],
    },
    {
      key: "여행", emoji: "🧳", label: "여행·나들이", base: "데일리",
      words: /(여행|투어|관광|비행기|공항|기차\s*타|당일치기|놀러)/,
      types: { "운동화": 2.5, "청바지": 1, "면바지": 1, "가디건": 1.5, "자켓": 1, "야상": 1, "후드티": 0.5,
        "구두": -2, "슬리퍼": -1.5, "부츠": -0.5 },
      colors: [],
      tips: ["많이 걸으니 신발은 편한 것으로", "실내·실외를 자주 오가니 벗기 쉬운 겉옷이 좋아요", "사진에 잘 나오게 상의에 색 하나 넣어 보기"],
    },
    {
      key: "동네", emoji: "🏠", label: "동네·집 앞", base: "데일리",
      words: /(동네|집\s*앞|편의점|마트|장보|산책|분리수거|택배)/,
      types: { "슬리퍼": 1.5, "후드티": 1.5, "맨투맨": 1.5, "반바지": 0.5, "패딩": 1, "운동화": 1,
        "셔츠": -1, "자켓": -1, "구두": -2, "코트": -0.5 },
      colors: [],
      tips: ["가볍게 걸칠 수 있는 겉옷 하나면 충분해요"],
    },
  ];

  const RAIN = {
    key: "비", emoji: "☔", label: "비 오는 날",
    words: /(비\s*(가|도)?\s*(오|와|올|온|내리|내린|소식)|비오|우천|장마|소나기|폭우|우산)/,
    tips: ["우산 챙기기", "밝은 색 바지는 물이 튀면 티가 나요", "비가 오면 체감이 1~2° 더 낮게 느껴져요"],
  };

  const byKey = Object.fromEntries(SCENES.map((s) => [s.key, s]));
  const get = (key) => (key && byKey[key]) || null;

  /** 말 → 장면 key (없으면 null). 앞에 나온 말이 아니라 표에서 먼저 정한 장면이 우선 (면접 > 발표 등) */
  function detect(text) {
    const t = String(text || "");
    for (const s of SCENES) if (s.words.test(t)) return s.key;
    return null;
  }
  const rainWords = (text) => RAIN.words.test(String(text || ""));

  const colorOf = (it) => (WS.core.shopping ? WS.core.shopping.colorKey(it) : "neutral");

  /** 옷 하나가 이 장면·비에서 받는 점수 (pickComfortOutfit 의 bonus 로 씀 — 상황표와 같은 0.6배) */
  function itemScore(it, scene, { rain = false, warm = 15 } = {}) {
    if (!it) return 0;
    let s = 0;
    if (scene) {
      s += 0.6 * (scene.types[it.type] || 0);
      const c = colorOf(it);
      for (const r of scene.colors) {
        if (!r.colors.includes(c)) continue;
        if (r.roles && !r.roles.includes(it.category)) continue;
        if (r.types && !r.types.includes(it.type)) continue;
        s += r.score;
      }
    }
    if (rain) {
      const c = colorOf(it);
      if (it.category === "하의" && ["white", "beige", "light blue"].includes(c)) s -= 1;
      if (it.category === "신발" && c === "white") s -= 1;
      if (["샌들", "슬리퍼"].includes(it.type) && warm < 24) s -= 2;
      if (it.type === "부츠") s += 1;
      if (it.type === "트렌치코트") s += 0.8;
      if (it.type === "치마" || it.type === "원피스") s -= 0.3;
    }
    return s;
  }

  /** 옷장 전체 → { 옷 id: 점수 } (0 인 옷은 빼서 작게) */
  function bonusFor(items, scene, opts = {}) {
    const sc = typeof scene === "string" ? get(scene) : scene;
    const out = {};
    if (!sc && !opts.rain) return out;
    for (const it of items || []) { const v = itemScore(it, sc, opts); if (v) out[it.id] = v; }
    return out;
  }

  /**
   * 꼭 지킬 색(hard)이 있는 장면: 뺄 옷 id
   *   역할마다 허용 색 옷이 계절에 맞게 하나라도 있을 때만 그 역할의 다른 색을 뺌 (없으면 그대로 두고 ⚠️ 로 알림)
   */
  function excludeFor(items, scene, slots = null) {
    const sc = typeof scene === "string" ? get(scene) : scene;
    const out = new Set();
    if (!sc || !sc.hard) return out;
    const ok = (it) => sc.hard.colors.includes(colorOf(it)) || (sc.hard.extra || []).some((r) => r.types.includes(it.type) && r.colors.includes(colorOf(it)));
    const K = WS.core.comfort;
    const W = WS.core.weather;
    const feels = slots && slots.length ? slots.map((x) => Number(x.feels)) : null;
    // 계절에 맞는지: 여름 옷이 아니고, 그날 기온에 맞는 두께와 한 단계 이내 (얇은 검정 자켓만 있으면 따뜻한 코트를 빼지 않음)
    const inSeason = (it) => {
      if (!feels) return true;
      if (K && K.offSeason && K.offSeason(it, slots)) return false;
      if (!W || it.category === "신발" || it.category === "원피스") return true;
      const ref = it.category === "겉옷" ? Math.min(...feels) : Math.max(...feels);
      const want = W.thicknessForTemp(ref, it.category);
      if (want === null) return true;
      return Math.abs(W.THICKNESS_ORDER.indexOf(it.thickness) - W.THICKNESS_ORDER.indexOf(want)) <= 1;
    };
    for (const role of ["상의", "하의", "겉옷", "신발", "원피스"]) {
      const list = (items || []).filter((it) => it.category === role);
      if (!list.some((it) => ok(it) && inSeason(it))) continue;
      for (const it of list) if (!ok(it)) out.add(it.id);
    }
    return out;
  }

  /** 두 bonus 합치기 (❤️ 룩북·퍼스널 컬러 가산점 + 장면 점수) */
  function mergeBonus(a, b) {
    const out = { ...(a || {}) };
    for (const [k, v] of Object.entries(b || {})) out[k] = (out[k] || 0) + v;
    return out;
  }

  /** 고른 코디 → 장면에 맞는 이유 몇 줄 (markdown 굵게 사용) */
  function explain(outfit, scene, { rain = false } = {}) {
    const sc = typeof scene === "string" ? get(scene) : scene;
    const items = Object.values(outfit || {}).filter(Boolean);
    const lines = [];
    if (sc) {
      const good = [...new Set(items.filter((it) => (sc.types[it.type] || 0) >= 1).map((it) => it.type))];
      const bad = [...new Set(items.filter((it) => (sc.types[it.type] || 0) <= -1.5).map((it) => it.type))];
      const josa = WS.core.insight ? WS.core.insight.josa : (w, a) => w + a;
      let line = `${sc.emoji} **${sc.label}**: `;
      line += good.length ? `${josa(good.join("·"), "이", "가")} 이 자리에 잘 맞아요.` : "옷장에서 이 자리에 가장 가까운 옷으로 골랐어요.";
      if (bad.length) line += ` ${josa(bad.join("·"), "은", "는")} 조금 아쉬워요 — 옷장에 더 맞는 옷이 없었어요. '뭐 사면 좋을까?'로 채울 옷을 볼 수 있어요.`;
      const colorNotes = [...new Set(sc.colors.filter((r) => r.note).map((r) => r.note))];
      const hit = sc.colors.some((r) => r.score < 0 && items.some((it) => r.colors.includes(colorOf(it)) && (!r.roles || r.roles.includes(it.category)) && (!r.types || r.types.includes(it.type))));
      if (colorNotes.length && !hit) line += ` 색: ${colorNotes.join(" · ")}.`;
      if (hit) line += " ⚠️ 색이 이 자리에 조금 튈 수 있어요 — 옷장에 더 맞는 색이 없었어요.";
      lines.push(line);
    }
    if (rain) {
      const light = items.filter((it) => it.category === "하의" && ["white", "beige", "light blue"].includes(colorOf(it)));
      lines.push(`☔ **비**: ${light.length ? "밝은 색 바지라 물이 튀면 티가 날 수 있어요 — 어두운 바지가 옷장에 없었어요." : "물이 튀어도 티가 덜 나는 색·신발로 골랐어요."}`);
    }
    return lines;
  }

  /** 입는 요령 (장면 + 비) */
  function tips(scene, { rain = false } = {}) {
    const sc = typeof scene === "string" ? get(scene) : scene;
    return [...(sc ? sc.tips : []), ...(rain ? RAIN.tips.slice(0, 2) : [])];
  }

  /** 도움말·예시 문장 */
  const EXAMPLES = ["토요일 결혼식 하객룩", "다음 주 면접 뭐 입지?", "내일 등산 가는데", "비 오는 날 출근룩", "장례식장 갈 때", "발표 날 코디"];

  WS.core.scenes = { SCENES, RAIN, get, detect, rainWords, itemScore, bonusFor, excludeFor, mergeBonus, explain, tips, EXAMPLES };
})();

/* =====================================================================
 * core/chat_agent.js — 💬 대화형 스타일리스트의 '말 알아듣기'와 '이유 말하기' (순수 계산, node 로 테스트)
 *
 *   parse(문장, 옷장, 대화맥락)  → { intent, day, occasion, refs, adjust, ... }
 *     "내일 출근룩 추천해줘"           → recommend · 내일 · 출근
 *     "회색 코트랑 뭐 입어?"           → recommend · 회색 코트를 꼭 넣기
 *     "패딩 말고 다른 거"              → recommend · 이번에만 패딩 빼기 (앞 대화의 날짜·상황 그대로)
 *     "더 따뜻하게" / "신발 바꿔줘"     → 앞 코디를 고쳐서 다시
 *     "경량패딩은 추천하지 마"          → avoid (안 입는 옷 규칙 — 확인 버튼 후 저장)
 *     "회색 코트 두께 중간으로 바꿔"    → set_thickness (확인 버튼 후 저장)
 *     "청바지 언제 입어?"              → when_item · 그 옷이 맞는 기온대
 *     "뭐 사면 좋을까?"                → buy · 구매 추천 / "내 스타일 어때?" → diagnose
 *     "이거 좋아" / "별로야"            → save(❤️ 룩북) / dislike(이 조합 다시 안 고름)
 *
 *   인터넷·AI 서버 없이 규칙으로 알아듣습니다. (알아듣지 못한 말은 화면 쪽에서 로컬 AI에 넘길 수 있음)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;

  // -------------------------------------------------------------------
  // 낱말 사전
  // -------------------------------------------------------------------
  // [낱말, 옷 종류(들), 두께] — 긴 낱말부터 찾아서 '트렌치코트'가 '코트'로 잘못 잡히지 않게
  const TYPE_WORDS = [
    ["경량패딩", ["패딩"], "얇음"], ["롱패딩", ["패딩"], "두꺼움"], ["숏패딩", ["패딩"], null], ["패딩", ["패딩"], null],
    ["트렌치코트", ["트렌치코트"], null], ["트렌치", ["트렌치코트"], null], ["코트", ["코트"], null],
    ["가죽자켓", ["가죽자켓"], null], ["가죽 자켓", ["가죽자켓"], null], ["레더자켓", ["가죽자켓"], null],
    ["필드자켓", ["야상"], null], ["야상", ["야상"], null], ["블레이저", ["자켓"], null], ["재킷", ["자켓"], null], ["자켓", ["자켓"], null],
    ["점퍼", ["패딩", "야상"], null], ["잠바", ["패딩", "야상"], null], ["가디건", ["가디건"], null],
    ["민소매", ["민소매"], null], ["나시", ["민소매"], null], ["반팔티", ["반팔티"], null], ["반팔", ["반팔티"], null],
    ["긴팔티", ["긴팔티"], null], ["긴팔", ["긴팔티"], null], ["롱슬리브", ["긴팔티"], null], ["티셔츠", ["반팔티", "긴팔티"], null],
    ["블라우스", ["블라우스"], null], ["남방", ["셔츠"], null], ["셔츠", ["셔츠"], null],
    ["맨투맨", ["맨투맨"], null], ["스웨트셔츠", ["맨투맨"], null], ["후드티", ["후드티"], null], ["후디", ["후드티"], null], ["후드", ["후드티"], null],
    ["스웨터", ["니트"], null], ["니트", ["니트"], null],
    ["반바지", ["반바지"], null], ["쇼츠", ["반바지"], null], ["면바지", ["면바지"], null], ["치노", ["면바지"], null],
    ["청바지", ["청바지"], null], ["데님", ["청바지"], null], ["슬랙스", ["슬랙스"], null], ["스커트", ["치마"], null], ["치마", ["치마"], null],
    ["원피스", ["원피스"], null],
    ["운동화", ["운동화"], null], ["스니커즈", ["운동화"], null], ["구두", ["구두"], null], ["로퍼", ["로퍼"], null],
    ["워커", ["부츠"], null], ["부츠", ["부츠"], null], ["샌들", ["샌들"], null], ["슬리퍼", ["슬리퍼"], null], ["쪼리", ["슬리퍼"], null],
  ].sort((a, b) => b[0].length - a[0].length);

  // 역할(카테고리) 낱말 — "신발 바꿔줘", "바지 뭐 입어"
  const ROLE_WORDS = [["아우터", "겉옷"], ["겉옷", "겉옷"], ["상의", "상의"], ["윗옷", "상의"], ["하의", "하의"], ["바지", "하의"], ["신발", "신발"]];

  // 색 낱말 → 앱의 기본색 이름 (core/colors_shopping.js hexToColorName 과 같은 이름)
  const COLOR_WORDS = [
    ["검정", "black"], ["검은", "black"], ["까만", "black"], ["블랙", "black"],
    ["흰색", "white"], ["흰", "white"], ["하얀", "white"], ["화이트", "white"], ["아이보리", "white"], ["크림", "white"],
    ["회색", "gray"], ["그레이", "gray"], ["차콜", "gray"], ["멜란지", "gray"],
    ["남색", "navy"], ["네이비", "navy"], ["곤색", "navy"],
    ["하늘색", "light blue"], ["스카이", "light blue"], ["연청", "light blue"], ["파란", "blue"], ["파랑", "blue"], ["블루", "blue"], ["진청", "navy"],
    ["빨간", "red"], ["빨강", "red"], ["레드", "red"], ["버건디", "red"], ["분홍", "pink"], ["핑크", "pink"],
    ["주황", "orange"], ["오렌지", "orange"], ["노란", "yellow"], ["노랑", "yellow"], ["옐로", "yellow"],
    ["초록", "green"], ["녹색", "green"], ["그린", "green"], ["올리브", "olive"], ["카키", "khaki"],
    ["베이지", "beige"], ["갈색", "brown"], ["브라운", "brown"], ["보라", "purple"], ["퍼플", "purple"],
  ].sort((a, b) => b[0].length - a[0].length);

  const THICK_WORDS = [["얇은", "얇음"], ["얇음", "얇음"], ["가벼운", "얇음"], ["도톰한", "두꺼움"], ["두꺼운", "두꺼움"], ["두꺼움", "두꺼움"], ["따뜻한", "두꺼움"], ["중간", "중간"]];

  const OCC_WORDS = [
    // 격식 있는 자리(면접·하객·상견례)는 '출근'의 단정한 기준으로 고름
    [/(출근|회사|근무|직장|사무실|면접|미팅|회의|부대|일하러|일 가|결혼식|하객|상견례|장례|조문|격식|단정)/, "출근"],
    [/(학교|수업|캠퍼스|강의|야간|등교|과제|시험|발표|도서관)/, "캠퍼스"],
    [/(데이트|소개팅|약속|모임|여자친구|남자친구|애인|기념일|분위기\s*좋은|레스토랑)/, "데이트"],
    [/(데일리|평소|동네|산책|장보|집 앞|주말 나들이|편하게|여행|나들이|캠핑|등산|운동|마트|헬스|러닝|조깅|트레킹|관광|공항|편의점|낚시|투어|놀러)/, "데일리"],
  ];

  const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  // -------------------------------------------------------------------
  // 날짜: 오늘(0) · 내일(1) · 모레(2) · 글피(3) · N일 뒤 · ○요일 · 주말
  // -------------------------------------------------------------------
  function parseDay(text, today = new Date()) {
    if (/오늘|지금|아침에 나가|당장/.test(text)) return 0;
    if (/글피/.test(text)) return 3;
    if (/모레/.test(text)) return 2;
    if (/내일|낼/.test(text)) return 1;
    const n = text.match(/(\d{1,2})\s*일\s*(뒤|후)/);
    if (n) return Math.min(10, Number(n[1]));
    const wd = text.match(/(다음\s*주\s*)?([일월화수목금토])요일/);
    if (wd) {
      let diff = (WEEK.indexOf(wd[2]) - today.getDay() + 7) % 7;
      if (wd[1]) diff += diff === 0 ? 7 : 7 * (diff < 7 && today.getDay() !== 0 ? 1 : 0);
      return Math.min(10, diff);
    }
    if (/주말/.test(text)) return (6 - today.getDay() + 7) % 7;
    return null;
  }

  // -------------------------------------------------------------------
  // 옷 가리키는 말 찾기: "회색 코트", "얇은 패딩", "청바지", "신발"
  // -------------------------------------------------------------------
  function findRefs(text) {
    const refs = [];
    const taken = new Array(text.length).fill(false);
    const free = (i, len) => !taken.slice(i, i + len).some(Boolean);
    const mark = (i, len) => { for (let k = i; k < i + len; k++) taken[k] = true; };
    const near = (pos, list, from = 0) => {
      // 옷 낱말 바로 앞 8글자 안에서 색·두께 낱말 (앞에 다른 옷 낱말이 있으면 그 뒤에서만)
      const before = text.slice(Math.max(from, pos - 8), pos);
      let hit = null, at = -1;
      for (const [w, v] of list) {
        const k = before.lastIndexOf(w);
        if (k > at) { at = k; hit = v; }
      }
      return hit;
    };
    for (const [word, types, thick] of TYPE_WORDS) {
      let from = 0, i;
      while ((i = text.indexOf(word, from)) >= 0) {
        from = i + word.length;
        if (!free(i, word.length)) continue;
        mark(i, word.length);
        refs.push({ pos: i, word, types, category: W.categoryOf(types[0]), color: null, thickness: thick, fixedThick: Boolean(thick) });
      }
    }
    for (const [word, category] of ROLE_WORDS) {
      let from = 0, i;
      while ((i = text.indexOf(word, from)) >= 0) {
        from = i + word.length;
        if (!free(i, word.length)) continue;
        // '청바지'의 '바지'처럼 이미 잡힌 낱말의 일부면 건너뜀
        mark(i, word.length);
        refs.push({ pos: i, word, types: null, category, color: null, thickness: null, roleOnly: true });
      }
    }
    refs.sort((a, b) => a.pos - b.pos);
    // 색·두께는 바로 앞 옷 낱말 뒤부터만 찾기 ("회색 코트랑 청바지" → 청바지는 색 없음)
    refs.forEach((r, k) => {
      const from = k ? refs[k - 1].pos + refs[k - 1].word.length : 0;
      r.color = near(r.pos, COLOR_WORDS, from);
      if (!r.fixedThick) r.thickness = near(r.pos, THICK_WORDS, from);
    });
    return refs;
  }

  /** 가리키는 말 → 옷장의 옷들 (색·두께가 맞는 옷이 없으면 종류만 맞는 옷) */
  function resolveRef(ref, items) {
    const colorKey = (it) => WS.core.shopping.colorKey(it);
    let list = (items || []).filter((it) => (ref.types ? ref.types.includes(it.type) : it.category === ref.category));
    const exact = list.filter((it) => (!ref.color || colorKey(it) === ref.color) && (!ref.thickness || it.thickness === ref.thickness));
    const loose = ref.color ? list.filter((it) => colorKey(it) === ref.color) : list;
    return { items: exact.length ? exact : loose.length ? loose : list, exact: exact.length > 0, total: list.length };
  }

  const refLabel = (ref) => `${ref.color ? `${C.COLOR_NAME_KO[ref.color]} ` : ""}${ref.thickness && !/경량|롱패딩/.test(ref.word) ? `${{ "얇음": "얇은", "중간": "중간", "두꺼움": "두꺼운" }[ref.thickness]} ` : ""}${ref.word}`;

  // -------------------------------------------------------------------
  // 문장 → 의도
  // -------------------------------------------------------------------
  const RX = {
    setThick: /(두께|계절감).*(얇음|얇게|중간|두꺼움|두껍게|통풍|일반|보온)|(얇음|중간|두꺼움|통풍형|일반|보온형)\s*(으로|로)\s*(바꿔|수정|고쳐|변경|해)/,
    avoid: /(추천\s*(하지|하진|하면\s*안|말아|ㄴㄴ)|안\s*입(어|는|을)|입지\s*않|제외(해|시켜)|빼\s*(줘|주세요|라)|넣지\s*마|고르지\s*마|안\s*고르)/,
    unavoid: /(다시\s*(추천|넣어|넣|써)|제외\s*(풀|해제|취소)|빼지\s*마)/,
    save: /(저장|찜|좋아요|북마크|마음에\s*들어|맘에\s*들어|이걸로\s*(할게|입을게)|이거\s*(좋|입을)|좋네|굿|❤|♥)/,
    dislike: /(별로|싫어|마음에\s*안|맘에\s*안|구려|촌스러)/,
    upgrade: /(새\s*옷|새로운\s*옷|마음에\s*안\s*들|맘에\s*안\s*들|마음에\s*드는\s*(게|옷|거)\s*없|맘에\s*드는\s*(게|옷|거)\s*없|사서\s*입|새로\s*(사|산)|옷장\s*말고|옷장\s*밖|살\s*옷으로|다\s*별로)/,
    judge: /(어때|어떤\s*것\s*같|어떤거\s*같|어떨까|어떻게\s*생각|살까|사도\s*(될|돼|괜찮)|괜찮을까|괜찮아\?|어울릴까|사려고|구매할까|평가해|판단해|별로일까|예쁠까|이쁠까)/,
    buy: /(뭐\s*(를\s*)?(사|살)|살까|사야|사면|구매|쇼핑|부족한|필요한\s*옷|장만|하나\s*더)/,
    diagnose: /(스타일\s*(분석|진단|어때|알려)|내\s*스타일|옷장\s*(분석|진단|어때|평가|정리)|퍼스널\s*컬러|무드|내\s*옷장)/,
    when: /(언제\s*(입|써|신)|몇\s*도(에|부터|까지)?\s*(입|신|까지|부터)|어느\s*(날씨|기온)|무슨\s*날씨|어떤\s*날씨)/,
    weather: /(날씨|기온|몇\s*도|비\s*(와|오|올)|눈\s*(와|오|올)|춥(니|나|겠|을까)|추울까|더울까|덥(니|나|겠))/,
    outfit: /(입|코디|룩|추천|옷|매치|어울|조합|뭐\s*신|맞춰|골라)/,
    warmer: /(더\s*따뜻|따뜻하게|두껍게|춥게\s*느|추워|추울\s*것\s*같|덜\s*춥)/,
    lighter: /(더\s*시원|시원하게|가볍게|얇게|더워|더울\s*것\s*같|덜\s*덥)/,
    another: /(다른|딴|또\s*다른|말고|대신|바꿔|바꾸|새로)/,
    oneOff: /(말고|빼고|대신|제외하고|없이)/,
    open: /(어떻게\s*하면|어떻게\s*입|왜|무슨\s*차이|차이가|어떤\s*게\s*나|방법|팁|조언|알려\s*줘|설명|심심|센스|분위기|느낌|잘\s*입는|꿀팁)/,
    personal: /(퍼스널\s*컬러|어울리는\s*색|무슨\s*색이\s*(잘\s*)?(받|어울)|어떤\s*색이\s*(잘\s*)?(받|어울)|웜\s*톤|쿨\s*톤|피부\s*톤|얼굴.*(색|어울)|증명\s*사진|나한테\s*어울리는|나에게\s*어울리는)/,
    help: /(도움말|뭘\s*할\s*수|뭐\s*할\s*수|사용법|어떻게\s*써|명령)/,
  };

  /**
   * @param {string} text
   * @param {{items?:Object[], last?:Object, today?:Date}} ctx  last = 바로 앞에 보여준 코디의 조건
   */
  function parse(text, { items = [], last = null, today = new Date() } = {}) {
    const t = String(text || "").trim().replace(/\s+/g, " ");
    const refs = findRefs(t);
    const day = parseDay(t, today);
    let occasion = null;
    for (const [rx, occ] of OCC_WORDS) if (rx.test(t)) { occasion = occ; break; }
    const adjust = RX.warmer.test(t) ? 1 : RX.lighter.test(t) && !RX.setThick.test(t) ? -1 : 0;
    // v4.9 세부 상황(결혼식 하객·면접·등산 …)과 비 — core/scenes.js. 장면이 있으면 그 장면의 기본 상황으로
    const SC = WS.core.scenes;
    const scene = SC ? SC.detect(t) : null;
    const rain = SC ? SC.rainWords(t) : false;
    if (scene) occasion = SC.get(scene).base;
    const out = { text: t, day, occasion, refs, adjust, intent: "help", scene, rain };

    if (!t) return out;
    if (RX.help.test(t)) return { ...out, intent: "help" };
    const typedRefs = refs.filter((r) => !r.roleOnly);

    if (RX.setThick.test(t) && typedRefs.length) {
      const m = t.match(/(얇음|얇게|중간|두꺼움|두껍게|통풍형?|일반|보온형?)/);
      const word = m ? m[1] : "";
      const thickness = /얇|통풍/.test(word) ? "얇음" : /두껍|두꺼|보온/.test(word) ? "두꺼움" : "중간";
      return { ...out, intent: "set_thickness", target: typedRefs[0], thickness };
    }
    // "나한테 어울리는 색?" "퍼스널 컬러" → 사람 사진으로 어울리는 색 (또는 저장된 결과)
    if (RX.personal.test(t)) return { ...out, intent: "personal_color" };
    // "마음에 안 들어, 새 옷으로 추천해줘" → 그날 코디를 바꿔 줄 새 옷 (앞 코디가 있으면 그것 기준)
    if (RX.upgrade.test(t) && !typedRefs.length) return { ...out, intent: "upgrade" };
    if (RX.unavoid.test(t) && refs.length) return { ...out, intent: "unavoid", target: typedRefs[0] || refs[0] };
    if (RX.avoid.test(t) && !RX.oneOff.test(t) && typedRefs.length) return { ...out, intent: "avoid", target: typedRefs[0] };
    // "검정 가죽자켓 어때?" "베이지 니트 살까?" → 그 옷 판정 (사진 없이 말로)
    if (RX.judge.test(t) && typedRefs.length && !/(뭐\s*입|코디|입을까|신을까|랑|이랑|하고\s*입)/.test(t)) return { ...out, intent: "judge", target: typedRefs[0] };
    if (RX.judge.test(t) && !typedRefs.length && /(이\s*옷|이거|이런\s*옷|요\s*옷)/.test(t) && !last) return { ...out, intent: "judge_photo" };
    if (RX.buy.test(t)) return { ...out, intent: "buy" };
    if (RX.diagnose.test(t)) return { ...out, intent: "diagnose" };
    if (RX.when.test(t) && typedRefs.length) return { ...out, intent: "when_item", target: typedRefs[0] };
    if (last && RX.save.test(t) && !RX.outfit.test(t.replace(/(이걸로|이거)/g, ""))) return { ...out, intent: "save" };
    if (last && RX.dislike.test(t) && !typedRefs.length) return { ...out, intent: "dislike" };

    // 코디 추천 (앞 대화를 이어서 고칠 수도 있음)
    const another = RX.another.test(t);
    const oneOff = RX.oneOff.test(t);
    const swapRoles = another ? refs.filter((r) => r.roleOnly).map((r) => r.category) : [];
    // '패딩 말고' → 이번에만 빼기 / '청바지랑' '회색 코트에' → 꼭 넣기
    const exclude = [], require = [];
    for (const r of typedRefs) {
      const after = t.slice(r.pos + r.word.length, r.pos + r.word.length + 4);
      if (/^\s*(은|는|이|가)?\s*(말고|빼고|대신|없이|제외)/.test(after) || (oneOff && typedRefs.length === 1 && !/(랑|이랑|하고|에|와|과)\s/.test(`${after} `))) exclude.push(r);
      else require.push(r);
    }
    if (RX.weather.test(t) && !RX.outfit.test(t) && !typedRefs.length && !another && adjust === 0) return { ...out, intent: "weather" };
    // "어떻게 하면 덜 심심하게 입을 수 있어?" 같은 열린 질문은 코디 한 벌이 아니라 대화로 (AI)
    if (RX.open.test(t) && day === null && occasion === null && adjust === 0 && !typedRefs.length && !another) return { ...out, intent: "unknown", open: true };
    const wantsOutfit = RX.outfit.test(t) || day !== null || occasion !== null || adjust !== 0 || another || typedRefs.length > 0;
    if (wantsOutfit) {
      return { ...out, intent: "recommend", followUp: Boolean(last) && (day === null && occasion === null) && (another || adjust !== 0 || exclude.length > 0 || swapRoles.length > 0 || (!RX.outfit.test(t) && require.length > 0)),
        another, swapRoles, exclude, require };
    }
    if (RX.weather.test(t)) return { ...out, intent: "weather" };
    return { ...out, intent: "unknown" };
  }

  // -------------------------------------------------------------------
  // 이유 말하기 — 고른 코디가 왜 좋은지 (보온 · 색 · 상황 · 내 체감)
  // -------------------------------------------------------------------
  const pct = (v) => `${Math.round(v * 100)}%`;
  function explain(rec, { occasion, model = null } = {}) {
    const lines = [];
    const items = C.OUTFIT_ROLES.map((r) => rec.outfit[r]).filter(Boolean);
    const outer = rec.outfit["겉옷"];
    // ① 보온
    const plan = rec.plan || [];
    if (plan.length) {
      const parts = plan.map((p) => `${p.key} ${Math.round(p.feels)}°${outer ? ` ${WS.core.comfort.outerWord(p)}` : ""}`);
      const worst = plan.slice().sort((a, b) => a.probs.good - b.probs.good)[0];
      let tail = "";
      if (worst && worst.probs.good < 0.5) tail = worst.probs.cold > worst.probs.hot ? ` — ${worst.key}엔 조금 추울 수 있어요 (추울 확률 ${pct(worst.probs.cold)})` : ` — ${worst.key}엔 조금 더울 수 있어요 (더울 확률 ${pct(worst.probs.hot)})`;
      lines.push(`🌡️ **보온**: ${parts.join(" · ")} · 하루 평균 '딱 좋을' 확률 **${pct(rec.comfort || 0)}**${tail}`);
    }
    // ② 색
    const hexes = items.map((it) => it.color).filter(Boolean);
    if (hexes.length >= 2 && WS.core.visual) {
      const hm = WS.core.visual.harmony(hexes);
      const names = items.map((it) => C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || "").filter(Boolean);
      if (hm.title) lines.push(`🎨 **색**: ${[...new Set(names)].join("·")} — ${hm.title}. ${hm.text}`);
    }
    // ③ 상황
    if (occasion && C.OCCASIONS[occasion]) {
      const w = C.OCCASIONS[occasion].weights || {};
      const good = items.filter((it) => (w[it.type] || 0) >= 1.5).map((it) => it.type);
      const bad = items.filter((it) => (w[it.type] || 0) <= -1).map((it) => it.type);
      const goodText = [...new Set(good)].join("·");
      if (good.length) lines.push(`${C.OCCASIONS[occasion].emoji} **${occasion}**: ${WS.core.insight.josa(goodText, "이", "가")} ${occasion} 상황에 잘 맞아요.` +
        (bad.length ? ` ${WS.core.insight.josa([...new Set(bad)].join("·"), "은", "는")} 조금 캐주얼해요 — 옷장에 더 맞는 옷이 없어서 골랐어요.` : ""));
      else if (bad.length) lines.push(`${C.OCCASIONS[occasion].emoji} **${occasion}**: ${WS.core.insight.josa([...new Set(bad)].join("·"), "은", "는")} ${occasion}엔 조금 아쉬워요. '뭐 사면 좋을까?'라고 물어보면 채울 옷을 골라 드려요.`);
    }
    // ④ 내 체감
    if (model && model.ready && WS.core.comfort) {
      const K = WS.core.comfort;
      const slotNote = K.MODEL_SLOTS.filter((k) => Math.abs(model.slot[k]) >= 0.03)
        .map((k) => `${k}엔 ${model.slot[k] > 0 ? "더 춥게" : "덜 춥게"}`).join(", ");
      lines.push(`🧍 **내 체감**: 착용 기록 ${model.n}개로 배운 값 — ${K.deltaText(model.delta)}${slotNote ? ` · ${slotNote} 느끼는 편` : ""}. 그만큼 반영해 골랐어요.`);
    }
    return lines;
  }

  /**
   * 옷 한 벌을 언제 입나
   *   제철   : '기온별 옷차림' 표(core/weather_logic.js)가 바로 이 두께를 고르는 하루 평균기온
   *   입을 만함: 한 단계 차이까지
   *   그리고 제철 한가운데 날씨에서 이 옷을 꼭 넣어 고른 코디 (내 체감 반영)
   */
  function comfortRange(item, items, { model = null } = {}) {
    if (!item || item.category === "원피스" || item.category === "기타") return null;
    const K = WS.core.comfort;
    const role = item.category;
    const order = W.THICKNESS_ORDER;
    const ideal = [], ok = [];
    for (let t = -10; t <= 32; t++) {
      const want = W.thicknessForTemp(t, role);
      if (want === null) continue;                        // 겉옷이 필요 없는 날
      const gap = Math.abs(order.indexOf(item.thickness) - order.indexOf(want));
      if (gap === 0) ideal.push(t);
      if (gap <= 1) ok.push(t);
    }
    const span = (arr) => (arr.length ? { lo: arr[0], hi: arr[arr.length - 1] } : null);
    const main = span(ideal) || span(ok);
    if (!main) return { ideal: null, ok: null, best: null };
    const mid = Math.round((Math.max(main.lo, -8) + Math.min(main.hi, 30)) / 2);
    const slots = K.slotsFromDaily(mid - 4, mid + 4);     // 일교차 8℃ 하루
    const r = K.pickComfortOutfit(items, { slots, model, require: { [role]: [item] }, roleCap: 6 });
    return { ideal: span(ideal), ok: span(ok), best: { t: mid, good: r.comfort, outfit: r.outfit, plan: r.plan } };
  }

  /** AI에게 줄 옷장 요약 (역할별 '종류(두께) 개수[색들]') */
  function wardrobeSummary(items) {
    const g = {};
    for (const it of items || []) {
      const cat = (g[it.category] = g[it.category] || {});
      const key = `${it.type}(${it.thickness})`;
      (cat[key] = cat[key] || []).push(C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || "?");
    }
    return C.CATEGORY_ORDER.filter((c) => g[c]).map((c) => `- ${c}: ${Object.entries(g[c]).map(([k, cs]) => `${k} ${cs.length}벌[${[...new Set(cs)].join("·")}]`).join(", ")}`).join("\n");
  }

  const HELP_EXAMPLES = [
    "내일 출근룩 추천해줘", "오늘 뭐 입지?", "회색 코트랑 뭐 입어?", "패딩 말고 다른 거", "더 따뜻하게",
    "신발 바꿔줘", "토요일 데이트 코디", "토요일 결혼식 하객룩", "비 오는 날 출근룩", "내일 등산 가는데", "면접 뭐 입지?", "청바지 언제 입어?", "뭐 사면 좋을까?", "내 스타일 어때?",
    "검정 가죽자켓 어때?", "베이지 니트 살까?", "마음에 안 들어, 새 옷으로 추천해줘", "나한테 어울리는 색은?", "📷 사진 보내고 '이 옷 어때?'",
    "경량패딩은 추천하지 마", "회색 코트 두께 중간으로 바꿔", "이거 좋아 (❤️ 저장)",
  ];

  WS.core.chat = { TYPE_WORDS, COLOR_WORDS, parseDay, findRefs, resolveRef, refLabel, parse, explain, comfortRange, wardrobeSummary, HELP_EXAMPLES, WEEK };
})();

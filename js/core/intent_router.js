/* =====================================================================
 * core/intent_router.js — 🧭 규칙이 못 알아들은 말을 AI가 '앱 기능'으로 바꿔 주기 (순수 계산 — node 로 테스트)
 *
 *   "다음 주 하객으로 갈 건데 단정하게" "엄마 생신 식사 자리 뭐 입지" 처럼 사전에 없는 말은 규칙(chat_agent.parse)이 놓칩니다.
 *   그럴 때 AI에게 '분류만' 시킵니다 — 답을 쓰게 하지 않고, 아래 JSON 한 줄만 받습니다.
 *     {"intent":"recommend","day":7,"occasion":"출근","item":null,"adjust":0}
 *   받은 JSON 은 엄격하게 검사합니다 (모르는 intent·상황·범위 밖 날짜는 버림, 옷 이름은 앱 사전으로 다시 확인).
 *   통과하면 앱의 정해진 기능(코디 고르기·판정·새 옷·살 옷 순위·진단·날씨·언제 입나)이 계산하고,
 *   "chat"(자유 대화)이면 근거를 붙인 자유 답변(core/answer_kit.js)으로 넘깁니다.
 *   → AI는 '무엇을 할지'만 정하고, 숫자·옷은 앱이 계산하므로 지어낼 여지가 줄어듭니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const P = () => WS.core.chat;

  const INTENTS = {
    recommend: "그날 입을 코디 고르기 (날짜·상황·꼭 넣을 옷)",
    judge: "특정 옷을 살지/어떤지 판정 (item 필요)",
    upgrade: "지금 옷장 코디가 마음에 안 들어 새 옷으로 바꾸기",
    buy: "옷장에 부족한 옷·살 옷 순위",
    diagnose: "내 옷장·스타일 분석",
    weather: "날씨만 묻기",
    when_item: "가진 옷을 언제(몇 도에) 입는지 (item 필요)",
    personal_color: "나에게 어울리는 색·퍼스널 컬러",
    chat: "그 밖의 대화·조언 (위에 해당하지 않음)",
  };
  const OCCASIONS = ["데일리", "출근", "캠퍼스", "데이트"];

  const EXAMPLES = (today) => [
    ["이번 토요일 결혼식 하객으로 가는데 뭐 입어", { intent: "recommend", day: (6 - today.getDay() + 7) % 7, occasion: "출근", item: null, adjust: 0 }],
    ["이 베이지 트렌치코트 사도 될까", { intent: "judge", day: null, occasion: null, item: "베이지 트렌치코트", adjust: 0 }],
    ["요즘 입을 옷이 다 별로야", { intent: "upgrade", day: null, occasion: null, item: null, adjust: 0 }],
    ["난 무슨 색이 잘 받아?", { intent: "personal_color", day: null, occasion: null, item: null, adjust: 0 }],
    ["옷 잘 입는 사람들은 뭐가 달라?", { intent: "chat", day: null, occasion: null, item: null, adjust: 0 }],
  ];

  /** AI에게 줄 분류 지시문 (짧게 — 답이 빨리 오도록) */
  function routerPrompt(text, { today = new Date() } = {}) {
    const wd = "일월화수목금토"[today.getDay()];
    return [
      "너는 옷 코디 앱의 '요청 분류기'다. 사용자의 말을 읽고 아래 JSON 한 줄만 출력한다. 설명·코드블록·다른 말 금지.",
      `오늘은 ${today.getMonth() + 1}월 ${today.getDate()}일 ${wd}요일이다.`,
      `intent 는 다음 중 하나: ${Object.entries(INTENTS).map(([k, v]) => `${k}(${v})`).join(", ")}`,
      `occasion 은 ${OCCASIONS.join("|")} 중 하나 또는 null. 격식 있는 자리(면접·하객·상견례·발표·회사)는 출근, 학교·수업은 캠퍼스, 소개팅·데이트·기념일 식사는 데이트, 그 밖의 외출은 데일리.`,
      "day 는 오늘=0, 내일=1 처럼 오늘부터 며칠 뒤인지 0~10 정수, 날짜 말이 없으면 null.",
      "item 은 말한 옷의 '색 + 종류'(예: 네이비 니트), 없으면 null. adjust 는 더 따뜻하게=1, 더 가볍게=-1, 아니면 0.",
      "예시:",
      ...EXAMPLES(today).map(([q, a]) => `${q} → ${JSON.stringify(a)}`),
      `사용자: ${String(text).slice(0, 300)}`,
      "JSON:",
    ].join("\n");
  }

  /** AI 답에서 JSON 한 덩어리 꺼내기 (코드블록·앞뒤 말이 붙어 와도) */
  function extractJson(reply) {
    const s = String(reply || "");
    const start = s.indexOf("{");
    if (start < 0) return null;
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}" && --depth === 0) {
        try { return JSON.parse(s.slice(start, i + 1)); } catch (e) { return null; }
      }
    }
    return null;
  }

  /**
   * AI 분류 결과 검사 → 앱이 쓰는 형태로
   * @returns {{ok:boolean, intent:string, day:number|null, occasion:string|null, ref:Object|null, adjust:number, why?:string}}
   */
  function validate(obj) {
    const bad = (why) => ({ ok: false, intent: "chat", day: null, occasion: null, ref: null, adjust: 0, why });
    if (!obj || typeof obj !== "object") return bad("JSON 아님");
    const intent = String(obj.intent || "").trim();
    if (!INTENTS[intent]) return bad(`모르는 intent: ${intent}`);
    let day = obj.day;
    if (typeof day === "string" && /^\d+$/.test(day.trim())) day = Number(day);
    day = Number.isInteger(day) && day >= 0 && day <= 10 ? day : null;
    const occasion = OCCASIONS.includes(obj.occasion) ? obj.occasion : null;
    const adjust = [1, -1].includes(Number(obj.adjust)) ? Number(obj.adjust) : 0;
    let ref = null;
    if (obj.item && typeof obj.item === "string") {
      const refs = P().findRefs(obj.item.slice(0, 40)).filter((r) => !r.roleOnly);
      ref = refs[0] || null;
    }
    if ((intent === "judge" || intent === "when_item") && !ref) return bad(`${intent} 인데 옷 이름을 못 찾음`);
    return { ok: true, intent, day, occasion, ref, adjust };
  }

  /** 검사를 통과한 분류 → chat_agent.parse 와 같은 모양 (기존 답변 함수가 그대로 쓰게) */
  function toParsed(v, text, { last = null } = {}) {
    const base = { text, day: v.day, occasion: v.occasion, refs: v.ref ? [v.ref] : [], adjust: v.adjust, routed: true };
    switch (v.intent) {
      case "recommend":
        return { ...base, intent: "recommend", followUp: Boolean(last) && v.day === null && v.occasion === null && v.adjust !== 0,
          another: false, swapRoles: [], exclude: [], require: v.ref ? [v.ref] : [] };
      case "judge": case "when_item":
        return { ...base, intent: v.intent, target: v.ref };
      case "chat":
        return { ...base, intent: "unknown", open: true };
      default:
        return { ...base, intent: v.intent };
    }
  }

  /** 분류된 내용을 사람이 읽을 한 줄로 ("🧭 '7일 뒤 · 출근 코디'로 알아들었어요") */
  function describe(v) {
    const parts = [];
    if (v.day !== null) parts.push(v.day === 0 ? "오늘" : v.day === 1 ? "내일" : `${v.day}일 뒤`);
    if (v.occasion) parts.push(v.occasion);
    if (v.ref) parts.push(P().refLabel(v.ref));
    const what = { recommend: "코디", judge: "판정", upgrade: "새 옷으로 바꾸기", buy: "살 옷 순위", diagnose: "스타일 진단", weather: "날씨", when_item: "언제 입나", personal_color: "어울리는 색", chat: "대화" }[v.intent];
    return `${parts.join(" · ")}${parts.length ? " " : ""}${what}`.trim();
  }

  WS.core.intent = { INTENTS, OCCASIONS, routerPrompt, extractJson, validate, toParsed, describe };
})();

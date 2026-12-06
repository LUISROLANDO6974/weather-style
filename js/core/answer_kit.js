/* =====================================================================
 * core/answer_kit.js — 💬 스타일리스트 자유 질문의 답변 품질 (순수 계산 — node 로 테스트)
 *
 *   AI(Ollama·Pollinations)는 계산을 잘 못하고, 모르는 것은 지어냅니다. 그래서
 *   ① 근거 묶음  : 앱이 먼저 계산한 사실(날씨 · 앱이 고른 코디와 '딱 좋을' 확률 · 내 체감 · 안 입는 옷 · 룩북 · 살 옷 순위)을
 *                  AI에게 넘기고 "이 안에서만 말하라"고 함 (RAG — 검색 대신 계산 결과를 붙임)
 *   ② 답 형식    : 결론 한 줄 → 이유 → 내 옷 코디 → (필요하면) 살 옷, 애매하면 되묻기 + 좋은 답 예시 2개
 *   ③ 자동 점검  : 답을 받으면 7가지를 점수로 (지어낸 옷 · 안 입는 옷 · 기온 · 결론 먼저 · 길이 · 한국어 · 내 옷 사용)
 *                  지어낸 옷·안 입는 옷이 있으면 이유를 붙여 한 번 다시 쓰게 함
 *   ④ AI 없이도  : AI에 연결이 안 되면 근거 묶음으로 규칙 답을 만듦
 *   ⑤ 품질 시험  : 질문 12개 × (근거 없이 / 근거 포함) 점수 비교 — 'AI 설정' 탭
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const P = () => WS.core.chat;
  const K = () => WS.core.comfort;
  const I = () => WS.core.insight;

  const pct = (v) => `${Math.round(v * 100)}%`;
  const koColor = (it) => C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || "";
  const itemText = (it) => `${koColor(it)} ${it.type}(${it.thickness})`.trim();

  // ===================================================================
  // ① 근거 묶음
  // ===================================================================
  /**
   * @param {{items, prefs?, model?, wx?:{label, place, slots, rainProb}, occasion?, rec?, gap?, likes?, byId?}} a
   *   rec: 그날 앱이 고른 코디 (pickComfortOutfit 결과), gap: gapSteps 결과(살 옷 순위)
   */
  function buildFacts({ items, prefs = null, model = null, wx = null, occasion = null, rec = null, gap = null, likes = [], byId = {} }) {
    const f = { wardrobe: P().wardrobeSummary(items), count: items.length, types: [...new Set(items.map((it) => it.type))] };
    f.avoid = ((prefs && prefs.avoid) || []).map(I().ruleText);
    if (prefs && prefs.personal_color && WS.core.personalColor) {
      const PC = WS.core.personalColor, t = prefs.personal_color.type;
      f.personal = `${t}(참고) — 얼굴 가까운 옷에 잘 받는 색: ${PC.PALETTES[t].best.join("·")} / 피하면 좋은 색: ${PC.PALETTES[t].avoid.join("·")}`;
    }
    if (model && model.ready) {
      const slot = K().MODEL_SLOTS.filter((k) => Math.abs(model.slot[k]) >= 0.03).map((k) => `${k}엔 ${model.slot[k] > 0 ? "더 춥게" : "덜 춥게"}`);
      f.body = `착용 기록 ${model.n}개로 배운 체감: ${K().deltaText(model.delta)}${slot.length ? ` · ${slot.join(", ")} 느낌` : ""}`;
    }
    if (wx) {
      f.weather = `${wx.label} ${wx.place || ""}: ${wx.slots.map((s) => `${s.key} 체감 ${Math.round(s.feels)}°`).join(" · ")}${wx.rainProb >= 40 ? ` · 비 ${Math.round(wx.rainProb)}%` : ""}`;
      f.feels = wx.slots.map((s) => Number(s.feels));
    }
    if (rec && rec.outfit && (rec.outfit["상의"] || rec.outfit["하의"])) {
      const parts = C.OUTFIT_ROLES.map((r) => rec.outfit[r]).filter(Boolean).map(itemText);
      const outer = rec.outfit["겉옷"];
      const plan = outer ? rec.plan.map((p) => `${p.key} ${K().outerWord(p)}`).join(", ") : "";
      f.pick = `앱이 고른 ${occasion || ""} 코디: ${parts.join(" + ")} — 하루 평균 '딱 좋을' 확률 ${pct(rec.comfort)}${plan ? ` (${plan})` : ""}`;
      f.pickItems = C.OUTFIT_ROLES.map((r) => rec.outfit[r]).filter(Boolean).map((it) => it.type);
    }
    if (likes && likes.length) {
      f.likes = likes.slice(0, 3).map((l) => Object.values(l.items || {}).map((id) => byId[id]).filter(Boolean).map(itemText).join(" + ")).filter(Boolean);
    }
    if (gap && gap.byCategory) {
      f.gaps = Object.entries(gap.byCategory).map(([cat, list]) => `${cat}: ${list.slice(0, 2).map((s) => s.title).join(", ")}`);
    }
    return f;
  }

  function factsText(f) {
    return [
      `[내 옷장 ${f.count}벌]`, f.wardrobe,
      f.avoid && f.avoid.length ? `[안 입는 옷] ${f.avoid.join(", ")} — 절대 추천하지 말 것` : "",
      f.body ? `[내 체감] ${f.body}` : "",
      f.personal ? `[어울리는 색] ${f.personal}` : "",
      f.weather ? `[날씨] ${f.weather}` : "",
      f.pick ? `[${f.pick.split(":")[0]}] ${f.pick.split(": ").slice(1).join(": ")}` : "",
      f.likes && f.likes.length ? `[❤️ 마음에 들어 저장한 코디] ${f.likes.join(" / ")}` : "",
      f.gaps && f.gaps.length ? `[옷장 빈자리 — 사면 좋은 옷 순위] ${f.gaps.join(" / ")}` : "",
    ].filter(Boolean).join("\n");
  }

  // ===================================================================
  // ② 답 형식 + 좋은 답 예시
  // ===================================================================
  const RULES = [
    "너는 이 사용자의 개인 패션 스타일리스트다. 한국어 존댓말(~해요)로 답한다.",
    "아래 [근거]에 있는 사실만 쓴다. 기온·확률 같은 숫자는 [근거]의 숫자를 그대로 쓰고 새로 만들지 않는다.",
    "'가지고 있는 옷'은 [내 옷장]에 있는 종류만 말한다. 옷장에 없는 옷은 반드시 '사면 좋은 옷'이라고 구분한다.",
    "[안 입는 옷]은 추천하지 않는다.",
    "형식: ① 첫 줄에 결론 한 문장 ② 이유 2~3개(짧게) ③ 내 옷으로 입는 법 ④ 필요할 때만 살 옷 한 가지. 전체 6문장, 350자 이내.",
    "날짜·장소·상황이 없어 답이 크게 달라지는 질문이면, 답 대신 짧게 한 가지만 되묻는다.",
    "특정 옷을 살지 물으면 끝에 \"'○○ 어때?'라고 물어보거나 사진을 보내면 점수로 판정해 드려요\"라고 덧붙인다.",
  ];
  const EXAMPLES = [
    { q: "출근할 때 좀 단정해 보이고 싶어", a: "그레이 셔츠에 블랙 면바지, 네이비 자켓이 가장 단정해요.\n셔츠와 자켓은 출근 상황에 잘 맞고, 무채색끼리라 깔끔해 보여요.\n오늘 아침 체감 2°라 자켓 위에 패딩을 걸치고 회사에선 벗으세요.\n신발이 운동화뿐이라 아쉬운데, 사면 좋은 옷은 로퍼예요." },
    { q: "주말에 뭐 입지?", a: "어디에 가시는지 알려 주시면 더 맞게 골라 드릴게요 — 동네 나들이인가요, 약속인가요?" },
  ];

  function buildPrompt(question, facts, history = []) {
    return [
      RULES.map((r, i) => `${i + 1}. ${r}`).join("\n"),
      "[좋은 답 예시]",
      ...EXAMPLES.map((e) => `질문: ${e.q}\n답: ${e.a}`),
      "[근거]", factsText(facts),
      history.length ? `[최근 대화]\n${history.map((x) => `${x.role === "user" ? "사용자" : "스타일리스트"}: ${x.text}`).join("\n")}` : "",
      `[질문] ${question}`,
      "답:",
    ].filter(Boolean).join("\n\n");
  }

  /** 근거 없이 (v4.3 방식) — 품질 시험에서 비교용 */
  function plainPrompt(question, facts) {
    return `너는 한국어로 짧게(4문장 이내) 답하는 옷 코디 도우미야. 사용자의 옷장: ${facts.types.join(", ")}. 사용자 질문: "${question}"`;
  }

  // ===================================================================
  // ③ 자동 점검 (0~100점)
  // ===================================================================
  const BUY = /(사면|사세요|사 보|사도|구매|장만|추천해요|추천드|있으면|없으니|없어서|없지만|새로|무신사|들이면|마련)/;
  const NEG = /(말고|빼고|대신|피하|안\s*입|입지\s*마|추천하지|비추|않)/;
  const splitSentences = (t) => String(t).split(/(?<=[.!?。\n])\s*|(?<=요)\s+(?=[가-힣A-Z0-9①-⑤■•\-])/).map((x) => x.trim()).filter(Boolean);

  /**
   * @param {string} answer
   * @param {{types:string[], avoid:string[], feels?:number[]}} facts
   * @returns {{score:number, checks:Array<{key,name,ok,weight,note}>, critical:string[]}}
   */
  function checkAnswer(answer, facts) {
    const text = String(answer || "").trim();
    const sentences = splitSentences(text);
    const checks = [];
    const add = (key, name, ok, weight, note = "") => checks.push({ key, name, ok, weight, note });

    // 1) 지어낸 옷: 옷장에 없는 종류를 '가진 옷'처럼 말했나 (그 문장에 '사면·구매…' 같은 말이 없으면)
    const owned = new Set(facts.types || []);
    const invented = new Set();
    for (const s of sentences) {
      for (const r of P().findRefs(s).filter((x) => !x.roleOnly)) {
        if (r.types.some((t) => owned.has(t))) continue;
        if (BUY.test(s) || NEG.test(s) || /\?/.test(s)) continue;
        invented.add(r.word);
      }
    }
    add("invented", "옷장에 없는 옷을 가진 것처럼 말하지 않음", !invented.size, 30, invented.size ? [...invented].join(", ") : "");

    // 2) 안 입는 옷을 추천하지 않음
    const avoidHit = [];
    for (const label of facts.avoid || []) {
      const word = label.replace(/\(.*\)/, "");
      for (const s of sentences) if (s.includes(word) && !NEG.test(s)) avoidHit.push(word);
    }
    add("avoid", "안 입는 옷을 추천하지 않음", !avoidHit.length, 15, [...new Set(avoidHit)].join(", "));

    // 3) 기온 숫자가 그날 날씨와 맞음 (±4°)
    const temps = [...text.matchAll(/(-?−?\d{1,2}(?:\.\d)?)\s*(°|도|℃)/g)].map((m) => Number(m[1].replace("−", "-")));
    if (facts.feels && facts.feels.length && temps.length) {
      const lo = Math.min(...facts.feels) - 4, hi = Math.max(...facts.feels) + 4;
      const bad = temps.filter((t) => t < lo || t > hi);
      add("temp", "기온 숫자가 날씨와 맞음", !bad.length, 15, bad.length ? `${bad.join("°, ")}° (날씨 ${Math.round(lo + 4)}~${Math.round(hi - 4)}°)` : "");
    } else add("temp", "기온 숫자가 날씨와 맞음", true, 15, temps.length ? "날씨 근거 없음" : "숫자 없음");

    // 4) 결론 먼저 (첫 문장 80자 이내)
    const first = sentences[0] || "";
    add("lead", "첫 문장에 결론 (80자 이내)", first.length > 0 && first.length <= 80, 10, `${first.length}자`);
    // 5) 길이 (450자 · 8문장 이내)
    add("length", "짧게 (450자·8문장 이내)", text.length <= 450 && sentences.length <= 8, 10, `${text.length}자 · ${sentences.length}문장`);
    // 6) 한국어
    const hangul = (text.match(/[가-힣]/g) || []).length, latin = (text.match(/[A-Za-z]/g) || []).length;
    add("korean", "한국어로 답함", hangul > 0 && hangul / Math.max(1, hangul + latin) >= 0.85, 10);
    // 7) 내 옷을 근거로 씀 (가진 종류를 하나 이상 말함) — 되묻는 답이면 통과
    const usesMine = P().findRefs(text).some((r) => !r.roleOnly && r.types.some((t) => owned.has(t)));
    const asks = /\?$/.test(text) || (sentences.length <= 2 && /\?/.test(text));
    add("mine", "내 옷을 근거로 씀 (되묻는 답은 통과)", usesMine || asks, 10);

    const total = checks.reduce((s, c) => s + c.weight, 0);
    const score = Math.round((checks.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) / total) * 100);
    const critical = checks.filter((c) => !c.ok && (c.key === "invented" || c.key === "avoid")).map((c) => `${c.name.replace(/않음$/, "않아야 해")}: ${c.note}`);
    return { score, checks, critical };
  }

  /** 점검에서 걸린 점을 고쳐 다시 쓰게 하는 덧말 */
  function retryNote(check) {
    const bad = check.checks.filter((c) => !c.ok);
    return `\n\n[앞 답의 문제 — 고쳐서 다시 답해]\n${bad.map((c) => `- ${c.name}${c.note ? ` (${c.note})` : ""}`).join("\n")}`;
  }

  // ===================================================================
  // ④ AI 없이 근거로 만드는 답
  // ===================================================================
  function factsAnswer(question, f) {
    const lines = [];
    if (f.pick) lines.push(`${f.pick.replace(/^앱이 고른 /, "").replace(/ 코디:/, " 코디는")}예요.`);
    else lines.push(`옷장 ${f.count}벌 기준으로 말씀드릴게요.`);
    if (f.weather) lines.push(`날씨: ${f.weather}.`);
    if (f.body) lines.push(`${f.body}.`);
    if (f.gaps && f.gaps.length && /(사|살|구매|쇼핑|부족|필요|새)/.test(question)) lines.push(`옷장 빈자리는 ${f.gaps.join(" / ")} 순서예요.`);
    lines.push("더 자세한 건 '내일 출근룩', '네이비 로퍼 어때?', '새 옷으로 추천해줘'처럼 물어봐 주세요.");
    return lines.join("\n");
  }

  // ===================================================================
  // ⑤ 품질 시험 질문 (정해진 말이 아닌 자유 질문들)
  // ===================================================================
  const EVAL_QUESTIONS = [
    "겨울에 내 옷으로 덜 심심하게 입으려면 어떻게 해?",
    "출근할 때 좀 단정해 보이고 싶어",
    "오늘 저녁에 친구 만나는데 뭐가 나을까",
    "내 옷장에서 제일 활용도 높은 옷이 뭐야?",
    "무채색만 입어서 지겨운데 포인트 주는 법 알려줘",
    "아침엔 춥고 낮엔 더운데 어떻게 입어야 돼?",
    "패딩 말고 따뜻하게 입을 방법 없어?",
    "주말에 뭐 입지?",
    "소개팅 갈 때 입을 만한 조합 있어?",
    "옷장에 뭐가 부족한 것 같아?",
    "신발이 다 비슷한데 하나 산다면?",
    "경량패딩 하나 사면 어때?",
  ];

  WS.core.answer = { buildFacts, factsText, RULES, EXAMPLES, buildPrompt, plainPrompt, checkAnswer, retryNote, factsAnswer, EVAL_QUESTIONS, splitSentences };
})();

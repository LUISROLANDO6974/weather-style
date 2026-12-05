/* =====================================================================
 * core/ai_logic.js — AI 스타일리스트의 순수 로직
 *   - RouterAgent : 여러 경로를 차례로 시도, 고장 난 경로는 차단했다가 스스로 복구 (core/router.py)
 *   - TrendIndex  : 트렌드 자료 TF-IDF 검색 — RAG 의 '검색' 단계 (core/trend_rag.py)
 *   - 규칙 기반 코디 평가, LLM 지시문, VLM 응답 해석 (core/stylist.py)
 *   - CLIP 점수 계산 (코사인 유사도 → softmax) — 파이썬 CLIPModel.logits_per_image 와 같은 식
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const W = WS.core.weather;

  const round3 = (x) => Math.round(x * 1000) / 1000;
  const fmt0 = (v) => { const r = Math.round(Number(v)); return String(r === 0 ? 0 : r); };   // '-0' 대신 '0'

  // ===================================================================
  // 라우터 에이전트
  // ===================================================================
  /**
   * 경로(provider) 하나: { name, fn, local, sendsPhoto, ready }
   *   fn    : 성공하면 값을 돌려주고 실패하면 예외를 던지는 (async) 함수
   *   ready : 빠른 사전 점검 (설치·키 여부) — 없으면 항상 시도
   */
  class RouterAgent {
    constructor({ cooldown = 120, failThreshold = 2, clock = () => Date.now() / 1000 } = {}) {
      this.cooldown = cooldown;
      this.failThreshold = failThreshold;
      this.now = clock;           // 테스트에서 시간을 바꿔 끼울 수 있게
      this.health = {};
      this.log = [];
    }

    _health(name) {
      if (!this.health[name]) this.health[name] = { ok: 0, fails: 0, blockedUntil: 0, lastMs: null, lastError: "" };
      return this.health[name];
    }

    isBlocked(name) { return this._health(name).blockedUntil > this.now(); }

    /** providers 를 순서대로 시도해 처음 성공한 결과 → { value, provider, trace, ok } */
    async run(task, providers, args = [], { privacy = false } = {}) {
      const trace = [];
      for (const p of providers) {
        const h = this._health(p.name);
        if (privacy && p.sendsPhoto && !p.local) {
          trace.push([p.name, "건너뜀 — 프라이버시 모드(사진 외부 전송 차단)"]);
          continue;
        }
        if (this.isBlocked(p.name)) {
          const left = Math.floor(h.blockedUntil - this.now()) + 1;
          trace.push([p.name, `건너뜀 — 장애 감지로 일시 차단 중 (${left}초 뒤 재시도)`]);
          continue;
        }
        if (p.ready) {
          let ok = false;
          try { ok = Boolean(await p.ready()); } catch (e) { ok = false; }
          if (!ok) { trace.push([p.name, "건너뜀 — 사용 불가 (미설치·미실행·키 없음)"]); continue; }
        }
        const started = this.now();
        let value;
        try {
          value = await p.fn(...args);
          if (value === null || value === undefined || value === "") throw new Error("빈 응답");
        } catch (e) {                      // 어떤 오류든 다음 경로로 우회
          h.fails += 1;
          h.lastError = `${(e && e.name) || "Error"}: ${String((e && e.message) || e).slice(0, 100)}`;
          if (h.fails >= this.failThreshold) h.blockedUntil = this.now() + this.cooldown;
          trace.push([p.name, `실패 → 우회 (${h.lastError})`]);
          continue;
        }
        const ms = Math.round((this.now() - started) * 1000);
        Object.assign(h, { ok: h.ok + 1, fails: 0, blockedUntil: 0, lastMs: ms, lastError: "" });
        trace.push([p.name, `성공 (${ms}ms)`]);
        this._writeLog(task, p.name, trace);
        return { value, provider: p.name, trace, ok: true };
      }
      this._writeLog(task, "없음", trace);
      return { value: null, provider: "없음", trace, ok: false };
    }

    _writeLog(task, used, trace) {
      const t = new Date();
      const time = [t.getHours(), t.getMinutes(), t.getSeconds()].map((v) => String(v).padStart(2, "0")).join(":");
      const steps = trace.map(([name, msg]) => `${name}[${msg.split(" ")[0]}]`).join(" → ");
      this.log.unshift({ "시각": time, "작업": task, "사용 경로": used, "과정": steps });
      this.log.length = Math.min(this.log.length, 60);
    }

    statusRows() {
      return Object.entries(this.health).map(([name, h]) => ({
        "경로": name,
        "상태": this.isBlocked(name) ? "차단 중" : h.ok ? "정상" : "대기",
        "성공": h.ok, "연속 실패": h.fails, "최근 응답(ms)": h.lastMs ?? "-", "최근 오류": h.lastError,
      }));
    }

    reset() { this.health = {}; this.log = []; }
  }

  // ===================================================================
  // 트렌드 검색 (TF-IDF) — 형태소 분석기 없이 '단어 + 글자 2개 묶음'을 씁니다.
  // ===================================================================
  const TITLE_TAG_WEIGHT = 2;

  function tokenize(text) {
    const words = String(text).toLowerCase().match(/[가-힣a-z0-9]+/g) || [];
    const tokens = [...words];
    for (const w of words) for (let i = 0; i < w.length - 1; i++) tokens.push(w.slice(i, i + 2));
    return tokens;
  }

  const counter = (arr) => { const m = new Map(); for (const t of arr) m.set(t, (m.get(t) || 0) + 1); return m; };

  function docText(doc) {
    const head = `${doc.title || ""} ${(doc.tags || []).join(" ")} `;
    return head.repeat(TITLE_TAG_WEIGHT) + String(doc.text || "");
  }

  class TrendIndex {
    constructor(docs) {
      this.docs = [...docs];
      this.tf = this.docs.map((d) => counter(tokenize(docText(d))));
      const df = new Map();
      for (const tf of this.tf) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
      const n = Math.max(this.docs.length, 1);
      this.idf = new Map([...df].map(([t, c]) => [t, Math.log((n + 1) / (c + 1)) + 1]));
      this.norm = this.tf.map((tf) => this._length(tf));
    }

    _length(tf) {
      let s = 0;
      for (const [t, f] of tf) s += (f * (this.idf.get(t) || 0)) ** 2;
      return Math.sqrt(s) || 1.0;
    }

    /** → [[유사도, 문서], ...] 높은 순. 겹치는 말이 없는 문서는 제외 */
    search(query, k = 3) {
      const q = counter(tokenize(query));
      const qLen = this._length(q);
      const scored = [];
      this.tf.forEach((tf, i) => {
        let dot = 0;
        for (const [t, f] of q) if (tf.has(t)) dot += f * tf.get(t) * this.idf.get(t) ** 2;
        if (dot > 0) scored.push([round3(dot / (qLen * this.norm[i])), this.docs[i]]);
      });
      scored.sort((a, b) => b[0] - a[0]);
      return scored.slice(0, k);
    }
  }

  function weatherKeywords(feels, rain, wind) {
    const words = feels >= 23 ? ["여름", "더움"] : feels >= 12 ? ["봄가을", "쌀쌀"] : ["겨울", "추움"];
    if (rain) words.push("비");
    if (wind >= 6) words.push("바람");
    return words;
  }

  function buildQuery(facts, occasion, style, feels, rain, wind) {
    const parts = [occasion || "", style || "", ...weatherKeywords(feels, rain, wind)];
    for (const f of facts) parts.push(f["종류"], f["색상"], f["소재"], f["핏"], f["스타일"]);
    return parts.filter((p) => p && p !== "미확인").join(" ");
  }

  // ===================================================================
  // 코디 평가 (규칙 기반 — 외부 AI가 모두 막혀도 항상 답을 만듦)
  // ===================================================================
  const UNKNOWN = "미확인";
  const HUMID_PERCENT = 75;
  const VLM_FIELDS = ["소재", "핏", "스타일", "한줄평"];
  const VLM_PROMPT =
    "너는 패션 전문가다. 사진 속 옷 한 벌을 보고 아래 JSON만 한국어로 출력해라. 다른 문장은 쓰지 마라.\n" +
    '{"소재": "예: 울/면/데님/나일론/린넨", "핏": "예: 오버핏/레귤러/슬림/와이드", ' +
    '"스타일": "예: 미니멀/스트릿/포멀/스포티/캐주얼", "한줄평": "이 옷의 특징과 어울리는 날씨를 한 문장으로"}';

  function parseVlmJson(text) {
    const m = String(text).match(/\{[\s\S]*\}/);
    if (!m) throw new Error("JSON이 없는 응답");
    const data = JSON.parse(m[0]);
    if (!data || typeof data !== "object" || !VLM_FIELDS.some((k) => k in data)) throw new Error("필요한 항목이 없는 응답");
    return Object.fromEntries(VLM_FIELDS.map((k) => [k, String(data[k] || UNKNOWN).trim()]));
  }

  function garmentFacts(item, role = "") {
    const vlm = item.vlm || {};
    return {
      "역할": role || item.category || "",
      "종류": item.type || UNKNOWN,
      "색상": C.COLOR_NAME_KO[WS.core.shopping.colorKey(item)] || "기본색",
      "두께": item.thickness || UNKNOWN,
      "소재": vlm["소재"] || UNKNOWN,
      "핏": vlm["핏"] || UNKNOWN,
      "스타일": vlm["스타일"] || UNKNOWN,
    };
  }

  function outfitFacts(outfit, dress = null) {
    if (dress && !outfit["상의"] && !outfit["하의"]) return [garmentFacts(dress, "원피스")];
    return C.OUTFIT_ROLES.filter((r) => outfit[r]).map((r) => garmentFacts(outfit[r], r));
  }

  const label = (f) => `${f["색상"]} ${f["종류"]}`.trim();
  const unique = (arr) => [...new Set(arr)];

  function colorHarmony(colors) {
    const cs = colors.filter((c) => c && c !== UNKNOWN);
    if (cs.length < 2) return "";
    const bold = unique(cs.filter((c) => !C.NEUTRAL_COLORS_KO.includes(c)));
    if (!bold.length) return `${unique(cs).join("·")} 조합은 기본색끼리라 톤온톤으로 자연스럽습니다.`;
    if (bold.length === 1) return `${bold[0]} 하나가 포인트가 되고 나머지 색이 받쳐 주는 안정적인 조합입니다.`;
    return `${bold.join("·")}처럼 포인트 색이 여러 개라 산만할 수 있습니다. 하나는 기본색으로 바꿔 보세요.`;
  }

  function weatherFitNotes(facts, feels, humidity) {
    const notes = [];
    for (const f of facts) {
      const target = f["역할"] ? W.thicknessForTemp(feels, f["역할"]) : null;
      const thick = f["두께"];
      if (target && W.THICKNESS_ORDER.includes(thick) && thick !== target) {
        const gap = W.isAdjacentThickness(thick, target) ? "조금 " : "꽤 ";
        const hotter = W.THICKNESS_ORDER.indexOf(thick) > W.THICKNESS_ORDER.indexOf(target);
        notes.push(`'${label(f)}'은(는) 체감 ${fmt0(feels)}°C에 ${gap}${hotter ? "두꺼워 더울" : "얇아 추울"} 수 있습니다.`);
      }
      if (humidity >= HUMID_PERCENT && C.HEAVY_MATERIALS.some((m) => f["소재"].includes(m))) {
        notes.push(`'${label(f)}'은(는) ${f["소재"]} 소재라 습도 ${fmt0(humidity)}%인 오늘은 무겁고 눅눅해 보일 수 있습니다.`);
      }
    }
    return notes;
  }

  function trendLine(facts, hits) {
    if (!hits.length) return "";
    const doc = hits[0][1];
    const words = new Set([...(doc.tags || []), doc.title || ""]);
    const match = facts.find((f) => [...words].some((w) => w && [f["종류"], f["색상"], f["스타일"], f["핏"], f["소재"]].includes(w)));
    const first = String(doc.text || "").split(".")[0].trim();
    let line = `트렌드 참고 [1] 『${doc.title}』: ${first}.`;
    if (match) line += ` 오늘 코디의 '${label(match)}'이(가) 이 흐름에 맞습니다.`;
    return line;
  }

  /** LLM 없이 만드는 코디 평가. weather: {feels, humidity, rainProb, wind} */
  function ruleBasedAdvice(facts, weather, hits) {
    const { feels, humidity } = weather;
    const lines = weatherFitNotes(facts, feels, humidity);
    if (!lines.length && facts.length) lines.push(`체감 ${fmt0(feels)}°C·습도 ${fmt0(humidity)}%에 두께가 잘 맞는 코디입니다.`);
    if ((weather.rainProb || 0) >= 60) lines.push("비 올 확률이 높으니 밝은 색 하의와 젖기 쉬운 신발은 피하는 게 좋습니다.");
    const harmony = colorHarmony(facts.map((f) => f["색상"]));
    if (harmony) lines.push(harmony);
    const trend = trendLine(facts, hits);
    if (trend) lines.push(trend);
    return lines.length ? lines.map((s) => `- ${s}`).join("\n") : "- 평가할 옷이 없습니다.";
  }

  function buildAdvicePrompt(facts, weather, occasion, style, hits) {
    const closet = facts.map((f) =>
      `- ${f["역할"]}: ${f["종류"]} / 색 ${f["색상"]} / 두께 ${f["두께"]} / 소재 ${f["소재"]} / 핏 ${f["핏"]}`).join("\n") || "(없음)";
    const context = hits.map(([, d], i) => `[${i + 1}] ${d.title}: ${d.text}`).join("\n") || "(없음)";
    return "너는 패션 어드바이저다. 아래 자료만 근거로 한국어 4~5문장으로 답해라.\n" +
      `[날씨] 체감 ${fmt0(weather.feels)}°C, 습도 ${fmt0(weather.humidity)}%, ` +
      `강수확률 ${fmt0(weather.rainProb || 0)}%, 바람 ${Number(weather.wind || 0).toFixed(1)}m/s\n` +
      `[상황] ${occasion} / [스타일] ${style}\n[오늘 코디]\n${closet}\n[참고 트렌드 자료]\n${context}\n` +
      "1) 이 코디가 오늘 기온·습도에 맞는지 소재와 두께를 근거로 평가하고 " +
      "2) 색 조합이 어울리는지 말하고 " +
      "3) 참고 트렌드 자료 중 하나를 [번호]로 인용해 오늘 코디의 옷과 연결해 추천해라. " +
      "'미확인'인 항목은 추측하지 말고, 자료에 없는 유행은 지어내지 마라.";
  }

  // ===================================================================
  // CLIP 점수 계산 — logits = 100 × cos(이미지, 문장) → softmax → 확률 높은 순
  // ===================================================================
  function normalize(vec) {
    let s = 0;
    for (const v of vec) s += v * v;
    const n = Math.sqrt(s) || 1;
    return Array.from(vec, (v) => v / n);
  }

  function softmax(xs) {
    const m = Math.max(...xs);
    const ex = xs.map((x) => Math.exp(x - m));
    const sum = ex.reduce((a, b) => a + b, 0);
    return ex.map((e) => e / sum);
  }

  /**
   * @param {number[]} imageEmb  이미지 임베딩 (정규화 전/후 무관)
   * @param {number[][]} textEmbs 라벨별 문장 임베딩
   * @param {string[]} labels
   * @returns {Array<[string, number]>} [라벨, 확률] 높은 순
   */
  function rankLabels(imageEmb, textEmbs, labels, logitScale = 100) {
    const img = normalize(imageEmb);
    const logits = textEmbs.map((t) => logitScale * normalize(t).reduce((s, v, i) => s + v * img[i], 0));
    const probs = softmax(logits);
    return labels.map((l, i) => [l, probs[i]]).sort((a, b) => b[1] - a[1]);
  }

  /** 분류 결과를 파이썬 버전 wardrobe.json 과 같은 형식으로 */
  function classificationResult(typeRanked, thickRanked) {
    const top3 = (r) => r.slice(0, 3).map(([label, score]) => ({ label, score }));
    const [type, typeScore] = typeRanked[0];
    const [thickness, thicknessScore] = thickRanked[0];
    return {
      type, type_score: typeScore, type_top3: top3(typeRanked),
      thickness, thickness_score: thicknessScore, thickness_top3: top3(thickRanked),
      category: W.categoryOf(type),
    };
  }

  function manualClassification(type, thickness) {
    return {
      type, type_score: 1.0, type_top3: [], thickness, thickness_score: 1.0, thickness_top3: [],
      category: W.categoryOf(type),
    };
  }

  WS.core.router = { RouterAgent };
  WS.core.trends = { tokenize, TrendIndex, weatherKeywords, buildQuery };
  WS.core.stylist = {
    UNKNOWN, VLM_PROMPT, parseVlmJson, garmentFacts, outfitFacts, colorHarmony, weatherFitNotes,
    ruleBasedAdvice, buildAdvicePrompt,
  };
  WS.core.clip = { normalize, softmax, rankLabels, classificationResult, manualClassification };
})();

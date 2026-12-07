/* =====================================================================
 * services/ai_services.js — AI 호출 창구 + 라우터 경로 구성
 *   (파이썬 버전 services/ai_providers.py + services/ai_stylist.py + image_generator 의 라우터 부분)
 *
 * 각 기능은 '경로 목록'을 만들어 RouterAgent 에게 맡깁니다.
 *   옷 분석(VLM) : 로컬 VLM(Ollama) → 클라우드 VLM(Pollinations)          → 없으면 분석 보류
 *   코디 평가    : 로컬 LLM(Ollama) → 클라우드 LLM(Pollinations) → 로컬 규칙 엔진 (항상 성공)
 *   착장샷       : Pollinations(키 없음) → 실제 옷 사진 보드 (이 PC 안에서 만듦)
 * 프라이버시 모드에서는 옷 사진을 클라우드로 보내는 경로를 라우터가 건너뜁니다.
 * 코디 평가·착장샷은 사진이 아니라 글자(종류·색·소재)만 보냅니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const { images } = WS.services;

  const VISION_MODEL_HINTS = ["vision", "llava", "gemma3", "qwen2.5vl", "qwen3-vl", "minicpm-v", "moondream", "llama4", "mistral-small3"];
  const RECOMMENDED_VISION_MODEL = "llama3.2-vision";

  const NAMES = {
    LOCAL_VLM: "로컬 VLM (Ollama)", CLOUD_VLM: "클라우드 VLM (Pollinations)",
    LOCAL_LLM: "로컬 LLM (Ollama)", CLOUD_LLM: "클라우드 LLM (Pollinations)", RULE: "로컬 규칙 엔진",
    IMG_CLOUD: "Pollinations 이미지 (키 없음)", IMG_BOARD: "실제 옷 사진 보드 (이 PC)",
  };

  async function fetchWithTimeout(url, options = {}, sec = 30) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), sec * 1000);
    try {
      const res = await fetch(url, { ...options, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } finally {
      clearTimeout(t);
    }
  }

  async function resizeToBase64(blob, maxSide) {
    const bmp = await images.loadBitmap(blob);
    const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85).split(",")[1];
  }

  // -------------------------------------------------------------------
  // 로컬: Ollama (이 PC에 설치돼 있을 때만)
  // -------------------------------------------------------------------
  // 크롬은 웹페이지가 내 PC(localhost)에 접속하려 하면 허락을 묻기도 하므로,
  // 사용자가 사이드바에서 'Ollama 사용'을 켰을 때만 접속을 시도합니다.
  const options = { useOllama: false };
  const modelCache = { at: 0, models: [] };
  async function ollamaModels() {
    if (!options.useOllama) return [];
    if (Date.now() - modelCache.at < 30000) return modelCache.models;
    let models = [];
    try {
      const res = await fetchWithTimeout(`${cfg.OLLAMA_URL}/api/tags`, {}, 1.5);
      models = ((await res.json()).models || []).map((m) => m.name);
    } catch (e) { models = []; }
    Object.assign(modelCache, { at: Date.now(), models });
    return models;
  }
  const ollamaVisionModel = async () => (await ollamaModels()).find((m) => VISION_MODEL_HINTS.some((h) => m.toLowerCase().includes(h))) || null;
  const ollamaTextModel = async () => (await ollamaVisionModel()) || (await ollamaModels())[0] || null;

  async function ollamaChat(prompt, blob = null) {
    const model = blob ? await ollamaVisionModel() : await ollamaTextModel();
    if (!model) throw new Error("사용할 수 있는 Ollama 모델이 없습니다.");
    const message = { role: "user", content: prompt };
    if (blob) message.images = [await resizeToBase64(blob, 768)];
    const res = await fetchWithTimeout(`${cfg.OLLAMA_URL}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [message], stream: false, options: { temperature: 0.4 } }),
    }, cfg.OLLAMA_TIMEOUT_SEC);
    return String((await res.json()).message.content || "").trim();
  }

  // -------------------------------------------------------------------
  // 클라우드: Pollinations (키 없는 공개 주소)
  // -------------------------------------------------------------------
  async function pollinationsChat(prompt, blob = null) {
    let content = prompt;
    if (blob) {
      content = [{ type: "text", text: prompt },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64," + (await resizeToBase64(blob, 512)) } }];
    }
    const res = await fetchWithTimeout(cfg.POLLINATIONS_TEXT_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai", messages: [{ role: "user", content }] }),
    }, cfg.CLOUD_TIMEOUT_SEC);
    return String((await res.json()).choices[0].message.content || "").trim();
  }

  const lastImageCall = { at: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** 글(프롬프트) → 이미지 주소. 키 없는 요청은 15초에 1번만 되므로 간격을 지킵니다. */
  async function pollinationsImage(prompt) {
    const wait = cfg.POLLINATIONS_MIN_INTERVAL_SEC * 1000 - (Date.now() - lastImageCall.at);
    if (wait > 0) await sleep(wait);
    lastImageCall.at = Date.now();
    const url = `${cfg.POLLINATIONS_IMAGE_URL}${encodeURIComponent(prompt.slice(0, 900))}` +
      `?width=768&height=1024&nologo=true&seed=${Math.floor(Date.now() / 1000) % 100000}`;
    await new Promise((resolve, reject) => {           // <img> 로 불러오면 사진이 아닌 글만 전송됨
      const img = new Image();
      const timer = setTimeout(() => { img.src = ""; reject(new Error("응답 시간 초과")); }, 90000);
      img.onload = () => { clearTimeout(timer); resolve(); };
      img.onerror = () => { clearTimeout(timer); reject(new Error("이미지를 받지 못함")); };
      img.src = url;
    });
    return { src: url, kind: "ai" };
  }

  // -------------------------------------------------------------------
  // 라우터 (앱 전체에서 하나)
  // -------------------------------------------------------------------
  const router = new WS.core.router.RouterAgent({ cooldown: cfg.ROUTER_COOLDOWN_SEC, failThreshold: cfg.ROUTER_FAIL_THRESHOLD });
  const ST = WS.core.stylist;

  // ① VLM 옷 분석 — 소재·핏·스타일·한줄평
  function visionProviders() {
    return [
      { name: NAMES.LOCAL_VLM, local: true, sendsPhoto: true, ready: async () => Boolean(await ollamaVisionModel()),
        fn: async (blob) => ST.parseVlmJson(await ollamaChat(ST.VLM_PROMPT, blob)) },
      { name: NAMES.CLOUD_VLM, sendsPhoto: true,
        fn: async (blob) => ST.parseVlmJson(await pollinationsChat(ST.VLM_PROMPT, blob)) },
    ];
  }

  /** 옷 사진 분석 → 성공하면 item.vlm 에 넣음 (저장은 호출한 쪽에서) */
  async function analyzeItem(item, blob, { privacy = true } = {}) {
    const result = await router.run("옷 분석(VLM)", visionProviders(), [blob], { privacy });
    if (result.ok) item.vlm = { ...result.value, "분석경로": result.provider };
    return result;
  }

  // ①-1 👀 "이 옷 어때?" 사진 보기 (v4.9) — 소재·핏·디자인·격식까지. 프라이버시 모드면 로컬 AI(Ollama)만
  async function lookAtItem(blob, { privacy = true } = {}) {
    const J = WS.core.judge;
    const providers = [
      { name: NAMES.LOCAL_VLM, local: true, sendsPhoto: true, ready: async () => Boolean(await ollamaVisionModel()),
        fn: async (b) => J.parseLook(await ollamaChat(J.lookPrompt(), b)) },
      { name: NAMES.CLOUD_VLM, sendsPhoto: true,
        fn: async (b) => J.parseLook(await pollinationsChat(J.lookPrompt(), b)) },
    ];
    return router.run("이 옷 어때(사진 보기)", providers, [blob], { privacy });
  }

  // ② 트렌드 RAG 코디 평가
  function textProviders() {
    return [
      { name: NAMES.LOCAL_LLM, local: true, ready: async () => Boolean(await ollamaTextModel()), fn: (prompt) => ollamaChat(prompt) },
      { name: NAMES.CLOUD_LLM, fn: (prompt) => pollinationsChat(prompt) },
      { name: NAMES.RULE, local: true, fn: async (prompt, fallback) => fallback },
    ];
  }

  /** weather: {feels, humidity, rainProb, wind} → {text, provider, trace, hits, query} */
  async function adviseOutfit(outfit, dress, weather, occasion, style) {
    const facts = ST.outfitFacts(outfit, dress);
    const query = WS.core.trends.buildQuery(facts, occasion, style, weather.feels, (weather.rainProb || 0) >= 60, weather.wind || 0);
    const hits = WS.services.trends.search(query);                         // 검색(Retrieval)
    const fallback = ST.ruleBasedAdvice(facts, weather, hits);
    const prompt = ST.buildAdvicePrompt(facts, weather, occasion, style, hits);
    const result = await router.run("코디 평가(RAG)", textProviders(), [prompt, fallback]);   // 생성(Generation)
    return { text: result.value || fallback, provider: result.provider, trace: result.trace, hits, query };
  }

  // ②-1 대화창에서 알아듣지 못한 말 → 글자만 보내 짧은 답 (옷 사진은 보내지 않음)
  async function freeChat(prompt, fallback = "") {
    const result = await router.run("대화(자유 질문)", textProviders(), [prompt, fallback]);
    return { text: result.value || fallback, provider: result.provider, trace: result.trace };
  }

  // ③ 착장샷
  async function generateLookshot(prompt, boardBlobs) {
    const providers = [
      { name: NAMES.IMG_CLOUD, fn: () => pollinationsImage(prompt) },
      { name: NAMES.IMG_BOARD, local: true, fn: async () => {
        const src = await images.buildOutfitBoard(boardBlobs);
        return src ? { src, kind: "board" } : null;
      } },
    ];
    return router.run("착장샷 이미지", providers);
  }

  WS.services.ai = {
    NAMES, RECOMMENDED_VISION_MODEL, router, options,
    resetOllamaCache: () => { modelCache.at = 0; },
    ollamaVisionModel, analyzeItem, lookAtItem, adviseOutfit, freeChat, generateLookshot,
    _providers: { ollamaChat, pollinationsChat, pollinationsImage },   // 테스트용
  };
})();

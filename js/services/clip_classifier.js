/* =====================================================================
 * services/clip_classifier.js — 브라우저 안에서 CLIP 으로 옷 종류·두께 자동 분류
 *   (파이썬 버전 services/clip_classifier.py 와 같은 문장·같은 계산)
 *
 * 파이썬 버전: PyTorch + transformers 로 PC에서 계산
 * 브라우저 버전: transformers.js + ONNX Runtime Web 으로 '이 PC의 브라우저 안에서' 계산
 *   - WebGPU(그래픽카드)를 쓸 수 있으면 그래픽카드로, 아니면 CPU(WebAssembly)로
 *   - 옷 사진은 외부로 전송되지 않습니다. 인터넷은 처음 한 번 모델 파일을 받을 때만 씁니다.
 *   - 받은 모델 파일은 브라우저 저장소(IndexedDB)에 보관해 다음부터는 바로 불러옵니다.
 *
 * 계산 방법 (파이썬 CLIPModel 과 동일)
 *   1) 라벨마다 'a photo of {영어 묘사}' 문장의 임베딩(숫자 벡터)을 구해 둡니다. (처음 1번)
 *   2) 사진의 임베딩을 구합니다.
 *   3) 100 × 코사인 유사도 → softmax → 확률이 가장 높은 라벨이 정답
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const C = WS.constants;
  const { idb } = WS.services;

  const TEXT_EMBED_KEY = "clip_text_embeds_v1";
  const SIZE_HINT = { webgpu: "약 400MB", wasm: "약 150MB" };   // 처음 1번 받는 모델 크기 (대략, 문장 모델 포함)

  const state = {
    status: "idle",          // idle | loading | ready | error
    device: null,            // "webgpu" | "wasm"
    note: "",                // 그래픽카드 실패 → CPU 전환 같은 안내
    error: "",
    progress: 0,             // 0~1
    progressText: "",
  };
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => { try { fn(state); } catch (e) { /* 화면 오류 무시 */ } });

  let lib = null, processor = null, visionModel = null, textEmbeds = null, loadPromise = null;

  // -------------------------------------------------------------------
  // 모델 파일 저장소 — transformers.js 의 '캐시' 자리에 IndexedDB 를 끼워 넣습니다.
  //   (USB 에서 연 파일(file://)은 브라우저 기본 캐시가 막혀 있을 수 있어서)
  // -------------------------------------------------------------------
  const modelCache = {
    async match(key) {
      const rec = await idb.get("model_cache", String(key));
      return rec ? new Response(rec.blob, { headers: rec.headers || {} }) : undefined;
    },
    async put(key, response) {
      const blob = await response.blob();
      await idb.set("model_cache", String(key), {
        blob, headers: { "content-type": response.headers.get("content-type") || "application/octet-stream", "content-length": String(blob.size) },
      });
    },
  };

  async function loadLibrary() {
    if (lib) return lib;
    lib = await import(cfg.TRANSFORMERS_URL);         // CDN 에서 transformers.js 불러오기
    lib.env.allowLocalModels = false;
    lib.env.useBrowserCache = false;
    lib.env.useCustomCache = true;
    lib.env.customCache = modelCache;
    return lib;
  }

  async function webgpuAvailable() {
    try {
      if (!globalThis.navigator || !navigator.gpu) return false;
      return Boolean(await navigator.gpu.requestAdapter());
    } catch (e) {
      return false;
    }
  }

  /** 여러 파일을 동시에 받을 때 진행률을 하나로 합칩니다. */
  function progressTracker(prefix) {
    const files = {};
    return (data) => {
      if (data.status !== "progress" || !data.file) return;
      files[data.file] = { loaded: data.loaded || 0, total: data.total || 0 };
      const loaded = Object.values(files).reduce((s, f) => s + f.loaded, 0);
      const total = Object.values(files).reduce((s, f) => s + f.total, 0);
      state.progress = total ? Math.min(1, loaded / total) : 0;
      state.progressText = `${prefix} ${(loaded / 1048576).toFixed(0)}MB / ${(total / 1048576).toFixed(0)}MB`;
      notify();
    };
  }

  const prompts = (mapping) => Object.values(mapping).map((desc) => cfg.CLIP_PROMPT_TEMPLATE.replace("{}", desc));
  const promptKey = () => JSON.stringify([cfg.CLIP_MODEL_ID, prompts(C.CLOTHING_TYPES), prompts(C.CLOTHING_THICKNESS)]);

  const rows = (tensor) => {
    const [n, d] = tensor.dims;
    return Array.from({ length: n }, (_, i) => Array.from(tensor.data.slice(i * d, (i + 1) * d)));
  };

  /** 라벨 문장 임베딩 — 한 번 계산해 저장해 두면 다음부터는 문장 모델을 불러올 필요가 없습니다. */
  async function loadTextEmbeds(T) {
    const saved = await idb.get("kv", TEXT_EMBED_KEY);
    if (saved && saved.key === promptKey()) return saved;

    state.progressText = "문장 모델 준비 중…"; notify();
    const tokenizer = await T.AutoTokenizer.from_pretrained(cfg.CLIP_MODEL_ID);
    const textModel = await T.CLIPTextModelWithProjection.from_pretrained(cfg.CLIP_MODEL_ID, {
      device: "wasm", dtype: "q8", progress_callback: progressTracker("문장 모델 받는 중"),
    });
    const embed = async (texts) => {
      const inputs = tokenizer(texts, { padding: true, truncation: true });
      const { text_embeds } = await textModel(inputs);
      return rows(text_embeds);
    };
    const result = {
      key: promptKey(),
      types: await embed(prompts(C.CLOTHING_TYPES)),
      thickness: await embed(prompts(C.CLOTHING_THICKNESS)),
    };
    await idb.set("kv", TEXT_EMBED_KEY, result);
    try { await textModel.dispose(); } catch (e) { /* 메모리 정리 실패는 무시 */ }
    return result;
  }

  async function loadVision(T, device) {
    const options = device === "webgpu" ? { device: "webgpu", dtype: "fp32" } : { device: "wasm", dtype: "q8" };
    return T.CLIPVisionModelWithProjection.from_pretrained(cfg.CLIP_MODEL_ID, {
      ...options, progress_callback: progressTracker(`사진 모델 받는 중 (${device === "webgpu" ? "그래픽카드" : "CPU"})`),
    });
  }

  /**
   * 모델을 준비합니다. (여러 번 불러도 한 번만 실행)
   * @param {"auto"|"webgpu"|"wasm"} preference
   */
  function ensureLoaded(preference = "wasm") {
    if (state.status === "ready") return Promise.resolve();
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      Object.assign(state, { status: "loading", error: "", note: "", progress: 0, progressText: "AI 라이브러리 불러오는 중…" });
      notify();
      try {
        const T = await loadLibrary();
        let device = preference === "wasm" ? "wasm" : (await webgpuAvailable()) ? "webgpu" : "wasm";
        if (preference === "webgpu" && device !== "webgpu") state.note = "이 PC는 WebGPU를 쓸 수 없어 CPU로 실행합니다.";
        textEmbeds = await loadTextEmbeds(T);
        processor = await T.AutoProcessor.from_pretrained(cfg.CLIP_MODEL_ID);
        try {
          visionModel = await loadVision(T, device);
        } catch (e) {
          if (device !== "webgpu") throw e;
          state.note = `그래픽카드(WebGPU)로 실행하지 못해 CPU로 바꿨습니다. (${String(e.message || e).slice(0, 80)})`;
          device = "wasm";
          visionModel = await loadVision(T, device);
        }
        Object.assign(state, { status: "ready", device, progress: 1, progressText: "" });
      } catch (e) {
        Object.assign(state, { status: "error", error: String((e && e.message) || e) });
        loadPromise = null;
        throw e;
      } finally {
        notify();
      }
    })();
    return loadPromise;
  }

  /** 사진 → 파이썬 classify_clothing() 과 같은 형식의 결과 */
  /** allowedTypes: 이 종류들 안에서만 고르기 (전신 사진을 나눠 '하의 칸'이면 하의 종류만) */
  async function classify(blob, preference = "wasm", { allowedTypes = null } = {}) {
    await ensureLoaded(preference);
    const T = lib;
    const image = await T.RawImage.fromBlob(blob);
    const inputs = await processor(image);
    let image_embeds;
    try {
      ({ image_embeds } = await visionModel(inputs));
    } catch (e) {
      if (state.device !== "webgpu") throw e;
      // 그래픽카드 계산 중 오류 → CPU로 한 번 더
      state.note = "그래픽카드 계산 중 오류가 나서 CPU로 바꿨습니다.";
      visionModel = await loadVision(T, "wasm");
      state.device = "wasm";
      notify();
      ({ image_embeds } = await visionModel(inputs));
    }
    const img = Array.from(image_embeds.data);
    const CL = WS.core.clip;
    const typeKeys = Object.keys(C.CLOTHING_TYPES);
    const keep = allowedTypes && allowedTypes.length ? typeKeys.map((k, i) => (allowedTypes.includes(k) ? i : -1)).filter((i) => i >= 0) : typeKeys.map((k, i) => i);
    const typeRanked = CL.rankLabels(img, keep.map((i) => textEmbeds.types[i]), keep.map((i) => typeKeys[i]), cfg.CLIP_LOGIT_SCALE);
    const thickRanked = CL.rankLabels(img, textEmbeds.thickness, Object.keys(C.CLOTHING_THICKNESS), cfg.CLIP_LOGIT_SCALE);
    return CL.classificationResult(typeRanked, thickRanked);
  }

  /** 저장해 둔 모델 파일 지우기 (저장 공간 확보용) */
  async function clearModelCache() {
    await idb.clear("model_cache");
    await idb.del("kv", TEXT_EMBED_KEY);
  }

  WS.services.clip = {
    state, SIZE_HINT, ensureLoaded, classify, clearModelCache, webgpuAvailable,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();

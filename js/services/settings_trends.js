/* =====================================================================
 * services/settings_trends.js — 설정(settings.json)과 트렌드 자료(trends.json) 저장
 *   (파이썬 버전 services/settings_store.py + services/trend_store.py)
 *
 * 폴더 모드면 폴더의 settings.json / trends.json 에, 아니면 이 브라우저에 저장합니다.
 * settings.json 에 파이썬 버전 전용 값(hf_token 등)이 있어도 지우지 않고 그대로 둡니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const C = WS.constants;
  const { local } = WS.services;
  const wardrobe = () => WS.services.wardrobe;

  // ===================================================================
  // 설정
  // ===================================================================
  const LOCAL_KEY = "ws_settings";
  const DEFAULTS = {
    sido: cfg.DEFAULT_SIDO, sigungu: cfg.DEFAULT_SIGUNGU,
    height_cm: cfg.DEFAULT_HEIGHT_CM, weight_kg: cfg.DEFAULT_WEIGHT_KG,
    privacy_mode: true,          // 옷 사진을 외부 AI 서버로 보내지 않음
    img_enabled: false,          // AI 착장샷 — 화질·색이 실제 옷과 달라 쓰지 않기로 함 (화면에서 뺌, 값만 보존)
    rec_method: "clo",           // 추천 방식: clo(보온력 모델 + 시간대별 겹쳐입기) | band(기존 기온→두께 구간)
    cutout_enabled: true,        // 코디 보드에서 옷 사진 배경 지우기 (화면용 사본만, 원본은 그대로)
    clip_device: "wasm",         // wasm(CPU, 기본) | webgpu(그래픽카드) | auto
    use_ollama: false,           // 이 PC에 Ollama(로컬 AI)가 설치돼 있을 때만 켜기
    use_personal_offset: true,   // 착용 기록으로 배운 내 체감 보정값을 추천에 반영
    drive_client_id: "",         // 구글 OAuth 클라이언트 ID (비어 있으면 constants.js 의 DRIVE_CLIENT_ID)
    drive_auto_upload: true,     // 옷을 저장하면 구글 드라이브에도 자동으로 올리기
  };
  const KEYS = Object.keys(DEFAULTS);

  function clean(s) {
    const out = { ...DEFAULTS };
    for (const k of KEYS) if (s && s[k] !== undefined && s[k] !== null) out[k] = s[k];
    out.height_cm = Number(out.height_cm) || DEFAULTS.height_cm;
    out.weight_kg = Number(out.weight_kg) || DEFAULTS.weight_kg;
    for (const k of ["privacy_mode", "img_enabled", "use_ollama", "use_personal_offset", "drive_auto_upload", "cutout_enabled"]) out[k] = Boolean(out[k]);
    if (!["clo", "band"].includes(out.rec_method)) out.rec_method = "clo";
    out.drive_client_id = String(out.drive_client_id || "").trim();
    if (!["auto", "webgpu", "wasm"].includes(out.clip_device)) out.clip_device = "wasm";
    try { WS.core.weather.getRegionInfo(out.sido, out.sigungu); } catch (e) { out.sido = DEFAULTS.sido; out.sigungu = DEFAULTS.sigungu; }
    return out;
  }

  const settingsStore = {
    async load() {
      let s = local.get(LOCAL_KEY, {});
      if (wardrobe().mode === "folder") {
        const fromFolder = await wardrobe().backend.readJson(cfg.SETTINGS_JSON);
        if (fromFolder && typeof fromFolder === "object") s = { ...s, ...fromFolder };
      }
      return clean(s);
    },
    async save(settings) {
      const s = clean(settings);
      local.set(LOCAL_KEY, s);
      if (wardrobe().mode === "folder") {
        const old = (await wardrobe().backend.readJson(cfg.SETTINGS_JSON)) || {};
        await wardrobe().backend.writeJson(cfg.SETTINGS_JSON, { ...old, ...s });
      }
      return s;
    },
    async clear() {
      local.remove(LOCAL_KEY);
      return { ...DEFAULTS };
    },
    DEFAULTS,
  };

  // ===================================================================
  // 트렌드 자료 (RAG 데이터베이스)
  // ===================================================================
  const TRENDS_LOCAL_KEY = "ws_trends";
  const seedDocs = () => C.SEED_TRENDS.map((d) => ({ ...d, source: C.SEED_SOURCE }));

  const trendStore = {
    docs: [],
    index: null,

    async load() {
      let docs = null;
      if (wardrobe().mode === "folder") docs = await wardrobe().backend.readJson(cfg.TRENDS_JSON);
      else docs = local.get(TRENDS_LOCAL_KEY, null);
      if (!Array.isArray(docs)) {
        docs = seedDocs();
        this.docs = docs;
        await this._save();
      }
      this.docs = docs.filter((d) => d && typeof d === "object");
      this.index = new WS.core.trends.TrendIndex(this.docs);
    },

    async _save() {
      try {
        if (wardrobe().mode === "folder") await wardrobe().backend.writeJson(cfg.TRENDS_JSON, this.docs);
        else local.set(TRENDS_LOCAL_KEY, this.docs);
      } catch (e) { /* 저장 실패해도 이번 실행에서는 메모리의 자료로 동작 */ }
      this.index = new WS.core.trends.TrendIndex(this.docs);
    },

    /** tags 는 쉼표로 구분한 문자열. 예: "카키, 셔츠, 봄가을, 출근" */
    async add(title, text, tags = "", source = "") {
      this.docs.push({
        title: title.trim(), text: text.trim(), source: source.trim(),
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      });
      await this._save();
    },

    async remove(i) {
      if (i >= 0 && i < this.docs.length) { this.docs.splice(i, 1); await this._save(); }
    },

    search(query, k = 3) { return this.index ? this.index.search(query, k) : []; },
  };

  WS.services.settings = settingsStore;
  WS.services.trends = trendStore;
})();

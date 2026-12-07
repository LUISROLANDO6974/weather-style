/* =====================================================================
 * ui/sidebar.js — 설정: 내 옷장 폴더, 지역 (+ 고급 설정: 추천 방식, 프라이버시, AI, 구글 드라이브)
 *   (파이썬 버전 ui/sidebar.py — 바뀌면 자동 저장)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const { h, caption, alert, button, select, checkbox, toast, errText } = WS.ui;
  const W = () => WS.core.weather;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;

  async function afterStorageChange(message) {
    await app().reloadForStorage();
    if (message) toast(message);
  }

  /** 폴더 고르기 (어느 폴더를 골라도 앱이 옷장 폴더를 찾아 연결 — services/wardrobe_store.js resolveFolder) */
  async function connectFolder() {
    const s = store();
    try {
      const note = await s.connectFolder();
      app().ui.folderProblem = null;
      const n = await s.browserItemCount();
      await afterStorageChange(note);
      if (n && s.mode === "folder" && !s.items.length) app().ui.offerCopy = n;
      app().refresh();
    } catch (e) {
      if (e && e.name === "AbortError") return;   // 선택 창을 닫음
      if (e && e.friendly) { app().ui.folderProblem = e.message; app().refresh(); return; }
      toast(`폴더 연결 실패: ${errText(e)}`);
    }
  }

  async function reconnectFolder() {
    try {
      if (await store().reconnectFolder()) await afterStorageChange(`📁 '${store().backend.label}' 옷장을 이어서 써요.`);
      else toast("폴더 사용을 허락하지 않았어요.");
    } catch (e) { toast(`다시 연결 실패: ${errText(e)} — '다른 폴더'로 다시 골라 주세요.`); }
  }

  const problemBox = () => (app().ui.folderProblem
    ? h("div", {}, alert("warn", app().ui.folderProblem), button("📁 다시 고르기", connectFolder, { kind: "primary", small: true }))
    : null);

  function storagePanel() {
    const s = store();
    const box = h("div", { class: "card storage" }, h("h3", {}, "👕 내 옷장"));
    const add = (...children) => WS.ui.append(box, children);   // null 은 건너뜀
    if (s.mode === "folder") {
      add(h("p", { class: "storage-now" }, `📁 `, h("b", {}, s.backend.label), ` · 옷 ${s.items.length}벌`),
        problemBox(),
        h("div", { class: "row" }, button("다른 폴더", connectFolder, { small: true })));
      if (app().ui.offerCopy) {
        add(alert("info", `이 브라우저에 저장해 둔 옷 ${app().ui.offerCopy}벌이 있어요. 이 폴더로 옮길까요?`),
          h("div", { class: "row" },
            button("폴더로 복사", async () => {
              const n = await s.copyBrowserItemsToFolder();
              app().ui.offerCopy = 0;
              toast(`${n}벌을 폴더로 복사했습니다.`);
              app().refresh();
            }, { kind: "primary", small: true }),
            button("그냥 두기", () => { app().ui.offerCopy = 0; app().refresh(); }, { small: true })));
      }
    } else if (s.pendingFolder) {
      add(h("p", { class: "storage-now" }, `📁 `, h("b", {}, s.pendingFolder.name)),
        button("📁 이어서 쓰기", reconnectFolder, { kind: "primary" }),
        caption("브라우저를 새로 켜면 보안 때문에 한 번 눌러 줘야 해요. 크롬이 물을 때 '항상 허용' 같은 선택지가 있으면 그걸 고르세요."),
        problemBox(),
        h("div", { class: "row" }, button("다른 폴더", connectFolder, { small: true })));
    } else if (s.folderSupported()) {
      add(caption(s.items.length ? `지금은 이 브라우저에만 저장돼요 (옷 ${s.items.length}벌).` : "옷장을 저장할 폴더를 골라 주세요."),
        button("📁 옷장 폴더 고르기", connectFolder, { kind: "primary" }),
        caption("구글 드라이브나 USB의 아무 폴더나 골라도 돼요. 쓰던 옷장이 안에 있으면 찾아서 연결하고, 없으면 새로 만들어요."),
        problemBox());
    } else {
      add(caption("이 브라우저에 저장돼요. 폴더 연결은 PC의 크롬·엣지에서 돼요. 다른 기기로 옮길 땐 '내 옷장' 탭의 백업 파일을 쓰세요."));
    }
    return box;
  }

  /** 브라우저를 다시 켰을 때 화면 위에 띄우는 '이어서 쓰기' 띠 (설정을 열지 않아도 되게) */
  WS.ui.folderBanner = () => {
    const s = store();
    if (s.mode === "folder" || !s.pendingFolder) return null;
    return h("div", { class: "sample-banner folder-banner" },
      h("span", {}, `📁 '${s.pendingFolder.name}' 옷장을 이어서 쓰려면 한 번 눌러 주세요.`),
      button("이어서 쓰기", reconnectFolder, { kind: "primary", small: true }));
  };
  WS.ui.connectFolder = connectFolder;

  let saveTimer = null;
  function update(patch, { rerender = true } = {}) {
    Object.assign(app().settings, patch);
    WS.services.ai.options.useOllama = app().settings.use_ollama;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => WS.services.settings.save(app().settings).catch((e) => toast(`설정 저장 실패: ${errText(e)}`)), 300);
    if (rerender) app().refresh();
  }

  function regionInputs(s) {
    const sidos = W().sidoOptions();
    const ui = app().ui;
    return h("details", { class: "region-details", open: Boolean(ui.regionOpen), ontoggle: (e) => { ui.regionOpen = e.target.open; } },
      h("summary", {}, `📍 ${s.sido} ${s.sigungu}`, h("span", { class: "caption" }, " · 바꾸기")),
      select(sidos, s.sido, (v) => update({ sido: v, sigungu: W().sigunguOptions(v)[0] }), { label: "시/도", id: "sel-sido" }),
      select(W().sigunguOptions(s.sido), s.sigungu, (v) => update({ sigungu: v }), { label: "시/군/구", id: "sel-sigungu" }),
      button("📍 내 위치로", () => WS.ui.views.useMyLocation(), { small: true }));
  }

  function recInputs(s) {
    return h("div", {},
      h("p", { class: "label" }, "👔 추천 방식"),
      select(["clo", "band"], s.rec_method, (v) => update({ rec_method: v }), { label: "코디 고르는 방법",
        format: (k) => ({ clo: "보온력 모델 (기본)", band: "기존: 기온 → 두께 구간" }[k]) }),
      caption(s.rec_method === "band" ? "기존 방식은 비교 실험용이에요. 착용 기록은 두 방식 모두 똑같이 쌓여요." : "아침·점심·저녁 체감온도와 내 착용 기록으로 배운 체감을 함께 써요."),
      checkbox("코디 보드에서 옷 사진 배경 지우기", s.cutout_enabled !== false, (v) => update({ cutout_enabled: v }),
        { help: "쇼핑몰 상품 사진처럼 배경이 한 가지 색일 때만 지워요. 원본 사진은 그대로 두고 화면용 사본만 만들어요." }));
  }

  function aiInputs(s) {
    const clip = WS.services.clip;
    return h("div", {},
      h("p", { class: "label" }, "🔒 프라이버시"),
      checkbox("프라이버시 모드 (옷 사진 외부 전송 차단)", s.privacy_mode, (v) => update({ privacy_mode: v }),
        { help: "켜면 옷 사진 분석(VLM)은 이 PC 안의 로컬 AI로만 합니다. 옷 분류(CLIP)는 항상 브라우저 안에서 합니다." }),
      h("p", { class: "label" }, "🤖 AI 설정"),
      select(["wasm", "webgpu", "auto"], s.clip_device, (v) => {
        update({ clip_device: v }, { rerender: false });
        if (clip.state.status === "ready") toast("새로고침(F5)하면 바뀐 실행 장치로 다시 불러옵니다.");
      }, { label: "CLIP 실행 장치", format: (k) => ({ wasm: `CPU — 기본 (처음 ${clip.SIZE_HINT.wasm})`, webgpu: `그래픽카드 WebGPU (처음 ${clip.SIZE_HINT.webgpu})`, auto: "자동 (그래픽카드가 있으면 사용)" }[k]) }),
      caption("처음 한 번만 받고 이 브라우저에 저장됩니다. PC를 자주 바꾸면 CPU가 받는 용량이 작아 편합니다."),
      checkbox("로컬 AI(Ollama) 사용", s.use_ollama, (v) => { WS.services.ai.resetOllamaCache(); update({ use_ollama: v }); },
        { help: "이 PC에 Ollama가 설치돼 있을 때만 켜세요. 사진 분석(소재·핏)과 코디 평가를 이 PC 안에서 합니다." }),
      s.use_ollama ? caption("Ollama는 이 PC에 설치·실행돼 있어야 하고, 브라우저 접속 허용(OLLAMA_ORIGINS) 설정이 필요할 수 있습니다.") : null);
  }

  WS.ui.renderSidebar = (root) => {
    const s = app().settings;
    // 좁은 화면(휴대폰·작은 창)에서는 설정을 접어 두고, 넓은 화면에서는 펼쳐 둡니다.
    const ui = app().ui;
    if (ui.sidebarOpen === undefined) ui.sidebarOpen = !(globalThis.matchMedia && matchMedia("(max-width: 900px)").matches);
    const body = h("div", { class: "sidebar-body" });
    const wrap = h("details", { class: "sidebar-details", open: ui.sidebarOpen, ontoggle: (e) => { ui.sidebarOpen = e.target.open; } },
      h("summary", { class: "sidebar-title" }, "⚙️ 설정"), body);
    WS.ui.setChildren(root, wrap);
    // v4.9: 처음 보이는 건 '내 옷장 폴더'와 '지역'뿐. 나머지는 몰라도 되는 설정이라 '고급 설정'에 접어 둠
    const advanced = h("details", { class: "advanced-details", open: Boolean(ui.advancedOpen), ontoggle: (e) => { ui.advancedOpen = e.target.open; } },
      h("summary", {}, "🔧 고급 설정", h("span", { class: "caption" }, " · 몰라도 돼요")),
      h("div", { class: "advanced-body" },
        WS.ui.views.installButton ? WS.ui.views.installButton() : null, h("hr", {}),
        recInputs(s), h("hr", {}), aiInputs(s), h("hr", {}),
        WS.ui.views.driveSidebarCard(),
        store().mode === "folder" ? button("폴더 대신 이 브라우저에 저장", async () => { await store().useBrowser(); await afterStorageChange("이 브라우저에 저장합니다."); }, { small: true }) : null,
        caption("🌐 날씨: Open-Meteo · 인증키 없이 자동 연결 · 설정은 바뀔 때마다 자동 저장"),
        button("🗑️ 설정 초기화", async () => {
          Object.assign(app().settings, await WS.services.settings.clear());
          await WS.services.settings.save(app().settings);
          toast("설정을 처음 값으로 되돌렸습니다.");
          app().refresh();
        }, { small: true })));
    WS.ui.setChildren(body,
      storagePanel(),
      regionInputs(s),
      advanced);
  };
})();

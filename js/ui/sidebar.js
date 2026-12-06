/* =====================================================================
 * ui/sidebar.js — 설정: 저장 위치(USB 폴더), 지역, 추천 방식, 프라이버시, AI 설정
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

  function storagePanel() {
    const s = store();
    const box = h("div", { class: "card storage" }, h("h3", {}, "💾 저장 위치"));
    const connect = async () => {
      try {
        await s.connectFolder();
        const n = await s.browserItemCount();
        await afterStorageChange(`📁 '${s.backend.label}' 폴더에 연결했습니다.`);
        if (n && s.mode === "folder") app().ui.offerCopy = n;
        app().refresh();
      } catch (e) {
        if (e && e.name === "AbortError") return;   // 선택 창을 닫음
        toast(`폴더 연결 실패: ${errText(e)}`);
      }
    };
    if (s.mode === "folder") {
      box.append(alert("success", `📁 폴더에 저장 중: **${s.backend.label}**`),
        caption("옷장·설정·트렌드 자료가 이 폴더에 저장됩니다. USB를 다른 PC에 꽂고 같은 폴더를 연결하면 그대로 이어집니다."),
        h("div", { class: "row" }, button("다른 폴더 연결", connect, { small: true }),
          button("브라우저 저장으로", async () => { await s.useBrowser(); await afterStorageChange("이 브라우저에 저장합니다."); }, { small: true })));
      if (app().ui.offerCopy) {
        box.append(alert("info", `이 브라우저에 저장해 둔 옷 ${app().ui.offerCopy}벌이 있어요. 폴더로 옮길까요?`),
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
      box.append(alert("warn", `전에 연결한 폴더 **${s.pendingFolder.name}** 를 쓰려면 허락이 한 번 더 필요합니다.`),
        button("📁 폴더 다시 연결", async () => {
          try {
            if (await s.reconnectFolder()) await afterStorageChange("폴더에 다시 연결했습니다.");
            else toast("폴더 사용을 허락하지 않았습니다.");
          } catch (e) { toast(`다시 연결 실패: ${errText(e)} — '다른 폴더 연결'로 다시 골라 주세요.`); }
        }, { kind: "primary" }),
        button("다른 폴더 연결", connect, { small: true }));
    } else {
      box.append(alert("info", "🌐 **이 브라우저에 저장 중** — 다른 PC에서도 쓰려면 USB 폴더를 연결하세요."));
      if (s.folderSupported()) {
        box.append(button("📁 USB 폴더 연결", connect, { kind: "primary" }),
          caption("이 앱(index.html)이 들어 있는 USB 폴더를 고르면 됩니다. 파이썬 버전의 wardrobe.json 과 사진도 그대로 읽습니다."));
      } else {
        box.append(caption("이 브라우저는 폴더 연결을 지원하지 않습니다 (크롬·엣지에서 가능). '내 옷장 관리' 탭의 백업 파일로 옮길 수 있어요."));
      }
    }
    return box;
  }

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
    return h("div", {},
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
    WS.ui.setChildren(body,
      storagePanel(),
      WS.ui.views.driveSidebarCard(),
      caption("🌐 날씨 데이터: Open-Meteo · 인증키 없이 자동 연결"),
      regionInputs(s), h("hr", {}), recInputs(s), h("hr", {}), aiInputs(s), h("hr", {}),
      caption("💡 설정은 바뀔 때마다 자동으로 저장됩니다."),
      WS.ui.views.installButton ? WS.ui.views.installButton() : null,
      button("🗑️ 설정 초기화", async () => {
        Object.assign(app().settings, await WS.services.settings.clear());
        await WS.services.settings.save(app().settings);
        toast("설정을 처음 값으로 되돌렸습니다.");
        app().refresh();
      }, { small: true }));
  };
})();

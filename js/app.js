/* =====================================================================
 * app.js — 앱 실행 진입점 (파이썬 버전 weather_style_app_clip.py)
 *
 * 이 파일은 '전체 흐름'만 담당합니다.
 *   저장 위치 확인(USB 폴더/브라우저) → 설정·트렌드 자료·착용 기록·취향 불러오기 → 사이드바 + 탭 7개 그리기
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const { h, alert, errText } = WS.ui;

  const TAB_DEFS = [
    { key: "today", label: "🌤️ 오늘 코디" },
    { key: "chat", label: "💬 나만의 스타일리스트" },
    { key: "style", label: "🪞 스타일 진단" },
    { key: "forecast", label: "📆 예보와 다음 주 코디" },
    { key: "wardrobe", label: "👕 내 옷장 관리" },
    { key: "review", label: "📝 착용 기록" },
    { key: "ai", label: "🧠 AI 설정·트렌드" },
  ];

  const app = (WS.app = {
    settings: null,
    weather: new WS.services.weather.WeatherClient(),
    ui: { activeTab: WS.services.local.get("ws_active_tab", "today") },
    _renderId: 0,

    /** 사이드바와 지금 보고 있는 탭을 다시 그립니다. */
    async refresh() {
      if (!this.settings) return;                 // 시작 직후(설정 읽기 전)에 눌린 경우
      const id = ++this._renderId;
      WS.ui.renderSidebar(document.getElementById("sidebar"));
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === this.ui.activeTab));
      const panel = document.getElementById("panel");
      const scrollY = window.scrollY;
      const tmp = h("div", {});
      try {
        await WS.ui.tabs[this.ui.activeTab](tmp);
      } catch (e) {
        console.error(e);
        tmp.replaceChildren(alert("error", `화면을 그리는 중 오류가 났습니다: ${errText(e)}`));
      }
      if (id !== this._renderId) return;          // 더 최근에 시작한 그리기가 있으면 버림
      const banner = ["today", "chat", "style", "wardrobe", "forecast"].includes(this.ui.activeTab) && WS.ui.views.sampleBanner ? WS.ui.views.sampleBanner() : null;
      panel.replaceChildren(...(banner ? [banner] : []), ...tmp.childNodes);
      window.scrollTo(0, scrollY);
    },

    /** 저장 위치(폴더/브라우저)가 바뀌면 그 위치의 설정·트렌드 자료를 다시 읽습니다. */
    async reloadForStorage() {
      this.settings = await WS.services.settings.load();
      WS.services.ai.options.useOllama = this.settings.use_ollama;
      WS.services.drive.preload(this.settings);   // 구글 로그인 버튼을 누르면 바로 창이 뜨도록 미리 불러둠
      await WS.services.trends.load();
      await WS.services.reviews.load();          // 착용 기록 (내 체감 보정값의 근거)
      await WS.services.prefs.load();            // ❤️ 룩북 · 🚫 안 입는 옷 · 주요 상황
      this.ui.advice = {};
      this.ui.diag = null; this.ui.gap = null;
      await this.refresh();
    },

    selectTab(key) {
      this.ui.activeTab = key;
      WS.services.local.set("ws_active_tab", key);
      if (!this.settings) return;                 // 아직 설정을 읽는 중 — 다 읽으면 이 탭으로 그려짐
      this.refresh();
    },
  });

  function renderShell() {
    const cfg = WS.config;
    document.title = cfg.APP_TITLE;
    document.getElementById("app").replaceChildren(
      h("header", { class: "app-header" },
        h("h1", {}, `${cfg.APP_ICON} ${cfg.APP_TITLE}`),
        h("p", { class: "caption" }, "착용 기록으로 내 체감을 배워, 아침·점심·저녁 날씨에 맞춰 옷장에서 코디를 고르고 — 말로 물어보면 이유까지 설명해요.")),
      h("div", { class: "layout" },
        h("aside", { id: "sidebar", class: "sidebar" }),
        h("main", { class: "main" },
          h("nav", { class: "tab-nav" }, TAB_DEFS.map((t) => h("button", {
            class: "tab-btn", type: "button", "data-tab": t.key, onclick: () => app.selectTab(t.key),
          }, t.label))),
          h("div", { id: "panel", class: "panel" }))));
  }

  /** 홈 화면 앱(PWA): https·localhost 에서만 서비스 워커 등록 (파일로 열면 건너뜀) */
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("서비스 워커 등록 실패", e));
  }

  async function main() {
    renderShell();
    // 홈 화면 바로가기(?tab=chat) 로 열면 그 탭부터
    const want = new URLSearchParams(location.search).get("tab");
    if (want && TAB_DEFS.some((t) => t.key === want)) app.ui.activeTab = want;
    if (!TAB_DEFS.some((t) => t.key === app.ui.activeTab)) app.ui.activeTab = "today";
    registerServiceWorker();
    try {
      await WS.services.wardrobe.init();
    } catch (e) {
      console.error(e);
    }
    await app.reloadForStorage();
  }

  window.addEventListener("DOMContentLoaded", () => {
    main().catch((e) => {
      console.error(e);
      document.getElementById("app").append(alert("error", `앱을 시작하지 못했습니다: ${errText(e)}`));
    });
  });
})();

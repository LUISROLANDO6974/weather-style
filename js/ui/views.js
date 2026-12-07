/* =====================================================================
 * ui/views.js — 여러 탭에서 같이 쓰는 화면 부품
 *   (파이썬 버전 ui/outfit_view.py + shopping_view.py + route_view.py + ai_advice_view.py)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, rich, caption, alert, details, button, linkButton, tabs, textBlock, spinner, errText } = WS.ui;
  const W = () => WS.core.weather;
  const app = () => WS.app;
  const views = (WS.ui.views = {});

  // ===================================================================
  // 날씨 안내 / 옷장이 비었을 때의 일반 추천 (outfit_view.py)
  // ===================================================================
  views.weatherExtras = (temp, rainProb = 0, wind = 0, asCaption = false) =>
    W().weatherExtras(temp, rainProb, wind).map((e) => (asCaption ? caption(e) : alert("warn", e)));

  views.textRecommendation = (temp, rainProb = 0, wind = 0) => {
    const [outfit, extras] = W().recommendClothingText(temp, rainProb, wind);
    return h("div", {},
      h("div", { class: "grid grid-3" }, ["상의", "하의", "겉옷"].map((r) =>
        h("div", { class: "card guide-card" }, h("h4", {}, `${C.ROLE_ICONS[r]} ${r}`), h("p", {}, outfit[r])))),
      extras.map((e) => alert("warn", e)));
  };

  views.textRecommendationCompact = (temp, rainProb = 0) => {
    const [outfit, extras] = W().recommendClothingText(temp, rainProb, 0);
    return h("div", {}, ["상의", "하의", "겉옷"].map((r) => h("p", {}, `${r}: ${outfit[r]}`)), extras.map((e) => caption(e)));
  };

  function tempBandMessage(temp, label = "기온") {
    const band = W().thicknessForTemp(temp, "상의");
    if (band === W().THIN) return `${label} ${temp.toFixed(1)}℃ · **얇은 옷** 중심으로 골랐어요.`;
    if (band === W().MEDIUM) return `${label} ${temp.toFixed(1)}℃ · **중간 두께** 옷이 적당해요.`;
    return `${label} ${temp.toFixed(1)}℃ · **두꺼운 옷** 위주로 골랐어요.`;
  }

  const itemCaption = (item, role) =>
    role === "신발" ? `${item.type} · ${W().shoeSeasonText(item.thickness)}` : `${item.type} · ${item.thickness}`;

  /** 옷 사진 (없으면 글자) */
  /** 사진이 없는 옷(체험용 샘플·사진 못 받은 옷)은 그 옷 색 바탕 + 종류 그림으로 */
  views.swatchImage = (item) => {
    const hex = /^#[0-9a-f]{6}$/i.test(item.color || "") ? item.color : "#cfcfcf";
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const dark = 0.299 * r + 0.587 * g + 0.114 * b < 140;
    const name = C.COLOR_NAME_KO[WS.core.shopping.colorKey(item)] || "";
    return h("div", { class: `img-missing swatch-img${dark ? " dark" : ""}`, style: { background: hex }, role: "img", "aria-label": `${name} ${item.type} (사진 없음)` },
      h("span", { class: "swatch-emoji" }, C.ROLE_ICONS[item.category] || "👕"), h("span", { class: "swatch-name" }, `${name} ${item.type}`));
  };

  views.itemImage = (item, label, size = "md") => {
    const url = WS.services.wardrobe.imageUrl(item.id);
    return h("figure", { class: `item-figure size-${size}` },
      url ? h("img", { src: url, alt: label, loading: "lazy" }) : views.swatchImage(item),
      h("figcaption", {}, label));
  };

  function roleSlot(role, item, needOuter, size) {
    const body = !item
      ? caption(role === "겉옷" && !needOuter ? "오늘은 겉옷 없이도 OK" : "옷장에 적합한 옷이 없어요")
      : views.itemImage(item, itemCaption(item, role), size);
    return h("div", { class: "slot" }, h("div", { class: "slot-title" }, `${C.ROLE_ICONS[role]} ${role}`), body);
  }

  /** 상의·하의·겉옷·신발 한 벌을 실제 옷 사진으로 */
  views.oneOutfit = (outfit, needOuter, dress, temp, rainProb = 0, wind = 0, { compact = false, showDress = null, tempLabel = "기온" } = {}) => {
    const size = compact ? "sm" : "md";
    if (showDress === null) showDress = !compact;
    return h("div", { class: "outfit" },
      compact ? null : rich("🌡️ " + tempBandMessage(temp, tempLabel), "p", { class: "caption" }),
      h("div", { class: "grid grid-4 outfit-grid" }, C.OUTFIT_ROLES.map((r) => roleSlot(r, outfit[r], needOuter, size))),
      Object.values(outfit).some(Boolean) ? caption("💡 " + WS.core.outfit.outfitStyleSummary(outfit)) : null,
      dress && showDress ? details("👗 원피스로 입고 싶다면 (대안 1벌)", [
        views.itemImage(dress, `${dress.type} · ${dress.thickness}`, "md"),
        caption("원피스 한 벌로 상의·하의를 대신할 수 있어요. 쌀쌀하면 위 겉옷과 함께 입으세요."),
      ]) : null,
      views.weatherExtras(temp, rainProb, wind));
  };

  // ===================================================================
  // 🛍️ 이런 옷은 어때요? (shopping_view.py)
  // ===================================================================
  function colorCard(color, itemType) {
    return h("div", { class: "shop-color" },
      h("div", { class: "shop-color-name" },
        h("span", { class: "swatch", style: { background: color.swatch } }),
        h("strong", {}, color.name), ` ${itemType}`, color.sameAsCurrent ? h("small", {}, " (지금 옷과 같은 색)") : null),
      h("div", { class: "shop-links" }, color.links.map(([site, url]) => linkButton(`${site}에서 보기`, url))));
  }

  views.shopping = (outfit) => {
    const suggestions = WS.core.shopping.buildShoppingSuggestions(outfit);
    if (!suggestions.length) return null;
    return h("section", { class: "section" },
      h("h4", {}, "🛍️ 이런 옷은 어때요?"),
      caption("오늘 코디의 색 조합을 보고 어울리는 색을 골랐어요. 버튼을 누르면 쇼핑몰 검색 결과가 새 창으로 열려요."),
      tabs(suggestions.map((s) => `${C.ROLE_ICONS[s.role]} ${s.role} · ${s.itemType}`), (i) => {
        const s = suggestions[i];
        return h("div", {},
          caption(`오늘 추천된 ${s.itemType}${s.currentColor ? ` (지금 추천: ${s.currentColor})` : ""} · ${s.reason}이에요.`),
          h("div", { class: "grid grid-3" }, s.colors.map((c) => colorCard(c, s.itemType))));
      }, app().ui, "shopTab"));
  };

  // ===================================================================
  // 🧭 라우터가 거친 경로 (route_view.py)
  // ===================================================================
  views.route = (provider, trace) => h("div", { class: "route" },
    rich(`🧭 사용된 경로: **${provider}**`, "p", { class: "caption" }),
    details("라우터가 거친 과정 보기", h("ul", { class: "list" }, trace.map(([n, m]) => h("li", {}, `${n}: ${m}`)))));

  // ===================================================================
  // 🧠 AI 스타일리스트 코멘트 (ai_advice_view.py)
  // ===================================================================
  views.aiAdvice = (outfit, dress, current, temp, rainProb, wind, { occasion, style }) => {
    const ui = app().ui;
    ui.advice = ui.advice || {};
    const sig = WS.core.outfit.outfitSignature(outfit, dress, `${occasion}|${style}`);
    const result = ui.advice[sig];
    const weather = {
      feels: current.feelsLike ?? temp, humidity: current.humidity ?? 50,
      rainProb: rainProb || 0, wind: wind || 0,
    };
    const box = h("section", { class: "section" },
      h("h4", {}, "🧠 AI 스타일리스트 코멘트"),
      caption("오늘 코디가 기온·습도에 맞는지, 색이 어울리는지 평가하고 트렌드 자료를 근거로 추천합니다. " +
        "옷 사진은 보내지 않고 글자(종류·색·소재)만 사용합니다."));
    const area = h("div", {});
    const btn = button("🧠 이 코디 평가 받기", async () => {
      btn.disabled = true;
      area.replaceChildren(spinner("트렌드 자료를 검색하고 평가를 작성하는 중..."));
      try {
        ui.advice[sig] = await WS.services.ai.adviseOutfit(outfit, dress, weather, occasion, style);
      } catch (e) {
        area.replaceChildren(alert("error", `평가 실패: ${errText(e)}`));
        btn.disabled = false;
        return;
      }
      app().refresh();
    });
    box.append(btn, area);
    if (result) {
      area.append(
        h("div", { class: "card advice-card" }, textBlock(result.text)),
        views.route(result.provider, result.trace),
        details(`📚 근거로 검색된 트렌드 자료 ${result.hits.length}건`, [
          caption(`검색어: ${result.query}`),
          result.hits.length ? null : h("p", {}, "일치하는 자료가 없습니다. '🧠 AI 스타일리스트' 탭에서 자료를 추가해 보세요."),
          result.hits.map(([score, d], i) => h("div", { class: "hit" },
            h("strong", {}, `[${i + 1}] ${d.title}`), ` · 유사도 ${score}`,
            caption(`${d.text}`), caption(`출처: ${d.source || "-"}`))),
        ]));
    }
    return box;
  };

  // 👤 AI 모델 착장샷은 뺐습니다 — 생성 이미지의 화질이 낮고 실제 옷 색과 달라서.
  //    대신 '오늘 코디' 탭의 코디 보드가 실제 옷 사진(배경을 지운 사본)으로 보여줍니다. (ui/today_view.js)
})();

/* =====================================================================
 * v4.8 — 처음 온 사람 안내 · 체험용 샘플 옷장 · 📍 내 위치 · 📲 홈 화면에 설치
 * ===================================================================== */
(function () {
  "use strict";
  const { h, rich, caption, button, toast, errText } = WS.ui;
  const views = WS.ui.views;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;
  const S = () => WS.core.sample;

  /** 📍 브라우저 위치 → 가장 가까운 시·군·구로 설정 */
  views.useMyLocation = () => new Promise((resolve) => {
    if (!navigator.geolocation) { toast("이 브라우저는 위치를 알려 주지 않아요. ⚙️ 설정에서 지역을 골라 주세요."); resolve(false); return; }
    toast("📍 위치 확인 중…");
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const r = WS.core.weather.nearestRegion(pos.coords.latitude, pos.coords.longitude);
      if (!r || r.km > 80) { toast("가까운 등록 지역을 찾지 못했어요 (국내만 지원). ⚙️ 설정에서 골라 주세요."); resolve(false); return; }
      Object.assign(app().settings, { sido: r.sido, sigungu: r.sigungu });
      try { await WS.services.settings.save(app().settings); } catch (e) { /* 화면엔 바로 반영 */ }
      toast(`📍 ${r.sido} ${r.sigungu}(으)로 바꿨어요.`);
      app().ui.advice = {};
      await app().refresh();
      resolve(true);
    }, (err) => {
      toast(err && err.code === 1 ? "위치 권한이 꺼져 있어요. ⚙️ 설정에서 지역을 직접 골라 주세요." : "위치를 알아내지 못했어요. ⚙️ 설정에서 골라 주세요.");
      resolve(false);
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 3600000 });
  });

  const openSettings = () => {
    app().ui.sidebarOpen = true; app().ui.regionOpen = true;
    app().refresh().then(() => { const el = document.getElementById("sel-sido") || document.querySelector(".sidebar-details"); if (el) el.scrollIntoView({ block: "center", behavior: "smooth" }); });
  };

  /** 🧪 샘플 옷장 넣기 / 빼기 */
  views.addSample = async () => {
    const have = new Set(store().items.map((it) => it.id));
    const add = S().build(WS.services.images.localIsoSeconds()).filter((it) => !have.has(it.id));
    store().items.push(...add);
    await store().save();
    app().ui.gap = null; app().ui.diag = null;
    toast(`🧪 샘플 옷 ${add.length}벌을 넣었어요. 언제든 한 번에 지울 수 있어요.`);
    await app().refresh();
  };
  views.removeSample = async () => {
    const ids = new Set(store().items.filter(S().isSample).map((it) => it.id));
    if (!ids.size) return;
    await store().deleteItems(ids);
    let recs = 0;
    try { recs = await WS.services.reviews.removeWithItems(ids); } catch (e) { /* 기록은 그대로 */ }
    app().ui.gap = null; app().ui.diag = null;
    // 샘플 옷 이야기였던 대화도 함께 비움 (지운 옷을 가리키지 않게)
    const chat = WS.app.ui.chat;
    if (chat) { chat.last = null; chat.messages = []; chat.history = []; }
    try { localStorage.removeItem("ws_chat_log_v1"); } catch (e) { /* 무시 */ }
    toast(`샘플 옷 ${ids.size}벌${recs ? `과 샘플로 남긴 기록 ${recs}개` : ""}를 지웠어요.`);
    await app().refresh();
  };

  function importButton(label = "📂 다른 기기에서 쓰던 옷장 불러오기") {
    const input = h("input", { type: "file", accept: "application/json,.json", class: "visually-hidden", onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      try { const r = await store().importBackup(f); toast(`불러오기 완료: 옷 ${r.added}벌`); await app().reloadForStorage(); }
      catch (err) { toast(`불러오기 실패: ${errText(err)}`); }
    } });
    return h("label", { class: "btn btn-secondary" }, input, label);
  }

  /** 👋 옷장이 비었을 때: 3단계 안내 */
  views.welcomeCard = () => {
    const s = app().settings;
    return h("section", { class: "welcome" },
      h("h3", {}, "👋 처음이세요? 3단계면 바로 써요"),
      h("ol", { class: "welcome-steps" },
        h("li", {}, h("b", {}, "지역 "), h("span", { class: "welcome-now" }, `지금: ${s.sido} ${s.sigungu}`),
          h("div", { class: "row" }, button("📍 내 위치로", () => views.useMyLocation(), { small: true }), button("다른 지역 고르기", openSettings, { small: true }))),
        h("li", {}, h("b", {}, "옷 넣기 "), caption("쇼핑몰 상품 사진이나 직접 찍은 사진을 넣으면 AI가 종류·두께·색을 알아서 채워요."),
          h("div", { class: "row" },
            button("📷 내 옷 사진 넣기", () => app().selectTab("wardrobe"), { kind: "primary", small: true }),
            store().folderSupported() && store().mode !== "folder" && !store().pendingFolder
              ? button("📁 쓰던 옷장 폴더 열기", () => WS.ui.connectFolder(), { small: true }) : null,
            button("🧪 샘플 옷장으로 먼저 둘러보기", () => views.addSample(), { small: true }),
            importButton("📂 백업 파일 불러오기"))),
        h("li", {}, h("b", {}, "매일 "), caption("아침엔 '🌤️ 오늘 코디'만 열면 돼요. 저녁에 '오늘 하루 어땠나요?'를 한 번 누르면 내가 추위를 타는지 더위를 타는지 배워서 다음 추천이 맞춰져요."))),
      views.installButton());
  };

  /** 🧪 샘플 옷장을 보고 있다는 띠 */
  views.sampleBanner = () => {
    const n = S().count(store().items);
    if (!n) return null;
    const mine = store().items.length - n;
    return h("div", { class: "sample-banner" },
      h("span", {}, `🧪 체험용 샘플 옷 ${n}벌${mine ? `(+ 내 옷 ${mine}벌)` : ""}로 보고 있어요 — 사진 대신 색으로 보여요.`),
      button("샘플 지우기", () => views.removeSample(), { small: true }));
  };

  // ---------------------------------------------------------------- 📲 홈 화면에 설치 (PWA)
  let deferred = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; document.querySelectorAll(".install-btn").forEach((b) => { b.hidden = false; }); });
  window.addEventListener("appinstalled", () => { deferred = null; document.querySelectorAll(".install-row").forEach((b) => b.remove()); toast("📲 홈 화면에 설치했어요."); });
  const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent || "");

  /** 설치 버튼 (설치할 수 없는 환경이면 방법 안내만) */
  views.installButton = () => {
    if (standalone() || location.protocol === "file:") return null;
    const btn = h("button", { type: "button", class: "btn btn-secondary btn-sm install-btn", hidden: !deferred, onclick: async () => {
      if (!deferred) return;
      deferred.prompt();
      try { await deferred.userChoice; } catch (e) { /* 닫음 */ }
      deferred = null; btn.hidden = true;
    } }, "📲 홈 화면에 앱으로 설치");
    const how = isIOS() ? "아이폰: 사파리 아래 공유 버튼(□↑) → '홈 화면에 추가'"
      : "안드로이드 크롬: 오른쪽 위 ⋮ → '홈 화면에 추가' / '앱 설치'";
    return h("div", { class: "row install-row" }, btn, caption(`📲 아침마다 열기 쉽게 홈 화면에 아이콘을 두세요. ${how}`));
  };
})();

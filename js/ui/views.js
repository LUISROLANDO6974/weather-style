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
  views.itemImage = (item, label, size = "md") => {
    const url = WS.services.wardrobe.imageUrl(item.id);
    return h("figure", { class: `item-figure size-${size}` },
      url ? h("img", { src: url, alt: label, loading: "lazy" }) : h("div", { class: "img-missing" }, "사진 없음"),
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

/* =====================================================================
 * ui/style_view.js — 🪞 스타일 진단 탭
 *
 *   ① 한 줄 진단 + 색 팔레트 + 스타일 성향
 *   ② 상황별 준비도 (다가오는 3개월 평년 날씨로 실제 코디를 골라 본 결과)
 *   ③ 🛍️ 뭘 사면 좋을까 — 가상의 옷을 넣어 보고 점수가 가장 많이 오르는 옷 (이유·짝이 될 내 옷·쇼핑 링크)
 *   ④ 정리하면 좋은 점 (분류 의심 · 서로 구별 안 되는 옷 · 입은 횟수)
 *   ⑤ ❤️ 룩북 (저장한 코디) · 🚫 안 입는 옷 규칙 · 🤖 개인 에이전트 기억 불러오기
 *
 * 계산은 core/insight.js 에 있고, 이 파일은 그리기만 합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, rich, caption, alert, details, button, linkButton, select, checkbox, progress, toast, errText } = WS.ui;
  const views = WS.ui.views;
  const I = () => WS.core.insight;
  const W = () => WS.core.weather;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;
  const prefs = () => WS.services.prefs;
  const render = (root, ...children) => { root.replaceChildren(); WS.ui.append(root, children); };
  const pct = (v) => `${Math.round(v * 100)}%`;
  const thickText = (it) => (W().isShoeType(it.type) ? W().shoeSeasonText(it.thickness) : it.thickness);

  /** 내 체감 모델 (착용 기록으로 학습) — 진단·구매 추천도 같은 체감으로 계산 */
  const myModel = () => WS.services.reviews.comfortModel(app().settings, Object.fromEntries(store().items.map((it) => [it.id, it])));

  // ===================================================================
  // 공용: 작은 코디 카드 (대화 · 룩북 · 구매 추천에서 같이 씀)
  // ===================================================================
  views.miniLook = (outfit, { dress = null, highlight = null, virtual = null } = {}) => {
    const roles = dress ? ["겉옷", "원피스", "신발"] : C.OUTFIT_ROLES;
    const pick = (r) => (r === "원피스" ? dress : outfit[r]);
    return h("div", { class: "mini-look" }, roles.map((r) => {
      const it = pick(r);
      if (!it) return null;
      const isNew = virtual && it.id === virtual.id;
      const url = isNew ? virtual.photoUrl || null : store().imageUrl(it.id);
      return h("figure", { class: `mini-piece${highlight && highlight.includes(it.id) ? " hl" : ""}${isNew ? " new" : ""}` },
        url ? h("img", { src: url, alt: `${it.type}`, loading: "lazy" })
          : h("div", { class: "mini-swatch", style: { background: it.color || "#cfd3d6" } }, isNew ? "새 옷" : it.type),
        h("figcaption", {}, h("b", {}, `${C.ROLE_ICONS[r]} ${it.type}`), h("small", {}, isNew ? (virtual.photoUrl ? "이 옷" : "구매 후보") : thickText(it))));
    }));
  };

  /**
   * 🛍️ 이 코디가 마음에 안 들면 — 새 옷을 넣어 바꾼 코디 목록 (오늘 코디 탭·대화에서 같이 씀)
   * @param {Object} u core/insight.js upgradeOptions 결과
   */
  views.upgradeList = (u, { occasion = "", max = 6 } = {}) => {
    if (!u.options.length) return alert("info", "오늘 날씨·상황에서 지금 코디보다 나빠지지 않으면서 바꿔 줄 새 옷을 찾지 못했어요. 옷장에 이미 같은 종류가 많거나, 날씨에 맞는 종류가 적은 날이에요.");
    const list = u.options.slice().sort((a, b) => b.value - a.value).slice(0, max);
    return h("ol", { class: "upgrade-list" }, list.map((o, i) => h("li", { class: "upgrade-card" },
      h("div", { class: "rank-top" },
        h("span", { class: "rank-no" }, String(i + 1)),
        h("a", { class: "rank-name", href: o.musinsa, target: "_blank", rel: "noopener noreferrer", title: `무신사에서 '${o.query}' 검색` },
          `${C.ROLE_ICONS[o.category] || ""} ${o.title}`, h("span", { class: "rank-go" }, " 무신사 ↗")),
        h("span", { class: "rank-score" }, `${o.category}`)),
      h("ul", { class: "why" }, o.reasons.map((r) => h("li", {}, r))),
      views.miniLook(o.outfit, { virtual: { id: o.virtualId }, highlight: o.changed.map((r) => o.outfit[r] && o.outfit[r].id).filter(Boolean) }),
      h("div", { class: "rank-colors" }, o.colors.map((c) => h("a", { class: "color-chip", href: c.musinsa, target: "_blank", rel: "noopener noreferrer", title: `무신사에서 '${c.query}' 검색` },
        h("span", { class: "swatch", style: { background: c.swatch } }), c.name))))));
  };

  // ===================================================================
  // ① 한 줄 진단 · 색 · 성향
  // ===================================================================
  function hero(d) {
    const inv = d.inventory;
    return h("section", { class: "style-hero" },
      h("p", { class: "eyebrow" }, `옷 ${inv.total}벌 분석 · ${Object.entries(inv.byCategory).filter(([, n]) => n).map(([c, n]) => `${c} ${n}`).join(" · ")}`),
      h("h2", {}, d.headline),
      h("p", {}, d.mood.text));
  }

  function colorBlock(d) {
    const groups = d.colors.slice(0, 8);
    return h("div", { class: "card" },
      h("h4", {}, "🎨 내 옷장의 색"),
      h("div", { class: "color-bar", role: "img", "aria-label": groups.map((g) => `${g.name} ${pct(g.share)}`).join(", ") },
        groups.map((g) => h("span", { style: { flexGrow: String(g.share), background: g.hex }, title: `${g.name} ${g.count}벌` }))),
      h("ul", { class: "legend" }, groups.map((g) => h("li", {}, h("i", { style: { background: g.hex } }), `${g.name} ${pct(g.share)}`))),
      caption(`무채색 ${pct(d.mood.share.mono)} · 어스톤 ${pct(d.mood.share.earth)} · 파스텔 ${pct(d.mood.share.pastel)} · 선명한 색 ${pct(d.mood.share.vivid)}`));
  }

  function vibeBlock(d) {
    return h("div", { class: "card" },
      h("h4", {}, "🧭 스타일 성향"),
      h("ol", { class: "bars" }, d.vibes.map((v) => h("li", {},
        h("span", { class: "bar-label" }, `${v.emoji} ${v.key}`),
        h("span", { class: "bar-track" }, h("span", { class: "bar-fill", style: { width: `${Math.round(v.share * 100)}%` } })),
        h("span", { class: "bar-num" }, pct(v.share))))),
      caption("옷 종류마다 어울리는 스타일 점수를 더하고, 색 분위기(무채색·파스텔)를 조금 반영했어요."));
  }

  // ===================================================================
  // ② 상황별 준비도
  // ===================================================================
  function readyBlock(d, focus) {
    const rows = focus.map((occ) => ({ occ, ...d.ready.byOcc[occ] })).filter((r) => r.comfort !== undefined);
    const weakest = rows.slice().sort((a, b) => a.value - b.value)[0];
    const ui = app().ui;
    const picker = h("div", { class: "occasions" }, Object.keys(C.OCCASIONS).map((k) => h("button", {
      type: "button", class: `occ${focus.includes(k) ? " active" : ""}`, "aria-pressed": focus.includes(k) ? "true" : "false",
      onclick: async () => {
        const next = focus.includes(k) ? focus.filter((x) => x !== k) : [...focus, k];
        await prefs().setFocus(next);
        ui.gap = null; ui.diag = null;
        app().refresh();
      },
    }, `${C.OCCASIONS[k].emoji} ${k}`)));
    return h("section", { class: "section" },
      h("h3", {}, `📋 상황별 준비도 · ${d.months} 평년 날씨`),
      caption("내가 주로 입는 상황을 골라 주세요 (구매 추천도 이 상황 위주로 계산해요)."),
      picker,
      h("div", { class: "ready-grid" }, rows.map((r) => h("div", { class: `ready-card${weakest && r.occ === weakest.occ && rows.length > 1 ? " weak" : ""}` },
        h("p", { class: "ready-title" }, `${C.OCCASIONS[r.occ].emoji} ${r.occ}`),
        h("p", { class: "ready-num" }, pct(r.comfort), h("small", {}, " 딱 좋을 확률")),
        h("div", { class: "meter" }, h("span", { style: { width: pct(r.comfort) } })),
        h("p", { class: "caption" }, `상황 맞음 ${r.fit >= 0.5 ? "좋음" : r.fit >= 0.15 ? "보통" : r.fit >= -0.1 ? "아쉬움" : "부족"} (${r.fit >= 0 ? "+" : ""}${r.fit.toFixed(2)})`)))),
      caption(`${d.months}의 추운 날·보통 날·따뜻한 날마다 '오늘 코디'와 같은 방법으로 옷장에서 코디를 골라 본 결과예요. ` +
        "딱 좋을 확률은 아침·점심·저녁 평균이고, 착용 기록으로 배운 내 체감을 반영했어요."),
      weakest && rows.length > 1 && weakest.value < 0.6 ? alert("info", `가장 약한 상황은 **${weakest.occ}** 이에요. 아래 '뭘 사면 좋을까'에서 채울 옷을 계산해 보세요.`) : null);
  }

  // ===================================================================
  // ③ 구매 추천 (빈자리 분석) — 생성기를 조금씩 돌려 화면이 멈추지 않게
  // ===================================================================
  function runGap(items, opts, onProgress) {
    return new Promise((resolve, reject) => {
      const it = I().gapSteps(items, opts);
      const step = () => {
        try {
          const t0 = performance.now();
          let r = it.next();
          while (!r.done && performance.now() - t0 < 40) r = it.next();     // 40ms 씩 계산하고 화면에 양보
          if (r.done) { resolve(r.value); return; }
          onProgress(r.value.done / r.value.total);
          setTimeout(step, 0);
        } catch (e) { reject(e); }
      };
      step();
    });
  }

  function suggestionCard(s, i) {
    const virtual = { id: `virtual:${s.type}:${s.thickness}`, type: s.type, thickness: s.thickness, color: s.colors[0] ? s.colors[0].swatch : null };
    const outfit = Object.fromEntries(C.OUTFIT_ROLES.map((r) => [r, s.partners.find((p) => p.category === r) || null]));
    outfit[s.category] = virtual;
    return h("article", { class: "gap-card" },
      h("header", {}, h("span", { class: "gap-rank" }, String(i + 1)),
        h("div", {}, h("h4", {}, s.title, h("small", {}, ` · ${s.category} · 보온력 ${s.clo.toFixed(2)} clo`)),
          h("p", { class: "caption" }, `준비도 점수 +${(s.gain * 100).toFixed(1)}점`))),
      h("ul", { class: "list" }, s.reasons.map((r) => h("li", {}, r))),
      h("p", { class: "label" }, "이렇게 같이 입어요 (내 옷 + 새 옷)"),
      views.miniLook(outfit, { virtual }),
      h("p", { class: "label" }, "어울리는 색으로 찾아보기"),
      h("div", { class: "gap-colors" }, s.colors.map((c) => h("div", { class: "shop-color" },
        h("div", { class: "shop-color-name" }, h("span", { class: "swatch", style: { background: c.swatch } }), h("strong", {}, c.name)),
        h("div", { class: "shop-links" }, WS.core.shopping.shopLinks(c.query).map(([site, url]) => linkButton(site, url)))))));
  }

  // 역할 순서: 겉옷 → 상의 → 하의 → 신발 (+ 원피스는 후보에 넣었을 때만)
  const RANK_ROLES = ["겉옷", "상의", "하의", "신발", "원피스"];
  const PERIODS = [[3, "다가오는 3개월"], [12, "1년 내내"]];

  /** 순위 한 줄: [순위] [옷 이름 = 무신사 바로가기] 점수 막대 · 이유 한 줄 · 펼치면 자세히 */
  function rankRow(s, maxGain) {
    const open = h("div", { class: "rank-more", hidden: true }, suggestionCard(s, s.rank - 1));
    return h("li", { class: `rank-row${s.rank === 1 ? " first" : ""}` },
      h("span", { class: "rank-no" }, String(s.rank)),
      h("div", { class: "rank-body" },
        h("div", { class: "rank-top" },
          h("a", { class: "rank-name", href: s.musinsa, target: "_blank", rel: "noopener noreferrer", title: `무신사에서 '${s.query}' 검색` },
            s.title, h("span", { class: "rank-go" }, " 무신사 ↗")),
          h("span", { class: "rank-score" }, `+${(s.gain * 100).toFixed(1)}점`)),
        h("div", { class: "rank-meter" }, h("span", { style: { width: `${Math.max(4, Math.round((s.gain / maxGain) * 100))}%` } })),
        h("p", { class: "rank-why" }, s.reasons[0]),
        h("div", { class: "rank-colors" }, s.colors.map((c) => h("a", { class: "color-chip", href: WS.core.shopping.shopLinks(c.query)[0][1], target: "_blank", rel: "noopener noreferrer", title: `무신사에서 '${c.query}' 검색` },
          h("span", { class: "swatch", style: { background: c.swatch } }), c.name)),
          h("button", { type: "button", class: "chip-btn", onclick: (e) => { open.hidden = !open.hidden; e.target.textContent = open.hidden ? "자세히 ▾" : "접기 ▴"; } }, "자세히 ▾")),
        open));
  }

  function gapBlock(items, focus) {
    const ui = app().ui;
    ui.gapMonths = ui.gapMonths || 12;
    const box = h("section", { class: "section" }, h("h3", {}, "🛍️ 살 옷 순위"),
      h("p", { class: "caption" }, "옷장에 '가상의 옷'을 한 벌씩 넣어 보고, 위 상황별 준비도가 얼마나 오르는지로 순위를 매겨요. ",
        h("b", {}, "옷 이름을 누르면 무신사에서 바로 찾아요."), " 색 칩을 누르면 그 색으로 찾아요. 안 입는 옷 규칙에 있는 옷은 빼고 계산해요."));
    const area = h("div", {});
    const bar = progress();
    const period = h("div", { class: "occasions" }, PERIODS.map(([m, label]) => h("button", {
      type: "button", class: `occ${ui.gapMonths === m ? " active" : ""}`, "aria-pressed": ui.gapMonths === m ? "true" : "false",
      onclick: () => { if (ui.gapMonths !== m) { ui.gapMonths = m; ui.gap = null; app().refresh(); } },
    }, label)));
    const includeAll = checkbox("치마·원피스·블라우스도 후보에 넣기", Boolean(ui.gapAll), (v) => { ui.gapAll = v; ui.gap = null; app().refresh(); });
    const btn = button(ui.gap ? "🔄 다시 계산" : "🧮 순위 계산하기 (몇 초 걸려요)", async () => {
      btn.disabled = true;
      area.replaceChildren(bar);
      bar.set(0, "가상의 옷을 하나씩 넣어 보는 중…");
      try {
        ui.gap = await runGap(items, { month: new Date().getMonth() + 1, months: ui.gapMonths, occasions: focus, model: myModel(), prefs: prefs().data,
          includeAll: Boolean(ui.gapAll), ...I().RANKING_OPTS },
          (r) => bar.set(r, `가상의 옷을 하나씩 넣어 보는 중… ${Math.round(r * 100)}%`));
      } catch (e) {
        area.replaceChildren(alert("error", `계산 실패: ${errText(e)}`));
        btn.disabled = false;
        return;
      }
      app().refresh();
    }, { kind: ui.gap ? "secondary" : "primary" });
    box.append(h("p", { class: "label" }, "어느 기간 기준으로 살까요?"), period, h("div", { class: "row" }, btn, includeAll), area);
    const g = ui.gap;
    if (!g) return box;
    if (!g.suggestions.length) {
      area.append(alert("success", "지금 옷장으로도 이 기간·상황에는 충분해요. 새로 살 옷이 눈에 띄게 점수를 올리지 않았어요."));
      return box;
    }
    const maxGain = Math.max(...g.suggestions.map((x) => x.gain));
    const counts = I().inventory(store().items).byCategory;
    const top = g.suggestions[0];
    area.append(
      caption(`${g.months} 평년 날씨 · ${focus.join("·")} 기준 · 후보 ${g.candidates}가지를 넣어 본 결과`),
      h("div", { class: "rank-best" }, "🥇 가장 먼저 살 옷: ",
        h("a", { href: top.musinsa, target: "_blank", rel: "noopener noreferrer" }, `${top.title} (${top.category})`), ` — ${top.reasons[0]}`),
      h("div", { class: "rank-grid" }, RANK_ROLES.filter((r) => r !== "원피스" || (g.byCategory[r] || []).length).map((role) => {
        const list = g.byCategory[role] || [];
        return h("section", { class: "rank-col card" },
          h("h4", {}, `${C.ROLE_ICONS[role] || ""} ${role}`, h("small", {}, ` · 지금 ${counts[role] || 0}벌`)),
          list.length ? h("ol", { class: "rank-list" }, list.map((s) => rankRow(s, maxGain)))
            : h("p", { class: "caption" }, `지금 옷장의 ${role}로 충분해요 — 새로 사도 점수가 거의 오르지 않아요.`));
      })));
    return box;
  }

  // ===================================================================
  // ④ 정리하면 좋은 점
  // ===================================================================
  function tidyBlock(d) {
    const items = store().items;
    const byId = Object.fromEntries(items.map((it) => [it.id, it]));
    const u = d.usage;
    const worn = Object.entries(u.count).filter(([id]) => byId[id]).sort((a, b) => b[1] - a[1]);
    return h("section", { class: "section" },
      h("h3", {}, "🧹 옷장 정리"),
      d.checks.length ? d.checks.map((c) => alert(c.level, c.text)) : caption("눈에 띄는 문제는 없어요."),
      d.lookAlikes.length ? details(`👯 추천에서 서로 구별되지 않는 옷 ${d.lookAlikes.length}묶음`, [
        caption("종류·두께가 같은 옷은 보온력 계산에서 똑같이 보여요. 실제로 두께가 다르면 고쳐 주면 추천이 더 정확해져요."),
        h("ul", { class: "list" }, d.lookAlikes.map((g) => h("li", {}, `${g.type} (${W().isShoeType(g.type) ? W().shoeSeasonText(g.thickness) : g.thickness}) ${g.count}벌 — 색: ${g.colors.join(", ")}`))),
      ], true) : null,
      worn.length ? details(`👕 착용 기록에 나온 옷 ${u.worn}벌 / ${u.total}벌`, [
        h("div", { class: "worn-list" }, worn.slice(0, 12).map(([id, n]) => h("div", { class: "worn" },
          views.itemImage(byId[id], `${byId[id].type} · ${n}일`, "sm")))),
        caption(`가장 최근 기록: ${Object.values(u.last).sort().slice(-1)[0] || "-"}`),
      ]) : caption("착용 기록이 쌓이면 자주 입는 옷과 안 입는 옷을 보여 드려요."));
  }

  // ===================================================================
  // ⑤ 룩북 · 안 입는 옷 규칙 · 에이전트 기억
  // ===================================================================
  function lookbookBlock() {
    const likes = prefs().data.likes;
    const byId = Object.fromEntries(store().items.map((it) => [it.id, it]));
    return h("section", { class: "section" },
      h("h3", {}, `❤️ 룩북 · ${likes.length}벌`),
      caption("'오늘 코디'나 대화에서 ❤️ 저장한 코디예요. 저장한 코디에 들어간 옷은 다음 추천에서 조금 더 자주 골라요."),
      likes.length ? h("div", { class: "lookbook" }, likes.map((l) => {
        const outfit = Object.fromEntries(C.OUTFIT_ROLES.map((r) => [r, byId[l.items[r]] || null]));
        const missing = Object.values(l.items).filter((id) => !byId[id]).length;
        return h("div", { class: "card look-card" },
          h("p", { class: "look-card-head" }, h("b", {}, l.label || `${l.occasion || ""} 코디`), h("span", { class: "caption" }, ` ${String(l.saved_at || "").slice(0, 10)}`)),
          views.miniLook(outfit, { dress: l.dress ? byId[l.dress] : null }),
          missing ? caption(`옷장에서 지운 옷 ${missing}벌이 있어요.`) : null,
          h("div", { class: "row" },
            button("💬 이 코디로 물어보기", () => { app().ui.chatPrefill = `${Object.values(outfit).filter(Boolean).map((it) => it.type).join(", ")} 이 조합 언제 입으면 좋아?`; app().selectTab("chat"); }, { small: true }),
            button("🗑️ 빼기", async () => { await prefs().removeLike(l.id); app().refresh(); }, { small: true })));
      })) : caption("아직 저장한 코디가 없어요."),
      prefs().data.dislikes.length ? h("div", { class: "row" }, caption(`👎 다시 고르지 않는 조합 ${prefs().data.dislikes.length}개`),
        button("초기화", async () => { await prefs().clearDislikes(); app().refresh(); }, { small: true })) : null);
  }

  const TYPE_KEYS = Object.keys(C.CLOTHING_TYPES);
  function avoidBlock() {
    const ui = app().ui, p = prefs();
    ui.avoidType = ui.avoidType || "패딩";
    ui.avoidThick = ui.avoidThick || "얇음";
    const items = store().items;
    const skipped = items.filter((it) => p.isSkipped(it.id));
    const hit = (r) => items.filter((it) => I().isAvoided(it, { avoid: [r] })).length;
    return h("section", { class: "section" },
      h("h3", {}, "🚫 안 입는 옷"),
      caption("여기 있는 옷은 오늘 코디·예보·대화·구매 추천에서 모두 빼요. 대화창에서 '경량패딩은 추천하지 마'라고 말해도 돼요."),
      p.data.avoid.length ? h("ul", { class: "chip-list" }, p.data.avoid.map((r, i) => h("li", { class: "chip-item" },
        `${I().ruleText(r)} · ${hit(r)}벌`, h("button", { type: "button", class: "chip-x", title: "규칙 지우기", onclick: async () => { await p.removeAvoidRule(i); app().refresh(); } }, "×")))) : caption("규칙이 없어요."),
      h("div", { class: "row avoid-add" },
        select(TYPE_KEYS, ui.avoidType, (v) => { ui.avoidType = v; }, { label: "종류" }),
        select(["", "얇음", "중간", "두꺼움"], ui.avoidThick, (v) => { ui.avoidThick = v; }, { label: "두께", format: (k) => k || "모든 두께" }),
        button("➕ 규칙 추가", async () => {
          const ok = await p.addAvoidRule({ type: ui.avoidType, thickness: ui.avoidThick || null });
          toast(ok ? "추가했어요." : "이미 있는 규칙이에요.");
          ui.gap = null; app().refresh();
        }, { small: true })),
      skipped.length ? details(`옷 하나씩 뺀 옷 ${skipped.length}벌`, [
        h("div", { class: "worn-list" }, skipped.map((it) => h("div", { class: "worn" }, views.itemImage(it, `${it.type} · ${it.thickness}`, "sm"),
          button("다시 추천", async () => { await p.unskipItems([it.id]); app().refresh(); }, { small: true })))),
      ], true) : null,
      agentMemoryImport());
  }

  /** 개인 에이전트(예약 작업)가 드라이브에 남긴 memory_*.json 을 골라 규칙·두께 고침을 가져오기 */
  function agentMemoryImport() {
    const ui = app().ui, p = prefs();
    const area = h("div", {});
    const input = h("input", { type: "file", accept: "application/json,.json", class: "visually-hidden", onchange: async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const mem = JSON.parse(await f.text());
        ui.agentImport = { name: f.name, ...p.parseAgentMemory(mem), summary: mem.profile && mem.profile.summary };
      } catch (err) { toast(`읽지 못했어요: ${errText(err)}`); return; }
      app().refresh();
    } });
    const r = ui.agentImport;
    if (r) {
      const byId = Object.fromEntries(store().items.map((it) => [it.id, it]));
      const fixes = r.fixes.filter((f) => byId[f.id] && byId[f.id].thickness !== f.thickness);
      area.append(h("div", { class: "card" },
        h("p", {}, h("b", {}, r.name)),
        r.summary ? caption(`요약: ${r.summary}`) : null,
        r.avoid.length ? h("ul", { class: "list" }, r.avoid.map((a) => h("li", {}, `🚫 ${a.label || a.type}${a.thickness ? `(${a.type}·${a.thickness})` : ""} — "${a.from}"`))) : null,
        fixes.length ? h("ul", { class: "list" }, fixes.map((f) => h("li", {}, `✏️ ${byId[f.id].type}(${byId[f.id].thickness} → ${f.thickness}) — ${f.note}`))) : null,
        r.skipped.length ? caption(`앱에 없는 종류라 건너뜀: ${r.skipped.join(" / ")}`) : null,
        !r.avoid.length && !fixes.length ? caption("가져올 규칙이 없어요.") : null,
        h("div", { class: "row" },
          r.avoid.length || fixes.length ? button("✅ 적용하기", async () => {
            for (const a of r.avoid) await p.addAvoidRule(a);
            for (const f of fixes) byId[f.id].thickness = f.thickness;
            if (fixes.length) await store().save();
            ui.agentImport = null; ui.gap = null;
            toast(`규칙 ${r.avoid.length}개 · 두께 고침 ${fixes.length}개 적용`);
            app().refresh();
          }, { kind: "primary", small: true }) : null,
          button("닫기", () => { ui.agentImport = null; app().refresh(); }, { small: true }))));
    }
    return details("🤖 개인 에이전트 기억 파일 불러오기", [
      caption("예약 작업(개인 에이전트)이 구글 드라이브 agent 폴더에 남긴 memory_….json 을 고르면, '안 입는 옷' 규칙과 옷 두께 고침을 확인 후 가져와요."),
      h("label", { class: "btn btn-secondary btn-sm" }, input, "📂 memory 파일 고르기"), area,
    ], Boolean(r));
  }

  // ===================================================================
  // 탭
  // ===================================================================
  WS.ui.tabs.style = async (root) => {
    const ui = app().ui;
    const all = store().items;
    const items = prefs().usableItems(all);
    if (!all.length) {
      render(root, alert("info", "옷장이 비어 있어요. 옷을 넣으면 색·성향·상황별 준비도와 살 옷 순위를 보여 드려요."), WS.ui.views.welcomeCard());
      return;
    }
    const focus = prefs().data.focus_occasions;
    const key = `${all.length}|${items.length}|${focus.join(",")}|${prefs().data.avoid.length}|${WS.services.reviews.reviews.length}|${all.map((x) => x.thickness[0] + x.type).join("")}`;
    if (!ui.diag || ui.diagKey !== key) {
      render(root, WS.ui.spinner("옷장을 분석하는 중…"));
      await new Promise((r) => setTimeout(r, 0));
      ui.diag = I().diagnose(items, { reviews: WS.services.reviews.reviews, model: myModel(), occasions: focus });
      ui.diag.lookAlikes = I().lookAlikes(all);
      ui.diag.checks = I().qualityChecks(all);
      ui.diag.usage = I().usage(WS.services.reviews.reviews, all);
      ui.diagKey = key;
      if (ui.gapKey !== key) { ui.gap = null; ui.gapKey = key; }
    }
    const d = ui.diag;
    render(root,
      hero(d),
      h("div", { class: "grid grid-2 style-cards" }, colorBlock(d), vibeBlock(d)),
      readyBlock(d, focus),
      gapBlock(items, focus),
      tidyBlock(d),
      lookbookBlock(),
      avoidBlock());
  };
})();

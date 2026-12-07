/* =====================================================================
 * ui/today_view.js — 🌤️ 오늘 코디 화면 (다시 디자인)
 *
 *   ① 날씨 띠      : 지금 날씨 (날씨·체감온도에 맞춰 띠 색이 바뀜)
 *   ② 코디 보드    : 배경을 지운 옷 사진을 바닥에 펼쳐 놓은 듯 배치 + 옷마다 보온력 꼬리표
 *   ③ 오늘 하루    : 체감온도 곡선 + 아침·점심·저녁마다 '필요한 보온력 vs 입은 보온력'과 체감 확률
 *   ④ 아래로       : 착용 기록(하루 세 번) · 쇼핑 바로가기 · AI 코멘트 (기존 기능)
 *
 * 계산은 core/comfort.js(보온력·코디)와 core/visual.js(색·배경·곡선)에 있고, 이 파일은 그리기만 합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, rich, caption, alert, details, button, select, toast, errText, fmt } = WS.ui;
  const views = WS.ui.views;
  const K = () => WS.core.comfort;
  const V = () => WS.core.visual;
  const F = () => WS.core.feedback;
  const W = () => WS.core.weather;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;
  const render = (root, ...children) => { root.replaceChildren(); WS.ui.append(root, children); };

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }

  // 평가 색 (검증한 범주 팔레트: 파랑·청록·주황) — 색만으로 구분하지 않도록 항상 글자와 함께
  const VERDICT_COLORS = { cold: "#2a78d6", good: "#1baf7a", hot: "#eb6834" };
  const VERDICT_WORDS = { cold: "춥다", good: "딱 좋다", hot: "덥다" };
  const pct = (v) => `${Math.round(v * 100)}%`;
  const c2 = (v) => Number(v).toFixed(2);
  const hm = (t) => String(t || "").replace(/^0/, "");
  const itemsById = () => Object.fromEntries(store().items.map((it) => [it.id, it]));
  const thicknessText = (it) => (W().isShoeType(it.type) ? W().shoeSeasonText(it.thickness) : it.thickness);

  // ===================================================================
  // ① 날씨 띠
  // ===================================================================
  function weatherBand(s, current, theme, client, extras) {
    return h("section", { class: "wx", style: { "--wx-from": theme.from, "--wx-to": theme.to, "--wx-accent": theme.accent, "--wx-ink": theme.ink } },
      h("div", { class: "wx-main" },
        h("p", { class: "wx-place" }, `${s.sido} ${s.sigungu}`),
        h("p", { class: "wx-now" },
          h("span", { class: "wx-temp" }, `${fmt(current.temp)}°`),
          h("span", { class: "wx-cond" }, current.weather, h("br", {}), `체감 ${fmt(current.feelsLike)}°`))),
      h("dl", { class: "wx-facts" },
        h("div", {}, h("dt", {}, "습도"), h("dd", {}, `${fmt(current.humidity, 0)}%`)),
        h("div", {}, h("dt", {}, "바람"), h("dd", {}, `${fmt(current.wind)} m/s`)),
        h("div", {}, h("dt", {}, "오늘 강수확률"), h("dd", {}, `${fmt(current.rainProbToday, 0)}%`)),
        h("div", {}, h("dt", {}, "기준"), h("dd", {}, String(current.time || "").slice(11, 16) || "-"))),
      extras.length ? h("ul", { class: "wx-extras" }, extras.map((e) => h("li", {}, e))) : null,
      h("p", { class: "wx-source" }, "날씨: ", h("a", { href: client.sourceUrl, target: "_blank", rel: "noopener" }, client.sourceName), " · 인증키 없이 연결"));
  }

  // ===================================================================
  // ② 코디 보드 — 바닥에 펼쳐 놓은 옷 (flat-lay)
  // ===================================================================
  const AREA = { "겉옷": "outer", "상의": "top", "하의": "bottom", "신발": "shoes", "원피스": "top" };

  function piece(role, item, onCutout) {
    const clo = K().cloOf(item);
    const enabled = app().settings.cutout_enabled !== false;
    const img = h("img", { alt: `${item.type} (${thicknessText(item)})`, class: "orig", src: store().imageUrl(item.id) || "" });
    const apply = (r) => {
      if (r && r.ok && r.url) { img.src = r.url; img.className = "cut"; }
      onCutout(item, r);
    };
    if (enabled) {
      const pre = WS.services.cutout.peek(item);
      if (pre) apply(pre);
      else WS.services.cutout.get(item).then(apply);
    } else onCutout(item, null);
    return h("div", { class: `piece piece-${AREA[role]}` },
      store().imageUrl(item.id) ? img : views.swatchImage(item),
      h("span", { class: "tag", title: `${item.type} · ${thicknessText(item)} · 보온력 ${c2(clo)} clo` },
        h("b", {}, c2(clo)), " clo", h("small", {}, `${item.type} · ${thicknessText(item)}`)));
  }

  /** 코디 색 팔레트 + 색 조합 설명 (옷 사진에서 뽑은 대표색) */
  function paletteRow(items) {
    const row = h("div", { class: "palette" }, h("p", { class: "palette-title" }, "오늘의 색"));
    const chips = h("ul", { class: "palette-chips" });
    const note = h("p", { class: "palette-note" });
    row.append(chips, note);
    const lists = new Map();
    const draw = () => {
      const ordered = items.map((it) => lists.get(it.id) || (it.color ? [{ hex: it.color, weight: 1 }] : []));
      const hexes = V().outfitPalette(ordered);
      chips.replaceChildren(...hexes.map((hex) => {
        const name = C.COLOR_NAME_KO[WS.core.colors.hexToColorName(hex)] || "";
        return h("li", {}, h("span", { class: "chip", style: { background: hex }, title: hex }), h("span", { class: "chip-name" }, name));
      }));
      const hm2 = V().harmony(hexes);
      note.replaceChildren(hm2.title ? h("b", {}, hm2.title) : "", hm2.title ? " — " : "", hm2.text);
    };
    draw();
    return { el: row, update: (item, r) => { if (r && r.palette && r.palette.length) { lists.set(item.id, r.palette); draw(); } } };
  }

  function board(outfit, needOuter) {
    const items = C.OUTFIT_ROLES.map((r) => outfit[r]).filter(Boolean);
    const pal = paletteRow(items);
    const wrap = h("div", { class: `board${outfit["겉옷"] ? "" : " no-outer"}` });
    for (const role of C.OUTFIT_ROLES) {
      const it = outfit[role];
      if (it) wrap.append(piece(role, it, pal.update));
      else if (role !== "겉옷") wrap.append(h("div", { class: `piece piece-${AREA[role]} piece-empty` }, h("p", {}, `옷장에 맞는 ${role}이 없어요`)));
    }
    const note = !outfit["겉옷"] && needOuter ? alert("warn", "겉옷이 필요한 날인데 옷장에 맞는 겉옷이 없어요. '👕 내 옷장'에서 겉옷을 등록해 보세요.") : null;
    return h("div", { class: "look-left" }, wrap, pal.el, note);
  }

  // ===================================================================
  // ③ 오늘 하루 — 체감온도 곡선 + 시간대별 계획
  // ===================================================================
  function dayCurve(series, plan) {
    if (series.length < 2) return null;
    const Wd = 520, Ht = 150, padL = 34, padR = 12, top = 26, bottom = 24;
    const hours = series.map((p) => p.hour);
    const x0 = Math.min(...hours), x1 = Math.max(...hours);
    const vals = series.flatMap((p) => [p.feels, p.temp]).filter((v) => v !== null);
    let lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
    if (hi - lo < 6) { const mid = (hi + lo) / 2; lo = Math.floor(mid - 3); hi = Math.ceil(mid + 3); }
    const x = (hr) => padL + ((hr - x0) / Math.max(1, x1 - x0)) * (Wd - padL - padR);
    const y = (v) => top + ((hi - v) / (hi - lo)) * (Ht - top - bottom);
    const root = svg("svg", { viewBox: `0 0 ${Wd} ${Ht}`, class: "curve", role: "img", "aria-label": "오늘 시간별 체감온도" });
    // 가로 눈금 3개 (흐리게)
    const ticks = [lo, Math.round((lo + hi) / 2), hi];
    for (const t of ticks) {
      root.append(svg("line", { x1: padL, x2: Wd - padR, y1: y(t), y2: y(t), class: "grid" }),
        svg("text", { x: padL - 6, y: y(t) + 4, "text-anchor": "end", class: "axis" }, `${t}°`));
    }
    for (const hr of [6, 9, 12, 15, 18, 21]) if (hr >= x0 && hr <= x1) root.append(svg("text", { x: x(hr), y: Ht - 6, "text-anchor": "middle", class: "axis" }, `${hr}시`));
    // 지금
    const now = new Date(), nowH = now.getHours() + now.getMinutes() / 60;
    if (nowH >= x0 && nowH <= x1) {
      root.append(svg("line", { x1: x(nowH), x2: x(nowH), y1: top - 8, y2: Ht - bottom, class: "now" }),
        svg("text", { x: x(nowH) + 4, y: top - 12, class: "axis now-label" }, "지금"));
    }
    // 체감온도 선
    const pts = series.filter((p) => p.feels !== null);
    root.append(svg("polyline", { points: pts.map((p) => `${x(p.hour)},${y(p.feels)}`).join(" "), class: "feels-line" }));
    // 아침·점심·저녁 표시
    for (const p of plan) {
      if (!p.time) continue;
      const [hh, mm] = p.time.split(":").map(Number);
      const hr = hh + mm / 60;
      if (hr < x0 || hr > x1) continue;
      root.append(svg("line", { x1: x(hr), x2: x(hr), y1: top - 4, y2: Ht - bottom, class: "slot-mark" }),
        svg("circle", { cx: x(hr), cy: y(p.feels), r: 4.5, class: "slot-dot" }),
        svg("text", { x: x(hr), y: top - 10, "text-anchor": "middle", class: "slot-label" }, `${p.key} ${hm(p.time)}`));
    }
    // 마우스를 올리면 그 시각의 값
    const wrap = h("div", { class: "curve-wrap" }, root);
    const tip = h("div", { class: "curve-tip", hidden: true });
    const cross = svg("line", { x1: 0, x2: 0, y1: top, y2: Ht - bottom, class: "cross", visibility: "hidden" });
    root.append(cross, svg("rect", { x: padL, y: 0, width: Wd - padL - padR, height: Ht, fill: "transparent", class: "hit" }));
    wrap.append(tip);
    const move = (ev) => {
      const box = root.getBoundingClientRect();
      const sx = ((ev.clientX - box.left) / box.width) * Wd;
      const hr = Math.round(x0 + ((sx - padL) / (Wd - padL - padR)) * (x1 - x0));
      const p = series.find((q) => q.hour === hr);
      if (!p) return;
      cross.setAttribute("x1", x(hr)); cross.setAttribute("x2", x(hr)); cross.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.replaceChildren(h("b", {}, `${hr}시`), ` 체감 ${fmt(p.feels)}° · 기온 ${fmt(p.temp)}°`);
      tip.style.left = `${(x(hr) / Wd) * 100}%`;
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
    return h("figure", { class: "curve-fig" }, h("figcaption", {}, "시간별 체감온도"), wrap);
  }

  /** 춥다·딱 좋다·덥다 확률 막대 (색 + 글자) */
  function probBar(probs) {
    const parts = [["cold", probs.cold], ["good", probs.good], ["hot", probs.hot]];
    return h("div", { class: "prob" },
      h("div", { class: "prob-bar", role: "img", "aria-label": parts.map(([k, v]) => `${VERDICT_WORDS[k]} ${pct(v)}`).join(", ") },
        parts.map(([k, v]) => (v >= 0.005 ? h("span", { class: "prob-seg", style: { flexGrow: String(v), background: VERDICT_COLORS[k] }, title: `${VERDICT_WORDS[k]} ${pct(v)}` }) : null))),
      h("p", { class: "prob-text" }, parts.map(([k, v]) => h("span", {}, h("i", { style: { background: VERDICT_COLORS[k] } }), `${VERDICT_WORDS[k]} ${pct(v)}`))));
  }

  function planRows(plan, hasOuter) {
    return h("ol", { class: "plan" }, plan.map((p) => {
      const outer = !hasOuter ? "겉옷 없이" : K().outerWord(p);
      return h("li", { class: `plan-row${p.wearOuter || p.outerOpen ? " with-outer" : ""}` },
        h("div", { class: "plan-when" }, h("b", {}, p.key), h("span", {}, hm(p.time))),
        h("div", { class: "plan-body" },
          h("p", { class: "plan-line" }, `체감 ${fmt(p.feels)}° · 필요 ${c2(p.target)} clo · 입은 옷 ${c2(p.clo)} clo`, h("span", { class: "plan-outer" }, outer)),
          probBar(p.probs)));
    }));
  }

  function modelNote(model, method, offset) {
    const status = model.ready
      ? `내 체감 (기록 ${model.n}개로 학습): ${K().deltaText(model.delta)}` +
        (K().MODEL_SLOTS.some((k) => Math.abs(model.slot[k]) >= 0.02) ? ` · 시간대 ${K().MODEL_SLOTS.map((k) => `${k} ${model.slot[k] >= 0 ? "+" : "−"}${Math.abs(model.slot[k]).toFixed(2)}`).join(" / ")}` : "")
      : `내 체감은 아직 기본값이에요 — 옷 정보·날씨가 있는 기록이 ${K().MIN_ROWS}개 쌓이면 학습을 시작해요 (지금 ${model.n}개).`;
    const off = app().settings.use_personal_offset === false ? " · 지금은 학습 결과를 반영하지 않음 (기준선 측정 중)" : "";
    const methodNote = method === "band"
      ? `기존 방식(기온 → 두께 구간${offset ? `, ℃ 보정 ${offset > 0 ? "+" : "−"}${Math.abs(offset).toFixed(1)}℃` : ""})으로 골랐어요. 아래 확률은 보온력 모델로 계산한 값이에요.`
      : "아침·점심·저녁 모두 '딱 좋을' 확률이 가장 높은 조합이에요. 기본 옷은 하루 내내, 겉옷은 시간대마다 입기·앞 열기·벗기를 고른다고 보고 골랐어요.";
    return h("div", { class: "model-note" }, h("p", {}, methodNote), h("p", { class: "caption" }, status + off));
  }

  // ===================================================================
  // 오늘 코디 묶음
  // ===================================================================
  function occasionPicker() {
    const ui = app().ui;
    const keys = Object.keys(C.OCCASIONS);
    if (!keys.includes(ui.todayOccasion)) ui.todayOccasion = keys[0];
    return h("div", { class: "occasions", role: "group", "aria-label": "상황" }, keys.map((k) => h("button", {
      type: "button", class: `occ${k === ui.todayOccasion ? " active" : ""}`, "aria-pressed": k === ui.todayOccasion ? "true" : "false",
      title: C.OCCASIONS[k].desc, onclick: () => { ui.todayOccasion = k; ui.todayScene = null; app().refresh(); },
    }, `${C.OCCASIONS[k].emoji} ${k}`)), scenePicker());
  }

  /** v4.9 특별한 자리 (결혼식 하객·면접·조문·등산 …) — 고르면 그 자리의 기본 상황으로 바뀜 */
  function scenePicker() {
    const ui = app().ui, SC = WS.core.scenes;
    if (!SC) return null;
    const keys = ["", ...SC.SCENES.map((x) => x.key)];
    return h("div", { class: "scene-pick" }, select(keys, ui.todayScene || "", (v) => {
      ui.todayScene = v || null;
      if (v) ui.todayOccasion = SC.get(v).base;
      app().refresh();
    }, { format: (k) => (k ? `${SC.get(k).emoji} ${SC.get(k).label}` : "📋 특별한 자리 고르기 (하객·면접·등산 …)") }));
  }

  function recommend(wardrobe, current, slots, occ, used, { scene = null, rain = false } = {}) {
    const s = app().settings;
    const model = WS.services.reviews.comfortModel(s, itemsById());
    if (s.rec_method === "band") {
      const offset = WS.services.reviews.currentOffset(s);
      const temp = F().effectiveTemp(current.temp, offset);
      const r = WS.core.outfit.pickOneOutfit(wardrobe, temp, occ, used);
      const c = K().outfitClo(r.outfit);
      const plan = K().planDay(model, c.base, c.outer, slots);
      return { ...r, plan, clo: { base: c.base, outer: c.outer }, comfort: K().meanGood(plan), method: "band", model, offset, temp };
    }
    const po = WS.services.prefs.pickOptions();            // ❤️ 룩북 가산점 · 👎 별로인 조합 빼기
    const SC = WS.core.scenes;
    const warm = Math.max(...slots.map((x) => Number(x.feels)));
    const bonus = SC ? SC.mergeBonus(po.bonus, SC.bonusFor(wardrobe, scene, { rain, warm })) : po.bonus;
    const exclude = SC ? SC.excludeFor(wardrobe, scene, slots) : null;
    const opts = { slots, model, occasion: occ, usedCounts: used, bonus, avoidCombos: po.avoidCombos, exclude };
    const r = K().pickComfortOutfit(wardrobe, opts);
    // v4.10 기록 없이(기본값) 골랐다면 — 같은 조건에서 내 체감만 빼고 다시 골라, '나에게' 딱 좋을 확률을 비교
    let baseline = null;
    if (model.ready) {
      const b = K().pickComfortOutfit(wardrobe, { ...opts, model: K().emptyModel() });
      const c = K().outfitClo(b.outfit);
      baseline = { outfit: b.outfit, dress: b.dress, comfortMine: K().meanGood(K().planDay(model, c.base, c.outer, slots)) };
    }
    return { ...r, method: "clo", model, offset: 0, temp: current.temp, baseline };
  }

  /** 특별한 자리·비 오는 날: 왜 이렇게 골랐는지 + 입는 요령 */
  function sceneNote(outfit, scene, rain) {
    const SC = WS.core.scenes;
    const tips = SC.tips(scene, { rain });
    return h("div", { class: "scene-tips" },
      h("ul", { class: "why" }, SC.explain(outfit, scene, { rain }).map((l) => rich(l, "li"))),
      tips.length ? h("p", { class: "caption" }, `💡 ${tips.join(" · ")}`) : null);
  }

  /** 🧠 내 체감이 바꾼 것 — 배운 체질 한 줄 + 기록 없이 골랐다면 vs 지금 추천 (v4.10) */
  function learnCard(rec) {
    const model = rec.model;
    if (rec.method !== "clo" || !model || !model.ready || !rec.baseline) return null;
    const b = rec.baseline;
    const ids = (o) => C.OUTFIT_ROLES.map((r) => (o[r] ? o[r].id : "-")).join("|");
    const same = ids(b.outfit) === ids(rec.outfit) && (b.dress ? b.dress.id : null) === (rec.dress ? rec.dress.id : null);
    const learned = WS.ui.views.learnedText ? WS.ui.views.learnedText(model) : K().deltaText(model.delta);
    const head = rich(`🧠 **내 체감이 바꾼 것** — 기록 ${model.n}칸으로 배운 것: **${learned}**`, "p");
    if (same) {
      return h("div", { class: "learn-card" }, head,
        caption(`오늘은 기본값으로 골라도 같은 코디예요. 대신 '딱 좋을' 확률과 겉옷 입기·벗기 시점은 내 체감으로 계산했어요.`));
    }
    const mini = WS.ui.views.miniLook;
    const gain = rec.comfort - b.comfortMine;
    return h("div", { class: "learn-card" }, head,
      h("div", { class: "learn-compare" },
        h("div", {}, h("p", { class: "label" }, `기록 없이(기본값) 골랐다면 · 나에게 딱 좋을 확률 ${pct(b.comfortMine)}`), mini ? mini(b.outfit, { dress: b.dress }) : null),
        h("div", {}, h("p", { class: "label" }, `내 체감 반영 (지금 추천) · ${pct(rec.comfort)}${gain > 0.005 ? ` ▲${Math.round(gain * 100)}%p` : ""}`), mini ? mini(rec.outfit, { dress: rec.dress }) : null)));
  }

  function lookSection(wardrobe, current, slots, series, rainProb, wind, loc, { offline = false } = {}) {
    const ui = app().ui;
    const picker = occasionPicker();
    const occ = ui.todayOccasion;
    const SC = WS.core.scenes;
    const scene = SC ? SC.get(ui.todayScene) : null;
    const rain = (rainProb || 0) >= 60;
    const usedKey = scene ? `${occ}:${scene.key}` : occ;
    ui.todayShown = ui.todayShown || {};
    const used = (ui.todayShown[usedKey] = ui.todayShown[usedKey] || {});
    const rec = recommend(wardrobe, current, slots, occ, used, { scene, rain });
    const { outfit, dress } = rec;
    const hasOuter = Boolean(outfit["겉옷"]);
    const anything = Object.values(outfit).some(Boolean);

    const right = h("div", { class: "look-right" },
      h("h3", { class: "day-title" }, "오늘 하루"),
      dayCurve(series, rec.plan),
      planRows(rec.plan, hasOuter),
      h("p", { class: "clo-sum" },
        `기본 옷 ${c2(rec.clo.base)} clo`, hasOuter ? ` + 겉옷 ${c2(rec.clo.outer)} clo = ${c2(rec.clo.base + rec.clo.outer)} clo` : "",
        h("span", {}, ` · 하루 평균 '딱 좋을' 확률 ${pct(rec.comfort)}`)),
      modelNote(rec.model, rec.method, rec.offset),
      learnCard(rec),
      h("div", { class: "row look-actions" },
        button("❤️ 저장", async () => {
          const r = await WS.services.prefs.addLike({ outfit, occasion: occ, label: `${F().dateKey().slice(5).replace("-", "/")} ${occ}`, comfort: rec.comfort, source: "today" });
          toast(r.added ? "❤️ 룩북에 저장했어요 ('🪞 스타일 진단' 탭)" : "이미 룩북에 있는 코디예요.");
        }, { kind: "primary" }),
        button("👎 별로", async () => {
          await WS.services.prefs.addDislike(outfit);
          ui.justDisliked = occ;
          toast("이 조합은 다시 고르지 않을게요.");
          app().refresh();
        }, { title: "이 조합(상의·하의·겉옷·신발)을 다시 고르지 않아요" }),
        button("🛍️ 새 옷으로 바꿔 보기", () => { ui.upgradeFor = K().comboKey(outfit) + occ; app().refresh(); },
          { title: "옷장 옷이 마음에 안 들 때 — 오늘 날씨·상황에서 이 코디를 바꿔 줄 새 옷" }),
        button("🔀 다른 코디 보기", () => { WS.core.outfit.markAsUsed(used, outfit, dress); app().refresh(); }),
        button("↩️ 처음 추천으로", () => { ui.todayShown[usedKey] = {}; app().refresh(); })),
      details("🧮 보온력은 이렇게 계산해요", [
        h("ul", { class: "list" },
          rich("**보온력(clo)**: 옷이 몸의 열을 얼마나 막는지 나타내는 표준 단위예요. 정장 한 벌이 약 1 clo예요.", "li"),
          rich(`**입은 옷** = 속옷·양말 ${c2(K().BASE_CLO)} + 옷마다의 clo (꼬리표 숫자). 옷 종류·두께별 값은 ISO 9920·ASHRAE 55 표의 비슷한 옷을 참고했어요.`, "li"),
          rich(`**필요한 보온력** = ${K().NEED_A} − ${K().NEED_B} × 체감온도 (체감 1℃ 내려갈 때마다 ${K().NEED_B} clo 더) + 내 체감 보정`, "li"),
          rich(`**체감 확률**: 입은 옷 − 필요한 보온력이 ±${K().BAND} clo 안이면 '딱 좋다'가 가장 커요. 착용 기록이 쌓이면 '내 체감 보정'을 다시 배워요.`, "li")),
      ]));

    // 🛍️ 새 옷으로 바꿔 보기 (오늘 날씨·이 상황에서, 지금 코디보다 나빠지지 않는 새 옷)
    let upgrade = null;
    if (anything && ui.upgradeFor === K().comboKey(outfit) + occ) {
      const key = ui.upgradeFor + slots.map((x) => Math.round(x.feels)).join(",");
      if (!ui.upgradeCache || ui.upgradeCache.key !== key) {
        ui.upgradeCache = { key, u: WS.core.insight.upgradeOptions(wardrobe, { slots, occasion: occ, model: rec.model, prefs: WS.services.prefs.data, outfit }) };
      }
      upgrade = h("section", { class: "section upgrade" },
        h("div", { class: "row" }, h("h3", {}, "🛍️ 이 코디 대신 새 옷을 넣는다면"), button("닫기", () => { ui.upgradeFor = null; app().refresh(); }, { small: true })),
        caption(`오늘 날씨와 '${occ}' 상황에서 옷장에 없는 옷을 한 벌씩 넣어 다시 골라 봤어요. 지금 코디보다 날씨·상황이 나빠지지 않는 것만, 좋은 순서예요. ` +
          "옷장에 이미 3벌 이상 있는 종류와 오늘 계절에 안 맞는 옷은 뺐어요. 옷 이름을 누르면 무신사에서 찾아요."),
        views.upgradeList(ui.upgradeCache.u, { occasion: occ }));
    }
    const disliked = ui.justDisliked === occ ? alert("info", "👎 그 조합은 빼고 다시 골랐어요. 옷장 옷이 다 마음에 안 들면 [🛍️ 새 옷으로 바꿔 보기]를 눌러 보세요.") : null;
    ui.justDisliked = null;

    const body = anything
      ? h("div", { class: "look-grid" }, board(outfit, rec.needOuter), right)
      : alert("info", "오늘 날씨에 맞출 옷이 옷장에 없어요. '👕 내 옷장'에서 옷을 더 등록해 보세요.");

    const dressAlt = dress && rec.method === "clo" && rec.dressOption ? details(`👗 원피스로 입는다면 — 하루 평균 '딱 좋을' 확률 ${pct(rec.dressOption.comfort)}`, [
      views.itemImage(dress, `${dress.type} · ${dress.thickness} · ${c2(K().cloOf(dress))} clo`, "md"),
      caption(rec.dressOption.outer ? `겉옷은 ${rec.dressOption.outer.type}(${c2(K().cloOf(rec.dressOption.outer))} clo)과 함께 입는 게 좋아요.` : "겉옷 없이도 괜찮아요."),
    ]) : null;

    const planOuter = Object.fromEntries(rec.plan.map((p) => [p.key, p.wearOuter || p.outerOpen]));   // 앞을 열어도 '입고 있음'
    return [
      h("section", { class: "look" }, h("div", { class: "look-head" }, h("h2", {}, "오늘의 코디"), picker), disliked,
        anything && SC && (scene || rain) ? sceneNote(rec.outfit, scene, rain) : null, body, dressAlt),
      upgrade,
      // 날씨를 못 받은 날(평년 기온으로 고름)은 착용 평가를 받지 않음 — 가짜 날씨로 내 체감을 잘못 배우지 않게
      anything && !offline ? views.reviewBox({ outfit, dress, occasion: occ, current, rainProb, offset: rec.offset, loc,
        comfort: { method: rec.method, delta: rec.model.delta }, planOuter }) : null,
      anything ? views.shopping(outfit) : null,
      anything && !offline ? views.aiAdvice(outfit, dress, current, rec.temp, rainProb, wind, { occasion: occ, style: C.OCCASION_TO_STYLE[occ] || "" }) : null,
    ];
  }

  // ===================================================================
  // 탭 그리기 (tabs.js 의 기존 '오늘 코디'를 바꿈)
  // ===================================================================
  WS.ui.tabs.today = async (root) => {
    const s = app().settings, client = app().weather;
    const info = W().getRegionInfo(s.sido, s.sigungu);
    render(root, WS.ui.spinner("현재 날씨 조회 중..."));
    let current;
    try {
      current = await client.getCurrent(info.lat, info.lon);
    } catch (e) {
      // 날씨를 못 받아도 빈 화면이 되지 않게: 이번 달 평년 기온(아침≈최저·점심≈최고)으로 코디를 고름
      const m = new Date().getMonth() + 1;
      const [lo, hi] = C.KOREAN_MONTHLY_TEMPS[m];
      const slots = K().slotsFromDaily(lo, hi);
      const fake = { temp: (lo + hi) / 2, feelsLike: (lo + hi) / 2, weatherCode: 1, humidity: 60, wind: 2, rainProbToday: 0 };
      const wardrobe = WS.services.prefs.usableItems(store().items);
      render(root, h("h2", {}, `📍 ${s.sido} ${s.sigungu}`),
        alert("warn", `날씨를 받지 못했어요 (${errText(e)}). 대신 **${m}월 평년 기온(아침 ${lo}° · 낮 ${hi}°)**으로 골랐어요. 인터넷이 되면 '다시 불러오기'를 눌러 주세요.`),
        button("🔄 다시 불러오기", () => app().refresh()),
        wardrobe.length ? lookSection(wardrobe, fake, slots, [], 0, 2, info, { offline: true })
          : views.welcomeCard());
      return;
    }
    let hourly = null;
    try { hourly = await client.getHourly(info.lat, info.lon); } catch (e) { /* 시간별 예보 없이 현재 날씨 하나로 */ }
    const today = F().dateKey();
    const temp = current.temp ?? 15;
    const feels = current.feelsLike ?? temp;
    let slots = hourly ? K().slotsFromHourly(hourly, today) : [];
    if (!slots.length) slots = [{ key: F().slotForTime(new Date()), time: "", feels, temp }];
    const series = hourly ? V().hourlySeries(hourly, today) : [];
    const theme = V().weatherTheme(current.weatherCode, feels);
    const rainProb = current.rainProbToday || 0;
    const wind = current.wind ?? 0;
    const minFeels = Math.min(...slots.map((p) => p.feels));
    const extras = W().weatherExtras(minFeels, rainProb, wind);
    const wardrobe = WS.services.prefs.usableItems(store().items);   // 🚫 안 입는 옷은 빼고
    const hidden = store().items.length - wardrobe.length;
    render(root,
      hidden ? caption(`🚫 안 입는 옷 ${hidden}벌은 빼고 골라요 ('🪞 스타일 진단' 탭에서 바꿀 수 있어요).`) : null,
      weatherBand(s, current, theme, client, extras),
      wardrobe.length ? lookSection(wardrobe, current, slots, series, rainProb, wind, info) : h("div", {},
        store().items.length ? alert("info", "👉 옷이 모두 '🚫 안 입는 옷'으로 빠져 있어요. '🪞 스타일 진단' 탭에서 다시 넣어 주세요.") : views.welcomeCard(),
        h("h3", {}, "옷장이 비어 있을 때의 일반 코디"),
        views.textRecommendation(temp, rainProb, wind)));
  };
})();

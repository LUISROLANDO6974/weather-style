/* =====================================================================
 * ui/chat_view.js — 💬 대화형 스타일리스트 탭
 *
 *   말로 물어보면 옷장·날씨·내 체감으로 답합니다.
 *     "내일 출근룩" → 내일 날씨(아침·점심·저녁) + 내 옷 사진으로 코디 + 왜 이 코디인지 (보온·색·상황·내 체감)
 *     "패딩 말고" "더 따뜻하게" "신발 바꿔줘" → 앞 코디를 이어서 고침
 *     "경량패딩은 추천하지 마" "회색 코트 두께 중간으로" → 확인 버튼을 누르면 저장
 *     "뭐 사면 좋을까?" "내 스타일 어때?" "청바지 언제 입어?"
 *
 *   말 알아듣기·이유 만들기는 core/chat_agent.js, 코디 고르기는 core/comfort.js 에 있습니다.
 *   알아듣지 못한 말은 (프라이버시 설정이 허락할 때만) AI 에 글자로 물어봅니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, rich, caption, alert, button, linkButton, checkbox, toast, errText, fmt } = WS.ui;
  const views = WS.ui.views;
  const P = () => WS.core.chat;
  const K = () => WS.core.comfort;
  const I = () => WS.core.insight;
  const W = () => WS.core.weather;
  const F = () => WS.core.feedback;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;
  const prefs = () => WS.services.prefs;
  const pct = (v) => `${Math.round(v * 100)}%`;
  const J = (w, a, b) => WS.core.insight.josa(w, a, b);   // 받침에 맞는 조사
  const ADJUST_CLO = 0.08;            // '더 따뜻하게' 한 번 = 필요 보온력 +0.08 clo (체감 약 1.6℃)

  const state = () => {
    const ui = app().ui;
    if (!ui.chat) ui.chat = { messages: [], last: null, busy: false, history: [], judged: null };
    return ui.chat;
  };
  const myModel = () => WS.services.reviews.comfortModel(app().settings, Object.fromEntries(store().items.map((it) => [it.id, it])));

  // ===================================================================
  // 말풍선
  // ===================================================================
  let listEl = null;
  function push(role, ...children) {
    const el = h("div", { class: `msg msg-${role}` }, h("div", { class: "bubble" }, children));
    state().messages.push(el);
    if (listEl && listEl.isConnected) { listEl.append(el); el.scrollIntoView({ behavior: "smooth", block: "end" }); }
    return el;
  }
  /** 자유 대화(AI)에 넘길 최근 대화 — 글자만 */
  const remember = (role, text) => { const h2 = state().history; h2.push({ role, text: String(text).slice(0, 300) }); if (h2.length > 12) h2.splice(0, h2.length - 12); };
  const say = (text) => { remember("bot", text); return push("bot", rich(text, "p")); };
  /** 누르면 그 말을 보낸 것처럼 */
  const chips = (list) => h("div", { class: "chips" }, list.filter(Boolean).map((t) => h("button", { type: "button", class: "chip-btn", onclick: () => send(t) }, t)));

  // ===================================================================
  // 날씨: 그날의 아침·점심·저녁 체감온도
  // ===================================================================
  async function dayWeather(day) {
    const s = app().settings, client = app().weather;
    const info = W().getRegionInfo(s.sido, s.sigungu);
    const date = new Date();
    date.setDate(date.getDate() + day);
    const dayName = day === 0 ? "오늘" : day === 1 ? "내일" : day === 2 ? "모레" : `${day}일 뒤`;
    const label = `${dayName}(${date.getMonth() + 1}/${date.getDate()} ${P().WEEK[date.getDay()]})`;
    if (day === 0) {
      const current = await client.getCurrent(info.lat, info.lon);
      let slots = [];
      try { slots = K().slotsFromHourly(await client.getHourly(info.lat, info.lon), F().dateKey()); } catch (e) { /* 현재 날씨만 */ }
      if (!slots.length) slots = [{ key: F().slotForTime(new Date()), time: "", feels: current.feelsLike ?? current.temp, temp: current.temp }];
      return { label, place: `${s.sido} ${s.sigungu}`, slots, rainProb: current.rainProbToday || 0, sky: current.weather, temp: current.temp };
    }
    const rows = await client.getDailyForecast(info.lat, info.lon, day, day);
    if (!rows.length) throw new Error("그날 예보가 없어요.");
    const d = W().buildForecastDays(rows, date.getMonth() + 1)[0];
    return { label, place: `${s.sido} ${s.sigungu}`, slots: K().slotsFromDaily(d.tMin, d.tMax), rainProb: d.rainProb, sky: rows[0]["날씨"], tMin: d.tMin, tMax: d.tMax };
  }
  const weatherLine = (wx) => `${wx.place} · ${wx.sky || ""} · ${wx.slots.map((s) => `${s.key} ${Math.round(s.feels)}°`).join(" · ")}${wx.rainProb >= 40 ? ` · 비 ${Math.round(wx.rainProb)}%` : ""}`;

  // ===================================================================
  // 코디 추천 (앞 대화를 이어서 고칠 수 있음)
  // ===================================================================
  function resolveAll(refs, items) {
    const found = [], missing = [];
    for (const r of refs || []) {
      const res = P().resolveRef(r, items);
      if (res.items.length) found.push({ ref: r, items: res.items, exact: res.exact });
      else missing.push(r);
    }
    return { found, missing };
  }

  async function recommend(p) {
    const st = state();
    const all = store().items;
    const items = prefs().usableItems(all);
    if (!items.length) { say("옷장이 비어 있어요. '👕 내 옷장 관리'에서 옷을 먼저 등록해 주세요."); return; }
    const last = p.followUp ? st.last : null;
    const day = p.day ?? (st.last ? st.last.day : 0);
    if (day > 10) { say("예보는 10일 뒤까지만 있어요."); return; }
    const occasion = p.occasion || (st.last ? st.last.occasion : app().ui.todayOccasion) || "데일리";
    const cond = last ? { exclude: new Set(last.exclude), require: { ...last.require }, used: { ...last.used }, adjust: last.adjust }
      : { exclude: new Set(), require: {}, used: {}, adjust: 0 };
    cond.adjust = Math.max(-3, Math.min(3, cond.adjust + p.adjust));
    const notes = [];

    // '이거 말고' — 이번 대화에서만 빼기
    const ex = resolveAll(p.exclude, items);
    for (const f of ex.found) f.items.forEach((it) => cond.exclude.add(it.id));
    if (ex.found.length) notes.push(`${ex.found.map((f) => P().refLabel(f.ref)).join(", ")} 빼고`);
    // '신발 바꿔줘' — 앞 코디의 그 역할 옷 빼기
    //   그날 날씨에 맞는 다른 종류가 있으면 같은 종류·두께 옷도 함께 빼서 눈에 띄게 바꾸고, 없으면 같은 종류의 다른 옷으로
    if (last && p.swapRoles.length) {
      for (const role of p.swapRoles) {
        const prev = last.outfit && last.outfit[role];
        if (!prev) continue;
        const same = items.filter((it) => it.category === role && it.type === prev.type && it.thickness === prev.thickness);
        const others = items.filter((it) => it.category === role && !same.includes(it) && !cond.exclude.has(it.id) && !K().offSeason(it, last.wx.slots));
        (others.length ? same : [prev]).forEach((it) => cond.exclude.add(it.id));
        delete cond.require[role];
        notes.push(others.length ? `${role} 바꿔서` : `같은 종류의 다른 ${role}로 (오늘 날씨에 맞는 다른 종류가 옷장에 없어요)`);
      }
    } else if (last && p.another && !p.require.length) {
      // '다른 거' / '패딩 말고 다른 거' — 뺀 옷이 방금 코디에 없었다면 방금 옷들도 덜 고르게
      const lastIds = Object.values(last.outfit || {}).filter(Boolean).map((it) => it.id);
      if (!lastIds.some((id) => cond.exclude.has(id) && !last.exclude.includes(id))) {
        WS.core.outfit.markAsUsed(cond.used, last.outfit);
        if (!ex.found.length) notes.push("다른 조합으로");
      }
    }
    // '청바지랑' — 꼭 넣기
    const rq = resolveAll(p.require, items);
    for (const f of rq.found) {
      const cat = f.items[0].category;
      if (cat === "원피스") continue;
      cond.require[cat] = f.items;
      notes.push(`${P().refLabel(f.ref)}${f.items.length > 1 ? `(${f.items.length}벌 중)` : ""} 넣어서`);
    }
    const missing = [...ex.missing, ...rq.missing].filter((r) => !r.roleOnly);
    if (missing.length) say(`옷장에서 **${J(missing.map(P().refLabel).join(", "), "을", "를")}** 찾지 못했어요. ${all.length !== items.length ? "('안 입는 옷'으로 뺀 옷일 수도 있어요) " : ""}나머지 조건으로 골라 볼게요.`);
    if (cond.adjust) notes.push(cond.adjust > 0 ? `${cond.adjust > 1 ? `${cond.adjust}단계 ` : ""}더 따뜻하게` : `${-cond.adjust > 1 ? `${-cond.adjust}단계 ` : ""}더 가볍게`);

    const thinking = push("bot", WS.ui.spinner("날씨를 보고 옷장에서 고르는 중…"));
    let wx;
    try { wx = await dayWeather(day); } catch (e) {
      thinking.remove(); st.messages = st.messages.filter((m) => m !== thinking);
      say(`날씨를 받지 못했어요: ${errText(e)}`); return;
    }
    const base = myModel();
    const model = { ...base, delta: (base.delta || 0) + ADJUST_CLO * cond.adjust };
    const po = prefs().pickOptions();
    const opts = { slots: wx.slots, model, occasion, usedCounts: cond.used, exclude: cond.exclude, require: cond.require, bonus: po.bonus, avoidCombos: po.avoidCombos };
    // '더 따뜻하게' / '더 가볍게' — 방금 코디보다 보온력 합이 확실히 크거나 작은 조합만
    const lastTotal = last && last.rec ? last.rec.clo.base + last.rec.clo.outer : null;
    if (lastTotal !== null && p.adjust > 0) opts.minTotal = lastTotal + 0.02;
    if (lastTotal !== null && p.adjust < 0) opts.maxTotal = lastTotal - 0.02;
    let rec = K().pickComfortOutfit(items, opts);
    if ((opts.minTotal || opts.maxTotal) && !rec.outfit["상의"]) {
      say(p.adjust > 0 ? "옷장에 지금보다 더 따뜻한 조합이 없어요. 대신 겉옷을 끝까지 잠그고, 목도리·장갑을 챙겨 주세요." : "옷장에 지금보다 가벼운 조합이 없어요. 겉옷 앞을 열거나 벗어 주세요.");
      delete opts.minTotal; delete opts.maxTotal;
      rec = K().pickComfortOutfit(items, opts);
    }
    thinking.remove(); st.messages = st.messages.filter((m) => m !== thinking);

    if (!rec.outfit["상의"] && !rec.outfit["하의"]) {
      say("조건에 맞는 코디를 만들 수 없었어요. 조건을 줄여 볼까요?");
      push("bot", chips(["처음부터 다시", "뭐 사면 좋을까?"]));
      st.last = null;
      return;
    }
    st.last = { day, occasion, outfit: rec.outfit, dress: null, exclude: [...cond.exclude], require: cond.require, used: cond.used, adjust: cond.adjust, rec, wx };
    const head = `${C.OCCASIONS[occasion].emoji} **${wx.label} ${occasion}** 코디${notes.length ? ` — ${notes.join(", ")}` : ""}`;
    const coach = [];
    if (rec.outfit["겉옷"]) {
      const o = rec.outfit["겉옷"].type;
      const opened = rec.plan.filter((x) => x.outerOpen).map((x) => x.key);
      const off = rec.plan.filter((x) => x.outerState === "off").map((x) => x.key);
      if (opened.length) coach.push(`${opened.join("·")}엔 ${o} 앞 열기`);
      const chilly = rec.plan.filter((x) => x.outerOpen && x.probs.cold > 0.5).map((x) => x.key);
      if (chilly.length) coach.push(`${chilly.join("·")}에 쌀쌀하면 다시 잠그기`);
      if (off.length) coach.push(`${off.join("·")}엔 ${o} 벗기`);
    }
    if (wx.rainProb >= 50) coach.push(`비 확률 ${Math.round(wx.rainProb)}% — 우산 챙기기`);
    if (!rec.outfit["겉옷"] && rec.needOuter) coach.push("겉옷이 필요한 날인데 맞는 겉옷이 없어요");
    push("bot",
      rich(head, "p"),
      h("p", { class: "caption" }, weatherLine(wx)),
      views.miniLook(rec.outfit),
      coach.length ? h("p", { class: "coach" }, "👉 ", coach.join(" · ")) : null,
      h("ul", { class: "why" }, P().explain(rec, { occasion, model: base }).map((l) => rich(l, "li"))),
      chips(["❤️ 이거 좋아", "다른 코디", "🛍️ 새 옷으로 추천해줘", "더 따뜻하게", "더 가볍게", "신발 바꿔줘", day < 10 ? `${day === 0 ? "내일" : "그다음 날"}은?` : null, "👎 별로야"]));
  }

  // ===================================================================
  // 그 밖의 대답
  // ===================================================================
  async function weatherAnswer(p) {
    const day = p.day ?? 0;
    try {
      const wx = await dayWeather(day);
      say(`${wx.label} ${weatherLine(wx)}`);
      const ex = W().weatherExtras(Math.min(...wx.slots.map((s) => s.feels)), wx.rainProb, 0);
      if (ex.length) push("bot", h("ul", { class: "why" }, ex.map((e) => h("li", {}, e))));
      push("bot", chips([`${day === 0 ? "오늘" : day === 1 ? "내일" : `${day}일 뒤`} 뭐 입지?`]));
    } catch (e) { say(`날씨를 받지 못했어요: ${errText(e)}`); }
  }

  async function diagnoseAnswer() {
    const items = prefs().usableItems();
    if (!items.length) { say("옷장이 비어 있어요."); return; }
    const d = I().diagnose(items, { model: myModel(), occasions: prefs().data.focus_occasions });
    const weak = Object.entries(d.ready.byOcc).sort((a, b) => a[1].value - b[1].value)[0];
    push("bot",
      rich(`🪞 **${d.headline}**`, "p"),
      h("div", { class: "color-bar small" }, d.colors.slice(0, 6).map((g) => h("span", { style: { flexGrow: String(g.share), background: g.hex }, title: g.name }))),
      h("ul", { class: "why" },
        rich(`**색**: ${d.colors.slice(0, 3).map((g) => `${g.name} ${pct(g.share)}`).join(" · ")} — ${d.mood.text}`, "li"),
        rich(`**성향**: ${d.vibes.slice(0, 3).map((v) => `${v.key} ${pct(v.share)}`).join(" · ")}`, "li"),
        weak ? rich(`**가장 약한 상황**: ${weak[0]} (${d.months} '딱 좋을' 확률 ${pct(weak[1].comfort)})`, "li") : null),
      h("div", { class: "row" }, button("🪞 스타일 진단 자세히", () => app().selectTab("style"), { small: true })),
      chips(["뭐 사면 좋을까?"]));
  }

  async function buyAnswer() {
    const items = prefs().usableItems();
    if (!items.length) { say("옷장이 비어 있어요."); return; }
    const wait = push("bot", WS.ui.spinner("옷장에 가상의 옷을 하나씩 넣어 보는 중… (몇 초)"));
    await new Promise((r) => setTimeout(r, 30));
    const focus = prefs().data.focus_occasions;
    let g;
    try {
      g = await new Promise((resolve, reject) => {
        const it = I().gapSteps(items, { month: new Date().getMonth() + 1, months: 12, occasions: focus, model: myModel(), prefs: prefs().data, ...I().RANKING_OPTS });
        const step = () => {
          try {
            const t0 = performance.now();
            let r = it.next();
            while (!r.done && performance.now() - t0 < 40) r = it.next();
            if (r.done) resolve(r.value); else setTimeout(step, 0);
          } catch (e) { reject(e); }
        };
        step();
      });
    } catch (e) { wait.remove(); say(`계산 실패: ${errText(e)}`); return; }
    wait.remove();
    state().messages = state().messages.filter((m) => m !== wait);
    app().ui.gap = null;   // 진단 탭은 그 탭의 설정으로 다시 계산
    if (!g.suggestions.length) { say(`${g.months} ${focus.join("·")} 기준으로는 지금 옷장으로 충분해요. 새 옷이 점수를 눈에 띄게 올리지 않았어요.`); return; }
    const roles = ["겉옷", "상의", "하의", "신발"].filter((r) => (g.byCategory[r] || []).length);
    push("bot", rich(`🛍️ **1년 내내 · ${focus.join("·")}** 기준 살 옷 순위예요. 옷 이름을 누르면 무신사에서 바로 찾아요.`, "p"),
      roles.map((role) => h("div", { class: "buy-role" },
        h("p", { class: "label" }, `${C.ROLE_ICONS[role]} ${role}`),
        h("ol", { class: "buy-list" }, g.byCategory[role].slice(0, 3).map((s) => h("li", {},
          h("a", { class: "rank-name", href: s.musinsa, target: "_blank", rel: "noopener noreferrer" }, s.title, h("span", { class: "rank-go" }, " 무신사 ↗")),
          h("span", { class: "caption" }, ` +${(s.gain * 100).toFixed(1)}점`),
          h("p", { class: "caption" }, s.reasons[0])))))),
      ["상의", "하의"].filter((r) => !(g.byCategory[r] || []).length).length
        ? caption(`${["상의", "하의"].filter((r) => !(g.byCategory[r] || []).length).join("·")}는 지금 옷장으로 충분해요.`) : null,
      h("div", { class: "row" }, button("🪞 이유 자세히 (스타일 진단)", () => app().selectTab("style"), { small: true })));
  }

  function whenAnswer(p) {
    const items = prefs().usableItems();
    const res = P().resolveRef(p.target, items);
    if (!res.items.length) { say(`옷장에서 **${J(P().refLabel(p.target), "을", "를")}** 찾지 못했어요.`); return; }
    const model = myModel();
    const out = [];
    const deg = (r) => (r ? `${r.lo <= -10 ? "−10° 이하" : `${r.lo}°`} ~ ${r.hi >= 32 ? "32° 이상" : `${r.hi}°`}` : "-");
    for (const it of res.items.slice(0, 3)) {
      const r = P().comfortRange(it, items, { model });
      if (!r) continue;
      const name = `${C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || ""} ${it.type}(${it.thickness})`.trim();
      out.push(h("li", {},
        !r.best ? rich(`**${name}**: 겉옷이 필요 없는 더운 날을 빼면 기온표에 맞는 날이 없어요.`, "span")
          : rich(`**${name}**: 하루 평균 **${deg(r.ideal || r.ok)}**에 제일 잘 맞아요${r.ok && !(r.ok.lo <= -10 && r.ok.hi >= 32) && r.ideal ? ` (${deg(r.ok)}까지는 입을 만함)` : ""}. ` +
            `${r.best.t}° 날엔 이렇게 — '딱 좋을' 확률 ${pct(r.best.good)}`, "span"),
        r.best ? views.miniLook(r.best.outfit, { highlight: [it.id] }) : null));
    }
    push("bot", caption(`'기온별 옷차림' 표로 이 두께가 맞는 날을 찾고, 그 한가운데 날씨에서 이 옷을 꼭 넣어 코디를 골라 봤어요 (내 체감 반영).${res.items.length > 3 ? ` 비슷한 옷 ${res.items.length}벌 중 3벌만 보여요.` : ""}`), h("ul", { class: "why when" }, out));
  }

  // --- 확인이 필요한 일 (저장) -----------------------------------------
  function confirmBox(text, onYes) {
    const box = push("bot", rich(text, "p"));
    const row = h("div", { class: "row" },
      button("✅ 네", async () => { row.remove(); try { await onYes(); } catch (e) { say(`저장 실패: ${errText(e)}`); } }, { kind: "primary", small: true }),
      button("취소", () => { row.remove(); say("알겠어요, 그대로 둘게요."); }, { small: true }));
    box.querySelector(".bubble").append(row);
  }

  function avoidAnswer(p) {
    const ref = p.target;
    const all = store().items;
    if (ref.color) {
      const res = P().resolveRef(ref, all);
      const list = res.exact ? res.items : [];
      if (!list.length) { say(`옷장에서 **${J(P().refLabel(ref), "을", "를")}** 찾지 못했어요.`); return; }
      confirmBox(`**${P().refLabel(ref)}** ${list.length}벌을 앞으로 추천에서 뺄까요? ('🪞 스타일 진단 → 🚫 안 입는 옷'에서 되돌릴 수 있어요)`, async () => {
        await prefs().skipItems(list.map((x) => x.id));
        app().ui.gap = null;
        say(`뺐어요. 이제 ${J(list.map((x) => x.type).join(", "), "은", "는")} 고르지 않아요.`);
      });
      return;
    }
    const rule = { type: ref.types[0], thickness: ref.thickness || null, label: ref.word };
    const n = all.filter((it) => I().isAvoided(it, { avoid: [rule] })).length;
    confirmBox(`**${I().ruleText(rule)}** 종류는 앞으로 추천하지 않을까요? (지금 옷장에서 ${n}벌 해당${ref.types.length > 1 ? ` · '${ref.word}'는 ${ref.types[0]}로 알아들었어요` : ""})`, async () => {
      const ok = await prefs().addAvoidRule(rule);
      app().ui.gap = null;
      say(ok ? `알겠어요. ${J(I().ruleText(rule), "은", "는")} 오늘 코디·대화·구매 추천에서 모두 뺄게요.` : "이미 그렇게 하고 있어요.");
    });
  }

  async function unavoidAnswer(p) {
    const ref = p.target;
    const pr = prefs();
    const rules = pr.data.avoid.map((r, i) => ({ r, i })).filter(({ r }) => ref.types && ref.types.includes(r.type));
    const items = store().items.filter((it) => pr.isSkipped(it.id));
    const res = P().resolveRef(ref, items);
    let n = 0;
    for (const { i } of rules.reverse()) { await pr.removeAvoidRule(i); n++; }
    n += await pr.unskipItems(res.items.map((x) => x.id));
    app().ui.gap = null;
    say(n ? `다시 추천에 넣었어요 (${n}개).` : `빼 둔 ${J(P().refLabel(ref), "이", "가")} 없어요.`);
  }

  function setThicknessAnswer(p) {
    const res = P().resolveRef(p.target, store().items);
    if (!res.items.length) { say(`옷장에서 **${J(P().refLabel(p.target), "을", "를")}** 찾지 못했어요.`); return; }
    const apply = async (it) => {
      const before = it.thickness;
      it.thickness = p.thickness;
      await store().save();
      app().ui.diag = null; app().ui.gap = null;
      say(`${it.type} 두께를 ${before} → **${J(p.thickness, "으로", "로")}** 바꿨어요. 보온력 ${K().cloOf({ ...it, thickness: before }).toFixed(2)} → ${K().cloOf(it).toFixed(2)} clo`);
    };
    if (res.items.length === 1) {
      const it = res.items[0];
      if (it.thickness === p.thickness) { say(`이미 ${p.thickness}이에요.`); return; }
      const box = push("bot", rich(`이 옷의 두께를 **${it.thickness} → ${J(p.thickness, "으로", "로")}** 바꿀까요?`, "p"), views.miniLook({ [it.category === "원피스" ? "상의" : it.category]: it }));
      const row = h("div", { class: "row" }, button("✅ 바꾸기", async () => { row.remove(); await apply(it); }, { kind: "primary", small: true }), button("취소", () => row.remove(), { small: true }));
      box.querySelector(".bubble").append(row);
      return;
    }
    const box = push("bot", rich(`**${J(P().refLabel(p.target), "이", "가")}** ${res.items.length}벌 있어요. 어느 옷인가요?`, "p"));
    const grid = h("div", { class: "pick-grid" }, res.items.slice(0, 8).map((it) => h("button", { type: "button", class: "pick-item", onclick: async () => { grid.remove(); await apply(it); } },
      views.itemImage(it, `${it.type} · ${it.thickness}`, "sm"))));
    box.querySelector(".bubble").append(grid);
  }

  async function saveAnswer() {
    const last = state().last;
    if (!last) { say("저장할 코디가 없어요. 먼저 코디를 물어봐 주세요."); return; }
    const r = await prefs().addLike({ outfit: last.outfit, occasion: last.occasion, label: `${last.wx.label} ${last.occasion}`, comfort: last.rec.comfort, source: "chat" });
    say(r.added ? "❤️ 룩북에 저장했어요. 이 옷들은 다음 추천에서 조금 더 자주 골라요." : "이미 룩북에 있는 코디예요.");
  }
  async function dislikeAnswer() {
    const last = state().last;
    if (!last) { say("어떤 코디가 별로였는지 모르겠어요."); return; }
    await prefs().addDislike(last.outfit);
    say("👎 이 조합은 다시 고르지 않을게요. 다른 걸 골라 볼게요. 옷장 옷이 다 마음에 안 들면 '새 옷으로 추천해줘'라고 해 주세요.");
    await recommend({ ...P().parse("다른 코디", { last }), followUp: true, another: false });
  }

  /** 🛍️ 옷장 옷이 마음에 안 들 때 — 그날 날씨·상황에서 코디를 바꿔 줄 새 옷 */
  async function upgradeAnswer(p) {
    const st = state();
    const items = prefs().usableItems();
    if (!items.length) { say("옷장이 비어 있어요. '👕 내 옷장 관리'에서 옷을 먼저 등록해 주세요."); return; }
    const last = st.last;
    const day = p.day ?? (last ? last.day : 0);
    const occasion = p.occasion || (last ? last.occasion : app().ui.todayOccasion) || "데일리";
    const wait = push("bot", WS.ui.spinner("옷장에 없는 옷을 한 벌씩 넣어 다시 골라 보는 중…"));
    let wx;
    try { wx = last && last.day === day && last.wx ? last.wx : await dayWeather(day); } catch (e) {
      wait.remove(); say(`날씨를 받지 못했어요: ${errText(e)}`); return;
    }
    await new Promise((r) => setTimeout(r, 30));
    const base = myModel();
    const model = { ...base, delta: (base.delta || 0) + ADJUST_CLO * (last ? last.adjust : 0) };
    const outfit = last && last.day === day && last.occasion === occasion ? last.outfit : null;
    const u = I().upgradeOptions(items, { slots: wx.slots, occasion, model, prefs: prefs().data, outfit, ...prefs().pickOptions() });
    wait.remove(); state().messages = state().messages.filter((m) => m !== wait);
    const now = Object.values(u.base.outfit).filter(Boolean).map((x) => x.type).join(" + ");
    remember("bot", `새 옷 추천(${wx.label} ${occasion}): ${u.options.slice(0, 3).map((o) => o.title).join(", ")}`);
    push("bot",
      rich(`🛍️ **${wx.label} ${occasion}** — ${outfit ? "방금 코디" : "옷장 최선 코디"}(${now}) 대신 **새 옷**을 넣는다면`, "p"),
      h("p", { class: "caption" }, `${weatherLine(wx)} · 지금보다 날씨·상황이 나빠지지 않는 것만, 좋은 순서 · 옷 이름을 누르면 무신사`),
      views.upgradeList(u, { occasion, max: 4 }),
      chips(["뭐 사면 좋을까? (1년 기준)", "다른 코디"]));
  }

  function help(extra = "") {
    push("bot", rich(`${extra}이렇게 말해 보세요. 날씨·내 옷장·착용 기록으로 배운 내 체감을 보고 답해요.`, "p"), chips(P().HELP_EXAMPLES));
  }

  // ===================================================================
  // 자유 질문 → 근거 묶음 + 답 형식으로 AI에게 → 자동 점검 → (문제 있으면) 한 번 다시
  //   core/answer_kit.js 가 근거·지시문·점검을 만들고, 여기서는 날씨·코디·살 옷 순위를 계산해 넘김
  // ===================================================================
  const A = () => WS.core.answer;
  const BUYISH = /(사|살|구매|쇼핑|부족|필요|새\s*옷|빈자리|하나\s*더)/;

  /** 살 옷 순위(1년) — 한 번 계산해 대화 동안 재사용 */
  async function cachedGap(items) {
    const st = state();
    const key = `${items.length}|${prefs().data.avoid.length}`;
    if (st.gapCache && st.gapCache.key === key) return st.gapCache.g;
    const g = await new Promise((resolve, reject) => {
      const it = I().gapSteps(items, { month: new Date().getMonth() + 1, months: 12, occasions: prefs().data.focus_occasions, model: myModel(), prefs: prefs().data, ...I().RANKING_OPTS });
      const step = () => { try { const t0 = performance.now(); let r = it.next(); while (!r.done && performance.now() - t0 < 40) r = it.next(); if (r.done) resolve(r.value); else setTimeout(step, 0); } catch (e) { reject(e); } };
      step();
    });
    st.gapCache = { key, g };
    return g;
  }

  /** 질문 하나에 맞는 근거 묶음 (날씨 · 앱이 고른 코디 · 체감 · 룩북 · 필요하면 살 옷 순위) */
  async function gatherFacts(text, p) {
    const items = prefs().usableItems();
    const model = myModel();
    const day = p && p.day !== null && p.day !== undefined ? p.day : 0;
    const occasion = (p && p.occasion) || app().ui.todayOccasion || "데일리";
    let wx = null, rec = null, gap = null;
    try { wx = await dayWeather(day); } catch (e) { /* 날씨 없이 */ }
    if (wx && items.length) rec = K().pickComfortOutfit(items, { slots: wx.slots, model, occasion, ...prefs().pickOptions() });
    if (BUYISH.test(text) && items.length) { try { gap = await cachedGap(items); } catch (e) { /* 순위 없이 */ } }
    const byId = Object.fromEntries(store().items.map((it) => [it.id, it]));
    return A().buildFacts({ items, prefs: prefs().data, model, wx, occasion, rec, gap, likes: prefs().data.likes, byId });
  }

  /** 근거를 붙여 AI에게 묻고 점검 → 지어낸 옷·안 입는 옷이 있으면 이유를 붙여 한 번 다시 */
  async function groundedAsk(question, facts, history) {
    const prompt = A().buildPrompt(question, facts, history);
    const r1 = await WS.services.ai.freeChat(prompt, "");
    if (!r1.text) return null;
    let best = { text: r1.text, provider: r1.provider, check: A().checkAnswer(r1.text, facts), retried: false };
    if (best.check.critical.length) {
      const r2 = await WS.services.ai.freeChat(`${prompt}${A().retryNote(best.check)}\n[앞 답]\n${r1.text}\n\n고친 답:`, "");
      if (r2.text) {
        const c2 = A().checkAnswer(r2.text, facts);
        if (c2.score >= best.check.score) best = { text: r2.text, provider: r2.provider, check: c2, retried: true };
      }
    }
    return best;
  }

  /** 알아듣지 못한 말 → 근거 붙인 AI 답 (AI가 안 되면 근거로 만든 규칙 답) */
  async function unknownAnswer(p) {
    const s = app().settings;
    const wait = push("bot", WS.ui.spinner("날씨·옷장·내 체감을 계산하고 답을 쓰는 중…"));
    const drop = () => { wait.remove(); state().messages = state().messages.filter((m) => m !== wait); };
    let facts;
    try { facts = await gatherFacts(p.text, p); } catch (e) { drop(); help("잘 못 알아들었어요. "); return; }
    if (s.chat_ai === false) {
      drop();
      push("bot", WS.ui.textBlock(A().factsAnswer(p.text, facts)), caption("🧭 AI 자유 대화가 꺼져 있어 계산 결과로만 답했어요."));
      return;
    }
    const history = state().history.slice(-7, -1);
    let r = null;
    try { r = await groundedAsk(p.text, facts, history); } catch (e) { r = null; }
    drop();
    if (!r) {
      push("bot", WS.ui.textBlock(A().factsAnswer(p.text, facts)), caption("🧭 AI에 연결하지 못해 계산 결과로만 답했어요 (인터넷 또는 로컬 AI 확인)."));
      return;
    }
    remember("bot", r.text);
    const fails = r.check.checks.filter((c) => !c.ok);
    push("bot", WS.ui.textBlock(r.text),
      caption(`🧭 ${r.provider} · 품질 점검 ${r.check.score}점${r.retried ? " (한 번 고쳐 씀)" : ""}${fails.length ? ` — 아쉬운 점: ${fails.map((c) => c.name + (c.note ? `(${c.note})` : "")).join(", ")}` : " — 내 옷만 사용·숫자 맞음"} · 사진은 보내지 않음`));
  }

  // ===================================================================
  // ⑤ 답변 품질 시험 — 질문 12개 × (근거 없이 / 근거 포함) 점수 비교 ('AI 설정' 탭)
  // ===================================================================
  WS.ui.answerEvalSection = () => {
    const ui = app().ui;
    const box = h("section", { class: "section" }, h("h3", {}, "🧪 스타일리스트 답변 품질 시험"),
      caption(`정해진 말이 아닌 자유 질문 ${A().EVAL_QUESTIONS.length}개를 AI에게 두 가지 방식으로 묻고 자동 점검 점수(100점)를 비교해요. ` +
        "① 근거 없이 = 옷장 종류만 주던 예전 방식 ② 근거 포함 = 날씨·앱이 고른 코디·내 체감·안 입는 옷·살 옷 순위 + 답 형식 + 자동 다시 쓰기. " +
        "AI를 24번 이상 부르므로 몇 분 걸려요."));
    const area = h("div", {});
    const bar = WS.ui.progress();
    const run = button(ui.evalResult ? "🔄 다시 시험" : "🧪 시험 시작", async () => {
      run.disabled = true;
      area.replaceChildren(bar);
      const qs = A().EVAL_QUESTIONS, rows = [];
      try {
        bar.set(0, "근거 계산 중…");
        for (let i = 0; i < qs.length; i++) {
          const q = qs[i];
          const pq = P().parse(q, { items: store().items });
          const facts = await gatherFacts(q, pq);
          bar.set((i + 0.3) / qs.length, `${i + 1}/${qs.length} 근거 없이: ${q}`);
          const plain = await WS.services.ai.freeChat(A().plainPrompt(q, facts), "");
          bar.set((i + 0.6) / qs.length, `${i + 1}/${qs.length} 근거 포함: ${q}`);
          const g = await groundedAsk(q, facts, []);
          rows.push({ q, plain: plain.text ? { text: plain.text, check: A().checkAnswer(plain.text, facts), provider: plain.provider } : null,
            grounded: g ? { text: g.text, check: g.check, provider: g.provider, retried: g.retried } : null });
          await new Promise((r) => setTimeout(r, 800));     // 무료 AI 서버가 거절하지 않게 조금 쉬기
        }
      } catch (e) { area.replaceChildren(alert("error", `시험 중 오류: ${errText(e)}`)); run.disabled = false; return; }
      ui.evalResult = { at: new Date().toISOString(), rows };
      app().refresh();
    }, { kind: ui.evalResult ? "secondary" : "primary" });
    box.append(run, area);
    const res = ui.evalResult;
    if (!res) return box;
    const avg = (k) => { const xs = res.rows.map((r) => r[k] && r[k].check.score).filter((x) => x !== undefined && x !== null); return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; };
    const passRate = (k, key) => { const xs = res.rows.map((r) => r[k] && r[k].check.checks.find((c) => c.key === key)).filter(Boolean); return xs.length ? Math.round((xs.filter((c) => c.ok).length / xs.length) * 100) : null; };
    const keys = [["invented", "지어낸 옷 없음"], ["avoid", "안 입는 옷 안 권함"], ["temp", "기온 맞음"], ["lead", "결론 먼저"], ["length", "짧게"], ["korean", "한국어"], ["mine", "내 옷 사용"]];
    const failed = res.rows.filter((r) => !r.plain && !r.grounded).length;
    area.append(
      failed === res.rows.length ? alert("warn", "AI에 한 번도 연결하지 못했어요 (인터넷 또는 로컬 AI 확인). 점수를 낼 수 없어요.") : null,
      h("div", { class: "eval-sum" },
        h("div", { class: "eval-num" }, h("small", {}, "① 근거 없이"), h("b", {}, avg("plain") === null ? "-" : `${avg("plain")}점`)),
        h("div", { class: "eval-arrow" }, "→"),
        h("div", { class: "eval-num good" }, h("small", {}, "② 근거 포함"), h("b", {}, avg("grounded") === null ? "-" : `${avg("grounded")}점`))),
      WS.ui.table(keys.map(([k, name]) => ({ "점검 항목": name, "① 근거 없이": `${passRate("plain", k) ?? "-"}%`, "② 근거 포함": `${passRate("grounded", k) ?? "-"}%` }))),
      WS.ui.details(`질문별 답 보기 (${res.rows.length}개)`, res.rows.map((r) => h("div", { class: "eval-row" },
        h("p", {}, h("b", {}, r.q)),
        h("p", { class: "caption" }, `① ${r.plain ? `${r.plain.check.score}점` : "실패"} · ② ${r.grounded ? `${r.grounded.check.score}점${r.grounded.retried ? " (고쳐 씀)" : ""}` : "실패"}`),
        r.grounded ? WS.ui.textBlock(r.grounded.text) : null,
        r.plain ? WS.ui.details("① 근거 없이 답", [WS.ui.textBlock(r.plain.text)]) : null))),
      h("div", { class: "row" }, button("💾 결과 저장 (발표용 JSON)", () => {
        const blob = new Blob([JSON.stringify(res, null, 2)], { type: "application/json" });
        WS.services.images.downloadBlob(blob, `answer_eval_${res.at.slice(0, 10)}.json`);
      }, { small: true })));
    return box;
  };

  // ===================================================================
  // 🧐 이 옷 어때? — 사진(📷) 또는 말("검정 가죽자켓 어때?")로
  // ===================================================================
  const TYPE_GROUPS = ["상의", "하의", "겉옷", "신발", "원피스"].map((cat) => [cat, Object.keys(C.CLOTHING_TYPES).filter((t) => C.TYPE_TO_CATEGORY[t] === cat)]);

  /** 종류를 모를 때 / 고칠 때: 종류 버튼 */
  function typePicker(onPick) {
    return h("div", { class: "type-picker" }, TYPE_GROUPS.map(([cat, types]) => h("div", { class: "type-row" },
      h("span", { class: "type-cat" }, `${C.ROLE_ICONS[cat] || ""} ${cat}`),
      types.map((t) => h("button", { type: "button", class: "chip-btn", onclick: () => onPick(t) }, t)))));
  }

  async function judgePhoto(file, note = "") {
    const url = URL.createObjectURL(file);
    push("me", h("img", { src: url, class: "chat-photo", alt: "보낸 옷 사진" }), note ? h("p", {}, note) : null);
    remember("user", `(옷 사진) ${note}`);
    const wait = push("bot", WS.ui.spinner("사진에서 옷 종류·두께·색을 알아보는 중… (처음 한 번은 AI를 받느라 1분쯤)"));
    let color = null, cls = null, err = null;
    try { color = await WS.services.images.dominantColor(file); } catch (e) { /* 색은 회색으로 */ }
    try { cls = await WS.services.clip.classify(file, app().settings.clip_device || "wasm"); } catch (e) { err = e; }
    wait.remove(); state().messages = state().messages.filter((m) => m !== wait);
    const ctx = { photoUrl: url, file };
    if (!cls) {
      const box = push("bot", rich(`사진으로 종류를 알아내지 못했어요${err ? ` (${errText(err)})` : ""}. **어떤 옷인가요?**`, "p"));
      box.querySelector(".bubble").append(typePicker((t) => judgeCandidate({ type: t, thickness: "중간", color, thicknessGuessed: true }, ctx)));
      return;
    }
    await judgeCandidate({ type: cls.type, thickness: cls.thickness, color, type_score: cls.type_score, aiScore: cls.type_score }, ctx);
  }

  function judgeTextAnswer(p) {
    const ref = p.target;
    const all = store().items;
    const res = P().resolveRef(ref, all);
    // 옷장에 정확히 그 옷(색까지)이 있으면 "가지고 있는 옷" 이야기로
    if (ref.color && res.exact && res.items.length === 1 && !/(살까|사려고|사도|구매)/.test(p.text)) {
      const it = res.items[0];
      say(`옷장에 있는 **${P().refLabel(ref)}** 이야기 같아요. 이 옷을 옷장의 다른 옷들과 비교해 볼게요.`);
      return judgeCandidate({ ...it }, { photoUrl: store().imageUrl(it.id), owned: true });
    }
    return judgeCandidate(WS.core.judge.fromRef(ref), {});
  }

  async function judgeCandidate(cand, ctx) {
    const wait = push("bot", WS.ui.spinner("내 옷장과 비교하는 중…"));
    await new Promise((r) => setTimeout(r, 30));
    let r;
    try {
      r = WS.core.judge.judge(cand, prefs().usableItems(), { allItems: store().items, model: myModel(), prefs: prefs().data, occasions: prefs().data.focus_occasions });
    } catch (e) { wait.remove(); say(`판정 중 오류: ${errText(e)}`); return; }
    wait.remove(); state().messages = state().messages.filter((m) => m !== wait);
    state().judged = { cand, ctx, r };
    renderJudge(r, ctx);
  }

  function renderJudge(r, ctx) {
    const c = r.cand;
    const virtual = { id: "judge:candidate", photoUrl: ctx.photoUrl || null };
    const thickLabel = (t) => (W().isShoeType(c.type) ? W().shoeSeasonText(t) : t);
    // 종류·두께 고치기 → 다시 판정
    const fix = h("div", { class: "judge-fix", hidden: true },
      h("p", { class: "label" }, "두께"), h("div", { class: "chips" }, ["얇음", "중간", "두꺼움"].map((t) => h("button", {
        type: "button", class: `chip-btn${t === c.thickness && !c.thicknessGuessed ? " on" : ""}`,
        onclick: () => judgeCandidate({ ...c, id: undefined, thickness: t, thicknessGuessed: false }, ctx),
      }, thickLabel(t)))),
      h("p", { class: "label" }, "종류"), typePicker((t) => judgeCandidate({ ...c, id: undefined, type: t, category: undefined, thicknessGuessed: c.thicknessGuessed }, ctx)));
    const verdictClass = { buy: "v-buy", think: "v-think", skip: "v-skip" }[r.verdict];
    const lines = [
      h("div", { class: `judge-head ${verdictClass}` },
        ctx.photoUrl ? h("img", { src: ctx.photoUrl, alt: "" }) : h("span", { class: "judge-swatch", style: { background: c.color } }),
        h("div", {},
          h("p", { class: "judge-verdict" }, r.verdictText, h("span", { class: "judge-score" }, ` ${r.score}/10`)),
          h("p", { class: "caption" }, `${c.label || `${c.colorName} ${c.type}`.trim()} → ${c.type} · ${c.thicknessGuessed ? "두께 모름(중간으로 봄)" : thickLabel(c.thickness)} · ${c.colorName || "색 모름"}` +
            (c.aiScore ? ` · AI 신뢰도 ${pct(c.aiScore)}` : ""), " ",
            h("button", { type: "button", class: "link-btn", onclick: () => { fix.hidden = !fix.hidden; } }, ctx.owned ? "" : "틀렸어요? 고치기")))),
      fix,
      rich(`**스타일**: ${r.styleText}`, "p"),
      h("p", { class: "judge-occ" }, r.occasions.map((o) => h("span", { class: `occ-mark m${o.mark}` }, `${C.OCCASIONS[o.occasion].emoji} ${o.occasion} ${o.mark}`))),
      h("ul", { class: "why" }, r.reasons.map((x) => h("li", {}, x))),
    ];
    if (r.looks.length) {
      lines.push(h("p", { class: "label" }, "내 옷으로 이렇게 입어요"));
      for (const l of r.looks) {
        lines.push(h("p", { class: "caption look-cap" }, `${C.OCCASIONS[l.occasion].emoji} ${l.occasion} · 하루 평균 ${l.temp}° · 딱 좋을 ${pct(l.comfort)}${l.harmony ? ` · ${l.harmony}` : ""}`));
        lines.push(views.miniLook(l.outfit, { virtual }));
      }
    }
    if (r.better) lines.push(h("p", { class: "judge-better" }, "💡 같은 돈이면: ",
      h("a", { class: "rank-name", href: r.better.musinsa, target: "_blank", rel: "noopener noreferrer" }, r.better.title, h("span", { class: "rank-go" }, " 무신사 ↗")),
      ` — 같은 ${c.category} 중 1년 준비도가 가장 많이 올라요 (+${(r.better.gain * 100).toFixed(1)}점)`));
    const actions = h("div", { class: "row" },
      ctx.owned ? null : linkButton("🔎 무신사에서 비슷한 옷", r.musinsa),
      ctx.file ? button("🛒 샀어요 — 옷장에 넣기", async (e) => {
        e.target.disabled = true;
        try {
          const rep = await store().registerUploads([ctx.file], { mode: "manual", manualType: c.type, manualThickness: c.thickness, extra: { purchase_note: `대화에서 판정 ${r.score}/10` } });
          say(rep.added ? `옷장에 넣었어요 (${c.type} · ${c.thickness}). 이제 추천에 나와요.` : "이미 옷장에 있는 사진이에요.");
          app().ui.diag = null; app().ui.gap = null;
        } catch (err) { say(`등록 실패: ${errText(err)}`); e.target.disabled = false; }
      }, { small: true }) : null);
    remember("bot", `판정: ${c.colorName} ${c.type}(${c.thickness}) ${r.verdictText} ${r.score}/10. ${r.reasons[0] || ""}`);
    push("bot", ...lines, actions, chips(["다른 옷도 물어볼래요", "뭐 사면 좋을까?"]));
  }

  // ===================================================================
  // 보내기
  // ===================================================================
  async function send(text) {
    const st = state();
    const t = String(text || "").trim();
    if (!t || st.busy) return;
    if (t === "처음부터 다시") { st.last = null; push("me", t); say("좋아요, 조건을 모두 지웠어요. 무엇을 도와드릴까요?"); return; }
    if (t === "다른 옷도 물어볼래요") { push("me", t); say("📷 사진을 보내거나 '네이비 로퍼 어때?'처럼 말해 주세요."); return; }
    push("me", t);
    remember("user", t);
    st.busy = true;
    try {
      const p = P().parse(t.replace(/^❤️\s*|^👎\s*/, ""), { items: store().items, last: st.last });
      if (/^(내일|그다음 날)은\?$/.test(t) && st.last) {
        p.intent = "recommend"; p.day = Math.min(10, st.last.day + 1); p.followUp = false; p.require = []; p.exclude = []; p.swapRoles = []; p.another = false;
      }
      switch (p.intent) {
        case "recommend": await recommend(p); break;
        case "weather": await weatherAnswer(p); break;
        case "upgrade": await upgradeAnswer(p); break;
        case "judge": await judgeTextAnswer(p); break;
        case "judge_photo": say("📷 버튼을 눌러 옷 사진(무신사 캡처도 돼요)을 보내 주세요. 붙여 넣기(Ctrl+V)도 돼요."); break;
        case "buy": await buyAnswer(); break;
        case "diagnose": await diagnoseAnswer(); break;
        case "when_item": whenAnswer(p); break;
        case "avoid": avoidAnswer(p); break;
        case "unavoid": await unavoidAnswer(p); break;
        case "set_thickness": setThicknessAnswer(p); break;
        case "save": await saveAnswer(); break;
        case "dislike": await dislikeAnswer(); break;
        case "help": help(); break;
        default: await unknownAnswer(p);
      }
    } catch (e) {
      console.error(e);
      say(`처리 중 오류가 났어요: ${errText(e)}`);
    } finally {
      st.busy = false;
    }
  }
  WS.ui.chatSend = send;

  // ===================================================================
  // 탭
  // ===================================================================
  WS.ui.tabs.chat = async (root) => {
    const st = state();
    listEl = h("div", { class: "chat-list", "aria-live": "polite" });
    if (!st.messages.length) {
      const n = store().items.length;
      const model = myModel();
      push("bot",
        rich(`안녕하세요! 옷장 **${n}벌**을 아는 나만의 스타일리스트예요. 살까 고민되는 옷은 📷 사진이나 '네이비 로퍼 어때?'처럼 물어보세요.` +
          (model.ready ? ` 착용 기록 ${model.n}개로 배운 내 체감(${K().deltaText(model.delta)})도 반영해요.` : ""), "p"),
        chips(["네이비 로퍼 어때?", "오늘 뭐 입지?", "내일 출근룩 추천해줘", "뭐 사면 좋을까?", "내 스타일 어때?", "도움말"]));
    }
    listEl.append(...st.messages);
    const input = h("input", { type: "text", class: "chat-input", placeholder: "예: 검정 가죽자켓 어때? / 내일 뭐 입지? / 📷 사진 보내기", enterkeyhint: "send", "aria-label": "메시지" });
    const sendPhoto = (f) => { if (!f || !/^image\//.test(f.type) || st.busy) return; const note = input.value.trim(); input.value = ""; st.busy = true; judgePhoto(f, note).finally(() => { st.busy = false; }); };
    const photo = h("input", { type: "file", accept: "image/*", class: "visually-hidden", onchange: (e) => { const f = e.target.files[0]; e.target.value = ""; sendPhoto(f); } });
    input.addEventListener("paste", (e) => { const f = [...(e.clipboardData || {}).files || []].find((x) => /^image\//.test(x.type)); if (f) { e.preventDefault(); sendPhoto(f); } });
    listEl.addEventListener("dragover", (e) => e.preventDefault());
    listEl.addEventListener("drop", (e) => { e.preventDefault(); sendPhoto([...e.dataTransfer.files].find((x) => /^image\//.test(x.type))); });
    const form = h("form", { class: "chat-form", onsubmit: (e) => { e.preventDefault(); const v = input.value; input.value = ""; send(v); } },
      h("label", { class: "btn btn-secondary chat-photo-btn", title: "옷 사진 보내기 (이 옷 어때?)" }, photo, "📷"),
      input, h("button", { type: "submit", class: "btn btn-primary" }, "보내기"));
    const s = app().settings;
    root.replaceChildren(h("section", { class: "chat" },
      h("div", { class: "chat-head" }, h("h2", {}, "💬 나만의 스타일리스트"),
        caption("아무거나 물어보세요. 옷 사진을 보내면 내 옷장과 비교해 살지 말지 판정하고, 내 옷으로 코디를 짜 줘요."),
        checkbox("AI 자유 대화 (정해진 말이 아니어도 답함 · 옷장 목록 글자만 전송)", s.chat_ai !== false, async (v) => { s.chat_ai = v; await WS.services.settings.save(s); }),
        st.messages.length > 1 ? button("대화 지우기", () => { st.messages = []; st.last = null; st.history = []; app().refresh(); }, { small: true }) : null),
      listEl, form));
    if (app().ui.chatPrefill) { input.value = app().ui.chatPrefill; app().ui.chatPrefill = null; }
    setTimeout(() => { const lastMsg = listEl.lastElementChild; if (lastMsg) lastMsg.scrollIntoView({ block: "end" }); }, 0);
  };
})();

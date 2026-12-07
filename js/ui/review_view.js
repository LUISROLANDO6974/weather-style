/* =====================================================================
 * ui/review_view.js — 착용 기록(리뷰) 화면
 *   ① views.reviewBox : '오늘 코디' 아래의 "입어 보니 어땠나요?" (아침·점심·저녁 세 칸, 버튼 한 번으로 기록)
 *   ② tabs.review     : '📝 착용 기록' 탭 — 적중률, 내 체감 보정값, 조건별 분석, 기록 목록, 내보내기
 *
 * 계산은 core/feedback.js, 저장은 services/review_store.js 가 맡고 이 파일은 화면만 그립니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, rich, caption, alert, details, metric, button, checkbox, table, toast, errText } = WS.ui;
  const views = WS.ui.views;
  const F = () => WS.core.feedback;
  const app = () => WS.app;
  const store = () => WS.services.reviews;
  const nowIso = () => WS.services.images.localIsoSeconds();

  const signed = (v) => (v ? `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}℃` : "0℃");
  const verdictLabel = (k) => `${F().VERDICTS[k].emoji} ${k}`;
  const t1 = (v) => (v === null || v === undefined ? "-" : Number(v).toFixed(1));

  /** 스냅샷과 지금 화면의 코디가 같은지 (옷 id + 상황) */
  function sameAsScreen(snap, outfit, dress, occasion) {
    if (snap.occasion !== occasion || (snap.dress_id || "") !== (dress ? dress.id : "")) return false;
    return C.OUTFIT_ROLES.every((role) => (snap[`${C.ROLE_FIELD[role]}_id`] || "") === (outfit[role] ? outfit[role].id : ""));
  }

  const snapshotLine = (snap) =>
    `${(snap.rec_time || "").slice(11, 16) || "-"} 추천 · ${snap.occasion || "-"} · ${t1(snap.temp)}℃` +
    (snap.offset_applied ? ` (보정 ${signed(snap.offset_applied)} → ${t1(snap.used_temp)}℃ 기준)` : "") +
    ` · ${F().outfitText(snap)}`;

  // ===================================================================
  // ① 오늘 코디 아래: 입어 보니 어땠나요? (아침·점심·저녁 세 칸)
  // ===================================================================
  const shortDate = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  function yesterdayKey() { const d = new Date(); d.setDate(d.getDate() - 1); return F().dateKey(d); }

  /** 아직 오지 않은 시간대인지 (오늘의 저녁 칸을 아침에 누르는 것 막기) */
  function isFutureSlot(date, slot) {
    const f = F();
    if (date !== f.dateKey()) return false;
    const now = new Date();
    return f.slotDate(date, slot).getTime() - now.getTime() > 30 * 60 * 1000 && f.slotForTime(now) !== slot;
  }

  /** 평가에 붙일 날씨: 지금 시간대면 현재 날씨, 지난 시간대·어제면 그 시각의 시간별 날씨 */
  async function evalWeather(date, slot, current, loc) {
    const f = F();
    const fromCurrent = (source) => ({ temp: current.temp, feelsLike: current.feelsLike, humidity: current.humidity, wind: current.wind,
      weather: current.weather, time: nowIso().slice(0, 16), source });
    if ((date === f.dateKey() && slot === f.slotForTime(new Date())) || !loc) return fromCurrent("현재 날씨");
    try {
      const hourly = await app().weather.getHourly(loc.lat, loc.lon);
      const w = f.weatherAtTime(hourly, f.slotDate(date, slot));
      if (w && w.temp !== null) return { ...w, weather: WS.services.weather.weatherCodeText(w.weatherCode), source: "시간별 날씨" };
    } catch (e) { /* 아래에서 현재 날씨로 */ }
    return fromCurrent("현재 날씨 (그 시각 날씨를 못 받음)");
  }

  const weatherText = (w) => `${t1(w.temp)}℃ · 체감 ${t1(w.feelsLike)}℃ · 바람 ${t1(w.wind)} m/s`;

  /**
   * @param {{outfit:Object, dress:Object|null, occasion:string, current:Object, rainProb:number, offset:number, loc?:{lat:number, lon:number},
   *          comfort?:{method:string, delta:number}, planOuter?:Object}} p
   *   comfort   = 추천 방식과 그때 쓴 내 추가 보온력 (스냅샷에 남김)
   *   planOuter = 시간대별로 겉옷을 입으라고 했는지 { 아침: true, 점심: false, … } → '겉옷 입고 있었어요'의 처음 값
   */
  views.reviewBox = ({ outfit, dress, occasion, current, rainProb, offset, loc = null, comfort = null, planOuter = null }) => {
    const ui = app().ui, s = store(), f = F();
    const today = f.dateKey(), yesterday = yesterdayKey();
    const makeSnap = () => f.makeSnapshot({ date: today, time: nowIso(), occasion, current, rainProb, offset, outfit, dress, comfort });
    const hasOutfit = Object.values(outfit).some(Boolean);
    const box = h("section", { class: "section review-box" }, h("h4", {}, "📝 입어 보니 어땠나요? — 하루 세 번 기록"));
    if (!hasOutfit) {
      box.append(caption("추천할 옷이 없어 기록할 수 없어요. 옷장에 오늘 기온에 맞는 옷을 등록해 주세요."));
      return box;
    }

    // 그날 처음 본 추천을 '그날 입은 옷'으로 자동 저장 (아침에 열어 두면 아침 날씨·아침 추천 기준)
    const todayAny = s.reviewFor(today);
    if (!s.snapshotFor(today) && !todayAny) s.saveSnapshot(makeSnap()).catch((e) => toast(`기록 저장 실패: ${errText(e)}`));

    // 기록할 날: 오늘 (어제 추천이 남아 있으면 어제도)
    const yesterdaySnap = s.snapshotFor(yesterday) || s.reviewFor(yesterday);
    const date = ui.reviewDate === yesterday && yesterdaySnap ? yesterday : today;
    const snap = date === today ? (s.snapshotFor(today) || todayAny || makeSnap()) : yesterdaySnap;
    const day = s.dayRecords(date);
    const dayHasRecord = f.SLOT_KEYS.some((k) => day[k]) || day[f.LEGACY_SLOT];

    // 시간대: 직접 고른 칸이 없으면 지금 시각의 칸 (어제는 첫 빈칸)
    const picked = ui.reviewSlotPick && ui.reviewSlotPick.date === date ? ui.reviewSlotPick.slot : null;
    const slot = picked || (date === today ? f.slotForTime(new Date()) : (f.SLOT_KEYS.find((k) => !day[k]) || "저녁"));
    const rec = day[slot];
    const future = isFutureSlot(date, slot);

    if (ui.reviewFollowed === undefined) ui.reviewFollowed = true;
    const note = h("input", { type: "text", maxlength: 200, placeholder: "메모 (선택) 예: 그늘에서 바람이 세서 추웠음", value: ui.reviewNote || "",
      oninput: (e) => { ui.reviewNote = e.target.value; } });
    const weatherLine = caption("🌡️ 저장할 날씨: 확인하는 중...");
    evalWeather(date, slot, current, loc).then((w) => {
      weatherLine.textContent = `🌡️ 저장할 날씨 (${w.source}${w.source === "시간별 날씨" ? `, ${f.slotInfo(slot).time}` : ""}): ${weatherText(w)}`;
    });

    // 평가할 때 겉옷을 입고 있었는지 (그날 겉옷이 있을 때만) — 보온력 모델이 '그때 실제로 입은 옷'으로 배우기 위함
    const outerKey = `${date}|${slot}`;
    ui.reviewOuterOn = ui.reviewOuterOn || {};
    if (ui.reviewOuterOn[outerKey] === undefined) {
      ui.reviewOuterOn[outerKey] = rec && rec.outer_on !== undefined ? rec.outer_on : planOuter && planOuter[slot] !== undefined ? planOuter[slot] : true;
    }
    const outerName = snap && snap.outer_type ? snap.outer_type : "";

    const save = async (verdict) => {
      try {
        const weather = await evalWeather(date, slot, current, loc);
        await s.addReview(date, slot, verdict, { followed: ui.reviewFollowed, note: ui.reviewNote || "", weather,
          outerOn: outerName ? ui.reviewOuterOn[outerKey] : null });
        ui.reviewNote = "";
        toast(`${shortDate(date)} ${f.slotLabel(slot)} 기록: ${verdictLabel(verdict)}`);
      } catch (e) { toast(`기록 실패: ${errText(e)}`); }
      app().refresh();
    };

    box.append(caption(`🌅 아침 7:40 · ☀️ 점심 12:15 · 🌆 저녁 17:15 에 그때 느낌을 눌러 주세요. 놓친 칸은 나중에 골라 입력해도 **그 시각의 날씨**로 저장돼요.`));
    if (yesterdaySnap) {
      box.append(h("div", { class: "row day-pick" },
        [[today, `오늘 ${shortDate(today)}`], [yesterday, `어제 ${shortDate(yesterday)}`]].map(([d, label]) =>
          button(label, () => { ui.reviewDate = d; app().refresh(); }, { small: true, kind: d === date ? "primary" : "secondary" }))));
    }
    box.append(rich(`**${date === today ? "오늘" : "어제"} 입은 옷** — ${snapshotLine(snap)}`, "p", { class: "review-target" }));
    if (date === today && !dayHasRecord && !sameAsScreen(snap, outfit, dress, occasion)) {
      box.append(h("div", { class: "row" },
        button("👕 지금 화면의 코디로 바꾸기", async () => {
          try { await s.saveSnapshot(makeSnap()); toast("오늘 입은 옷을 지금 화면의 코디로 바꿨습니다."); } catch (e) { toast(`저장 실패: ${errText(e)}`); }
          app().refresh();
        }, { small: true }),
        caption("다른 상황·다른 코디로 입었다면 첫 기록 전에 눌러 주세요.")));
    }

    // 세 칸 상태 + 고르기
    box.append(h("div", { class: "slot-row" }, f.SLOT_KEYS.map((k) => {
      const r = day[k];
      return h("button", {
        type: "button", class: `slot-chip${k === slot ? " active" : ""}${r ? " done" : ""}`,
        onclick: () => { ui.reviewSlotPick = { date, slot: k }; app().refresh(); },
      }, h("span", { class: "slot-name" }, f.slotLabel(k)), h("span", { class: "slot-state" }, r ? verdictLabel(r.verdict) : "⬜ 아직"));
    })));
    if (day[f.LEGACY_SLOT]) box.append(caption(`📅 시간대 없이 남긴 예전 기록: ${verdictLabel(day[f.LEGACY_SLOT].verdict)}`));

    // ⚡ 바쁜 날: 지나간 빈 칸을 한 번에 (칸마다 그 시각 날씨 · 그 시각 겉옷 계획으로 저장)
    const openSlots = f.SLOT_KEYS.filter((k) => !day[k] && !isFutureSlot(date, k));
    if (openSlots.length >= 2) {
      const saveAll = async (verdict) => {
        let n = 0;
        for (const k of openSlots) {
          try {
            const weather = await evalWeather(date, k, current, loc);
            const outerOn = outerName ? (planOuter && planOuter[k] !== undefined ? planOuter[k] : true) : null;
            await s.addReview(date, k, verdict, { followed: ui.reviewFollowed, note: "하루 한 번에 기록", weather, outerOn });
            n++;
          } catch (e) { toast(`${f.slotLabel(k)} 기록 실패: ${errText(e)}`); }
        }
        if (n) toast(`${shortDate(date)} ${n}칸을 '${verdictLabel(verdict)}'로 기록했어요.`);
        app().refresh();
      };
      box.append(h("div", { class: "quick-day" },
        h("p", { class: "label" }, `⚡ 바빴다면 한 번에 — 지나간 빈 칸 ${openSlots.map((k) => f.slotLabel(k).split(" ")[1]).join("·")}`),
        h("div", { class: "row" }, f.VERDICT_KEYS.map((k) => button(`대체로 ${verdictLabel(k)}`, () => saveAll(k), { small: true }))),
        caption("칸마다 그 시각의 날씨로 저장돼요. 아침엔 춥고 낮엔 더웠다면 아래에서 칸을 골라 따로 눌러 주세요.")));
    }

    if (future) {
      box.append(alert("info", `${f.slotLabel(slot)} 시간이 아직 아니에요. 그때 입어 본 느낌으로 눌러 주세요.`));
    } else {
      if (rec) box.append(alert("success", `${f.slotLabel(slot)} 기록: **${verdictLabel(rec.verdict)}** (${t1(rec.temp)}℃에 평가)` +
        `${rec.followed === false ? " · 추천과 다르게 입음 — 학습에서 제외" : ""} · 다시 누르면 바뀝니다.`));
      box.append(
        weatherLine,
        h("div", { class: "verdict-row" }, f.VERDICT_KEYS.map((k) =>
          button(verdictLabel(k), () => save(k), { kind: rec && rec.verdict === k ? "primary" : "secondary" }))),
        checkbox("추천대로 입었어요", ui.reviewFollowed, (v) => { ui.reviewFollowed = v; },
          { help: "추천과 다르게 입은 날은 기록은 남기되, 보정값 계산과 적중률에서는 뺍니다." }),
        outerName ? checkbox(`지금 ${outerName}(겉옷)을 입고 있어요`, ui.reviewOuterOn[outerKey], (v) => { ui.reviewOuterOn[outerKey] = v; },
          { help: "겉옷을 벗고 추웠던 것과 입고도 추웠던 것은 다른 뜻이에요. 보온력 모델은 그때 실제로 입은 옷으로 배워요." }) : null,
        note);
    }
    box.append(caption("📅 이틀 이상 지난 날은 '📝 착용 기록' 탭의 **지난 날 기록 입력**에서 넣을 수 있어요."));
    const settings = app().settings;
    let learnText = f.learningStatus(s.reviews).text;
    if (settings.rec_method !== "band" && WS.core.comfort) {
      const m = s.comfortModel({ ...settings, use_personal_offset: true }, Object.fromEntries(WS.services.wardrobe.items.map((it) => [it.id, it])));
      learnText = m.ready ? `기록 ${m.n}개로 배운 내 체감: ${WS.core.comfort.deltaText(m.delta)}`
        : `옷 정보·날씨가 있는 기록 ${m.n}개 — ${WS.core.comfort.MIN_ROWS - m.n}개 더 쌓이면 내 체감을 배우기 시작해요.`;
    }
    box.append(caption(`📈 ${learnText}` + (settings.use_personal_offset === false ? " · 지금은 추천에 반영하지 않음 (기준선 측정 중)" : "")));
    return box;
  };

  // ===================================================================
  // ② 📝 착용 기록 탭
  // ===================================================================
  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }

  const VERDICT_MARK = { "추웠다": ["#2f6fb0", "추"], "딱 좋았다": ["#2e8b57", "딱"], "더웠다": ["#c0503d", "더"] };

  /** 기록 순서대로: 그날 적용한 보정값(선)과 평가(점 + 글자) */
  function offsetChart(rows) {
    const max = F().MAX_OFFSET, stepX = 30, padL = 44, padR = 16, top = 16, plotH = 120, bottom = 52;
    const width = padL + padR + Math.max(1, rows.length - 1) * stepX + 20;
    const y = (v) => top + ((max - v) / (2 * max)) * plotH;
    const x = (i) => padL + 10 + i * stepX;
    const root = svg("svg", { viewBox: `0 0 ${width} ${top + plotH + bottom}`, width, height: top + plotH + bottom, role: "img",
      "aria-label": "기록 순서별 적용 보정값과 평가", class: "offset-chart" });
    for (const v of [max, max / 2, 0, -max / 2, -max]) {
      root.append(svg("line", { x1: padL, x2: width - padR, y1: y(v), y2: y(v), stroke: v === 0 ? "#8a8f98" : "#e3e1dc", "stroke-dasharray": v === 0 ? "4 3" : "" }),
        svg("text", { x: padL - 6, y: y(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#646a73" }, `${v > 0 ? "+" : ""}${v}℃`));
    }
    if (rows.length > 1) {
      root.append(svg("polyline", { fill: "none", stroke: "#2f5d8a", "stroke-width": 2,
        points: rows.map((r, i) => `${x(i)},${y(Number(r.offset_applied) || 0)}`).join(" ") }));
    }
    rows.forEach((r, i) => {
      const [color, letter] = VERDICT_MARK[r.verdict];
      const cy = y(Number(r.offset_applied) || 0);
      const slot = F().slotOf(r);
      const newDay = i === 0 || rows[i - 1].date !== r.date;
      root.append(
        svg("circle", { cx: x(i), cy, r: 6, fill: color, stroke: "#fff", "stroke-width": 1.5 },
          svg("title", {}, `${r.date} ${slot} · ${r.verdict} · 적용 보정 ${signed(Number(r.offset_applied) || 0)} · 기온 ${t1(r.temp)}℃`)),
        svg("text", { x: x(i), y: top + plotH + 16, "text-anchor": "middle", "font-size": 11, fill: color, "font-weight": 700 }, letter),
        svg("text", { x: x(i), y: top + plotH + 30, "text-anchor": "middle", "font-size": 10, fill: "#646a73" }, slot.slice(0, 1)),
        newDay ? svg("text", { x: x(i) - 6, y: top + plotH + 44, "text-anchor": "start", "font-size": 10, fill: "#646a73" }, String(r.date).slice(5)) : null);
    });
    return h("div", { class: "chart-wrap" }, root);
  }

  function recordsTable(rows) {
    const cols = ["날짜", "시간대", "평가", "상황", "기온", "체감", "풍속", "강수확률", "적용 보정", "추천한 옷", "메모", ""];
    return h("div", { class: "table-wrap" }, h("table", { class: "table" },
      h("thead", {}, h("tr", {}, cols.map((c) => h("th", {}, c)))),
      h("tbody", {}, [...rows].reverse().map((r) => h("tr", { class: r.followed === false ? "row-muted" : null },
        h("td", {}, r.date),
        h("td", {}, F().slotLabel(F().slotOf(r)) + (r.eval_time ? ` (${String(r.eval_time).slice(11, 16)})` : "")),
        h("td", {}, verdictLabel(r.verdict) + (r.followed === false ? " (제외)" : "")),
        h("td", {}, r.occasion || "-"),
        h("td", {}, `${t1(r.temp)}℃`), h("td", {}, `${t1(r.feels_like)}℃`), h("td", {}, `${t1(r.wind)} m/s`),
        h("td", {}, r.rain_prob === null || r.rain_prob === undefined ? "-" : `${r.rain_prob}%`), h("td", {}, signed(Number(r.offset_applied) || 0)),
        h("td", {}, F().outfitText(r)), h("td", {}, r.note || ""),
        h("td", {}, button("삭제", async () => { await store().removeReview(r.date, F().slotOf(r)); toast(`${r.date} ${F().slotOf(r)} 기록을 지웠습니다.`); app().refresh(); }, { small: true })))))));
  }

  /** 보정값 계산 과정을 그대로 보여주는 표 (발표·검증용) */
  function calcTable(rows) {
    const f = F();
    return table(rows.map((r, i) => {
      const weight = Math.pow(f.DECAY, rows.length - 1 - i);
      return {
        "날짜": r.date, "시간대": f.slotOf(r), "평가": r.verdict, "그날 적용한 보정": signed(Number(r.offset_applied) || 0),
        "정답 보정값": signed(f.targetOffset(r)), "가중치": weight.toFixed(2),
      };
    }));
  }

  /** 날짜 × 아침·점심·저녁 표 — 하루 안에서 체감이 어떻게 바뀌는지 한눈에 */
  function dayMatrix(all) {
    const f = F();
    const dates = [...new Set(all.map((r) => r.date))].sort().reverse().slice(0, 21);
    const cell = (r) => (r ? h("td", { class: `mx-cell mx-${f.VERDICTS[r.verdict].score}${r.followed === false ? " row-muted" : ""}`,
      title: `${r.verdict} · ${t1(r.temp)}℃${r.note ? ` · ${r.note}` : ""}` }, `${f.VERDICTS[r.verdict].emoji} ${t1(r.temp)}℃`) : h("td", { class: "mx-cell" }, "·"));
    return h("div", { class: "table-wrap" }, h("table", { class: "table day-matrix" },
      h("thead", {}, h("tr", {}, h("th", {}, "날짜"), f.SLOT_KEYS.map((k) => h("th", {}, f.slotLabel(k))), h("th", {}, "입은 옷"))),
      h("tbody", {}, dates.map((d) => {
        const day = f.dayRecords(all, d);
        const any = f.SLOT_KEYS.map((k) => day[k]).find(Boolean) || day[f.LEGACY_SLOT];
        return h("tr", {}, h("td", {}, d), f.SLOT_KEYS.map((k) => cell(day[k] || (k === "저녁" ? day[f.LEGACY_SLOT] : null))),
          h("td", { class: "mx-outfit" }, any ? f.outfitText(any) : ""));
      }))));
  }

  // ===================================================================
  // 📅 지난 날 기록 입력 + 비어 있는 날씨 채우기
  // ===================================================================
  function regionLoc() {
    const st = app().settings;
    const info = WS.core.weather.getRegionInfo(st.sido, st.sigungu);
    return info ? { lat: info.lat, lon: info.lon, name: `${st.sido} ${st.sigungu}` } : null;
  }

  /** 지난 날 그 시간대의 날씨 (시간별 날씨에서) → 못 받으면 null */
  async function pastWeather(date, slot) {
    const f = F(), loc = regionLoc();
    if (!loc) return null;
    try {
      const hourly = await app().weather.getHourly(loc.lat, loc.lon, { pastDays: f.daysBetween(date, f.dateKey()) + 1 });
      const w = f.weatherAtTime(hourly, f.slotDate(date, slot));
      return w && w.temp !== null ? { ...w, weather: WS.services.weather.weatherCodeText(w.weatherCode), source: "시간별 날씨 (지난 날 입력)" } : null;
    } catch (e) {
      return null;
    }
  }

  const itemLabel = (it) => `${it.type}(${it.thickness})${it.added_at ? ` · ${String(it.added_at).slice(5, 10)} 등록` : ""}`;

  function backfillSection() {
    const f = F(), s = store(), ui = app().ui, settings = app().settings;
    const wardrobe = WS.services.wardrobe;
    const today = f.dateKey();
    const minDate = (() => { const d = new Date(); d.setDate(d.getDate() - (f.BACKFILL_DAYS - 1)); return f.dateKey(d); })();
    const bf = (ui.bf = ui.bf || { date: yesterdayKey(), slot: null, outfit: {}, followed: null, note: "" });
    if (bf.date > today || bf.date < minDate) bf.date = today;
    const date = bf.date;
    const day = s.dayRecords(date);
    const slot = bf.slot && bf.slot.date === date ? bf.slot.key : (f.SLOT_KEYS.find((k) => !day[k]) || "저녁");
    const rec = day[slot];
    const future = isFutureSlot(date, slot);

    // 그날 입은 옷: 그날 앱 추천(스냅샷) → 그날 다른 기록의 옷 → 직접 고르기
    const daySnap = s.snapshotFor(date);
    const recWithOutfit = s.reviews.find((r) => r.date === date && f.hasOutfit(r)) || null;
    const knownSnap = daySnap || (recWithOutfit ? f.snapshotFromRecord(recWithOutfit) : null);
    const followed = bf.followed === null ? Boolean(daySnap) : bf.followed;

    const sec = h("section", { class: "section backfill" },
      h("h3", {}, "📅 지난 날 기록 입력"),
      caption(`PC를 못 켠 날의 평가를 나중에 넣어요 (최근 ${f.BACKFILL_DAYS}일). 날짜·시간대를 고르고 평가를 누르면 **그날 그 시각의 ${regionLoc() ? regionLoc().name : "지역"} 날씨**가 자동으로 붙어요.`));

    const dateInput = h("input", { type: "date", value: date, min: minDate, max: today,
      onchange: (e) => { if (e.target.value) { bf.date = e.target.value; bf.slot = null; bf.followed = null; bf.outfit = {}; app().refresh(); } } });
    sec.append(h("label", { class: "field bf-date" }, h("span", { class: "field-label" }, "날짜"), dateInput));

    sec.append(h("div", { class: "slot-row" }, f.SLOT_KEYS.map((k) => {
      const r = day[k];
      return h("button", { type: "button", class: `slot-chip${k === slot ? " active" : ""}${r ? " done" : ""}`,
        onclick: () => { bf.slot = { date, key: k }; app().refresh(); } },
        h("span", { class: "slot-name" }, f.slotLabel(k)),
        h("span", { class: "slot-state" }, r ? `${verdictLabel(r.verdict)}${r.temp === null || r.temp === undefined ? " · 날씨 없음" : ` · ${t1(r.temp)}℃`}` : "⬜ 비어 있음"));
    })));
    if (day[f.LEGACY_SLOT]) sec.append(caption(`📅 이 날에는 시간대 없이 남긴 예전 기록도 있어요: ${verdictLabel(day[f.LEGACY_SLOT].verdict)}`));

    if (future) {
      sec.append(alert("info", `${f.slotLabel(slot)} 시간이 아직 아니에요.`));
      return sec;
    }

    // 입은 옷
    const pickerBox = h("div", { class: "bf-outfit" });
    if (knownSnap) {
      sec.append(rich(`**그날 입은 옷** — ${f.outfitText(knownSnap)}${daySnap ? " (그날 앱 추천)" : " (그날 다른 기록에서)"}`, "p", { class: "review-target" }));
    } else {
      const items = wardrobe.items;
      sec.append(h("p", { class: "review-target" }, h("b", {}, "그날 입은 옷"), " — 기억나는 것만 골라 주세요. 고르면 그날 옷 정보가 없는 다른 기록에도 같이 채워져요."));
      for (const role of C.OUTFIT_ROLES) {
        const opts = items.filter((it) => it.category === role);
        const chosen = bf.outfit[role] || "";
        const url = chosen ? wardrobe.imageUrl(chosen) : null;
        pickerBox.append(h("div", { class: "bf-pick" },
          url ? h("img", { src: url, alt: "" }) : h("span", { class: "bf-noimg" }, role.slice(0, 1)),
          WS.ui.select(["", ...opts.map((it) => it.id)], chosen, (v) => { bf.outfit[role] = v; app().refresh(); },
            { label: role, format: (id) => (id ? itemLabel(opts.find((it) => it.id === id)) : opts.length ? "기억 안 남 / 안 입음" : "옷장에 없음") })));
      }
      sec.append(pickerBox);
    }

    const weatherLine = caption("🌡️ 그 시각 날씨 확인하는 중...");
    pastWeather(date, slot).then((w) => {
      weatherLine.textContent = w ? `🌡️ ${f.slotInfo(slot).time} 날씨: ${weatherText(w)} · ${w.weather}` : "🌡️ 그 시각 날씨를 받지 못했어요. 평가는 저장되고, 날씨는 나중에 '비어 있는 날씨 채우기'로 넣을 수 있어요.";
    });
    const note = h("input", { type: "text", maxlength: 200, placeholder: "메모 (선택)", value: bf.note || "", oninput: (e) => { bf.note = e.target.value; } });

    const save = async (verdict) => {
      try {
        let snapshot = knownSnap;
        let picked = false;
        if (!knownSnap) {
          const outfit = {};
          for (const role of C.OUTFIT_ROLES) {
            outfit[role] = wardrobe.items.find((it) => it.id === bf.outfit[role]) || null;
            if (outfit[role]) picked = true;
          }
          snapshot = f.makeSnapshot({ date, time: "", occasion: "", current: {}, rainProb: null,
            offset: s.currentOffset(settings), outfit, dress: null });
          snapshot.rain_prob = null;     // 그날 강수확률은 모름
        }
        const weather = await pastWeather(date, slot);
        const outerKnown = snapshot && snapshot.outer_type;
        await s.addReview(date, slot, verdict, { followed, note: bf.note || "", weather, snapshot,
          outerOn: outerKnown ? bf.outerOn !== false : null, wornKnown: picked });
        const n = picked ? await s.fillDayOutfit(date, snapshot) : 0;
        bf.note = "";
        bf.slot = null;
        bf.outerOn = true;
        toast(`${shortDate(date)} ${f.slotLabel(slot)} 기록: ${verdictLabel(verdict)}${weather ? "" : " (날씨는 나중에 채우기)"}${n ? ` · 같은 날 ${n}개 기록에 옷 정보 채움` : ""}`);
      } catch (e) { toast(`기록 실패: ${errText(e)}`); }
      app().refresh();
    };

    if (rec) sec.append(alert("success", `${shortDate(date)} ${f.slotLabel(slot)}: **${verdictLabel(rec.verdict)}** 로 기록돼 있어요 · 다시 누르면 바뀝니다.`));
    sec.append(
      weatherLine,
      h("div", { class: "verdict-row" }, f.VERDICT_KEYS.map((k) =>
        button(verdictLabel(k), () => save(k), { kind: rec && rec.verdict === k ? "primary" : "secondary" }))),
      checkbox("그날 앱 추천대로 입었어요", followed, (v) => { bf.followed = v; },
        { help: "그날 앱을 열지 못해 추천 없이 입었다면 끈 채로 두세요. 기록은 남고 적중률·보정 계산에서만 빠집니다. 입은 옷을 직접 골랐다면 보온력 모델 학습에는 써요." }),
      checkbox("그 시각에 겉옷을 입고 있었어요", bf.outerOn !== false, (v) => { bf.outerOn = v; },
        { help: "그날 입은 옷에 겉옷이 있을 때만 쓰여요." }),
      note);
    return sec;
  }

  /** 날씨가 빈 기록 채우기 버튼 (빈 기록이 없으면 null) */
  function fillWeatherBox() {
    const f = F(), s = store();
    const n = f.missingWeather(s.reviews).length;
    if (!n) return null;
    const loc = regionLoc();
    const btn = button(`🌡️ 비어 있는 날씨 채우기 (${n}개)`, async () => {
      btn.disabled = true;
      btn.textContent = "날씨 받는 중...";
      try {
        const r = await s.fillMissingWeather((pastDays) => app().weather.getHourly(loc.lat, loc.lon, { pastDays }),
          (code) => WS.services.weather.weatherCodeText(code));
        toast(r.filled ? `날씨 ${r.filled}개를 채웠어요.${r.skipped ? ` (${r.skipped}개는 못 채움)` : ""}` : "채울 수 있는 날씨가 없었어요.");
      } catch (e) { toast(`날씨를 받지 못했어요: ${errText(e)}`); }
      app().refresh();
    }, { kind: "primary", disabled: !loc });
    return h("div", { class: "fill-weather" },
      alert("warn", `날씨가 비어 있는 기록이 ${n}개 있어요 (채팅으로 남긴 평가 등). 그 날짜·시간대의 ${loc ? loc.name : ""} 날씨로 채울 수 있어요.`), btn);
  }

  // ===================================================================
  // 📱 휴대폰 기록 불러오기 (v4.10) — 드라이브 phone_records 폴더의 평가 파일 → 착용 기록
  // ===================================================================
  const wardrobeById = () => Object.fromEntries(WS.services.wardrobe.items.map((it) => [it.id, it]));
  const PHONE_DIR = "phone_records";

  /** 파일 내용들 → 기록으로 바꿔 합치고, 빈 날씨는 시간별 지난 날씨로 채움 */
  async function importPhoneObjects(objects) {
    const P = WS.core.phone;
    const data = P.collect(objects);
    if (!data.reviews.length) { toast("휴대폰 평가 파일을 찾지 못했어요. (2026-11-26_아침_….json 같은 파일)"); return; }
    const conv = P.toRecords(data, wardrobeById());
    const r = await store().importRecords(conv.records);
    let weather = "";
    const loc = regionLoc();
    if (r.added && loc && F().missingWeather(store().reviews).length) {
      try {
        const w = await store().fillMissingWeather((pastDays) => app().weather.getHourly(loc.lat, loc.lon, { pastDays }),
          (code) => WS.services.weather.weatherCodeText(code));
        if (w.filled) weather = ` · 빈 날씨 ${w.filled}개 채움`;
      } catch (e) { weather = " · 빈 날씨는 아래 버튼으로 채워 주세요"; }
    }
    app().ui.phoneImported = true;
    toast(`📱 휴대폰 평가 ${r.added}개를 불러왔어요 (입은 옷 연결 ${conv.withOutfit}개${r.skipped ? ` · 이미 있는 ${r.skipped}개는 건너뜀` : ""}${weather}).`);
    app().refresh();
  }

  function phoneImportBox() {
    const ui = app().ui;
    const W = WS.services.wardrobe;
    const area = h("div", {});
    const filesInput = h("input", { type: "file", accept: "application/json,.json", multiple: true, class: "visually-hidden", onchange: async (e) => {
      const objs = [];
      for (const f of e.target.files) { try { objs.push(JSON.parse(await f.text())); } catch (err) { /* 건너뜀 */ } }
      await importPhoneObjects(objs);
    } });
    const pickFolder = typeof globalThis.showDirectoryPicker === "function" ? button("📁 phone_records 폴더 고르기", async () => {
      try {
        const dir = await globalThis.showDirectoryPicker({ id: "phone-records", mode: "read" });
        const files = await WS.services.backends.readJsonFiles(dir);
        await importPhoneObjects(files.map((x) => x.data));
      } catch (e) { if (e && e.name !== "AbortError") toast(`폴더를 읽지 못했어요: ${errText(e)}`); }
    }, { small: true }) : null;
    const body = [
      caption("PC를 못 켠 날 휴대폰으로 답한 평가는 구글 드라이브 **weather_style_web → phone_records** 폴더에 날짜·시간대별 파일로 있어요. " +
        "불러오면 그날 아침 추천받은 코디를 입은 것으로, 겉옷은 입은 채 평가한 것으로 보고 학습에 써요. 사진·기록은 이 브라우저와 내 폴더에만 저장돼요."),
      area,
      h("div", { class: "row" }, pickFolder, h("label", { class: "btn btn-secondary btn-sm" }, filesInput, "📄 파일 여러 개 고르기")),
    ];
    // 연결한 옷장 폴더 안에 phone_records 가 있으면 한 번에
    if (W.mode === "folder" && W.backend.readJsonFolder) {
      (async () => {
        const files = await W.backend.readJsonFolder(PHONE_DIR);
        if (!files || !files.length) return;
        const P = WS.core.phone;
        const data = P.collect(files.map((x) => x.data));
        const have = new Set(store().reviews.map(F().recordKey));
        const fresh = data.reviews.filter((r) => !have.has(F().recordKey(r))).length;
        area.replaceChildren(fresh
          ? h("div", {}, alert("info", `연결한 폴더의 **${PHONE_DIR}** 에 아직 불러오지 않은 휴대폰 평가가 ${fresh}개 있어요.`),
            button(`📱 휴대폰 평가 ${fresh}개 불러오기`, () => importPhoneObjects(files.map((x) => x.data)), { kind: "primary" }))
          : caption(`✅ ${PHONE_DIR} 의 휴대폰 평가 ${data.reviews.length}개는 모두 불러왔어요.`));
      })().catch(() => {});
    }
    return details("📱 휴대폰으로 남긴 평가 불러오기", body, !store().reviews.length || Boolean(ui.phoneOpen));
  }

  // ===================================================================
  // 📊 내 체감 학습 성적표 (v4.10) — 배운 것 + 기본 규칙보다 얼마나 잘 맞히는지
  // ===================================================================
  views.learnedText = (model) => {
    const K = WS.core.comfort;
    if (!model || !model.ready) return null;
    const c = K.cloToC(model.delta);
    const who = Math.abs(model.delta) < 0.03 ? "기본값과 거의 같은 체질" : `남들보다 약 ${Math.abs(c).toFixed(0)}℃ ${model.delta > 0 ? "춥게" : "덥게"} 느끼는 편`;
    const slots = K.MODEL_SLOTS.map((k) => [k, model.slot[k] || 0]).sort((a, b) => b[1] - a[1]);
    const slotTxt = slots[0][1] >= 0.03 ? ` · 특히 ${slots[0][0]}에 더 추위를 타요` : slots[slots.length - 1][1] <= -0.03 ? ` · ${slots[slots.length - 1][0]}엔 덜 추워해요` : "";
    return `${who}${slotTxt}`;
  };

  function scoreCard() {
    const K = WS.core.comfort, Vd = WS.core.validation;
    const all = store().reviews, byId = wardrobeById();
    const rows = K.trainingRows(all, byId);
    const model = K.fitModel(all, { itemsById: byId, rows });
    const pct = (v) => (v === null || v === undefined ? "-" : `${Math.round(v * 100)}%`);
    const box = h("section", { class: "section scorecard" }, h("h3", {}, "📊 내 체감 학습 성적표"));
    if (!model.ready) {
      WS.ui.append(box, [alert("info", `학습에 쓸 수 있는 기록이 ${rows.length}개예요. ${K.MIN_ROWS}개부터 내 체감을 배우기 시작해요 — 휴대폰 평가를 불러오거나 오늘 코디에서 평가를 남겨 주세요.`)]);
      return box;
    }
    const days = new Set(rows.map((r) => r.date)).size;
    const v = Vd.leaveOneDayOut(all, { itemsById: byId });
    const flagged = Vd.itemReport(all, { itemsById: byId }).filter((e) => e.flag);
    const up = v.new.acc - v.base.acc;
    WS.ui.append(box, [
      rich(`🧠 기록 **${rows.length}칸 · ${days}일**로 배운 것: **${views.learnedText(model)}**`, "p"),
      h("div", { class: "grid grid-3 metrics" },
        metric("기본 규칙으로 맞힌 비율", pct(v.base.acc)),
        metric("내 체감 반영 후", `${pct(v.new.acc)}${up > 0.001 ? ` ▲${Math.round(up * 100)}%p` : up < -0.001 ? ` ▼${Math.round(-up * 100)}%p` : ""}`),
        metric("실제 평가에 준 확률", `${pct(v.base.avgProb)} → ${pct(v.new.avgProb)}`)),
      caption(`하루 빼고 검증: 하루를 빼고 나머지 날로 배운 뒤 뺀 날의 평가(추웠다·딱 좋았다·더웠다)를 맞혀 봤어요. 셋 중 하나라 찍어도 33%쯤 맞아요. ` +
        (v.n < 30 ? `아직 ${v.n}칸이라 한 칸에 ${Math.round(100 / Math.max(1, v.n))}%p씩 움직여요 — 30칸 이상 쌓이면 더 믿을 만해져요.` : "")),
      flagged.length ? alert("warn", `👕 ${flagged.map((e) => `**${e.type}(${e.thickness})**`).join(", ")}${(() => { const t = flagged[flagged.length - 1].type; return WS.core.insight.josa(t, "이", "가").slice(t.length); })()} 이름표보다 ${flagged[0].flag === "덜 따뜻함" ? "덜" : "더"} 따뜻해 보여요. ` +
        "두께를 고치면 지난 기록에도 바로 반영돼 체감을 더 정확히 배워요 — 아래 '보온력 체감 모델 → 옷별로 보기'에서 고칠 수 있어요.") : null,
    ]);
    return box;
  }

  function exportSection() {
    const s = store();
    const day = nowIso().slice(0, 10);
    const importInput = h("input", { type: "file", accept: "application/json,.json", class: "visually-hidden", onchange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const r = await s.importJson(f);
        toast(`불러오기 완료: 추가 ${r.added}건, 건너뜀 ${r.skipped}건`);
      } catch (err) { toast(`불러오기 실패: ${errText(err)}`); }
      app().refresh();
    } });
    const danger = h("div", {});
    return details("💾 기록 내보내기 · 불러오기", [
      caption(WS.services.wardrobe.mode === "folder"
        ? "폴더 모드라 기록이 폴더의 **reviews.json** 에 저장됩니다. USB를 다른 PC에 꽂아도 그대로 이어집니다."
        : "브라우저 저장 모드라 기록이 이 PC의 이 브라우저 데이터베이스(IndexedDB)에만 있습니다. 다른 PC로는 백업 파일로 옮기세요."),
      h("div", { class: "row" },
        button("⬇️ 엑셀용 CSV", () => WS.services.images.downloadBlob(s.exportCsv(), `reviews_${day}.csv`), { disabled: !s.reviews.length }),
        button("⬇️ 백업 파일(JSON)", () => WS.services.images.downloadBlob(s.exportJson(), `reviews_backup_${day}.json`), { disabled: !s.reviews.length }),
        h("label", { class: "btn btn-secondary" }, importInput, "📂 백업 파일 불러오기")),
      checkbox("전체 삭제 준비", false, (v) => danger.replaceChildren(v ? button("🗑️ 기록 전부 삭제", async () => {
        await s.clearAll();
        toast("착용 기록을 모두 지웠습니다.");
        app().refresh();
      }, { kind: "danger", small: true }) : "")),
      danger,
    ]);
  }

  WS.ui.tabs.review = async (root) => {
    const f = F(), s = store(), settings = app().settings;
    const all = s.reviews;
    const rows = f.usable(all);
    const status = f.learningStatus(all);
    const learned = f.personalOffset(all);
    const total = f.tally(rows);
    const recent = f.tally(rows.slice(-5));
    const ba = f.beforeAfter(all);
    const days = new Set(all.map((r) => r.date)).size;
    const out = [
      h("h2", {}, "📝 착용 기록 · 내 체감 학습"),
      caption("'오늘 코디' 탭에서 하루 세 번(🌅 아침 · ☀️ 점심 · 🌆 저녁) 남긴 평가가 여기에 쌓입니다. 추천이 **실제로 맞았는지**를 숫자로 확인하고, 기록으로 **내 체감 보정값**을 계산해 다음 추천에 반영합니다."),
      scoreCard(),
      phoneImportBox(),
      h("div", { class: "grid grid-4 metrics" },
        metric("🗂️ 기록", `${rows.length}개 · ${days}일`),
        metric("🎯 적중률", f.pct(total.rate)),
        metric("🕔 최근 5회", f.pct(recent.rate)),
        metric("🌡️ 내 보정값", signed(learned))),
      caption(`적중률 = '딱 좋았다' 비율 · 추천과 다르게 입은 기록(${all.length - rows.length}개)은 계산에서 뺐습니다.`),
      checkbox("내 체감 보정값을 추천에 반영", settings.use_personal_offset !== false, async (v) => {
        settings.use_personal_offset = v;
        try { await WS.services.settings.save(settings); } catch (e) { toast(`설정 저장 실패: ${errText(e)}`); }
        app().refresh();
      }, { help: "끄면 보정 없이 기본 규칙대로 추천합니다 (보정 전·후 비교 실험용). 기록은 계속 쌓입니다." }),
      alert(status.ready ? "success" : "info", `📈 ${status.text}` +
        (status.ready && settings.use_personal_offset === false ? " (지금은 반영을 꺼 둔 상태)" : "")),
      fillWeatherBox(),
      backfillSection(),
      views.comfortModelSection ? views.comfortModelSection() : null,
    ];
    if (!all.length) {
      out.push(alert("info", "아직 기록이 없어요. **'🌤️ 오늘 코디'** 탭의 코디 아래에서 '추웠다 / 딱 좋았다 / 더웠다'를 눌러 보세요. " +
        `기록이 ${f.MIN_REVIEWS}개 쌓이면 보정을 시작합니다.`), exportSection());
      root.replaceChildren(); WS.ui.append(root, out);
      return;
    }

    out.push(h("h2", { class: "legacy-title" }, "기존 방식 (℃ 보정값) 기록 분석"),
      caption("아래는 예전 '기온 → 두께 구간' 방식의 ℃ 보정값 기준 분석이에요. 위 보온력 모델과 비교할 때 참고하세요."),
      h("h3", {}, "① 보정 전 · 후 적중률"),
      caption("보정값이 0이던 날과, 보정값을 적용해 추천한 날을 나눠 비교합니다."),
      table([
        { "구분": "보정 전 (보정값 0)", "기록": ba.before.n, "추웠다": ba.before.cold, "딱 좋았다": ba.before.good, "더웠다": ba.before.hot, "적중률": f.pct(ba.before.rate) },
        { "구분": "보정 후", "기록": ba.after.n, "추웠다": ba.after.cold, "딱 좋았다": ba.after.good, "더웠다": ba.after.hot, "적중률": f.pct(ba.after.rate) },
      ]),
      rows.length < 15 ? caption("ℹ️ 기록이 15개(5일치)보다 적어 적중률은 아직 참고용입니다. 1~2주 쌓이면 비교가 의미 있어집니다.") : null);

    out.push(h("h3", {}, "② 날짜별 기록표 — 하루 안에서 체감이 어떻게 바뀌나"),
      caption("칸 = 그 시각의 평가와 기온 (🥶 추웠다 · 😊 딱 좋았다 · 🥵 더웠다). 같은 옷으로 아침엔 춥고 낮엔 더웠다면 일교차 문제예요. 최근 21일만 보여요."),
      dayMatrix(all));

    const tips = f.insights(all);
    out.push(h("h3", {}, "③ 조건별 적중률 — 언제·어떤 날에 틀렸나"),
      tips.map((t) => alert("warn", `🔎 ${t}`)),
      table(f.breakdown(all)));

    out.push(h("h3", {}, "④ 보정값이 바뀌어 온 과정"),
      caption("선 = 그날 추천에 적용한 보정값 · 점 = 평가 (추: 추웠다 / 딱: 딱 좋았다 / 더: 더웠다) · 아래 글자 = 시간대 (아·점·저). 점에 마우스를 올리면 자세히 보입니다."),
      rows.length ? offsetChart(rows) : caption("표시할 기록이 없습니다."),
      details("🧮 보정값은 이렇게 계산해요", [
        h("ul", { class: "list" },
          rich(`기록 한 줄의 **정답 보정값** = 그날 적용한 보정값 + ${f.STEP}℃ × 평가점수 (추웠다 −1 · 딱 좋았다 0 · 더웠다 +1)`, "li"),
          rich(`**내 보정값** = 정답 보정값의 가중 평균 — 최근 기록일수록 크게 (한 기록 전마다 ×${f.DECAY})`, "li"),
          rich(`기록이 ${f.MIN_REVIEWS}개 미만이면 0, 결과는 0.5℃ 단위·±${f.MAX_OFFSET}℃ 범위`, "li"),
          rich("**추천에 쓰는 기온 = 실제 기온 + 내 보정값**", "li")),
        rows.length ? calcTable(rows) : null,
        caption(`→ 위 표의 가중 평균을 0.5℃ 단위로 반올림한 값이 지금 보정값 ${signed(learned)} 입니다.`),
      ]));

    out.push(h("h3", {}, `⑤ 기록 목록 · ${all.length}개`), recordsTable(all), exportSection());
    root.replaceChildren(); WS.ui.append(root, out);
  };
})();

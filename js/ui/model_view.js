/* =====================================================================
 * ui/model_view.js — '📝 착용 기록' 탭의 보온력 체감 모델 부분
 *   ① 학습 결과 (내 추가 보온력 · 시간대별)
 *   ② 기록 분포 그림 — 여유 보온력별로 어떤 평가가 나왔나 + 내 '딱 좋은 구간'
 *   ③ 시간 순서 백테스트 — 지난 기록만으로 다음 평가를 맞혔나 (기본 규칙 · 기존 방식 · 새 모델)
 *   ④ 모의실험 — 가상 사용자 100명 × 30일, 네 방법 비교
 * 계산은 core/comfort.js, 이 파일은 그리기만 합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const { h, rich, caption, alert, details, metric, button, table, spinner } = WS.ui;
  const views = WS.ui.views;
  const K = () => WS.core.comfort;
  const F = () => WS.core.feedback;
  const app = () => WS.app;

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const VERDICT_COLORS = { "추웠다": "#2a78d6", "딱 좋았다": "#1baf7a", "더웠다": "#eb6834" };
  const pct = (v) => (v === null || v === undefined ? "-" : `${Math.round(v * 100)}%`);
  const signedClo = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
  const itemsById = () => Object.fromEntries(WS.services.wardrobe.items.map((it) => [it.id, it]));

  // -------------------------------------------------------------------
  // ② 기록 분포: 가로 = 여유 보온력(입은 옷 − 기본 필요량), 세 줄 = 평가
  // -------------------------------------------------------------------
  function comfortZone(delta) {
    let lo = null, hi = null;
    for (let s = -1; s <= 1.0001; s += 0.005) {
      if (K().mostLikely(K().verdictProbs(s - delta)) === 0) { if (lo === null) lo = s; hi = s; }
    }
    return [lo, hi];
  }

  function stripChart(rows, model) {
    const Wd = 560, lane = 34, top = 30, padL = 74, padR = 16, bottom = 34;
    const Ht = top + lane * 3 + bottom;
    const lo = -0.8, hi = 0.8;
    const x = (v) => padL + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (Wd - padL - padR);
    const lanes = ["추웠다", "딱 좋았다", "더웠다"];
    const root = svg("svg", { viewBox: `0 0 ${Wd} ${Ht}`, class: "strip", role: "img", "aria-label": "여유 보온력별 평가 분포" });
    const [zl, zh] = comfortZone(model.delta);
    const [bl, bh] = comfortZone(0);
    if (zl !== null) root.append(svg("rect", { x: x(zl), y: top - 6, width: x(zh) - x(zl), height: lane * 3 + 12, class: "zone" }),
      svg("text", { x: (x(zl) + x(zh)) / 2, y: top - 12, "text-anchor": "middle", class: "zone-label" }, "내 '딱 좋은' 구간"));
    if (bl !== null) root.append(svg("rect", { x: x(bl), y: top - 6, width: x(bh) - x(bl), height: lane * 3 + 12, class: "zone-base" }));
    lanes.forEach((name, i) => {
      const cy = top + lane * i + lane / 2;
      root.append(svg("line", { x1: padL, x2: Wd - padR, y1: cy, y2: cy, class: "grid" }),
        svg("text", { x: padL - 8, y: cy + 4, "text-anchor": "end", class: "lane-label" }, name));
    });
    for (const t of [-0.6, -0.3, 0, 0.3, 0.6]) {
      root.append(svg("text", { x: x(t), y: Ht - bottom + 16, "text-anchor": "middle", class: "axis" }, t === 0 ? "0" : signedClo(t)));
    }
    root.append(svg("text", { x: padL, y: Ht - 4, class: "axis" }, "← 옷이 얇았음"),
      svg("text", { x: Wd - padR, y: Ht - 4, "text-anchor": "end", class: "axis" }, "옷이 두꺼웠음 →"),
      svg("text", { x: (padL + Wd - padR) / 2, y: Ht - 4, "text-anchor": "middle", class: "axis" }, "여유 보온력 (clo)"));
    rows.forEach((r, i) => {
      const li = lanes.indexOf(r.verdict);
      const jitter = ((i * 37) % 7 - 3) * 2.2;
      root.append(svg("circle", { cx: x(r.surplus), cy: top + lane * li + lane / 2 + jitter, r: 5, fill: VERDICT_COLORS[r.verdict], class: "dot" },
        svg("title", {}, `${r.date} ${r.slot} · ${r.verdict} · 체감 ${r.feels.toFixed(1)}℃ · 입은 옷 ${r.clo.toFixed(2)} − 필요 ${r.need.toFixed(2)} = ${signedClo(r.surplus)} clo${r.outerOn ? "" : " (겉옷 벗음)"}`)));
    });
    return h("figure", { class: "chart-fig" }, h("div", { class: "chart-wrap" }, root),
      h("figcaption", { class: "caption" }, "점 하나 = 기록 한 줄 (점에 마우스를 올리면 자세히). 초록 띠 = 지금 모델이 '딱 좋다'고 보는 구간, 점선 띠 = 학습 전 기본값. ",
        "'추웠다' 점이 띠 왼쪽에, '더웠다' 점이 오른쪽에 모일수록 모델이 기록을 잘 설명하는 거예요."));
  }

  // -------------------------------------------------------------------
  // ④ 모의실험 선 그래프
  // -------------------------------------------------------------------
  const SIM_COLORS = { new: "#2a78d6", old: "#eb6834", clo: "#1baf7a", base: "#eda100" };
  const SIM_SHORT = { new: "새 모델 + 겹쳐입기", old: "기존 방식", clo: "새 모델 학습만", base: "보정 없음" };
  const SIM_ORDER = ["new", "old", "clo", "base"];

  function simChart(result) {
    const Wd = 620, Ht = 260, padL = 44, padR = 132, top = 16, bottom = 32;
    const days = result.days;
    const x = (d) => padL + (d / Math.max(1, days - 1)) * (Wd - padL - padR);
    const y = (v) => top + (1 - v) * (Ht - top - bottom);
    const root = svg("svg", { viewBox: `0 0 ${Wd} ${Ht}`, class: "simchart", role: "img", "aria-label": "모의실험: 날짜별 적중률" });
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      root.append(svg("line", { x1: padL, x2: Wd - padR, y1: y(t), y2: y(t), class: "grid" }),
        svg("text", { x: padL - 6, y: y(t) + 4, "text-anchor": "end", class: "axis" }, `${t * 100}%`));
    }
    for (let d = 0; d < days; d += 5) root.append(svg("text", { x: x(d), y: Ht - 10, "text-anchor": "middle", class: "axis" }, `${d + 1}일`));
    const by = Object.fromEntries(result.methods.map((m) => [m.key, m]));
    const ends = [];
    for (const key of [...SIM_ORDER].reverse()) {
      const m = by[key];
      root.append(svg("polyline", { points: m.daily.map((v, d) => `${x(d)},${y(v)}`).join(" "), class: "sim-line", stroke: SIM_COLORS[key] }));
      const last = m.daily[m.daily.length - 1];
      root.append(svg("circle", { cx: x(days - 1), cy: y(last), r: 4, fill: SIM_COLORS[key], class: "end-dot" }));
      ends.push({ key, y: y(last), v: last });
    }
    // 오른쪽 끝 글자: 겹치지 않게 아래로 밀고, 선 끝과는 가는 선으로 이음
    ends.sort((a, b) => a.y - b.y);
    let prev = -Infinity;
    for (const e of ends) {
      const ly = Math.max(e.y, prev + 15);
      prev = ly;
      root.append(svg("line", { x1: x(days - 1) + 5, x2: x(days - 1) + 14, y1: e.y, y2: ly - 4, class: "leader" }),
        svg("text", { x: x(days - 1) + 16, y: ly, class: "end-label" }, `${SIM_SHORT[e.key]} ${pct(by[e.key].daily[days - 1])}`));
    }
    // 마우스를 올리면 그날 네 방법의 값
    const wrap = h("div", { class: "chart-wrap curve-wrap" }, root);
    const tip = h("div", { class: "curve-tip", hidden: true });
    const cross = svg("line", { y1: top, y2: Ht - bottom, class: "cross", visibility: "hidden" });
    root.append(cross, svg("rect", { x: padL, y: 0, width: Wd - padL - padR, height: Ht, fill: "transparent" }));
    wrap.append(tip);
    root.addEventListener("pointermove", (ev) => {
      const box = root.getBoundingClientRect();
      const sx = ((ev.clientX - box.left) / box.width) * Wd;
      const d = Math.max(0, Math.min(days - 1, Math.round(((sx - padL) / (Wd - padL - padR)) * (days - 1))));
      cross.setAttribute("x1", x(d)); cross.setAttribute("x2", x(d)); cross.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.style.left = `${(x(d) / Wd) * 100}%`;
      tip.replaceChildren(h("b", {}, `${d + 1}일째`), ...SIM_ORDER.map((k) => h("span", { class: "tip-row" },
        h("i", { style: { background: SIM_COLORS[k] } }), `${SIM_SHORT[k]} ${pct(by[k].daily[d])}`)));
    });
    root.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
    const legend = h("ul", { class: "legend" }, SIM_ORDER.map((k) => h("li", {}, h("i", { style: { background: SIM_COLORS[k] } }), by[k].label)));
    return h("figure", { class: "chart-fig" }, legend, wrap,
      h("figcaption", { class: "caption" }, "세로 = 그날 아침·점심·저녁 중 '딱 좋았다' 비율 (가상 사용자 평균)"));
  }

  const SCENARIOS = {
    nov: { label: "11월 날씨 (일교차 큼)", opts: {},
      text: "아침 체감 −2~8℃, 점심은 4~10℃ 더 따뜻하고 저녁은 1~6℃ 더 따뜻해요. 가상 사용자는 시간대마다 겉옷을 입은 쪽·벗은 쪽 중 덜 불편한 쪽을 골라요." },
    control: { label: "대조 조건 (일교차 없음 · 겉옷을 벗지 않음)", opts: { lunchRise: [0, 1], eveningRise: [0, 1], takeOffWhenHot: false },
      text: "하루 기온이 거의 같고, 가상 사용자가 겉옷을 하루 종일 입어요. 기존 방식이 가정한 상황이라, 기존 방식도 여기서는 잘 동작하는지 확인하는 용도예요." },
  };

  function simulationBlock() {
    const ui = app().ui;
    ui.simResults = ui.simResults || {};
    if (!SCENARIOS[ui.simScenario]) ui.simScenario = "nov";
    const sc = ui.simScenario;
    const area = h("div", {});
    const draw = () => {
      const r = ui.simResults[sc];
      if (!r) {
        area.replaceChildren(button("▶ 모의실험 실행 (1초 정도)", () => {
          area.replaceChildren(spinner("가상 사용자 100명의 30일을 계산하는 중..."));
          setTimeout(() => { ui.simResults[sc] = K().simulate({ people: 100, days: 30, seed: 2026, ...SCENARIOS[sc].opts }); draw(); }, 30);
        }, { kind: "primary" }));
        return;
      }
      const by = Object.fromEntries(r.methods.map((m) => [m.key, m]));
      // 결과를 말로 — 숫자에서 바로 만들어 실행 결과와 항상 같게
      const slots = K().MODEL_SLOTS;
      const gapSlot = slots.reduce((a, b) => (by.new.bySlot[b] - by.old.bySlot[b] > by.new.bySlot[a] - by.old.bySlot[a] ? b : a));
      const ranked = [...r.methods].sort((a, b) => b.lastWeek - a.lastWeek);
      const summary = `마지막 주 '딱 좋았다' 비율: ${ranked.map((m) => `${SIM_SHORT[m.key]} ${pct(m.lastWeek)}`).join(" · ")}. ` +
        `새 모델 + 겹쳐입기와 기존 방식의 차이가 가장 큰 시간대는 ${gapSlot} (${pct(by.new.bySlot[gapSlot])} vs ${pct(by.old.bySlot[gapSlot])})예요. ` +
        `학습 방법만 바꾼 경우(${pct(by.clo.lastWeek)})와 비교하면, 차이가 학습에서 오는지 겹쳐입기에서 오는지 나눠 볼 수 있어요.`;
      area.replaceChildren(simChart(r), h("p", { class: "sim-summary" }, summary),
        table(SIM_ORDER.map((k) => ({
          "방법": by[k].label, "첫 주": pct(by[k].firstWeek), "마지막 주": pct(by[k].lastWeek),
          "아침": pct(by[k].bySlot["아침"]), "점심": pct(by[k].bySlot["점심"]), "저녁": pct(by[k].bySlot["저녁"]),
        }))),
        caption(`가상 사용자 ${r.people}명 × ${r.days}일 · 같은 사람·같은 날씨·같은 변덕을 네 방법에 똑같이 줬어요 (씨앗 ${r.seed}, 다시 실행해도 같은 결과).`));
    };
    draw();
    return h("div", { class: "sim" },
      h("div", { class: "segmented" }, Object.entries(SCENARIOS).map(([k, v]) =>
        button(v.label, () => { ui.simScenario = k; app().refresh(); }, { kind: k === sc ? "primary" : "secondary", small: true }))),
      caption(SCENARIOS[sc].text), area);
  }

  // -------------------------------------------------------------------
  // 묶음
  // -------------------------------------------------------------------
  /** v4: 실제 착용 기록 검증 (core/validation.js) */
  function realCheckBlock(all, byId) {
    const Vd = WS.core.validation;
    const wardrobe = WS.services.prefs ? WS.services.prefs.usableItems(WS.services.wardrobe.items) : WS.services.wardrobe.items;
    const lodo = Vd.leaveOneDayOut(all, { itemsById: byId });
    const cf = Vd.counterfactual(all, wardrobe, { itemsById: byId });
    const items = Vd.itemReport(all, { itemsById: byId });
    const box = h("div", { class: "realcheck" },
      h("h3", {}, "내 기록으로 검증 — 하루 빼고 맞혀 보기"),
      caption("기록이 적을 때는 날짜순 검증에 쓸 수 있는 칸이 적어요. 그래서 **하루를 빼고 나머지 날로 배운 뒤 뺀 날을 맞혀 보기**를 날마다 반복해 모든 칸을 써요. " +
        "로그 손실은 '틀린 쪽에 높은 확률을 줄수록' 커지는 점수로, 작을수록 좋아요."),
      table(["base", "old", "new"].map((k) => ({
        "방법": { base: "기본 규칙 (보정 없음)", old: "기존 방식 (℃ 보정값)", new: "새 모델 (보온력 + 시간대)" }[k],
        "맞힌 칸": `${pct(lodo[k].acc)} (${lodo.n}칸)`, "실제 평가에 준 확률": pct(lodo[k].avgProb), "로그 손실": lodo[k].logLoss === null ? "-" : lodo[k].logLoss.toFixed(2),
      }))),
      caption(`${lodo.days}일 · ${lodo.n}칸. 세 가지 평가 중 하나를 고르는 문제라 아무렇게나 찍어도 33%쯤 맞아요. ` +
        (lodo.n < 30 ? "칸이 30개보다 적어 한두 칸 차이로 결과가 크게 바뀌어요 — 방향만 참고하세요." : "")),
      h("h3", {}, "그날 다시 골랐다면"),
      caption("하루를 빼고 배운 모델로 그날 날씨에 코디를 다시 골라, '추웠다' 칸엔 더 따뜻하게 · '더웠다' 칸엔 더 가볍게 · '딱 좋았다' 칸엔 비슷하게(±" + K().BAND + " clo) 골랐는지 봐요."),
      h("div", { class: "grid grid-4 metrics" },
        metric("방향이 맞은 칸", pct(cf.okRate)),
        metric("추웠다 → 더 따뜻하게", cf.cold.n ? `${pct(cf.cold.ok)} (${cf.cold.n}칸)` : "-"),
        metric("딱 좋았다 → 비슷하게", cf.good.n ? `${pct(cf.good.ok)} (${cf.good.n}칸)` : "-"),
        metric("더웠다 → 더 가볍게", cf.hot.n ? `${pct(cf.hot.ok)} (${cf.hot.n}칸)` : "-")),
      details("칸별로 보기", table(cf.rows.map((c) => ({
        "날짜": c.date, "시간대": c.slot, "체감": `${Math.round(c.feels)}℃`, "실제": c.verdict, "입은 옷": `${c.worn.toFixed(2)} clo`,
        "다시 고른 옷": `${c.picked.toFixed(2)} clo · ${K().outerWord({ outerState: c.state })}`, "방향": c.ok ? "✅" : "❌",
      })))));
    const flagged = items.filter((e) => e.flag);
    box.append(h("h3", {}, "옷별로 보기 — 이름표보다 덜(더) 따뜻한 옷"),
      caption("같은 역할의 다른 옷을 입은 칸과 비교해요. 내 체감 차이는 모든 옷에 똑같이 붙으니, 여유 보온력이 비슷한데 평가가 크게 다르면 그 옷 자체가 이름표(두께)와 다를 가능성이 있어요."));
    if (!flagged.length) box.append(caption(items.length ? "눈에 띄게 다른 옷은 없어요." : "같은 역할의 옷을 두 가지 이상 입은 기록이 쌓이면 비교해요."));
    for (const e of flagged) {
      const it = WS.services.wardrobe.items.find((x) => x.id === e.id);
      const order = WS.core.weather.THICKNESS_ORDER;
      const next = order[order.indexOf(e.thickness) + (e.flag === "덜 따뜻함" ? -1 : 1)];
      box.append(h("div", { class: "card" },
        rich(`**${e.type}(${e.thickness})** — ${e.flag} 쪽으로 보여요. 입은 ${e.n}칸 중 ${e.flag === "덜 따뜻함" ? `추웠다 ${pct(e.cold)} (다른 ${e.role}은 ${pct(e.coldOthers)})` : `더웠다 ${pct(e.hot)} (다른 ${e.role}은 ${pct(e.hotOthers)})`}, ` +
          `여유 보온력은 평균 ${e.surplus >= 0 ? "+" : ""}${e.surplus} clo (다른 ${e.role}은 ${e.surplusOthers >= 0 ? "+" : ""}${e.surplusOthers}).`, "p"),
        it ? WS.ui.views.itemImage(it, `${it.type} · ${it.thickness}`, "sm") : null,
        it && next ? (() => {
          // 한 번 누르면 확인 문구로 바뀌고, 한 번 더 눌러야 저장 (브라우저 확인창은 쓰지 않음)
          let armed = false;
          const b = button(`두께를 ${WS.core.insight.josa(next, "으로", "로")} 고치기`, async () => {
            if (!armed) { armed = true; b.textContent = `${it.thickness} → ${next} — 한 번 더 누르면 저장`; return; }
            it.thickness = next;
            await WS.services.wardrobe.save();
            WS.app.refresh();
          }, { small: true });
          return b;
        })() : null));
    }
    const same = items.filter((e) => e.sameAs);
    if (same.length) box.append(caption(`${same.map((e) => `${e.type}(${e.thickness})`).join(", ")}도 비슷하게 보이지만 늘 ${same[0].sameAs}와 함께 입어서 원인을 구별할 수 없어요.`));
    return box;
  }

  views.comfortModelSection = () => {
    const all = WS.services.reviews.reviews;
    const byId = itemsById();
    const rows = K().trainingRows(all, byId);
    const model = K().fitModel(all, { itemsById: byId, rows });
    const out = h("section", { class: "section model-sec" },
      h("h2", {}, "🧠 보온력 체감 모델"),
      caption("기록 한 줄 = 그 시각 체감온도 + 그때 **실제로 입은 옷의 보온력** + 평가. 이걸로 '나는 기본값보다 보온력이 얼마나 더(덜) 필요한지'를 아침·점심·저녁 따로 배워요."),
      h("div", { class: "grid grid-4 metrics" },
        metric("🗂️ 학습에 쓴 기록", `${rows.length}개`),
        metric("🌡️ 내 추가 보온력", model.ready ? `${signedClo(model.delta)} clo` : "학습 전"),
        metric("≈ 체감 차이", model.ready ? `${model.delta >= 0 ? "춥게" : "덥게"} ${Math.abs(K().cloToC(model.delta)).toFixed(1)}℃` : "-"),
        h("div", { class: "metric" }, h("div", { class: "metric-label" }, "🕘 시간대 추가분 (clo)"),
          h("div", { class: "metric-value metric-small" }, model.ready ? K().MODEL_SLOTS.map((k) => h("span", {}, `${k} ${signedClo(model.slot[k])}`)) : "-"))));
    if (all.length > rows.length) {
      out.append(caption(`전체 기록 ${all.length}개 중 ${all.length - rows.length}개는 빠졌어요 — 입은 옷(상의·하의)이나 그 시각 날씨가 없거나, 추천과 다르게 입었는데 무엇을 입었는지 모르는 기록이에요.`));
    }
    if (!model.ready) out.append(alert("info", `옷 정보·날씨가 있는 기록이 ${K().MIN_ROWS}개 쌓이면 학습을 시작해요. 그 전에는 기본값(모두 0)으로 추천해요.`));
    if (rows.length) out.append(stripChart(rows, model));

    // ③ 백테스트
    const bt = K().backtest(all, { itemsById: byId });
    out.append(h("h3", {}, "예측이 맞았나 — 시간 순서 백테스트"),
      caption("하루씩 앞으로 가면서 **그날 전 기록만으로** 학습하고, 그날 평가를 맞혀 봐요. 미래 기록을 보지 않으니 실제 사용과 같은 조건이에요."));
    if (!bt.n) out.append(caption(`아직 예측할 기록이 없어요. 다른 날 기록이 ${K().MIN_ROWS}개 넘게 쌓인 다음 날부터 계산돼요.`));
    else {
      out.append(table([
        { "방법": "기본 규칙 (보정 없음)", "예측한 기록": bt.base.n, "맞힌 비율": pct(bt.base.acc), "실제 평가에 준 확률(평균)": pct(bt.base.avgProb) },
        { "방법": "기존 방식 (℃ 보정값)", "예측한 기록": bt.old.n, "맞힌 비율": pct(bt.old.acc), "실제 평가에 준 확률(평균)": pct(bt.old.avgProb) },
        { "방법": "새 모델 (보온력 + 시간대)", "예측한 기록": bt.new.n, "맞힌 비율": pct(bt.new.acc), "실제 평가에 준 확률(평균)": pct(bt.new.avgProb) },
      ]),
      caption("'실제 평가에 준 확률'은 모델이 실제로 나온 평가를 얼마나 그럴듯하게 봤는지예요. 높을수록 잘 예측한 거예요." +
        (bt.n < 30 ? ` 예측한 기록이 ${bt.n}개라 아직 참고용이에요 (30개 이상부터 비교가 의미 있어요).` : "")),
      details(`기록별 예측 보기 (최근 ${Math.min(15, bt.detail.length)}개)`, table(bt.detail.slice(-15).reverse().map((d) => ({
        "날짜": d.date, "시간대": d.slot, "실제": d.verdict, "체감": `${d.feels.toFixed(1)}℃`, "입은 옷": `${d.clo.toFixed(2)} clo`,
        "기본 규칙": d.base, "기존 방식": d.old, "새 모델": d.new, "새 모델이 준 확률": pct(d.probNew),
      })))));
    }

    // ③-2 내 기록으로 더 보기 (v4) — 하루 빼고 검증 · 그날 다시 골랐다면 · 옷별로 보기
    if (rows.length >= K().MIN_ROWS + 1) out.append(realCheckBlock(all, byId));

    // ④ 모의실험
    out.append(h("h3", {}, "모의실험 — 체감이 제각각인 가상 사용자 100명 × 30일"),
      caption("실제 기록은 아직 적으니, 사람마다 '진짜 체감'을 정해 둔 가상 사용자로 네 방법을 비교해요. 결과는 가정에 따라 달라지므로 실제 기록의 백테스트와 함께 봐야 해요."),
      simulationBlock());

    out.append(details("🧮 모델 식 자세히", [h("ul", { class: "list" },
      rich("여유 보온력 **u = 입은 옷 clo − 필요 clo − 내 추가분 − 시간대 추가분**", "li"),
      rich(`P(추웠다) = σ(−(u + ${K().BAND}) / ${K().SCALE}),  P(더웠다) = σ((u − ${K().BAND}) / ${K().SCALE}),  P(딱 좋았다) = 나머지 — 순서형 로지스틱 모델`, "li"),
      rich(`학습: 기록 전체의 로그 확률 + 처음 믿음(내 추가분 0 ± ${K().PRIOR_SD}, 시간대 0 ± ${K().SLOT_PRIOR_SD} clo)을 가장 크게 하는 값을 뉴턴법으로 찾음 (최대 사후 확률). 기록이 적을 땐 0 근처에 머물고, 쌓일수록 기록 쪽으로 움직여요.`, "li"),
      rich("겉옷을 벗고 '추웠다'와 입고 '추웠다'는 다른 뜻이라, 평가할 때 겉옷을 입고 있었는지도 함께 기록해요.", "li"))]));
    return out;
  };
})();

/* =====================================================================
 * ui/split_view.js — 🧍 전신 사진 한 장으로 여러 벌 등록 ('👕 내 옷장 관리' 탭 안)
 *
 *   거울 셀카·전신 사진을 넣으면 위에서부터 '상의(겉옷) / 하의 / 신발' 세 칸으로 나눌 선을 보여 줍니다.
 *   선을 끌어 맞추고 [나눠서 등록]을 누르면 칸마다 잘라 낸 사진을 CLIP 이 그 칸에 맞는 종류 안에서만 분류해 옷장에 넣습니다.
 *     상의 칸 → 상의·겉옷·원피스 종류 중에서 / 하의 칸 → 하의 종류 중에서 / 신발 칸 → 신발 종류 중에서
 *   원본 사진은 저장하지 않고, 잘라 낸 사진만 저장합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, caption, alert, button, checkbox, progress, toast, errText } = WS.ui;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;

  const typesOf = (...cats) => Object.keys(C.CLOTHING_TYPES).filter((t) => cats.includes(C.TYPE_TO_CATEGORY[t]));
  const PARTS = [
    { key: "top", name: "상의·겉옷", icon: "🧥", types: typesOf("상의", "겉옷", "원피스") },
    { key: "bottom", name: "하의", icon: "👖", types: typesOf("하의") },
    { key: "shoes", name: "신발", icon: "👟", types: typesOf("신발") },
  ];

  /** 0~1 비율의 칸 → 잘라 낸 JPEG 파일 */
  async function cropToFile(bitmap, y0, y1, side, name) {
    const sx = Math.round(bitmap.width * side), sw = Math.round(bitmap.width * (1 - 2 * side));
    const sy = Math.round(bitmap.height * y0), sh = Math.max(8, Math.round(bitmap.height * (y1 - y0)));
    const c = document.createElement("canvas");
    c.width = sw; c.height = sh;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
    const blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("자르기 실패"))), "image/jpeg", 0.9));
    return new File([blob], name, { type: "image/jpeg" });
  }

  WS.ui.splitSection = () => {
    const ui = app().ui;
    const st = (ui.split = ui.split || { lines: [0.1, 0.52, 0.86], side: 0.12, use: { top: true, bottom: true, shoes: true } });
    const box = h("section", { class: "section split" },
      h("h3", {}, "🧍 전신 사진 한 장으로 여러 벌 등록"),
      caption("거울 셀카나 전신 사진을 넣고 선 3개를 끌어 **머리 아래 / 상의와 하의 사이 / 하의와 신발 사이**에 맞추세요. " +
        "칸마다 잘라서 그 칸에 맞는 종류 안에서만 자동 분류해 옷장에 넣어요. (원본 사진은 저장하지 않아요)"));
    const stage = h("div", { class: "split-stage" });
    const previews = h("div", { class: "split-previews" });
    const report = h("div", {});
    const bar = progress();
    const input = h("input", { type: "file", accept: "image/*", class: "visually-hidden", onchange: (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) load(f); } });
    const pick = h("label", { class: "btn btn-secondary" }, input, "📷 전신 사진 고르기");
    const runBtn = button("✂️ 나눠서 등록", () => run(), { kind: "primary", disabled: !st.file });
    const sideRange = h("input", { type: "range", min: "0", max: "0.3", step: "0.01", value: String(st.side), oninput: (e) => { st.side = Number(e.target.value); draw(); } });

    let bitmap = null, img = null;
    async function load(file) {
      st.file = file;
      try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { toast(`사진을 열지 못했어요: ${errText(e)}`); return; }
      if (st.url) URL.revokeObjectURL(st.url);
      st.url = URL.createObjectURL(file);
      runBtn.disabled = false;
      build();
    }

    function build() {
      stage.replaceChildren();
      if (!st.url) { stage.append(h("div", { class: "split-empty" }, "사진을 고르면 여기에 나눌 선이 나와요")); previews.replaceChildren(); return; }
      img = h("img", { src: st.url, alt: "전신 사진", draggable: "false" });
      const frame = h("div", { class: "split-frame" }, img);
      const shades = [h("div", { class: "split-shade" }), h("div", { class: "split-side left" }), h("div", { class: "split-side right" })];
      frame.append(...shades);
      const labels = PARTS.map((p) => h("span", { class: "split-label" }, `${p.icon} ${p.name}`));
      frame.append(...labels);
      const handles = st.lines.map((v, i) => {
        const hd = h("div", { class: "split-line", role: "slider", tabindex: "0", "aria-label": ["머리 아래", "상의·하의 경계", "하의·신발 경계"][i], "aria-valuemin": "0", "aria-valuemax": "100" }, h("span", {}, "⇕"));
        const move = (clientY) => {
          const r = frame.getBoundingClientRect();
          let y = (clientY - r.top) / r.height;
          const lo = i === 0 ? 0 : st.lines[i - 1] + 0.04, hi = i === 2 ? 1 : st.lines[i + 1] - 0.04;
          st.lines[i] = Math.max(lo, Math.min(hi, y));
          draw();
        };
        hd.addEventListener("pointerdown", (e) => {
          e.preventDefault(); hd.setPointerCapture(e.pointerId);
          const mv = (ev) => move(ev.clientY);
          const up = () => { hd.removeEventListener("pointermove", mv); hd.removeEventListener("pointerup", up); hd.removeEventListener("pointercancel", up); drawPreviews(); };
          hd.addEventListener("pointermove", mv); hd.addEventListener("pointerup", up); hd.addEventListener("pointercancel", up);
        });
        hd.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const lo = i === 0 ? 0 : st.lines[i - 1] + 0.04, hi = i === 2 ? 1 : st.lines[i + 1] - 0.04;
          st.lines[i] = Math.max(lo, Math.min(hi, st.lines[i] + (e.key === "ArrowUp" ? -0.01 : 0.01)));
          draw(); drawPreviews();
        });
        return hd;
      });
      frame.append(...handles);
      stage.append(frame);
      draw = () => {
        const [a, b, c] = st.lines;
        shades[0].style.height = `${a * 100}%`;
        shades[1].style.width = shades[2].style.width = `${st.side * 100}%`;
        handles.forEach((hd, i) => { hd.style.top = `${st.lines[i] * 100}%`; hd.setAttribute("aria-valuenow", String(Math.round(st.lines[i] * 100))); });
        const spans = [[a, b], [b, c], [c, 1]];
        labels.forEach((l, i) => { l.style.top = `${((spans[i][0] + spans[i][1]) / 2) * 100}%`; l.classList.toggle("off", !st.use[PARTS[i].key]); });
      };
      draw();
      drawPreviews();
    }
    let draw = () => {};

    let previewTimer = null;
    function drawPreviews() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(async () => {
        if (!bitmap) return;
        const [a, b, c] = st.lines;
        const spans = [[a, b], [b, c], [c, 1]];
        const nodes = [];
        for (let i = 0; i < PARTS.length; i++) {
          const p = PARTS[i];
          const f = await cropToFile(bitmap, spans[i][0], spans[i][1], st.side, `${p.key}.jpg`);
          nodes.push(h("figure", { class: `split-prev${st.use[p.key] ? "" : " off"}` }, h("img", { src: URL.createObjectURL(f), alt: p.name }),
            h("figcaption", {}, checkbox(`${p.icon} ${p.name}`, st.use[p.key], (v) => { st.use[p.key] = v; draw(); drawPreviews(); }))));
        }
        previews.replaceChildren(...nodes);
      }, 120);
    }

    async function run() {
      if (!bitmap) return;
      const chosen = PARTS.map((p, i) => ({ p, i })).filter(({ p }) => st.use[p.key]);
      if (!chosen.length) { toast("등록할 칸을 하나 이상 고르세요."); return; }
      runBtn.disabled = true;
      report.replaceChildren(bar);
      bar.set(0, "사진을 자르는 중…");
      const [a, b, c] = st.lines;
      const spans = [[a, b], [b, c], [c, 1]];
      const stamp = WS.services.images.localIsoSeconds().replace(/[-:T]/g, "");
      const files = [], allowed = {};
      for (const { p, i } of chosen) {
        const name = `전신_${p.name.replace("·", "")}_${stamp}.jpg`;
        files.push(await cropToFile(bitmap, spans[i][0], spans[i][1], st.side, name));
        allowed[name] = p.types;
      }
      try {
        const r = await store().registerUploads(files, {
          mode: "auto", clipDevice: app().settings.clip_device, allowedTypesFor: (f) => allowed[f.name] || null,
          extra: { purchase_note: `전신 사진에서 나눔 (${st.file ? st.file.name : ""})`.slice(0, 60) },
          onProgress: (ratio, text) => bar.set(ratio, text),
        });
        const ok = r.results.filter(([s]) => s === "ok").map(([, , it]) => it);
        ui.lastReport = h("div", {},
          alert(ok.length ? "success" : "warn", `✂️ 전신 사진에서 ${ok.length}벌 등록 (${r.failed ? `실패 ${r.failed} · ` : ""}${r.skipped ? `중복 ${r.skipped} · ` : ""}현재 옷장 ${store().items.length}벌)`),
          ok.map((it) => alert("info", `${C.ROLE_ICONS[it.category] || ""} ${it.type} / ${it.thickness} (종류 신뢰도 ${Math.round((it.type_score || 0) * 100)}%)`)),
          r.results.filter(([s]) => s === "fail").map(([, n, e]) => alert("error", `${n}: ${e}`)),
          caption("겉옷 안에 입은 상의는 사진에 잘 안 보여서 따로 등록해야 해요. 아래 목록에서 종류·두께를 고칠 수 있어요."));
        st.file = null; st.url = null; bitmap = null;
        app().refresh();
      } catch (e) {
        report.replaceChildren(alert("error", `등록 실패: ${errText(e)}`));
        runBtn.disabled = false;
      }
    }

    // 다시 그릴 때(탭 이동 후) 고른 사진 이어서 보여 주기
    if (st.file && !bitmap) load(st.file); else build();
    box.append(h("div", { class: "row" }, pick, h("label", { class: "field-inline" }, "양옆 자르기 ", sideRange)), stage, previews, runBtn, report);
    return box;
  };
})();

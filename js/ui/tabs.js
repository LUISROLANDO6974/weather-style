/* =====================================================================
 * ui/tabs.js — 탭 3개 ('🌤️ 오늘 코디'는 ui/today_view.js, '📝 착용 기록'은 ui/review_view.js,
 *              '💬 스타일리스트'는 ui/chat_view.js, '🪞 스타일 진단'은 ui/style_view.js)
 *   📆 예보와 다음 주 코디 (tab_forecast.py)
 *   👕 내 옷장 관리 (tab_wardrobe.py) / 🧠 AI 스타일리스트 (tab_ai.py)
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const { h, caption, alert, details, metric, button, select, checkbox, progress, table, tabs, spinner, fmt, toast, errText } = WS.ui;
  const views = WS.ui.views;
  const W = () => WS.core.weather;
  const app = () => WS.app;
  const store = () => WS.services.wardrobe;
  const T = (WS.ui.tabs = {});
  /** 화면 내용 바꾸기 (배열 안의 배열도 펼쳐서 넣음) */
  const render = (root, ...children) => { root.replaceChildren(); WS.ui.append(root, children); };

  // 🌤️ 오늘 코디 → ui/today_view.js (보온력 모델 · 코디 보드 · 오늘 하루 계획)

  /** 착용 기록으로 배운 '내 체감 보정값'(℃). 설정에서 끄면 0 — 기존 '두께 구간' 방식용 */
  const personalOffset = () => WS.services.reviews.currentOffset(app().settings);
  const signed = (v) => `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}℃`;

  // ===================================================================
  // 📆 예보와 다음 주 코디 — 같은 응답을 두 구간(오늘~+3일 / +4~+10일)으로 나눠 보여줌
  // ===================================================================
  function forecastOutfitsByOccasion(days, wardrobe, sectionKey) {
    const keys = Object.keys(C.OCCASIONS);
    const s = app().settings;
    const useClo = s.rec_method !== "band";
    const K = WS.core.comfort;
    const offset = useClo ? 0 : personalOffset();   // 기존 방식: 예보 코디에도 같은 ℃ 보정값
    const model = useClo ? WS.services.reviews.comfortModel(s, Object.fromEntries(store().items.map((it) => [it.id, it]))) : null;
    const pct = (v) => `${Math.round(v * 100)}%`;
    return tabs(keys.map((k) => `${C.OCCASIONS[k].emoji} ${k}`), (i) => {
      const occ = keys[i];
      const used = {};   // 같은 탭 안에서는 날마다 다른 옷이 나오도록 돌려입기
      return h("div", {},
        caption(`${C.OCCASIONS[occ].emoji} **${occ}** — ${C.OCCASIONS[occ].desc} · 날마다 겹치지 않게 돌려입기로 골랐어요.` +
          (useClo ? " · 보온력 모델: 아침 ≈ 최저기온, 점심 ≈ 최고기온으로 보고 겉옷을 입고 벗는 계획까지 맞췄어요." : "") +
          (offset ? ` · 🎯 내 체감 보정 ${signed(offset)} 적용` : "")),
        days.map((day, d) => {
          let picked, temp = WS.core.feedback.effectiveTemp(day.avgTemp, offset), planLine = null;
          if (useClo) {
            const po = WS.services.prefs.pickOptions();
            picked = K.pickComfortOutfit(wardrobe, { slots: K.slotsFromDaily(day.tMin, day.tMax), model, occasion: occ, usedCounts: used, bonus: po.bonus, avoidCombos: po.avoidCombos });
            const p = picked.plan;
            planLine = caption(p.map((x) => `${x.key} ${x.feels.toFixed(0)}℃ ${picked.outfit["겉옷"] ? K.outerWord(x) : ""}`).join(" · ") +
              ` · 하루 평균 '딱 좋을' 확률 ${pct(picked.comfort)}`);
          } else picked = WS.core.outfit.pickOneOutfit(wardrobe, temp, occ, used);
          const { outfit, needOuter, dress } = picked;
          WS.core.outfit.markAsUsed(used, outfit, dress);
          return details(day.title, [day.note ? caption(day.note) : null, planLine,
            views.oneOutfit(outfit, needOuter, dress, temp, day.rainProb, 0, { compact: true, showDress: occ === "데이트" || occ === "출근" })], d === 0);
        }));
    }, app().ui, `forecastOcc_${sectionKey}`);
  }

  T.forecast = async (root) => {
    const s = app().settings, client = app().weather;
    const info = W().getRegionInfo(s.sido, s.sigungu);
    const sections = [
      { key: "near", name: "가까운 날 예보", header: "📅 가까운 날 예보 (오늘 ~ +3일)", outfitHeader: "📋 가까운 날 일별 코디", first: 0, last: 3 },
      { key: "next", name: "다음 주 예보", header: "📆 다음 주 예보 (+4 ~ +10일)", outfitHeader: "📋 다음 주 일별 코디", first: 4, last: 10 },
    ];
    render(root, spinner("예보 조회 중..."));
    const out = [];
    for (const sec of sections) {
      out.push(h("h3", {}, sec.header));
      let rows;
      try {
        rows = await client.getDailyForecast(info.lat, info.lon, sec.first, sec.last);
      } catch (e) {
        out.push(alert("warn", `${sec.name} 실패: ${errText(e)}`), button("🔄 다시 불러오기", () => app().refresh()));
        continue;
      }
      if (!rows.length) { out.push(h("p", {}, `${sec.name} 데이터가 없습니다.`)); continue; }
      out.push(caption(`데이터 조회 시각: ${rows.fetchedAt || "-"} · 출처: Open-Meteo`), table(rows));
      out.push(h("h3", {}, sec.outfitHeader));
      const days = W().buildForecastDays(rows, new Date().getMonth() + 1);
      const wardrobe = WS.services.prefs.usableItems(store().items);   // 🚫 안 입는 옷은 빼고
      out.push(wardrobe.length ? forecastOutfitsByOccasion(days, wardrobe, sec.key)
        : h("div", {}, days.map((d) => details(d.title, views.textRecommendationCompact(d.avgTemp, d.rainProb)))));
    }
    render(root, ...out);
  };

  // ===================================================================
  // 👕 내 옷장 관리
  // ===================================================================
  const TYPE_KEYS = Object.keys(C.CLOTHING_TYPES);
  const THICK_KEYS = Object.keys(C.CLOTHING_THICKNESS);

  function clipStatusBox() {
    const clip = WS.services.clip, st = clip.state, pref = app().settings.clip_device;
    const bar = progress();
    const box = h("div", { class: "card clip-status" });
    const draw = () => {
      const device = st.device === "webgpu" ? "그래픽카드(WebGPU)" : st.device === "wasm" ? "CPU(WebAssembly)" : "-";
      const statusText = { idle: "아직 불러오지 않음 (첫 분류 때 자동으로 받습니다)", loading: "불러오는 중", ready: `준비 완료 · ${device}`, error: "불러오기 실패" }[st.status];
      bar.set(st.progress, st.progressText);
      WS.ui.setChildren(box,
        h("strong", {}, "🤖 CLIP 자동 분류 (이 브라우저 안에서 실행)"),
        caption(`상태: ${statusText}`),
        st.status === "loading" ? bar : null,
        st.note ? caption(`ℹ️ ${st.note}`) : null,
        st.status === "error" ? alert("error", `CLIP 모델을 불러오지 못했습니다: ${st.error} — 인터넷 연결을 확인하거나, 수동 등록을 쓰세요.`) : null,
        st.status === "idle" || st.status === "error" ? h("div", { class: "row" },
          button("⬇️ AI 모델 미리 받기", () => clip.ensureLoaded(pref).catch(() => {})),
          caption(`처음 한 번만 인터넷에서 받습니다 (그래픽카드 ${clip.SIZE_HINT.webgpu} / CPU ${clip.SIZE_HINT.wasm}). 이후엔 이 브라우저에 저장돼 바로 불러옵니다.`)) : null,
        caption("옷 사진은 이 PC 밖으로 전송되지 않습니다."));
    };
    draw();
    const off = clip.onChange(() => { if (!box.isConnected) { off(); return; } draw(); });
    return box;
  }

  // 붙여넣기(Ctrl+V)로 사진 넣기 — 쇼핑몰에서 사진을 우클릭 → '이미지 복사' 한 뒤 옷장 탭에서 Ctrl+V
  let pasteTarget = null;                       // { el, add } — 지금 화면에 있는 업로드 칸
  document.addEventListener("paste", (e) => {
    if (!pasteTarget || !pasteTarget.el.isConnected) return;
    const imgs = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return;                   // 글자를 붙여넣을 때는 그대로 둠
    e.preventDefault();
    pasteTarget.add(imgs.map((f, i) => new File([f], `붙여넣은사진_${WS.services.images.localIsoSeconds().replace(/[-:T]/g, "")}_${i + 1}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })));
  });

  /** 다른 사이트에서 끌어온 사진 주소 → 파일 (사이트가 막아 두면 null) */
  async function fileFromUrl(url) {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      if (!res.ok || !/^image\//.test(blob.type)) return null;
      const name = (decodeURIComponent(new URL(url).pathname.split("/").pop() || "") || "web_image").replace(/[?#].*$/, "");
      return new File([blob], /\.(jpe?g|png|webp|avif)$/i.test(name) ? name : `${name}.${blob.type.split("/")[1]}`, { type: blob.type });
    } catch (e) {
      return null;
    }
  }

  function uploadSection() {
    const ui = app().ui, s = app().settings, drive = WS.services.drive;
    if (ui.autoClassify === undefined) ui.autoClassify = true;
    ui.manualType = ui.manualType || TYPE_KEYS[0];
    ui.manualThickness = ui.manualThickness || "중간";
    let files = [];
    const fileInfo = caption("선택한 사진이 없습니다.");
    const thumbs = h("div", { class: "thumbs" });
    const input = h("input", { type: "file", accept: "image/*", multiple: true, class: "visually-hidden",
      onchange: (e) => { addFiles([...e.target.files]); e.target.value = ""; } });
    const drop = h("label", { class: "dropzone" }, input,
      h("div", {}, "📷 여기를 눌러 사진을 고르거나, 사진을 끌어다 놓으세요"),
      caption("쇼핑몰(무신사 등) 상품 사진은 **우클릭 → '이미지 복사'** 한 뒤 이 화면에서 **Ctrl+V** 하면 바로 들어와요 · 여러 장 가능"));
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drag"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
    drop.addEventListener("drop", async (e) => {
      e.preventDefault(); drop.classList.remove("drag");
      const imgs = [...e.dataTransfer.files].filter((f) => /^image\//.test(f.type));
      if (imgs.length) { addFiles(imgs); return; }
      const url = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").split(/\s+/)[0];
      if (!/^https?:\/\//.test(url)) return;
      const f = await fileFromUrl(url);
      if (f) addFiles([f]);
      else toast("이 사이트는 사진을 끌어오지 못하게 막아 두었어요. 사진을 우클릭 → '이미지 복사' 후 Ctrl+V 해 주세요.");
    });
    pasteTarget = { el: drop, add: (list) => addFiles(list) };

    const note = h("input", { type: "text", maxlength: 60, value: ui.purchaseNote || "", placeholder: "구매처·상품명 (선택) 예: 무신사 · 울 크루넥 니트",
      oninput: (e) => { ui.purchaseNote = e.target.value; } });
    const toDriveNow = drive.wantsAutoUpload(s);
    const driveSt = drive.status(s);
    const driveHint = toDriveNow ? caption(`☁️ 저장하면 구글 드라이브(${drive.account.email || drive.account.name})에도 자동으로 올라갑니다.`)
      : driveSt === "signed-in" ? caption("☁️ 드라이브 자동 저장이 꺼져 있어요 (왼쪽 설정에서 켤 수 있어요).")
        : driveSt === "ready" ? caption("☁️ 왼쪽 설정에서 **구글 로그인**하면 저장할 때 구글 드라이브에도 보관돼요.") : null;
    const runBtn = button(toDriveNow ? "💾 사진 저장하기 (옷장 + ☁️ 드라이브)" : "💾 사진 저장하기", () => run(), { kind: "primary", disabled: true });
    const clearBtn = button("선택 비우기", () => setFiles([]), { small: true, disabled: true });
    const bar = progress();
    const report = h("div", {});
    function setFiles(list) {
      files = list;
      fileInfo.textContent = files.length ? `선택한 사진 ${files.length}장: ${files.map((f) => f.name).join(", ")}` : "선택한 사진이 없습니다.";
      thumbs.replaceChildren(...files.map((f) => h("img", { src: URL.createObjectURL(f), alt: f.name, title: f.name })));
      runBtn.disabled = !files.length;
      clearBtn.disabled = !files.length;
    }
    function addFiles(list) { setFiles([...files, ...list]); }

    const manual = h("div", { class: "grid grid-2" });
    const drawManual = () => {
      const shoe = W().isShoeType(ui.manualType);
      manual.replaceChildren(
        select(TYPE_KEYS, ui.manualType, (v) => { ui.manualType = v; drawManual(); }, { label: "수동 옷 종류" }),
        select(THICK_KEYS, ui.manualThickness, (v) => { ui.manualThickness = v; }, { label: shoe ? "신발 계절감" : "수동 옷 두께", format: (k) => W().thicknessOptionText(k, shoe) }));
      manual.style.display = ui.autoClassify ? "none" : "";
    };
    drawManual();

    async function run() {
      // 드라이브에도 올릴 때는 클릭 직후(첫 줄)에 로그인 토큰부터 확인 — 만료됐으면 구글 창이 잠깐 뜸
      const toDrive = drive.wantsAutoUpload(app().settings);
      const tokenP = toDrive ? drive.ensureToken(app().settings).then(() => null, (e) => e) : Promise.resolve(null);
      runBtn.disabled = true;
      bar.set(0, "분석을 시작합니다...");
      report.replaceChildren(bar);
      const memo = (ui.purchaseNote || "").trim();
      // 처음 저장할 때는 AI 모델을 받느라 시간이 걸림 → 진행 막대에 보여 줌 (미리 받기 버튼을 몰라도 되게)
      const clip = WS.services.clip;
      const offClip = ui.autoClassify && clip.state.status !== "ready" ? clip.onChange(() => {
        if (clip.state.status === "loading") bar.set(clip.state.progress || 0, `🤖 처음 한 번만 AI 모델을 받는 중이에요 (1~2분)… ${clip.state.progressText || ""}`);
      }) : null;
      const r = await store().registerUploads(files, {
        mode: ui.autoClassify ? "auto" : "manual", manualType: ui.manualType, manualThickness: ui.manualThickness,
        clipDevice: app().settings.clip_device, onProgress: (ratio, text) => bar.set(ratio, text),
        extra: memo ? { purchase_note: memo } : null,
      });
      if (offClip) offClip();
      let driveReport = null;
      const added = r.results.filter(([status]) => status === "ok").map(([, , item]) => item);
      if (toDrive && added.length) {
        const tokenErr = await tokenP;
        if (tokenErr) driveReport = alert("warn", `옷장에는 저장했지만 구글 드라이브에는 올리지 못했어요: ${errText(tokenErr)} — 아래 '☁️ 구글 드라이브 보관함'에서 다시 올릴 수 있어요.`);
        else driveReport = views.driveUploadSummary(await WS.ui.driveUpload(added, bar));
      }
      if (r.added) ui.purchaseNote = "";
      const summary = [r.added && `✅ 추가 ${r.added}개`, r.skipped && `🔁 중복 ${r.skipped}개`, r.failed && `❌ 실패 ${r.failed}개`].filter(Boolean).join(" / ");
      ui.lastReport = h("div", {},
        alert("success", `${summary} (현재 옷장 총 ${store().items.length}개)`),
        driveReport,
        r.results.map(([status, name, payload]) => status === "ok"
          ? alert("info", `📷 **${name}** → ${payload.type} / ${payload.thickness}  (종류 신뢰도 ${Math.round((payload.type_score || 0) * 100)}%, 두께 신뢰도 ${Math.round((payload.thickness_score || 0) * 100)}%)`)
          : status === "dup" ? caption(`🔁 ${name}: 이미 등록된 이미지라 건너뛰었어요.`)
            : alert("error", `❌ ${name} 처리 실패: ${payload}`)),
        caption("⬇️ 아래 '등록된 옷' 목록에서 종류·두께를 직접 수정할 수 있어요."));
      app().refresh();
    }

    // v4.9: 사진 넣는 상자와 저장 버튼만 먼저. AI 모델·직접 고르기는 '분류 옵션'에 접어 둠
    return h("section", { class: "section" },
      h("h3", {}, "📸 옷 넣기"),
      caption("사진을 넣고 저장하면 AI가 종류·두께·색을 알아서 채워요. 틀리면 아래 옷을 눌러 고치면 돼요."),
      drop, thumbs, h("div", { class: "row" }, fileInfo, clearBtn), note, driveHint, runBtn, report, ui.lastReport || null,
      h("details", { class: "details", open: !ui.autoClassify }, h("summary", {}, "⚙️ 분류 옵션 (AI 모델 · 직접 고르기)"),
        h("div", { class: "details-body" },
          clipStatusBox(),
          checkbox("AI(CLIP) 자동 옷 분류 사용", ui.autoClassify, (v) => { ui.autoClassify = v; drawManual(); }, { help: "끄면 옷 종류·두께를 직접 골라 등록합니다." }),
          manual)));
  }

  function backupSection() {
    const s = store();
    const importInput = h("input", { type: "file", accept: "application/json,.json", class: "visually-hidden", onchange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const r = await s.importBackup(f);
        toast(`불러오기 완료: 추가 ${r.added}벌, 건너뜀 ${r.skipped}벌`);
      } catch (err) { toast(`불러오기 실패: ${errText(err)}`); }
      app().refresh();
    } });
    return details("💾 옷장 백업 (다른 브라우저·PC로 옮길 때)", [
      caption(s.mode === "folder"
        ? "폴더 모드에서는 옷장이 폴더에 바로 저장되므로 백업 없이 폴더째 옮기면 됩니다. 필요하면 파일 하나로 내보낼 수도 있어요."
        : "브라우저 저장 모드는 이 PC의 이 브라우저에만 저장됩니다. 다른 PC에서 쓰려면 백업 파일을 USB에 담아 가서 불러오세요."),
      h("div", { class: "row" },
        button("⬇️ 백업 파일로 내보내기", async () => {
          const blob = await s.exportBackup();
          WS.services.images.downloadBlob(blob, `wardrobe_backup_${WS.services.images.localIsoSeconds().slice(0, 10)}.json`);
        }, { disabled: !s.items.length }),
        h("label", { class: "btn btn-secondary" }, importInput, "📂 백업 파일 불러오기")),
    ]);
  }

  /** 색 직접 고치기 (v4.9) — 고친 색은 '🎨 색 다시 잡기'에서도 그대로 둡니다 */
  const COLOR_KEYS = ["black", "gray", "white", "navy", "blue", "light blue", "beige", "brown", "khaki", "olive", "green", "red", "pink", "orange", "yellow", "purple"];
  function colorSelect(item) {
    const cur = WS.core.shopping.colorKey(item);
    return select(COLOR_KEYS, COLOR_KEYS.includes(cur) ? cur : "gray", async (v) => {
      item.color = C.SWATCH_HEX[C.COLOR_NAME_KO[v]] || item.color;
      item.color_manual = true;
      try { await store().save(); toast(`색을 ${C.COLOR_NAME_KO[v]}(으)로 고쳤어요 ✅`); } catch (e) { toast(`저장 실패: ${errText(e)}`); }
      app().refresh();
    }, { label: `색${item.color_manual ? " (직접 고침)" : ""}`, format: (k) => C.COLOR_NAME_KO[k] });
  }

  /** 🎨 옷장 전체 색 다시 잡기 버튼 */
  function recolorBar() {
    const bar = progress();
    const out = h("div", {});
    const btn = button("🎨 사진에서 색 다시 잡기", async () => {
      btn.disabled = true;
      out.replaceChildren(bar);
      try {
        const r = await store().recolorAll((ratio, text) => bar.set(ratio, text));
        toast(`🎨 색 이름이 바뀐 옷 ${r.changed}벌 · 그대로 ${r.same}벌${r.kept ? ` · 직접 고친 옷 ${r.kept}벌은 그대로` : ""}`);
      } catch (e) { toast(`색 다시 잡기 실패: ${errText(e)}`); }
      app().refresh();
    }, { small: true });
    return h("div", { class: "row" }, btn, caption("색이 이상하게 잡혔으면 눌러 보세요. 틀린 옷은 눌러서 '색'을 직접 고르면 돼요."), out);
  }

  function itemCard(item) {
    const shoe = W().isShoeType(item.type);
    const onEdit = async (field, value) => {
      item[field] = value;
      if (field === "type") item.category = W().categoryOf(value);
      try { await store().save(); toast("수정사항이 저장되었습니다 ✅"); } catch (e) { toast(`저장 실패: ${errText(e)}`); }
      app().refresh();
    };
    const del = h("div", {});
    const vlm = item.vlm;
    const pct = (v) => `${Math.round((v || 0) * 100)}%`;
    return h("div", { class: "card item-card" },
      views.itemImage(item, item.filename || item.id, "md"),
      select(TYPE_KEYS, TYPE_KEYS.includes(item.type) ? item.type : TYPE_KEYS[0], (v) => onEdit("type", v), { label: "종류" }),
      select(THICK_KEYS, THICK_KEYS.includes(item.thickness) ? item.thickness : "중간", (v) => onEdit("thickness", v),
        { label: shoe ? "계절감" : "두께", format: (k) => W().thicknessOptionText(k, shoe) }),
      colorSelect(item),
      caption(`🤖 AI 신뢰도 · 종류 ${pct(item.type_score)}, 두께 ${pct(item.thickness_score)}`),
      item.purchase_note ? caption(`🛍️ ${item.purchase_note}`) : null,
      checkbox("🚫 추천에서 빼기 (안 입는 옷)", WS.services.prefs.isSkipped(item.id), async (v) => {
        if (v) await WS.services.prefs.skipItems([item.id]); else await WS.services.prefs.unskipItems([item.id]);
        app().ui.gap = null;
        toast(v ? "추천에서 뺐어요." : "다시 추천에 넣었어요.");
      }),
      views.driveItemStatus(item),
      vlm ? caption(`🧠 소재 ${vlm["소재"]} · 핏 ${vlm["핏"]} · 스타일 ${vlm["스타일"]}`) : null,
      item.type_top3 && item.type_top3.length ? details("AI 후보 보기", [
        caption("종류 후보"), table(item.type_top3.map((r) => ({ "후보": r.label, "확률": pct(r.score) }))),
        caption("두께 후보"), table((item.thickness_top3 || []).map((r) => ({ "후보": r.label, "확률": pct(r.score) }))),
      ]) : null,
      checkbox("삭제 준비", false, (v) => del.replaceChildren(v ? button("🗑️ 정말 삭제", async () => {
        await store().deleteItems(new Set([item.id]));
        toast("1개 삭제되었습니다.");
        app().refresh();
      }, { kind: "danger", small: true }) : "")),
      del);
  }

  /**
   * 등록된 옷 — 휴대폰에서도 한눈에: 작은 사진 격자 + 종류 칩 + 검색, 누르면 그 옷만 펼쳐서 고치기
   * (검색·칩은 화면을 다시 그리지 않고 숨기기만 해서 입력 중 글자가 사라지지 않음)
   */
  function wardrobeList() {
    const items = store().items, ui = app().ui;
    const out = [h("h3", { id: "my-clothes" }, `📦 등록된 옷 ${items.length}개`)];
    if (!items.length) {
      out.push(h("p", {}, "아직 등록된 옷이 없습니다. 위에서 사진을 넣거나, 먼저 샘플로 둘러보세요."),
        h("div", { class: "row" }, button("🧪 샘플 옷장으로 둘러보기", () => views.addSample(), { small: true })));
      return out;
    }
    const colorOf = (it) => C.COLOR_NAME_KO[WS.core.shopping.colorKey(it)] || "";
    const skipped = (it) => WS.services.prefs.isSkipped(it.id);
    const cats = C.CATEGORY_ORDER.filter((c) => items.some((it) => (it.category || "기타") === c));
    const filter = { cat: cats.includes(ui.wardrobeCat) ? ui.wardrobeCat : "전체", q: ui.wardrobeQuery || "" };
    const editing = items.find((it) => it.id === ui.wardrobeEdit) || null;

    const catIdx = (it) => { const i = C.CATEGORY_ORDER.indexOf(it.category || "기타"); return i < 0 ? 99 : i; };
    const ordered = items.map((it, i) => [it, i]).sort((a, b) => catIdx(a[0]) - catIdx(b[0]) || a[1] - b[1]).map(([it]) => it);
    const tiles = ordered.map((it) => {
      const label = `${colorOf(it)} ${it.type}`;
      const tile = h("button", { type: "button", class: `ward-tile${editing && editing.id === it.id ? " on" : ""}${skipped(it) ? " skipped" : ""}`,
        title: `${label} · ${it.thickness} — 눌러서 고치기`,
        onclick: () => { ui.wardrobeEdit = editing && editing.id === it.id ? null : it.id; app().refresh().then(() => {
          const ed = document.querySelector(".ward-editor"); if (ed) ed.scrollIntoView({ block: "start", behavior: "smooth" }); }); } },
        views.itemImage(it, "", "sm"),
        h("span", { class: "ward-name" }, label),
        h("span", { class: "ward-sub" }, `${it.thickness}${skipped(it) ? " · 🚫" : ""}${(it.type_score || 1) < 0.35 ? " · ❓" : ""}`));
      tile._it = it;
      return tile;
    });
    const empty = h("p", { class: "caption", hidden: true }, "찾는 옷이 없어요.");
    const count = h("span", { class: "caption" }, "");
    const apply = () => {
      const q = filter.q.trim().toLowerCase();
      let n = 0;
      for (const t of tiles) {
        const it = t._it;
        const hay = `${colorOf(it)} ${it.type} ${it.thickness} ${it.category} ${it.purchase_note || ""} ${it.filename || ""}`.toLowerCase();
        const show = (filter.cat === "전체" || (it.category || "기타") === filter.cat) && (!q || q.split(/\s+/).every((w) => hay.includes(w)));
        t.hidden = !show; if (show) n++;
      }
      empty.hidden = n > 0;
      count.textContent = `${n}벌 보는 중`;
      chipRow.querySelectorAll(".chip-btn").forEach((b) => b.classList.toggle("on", b.dataset.cat === filter.cat));
    };
    const chipRow = h("div", { class: "chips ward-cats" }, ["전체", ...cats].map((c) => h("button", {
      type: "button", class: "chip-btn", "data-cat": c,
      onclick: () => { filter.cat = ui.wardrobeCat = c; apply(); },
    }, c === "전체" ? `전체 ${items.length}` : `${C.ROLE_ICONS[c]} ${c} ${items.filter((it) => (it.category || "기타") === c).length}`)));
    const search = h("input", { type: "search", class: "ward-search", placeholder: "검색: 네이비, 패딩, 두꺼움, 무신사 …", value: filter.q, "aria-label": "옷 검색",
      oninput: (e) => { filter.q = ui.wardrobeQuery = e.target.value; apply(); } });
    const unsure = items.filter((it) => (it.type_score || 1) < 0.35).length;
    out.push(recolorBar(), h("div", { class: "ward-tools" }, chipRow, h("div", { class: "row" }, search, count)),
      unsure ? caption(`❓ 표시 ${unsure}벌은 AI가 종류를 자신 없어 했어요 — 눌러서 맞는지 확인해 주세요.`) : null);
    if (editing) {
      out.push(h("div", { class: "ward-editor" },
        h("div", { class: "row ward-editor-head" }, h("b", {}, `✏️ ${colorOf(editing)} ${editing.type} 고치기`),
          button("닫기", () => { ui.wardrobeEdit = null; app().refresh(); }, { small: true })),
        itemCard(editing)));
    }
    out.push(h("div", { class: "ward-grid" }, tiles), empty);
    apply();
    return out;
  }

  T.wardrobe = async (root) => {
    // v4.9: 옷 넣기 → 내 옷 목록 → (접힌) 다른 방법·백업 순서. 내 옷을 보려고 한참 내려가지 않게
    const more = h("details", { class: "more-ways" }, h("summary", {}, "➕ 다른 방법 · 백업 (전신 사진으로 여러 벌, 구글 드라이브, 백업 파일)"),
      h("div", { class: "details-body" }, WS.ui.splitSection(), views.driveWardrobeSection(), backupSection()));
    render(root, uploadSection(), ...wardrobeList(), more);
  };

  // ===================================================================
  // 🧠 AI 스타일리스트
  // ===================================================================
  function vlmSection() {
    const s = app().settings, ai = WS.services.ai, ui = app().ui;
    const items = store().items.filter((it) => store().imageUrl(it.id));
    const out = [h("h3", {}, "① 옷 분석 (VLM)"),
      caption("CLIP이 분류한 종류·두께에 더해, 시각-언어 모델이 사진에서 **소재·핏·스타일**을 읽어 옷장에 저장합니다.")];
    if (s.privacy_mode && !s.use_ollama) {
      out.push(alert("info", "프라이버시 모드가 켜져 있고 로컬 AI(Ollama)를 쓰지 않아 사진 분석은 보류됩니다. " +
        `소재·핏 분석을 쓰려면 이 PC에 Ollama를 설치해 \`ollama pull ${ai.RECOMMENDED_VISION_MODEL}\` 후 설정에서 'Ollama 사용'을 켜거나, ` +
        "프라이버시 모드를 끄세요(사진이 외부 AI 서버로 전송됨)."));
    } else if (!s.privacy_mode) {
      out.push(alert("warn", "프라이버시 모드가 꺼져 있어, 로컬 AI가 없으면 옷 사진이 **외부 AI 서버로 전송**됩니다."));
    } else {
      out.push(caption("로컬 AI(Ollama)로만 분석합니다 — 옷 사진이 이 PC 밖으로 나가지 않습니다."));
    }
    if (!items.length) { out.push(h("p", {}, "분석할 옷 사진이 없습니다. '👕 내 옷장' 탭에서 먼저 옷을 등록하세요.")); return out; }

    ui.vlmPick = ui.vlmPick || new Set(items.filter((it) => !it.vlm).map((it) => it.id));
    const picks = h("div", { class: "pick-list" }, items.map((it) => checkbox(`${it.vlm ? "✅" : "▫️"} ${it.type} · ${it.filename || it.id}`,
      ui.vlmPick.has(it.id), (v) => (v ? ui.vlmPick.add(it.id) : ui.vlmPick.delete(it.id)))));
    const bar = progress();
    const result = h("div", {});
    const btn = button("🔍 선택한 옷 분석하기", async () => {
      const chosen = items.filter((it) => ui.vlmPick.has(it.id));
      if (!chosen.length) { toast("분석할 옷을 고르세요."); return; }
      btn.disabled = true;
      result.replaceChildren(bar);
      let done = 0, last = null;
      for (let i = 0; i < chosen.length; i++) {
        bar.set(i / chosen.length, `분석 중: ${chosen[i].filename || chosen[i].id}`);
        try {
          last = await ai.analyzeItem(chosen[i], await store().imageBlob(chosen[i]), { privacy: s.privacy_mode });
          if (last.ok) { done++; ui.vlmPick.delete(chosen[i].id); }
        } catch (e) { toast(errText(e)); }
      }
      if (done) await store().save();
      ui.vlmReport = h("div", {},
        done ? alert("success", `${done}벌 분석 완료 — 옷장에 저장했습니다.`) : alert("warn", "지금 쓸 수 있는 분석 경로가 없어 보류했습니다. (옷장은 그대로입니다)"),
        last ? views.route(last.provider, last.trace) : null);
      app().refresh();
    });
    out.push(caption("분석할 옷 (✅ = 분석 완료)"), picks, btn, result, ui.vlmReport || null);
    const analyzed = items.filter((it) => it.vlm);
    if (analyzed.length) {
      out.push(h("h4", {}, `분석된 옷 ${analyzed.length}벌`), h("div", { class: "grid grid-3" }, analyzed.map((it) => h("div", { class: "card" },
        views.itemImage(it, `${it.type} · ${it.thickness}`, "sm"),
        WS.ui.rich(`소재 **${it.vlm["소재"]}** · 핏 **${it.vlm["핏"]}** · 스타일 **${it.vlm["스타일"]}**`, "p"),
        caption(it.vlm["한줄평"] || ""), caption(`분석 경로: ${it.vlm["분석경로"] || "-"}`)))));
    }
    return out;
  }

  function trendSection() {
    const trends = WS.services.trends;
    const title = h("input", { type: "text", placeholder: "제목 (예: 미니멀 워크웨어)" });
    const text = h("textarea", { rows: 3, placeholder: "내용 요약 (2~3문장, 직접 요약한 문장으로)" });
    const tags = h("input", { type: "text", placeholder: "태그 — 쉼표로 구분 (색, 옷 종류, 계절, 상황·스타일 이름)" });
    const source = h("input", { type: "text", placeholder: "출처 (매체명·날짜)" });
    const form = h("form", { class: "form", onsubmit: async (e) => {
      e.preventDefault();
      if (!title.value.trim() || !text.value.trim()) { toast("제목과 내용을 입력하세요."); return; }
      await trends.add(title.value, text.value, tags.value, source.value);
      toast("추가했습니다. 다음 코디 평가부터 반영됩니다.");
      app().refresh();
    } }, title, text, tags, source, h("button", { class: "btn btn-primary", type: "submit" }, "➕ 추가"));
    return [h("h3", {}, `② 트렌드 자료 · ${trends.docs.length}건`),
      caption(`'오늘 코디' 탭의 AI 코멘트가 근거로 검색하는 자료입니다 (${store().mode === "folder" ? "폴더의 trends.json" : "이 브라우저"}). ` +
        "처음 들어 있는 자료는 **예시**이므로, 실제 매거진·리포트를 읽고 요약해 추가하세요."),
      form,
      trends.docs.map((d, i) => details(`${i + 1}. ${d.title}`, [
        h("p", {}, d.text), caption(`태그: ${(d.tags || []).join(", ")}`), caption(`출처: ${d.source || "-"}`),
        button("🗑️ 삭제", async () => { await trends.remove(i); app().refresh(); }, { small: true }),
      ]))];
  }

  function routerSection() {
    const router = WS.services.ai.router;
    const rows = router.statusRows();
    return [h("h3", {}, "③ 라우터 에이전트 상태"),
      caption(`같은 경로가 ${router.failThreshold}번 연속 실패하면 ${router.cooldown}초 동안 차단하고 다음 경로로 우회합니다. ` +
        "차단 시간이 지나면 자동으로 다시 시도해 복구를 확인합니다."),
      rows.length ? table(rows) : h("p", {}, "아직 호출 기록이 없습니다. 옷 분석이나 코디 평가를 실행해 보세요."),
      router.log.length ? [h("h4", {}, "최근 처리 기록"), table(router.log)] : null,
      button("♻️ 라우터 기록 초기화", () => { router.reset(); app().refresh(); })];
  }

  T.ai = async (root) => {
    const s = app().settings;
    render(root, 
      WS.ui.rich(`🔒 프라이버시 모드: **${s.privacy_mode ? "켜짐 — 옷 사진을 외부로 보내지 않음" : "꺼짐"}** (설정에서 변경)`, "p", { class: "caption" }),
      ...vlmSection(), h("hr", {}), WS.ui.answerEvalSection(), h("hr", {}), ...trendSection(), h("hr", {}), ...routerSection());
  };
})();

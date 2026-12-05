/* =====================================================================
 * ui/drive_view.js — 구글 드라이브 연동 화면
 *   ① views.driveSidebarCard     : 사이드바 — 클라이언트 ID, 구글 로그인/로그아웃, 자동 저장 설정
 *   ② views.driveItemStatus      : 옷 카드 — "☁️ 드라이브에 저장됨 · 열기" 또는 "☁️ 드라이브에 저장" 버튼
 *   ③ views.driveWardrobeSection : 옷장 탭 — 안 올린 옷 한꺼번에 올리기, 드라이브에서 옷장 불러오기
 *   ④ WS.ui.driveUpload          : 여러 벌 올리기 (사진 저장하기 버튼에서도 사용)
 *
 * 구글 로그인 창은 '버튼 클릭' 안에서만 열 수 있어서, 모든 버튼은 첫 줄에서 drive.ensureToken() 을 부릅니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const { h, caption, alert, button, checkbox, progress, details, toast, spinner, errText } = WS.ui;
  const views = WS.ui.views;
  const app = () => WS.app;
  const drive = () => WS.services.drive;
  const store = () => WS.services.wardrobe;
  const D = () => WS.core.drive;

  const link = (href, text) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

  // ===================================================================
  // ④ 여러 벌 올리기
  // ===================================================================
  /**
   * @param {Object[]} items @param {{set:Function}|null} bar 진행 막대
   * @returns {Promise<{ok:number, skipped:number, failed:Array<[Object,string]>}>}
   */
  WS.ui.driveUpload = async (items, bar = null) => {
    const d = drive();
    const out = { ok: 0, skipped: 0, failed: [] };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (bar) bar.set(i / items.length, `☁️ 드라이브에 올리는 중 (${i + 1}/${items.length}): ${it.type} · ${it.filename || it.id}`);
      try {
        const r = await d.uploadItem(it, await store().imageBlob(it));
        if (r.skipped) out.skipped++; else out.ok++;
      } catch (e) {
        out.failed.push([it, errText(e)]);
        if (e instanceof d.DriveAuthError) {                       // 로그인이 풀리면 나머지도 실패하므로 멈춤
          for (const rest of items.slice(i + 1)) out.failed.push([rest, "로그인 만료로 건너뜀"]);
          break;
        }
      }
    }
    if (bar) bar.set(1, "드라이브 저장 완료");
    if (out.ok || out.skipped) await store().save();               // 옷 정보에 드라이브 파일 위치 기록
    return out;
  };

  views.driveUploadSummary = (r) => {
    const parts = [r.ok && `☁️ 드라이브에 새로 저장 ${r.ok}벌`, r.skipped && `이미 저장돼 있음 ${r.skipped}벌`, r.failed.length && `실패 ${r.failed.length}벌`].filter(Boolean);
    return h("div", {},
      alert(r.failed.length ? "warn" : "success", parts.join(" / ") || "올릴 옷이 없었어요."),
      r.failed.slice(0, 5).map(([it, msg]) => caption(`❌ ${it.type} · ${it.filename || it.id}: ${msg}`)),
      drive().folder && drive().folder.link ? h("p", { class: "caption" }, link(drive().folder.link, "📂 드라이브 폴더에서 보기")) : null);
  };

  // ===================================================================
  // ① 사이드바
  // ===================================================================
  async function saveSettings(patch) {
    Object.assign(app().settings, patch);
    try { await WS.services.settings.save(app().settings); } catch (e) { toast(`설정 저장 실패: ${errText(e)}`); }
  }

  function clientIdForm(current) {
    const input = h("input", { type: "text", value: current || "", placeholder: "123456789-abc….apps.googleusercontent.com", spellcheck: "false" });
    const save = async () => {
      const v = input.value.trim();
      if (v && !D().looksLikeClientId(v)) { toast("클라이언트 ID 모양이 아니에요. '….apps.googleusercontent.com' 으로 끝나는 값을 넣어 주세요."); return; }
      if (drive().isSignedIn()) drive().signOut();
      await saveSettings({ drive_client_id: v });
      drive().preload(app().settings);
      toast(v ? "클라이언트 ID를 저장했습니다." : "클라이언트 ID를 지웠습니다.");
      app().refresh();
    };
    return h("div", { class: "drive-client" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, "구글 OAuth 클라이언트 ID"), input),
      h("div", { class: "row" }, button("저장", save, { small: true, kind: "primary" })),
      caption("구글 클라우드 콘솔에서 한 번 만들면 됩니다. 만드는 법은 README의 '5. 구글 드라이브 연동' 에 있어요."));
  }

  views.driveSidebarCard = () => {
    const d = drive(), s = app().settings;
    const st = d.status(s);
    const box = h("div", { class: "card drive-card" }, h("h3", {}, "☁️ 구글 드라이브"));

    if (st === "file-origin") {
      box.append(
        alert("info", "옷 사진을 구글 드라이브에 저장하려면 앱을 **https 주소나 localhost** 로 열어야 해요. 지금은 파일(index.html)로 열려 있습니다."),
        caption("같은 폴더의 serve_local.bat 을 실행하면 http://localhost:8000 으로 열립니다. 나머지 기능은 지금처럼 그대로 쓸 수 있어요."));
      return box;
    }
    if (st === "no-client-id" || st === "bad-client-id") {
      if (st === "bad-client-id") box.append(alert("error", "저장된 클라이언트 ID 모양이 올바르지 않아요."));
      box.append(caption("산 옷 사진을 저장하면 내 구글 드라이브에도 자동으로 보관합니다."), clientIdForm(d.clientId(s)));
      return box;
    }

    const signIn = (selectAccount = false) => {
      const p = d.signIn(s, { selectAccount });      // 클릭 직후 바로 구글 창
      app().refresh();
      p.then(() => toast(`☁️ ${d.account.email || "구글 계정"} 으로 연결했습니다.`))
        .catch((e) => toast(errText(e)))
        .finally(() => app().refresh());
    };

    if (d.busy) box.append(spinner("구글 드라이브에 연결하는 중..."));
    if (d.lastError && !d.busy) box.append(alert("error", d.lastError));

    if (st === "ready") {
      box.append(
        caption("로그인하면 옷 사진이 내 드라이브의 **" + WS.config.DRIVE_FOLDER_NAME + "** 폴더에 저장됩니다. 이 앱은 자기가 만든 파일만 볼 수 있어요."),
        button("☁️ 구글 로그인", () => signIn(false), { kind: "primary", disabled: d.busy }));
    } else {
      box.append(alert("success", `☁️ 연결됨: **${d.account.email || d.account.name}**`));
      if (d.folder && d.folder.link) box.append(h("p", { class: "caption" }, link(d.folder.link, "📂 드라이브 폴더 열기")));
      if (!d.hasValidToken()) box.append(caption("⏱️ 로그인 시간(약 1시간)이 지났어요. 다음에 저장할 때 구글 창이 잠깐 떴다 사라집니다."));
      box.append(
        checkbox("옷을 저장하면 드라이브에도 자동 저장", s.drive_auto_upload !== false, (v) => { saveSettings({ drive_auto_upload: v }); app().refresh(); }),
        h("div", { class: "row" },
          button("로그아웃", () => { d.signOut(); toast("구글 드라이브 연결을 끊었습니다."); app().refresh(); }, { small: true }),
          button("다른 계정", () => signIn(true), { small: true, disabled: d.busy })));
    }
    box.append(details("클라이언트 ID 바꾸기", clientIdForm(d.clientId(s))));
    return box;
  };

  // ===================================================================
  // ② 옷 카드의 드라이브 상태
  // ===================================================================
  views.driveItemStatus = (item) => {
    const d = drive(), s = app().settings;
    const st = d.status(s);
    if (st === "signed-in" && d.remote) {
      const f = d.remoteFileOf(item);
      if (f) return h("p", { class: "caption drive-status ok" }, "☁️ 드라이브에 저장됨 · ", f.webViewLink ? link(f.webViewLink, "열기") : "");
      const btn = button("☁️ 드라이브에 저장", async () => {
        const tokenP = d.ensureToken(s);                  // 첫 줄: 필요하면 구글 창
        btn.disabled = true;
        btn.textContent = "올리는 중...";
        try {
          await tokenP;
          await d.uploadItem(item, await store().imageBlob(item));
          await store().save();
          toast("☁️ 드라이브에 저장했습니다.");
        } catch (e) { toast(`드라이브 저장 실패: ${errText(e)}`); }
        app().refresh();
      }, { small: true });
      return h("div", { class: "drive-status" }, btn);
    }
    if (item.drive && item.drive.file_id) {
      return h("p", { class: "caption drive-status" }, `☁️ 드라이브에 저장한 적 있음${item.drive.account ? ` (${item.drive.account})` : ""}`,
        item.drive.link ? [" · ", link(item.drive.link, "열기")] : null);
    }
    return null;
  };

  // ===================================================================
  // ③ 옷장 탭: 드라이브 보관함
  // ===================================================================
  views.driveWardrobeSection = () => {
    const d = drive(), s = app().settings;
    const st = d.status(s);
    if (st === "file-origin" || st === "no-client-id" || st === "bad-client-id") return null;
    const sec = h("section", { class: "section" }, h("h3", {}, "☁️ 구글 드라이브 보관함"));
    if (st !== "signed-in") {
      sec.append(caption("왼쪽 설정의 **☁️ 구글 로그인**을 누르면, 옷장 사진을 내 구글 드라이브에 보관하고 다른 PC에서 불러올 수 있어요."));
      return sec;
    }
    const cmp = d.compare(store().items);
    if (!cmp) { sec.append(spinner("드라이브 폴더를 확인하는 중...")); return sec; }

    const bar = progress();
    const result = h("div", {});
    const pending = cmp.pending, restorable = cmp.restorable;
    const run = (fn) => async (e) => {
      const tokenP = d.ensureToken(s);                    // 첫 줄: 필요하면 구글 창
      e.target.disabled = true;
      result.replaceChildren(bar);
      try { await tokenP; await fn(); } catch (err) { result.replaceChildren(alert("error", errText(err))); }
    };

    const upBtn = button(`⬆️ 안 올린 옷 ${pending.length}벌 올리기`, run(async () => {
      const r = await WS.ui.driveUpload(pending, bar);
      app().ui.driveReport = views.driveUploadSummary(r);
      app().refresh();
    }), { kind: pending.length ? "primary" : "secondary", disabled: !pending.length });

    const downBtn = button(`⬇️ 드라이브에서 ${restorable.length}벌 불러오기`, run(async () => {
      const entries = [], failed = [];
      for (let i = 0; i < restorable.length; i++) {
        const f = restorable[i];
        bar.set(i / restorable.length, `⬇️ 내려받는 중 (${i + 1}/${restorable.length}): ${f.name}`);
        try {
          const item = D().itemFromDriveFile(f, { wardrobeDir: WS.config.WARDROBE_DIR, account: d.account.email });
          if (item) entries.push({ item, blob: await d.downloadFile(f.id) });
        } catch (err) {
          failed.push(`${f.name}: ${errText(err)}`);
          if (err instanceof d.DriveAuthError) break;
        }
      }
      bar.set(1, "옷장에 넣는 중...");
      const n = await store().addExisting(entries);
      app().ui.driveReport = h("div", {},
        alert(failed.length ? "warn" : "success", `⬇️ 드라이브에서 ${n}벌을 옷장에 불러왔어요.${failed.length ? ` (실패 ${failed.length}벌)` : ""}`),
        failed.slice(0, 5).map((m) => caption(`❌ ${m}`)));
      app().refresh();
    }), { kind: restorable.length ? "primary" : "secondary", disabled: !restorable.length });

    const refreshBtn = button("🔄 다시 확인", run(async () => {
      await d.refreshRemote();
      app().ui.driveReport = null;
      app().refresh();
    }), { small: true });

    sec.append(
      caption(`내 드라이브의 **${WS.config.DRIVE_FOLDER_NAME}** 폴더와 지금 옷장을 비교한 결과예요. 옷장에서 옷을 지워도 드라이브의 사진은 남아 있어요.`),
      h("div", { class: "grid grid-3 metrics" },
        WS.ui.metric("☁️ 드라이브에 있는 옷", `${cmp.remote.size}벌`),
        WS.ui.metric("⬆️ 아직 안 올린 옷", `${pending.length}벌`),
        WS.ui.metric("⬇️ 드라이브에만 있는 옷", `${restorable.length}벌`)),
      h("div", { class: "row" }, upBtn, downBtn, refreshBtn,
        d.folder && d.folder.link ? link(d.folder.link, "📂 드라이브 폴더 열기") : null),
      restorable.length ? caption("다른 PC에서 올린 옷이 있으면 '드라이브에서 불러오기'로 이 옷장에 넣을 수 있어요.") : null,
      result, app().ui.driveReport || null);
    return sec;
  };
})();

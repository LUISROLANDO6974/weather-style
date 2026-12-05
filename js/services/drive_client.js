/* =====================================================================
 * services/drive_client.js — 구글 드라이브 연동 (구글 로그인 + Drive API v3)
 *
 * 하는 일
 *   ① 구글 로그인 (Google Identity Services '토큰 방식' — 서버 없이 브라우저만으로)
 *   ② 내 드라이브에 '옷장 × 날씨 스타일링' 폴더를 만들고, 옷 사진을 그 폴더에 올림
 *   ③ 폴더 안 파일 목록으로 '올린 옷 / 아직 안 올린 옷 / 드라이브에만 있는 옷' 확인
 *   ④ 드라이브의 사진을 내려받아 다른 PC의 옷장으로 복원
 *
 * 알아둘 점
 *   - 권한은 drive.file 하나만 요청합니다: 이 앱이 만든 파일만 보고 쓸 수 있고, 내 드라이브의 다른 파일은 못 봅니다.
 *   - 로그인 토큰은 약 1시간 유효합니다. 만료되면 버튼을 누를 때 다시 받습니다 (구글 규칙상 클릭으로만 가능).
 *   - 구글 로그인은 https 주소나 localhost 에서만 됩니다. index.html 을 더블클릭(file://)하면 이 기능만 꺼집니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const D = WS.core.drive;
  const { local } = WS.services;

  const SCOPE = "https://www.googleapis.com/auth/drive.file";
  const API = "https://www.googleapis.com/drive/v3";
  const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const FILE_FIELDS = "id,name,mimeType,appProperties,webViewLink,createdTime,size";
  const FOLDER_KEY = "ws_drive_folder";       // 계정별 폴더 id 기억 (localStorage)
  const HINT_KEY = "ws_drive_last_email";

  class DriveAuthError extends Error {
    constructor(msg) { super(msg); this.name = "DriveAuthError"; }
  }

  const listeners = new Set();
  let gisPromise = null;
  let tokenClient = null, tokenClientId = null;
  let pending = null;                          // 진행 중인 로그인 요청 { resolve, reject }

  const drive = {
    DriveAuthError,
    SCOPE,
    token: null,
    expiresAt: 0,
    account: null,               // { email, name }
    folder: null,                // { id, link }
    remote: null,                // 마지막으로 확인한 폴더 안 파일 목록 (null = 아직 확인 안 함)
    busy: false,
    lastError: null,

    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _notify() { listeners.forEach((fn) => { try { fn(drive); } catch (e) { /* 무시 */ } }); },

    // ---------------------------------------------------------------
    // 쓸 수 있는 상태인지
    // ---------------------------------------------------------------
    clientId(settings) {
      return String((settings && settings.drive_client_id) || cfg.DRIVE_CLIENT_ID || "").trim();
    },

    /** → "file-origin" | "no-client-id" | "bad-client-id" | "ready" | "signed-in" */
    status(settings) {
      if (!D.originAllowed(globalThis.location)) return "file-origin";
      const id = this.clientId(settings);
      if (!id) return "no-client-id";
      if (!D.looksLikeClientId(id)) return "bad-client-id";
      return this.account ? "signed-in" : "ready";
    },

    isSignedIn() { return Boolean(this.account); },
    hasValidToken() { return Boolean(this.token) && Date.now() < this.expiresAt; },

    /** 옷 등록과 함께 드라이브에도 올릴지 (이번에 로그인한 상태 + 설정 켬) */
    wantsAutoUpload(settings) {
      return this.status(settings) === "signed-in" && settings.drive_auto_upload !== false;
    },

    // ---------------------------------------------------------------
    // ① 구글 로그인
    // ---------------------------------------------------------------
    /** 구글 로그인 라이브러리 미리 불러오기 (버튼을 누르는 순간 바로 창을 띄우기 위해) */
    preload(settings) {
      if (this.status(settings) === "file-origin" || !D.looksLikeClientId(this.clientId(settings))) return Promise.resolve(false);
      return loadGis().then(() => { initTokenClient(this.clientId(settings)); return true; }).catch(() => false);
    },

    /**
     * 유효한 토큰을 보장합니다. 없거나 만료됐으면 구글 창을 띄웁니다.
     * ⚠️ 반드시 버튼 클릭 처리의 '첫 줄'에서 부르세요 (await 뒤에 부르면 팝업이 막힐 수 있음).
     */
    ensureToken(settings, { interactive = true, selectAccount = false } = {}) {
      if (this.hasValidToken() && !selectAccount) return Promise.resolve(this.token);
      const id = this.clientId(settings);
      if (this.status(settings) === "file-origin") return Promise.reject(new DriveAuthError("구글 로그인은 https 주소나 localhost 에서만 됩니다."));
      if (!D.looksLikeClientId(id)) return Promise.reject(new DriveAuthError("설정에 구글 OAuth 클라이언트 ID를 먼저 넣어 주세요."));
      if (!interactive) return Promise.reject(new DriveAuthError("로그인이 만료됐어요. '구글 로그인'을 다시 눌러 주세요."));
      if (!globalThis.google || !google.accounts || !google.accounts.oauth2) {
        // 라이브러리가 아직 없으면 불러온 뒤 시도 (이때는 팝업이 막힐 수 있어 안내 문구를 붙임)
        return loadGis().then(() => {
          initTokenClient(id);
          return requestToken(selectAccount);
        }).catch((e) => { throw e instanceof DriveAuthError ? e : new DriveAuthError(`구글 로그인 준비 실패: ${errText(e)} — 한 번 더 눌러 주세요.`); });
      }
      initTokenClient(id);
      return requestToken(selectAccount);
    },

    /** 로그인 → 계정 확인 → 폴더 준비 → 폴더 안 목록 확인 */
    async signIn(settings, { selectAccount = false } = {}) {
      const tokenPromise = this.ensureToken(settings, { selectAccount });   // 클릭 직후 바로 창 띄우기
      this.busy = true; this.lastError = null; this._notify();
      try {
        await tokenPromise;
        this.account = await this._fetchAccount();
        try { local.set(HINT_KEY, this.account.email); } catch (e) { /* 무시 */ }
        await this.ensureFolder();
        await this.refreshRemote();
      } catch (e) {
        this.lastError = errText(e);
        if (e instanceof DriveAuthError) this._clearToken();
        throw e;
      } finally {
        this.busy = false; this._notify();
      }
    },

    signOut() {
      const t = this.token;
      if (t && globalThis.google && google.accounts && google.accounts.oauth2) {
        try { google.accounts.oauth2.revoke(t, () => {}); } catch (e) { /* 무시 */ }
      }
      this._clearToken();
      this.account = null; this.folder = null; this.remote = null; this.lastError = null;
      this._notify();
    },

    _clearToken() { this.token = null; this.expiresAt = 0; },

    // ---------------------------------------------------------------
    // Drive API 호출 도우미
    // ---------------------------------------------------------------
    async _fetch(url, opts = {}) {
      if (!this.hasValidToken()) throw new DriveAuthError("로그인이 만료됐어요. '☁️ 구글 로그인'을 다시 눌러 주세요.");
      let res;
      try {
        res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${this.token}` } });
      } catch (e) {
        throw new Error("구글 드라이브에 연결하지 못했습니다. 인터넷 연결을 확인하세요.");
      }
      if (res.status === 401) {
        this._clearToken(); this._notify();
        throw new DriveAuthError("로그인이 만료됐어요. '☁️ 구글 로그인'을 다시 눌러 주세요.");
      }
      if (!res.ok) {
        let reason = "";
        try { const j = await res.json(); reason = (j.error && (j.error.message || j.error.status)) || ""; } catch (e) { /* 무시 */ }
        if (res.status === 403 && /not been used|disabled/i.test(reason)) reason = "구글 클라우드 프로젝트에서 'Google Drive API'를 사용 설정해 주세요. " + reason;
        throw new Error(`구글 드라이브 오류 (HTTP ${res.status}) ${reason}`.trim());
      }
      return res;
    },

    async _json(url, opts) { return (await this._fetch(url, opts)).json(); },

    async _fetchAccount() {
      try {
        const j = await this._json(`${API}/about?fields=${encodeURIComponent("user(displayName,emailAddress)")}`);
        const u = j.user || {};
        return { email: u.emailAddress || "", name: u.displayName || u.emailAddress || "구글 계정" };
      } catch (e) {
        if (e instanceof DriveAuthError) throw e;
        return { email: "", name: "구글 계정" };
      }
    },

    // ---------------------------------------------------------------
    // ② 폴더 준비
    // ---------------------------------------------------------------
    async ensureFolder() {
      const key = `${FOLDER_KEY}:${this.account ? this.account.email : ""}`;
      const savedId = local.get(key, null);
      if (savedId) {
        try {
          const f = await this._json(`${API}/files/${encodeURIComponent(savedId)}?fields=id,trashed,webViewLink`);
          if (f && !f.trashed) { this.folder = { id: f.id, link: f.webViewLink || "" }; return this.folder; }
        } catch (e) { if (e instanceof DriveAuthError) throw e; /* 지워졌으면 새로 찾기 */ }
      }
      const q = `mimeType='${FOLDER_MIME}' and trashed=false and appProperties has { key='ws_folder' and value='wardrobe' }`;
      const found = await this._json(`${API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("files(id,webViewLink)")}&pageSize=10`);
      let folder = (found.files || [])[0];
      if (!folder) {
        folder = await this._json(`${API}/files?fields=id,webViewLink`, {
          method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" },
          body: JSON.stringify({ name: cfg.DRIVE_FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { ws_folder: "wardrobe", app: D.APP_TAG } }),
        });
      }
      local.set(key, folder.id);
      this.folder = { id: folder.id, link: folder.webViewLink || "" };
      return this.folder;
    },

    // ---------------------------------------------------------------
    // ③ 폴더 안 목록
    // ---------------------------------------------------------------
    async listFolder() {
      if (!this.folder) await this.ensureFolder();
      const q = `'${this.folder.id}' in parents and trashed=false`;
      const files = [];
      let pageToken = "";
      do {
        const url = `${API}/files?q=${encodeURIComponent(q)}&pageSize=200&fields=${encodeURIComponent(`nextPageToken,files(${FILE_FIELDS})`)}` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
        const j = await this._json(url);
        files.push(...(j.files || []));
        pageToken = j.nextPageToken || "";
      } while (pageToken);
      return files;
    },

    async refreshRemote() {
      this.remote = await this.listFolder();
      this._notify();
      return this.remote;
    },

    /** 내 옷장과 비교 (아직 목록을 확인하지 않았으면 null) */
    compare(items) { return this.remote ? D.reconcile(items, this.remote) : null; },

    /** 이 옷이 지금 로그인한 계정의 드라이브에 있는지 → 파일 또는 null */
    remoteFileOf(item) {
      if (!this.remote) return null;
      return this.remote.find((f) => f.appProperties && f.appProperties.ws_id === item.id) || null;
    },

    // ---------------------------------------------------------------
    // 사진 올리기 / 내려받기
    // ---------------------------------------------------------------
    /**
     * 옷 한 벌의 사진을 드라이브 폴더에 올립니다. 이미 올라가 있으면 다시 올리지 않습니다.
     * @returns {Promise<{file:Object, skipped:boolean}>}
     */
    async uploadItem(item, blob) {
      if (!blob) throw new Error("사진 파일을 찾지 못했습니다.");
      if (!this.folder) await this.ensureFolder();
      if (this.remote === null) await this.refreshRemote();
      const existing = this.remoteFileOf(item);
      if (existing) { this._markItem(item, existing); return { file: existing, skipped: true }; }

      const mime = blob.type || (/\.png$/i.test(item.filepath || "") ? "image/png" : "image/jpeg");
      const { body, contentType } = D.multipartBody(D.uploadMetadata(item, this.folder.id, mime), blob);
      const file = await this._json(`${UPLOAD_API}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`, {
        method: "POST", headers: { "Content-Type": contentType }, body,
      });
      this.remote.push(file);
      this._markItem(item, file);
      this._notify();
      return { file, skipped: false };
    },

    _markItem(item, file) {
      item.drive = {
        file_id: file.id, link: file.webViewLink || "",
        account: this.account ? this.account.email : "", uploaded_at: WS.services.images.localIsoSeconds(),
      };
    },

    async downloadFile(fileId) {
      return (await this._fetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media`)).blob();
    },
  };

  // -------------------------------------------------------------------
  // 내부 도우미
  // -------------------------------------------------------------------
  const errText = (e) => String((e && e.message) || e);

  function loadGis() {
    if (globalThis.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (!gisPromise) {
      gisPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = cfg.GIS_URL;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { gisPromise = null; reject(new Error("구글 로그인 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.")); };
        document.head.appendChild(s);
      });
    }
    return gisPromise;
  }

  function initTokenClient(clientId) {
    if (tokenClient && tokenClientId === clientId) return;
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        const p = pending; pending = null;
        if (!p) return;
        if (!resp || resp.error) {
          p.reject(new DriveAuthError(`구글 로그인 실패: ${(resp && (resp.error_description || resp.error)) || "응답 없음"}`));
          return;
        }
        const granted = !google.accounts.oauth2.hasGrantedAllScopes || google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE);
        if (!granted) {
          p.reject(new DriveAuthError("구글 드라이브 권한에 체크하지 않으셨어요. 로그인 창에서 '드라이브' 항목을 허용해 주세요."));
          return;
        }
        drive.token = resp.access_token;
        drive.expiresAt = Date.now() + Math.max(60, Number(resp.expires_in || 3600) - 60) * 1000;   // 1분 일찍 만료로 봄
        p.resolve(drive.token);
      },
      error_callback: (err) => {
        const p = pending; pending = null;
        if (!p) return;
        const type = err && err.type;
        const msg = type === "popup_closed" ? "로그인 창을 닫았어요."
          : type === "popup_failed_to_open" ? "로그인 창이 열리지 않았어요. 주소창 오른쪽의 팝업 차단을 풀고 다시 눌러 주세요."
            : `구글 로그인 오류: ${(err && (err.message || type)) || "알 수 없음"}`;
        p.reject(new DriveAuthError(msg));
      },
    });
    tokenClientId = clientId;
  }

  function requestToken(selectAccount) {
    if (pending) pending.reject(new DriveAuthError("새 로그인 요청으로 바뀌었습니다."));
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      const hint = local.get(HINT_KEY, "");
      const opts = selectAccount ? { prompt: "select_account" } : { prompt: "" };
      if (hint && !selectAccount) opts.login_hint = hint;
      try { tokenClient.requestAccessToken(opts); } catch (e) { pending = null; reject(new DriveAuthError(`구글 로그인 창을 열지 못했습니다: ${errText(e)}`)); }
    });
  }

  WS.services.drive = drive;
})();

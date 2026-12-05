/* =====================================================================
 * core/drive_meta.js — 구글 드라이브에 올릴 옷 사진의 '이름표' 만들기·읽기 (순수 계산)
 *
 * 드라이브에 올린 사진 파일 하나 = 옷 한 벌
 *   - 파일 이름   : 2026-11-17_니트_두꺼움_ab12cd34ef56.jpg   (드라이브에서 사람이 알아보기 쉽게)
 *   - 설명        : 옷 종류·두께·구매 메모 (드라이브의 '세부정보'에 보임)
 *   - appProperties: 이 앱만 읽는 숨은 꼬리표 → 다른 PC에서 '드라이브에서 옷장 불러오기'에 사용
 *       구글 규칙: 꼬리표 하나는 (이름 + 값) 124바이트 이하, 앱 하나당 30개 이하
 *
 * 화면·인터넷 없이 동작하므로 node 로 단독 테스트할 수 있습니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const W = WS.core.weather;

  const APP_TAG = "weather_style_web";
  const MAX_PROP_BYTES = 124;
  const encoder = new TextEncoder();

  const utf8Bytes = (s) => encoder.encode(String(s)).length;

  /** 문자열을 UTF-8 바이트 수 한도 안으로 자르기 (한글이 중간에 깨지지 않게 글자 단위로) */
  function truncateBytes(s, maxBytes) {
    let out = "", used = 0;
    for (const ch of String(s || "")) {
      const b = utf8Bytes(ch);
      if (used + b > maxBytes) break;
      out += ch;
      used += b;
    }
    return out;
  }

  /** 꼬리표 하나: 값이 길면 (이름 + 값) 124바이트에 맞춰 자름. 빈 값은 넣지 않음 */
  function putProp(props, key, value) {
    if (value === null || value === undefined || value === "") return;
    const v = truncateBytes(String(value), MAX_PROP_BYTES - utf8Bytes(key));
    if (v) props[key] = v;
  }

  const extOf = (item) => {
    const m = String(item.filepath || item.filename || "").match(/\.(jpe?g|png|webp)$/i);
    return m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
  };

  const safeName = (s) => String(s || "").replace(/[\\/:*?"<>|\s]+/g, "-");

  /** 드라이브 파일 이름 */
  function driveFileName(item) {
    const date = String(item.added_at || "").slice(0, 10) || "날짜없음";
    return `${date}_${safeName(item.type)}_${safeName(item.thickness)}_${item.id}.${extOf(item)}`;
  }

  /** 드라이브 '세부정보'에 보이는 설명 */
  function driveDescription(item) {
    const parts = [`옷장 × 날씨 스타일링 · ${item.type} · ${item.thickness}`];
    if (item.purchase_note) parts.push(`구매 메모: ${item.purchase_note}`);
    if (item.added_at) parts.push(`등록: ${String(item.added_at).replace("T", " ")}`);
    return parts.join("\n");
  }

  /** 옷 정보 → 숨은 꼬리표 (복원에 필요한 값만) */
  function buildAppProperties(item) {
    const p = {};
    putProp(p, "app", APP_TAG);
    putProp(p, "ws_id", item.id);
    putProp(p, "type", item.type);
    putProp(p, "thick", item.thickness);
    putProp(p, "cat", item.category);
    putProp(p, "color", item.color);
    putProp(p, "added", item.added_at);
    putProp(p, "ext", extOf(item));
    if (item.type_score !== undefined) putProp(p, "tscore", Number(item.type_score || 0).toFixed(3));
    if (item.thickness_score !== undefined) putProp(p, "hscore", Number(item.thickness_score || 0).toFixed(3));
    putProp(p, "note", item.purchase_note);
    return p;
  }

  /** 업로드 요청의 '파일 정보' 부분 */
  function uploadMetadata(item, folderId, mimeType) {
    return {
      name: driveFileName(item), parents: [folderId], mimeType,
      description: driveDescription(item), appProperties: buildAppProperties(item),
    };
  }

  /**
   * 드라이브 multipart 업로드 본문: 파일 정보(JSON) + 사진(바이너리)을 한 요청에 담습니다.
   * @returns {{body: Blob, contentType: string}}
   */
  function multipartBody(metadata, blob, boundary = `ws_${Math.random().toString(36).slice(2)}${Date.now()}`) {
    const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${blob.type || metadata.mimeType || "application/octet-stream"}\r\n\r\n`;
    return { body: new Blob([head, blob, `\r\n--${boundary}--`]), contentType: `multipart/related; boundary=${boundary}` };
  }

  /** 드라이브 파일 → 옷 정보 (이 앱이 올린 파일이 아니면 null) */
  function itemFromDriveFile(file, { wardrobeDir = "wardrobe_images", account = "" } = {}) {
    const p = (file && file.appProperties) || {};
    if (!p.ws_id || !p.type) return null;
    const ext = p.ext || extOf({ filename: file.name });
    const item = {
      id: p.ws_id,
      filename: file.name,
      filepath: `${wardrobeDir}/${p.ws_id}.${ext}`,
      added_at: p.added || "",
      color: p.color || null,
      type: p.type,
      type_score: p.tscore === undefined ? 1 : Number(p.tscore),
      type_top3: [],
      thickness: p.thick || "중간",
      thickness_score: p.hscore === undefined ? 1 : Number(p.hscore),
      thickness_top3: [],
      category: p.cat || W.categoryOf(p.type),
      drive: { file_id: file.id, link: file.webViewLink || "", account },
    };
    if (p.note) item.purchase_note = p.note;
    return item;
  }

  /**
   * 내 옷장과 드라이브 폴더 비교
   * @returns {{remote: Map<string, Object>, pending: Object[], restorable: Object[]}}
   *   remote: 옷 id → 드라이브 파일 / pending: 아직 안 올린 옷 / restorable: 드라이브에만 있는 파일
   */
  function reconcile(items, files) {
    const remote = new Map();
    for (const f of files || []) {
      const id = f && f.appProperties && f.appProperties.ws_id;
      if (id && !remote.has(id)) remote.set(id, f);
    }
    const have = new Set((items || []).map((it) => it.id));
    return {
      remote,
      pending: (items || []).filter((it) => !remote.has(it.id)),
      restorable: [...remote.values()].filter((f) => !have.has(f.appProperties.ws_id)),
    };
  }

  /** 이 주소에서 구글 로그인을 쓸 수 있는지 (https 또는 localhost 만 허용) */
  function originAllowed(loc) {
    if (!loc) return false;
    if (loc.protocol === "https:") return true;
    return loc.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(loc.hostname);
  }

  /** 구글 OAuth 클라이언트 ID 모양 확인 */
  const looksLikeClientId = (s) => /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(String(s || "").trim());

  WS.core.drive = {
    APP_TAG, MAX_PROP_BYTES, utf8Bytes, truncateBytes, driveFileName, driveDescription, buildAppProperties,
    uploadMetadata, multipartBody, itemFromDriveFile, reconcile, originAllowed, looksLikeClientId,
  };
})();

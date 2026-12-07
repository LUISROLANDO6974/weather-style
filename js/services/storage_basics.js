/* =====================================================================
 * services/storage_basics.js — 브라우저 저장소(IndexedDB) 도우미 + 사진 처리 도구
 *
 * IndexedDB 는 브라우저 안의 작은 데이터베이스입니다. 이 앱은 여기에
 *   - kv          : 연결한 USB 폴더 정보, CLIP 문장 임베딩 등 작은 값
 *   - items       : 브라우저 저장 모드일 때의 옷 정보
 *   - images      : 브라우저 저장 모드일 때의 옷 사진
 *   - model_cache : CLIP 모델 파일 (한 번 받으면 다음부터 인터넷에서 다시 받지 않음)
 * 를 둡니다. 브라우저가 저장소를 막아도(사생활 보호 모드 등) 앱이 멈추지 않도록
 * 실패하면 메모리에 임시로 보관합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  WS.services = WS.services || {};
  const cfg = WS.config;

  // -------------------------------------------------------------------
  // IndexedDB
  // -------------------------------------------------------------------
  const DB_NAME = "weather_style_web";
  const DB_VERSION = 1;
  const STORES = ["kv", "items", "images", "model_cache"];
  const memory = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  let dbPromise = null;

  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => STORES.forEach((s) => req.result.objectStoreNames.contains(s) || req.result.createObjectStore(s));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await openDb();
    if (!db) return fn(null);
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && "result" in req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const idb = {
    available: async () => Boolean(await openDb()),
    async get(store, key) {
      try { const r = await tx(store, "readonly", (s) => (s ? s.get(key) : null)); if (r !== null) return r; } catch (e) { /* 메모리로 */ }
      return memory[store].get(key);
    },
    async set(store, key, value) {
      memory[store].set(key, value);
      try { await tx(store, "readwrite", (s) => (s ? s.put(value, key) : null)); } catch (e) { /* 메모리에만 */ }
    },
    async del(store, key) {
      memory[store].delete(key);
      try { await tx(store, "readwrite", (s) => (s ? s.delete(key) : null)); } catch (e) { /* 무시 */ }
    },
    async values(store) {
      try { const r = await tx(store, "readonly", (s) => (s ? s.getAll() : null)); if (r) return r; } catch (e) { /* 메모리로 */ }
      return [...memory[store].values()];
    },
    async clear(store) {
      memory[store].clear();
      try { await tx(store, "readwrite", (s) => (s ? s.clear() : null)); } catch (e) { /* 무시 */ }
    },
  };

  // -------------------------------------------------------------------
  // localStorage (설정처럼 작은 값) — 막혀 있으면 메모리
  // -------------------------------------------------------------------
  const lsMemory = new Map();
  const local = {
    get(key, fallback = null) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return lsMemory.has(key) ? lsMemory.get(key) : fallback; }
    },
    set(key, value) {
      lsMemory.set(key, value);
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 메모리에만 */ }
    },
    remove(key) {
      lsMemory.delete(key);
      try { localStorage.removeItem(key); } catch (e) { /* 무시 */ }
    },
  };

  // -------------------------------------------------------------------
  // 사진 처리
  // -------------------------------------------------------------------
  async function loadBitmap(blob) {
    try {
      return await createImageBitmap(blob, { imageOrientation: "from-image" });   // 휴대폰 사진 회전 보정
    } catch (e) {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  const canvasToBlob = (canvas, type, quality) =>
    new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("이미지 변환 실패"))), type, quality));

  function hasTransparency(ctx, w, h) {
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < data.length; i += 4 * 7) if (data[i] < 255) return true;
    return false;
  }

  /**
   * 용량 절약: 긴 변을 IMAGE_MAX_SIDE 로 줄이고 압축 (파이썬 _save_compressed_image 와 같은 규칙)
   * 투명 배경(배경 제거된 PNG)은 PNG로, 나머지는 JPEG로. → { blob, ext }
   */
  async function compressImage(file) {
    const bmp = await loadBitmap(file);
    const scale = Math.min(1, cfg.IMAGE_MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = makeCanvas(bmp.width * scale, bmp.height * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const mayHaveAlpha = /png|webp|gif/i.test(file.type || file.name || "");
    if (mayHaveAlpha && hasTransparency(ctx, canvas.width, canvas.height)) {
      return { blob: await canvasToBlob(canvas, "image/png"), ext: "png" };
    }
    const flat = makeCanvas(canvas.width, canvas.height);
    const fctx = flat.getContext("2d");
    fctx.fillStyle = "#ffffff";
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(canvas, 0, 0);
    return { blob: await canvasToBlob(flat, "image/jpeg", cfg.JPEG_QUALITY), ext: "jpg" };
  }

  /**
   * 옷 사진의 대표색 (v4.9) — 사진 전체를 최대 200px 로 줄여 배경을 지우고, 옷 픽셀 중 가장 넓은 색 (core/visual.js garmentColor)
   * 예전 방식(가운데 60% 평균)은 흰 배경이 섞여 옅은 색이 화이트로, 검정·차콜이 네이비로 잡혔습니다. 실패하면 예전 방식으로.
   */
  async function dominantColor(blob) {
    try {
      const bmp = await loadBitmap(blob);
      const scale = Math.min(1, 200 / Math.max(bmp.width, bmp.height));
      const canvas = makeCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const hex = WS.core.visual && WS.core.visual.garmentColor ? WS.core.visual.garmentColor(data, canvas.width, canvas.height) : null;
      if (hex) return hex;
    } catch (e) { /* 아래 예전 방식으로 */ }
    return averageColor(blob);
  }

  /** 예전 방식: 가운데 60%만 64px 로 줄여 평균 (파이썬 extract_dominant_color 와 같은 방식) */
  async function averageColor(blob) {
    try {
      const bmp = await loadBitmap(blob);
      const sx = bmp.width * 0.2, sy = bmp.height * 0.2, sw = bmp.width * 0.6, sh = bmp.height * 0.6;
      const scale = Math.min(1, 64 / Math.max(sw, sh));
      const canvas = makeCanvas(sw * scale, sh * scale);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const pixels = [];
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 128) pixels.push([data[i], data[i + 1], data[i + 2]]);
      return WS.core.colors.dominantColorFromPixels(pixels);
    } catch (e) {
      return WS.core.colors.DEFAULT_COLOR;
    }
  }

  const blobToDataURL = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  async function dataURLToBlob(dataUrl) {
    return (await fetch(dataUrl)).blob();
  }

  /** 옷 사진들을 위에서 아래로 이어 붙인 보드 (모든 착장샷 경로가 막혔을 때) → dataURL 또는 null */
  async function buildOutfitBoard(blobs) {
    const WIDTH = 360, GAP = 20;
    const tiles = [];
    for (const b of blobs) {
      if (!b) continue;
      try {
        const bmp = await loadBitmap(b);
        const s = Math.min(1, WIDTH / Math.max(bmp.width, bmp.height));
        tiles.push({ bmp, w: Math.round(bmp.width * s), h: Math.round(bmp.height * s) });
      } catch (e) { /* 깨진 사진은 건너뜀 */ }
    }
    if (!tiles.length) return null;
    const canvas = makeCanvas(WIDTH + 2 * GAP, tiles.reduce((s, t) => s + t.h, 0) + GAP * (tiles.length + 1));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f4f1ec";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    let y = GAP;
    for (const t of tiles) {
      ctx.drawImage(t.bmp, (canvas.width - t.w) / 2, y, t.w, t.h);
      y += t.h + GAP;
    }
    return canvas.toDataURL("image/jpeg", 0.9);
  }

  /** 파일 내려받기 (백업 등) */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /** 'YYYY-MM-DDTHH:MM:SS' (파이썬 datetime.now().isoformat(timespec="seconds") 와 같은 형식) */
  function localIsoSeconds(d = new Date()) {
    const p = (v) => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  WS.services.idb = idb;
  WS.services.local = local;
  WS.services.images = {
    loadBitmap, compressImage, dominantColor, blobToDataURL, dataURLToBlob, buildOutfitBoard, downloadBlob, localIsoSeconds,
  };
})();

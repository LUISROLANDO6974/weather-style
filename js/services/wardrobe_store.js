/* =====================================================================
 * services/wardrobe_store.js — 옷장 저장 (USB 폴더 또는 이 브라우저)
 *   (파이썬 버전 services/wardrobe_store.py 와 같은 데이터 형식)
 *
 * 저장 위치 2가지
 *   1) 📁 폴더 모드 (크롬·엣지) — 내가 고른 폴더(USB 등)에 직접 저장
 *        wardrobe.json + wardrobe_images/  ← 파이썬 버전과 같은 파일이라 서로 이어 쓸 수 있음
 *        PC를 바꿔도 USB만 꽂고 같은 폴더를 연결하면 옷장이 그대로 이어집니다.
 *   2) 🌐 브라우저 모드 — 이 PC의 이 브라우저 안(IndexedDB)에 저장
 *        폴더 연결을 지원하지 않는 브라우저용. 다른 PC로는 '백업 파일'로 옮깁니다.
 *
 * 옷 한 벌(item) 형식 (파이썬과 동일)
 *   { id, filename, filepath, added_at, color, type, type_score, type_top3,
 *     thickness, thickness_score, thickness_top3, category, vlm?,
 *     purchase_note?,  ← 구매처·상품명 메모 (예: "무신사 · 울 니트")
 *     drive? }         ← 구글 드라이브에 올린 파일 { file_id, link, account, uploaded_at }
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const { idb, images } = WS.services;

  const FOLDER_HANDLE_KEY = "folder_handle";
  const BROWSER_ITEMS_KEY = "browser_wardrobe";
  const basename = (p) => String(p || "").split(/[\\/]/).pop();

  // ===================================================================
  // 저장 방식 ① 이 브라우저 (IndexedDB)
  // ===================================================================
  class BrowserBackend {
    constructor() { this.kind = "browser"; this.label = "이 브라우저"; }
    async loadItems() { return (await idb.get("kv", BROWSER_ITEMS_KEY)) || []; }
    async saveItems(items) { await idb.set("kv", BROWSER_ITEMS_KEY, items); }
    async readImage(item) { return (await idb.get("images", item.id)) || null; }
    async writeImage(item, blob) { await idb.set("images", item.id, blob); }
    async deleteImage(item) { await idb.del("images", item.id); }
    async readJson(name) { return (await idb.get("kv", `file:${name}`)) ?? null; }
    async writeJson(name, data) { await idb.set("kv", `file:${name}`, data); }
  }

  // ===================================================================
  // 저장 방식 ② 폴더 (File System Access API — 크롬·엣지)
  // ===================================================================
  /** 폴더 안 .json 파일 전부 읽기 (깨진 파일은 건너뜀) */
  async function readJsonFiles(dir) {
    const out = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== "file" || !/\.json$/i.test(name)) continue;
      try { out.push({ name, data: JSON.parse(await (await handle.getFile()).text()) }); } catch (e) { /* 건너뜀 */ }
    }
    return out;
  }

  class FolderBackend {
    /** @param {FileSystemDirectoryHandle} dir */
    constructor(dir) { this.kind = "folder"; this.dir = dir; this.label = dir.name; }

    async _file(name, create = false) {
      try { return await this.dir.getFileHandle(name, { create }); } catch (e) { if (create) throw e; return null; }
    }

    async _imagesDir(create = false) {
      try { return await this.dir.getDirectoryHandle(cfg.WARDROBE_DIR, { create }); } catch (e) { if (create) throw e; return null; }
    }

    async readJson(name) {
      const fh = await this._file(name);
      if (!fh) return null;
      try { return JSON.parse(await (await fh.getFile()).text()); } catch (e) { return null; }
    }

    async writeJson(name, data) {
      const fh = await this._file(name, true);
      const w = await fh.createWritable();
      await w.write(JSON.stringify(data, null, 2));
      await w.close();
    }

    /** 안쪽 폴더(예: phone_records)의 .json 파일들 → [{name, data}] (폴더가 없으면 null) */
    async readJsonFolder(sub) {
      let dir;
      try { dir = await this.dir.getDirectoryHandle(sub); } catch (e) { return null; }
      return readJsonFiles(dir);
    }

    async loadItems() {
      const data = await this.readJson(cfg.WARDROBE_JSON);
      return Array.isArray(data) ? data.filter((x) => x && typeof x === "object" && x.id) : [];
    }

    async saveItems(items) { await this.writeJson(cfg.WARDROBE_JSON, items); }

    /** 파이썬 버전이 저장한 절대경로(C:\…\wardrobe_images\abc.jpg)여도 파일 이름으로 찾습니다. */
    async readImage(item) {
      const dir = await this._imagesDir();
      if (!dir) return null;
      for (const name of [basename(item.filepath), `${item.id}.jpg`, `${item.id}.png`]) {
        if (!name) continue;
        try { return await (await dir.getFileHandle(name)).getFile(); } catch (e) { /* 다음 이름 */ }
      }
      return null;
    }

    async writeImage(item, blob) {
      const dir = await this._imagesDir(true);
      const fh = await dir.getFileHandle(basename(item.filepath), { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    }

    async deleteImage(item) {
      const dir = await this._imagesDir();
      if (!dir) return;
      try { await dir.removeEntry(basename(item.filepath)); } catch (e) { /* 이미 없음 */ }
    }
  }

  const folderSupported = () => typeof globalThis.showDirectoryPicker === "function";

  // ===================================================================
  // 고른 폴더 바로잡기 (v4.9) — 어떤 폴더를 골라야 할지 몰라도 되도록
  //   ① 옷장 폴더(wardrobe.json 있음)를 골랐으면 그대로
  //   ② 사진 폴더(wardrobe_images)를 골랐으면 → 한 칸 위를 고르라고 알려 줌 (브라우저 보안상 위 폴더는 못 엶)
  //   ③ 더 바깥 폴더(내 드라이브·USB 전체)를 골랐으면 → 안쪽 두 단계까지 찾아서 옷장 폴더로 연결
  //   ④ 옷장이 없고 다른 파일이 많으면 → 안에 앱 전용 폴더를 만들어 거기에 저장 (드라이브 맨 위가 지저분해지지 않게)
  // ===================================================================
  const APP_FOLDER = "옷장앱";
  const OUR_FILES = () => new Set([cfg.WARDROBE_JSON, cfg.WARDROBE_DIR, cfg.SETTINGS_JSON, cfg.TRENDS_JSON, cfg.REVIEWS_JSON, "style_prefs.json"]);

  async function hasFile(dir, name) {
    try { await dir.getFileHandle(name); return true; } catch (e) { return false; }
  }

  async function findWardrobes(root, maxDepth = 2, maxDirs = 300) {
    const found = [];
    let scanned = 0;
    async function walk(dir, depth, path) {
      for await (const [name, handle] of dir.entries()) {
        if (found.length >= 5 || scanned >= maxDirs) return;
        if (handle.kind !== "directory" || name.startsWith(".") || name.startsWith("$") || name === cfg.WARDROBE_DIR) continue;
        scanned++;
        if (await hasFile(handle, cfg.WARDROBE_JSON)) {
          let time = 0;
          try { time = (await (await handle.getFileHandle(cfg.WARDROBE_JSON)).getFile()).lastModified; } catch (e) { /* 모름 */ }
          found.push({ dir: handle, path: path + name, time });
        } else if (depth < maxDepth) {
          await walk(handle, depth + 1, `${path}${name}/`);
        }
      }
    }
    try { await walk(root, 1, ""); } catch (e) { /* 읽을 수 없는 폴더는 건너뜀 */ }
    return found.sort((a, b) => b.time - a.time);
  }

  async function resolveFolder(picked) {
    if (picked.name === cfg.WARDROBE_DIR) {
      const err = new Error(`'${cfg.WARDROBE_DIR}'는 옷 사진만 모아 두는 안쪽 폴더예요. 한 칸 위 폴더(wardrobe.json 이 있는 폴더)를 골라 주세요.`);
      err.friendly = true;
      throw err;
    }
    if (await hasFile(picked, cfg.WARDROBE_JSON)) return { dir: picked, note: `📁 '${picked.name}' 폴더의 옷장에 연결했어요.` };
    const found = await findWardrobes(picked);
    if (found.length) {
      const more = found.length > 1 ? ` (옷장 폴더 ${found.length}개 중 가장 최근에 쓴 것)` : "";
      return { dir: found[0].dir, note: `📁 '${picked.name}' 안의 '${found[0].path}' 폴더에서 옷장을 찾아 연결했어요${more}.` };
    }
    const ours = OUR_FILES();
    let others = 0;
    for await (const [name] of picked.entries()) { if (!ours.has(name) && !name.startsWith(".")) others++; if (others > 3) break; }
    if (others > 3) {
      const sub = await picked.getDirectoryHandle(APP_FOLDER, { create: true });
      return { dir: sub, note: `📁 '${picked.name}'에는 다른 파일이 많아서, 안에 '${APP_FOLDER}' 폴더를 만들어 새 옷장을 저장해요.` };
    }
    return { dir: picked, note: `📁 '${picked.name}' 폴더에 새 옷장을 만들어요.` };
  }

  // ===================================================================
  // 옷장 — 화면은 이 객체만 씁니다.
  // ===================================================================
  const listeners = new Set();
  const store = {
    backend: new BrowserBackend(),
    items: [],
    pendingFolder: null,         // 다시 허락을 받아야 하는 폴더 (브라우저를 다시 켠 경우)
    folderSupported,
    _urls: new Map(),            // 옷 id → 화면에 보여줄 사진 주소

    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _notify() { listeners.forEach((fn) => { try { fn(store); } catch (e) { /* 무시 */ } }); },

    get mode() { return this.backend.kind; },
    imageUrl(id) { return this._urls.get(id) || null; },
    async imageBlob(item) { return this.backend.readImage(item); },

    /** 앱 시작: 전에 연결한 폴더가 있으면 그 폴더로, 없으면 브라우저 저장으로 */
    async init() {
      const handle = await idb.get("kv", FOLDER_HANDLE_KEY);
      if (handle && typeof handle.queryPermission === "function") {
        try {
          const perm = await handle.queryPermission({ mode: "readwrite" });
          if (perm === "granted") this.backend = new FolderBackend(handle);
          else this.pendingFolder = handle;
        } catch (e) { /* 폴더가 사라짐 → 브라우저 저장 */ }
      }
      await this.reload();
    },

    async reload() {
      const items = await this.backend.loadItems();
      for (const url of this._urls.values()) URL.revokeObjectURL(url);
      this._urls.clear();
      for (const item of items) {
        const blob = await this.backend.readImage(item);
        if (!blob) continue;
        this._urls.set(item.id, URL.createObjectURL(blob));
        if (!item.color) item.color = await images.dominantColor(blob);   // 예전 데이터 보완 (저장은 다음 변경 때)
      }
      this.items = items;
      this._notify();
    },

    async _useFolder(handle) {
      this.backend = new FolderBackend(handle);
      this.pendingFolder = null;
      await idb.set("kv", FOLDER_HANDLE_KEY, handle);
      await this.reload();
    },

    /**
     * 폴더 고르기 → 그 폴더에 저장 (v4.9: 잘못 고른 폴더를 알아서 바로잡음)
     * @returns {Promise<string>} 화면에 보여 줄 안내 (어느 폴더에 연결했는지)
     */
    async connectFolder() {
      if (!folderSupported()) throw new Error("이 브라우저는 폴더 연결을 지원하지 않습니다. 크롬이나 엣지를 쓰세요.");
      const picked = await globalThis.showDirectoryPicker({ id: "weather-style", mode: "readwrite" });
      const r = await resolveFolder(picked);
      await this._useFolder(r.dir);
      return r.note;
    },

    /** 브라우저를 다시 켜면 폴더 사용 허락을 한 번 더 받아야 합니다. (버튼 클릭으로만 가능) */
    async reconnectFolder() {
      if (!this.pendingFolder) return false;
      const perm = await this.pendingFolder.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") return false;
      await this._useFolder(this.pendingFolder);
      return true;
    },

    async useBrowser() {
      await idb.del("kv", FOLDER_HANDLE_KEY);
      this.backend = new BrowserBackend();
      this.pendingFolder = null;
      await this.reload();
    },

    /** 브라우저에 저장돼 있던 옷을 지금 연결된 폴더로 복사 (이미 있는 옷은 건너뜀) */
    async browserItemCount() { return (await new BrowserBackend().loadItems()).length; },
    async copyBrowserItemsToFolder() {
      if (this.mode !== "folder") return 0;
      const from = new BrowserBackend();
      const have = new Set(this.items.map((x) => x.id));
      let copied = 0;
      for (const item of await from.loadItems()) {
        if (have.has(item.id)) continue;
        const blob = await from.readImage(item);
        if (!blob) continue;
        await this.backend.writeImage(item, blob);
        this.items.push(item);
        copied++;
      }
      await this.backend.saveItems(this.items);
      await this.reload();
      return copied;
    },

    async save() {
      await this.backend.saveItems(this.items);
      this._notify();
    },

    // ---------------------------------------------------------------
    // 옷 등록 (파이썬 create_wardrobe_item / register_uploads)
    // ---------------------------------------------------------------
    /**
     * @param {File[]} files
     * @param {{mode:"auto"|"manual", manualType?:string, manualThickness?:string, clipDevice?:string,
     *          extra?:Object, onProgress?:(ratio:number, text:string)=>void, allowedTypesFor?:(file:File)=>string[]|null}} opts
     *   allowedTypesFor: 파일마다 CLIP 이 고를 수 있는 옷 종류 (전신 사진을 나눈 조각: 상의 칸 → 상의·겉옷 종류만)
     *   extra: 모든 옷에 덧붙일 값 (예: { purchase_note: "무신사 · 울 니트" })
     * @returns {Promise<{added:number, skipped:number, failed:number, results:Array}>}
     */
    async registerUploads(files, opts) {
      const report = { added: 0, skipped: 0, failed: 0, results: [] };
      const ids = new Set(this.items.map((x) => x.id));
      const total = files.length;
      for (let i = 0; i < total; i++) {
        const file = files[i];
        opts.onProgress && opts.onProgress(i / total, `분석 중: ${file.name}`);
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const id = WS.core.md5(bytes).slice(0, 12);
          if (ids.has(id)) {
            report.skipped++;
            report.results.push(["dup", file.name, null]);
            continue;
          }
          const { blob, ext } = await images.compressImage(file);
          const cls = opts.mode === "auto"
            ? await WS.services.clip.classify(blob, opts.clipDevice || "wasm", { allowedTypes: (opts.allowedTypesFor && opts.allowedTypesFor(file)) || null })
            : WS.core.clip.manualClassification(opts.manualType, opts.manualThickness);
          const item = {
            id,
            filename: file.name,
            filepath: `${cfg.WARDROBE_DIR}/${id}.${ext}`,
            added_at: images.localIsoSeconds(),
            color: await images.dominantColor(blob),
            ...cls,
            ...(opts.extra || {}),
          };
          await this.backend.writeImage(item, blob);
          this.items.push(item);
          this._urls.set(id, URL.createObjectURL(blob));
          ids.add(id);
          report.added++;
          report.results.push(["ok", file.name, item]);
        } catch (e) {
          report.failed++;
          report.results.push(["fail", file.name, String((e && e.message) || e)]);
        }
      }
      opts.onProgress && opts.onProgress(1, "완료");
      await this.save();
      return report;
    },

    /**
     * 다른 곳(구글 드라이브 등)에 있던 옷을 사진과 함께 옷장에 넣습니다. 이미 있는 옷은 건너뜁니다.
     * @param {Array<{item:Object, blob:Blob}>} entries
     * @returns {Promise<number>} 넣은 개수
     */
    async addExisting(entries) {
      const ids = new Set(this.items.map((x) => x.id));
      let added = 0;
      for (const { item, blob } of entries) {
        if (!item || !item.id || ids.has(item.id) || !blob) continue;
        if (!item.color) item.color = await images.dominantColor(blob);
        await this.backend.writeImage(item, blob);
        this.items.push(item);
        this._urls.set(item.id, URL.createObjectURL(blob));
        ids.add(item.id);
        added++;
      }
      if (added) await this.save();
      return added;
    },

    /**
     * 🎨 색 다시 잡기 (v4.9) — 저장된 사진에서 대표색을 새 방식으로 다시 계산합니다.
     * 직접 고친 색(color_manual)은 건드리지 않습니다.
     * @returns {Promise<{changed:number, same:number, kept:number, noPhoto:number}>}
     */
    async recolorAll(onProgress) {
      const r = { changed: 0, same: 0, kept: 0, noPhoto: 0 };
      const name = (hex) => WS.core.shopping.colorKey({ color: hex });
      for (let i = 0; i < this.items.length; i++) {
        const item = this.items[i];
        if (onProgress) onProgress(i / this.items.length, `🎨 색 다시 잡는 중 (${i + 1}/${this.items.length}): ${item.type}`);
        if (item.color_manual) { r.kept++; continue; }
        const blob = await this.backend.readImage(item);
        if (!blob) { r.noPhoto++; continue; }
        const hex = await images.dominantColor(blob);
        if (name(hex) !== name(item.color)) r.changed++; else r.same++;
        item.color = hex;
      }
      if (onProgress) onProgress(1, "완료");
      await this.save();
      this._notify();
      return r;
    },

    async deleteItems(idSet) {
      const remaining = [];
      for (const item of this.items) {
        if (idSet.has(item.id)) {
          await this.backend.deleteImage(item);
          const url = this._urls.get(item.id);
          if (url) URL.revokeObjectURL(url);
          this._urls.delete(item.id);
        } else {
          remaining.push(item);
        }
      }
      this.items = remaining;
      await this.save();
    },

    // ---------------------------------------------------------------
    // 백업 — 폴더 연결이 안 되는 브라우저에서 다른 PC로 옮길 때
    // ---------------------------------------------------------------
    async exportBackup() {
      const out = [];
      for (const item of this.items) {
        const blob = await this.backend.readImage(item);
        out.push({ ...item, image_data: blob ? await images.blobToDataURL(blob) : null });
      }
      const data = { app: "weather_style_web", version: 1, exported_at: images.localIsoSeconds(), items: out };
      return new Blob([JSON.stringify(data)], { type: "application/json" });
    },

    async importBackup(file) {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.items)) throw new Error("옷장 백업 파일이 아닙니다.");
      const ids = new Set(this.items.map((x) => x.id));
      let added = 0, skipped = 0;
      for (const raw of data.items) {
        const { image_data, ...item } = raw;
        if (!item.id || ids.has(item.id) || !image_data) { skipped++; continue; }
        const blob = await images.dataURLToBlob(image_data);
        item.filepath = `${cfg.WARDROBE_DIR}/${basename(item.filepath) || `${item.id}.jpg`}`;
        await this.backend.writeImage(item, blob);
        this.items.push(item);
        ids.add(item.id);
        added++;
      }
      await this.backend.saveItems(this.items);
      await this.reload();
      return { added, skipped };
    },
  };

  store._resolveFolder = resolveFolder;   // 테스트용
  WS.services.wardrobe = store;
  WS.services.backends = { BrowserBackend, FolderBackend, basename, readJsonFiles };
})();

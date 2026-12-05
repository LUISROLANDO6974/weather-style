/* =====================================================================
 * services/cutout.js — 코디 보드용 '배경 지운 옷 사진'과 옷별 대표색
 *
 *   원본 사진은 그대로 두고, 화면에 보여줄 사본만 만듭니다.
 *   계산은 core/visual.js (removeBackground · paletteFromPixels), 여기서는 사진을 읽고 저장만 합니다.
 *   한 번 만든 결과는 이 브라우저(IndexedDB)에 저장해 다음부터 바로 씁니다.
 *   쇼핑몰 상품 사진처럼 배경이 한 가지 색일 때만 지우고, 아니면 원본을 씁니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const V = WS.core.visual;
  const VERSION = "v1";
  const MAX_SIDE = 640;           // 화면용이라 작게
  const PALETTE_SAMPLES = 4000;

  const pending = new Map();      // 옷 id → Promise
  const ready = new Map();        // 옷 id → 결과 (다시 그릴 때 바로 쓰기)

  const toBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("이미지 변환 실패"))), "image/png"));
  function canvasOf(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  /** 보이는 픽셀에서 골고루 뽑아 대표색 계산 */
  function samplePalette(data, w, h, alpha = null) {
    const n = w * h, step = Math.max(1, Math.floor(n / PALETTE_SAMPLES));
    const pixels = [];
    for (let i = 0; i < n; i += step) {
      const a = alpha ? alpha[i] : data[i * 4 + 3];
      if (a < 200) continue;
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      if (!alpha && ((r > 240 && g > 240 && b > 240) || (r < 12 && g < 12 && b < 12))) continue;
      pixels.push([r, g, b]);
    }
    return V.paletteFromPixels(pixels, 3);
  }

  async function compute(item) {
    const blob = await WS.services.wardrobe.imageBlob(item);
    if (!blob) return { ok: false, reason: "사진 없음", palette: [] };
    const bmp = await WS.services.images.loadBitmap(blob);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const r = V.removeBackground(img.data, w, h, { protect: item.color || null });
    if (!r.ok) return { ok: false, reason: r.reason, palette: samplePalette(img.data, w, h), aspect: w / h };
    for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = Math.min(img.data[i * 4 + 3], r.alpha[i]);
    const palette = samplePalette(img.data, w, h, r.alpha);
    ctx.putImageData(img, 0, 0);
    // 옷 둘레만 남기고 잘라냄 (보드에서 옷 크기가 고르게 보이도록)
    const pad = Math.round(Math.max(r.bbox.w, r.bbox.h) * 0.03);
    const x = Math.max(0, r.bbox.x - pad), y = Math.max(0, r.bbox.y - pad);
    const cw = Math.min(w - x, r.bbox.w + 2 * pad), ch = Math.min(h - y, r.bbox.h + 2 * pad);
    const crop = canvasOf(cw, ch);
    crop.getContext("2d").drawImage(canvas, x, y, cw, ch, 0, 0, cw, ch);
    return { ok: true, reason: "", blob: await toBlob(crop), palette, aspect: cw / ch };
  }

  function finish(item, saved) {
    const url = saved.ok && saved.blob ? URL.createObjectURL(saved.blob) : WS.services.wardrobe.imageUrl(item.id);
    const out = { ok: Boolean(saved.ok), reason: saved.reason || "", palette: saved.palette || [], aspect: saved.aspect || 0.8, url };
    ready.set(item.id, out);
    return out;
  }

  const cutout = {
    /** 이미 만들어 둔 결과 (없으면 null) — 화면을 다시 그릴 때 깜빡이지 않게 */
    peek(item) { return (item && ready.get(item.id)) || null; },

    /** @returns {Promise<{ok:boolean, reason:string, url:string|null, palette:Array<{hex,weight}>, aspect:number}>} */
    get(item) {
      if (!item) return Promise.resolve(null);
      if (ready.has(item.id)) return Promise.resolve(ready.get(item.id));
      if (pending.has(item.id)) return pending.get(item.id);
      const key = `cutout:${VERSION}:${item.id}`;
      const p = (async () => {
        let saved = null;
        try { saved = await WS.services.idb.get("kv", key); } catch (e) { /* 다시 계산 */ }
        if (!saved) {
          saved = await compute(item);
          try { await WS.services.idb.set("kv", key, saved); } catch (e) { /* 이번 실행에서만 사용 */ }
        }
        return finish(item, saved);
      })().catch((e) => finish(item, { ok: false, reason: String((e && e.message) || e), palette: [] }))
        .finally(() => pending.delete(item.id));
      pending.set(item.id, p);
      return p;
    },

    /** 설정에서 '배경 지우기'를 끄거나 사진이 바뀌었을 때 */
    async forget(id = null) {
      const ids = id ? [id] : [...ready.keys()];
      for (const k of ids) {
        const r = ready.get(k);
        if (r && r.ok && r.url) URL.revokeObjectURL(r.url);
        ready.delete(k);
        try { await WS.services.idb.del("kv", `cutout:${VERSION}:${k}`); } catch (e) { /* 무시 */ }
      }
    },
  };

  WS.services.cutout = cutout;
})();

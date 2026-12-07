/* =====================================================================
 * services/review_store.js — 착용 기록(리뷰) 저장
 *
 * 저장 위치는 옷장과 같습니다.
 *   📁 폴더 모드   : 폴더의 reviews.json  → USB를 다른 PC에 꽂아도 기록이 그대로 이어짐
 *   🌐 브라우저 모드: 이 브라우저의 데이터베이스(IndexedDB) → 백업 파일로 옮김
 *
 * reviews.json 형식
 *   { app, version,
 *     snapshots: { "2026-11-16": {그날 추천한 날씨·옷·보정값} },   ← 아직 평가하지 않은 추천 (2주 보관)
 *     reviews:   [ {스냅샷 + slot(아침/점심/저녁) + 그 시각 날씨 + verdict ...} ] }  ← 하루 최대 3줄, 날짜·시간대순
 *
 * 계산(보정값·적중률)은 core/feedback.js 에 있고, 이 파일은 읽고 쓰기만 합니다.
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const F = WS.core.feedback;
  const wardrobe = () => WS.services.wardrobe;
  const now = () => WS.services.images.localIsoSeconds();

  const listeners = new Set();

  const reviewStore = {
    reviews: [],
    snapshots: {},

    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _notify() { listeners.forEach((fn) => { try { fn(this); } catch (e) { /* 무시 */ } }); },

    /** 저장 위치(폴더/브라우저)가 바뀌면 그 위치의 기록을 다시 읽습니다. */
    async load() {
      let data = null;
      try { data = await wardrobe().backend.readJson(cfg.REVIEWS_JSON); } catch (e) { /* 없으면 빈 기록 */ }
      const ok = data && typeof data === "object";
      this.reviews = ok && Array.isArray(data.reviews) ? data.reviews.filter((r) => r && r.date && F.VERDICTS[r.verdict]) : [];
      this.snapshots = ok && data.snapshots && typeof data.snapshots === "object" ? data.snapshots : {};
      this._notify();
    },

    async _save() {
      this.snapshots = F.pruneSnapshots(this.snapshots);
      await wardrobe().backend.writeJson(cfg.REVIEWS_JSON, {
        app: "weather_style_web", version: 1, saved_at: now(), snapshots: this.snapshots, reviews: this.reviews,
      });
      this._notify();
    },

    /** 지금 추천에 반영할 보정값(℃). 설정에서 끄면 0 — 기존 '두께 구간' 방식용 */
    currentOffset(settings) {
      return settings && settings.use_personal_offset === false ? 0 : F.personalOffset(this.reviews);
    },

    /**
     * 보온력(clo) 체감 모델 — 기록이 바뀔 때만 다시 학습합니다.
     * @param {Object} settings  use_personal_offset 이 false 면 학습하지 않은 기본 모델 (보정 전·후 비교용)
     * @param {Object} [itemsById] 원피스처럼 기록에 종류가 없는 옷을 옷장에서 찾기 위함
     */
    comfortModel(settings, itemsById = null) {
      const K = WS.core.comfort;
      if (settings && settings.use_personal_offset === false) return K.emptyModel();
      const key = `${this.reviews.length}|${this.reviews.map((r) => `${r.date}${r.slot}${r.verdict}${r.outer_on}${r.followed}${r.feels_like}`).join(",")}`;
      if (!this._model || this._modelKey !== key) {
        this._model = K.fitModel(this.reviews, { itemsById });
        this._modelKey = key;
      }
      return this._model;
    },

    snapshotFor(date = F.dateKey()) { return this.snapshots[date] || null; },
    /** 그날 시간대 기록. slot 을 빼면 그날 기록 아무거나 (그날 옷을 다시 쓰기 위해) */
    reviewFor(date = F.dateKey(), slot = null) {
      return this.reviews.find((r) => r.date === date && (slot === null || F.slotOf(r) === slot)) || null;
    },
    dayRecords(date = F.dateKey()) { return F.dayRecords(this.reviews, date); },

    /** 오늘 추천한 내용을 남깁니다. (그날 처음 본 추천은 자동으로, '이 코디로 입을게요'는 덮어쓰기로) */
    async saveSnapshot(snapshot) {
      this.snapshots[snapshot.date] = snapshot;
      await this._save();
    },

    /**
     * 평가 저장 — 같은 날짜·시간대에 다시 누르면 그 칸을 바꿉니다.
     * @param {string} date @param {string} slot 아침/점심/저녁 @param {string} verdict
     * @param {{followed?:boolean, note?:string, weather?:Object, snapshot?:Object, outerOn?:boolean|null, wornKnown?:boolean}} opts
     *   weather = 그 시각 날씨 / snapshot = 그날 입은 옷 (지난 날 입력처럼 그날 추천이 없을 때 직접 고른 옷)
     *   outerOn = 평가할 때 겉옷을 입고 있었는지 / wornKnown = 입은 옷을 직접 골라 정확히 아는 기록
     */
    async addReview(date, slot, verdict, { followed = true, note = "", weather = null, snapshot = null, outerOn = null, wornKnown = false } = {}) {
      const snap = snapshot || this.snapshots[date] || this.reviewFor(date);
      if (!snap) throw new Error("이 날짜에 추천한 기록이 없습니다.");
      const record = F.makeRecord(snap, verdict, { slot, weather, followed, note, reviewedAt: now(), outerOn, wornKnown });
      this.reviews = F.upsertRecord(this.reviews, record);
      await this._save();
      return record;
    },

    /** 그날 기록 중 옷 정보가 없는 기록에 옷 정보 채우기 → 채운 개수 */
    async fillDayOutfit(date, snap) {
      const fields = F.outfitFields(snap);
      let n = 0;
      for (const r of this.reviews) {
        if (r.date === date && !F.hasOutfit(r)) { Object.assign(r, fields); n++; }
      }
      if (n) await this._save();
      return n;
    },

    /**
     * 날씨가 빈 기록을 그 날짜·시간대의 시간별 날씨로 채웁니다.
     * @param {(pastDays:number) => Promise<Object>} getHourly 시간별 날씨를 주는 함수
     * @returns {Promise<{filled:number, skipped:number}>}
     */
    async fillMissingWeather(getHourly, weatherText = (code) => String(code ?? "")) {
      const todo = F.missingWeather(this.reviews).filter((r) => F.daysBetween(r.date, F.dateKey()) <= 92);
      if (!todo.length) return { filled: 0, skipped: 0 };
      const pastDays = Math.max(...todo.map((r) => F.daysBetween(r.date, F.dateKey()))) + 1;
      const hourly = await getHourly(pastDays);
      let filled = 0;
      for (const r of todo) {
        const w = F.weatherAtTime(hourly, F.slotDate(r.date, r.slot));
        if (!w || w.temp === null) continue;
        Object.assign(r, { temp: w.temp, feels_like: w.feelsLike, humidity: w.humidity, wind: w.wind,
          weather: weatherText(w.weatherCode), eval_time: w.time, weather_source: "시간별 날씨 (나중에 채움)" });
        filled++;
      }
      if (filled) await this._save();
      return { filled, skipped: todo.length - filled };
    },

    /** 🧪 샘플 옷을 입은 것으로 남긴 기록·추천 스냅샷 지우기 (샘플을 지울 때 — 내 체감 학습이 샘플로 오염되지 않게) */
    async removeWithItems(idSet) {
      const uses = (r) => ["top_id", "bottom_id", "outer_id", "shoes_id", "dress_id"].some((k) => r && r[k] && idSet.has(r[k]))
        || Object.keys(r || {}).some((k) => k.endsWith("_id") && idSet.has(r[k]));
      const before = this.reviews.length;
      this.reviews = this.reviews.filter((r) => !uses(r));
      let snaps = 0;
      for (const [d, sn] of Object.entries(this.snapshots)) if (uses(sn)) { delete this.snapshots[d]; snaps++; }
      const n = before - this.reviews.length;
      if (n || snaps) await this._save();
      return n;
    },

    async removeReview(date, slot) {
      this.reviews = this.reviews.filter((r) => !(r.date === date && F.slotOf(r) === slot));
      await this._save();
    },

    async clearAll() {
      this.reviews = [];
      this.snapshots = {};
      await this._save();
    },

    // ---------------------------------------------------------------
    // 내보내기 / 불러오기
    // ---------------------------------------------------------------
    /** 엑셀에서 한글이 깨지지 않도록 BOM 을 붙인 CSV */
    exportCsv() { return new Blob(["﻿" + F.toCsv(this.reviews)], { type: "text/csv;charset=utf-8" }); },

    exportJson() {
      const data = { app: "weather_style_web", version: 1, exported_at: now(), snapshots: this.snapshots, reviews: this.reviews };
      return new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    },

    /**
     * 📱 휴대폰 기록 합치기 (core/phone_import.js 가 바꾼 기록) — 같은 날짜·시간대가 이미 있으면 지금 기록을 남김
     * @returns {Promise<{added:number, skipped:number}>}
     */
    async importRecords(records) {
      const have = new Set(this.reviews.map(F.recordKey));
      let added = 0, skipped = 0;
      for (const r of records || []) {
        if (!r || !r.date || !F.VERDICTS[r.verdict] || have.has(F.recordKey(r))) { skipped++; continue; }
        this.reviews.push(r);
        have.add(F.recordKey(r));
        added++;
      }
      if (added) { this.reviews.sort(F.compareRecords); await this._save(); }
      return { added, skipped };
    },

    /** 백업 파일의 기록을 합칩니다. 같은 날짜·시간대는 지금 있는 기록을 남깁니다. → { added, skipped } */
    async importJson(file) {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.reviews)) throw new Error("착용 기록 백업 파일이 아닙니다.");
      const have = new Set(this.reviews.map(F.recordKey));
      let added = 0, skipped = 0;
      for (const r of data.reviews) {
        if (!r || !r.date || !F.VERDICTS[r.verdict] || have.has(F.recordKey(r))) { skipped++; continue; }
        this.reviews.push(r);
        have.add(F.recordKey(r));
        added++;
      }
      this.reviews.sort(F.compareRecords);
      await this._save();
      return { added, skipped };
    },
  };

  WS.services.reviews = reviewStore;
})();

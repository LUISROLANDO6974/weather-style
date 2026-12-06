/* =====================================================================
 * services/prefs_store.js — 내 취향 저장 (style_prefs.json)
 *
 *   ❤️ 룩북        : 마음에 든 코디 (옷 id 묶음) → 다음 추천에서 그 옷들에 가산점
 *   👎 별로인 조합  : 다시 고르지 않을 조합 (상의|하의|겉옷|신발 id)
 *   🚫 안 입는 옷   : 종류 규칙("경량패딩" = 패딩·얇음)과 옷 하나 빼기 → 추천·구매 추천 모두에서 뺌
 *   🎯 주요 상황    : 스타일 진단·구매 추천을 어느 상황(출근·캠퍼스…) 위주로 볼지
 *
 * 저장 위치는 옷장과 같습니다 (📁 폴더 모드면 폴더의 style_prefs.json, 아니면 이 브라우저).
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const C = WS.constants;
  const FILE = "style_prefs.json";
  const wardrobe = () => WS.services.wardrobe;
  const I = () => WS.core.insight;
  const now = () => WS.services.images.localIsoSeconds();

  const empty = () => ({ avoid: [], skip_ids: [], likes: [], dislikes: [], focus_occasions: Object.keys(C.OCCASIONS), personal_color: null, answer_ratings: [] });

  function clean(d) {
    const out = empty();
    if (!d || typeof d !== "object") return out;
    if (Array.isArray(d.avoid)) out.avoid = d.avoid.filter((r) => r && C.CLOTHING_TYPES[r.type]).map((r) => ({ type: r.type, thickness: r.thickness || null, label: r.label || "" }));
    if (Array.isArray(d.skip_ids)) out.skip_ids = d.skip_ids.filter((x) => typeof x === "string");
    if (Array.isArray(d.likes)) out.likes = d.likes.filter((l) => l && l.items);
    if (Array.isArray(d.dislikes)) out.dislikes = d.dislikes.filter((x) => typeof x === "string");
    if (d.personal_color && WS.core.personalColor && WS.core.personalColor.TYPES[d.personal_color.type]) out.personal_color = d.personal_color;
    if (Array.isArray(d.answer_ratings)) out.answer_ratings = d.answer_ratings.filter((r) => r && (r.rating === 1 || r.rating === -1)).slice(-200);
    if (Array.isArray(d.focus_occasions)) {
      const f = d.focus_occasions.filter((o) => C.OCCASIONS[o]);
      if (f.length) out.focus_occasions = f;
    }
    return out;
  }

  const prefs = {
    data: empty(),

    async load() {
      let d = null;
      try { d = await wardrobe().backend.readJson(FILE); } catch (e) { /* 없으면 빈 값 */ }
      this.data = clean(d);
    },
    async _save() {
      await wardrobe().backend.writeJson(FILE, { app: "weather_style_web", version: 1, saved_at: now(), ...this.data });
    },

    // ---------------------------------------------------------------
    // 추천에 쓰는 값
    // ---------------------------------------------------------------
    /** 안 입는 옷을 뺀 옷장 */
    usableItems(items = wardrobe().items) { return I().usable(items, this.data); },
    /**
     * pickComfortOutfit 에 넘길 { bonus, avoidCombos }
     * 코디 고를 때 넘길 옵션: ❤️ 저장 코디 가산점 + 🎨 퍼스널 컬러(얼굴 가까운 옷 색) 가산점 + 👎 조합 빼기
     * items 를 안 주면 옷장 전체를 씀
     */
    pickOptions(items = null) {
      const bonus = { ...I().likeBonus(this.data.likes) };
      const pcType = this.personalType();
      const PC = WS.core.personalColor;
      const list = items || (WS.services.wardrobe && WS.services.wardrobe.items) || [];
      if (pcType && PC) {
        for (const it of list) {
          if (!PC.FACE_ROLES.includes(it.category)) continue;
          const f = PC.itemFit(it, pcType);
          if (f) bonus[it.id] = (bonus[it.id] || 0) + PC.PICK_BONUS * f;
        }
      }
      return { bonus, avoidCombos: new Set(this.data.dislikes) };
    },
    isSkipped(id) { return this.data.skip_ids.includes(id); },

    // ---------------------------------------------------------------
    // 🚫 안 입는 옷
    // ---------------------------------------------------------------
    async addAvoidRule(rule) {
      if (this.data.avoid.some((r) => r.type === rule.type && (r.thickness || null) === (rule.thickness || null))) return false;
      this.data.avoid.push({ type: rule.type, thickness: rule.thickness || null, label: rule.label || "" });
      await this._save();
      return true;
    },
    async removeAvoidRule(i) { this.data.avoid.splice(i, 1); await this._save(); },
    async skipItems(ids) {
      let n = 0;
      for (const id of ids) if (!this.data.skip_ids.includes(id)) { this.data.skip_ids.push(id); n++; }
      if (n) await this._save();
      return n;
    },
    async unskipItems(ids) {
      const before = this.data.skip_ids.length;
      this.data.skip_ids = this.data.skip_ids.filter((x) => !ids.includes(x));
      if (before !== this.data.skip_ids.length) await this._save();
      return before - this.data.skip_ids.length;
    },

    // ---------------------------------------------------------------
    // ❤️ 룩북 · 👎 별로
    // ---------------------------------------------------------------
    /** @param {{outfit:Object, dress?:Object, occasion?:string, label?:string, comfort?:number, source?:string}} p */
    async addLike(p) {
      const items = Object.fromEntries(C.OUTFIT_ROLES.filter((r) => p.outfit[r]).map((r) => [r, p.outfit[r].id]));
      const key = WS.core.comfort.comboKey(p.outfit);
      const dup = this.data.likes.find((l) => l.key === key);
      if (dup) return { added: false, like: dup };
      const like = { id: `look_${Date.now().toString(36)}`, key, saved_at: now(), occasion: p.occasion || "", label: p.label || "", comfort: p.comfort ?? null, items, dress: p.dress ? p.dress.id : null, source: p.source || "" };
      this.data.likes.unshift(like);
      this.data.dislikes = this.data.dislikes.filter((k) => k !== key);
      await this._save();
      return { added: true, like };
    },
    async removeLike(id) { this.data.likes = this.data.likes.filter((l) => l.id !== id); await this._save(); },
    async addDislike(outfit) {
      const key = WS.core.comfort.comboKey(outfit);
      if (!this.data.dislikes.includes(key)) this.data.dislikes.push(key);
      this.data.likes = this.data.likes.filter((l) => l.key !== key);
      await this._save();
    },
    async clearDislikes() { this.data.dislikes = []; await this._save(); },

    // ---------------------------------------------------------------
    // 🎨 어울리는 색 (사진 결과 한 줄 또는 직접 고름 — 사진은 저장하지 않음)
    // ---------------------------------------------------------------
    async setPersonalColor(pc) { this.data.personal_color = pc ? { ...pc, at: now() } : null; await this._save(); },
    personalType() { return this.data.personal_color ? this.data.personal_color.type : null; },

    // ---------------------------------------------------------------
    // 👍👎 AI 답변 평가 (품질 시험과 함께 보여 줌)
    // ---------------------------------------------------------------
    async rateAnswer(r) {
      this.data.answer_ratings.push({ ...r, at: now() });
      if (this.data.answer_ratings.length > 200) this.data.answer_ratings.splice(0, this.data.answer_ratings.length - 200);
      await this._save();
    },

    async setFocus(list) { this.data.focus_occasions = list.length ? list : Object.keys(C.OCCASIONS); await this._save(); },

    // ---------------------------------------------------------------
    // 🤖 개인 에이전트 기억 파일(memory_*.json) 불러오기
    //   rules  : "경량패딩(얇은 패딩)은 잘 안 입으니 고르지 않는다" → 안 입는 옷 규칙
    //   item_fixes : { 옷id: { thickness, note } } → 옷장의 두께 고치기 (화면에서 확인 후)
    // ---------------------------------------------------------------
    parseAgentMemory(mem) {
      const out = { avoid: [], fixes: [], skipped: [] };
      if (!mem || typeof mem !== "object") return out;
      const P = WS.core.chat;
      for (const r of mem.rules || []) {
        const text = String((r && r.text) || r || "");
        if (!/(안\s*입|고르지\s*않|빼|제외)/.test(text)) continue;
        const refs = P.findRefs(text).filter((x) => !x.roleOnly);
        if (!refs.length) { out.skipped.push(text); continue; }
        const ref = refs[0];
        out.avoid.push({ type: ref.types[0], thickness: ref.thickness || null, label: ref.word, from: text });
      }
      for (const [id, fix] of Object.entries(mem.item_fixes || {})) {
        if (fix && ["얇음", "중간", "두꺼움"].includes(fix.thickness)) out.fixes.push({ id, thickness: fix.thickness, note: fix.note || "" });
      }
      return out;
    },
  };

  WS.services.prefs = prefs;
})();

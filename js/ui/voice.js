/**
 * 🎤 말로 묻기 · 🔊 답 읽어 주기 — 브라우저 내장 음성 기능만 사용 (추가 설치·전송 없음)
 *
 *   WS.ui.voice.canListen()   → 이 브라우저가 음성 인식을 지원하는지 (크롬·엣지·삼성인터넷 등)
 *   WS.ui.voice.listen({ button, onText, onFinal })
 *        말하는 동안 onText(중간 글자) → 끝나면 onFinal(최종 글자). 한 번 더 누르면 멈춤.
 *   WS.ui.voice.canSpeak()    → 읽어 주기 지원 여부
 *   WS.ui.voice.speak(el)     → 말풍선의 글자(버튼 제외)를 한국어로 읽음. 다시 누르면 멈춤.
 */
(function () {
  "use strict";
  const W = typeof window !== "undefined" ? window : {};
  const Rec = W.SpeechRecognition || W.webkitSpeechRecognition || null;
  let active = null;      // 듣는 중인 인식기
  let speakingEl = null;  // 읽는 중인 말풍선

  function canListen() { return !!Rec; }
  function canSpeak() { return !!(W.speechSynthesis && W.SpeechSynthesisUtterance); }

  function stopListening() {
    if (active) { try { active.stop(); } catch (e) { /* 이미 멈춤 */ } }
  }

  function listen({ button = null, onText = () => {}, onFinal = () => {}, onError = null } = {}) {
    if (!Rec) return false;
    if (active) { stopListening(); return false; }   // 듣는 중에 다시 누르면 멈춤
    const r = new Rec();
    r.lang = "ko-KR";
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let finalText = "";
    let sent = false;
    const mark = (on) => {
      if (!button) return;
      button.classList.toggle("recording", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      button.textContent = on ? "⏺" : "🎤";
      button.title = on ? "듣는 중 — 다시 누르면 멈춰요" : "말로 물어보기";
    };
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      onText((finalText + interim).trim());
    };
    r.onerror = (e) => {
      const msg = e && e.error === "not-allowed" ? "마이크 권한이 꺼져 있어요. 주소창 왼쪽 자물쇠에서 마이크를 허용해 주세요."
        : e && e.error === "no-speech" ? "말소리가 안 들렸어요. 다시 눌러 말해 보세요."
        : e && e.error === "network" ? "음성 인식 서버에 연결되지 않았어요 (인터넷 확인)."
        : "음성 인식이 멈췄어요.";
      if (onError) onError(msg); else if (WS.ui.toast) WS.ui.toast(msg);
    };
    r.onend = () => {
      active = null;
      mark(false);
      if (!sent && finalText.trim()) { sent = true; onFinal(finalText.trim()); }
    };
    try { r.start(); } catch (e) { active = null; return false; }
    active = r;
    mark(true);
    return true;
  }

  /** 말풍선에서 읽을 글자만 — 버튼·사진·시간 표시는 빼고 */
  function textOf(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll("button, .speak-btn, .msg-time, .rate-row, img, .chips, script, style").forEach((x) => x.remove());
    // 칸마다 띄어 읽기 ('맨투맨두꺼움' → '맨투맨 두꺼움')
    c.querySelectorAll("p, div, li, span, b, strong, small, a, h3, h4, summary, td, th").forEach((x) => x.after(" "));
    return (c.textContent || "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ")   // 이모지는 읽지 않음
      .replace(/\s+/g, " ").trim();
  }

  function speak(el) {
    if (!canSpeak() || !el) return false;
    const synth = W.speechSynthesis;
    const again = speakingEl === el && (synth.speaking || synth.pending);
    synth.cancel();
    speakingEl = null;
    if (again) return false;                      // 같은 말풍선을 다시 누르면 멈춤
    const text = textOf(el).slice(0, 1200);
    if (!text) return false;
    const u = new W.SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = 1.05;
    const ko = (synth.getVoices() || []).find((v) => /^ko/i.test(v.lang));
    if (ko) u.voice = ko;
    u.onend = u.onerror = () => { if (speakingEl === el) speakingEl = null; };
    speakingEl = el;
    synth.speak(u);
    return true;
  }

  WS.ui.voice = { canListen, canSpeak, listen, stopListening, speak, textOf };
})();

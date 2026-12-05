/* =====================================================================
 * ui/dom.js — 화면 부품을 만드는 작은 도구들 (Streamlit 의 st.button, st.columns 같은 역할)
 *
 *   h("div", {class: "card"}, "글자", 다른요소)   → <div class="card">글자…</div>
 *   ui.alert("warn", "우산 추천")                  → 노란 안내 상자
 *   ui.details("제목", 내용, true)                 → 접었다 펴는 상자
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  WS.ui = WS.ui || {};

  /** 요소 만들기. props 의 on* 은 이벤트, 나머지는 속성. 글자는 자동으로 안전하게(태그 해석 없이) 넣습니다. */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    const late = {};
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style" && typeof v === "object") {
        for (const [prop, val] of Object.entries(v)) {
          if (prop.startsWith("--")) el.style.setProperty(prop, val);   // CSS 변수 (예: 날씨 띠 색)
          else el.style[prop] = val;
        }
      }
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "value" || k === "checked" || k === "selected") late[k] = v;   // 자식(option)을 넣은 뒤 지정
      else if (k === "disabled" || k === "multiple" || k === "open") el[k] = Boolean(v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    append(el, children);
    Object.assign(el, late);
    return el;
  }

  function append(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  /** 내용 통째로 바꾸기 (null 은 건너뛰고, 배열 안의 배열도 펼쳐서 넣음) */
  function setChildren(el, ...children) {
    el.replaceChildren();
    return append(el, children);
  }

  /** '**굵게**' 표시를 굵은 글씨로 바꾼 줄 */
  function rich(text, tag = "span", props = {}) {
    const parts = String(text).split("**");
    return h(tag, props, parts.map((p, i) => (i % 2 ? h("strong", {}, p) : p)));
  }

  const caption = (text) => rich(text, "p", { class: "caption" });
  const alert = (kind, text) => rich(text, "div", { class: `alert alert-${kind}` });

  function details(summary, content, open = false) {
    return h("details", { class: "details", open }, h("summary", {}, summary), h("div", { class: "details-body" }, content));
  }

  function metric(label, value) {
    return h("div", { class: "metric" }, h("div", { class: "metric-label" }, label), h("div", { class: "metric-value" }, value));
  }

  function button(label, onClick, { kind = "secondary", disabled = false, title = null, small = false } = {}) {
    return h("button", { class: `btn btn-${kind}${small ? " btn-sm" : ""}`, type: "button", disabled, title, onclick: onClick }, label);
  }

  function linkButton(label, url) {
    return h("a", { class: "btn btn-secondary btn-sm", href: url, target: "_blank", rel: "noopener noreferrer" }, label);
  }

  function select(options, value, onChange, { label = null, format = (x) => x, id = null } = {}) {
    const sel = h("select", { id, value, onchange: (e) => onChange(e.target.value) },
      options.map((o) => h("option", { value: o }, format(o))));
    return label ? h("label", { class: "field" }, h("span", { class: "field-label" }, label), sel) : sel;
  }

  function checkbox(labelText, checked, onChange, { help = null } = {}) {
    return h("label", { class: "check", title: help },
      h("input", { type: "checkbox", checked, onchange: (e) => onChange(e.target.checked) }), h("span", {}, labelText));
  }

  /** 진행 막대: el.set(0~1, "글자") */
  function progress() {
    const bar = h("div", { class: "progress-fill" });
    const text = h("div", { class: "progress-text" });
    const el = h("div", { class: "progress" }, h("div", { class: "progress-track" }, bar), text);
    el.set = (ratio, msg = "") => { bar.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`; text.textContent = msg; };
    return el;
  }

  /** 표: rows = [{열이름: 값}] */
  function table(rows, { columns = null } = {}) {
    if (!rows.length) return caption("데이터가 없습니다.");
    const cols = columns || Object.keys(rows[0]);
    return h("div", { class: "table-wrap" }, h("table", { class: "table" },
      h("thead", {}, h("tr", {}, cols.map((c) => h("th", {}, c)))),
      h("tbody", {}, rows.map((r) => h("tr", {}, cols.map((c) => h("td", {}, r[c] === null || r[c] === undefined ? "-" : String(r[c]))))))));
  }

  /**
   * 탭(가로 버튼) — 선택한 탭 번호는 stateObj[key] 에 기억합니다.
   * @param {string[]} labels @param {(i:number)=>Node} renderPanel
   */
  function tabs(labels, renderPanel, stateObj, key) {
    let current = Math.min(stateObj[key] || 0, labels.length - 1);
    const panel = h("div", { class: "subtab-panel" });
    const buttons = labels.map((l, i) => h("button", {
      class: `subtab${i === current ? " active" : ""}`, type: "button",
      onclick: () => {
        current = i; stateObj[key] = i;
        buttons.forEach((b, j) => b.classList.toggle("active", j === i));
        panel.replaceChildren(renderPanel(i));
      },
    }, l));
    panel.appendChild(renderPanel(current));
    return h("div", { class: "subtabs" }, h("div", { class: "subtab-nav" }, buttons), panel);
  }

  /** 여러 줄 글 → '- '로 시작하는 줄은 목록, 나머지는 문단 */
  function textBlock(text) {
    const lines = String(text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    let list = null;
    for (const line of lines) {
      const m = line.match(/^[-*•]\s+(.*)$/);
      if (m) { if (!list) { list = h("ul", { class: "list" }); out.push(list); } list.appendChild(rich(m[1], "li")); }
      else { list = null; out.push(rich(line.replace(/^#+\s*/, ""), "p")); }
    }
    return h("div", { class: "text-block" }, out);
  }

  /** 잠깐 떴다 사라지는 알림 */
  function toast(text) {
    document.querySelectorAll(".toast").forEach((old) => old.remove());   // 알림이 겹쳐 보이지 않게 새 것만
    const t = h("div", { class: "toast" }, text);
    document.body.appendChild(t);
    setTimeout(() => t.classList.add("show"), 10);
    setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 2600);
  }

  const spinner = (text) => h("div", { class: "spinner-line" }, h("span", { class: "spinner" }), text);
  const fmt = (v, digits = 1) => (v === null || v === undefined || Number.isNaN(v) ? "-" : Number(v).toFixed(digits));
  const errText = (e) => String((e && e.message) || e);

  Object.assign(WS.ui, { h, append, setChildren, rich, caption, alert, details, metric, button, linkButton, select, checkbox, progress, table, tabs, textBlock, toast, spinner, fmt, errText });
})();

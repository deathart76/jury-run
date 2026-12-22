"use strict";
// 미리보기 화면 검사용 아주 작은 DOM + CSS 모델.
// 라운드 13~15: "숨겨져 있지 않다" 검사를 "#id 규칙의 네 속성"으로 좁게 만들었더니 조상 클래스, 런타임 style 대입, 화면 밖, 투명 글자, 1px 클리핑이
// 전부 통과했다(표기를 하나씩 막는 패치가 4라운드째 반복). 그래서 표기가 아니라 모델을 만든다:
//   - HTML 을 트리로 읽는다(부모·자식, id, class, style 속성, hidden 속성).
//   - <style> 규칙을 읽어 선택자(태그·#id·.class·[속성]·자손·자식 결합자)가 맞는 원소에 특이성 순서로 입힌다. @media 안의 규칙도 적용되는 것으로 본다(보수적).
//   - 스크립트가 런타임에 바꾸는 style·classList·className·setAttribute·hidden 을 같은 원소 노드에 기록한다.
//   - 원소와 조상의 계산값으로 "사람이 볼 수 있는가"를 판정한다(display·visibility·opacity·font-size·크기+넘침·화면 밖·투명 글자·clip).
// 모델이 모르는 선택자·결합자·가상 클래스는 `unsupported` 에 모아 검사가 실패하게 한다(모르는 규칙이 조용히 무시되는 것을 막는다).
// 레이아웃(흐름·실제 폭)은 계산하지 않는다. 선언된 값만 본다.

const VOID = new Set(["meta", "link", "input", "br", "img", "hr", "source"]);

function kebab(name) { return name.replace(/[A-Z]/g, c => "-" + c.toLowerCase()); }

function parseDecls(body) {
  const out = {};
  for (const part of body.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    let value = part.slice(i + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    value = value.replace(/!\s*important\s*$/i, "").trim();
    out[part.slice(0, i).trim().toLowerCase()] = { value: value.toLowerCase(), important };
  }
  return out;
}

function parseHtml(text) {
  const root = { tag: "#root", attrs: {}, classes: new Set(), children: [], parent: null, runtime: {}, inline: {} };
  const stack = [root], byId = new Map(), styles = [];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g;
  let m, last = 0;
  while ((m = re.exec(text))) {
    if (m[0].startsWith("<!--")) continue;
    const [, closing, rawTag, rawAttrs] = m;
    const tag = rawTag.toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    if (tag === "style" || tag === "script") {
      const end = text.indexOf("</" + tag, re.lastIndex);
      const body = text.slice(re.lastIndex, end < 0 ? text.length : end);
      if (tag === "style") styles.push(body);
      re.lastIndex = end < 0 ? text.length : end;
      continue;
    }
    const attrs = {};
    for (const a of rawAttrs.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1].toLowerCase()] = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : "";
    const node = { tag, attrs, classes: new Set((attrs.class || "").split(/\s+/).filter(Boolean)), children: [], parent: stack[stack.length - 1], runtime: {}, inline: attrs.style ? parseDecls(attrs.style) : {} };
    node.parent.children.push(node);
    if (attrs.id) byId.set(attrs.id, node);
    if (!VOID.has(tag) && !/\/\s*$/.test(rawAttrs)) stack.push(node);
    last = re.lastIndex;
  }
  void last;
  return { root, byId, styles };
}

// ── CSS ──
function parseCss(sources) {
  const rules = [], unsupported = new Set();
  let order = 0;
  const walk = css => {
    css = css.replace(/\/\*[\s\S]*?\*\//g, "");
    let i = 0;
    while (i < css.length) {
      const open = css.indexOf("{", i);
      if (open < 0) break;
      const head = css.slice(i, open).trim();
      // 짝이 맞는 닫는 중괄호 찾기
      let depth = 1, j = open + 1;
      while (j < css.length && depth) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++; }
      const body = css.slice(open + 1, j - 1);
      i = j;
      if (head.startsWith("@media") || head.startsWith("@supports")) { walk(body); continue; }   // 조건은 보지 않고 적용되는 것으로 본다
      if (head.startsWith("@")) continue;                                                    // @keyframes·@font-face 등은 화면 숨김과 무관
      const decls = parseDecls(body);
      for (const sel of head.split(",")) {
        const parsed = parseSelector(sel.trim(), unsupported);
        if (parsed) rules.push({ sel: sel.trim(), parts: parsed.parts, spec: parsed.spec, decls, order: order++ });
      }
    }
  };
  for (const s of sources) walk(s);
  return { rules, unsupported: [...unsupported] };
}

function parseSelector(sel, unsupported) {
  if (!sel) return null;
  if (/[+~]/.test(sel.replace(/\[[^\]]*\]/g, ""))) { unsupported.add(sel); return null; }
  const tokens = sel.replace(/\s*>\s*/g, " > ").trim().split(/\s+/);
  const parts = []; let combinator = " "; const spec = [0, 0, 0];
  for (const t of tokens) {
    if (t === ">") { combinator = ">"; continue; }
    const c = { combinator, tag: null, id: null, classes: [], attrs: [] };
    let rest = t;
    const tagM = /^([a-zA-Z][\w-]*|\*)/.exec(rest);
    if (tagM) { c.tag = tagM[1] === "*" ? null : tagM[1].toLowerCase(); if (c.tag) spec[2]++; rest = rest.slice(tagM[1].length); }
    while (rest) {
      let mm;
      if ((mm = /^#([\w-]+)/.exec(rest))) { c.id = mm[1]; spec[0]++; }
      else if ((mm = /^\.([\w-]+)/.exec(rest))) { c.classes.push(mm[1]); spec[1]++; }
      else if ((mm = /^\[([\w:-]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]/.exec(rest))) {
        if (mm[2] && mm[2] !== "=") { unsupported.add(sel); return null; }
        c.attrs.push({ name: mm[1].toLowerCase(), value: mm[3] !== undefined ? mm[3] : mm[4] !== undefined ? mm[4] : mm[5] }); spec[1]++;
      } else if ((mm = /^:(hover|active|focus|focus-visible|visited|disabled)\b/.exec(rest))) { c.never = true; spec[1]++; }   // 상호작용 상태: 평소 화면에는 적용되지 않는다
      else { unsupported.add(sel); return null; }
      rest = rest.slice(mm[0].length);
    }
    parts.push(c); combinator = " ";
  }
  return { parts, spec };
}

function matchesCompound(node, c) {
  if (c.never) return false;
  if (c.tag && node.tag !== c.tag) return false;
  if (c.id && node.attrs.id !== c.id) return false;
  for (const k of c.classes) if (!node.classes.has(k)) return false;
  for (const a of c.attrs) {
    const have = node.attrs[a.name];
    if (have === undefined) return false;
    if (a.value !== undefined && have !== a.value) return false;
  }
  return true;
}
function matches(node, parts) {
  const test = (n, idx) => {
    if (!n || n.tag === "#root" || !matchesCompound(n, parts[idx])) return false;
    if (idx === 0) return true;
    const comb = parts[idx].combinator;
    if (comb === ">") return test(n.parent, idx - 1);
    for (let p = n.parent; p && p.tag !== "#root"; p = p.parent) if (test(p, idx - 1)) return true;
    return false;
  };
  return test(node, parts.length - 1);
}

// ── 모델 ──
function createModel(htmlText) {
  const { root, byId, styles } = parseHtml(htmlText);
  const css = parseCss(styles);
  const specCmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

  function declared(node) {
    // 규칙(특이성·순서) → 인라인 → 런타임 → !important 규칙 순으로 덮는다.
    const out = {};
    const matched = css.rules.filter(r => matches(node, r.parts)).sort((a, b) => specCmp(a.spec, b.spec) || a.order - b.order);
    for (const r of matched) for (const [k, d] of Object.entries(r.decls)) if (!d.important) out[k] = d.value;
    for (const [k, d] of Object.entries(node.inline)) out[k] = d.value;
    for (const [k, v] of Object.entries(node.runtime)) out[k] = String(v).toLowerCase();
    for (const r of matched) for (const [k, d] of Object.entries(r.decls)) if (d.important) out[k] = d.value;
    if (node.attrs.hidden !== undefined && node.attrs.hidden !== "false") out.display = "none";
    return out;
  }
  const chain = node => { const list = []; for (let n = node; n && n.tag !== "#root"; n = n.parent) list.push(n); return list.reverse(); };   // 위에서 아래로
  const px = v => { const m = /^(-?[\d.]+)(px|rem|em|pt|vw|vh|%)?$/.exec(String(v || "").trim()); if (!m) return null; const n = Number(m[1]); return m[2] === "rem" || m[2] === "em" ? n * 16 : m[2] === "pt" ? n * 4 / 3 : n; };
  const alphaOf = v => { v = String(v || ""); if (v === "transparent") return 0; const m = /^(?:rgba|hsla)\(([^)]*)\)$/.exec(v); if (!m) return 1; const p = m[1].split(/[,/ ]+/).filter(Boolean); return p.length >= 4 ? Number(p[3]) : 1; };

  function computed(node) {
    const list = chain(node);
    let visibility = "visible", fontSize = 16, color = "#000", opacity = 1;
    for (const n of list) {
      const d = declared(n);
      if (d.visibility) visibility = d.visibility;
      if (d["font-size"]) { const f = px(d["font-size"]); if (f !== null) fontSize = /%$/.test(d["font-size"]) ? fontSize * f / 100 : /em$/.test(d["font-size"]) ? fontSize * f / 16 : f; }
      if (d.color) color = d.color;
      if (d.opacity !== undefined && Number.isFinite(Number(d.opacity))) opacity *= Number(d.opacity);
    }
    return Object.assign({}, declared(node), { visibility, fontSize, color, opacity });
  }

  // 사람이 볼 수 없는 이유(없으면 null). 원소 자신과 모든 조상을 본다.
  function hiddenReason(node) {
    const list = chain(node), self = computed(node);
    if (self.visibility === "hidden" || self.visibility === "collapse") return "visibility:" + self.visibility;
    if (self.opacity <= 0.05) return "opacity(조상 곱) " + self.opacity.toFixed(3);
    if (self.fontSize <= 0.5) return "font-size " + self.fontSize;
    if (alphaOf(self.color) <= 0.05) return "글자색 투명 " + self.color;
    for (const n of list) {
      const d = declared(n);
      const where = n === node ? "" : "(조상 " + n.tag + (n.attrs.id ? "#" + n.attrs.id : "") + ") ";
      if (d.display === "none") return where + "display:none";
      if (d["content-visibility"] === "hidden") return where + "content-visibility:hidden";
      const w = px(d.width), h = px(d.height), mw = px(d["max-width"]), mh = px(d["max-height"]);
      const clips = /hidden|clip/.test(d.overflow || "") || /hidden|clip/.test(d["overflow-x"] || "") || /hidden|clip/.test(d["overflow-y"] || "");
      if ((w !== null && w <= 1 || h !== null && h <= 1 || mw !== null && mw <= 1 || mh !== null && mh <= 1) && (clips || n === node)) return where + "크기 ≤1px (" + [d.width, d.height, d["max-width"], d["max-height"]].filter(Boolean).join("/") + ")";
      if (/inset\(\s*(5\d|[6-9]\d|100)%/.test(d["clip-path"] || "") || /rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(d.clip || "")) return where + "clip";
      if (/fixed|absolute/.test(d.position || "")) {
        for (const side of ["left", "right", "top", "bottom"]) { const v = px(d[side]); if (v !== null && (v <= -500 || v >= 20000)) return where + side + ":" + d[side] + " (화면 밖)"; }
      }
      const ti = px(d["text-indent"]); if (ti !== null && ti <= -500) return where + "text-indent " + d["text-indent"];
      const ml = px(d["margin-left"]), mt = px(d["margin-top"]); if ((ml !== null && ml <= -500) || (mt !== null && mt <= -500)) return where + "큰 음수 여백";
      const tr = /translate[xy3d]*\(\s*(-?[\d.]+)px(?:\s*,\s*(-?[\d.]+)px)?/.exec(d.transform || ""); if (tr && (Math.abs(Number(tr[1])) >= 500 || Math.abs(Number(tr[2] || 0)) >= 500)) return where + "transform " + d.transform;
      if (/scale\(\s*0(\.0*)?\s*[,)]/.test(d.transform || "")) return where + "transform " + d.transform;
    }
    return null;
  }

  return { root, byId, unsupported: css.unsupported, rules: css.rules.length, computed, hiddenReason, declared };
}

// 스크립트가 쓰는 가짜 원소: 노드에 style·class·속성 변경을 그대로 기록한다.
function createElementApi(model) {
  const wrappers = new Map();
  const make = node => {
    if (wrappers.has(node)) return wrappers.get(node);
    const styleStore = node.runtime;
    const style = new Proxy({}, {
      get(_, key) {
        if (key === "setProperty") return (name, value) => { styleStore[name.toLowerCase()] = String(value); };
        if (key === "removeProperty") return name => { delete styleStore[name.toLowerCase()]; };
        if (key === "getPropertyValue") return name => styleStore[name.toLowerCase()] || "";
        if (key === "cssText") return Object.entries(styleStore).map(([k, v]) => k + ": " + v).join("; ");
        return styleStore[kebab(String(key))] || "";
      },
      set(_, key, value) {
        if (key === "cssText") { for (const k of Object.keys(styleStore)) delete styleStore[k]; for (const [k, d] of Object.entries(parseDecls(String(value)))) styleStore[k] = d.value; return true; }
        styleStore[kebab(String(key))] = String(value); return true;
      }
    });
    const classList = {
      add: (...c) => c.forEach(x => node.classes.add(x)), remove: (...c) => c.forEach(x => node.classes.delete(x)),
      toggle: (c, force) => { const on = force === undefined ? !node.classes.has(c) : !!force; if (on) node.classes.add(c); else node.classes.delete(c); return on; },
      contains: c => node.classes.has(c)
    };
    const el = {
      node, style, classList, textContent: "", value: "", clientWidth: 800, clientHeight: 600, width: 800, height: 600, listeners: {}, children: [], firstChild: null, lastChild: null,
      get id() { return node.attrs.id || ""; },
      get className() { return [...node.classes].join(" "); },
      set className(v) { node.classes = new Set(String(v).split(/\s+/).filter(Boolean)); node.attrs.class = String(v); },
      get hidden() { return node.attrs.hidden !== undefined && node.attrs.hidden !== "false"; },
      set hidden(v) { if (v) node.attrs.hidden = ""; else delete node.attrs.hidden; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(name, value) {
        name = String(name).toLowerCase();
        if (name === "style") { for (const k of Object.keys(styleStore)) delete styleStore[k]; for (const [k, d] of Object.entries(parseDecls(String(value)))) styleStore[k] = d.value; }
        else if (name === "class") { node.classes = new Set(String(value).split(/\s+/).filter(Boolean)); node.attrs.class = String(value); }
        else node.attrs[name] = String(value);
      },
      getAttribute(name) { return node.attrs[String(name).toLowerCase()] === undefined ? null : node.attrs[String(name).toLowerCase()]; },
      removeAttribute(name) { name = String(name).toLowerCase(); if (name === "style") for (const k of Object.keys(styleStore)) delete styleStore[k]; else if (name === "class") node.classes = new Set(); else delete node.attrs[name]; },
      getContext() { return null; },
      appendChild(child) { this.children.push(child); this.firstChild = this.children[0]; this.lastChild = child; if (child.node) { child.node.parent = node; node.children.push(child.node); } return child; }
    };
    wrappers.set(node, el);
    return el;
  };
  return {
    byId: id => { const n = model.byId.get(id); return n ? make(n) : null; },
    create: tag => make({ tag: String(tag).toLowerCase(), attrs: {}, classes: new Set(), children: [], parent: null, runtime: {}, inline: {} }),
    body: () => { const find = n => n.tag === "body" ? n : n.children.map(find).find(Boolean); const b = find(model.root); return b ? make(b) : null; }
  };
}

module.exports = { createModel, createElementApi, parseHtml, parseCss };

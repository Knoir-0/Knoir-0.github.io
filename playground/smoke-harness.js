'use strict';

// Shared pure-Node VM + DOM + Canvas + deterministic clock harness for Playground Arcade smoke tests.
// Runs completely offline inside restricted sandboxes (no browser binary, no TCP ports, no /tmp writes).

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function decodeEntities(str) {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&times;/g, '×')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function camelToKebab(s) {
  return String(s).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

function kebabToCamel(s) {
  return String(s).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

// --- Lightweight CSS selector matcher ----------------------------------------
function splitSelectorList(sel) {
  const parts = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function tokenizeComplexSelector(sel) {
  // Returns array of { compound, combinator } from left to right.
  const tokens = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  let pendingComb = null;
  const s = sel.trim();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '(') { depth++; cur += ch; continue; }
    if (ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); cur += ch; continue; }
    if (depth === 0 && (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n')) {
      if (cur) {
        tokens.push({ compound: cur, combinator: pendingComb });
        cur = '';
        pendingComb = null;
      }
      if (ch === '>') pendingComb = '>';
      else if (pendingComb !== '>') pendingComb = ' ';
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push({ compound: cur, combinator: pendingComb });
  return tokens;
}

function matchesCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  let i = 0;
  const len = compound.length;
  while (i < len) {
    const ch = compound[i];
    if (ch === '*') {
      i++;
    } else if (ch === '#') {
      i++;
      let start = i;
      while (i < len && /[\w-]/.test(compound[i])) i++;
      if (el.id !== compound.slice(start, i)) return false;
    } else if (ch === '.') {
      i++;
      let start = i;
      while (i < len && /[\w-]/.test(compound[i])) i++;
      if (!el.classList.contains(compound.slice(start, i))) return false;
    } else if (ch === '[') {
      i++;
      let end = compound.indexOf(']', i);
      if (end === -1) return false;
      const expr = compound.slice(i, end).trim();
      i = end + 1;
      const m = expr.match(/^([\w-]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/);
      if (!m) return false;
      const attrName = m[1].toLowerCase();
      const op = m[2];
      const expected = m[3] ?? m[4] ?? (m[5] ? m[5].trim() : undefined);
      const has = el.hasAttribute(attrName);
      if (!op) {
        if (!has) return false;
      } else {
        if (!has) return false;
        const actual = el.getAttribute(attrName);
        if (op === '=' && actual !== expected) return false;
        if (op === '^=' && !actual.startsWith(expected)) return false;
        if (op === '$=' && !actual.endsWith(expected)) return false;
        if (op === '*=' && !actual.includes(expected)) return false;
        if (op === '~=' && !actual.split(/\s+/).includes(expected)) return false;
      }
    } else if (ch === ':') {
      i++;
      let start = i;
      while (i < len && /[\w-]/.test(compound[i])) i++;
      const pseudo = compound.slice(start, i).toLowerCase();
      let arg = '';
      if (compound[i] === '(') {
        let depth = 1;
        i++;
        const aStart = i;
        while (i < len && depth > 0) {
          if (compound[i] === '(') depth++;
          else if (compound[i] === ')') depth--;
          if (depth > 0) i++;
        }
        arg = compound.slice(aStart, i);
        i++; // skip ')'
      }
      if (pseudo === 'not') {
        if (matchesSelector(el, arg)) return false;
      } else if (pseudo === 'first-child') {
        if (!el.parentNode || el.parentNode.children[0] !== el) return false;
      } else if (pseudo === 'last-child') {
        if (!el.parentNode || el.parentNode.children[el.parentNode.children.length - 1] !== el) return false;
      } else if (pseudo === 'disabled') {
        if (!el.disabled) return false;
      } else if (pseudo === 'enabled') {
        if (el.disabled) return false;
      } else if (pseudo === 'checked') {
        if (!el.checked) return false;
      } else if (pseudo === 'hidden') {
        if (!el.hidden) return false;
      }
    } else {
      let start = i;
      while (i < len && /[\w-]/.test(compound[i])) i++;
      if (i === start) return false;
      const tag = compound.slice(start, i).toUpperCase();
      if (el.tagName !== tag) return false;
    }
  }
  return true;
}

function matchesComplex(el, tokens, idx) {
  if (!el || el.nodeType !== 1) return false;
  if (!matchesCompound(el, tokens[idx].compound)) return false;
  if (idx === 0) return true;
  const comb = tokens[idx].combinator;
  if (comb === '>') {
    return matchesComplex(el.parentNode, tokens, idx - 1);
  }
  let p = el.parentNode;
  while (p && p.nodeType === 1) {
    if (matchesComplex(p, tokens, idx - 1)) return true;
    p = p.parentNode;
  }
  return false;
}

function matchesSelector(el, selector) {
  if (!selector || !el || el.nodeType !== 1) return false;
  const list = splitSelectorList(selector);
  for (const item of list) {
    const tokens = tokenizeComplexSelector(item);
    if (tokens.length && matchesComplex(el, tokens, tokens.length - 1)) return true;
  }
  return false;
}

// --- Canvas 2D Context Stub --------------------------------------------------
function makeCanvasCtx(canvas) {
  const noop = () => {};
  const grad = () => ({ addColorStop: noop });
  const ctx = {
    canvas,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'ltr',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    filter: 'none',
    _lineDash: [],
    save: noop,
    restore: noop,
    scale: noop,
    rotate: noop,
    translate: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    isPointInPath: () => false,
    isPointInStroke: () => false,
    fillText: noop,
    strokeText: noop,
    measureText: (txt) => ({ width: String(txt ?? '').length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    drawImage: noop,
    createImageData: (w, h) => ({ width: w || 1, height: h || 1, data: new Uint8ClampedArray((w || 1) * (h || 1) * 4) }),
    getImageData: (x, y, w, h) => ({ width: w || 1, height: h || 1, data: new Uint8ClampedArray((w || 1) * (h || 1) * 4) }),
    putImageData: noop,
    createLinearGradient: grad,
    createRadialGradient: grad,
    createConicGradient: grad,
    createPattern: () => ({ setTransform: noop }),
    setLineDash(arr) { this._lineDash = Array.isArray(arr) ? [...arr] : []; },
    getLineDash() { return [...this._lineDash]; },
  };
  return ctx;
}

// --- Event Class -------------------------------------------------------------
class FakeEvent {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = init.bubbles ?? false;
    this.cancelable = init.cancelable ?? true;
    this.defaultPrevented = false;
    this._stopped = false;
    this._stoppedImmediate = false;
    this.target = init.target || null;
    this.currentTarget = null;
    this.timeStamp = init.timeStamp ?? 0;
    for (const [k, v] of Object.entries(init)) {
      if (!(k in this)) this[k] = v;
    }
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this._stopped = true;
  }
  stopImmediatePropagation() {
    this._stopped = true;
    this._stoppedImmediate = true;
  }
}

// --- EventTarget Helper ------------------------------------------------------
function addListenerImpl(map, type, fn, opts) {
  if (typeof fn !== 'function') return;
  const once = !!(opts && typeof opts === 'object' && opts.once);
  const capture = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
  if (!map.has(type)) map.set(type, []);
  const list = map.get(type);
  if (!list.some((item) => item.fn === fn && item.capture === capture)) {
    list.push({ fn, once, capture });
  }
}

function removeListenerImpl(map, type, fn, opts) {
  const list = map.get(type);
  if (!list) return;
  const capture = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
  const idx = list.findIndex((item) => item.fn === fn && item.capture === capture);
  if (idx !== -1) list.splice(idx, 1);
}

function fireListenersOn(target, map, ev) {
  const list = map.get(ev.type);
  if (!list || !list.length) return;
  ev.currentTarget = target;
  for (const entry of [...list]) {
    if (entry.once) {
      const idx = list.indexOf(entry);
      if (idx !== -1) list.splice(idx, 1);
    }
    entry.fn.call(target, ev);
    if (ev._stoppedImmediate) break;
  }
}

// --- Fake DOM Element --------------------------------------------------------
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName || 'DIV').toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this._text = '';
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = new Map();
    this._ctx = null;
    this._blurCount = 0;
    this._focusCount = 0;
    this._rect = null;

    this.id = '';
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.value = '';
    this.href = '';
    this.type = '';
    this.tabIndex = -1;
    this.title = '';

    if (this.tagName === 'CANVAS') {
      this._width = 300;
      this._height = 150;
    }

    const styleStore = {};
    this.style = new Proxy(styleStore, {
      get(target, prop) {
        if (prop === 'setProperty') return (k, v) => { target[k] = String(v); target[kebabToCamel(k)] = String(v); };
        if (prop === 'getPropertyValue') return (k) => target[k] ?? target[kebabToCamel(k)] ?? '';
        if (prop === 'removeProperty') return (k) => { delete target[k]; delete target[kebabToCamel(k)]; };
        if (prop === 'cssText') return target._cssText || '';
        return target[prop] ?? '';
      },
      set(target, prop, val) {
        if (prop === 'cssText') {
          target._cssText = String(val);
          for (const part of String(val).split(';')) {
            const colon = part.indexOf(':');
            if (colon > 0) {
              const k = part.slice(0, colon).trim();
              const v = part.slice(colon + 1).trim();
              target[k] = v;
              target[kebabToCamel(k)] = v;
            }
          }
          return true;
        }
        target[prop] = val == null ? '' : String(val);
        return true;
      },
    });

    const el = this;
    this.classList = {
      add(...cs) {
        for (const c of cs) {
          if (c) el._classes.add(String(c));
        }
        el._syncClassAttr();
      },
      remove(...cs) {
        for (const c of cs) el._classes.delete(String(c));
        el._syncClassAttr();
      },
      toggle(c, force) {
        const s = String(c);
        const on = force === undefined ? !el._classes.has(s) : !!force;
        if (on) el._classes.add(s);
        else el._classes.delete(s);
        el._syncClassAttr();
        return on;
      },
      contains(c) {
        return el._classes.has(String(c));
      },
      replace(a, b) {
        if (!el._classes.has(String(a))) return false;
        el._classes.delete(String(a));
        el._classes.add(String(b));
        el._syncClassAttr();
        return true;
      },
      get length() {
        return el._classes.size;
      },
      [Symbol.iterator]() {
        return el._classes.values();
      },
      toString() {
        return [...el._classes].join(' ');
      },
    };

    this.dataset = new Proxy({}, {
      get(_, prop) {
        if (typeof prop === 'symbol') return undefined;
        return el._attrs.get('data-' + camelToKebab(prop));
      },
      set(_, prop, val) {
        el._attrs.set('data-' + camelToKebab(prop), String(val));
        return true;
      },
      deleteProperty(_, prop) {
        el._attrs.delete('data-' + camelToKebab(prop));
        return true;
      },
      has(_, prop) {
        return el._attrs.has('data-' + camelToKebab(prop));
      },
      ownKeys() {
        const out = [];
        for (const k of el._attrs.keys()) {
          if (k.startsWith('data-')) out.push(kebabToCamel(k.slice(5)));
        }
        return out;
      },
      getOwnPropertyDescriptor(_, prop) {
        const k = 'data-' + camelToKebab(prop);
        if (!el._attrs.has(k)) return undefined;
        return { configurable: true, enumerable: true, value: el._attrs.get(k) };
      },
    });
  }

  _syncClassAttr() {
    const val = [...this._classes].join(' ');
    if (val) this._attrs.set('class', val);
    else this._attrs.delete('class');
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get childNodes() {
    return this.children;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get lastChild() {
    return this.children[this.children.length - 1] || null;
  }

  get nextElementSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
  }

  get previousElementSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx > 0 ? this.parentNode.children[idx - 1] : null;
  }

  get className() {
    return [...this._classes].join(' ');
  }

  set className(val) {
    this._classes.clear();
    for (const part of String(val || '').trim().split(/\s+/)) {
      if (part) this._classes.add(part);
    }
    this._syncClassAttr();
  }

  get width() {
    if (this.tagName === 'CANVAS') return this._width;
    return Number(this._attrs.get('width')) || 0;
  }

  set width(v) {
    const n = Number(v) || 0;
    if (this.tagName === 'CANVAS') this._width = n;
    this._attrs.set('width', String(n));
  }

  get height() {
    if (this.tagName === 'CANVAS') return this._height;
    return Number(this._attrs.get('height')) || 0;
  }

  set height(v) {
    const n = Number(v) || 0;
    if (this.tagName === 'CANVAS') this._height = n;
    this._attrs.set('height', String(n));
  }

  get offsetWidth() {
    if (this.hidden || this.style.display === 'none') return 0;
    if (this._rect) return this._rect.width;
    if (this.tagName === 'CANVAS') return this._width || 600;
    return 800;
  }

  get offsetHeight() {
    if (this.hidden || this.style.display === 'none') return 0;
    if (this._rect) return this._rect.height;
    if (this.tagName === 'CANVAS') return this._height || 600;
    return 600;
  }

  get clientWidth() { return this.offsetWidth; }
  get clientHeight() { return this.offsetHeight; }
  get scrollWidth() { return this.offsetWidth; }
  get scrollHeight() { return this.offsetHeight; }

  get textContent() {
    if (!this.children.length) return this._text;
    let out = this._text;
    for (const c of this.children) out += c.textContent;
    return out;
  }

  set textContent(val) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = val == null ? '' : String(val);
    if (this.ownerDocument) this.ownerDocument._invalidateIndex();
  }

  get innerText() {
    return this.textContent;
  }

  set innerText(val) {
    this.textContent = val;
  }

  get innerHTML() {
    if (!this.children.length) return this._text;
    return this.children.map((c) => c.outerHTML).join('');
  }

  set innerHTML(html) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    const str = html == null ? '' : String(html);
    if (str) {
      parseHtmlInto(str, this, this.ownerDocument);
    }
    if (this.ownerDocument) this.ownerDocument._invalidateIndex();
  }

  get outerHTML() {
    const tag = this.tagName.toLowerCase();
    let attrs = '';
    for (const [k, v] of this._attrs.entries()) {
      attrs += v === '' ? ` ${k}` : ` ${k}="${v}"`;
    }
    if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
    return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
  }

  setAttribute(name, val) {
    const k = String(name).toLowerCase();
    const s = val == null ? '' : String(val);
    this._attrs.set(k, s);
    if (k === 'id') {
      this.id = s;
      if (this.ownerDocument) this.ownerDocument._invalidateIndex();
    } else if (k === 'class') {
      this.className = s;
    } else if (k === 'hidden') {
      this.hidden = true;
    } else if (k === 'disabled') {
      this.disabled = true;
    } else if (k === 'checked') {
      this.checked = true;
    } else if (k === 'value') {
      this.value = s;
    } else if (k === 'href') {
      this.href = s;
    } else if (k === 'type') {
      this.type = s;
    } else if (k === 'title') {
      this.title = s;
    } else if (k === 'tabindex') {
      this.tabIndex = Number(s);
    } else if (k === 'style') {
      this.style.cssText = s;
    } else if (k === 'width' && this.tagName === 'CANVAS') {
      this._width = Number(s) || this._width;
    } else if (k === 'height' && this.tagName === 'CANVAS') {
      this._height = Number(s) || this._height;
    }
  }

  getAttribute(name) {
    const k = String(name).toLowerCase();
    if (k === 'id' && this.id) return this.id;
    if (k === 'class') return this._attrs.has('class') ? this._attrs.get('class') : null;
    if (k === 'hidden') return this.hidden ? (this._attrs.get('hidden') ?? '') : null;
    if (k === 'disabled') return this.disabled ? (this._attrs.get('disabled') ?? '') : null;
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }

  hasAttribute(name) {
    const k = String(name).toLowerCase();
    if (k === 'hidden') return this.hidden || this._attrs.has('hidden');
    if (k === 'disabled') return this.disabled || this._attrs.has('disabled');
    if (k === 'id') return !!this.id || this._attrs.has('id');
    return this._attrs.has(k);
  }

  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this._attrs.delete(k);
    if (k === 'hidden') this.hidden = false;
    else if (k === 'disabled') this.disabled = false;
    else if (k === 'checked') this.checked = false;
    else if (k === 'class') this._classes.clear();
    else if (k === 'id') {
      this.id = '';
      if (this.ownerDocument) this.ownerDocument._invalidateIndex();
    }
  }

  appendChild(child) {
    if (!child) return child;
    if (child._isFragment) {
      for (const c of [...child.children]) this.appendChild(c);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    if (this.ownerDocument) this.ownerDocument._invalidateIndex();
    return child;
  }

  insertBefore(child, ref) {
    if (!child) return child;
    if (child._isFragment) {
      for (const c of [...child.children]) this.insertBefore(c, ref);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx === -1) this.children.push(child);
    else this.children.splice(idx, 0, child);
    if (this.ownerDocument) this.ownerDocument._invalidateIndex();
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
      if (this.ownerDocument) this.ownerDocument._invalidateIndex();
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    for (const n of nodes) {
      if (typeof n === 'string') this._text += n;
      else if (n) this.appendChild(n);
    }
    if (this.ownerDocument) this.ownerDocument._invalidateIndex();
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  cloneNode(deep = false) {
    const copy = new FakeElement(this.tagName, this.ownerDocument);
    for (const [k, v] of this._attrs.entries()) copy.setAttribute(k, v);
    copy._text = this._text;
    if (deep) {
      for (const c of this.children) copy.appendChild(c.cloneNode(true));
    }
    return copy;
  }

  matches(sel) {
    return matchesSelector(this, sel);
  }

  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (matchesSelector(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel) {
    const stack = [...this.children];
    while (stack.length) {
      const c = stack.shift();
      if (matchesSelector(c, sel)) return c;
      if (c.children.length) stack.unshift(...c.children);
    }
    return null;
  }

  getElementsByTagName(tag) {
    const want = String(tag).toUpperCase();
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (want === '*' || c.tagName === want) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  getElementsByClassName(cls) {
    const parts = String(cls).trim().split(/\s+/).filter(Boolean);
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (parts.every((p) => c.classList.contains(p))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  getContext(type) {
    if (type === '2d') {
      if (!this._ctx) this._ctx = makeCanvasCtx(this);
      return this._ctx;
    }
    return null;
  }

  getBoundingClientRect() {
    if (this._rect) return { ...this._rect };
    const w = this.tagName === 'CANVAS' ? (this._width || 600) : this.offsetWidth;
    const h = this.tagName === 'CANVAS' ? (this._height || 600) : this.offsetHeight;
    return { left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0 };
  }

  addEventListener(type, fn, opts) {
    addListenerImpl(this._listeners, type, fn, opts);
  }

  removeEventListener(type, fn, opts) {
    removeListenerImpl(this._listeners, type, fn, opts);
  }

  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    let cur = this;
    while (cur) {
      fireListenersOn(cur, cur._listeners, ev);
      if (ev._stopped || !ev.bubbles) break;
      cur = cur.parentNode;
    }
    if (!ev._stopped && ev.bubbles && this.ownerDocument) {
      fireListenersOn(this.ownerDocument, this.ownerDocument._listeners, ev);
      if (!ev._stopped && this.ownerDocument.defaultView) {
        const win = this.ownerDocument.defaultView;
        fireListenersOn(win, win._listeners, ev);
      }
    }
    return !ev.defaultPrevented;
  }

  focus() {
    this._focusCount++;
    if (this.ownerDocument) {
      const prev = this.ownerDocument.activeElement;
      if (prev && prev !== this) {
        prev.dispatchEvent(new FakeEvent('blur', { bubbles: false }));
      }
      this.ownerDocument.activeElement = this;
    }
    this.dispatchEvent(new FakeEvent('focus', { bubbles: false }));
  }

  blur() {
    this._blurCount++;
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    this.dispatchEvent(new FakeEvent('blur', { bubbles: false }));
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  }

  setPointerCapture() {}
  releasePointerCapture() {}
  scrollIntoView() {}
}

// --- Lightweight HTML Parser -------------------------------------------------
function parseAttributes(attrStr, el) {
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const name = m[1];
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    el.setAttribute(name, decodeEntities(val));
  }
}

function parseHtmlInto(html, rootEl, doc) {
  const stack = [rootEl];
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const text = decodeEntities(html.slice(i));
      if (text.trim()) stack[stack.length - 1]._text += text;
      break;
    }
    if (lt > i) {
      const text = decodeEntities(html.slice(i, lt));
      if (text.trim()) stack[stack.length - 1]._text += text;
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const gt = html.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const gt = html.indexOf('>', lt + 2);
      if (gt === -1) break;
      const closeTag = html.slice(lt + 2, gt).trim().toUpperCase();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tagName === closeTag) {
          stack.length = s;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // Open tag — scan to closing '>' respecting quotes
    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;
    const rawTag = html.slice(lt + 1, j);
    const selfClosing = rawTag.endsWith('/');
    const cleaned = selfClosing ? rawTag.slice(0, -1).trim() : rawTag.trim();
    const spaceIdx = cleaned.search(/[\s/]/);
    const tagName = (spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx)).toLowerCase();
    const attrStr = spaceIdx === -1 ? '' : cleaned.slice(spaceIdx);

    if (!tagName || !/^[a-zA-Z]/.test(tagName)) {
      i = j + 1;
      continue;
    }

    const el = new FakeElement(tagName, doc);
    if (attrStr) parseAttributes(attrStr, el);
    stack[stack.length - 1].appendChild(el);

    i = j + 1;

    if (tagName === 'script' || tagName === 'style') {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = html.slice(i);
      const m = closeRe.exec(rest);
      if (m) {
        el._text = rest.slice(0, m.index);
        i += m.index + m[0].length;
      } else {
        el._text = rest;
        i = len;
      }
      continue;
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
  }
}

// --- Web Audio Stub ----------------------------------------------------------
function makeAudioContextClass(getNowMs) {
  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; return this; },
      linearRampToValueAtTime(v) { this.value = v; return this; },
      exponentialRampToValueAtTime(v) { this.value = v; return this; },
      setTargetAtTime(v) { this.value = v; return this; },
      cancelScheduledValues() { return this; },
    };
  }
  function makeNode(extra = {}) {
    return {
      connect(dest) { return dest || this; },
      disconnect() {},
      ...extra,
    };
  }
  return class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 44100;
      this.destination = makeNode();
    }
    get currentTime() {
      return getNowMs() / 1000;
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      this.state = 'closed';
      return Promise.resolve();
    }
    createGain() {
      return makeNode({ gain: makeParam(1) });
    }
    createOscillator() {
      return makeNode({
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        start() {},
        stop() {},
      });
    }
    createBiquadFilter() {
      return makeNode({
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
        gain: makeParam(0),
      });
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels || 1 }, () => new Float32Array(length || 1));
      return {
        numberOfChannels: channels || 1,
        length: length || 1,
        sampleRate: sampleRate || 44100,
        getChannelData(ch) { return data[ch] || data[0]; },
      };
    }
    createBufferSource() {
      return makeNode({
        buffer: null,
        loop: false,
        playbackRate: makeParam(1),
        start() {},
        stop() {},
      });
    }
    createDynamicsCompressor() {
      return makeNode({
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
      });
    }
    createStereoPanner() {
      return makeNode({ pan: makeParam(0) });
    }
  };
}

// --- Storage Stub ------------------------------------------------------------
function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [String(k), String(v)]));
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    _map: map,
  };
}

// --- Main Page Loader --------------------------------------------------------
function loadPage(htmlRelPath, options = {}) {
  const absHtml = path.resolve(ROOT, htmlRelPath);
  const baseDir = path.dirname(absHtml);
  const html = fs.readFileSync(absHtml, 'utf8');

  let nowMs = options.startEpochMs ?? 1_700_000_000_000;
  let perfMs = options.startPerfMs ?? 1000;

  // Deterministic scheduler
  let nextTimerId = 1;
  const timers = new Map(); // id -> { fn, at, interval }
  let nextRafId = 1;
  const rafs = new Map(); // id -> fn

  const setTimeoutFn = (fn, delay = 0, ...args) => {
    const id = nextTimerId++;
    const cb = typeof fn === 'function' ? () => fn(...args) : () => {};
    timers.set(id, { fn: cb, at: nowMs + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };
  const clearTimeoutFn = (id) => { timers.delete(id); };
  const setIntervalFn = (fn, delay = 16, ...args) => {
    const id = nextTimerId++;
    const d = Math.max(1, Number(delay) || 16);
    const cb = typeof fn === 'function' ? () => fn(...args) : () => {};
    timers.set(id, { fn: cb, at: nowMs + d, interval: d });
    return id;
  };
  const clearIntervalFn = (id) => { timers.delete(id); };
  const requestAnimationFrameFn = (fn) => {
    const id = nextRafId++;
    if (typeof fn === 'function') rafs.set(id, fn);
    return id;
  };
  const cancelAnimationFrameFn = (id) => { rafs.delete(id); };

  // Fake Date constructor preserving Date.now()
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
    static parse(s) { return RealDate.parse(s); }
    static UTC(...args) { return RealDate.UTC(...args); }
  }

  // Document & DOM
  const doc = {
    nodeType: 9,
    readyState: 'loading',
    hidden: false,
    visibilityState: 'visible',
    fullscreenElement: null,
    activeElement: null,
    defaultView: null,
    _listeners: new Map(),
    _idMap: null,
    _invalidateIndex() { this._idMap = null; },
    _ensureIndex() {
      if (this._idMap) return;
      this._idMap = new Map();
      const walk = (node) => {
        for (const c of node.children) {
          if (c.id && !this._idMap.has(c.id)) this._idMap.set(c.id, c);
          walk(c);
        }
      };
      walk(this.documentElement);
    },
    getElementById(id) {
      this._ensureIndex();
      return this._idMap.get(String(id)) || null;
    },
    querySelector(sel) {
      return this.documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      return this.documentElement.querySelectorAll(sel);
    },
    getElementsByTagName(tag) {
      return this.documentElement.getElementsByTagName(tag);
    },
    getElementsByClassName(cls) {
      return this.documentElement.getElementsByClassName(cls);
    },
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    createElementNS(_ns, tag) {
      return new FakeElement(tag, doc);
    },
    createDocumentFragment() {
      const frag = new FakeElement('#fragment', doc);
      frag._isFragment = true;
      return frag;
    },
    createTextNode(text) {
      const el = new FakeElement('#text', doc);
      el._text = String(text ?? '');
      return el;
    },
    contains(node) {
      return this.documentElement.contains(node);
    },
    exitFullscreen() {
      this.fullscreenElement = null;
      return Promise.resolve();
    },
    addEventListener(type, fn, opts) {
      addListenerImpl(this._listeners, type, fn, opts);
    },
    removeEventListener(type, fn, opts) {
      removeListenerImpl(this._listeners, type, fn, opts);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = doc;
      fireListenersOn(doc, doc._listeners, ev);
      if (!ev._stopped && ev.bubbles && doc.defaultView) {
        fireListenersOn(doc.defaultView, doc.defaultView._listeners, ev);
      }
      return !ev.defaultPrevented;
    },
  };

  const rootWrapper = new FakeElement('#root', doc);
  parseHtmlInto(html, rootWrapper, doc);
  const htmlEl = rootWrapper.querySelector('html') || rootWrapper;
  const headEl = htmlEl.querySelector('head') || new FakeElement('head', doc);
  const bodyEl = htmlEl.querySelector('body') || htmlEl;
  doc.documentElement = htmlEl;
  doc.head = headEl;
  doc.body = bodyEl;
  doc.activeElement = bodyEl;

  const localStorage = makeStorage(options.storage || {});
  const sessionStorage = makeStorage({});
  const errors = [];

  const FakeAudioContext = makeAudioContextClass(() => nowMs);
  const fakeConsole = {
    log: () => {},
    info: () => {},
    debug: () => {},
    warn: () => {},
    error: (...args) => {
      errors.push(args.map((a) => (a && a.stack) ? a.stack : String(a)).join(' '));
    },
  };

  const winListeners = new Map();
  const win = {
    document: doc,
    localStorage,
    sessionStorage,
    console: options.passthroughConsole ? console : fakeConsole,
    Date: FakeDate,
    Math,
    performance: { now: () => perfMs },
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    setInterval: setIntervalFn,
    clearInterval: clearIntervalFn,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: cancelAnimationFrameFn,
    AudioContext: FakeAudioContext,
    webkitAudioContext: FakeAudioContext,
    devicePixelRatio: 1,
    innerWidth: options.width ?? 1024,
    innerHeight: options.height ?? 768,
    location: {
      href: `http://localhost/${htmlRelPath}`,
      pathname: `/${htmlRelPath}`,
      search: options.search || '',
      hash: options.hash || '',
      origin: 'http://localhost',
      assign() {},
      replace() {},
      reload() {},
    },
    history: {
      pushState() {},
      replaceState() {},
      back() {},
      forward() {},
    },
    navigator: {
      userAgent: 'NodeVM',
      maxTouchPoints: 0,
      vibrate: () => false,
    },
    matchMedia: (q) => ({
      matches: !!(options.reducedMotion && q.includes('reduced-motion')),
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    ResizeObserver: class ResizeObserver {
      constructor(cb) { this._cb = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    IntersectionObserver: class IntersectionObserver {
      constructor(cb) { this._cb = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    TouchEvent: FakeEvent,
    HTMLElement: FakeElement,
    Element: FakeElement,
    HTMLCanvasElement: FakeElement,
    HTMLButtonElement: FakeElement,
    HTMLInputElement: FakeElement,
    URLSearchParams,
    confirm: () => true,
    alert: () => {},
    prompt: () => null,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    _listeners: winListeners,
    addEventListener(type, fn, opts) {
      addListenerImpl(winListeners, type, fn, opts);
    },
    removeEventListener(type, fn, opts) {
      removeListenerImpl(winListeners, type, fn, opts);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = win;
      fireListenersOn(win, winListeners, ev);
      return !ev.defaultPrevented;
    },
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  doc.defaultView = win;

  const ctx = vm.createContext(win);

  // Execute scripts in document order
  const scriptEls = htmlEl.getElementsByTagName('script');
  for (const sEl of scriptEls) {
    const src = sEl.getAttribute('src');
    if (src) {
      if (/^https?:\/\//i.test(src)) continue;
      const cleanSrc = src.split('?')[0];
      const fullPath = path.resolve(baseDir, cleanSrc);
      const code = fs.readFileSync(fullPath, 'utf8');
      vm.runInContext(code, ctx, { filename: path.relative(ROOT, fullPath) });
    } else if (sEl._text && sEl._text.trim()) {
      vm.runInContext(sEl._text, ctx, { filename: `${htmlRelPath}#inline` });
    }
  }

  doc.readyState = 'interactive';
  doc.dispatchEvent(new FakeEvent('DOMContentLoaded', { bubbles: true }));
  doc.readyState = 'complete';
  win.dispatchEvent(new FakeEvent('load', { bubbles: false }));

  // Fire due timers up to current nowMs (with safety cap against infinite loops)
  function drainDueTimers(maxSteps = 5000) {
    let steps = 0;
    while (steps < maxSteps) {
      let earliestId = null;
      let earliestAt = Infinity;
      for (const [id, t] of timers.entries()) {
        if (t.at <= nowMs && t.at < earliestAt) {
          earliestAt = t.at;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const t = timers.get(earliestId);
      if (t.interval !== null) {
        t.at += t.interval;
      } else {
        timers.delete(earliestId);
      }
      steps++;
      try {
        t.fn();
      } catch (e) {
        errors.push(e && e.stack ? e.stack : String(e));
        throw e;
      }
    }
  }

  function runRafBatch() {
    const batch = [...rafs.entries()];
    rafs.clear();
    for (const [, fn] of batch) {
      try {
        fn(perfMs);
      } catch (e) {
        errors.push(e && e.stack ? e.stack : String(e));
        throw e;
      }
    }
  }

  function stepRaf(dtMs = 16) {
    nowMs += dtMs;
    perfMs += dtMs;
    drainDueTimers();
    runRafBatch();
    drainDueTimers();
  }

  function advance(totalMs, frameMs = 16) {
    let rem = totalMs;
    if (rem <= 0) {
      drainDueTimers();
      return;
    }
    while (rem > 0) {
      const step = Math.min(rem, frameMs);
      rem -= step;
      stepRaf(step);
    }
  }

  function flushTimers(totalMs) {
    const target = nowMs + Math.max(0, totalMs);
    while (true) {
      let earliestId = null;
      let earliestAt = Infinity;
      for (const [id, t] of timers.entries()) {
        if (t.at <= target && t.at < earliestAt) {
          earliestAt = t.at;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const delta = Math.max(0, earliestAt - nowMs);
      nowMs += delta;
      perfMs += delta;
      const t = timers.get(earliestId);
      if (t.interval !== null) t.at += t.interval;
      else timers.delete(earliestId);
      t.fn();
    }
    if (nowMs < target) {
      const delta = target - nowMs;
      nowMs += delta;
      perfMs += delta;
    }
  }

  function inferCode(key) {
    if (key === ' ') return 'Space';
    if (key.length === 1 && /[a-zA-Z]/.test(key)) return 'Key' + key.toUpperCase();
    if (key.length === 1 && /[0-9]/.test(key)) return 'Digit' + key;
    return key;
  }

  function inferKeyCode(key) {
    if (key === ' ') return 32;
    if (key === 'Enter') return 13;
    if (key === 'Escape') return 27;
    if (key === 'ArrowLeft') return 37;
    if (key === 'ArrowUp') return 38;
    if (key === 'ArrowRight') return 39;
    if (key === 'ArrowDown') return 40;
    if (key.length === 1) return key.toUpperCase().charCodeAt(0);
    return 0;
  }

  function keyEvent(type, key, opts = {}) {
    const target = opts.target || doc.activeElement || doc.body;
    const ev = new FakeEvent(type, {
      bubbles: true,
      cancelable: true,
      key,
      code: opts.code || inferCode(key),
      keyCode: opts.keyCode ?? inferKeyCode(key),
      which: opts.keyCode ?? inferKeyCode(key),
      repeat: !!opts.repeat,
      shiftKey: !!opts.shiftKey,
      ctrlKey: !!opts.ctrlKey,
      altKey: !!opts.altKey,
      metaKey: !!opts.metaKey,
      target,
    });
    target.dispatchEvent(ev);
    return ev;
  }

  function keyDown(key, opts = {}) {
    return keyEvent('keydown', key, opts);
  }

  function keyUp(key, opts = {}) {
    return keyEvent('keyup', key, opts);
  }

  function pressKey(key, opts = {}) {
    const down = keyDown(key, opts);
    const up = keyUp(key, opts);
    return { down, up };
  }

  function typeWord(word, gapMs = 0) {
    for (const ch of String(word)) {
      pressKey(ch);
      if (gapMs > 0) advance(gapMs);
    }
  }

  function blurWindow() {
    win.dispatchEvent(new FakeEvent('blur', { bubbles: false }));
  }

  function focusWindow() {
    win.dispatchEvent(new FakeEvent('focus', { bubbles: false }));
  }

  function setHidden(hidden) {
    doc.hidden = !!hidden;
    doc.visibilityState = hidden ? 'hidden' : 'visible';
    doc.dispatchEvent(new FakeEvent('visibilitychange', { bubbles: false }));
  }

  function pointer(el, type, init = {}) {
    const ev = new FakeEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: init.pointerId ?? 1,
      pointerType: init.pointerType ?? 'mouse',
      button: init.button ?? 0,
      buttons: init.buttons ?? (type === 'pointerup' ? 0 : 1),
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      ...init,
    });
    el.dispatchEvent(ev);
    return ev;
  }

  function mouse(el, type, init = {}) {
    const ev = new FakeEvent(type, {
      bubbles: true,
      cancelable: true,
      button: init.button ?? 0,
      buttons: init.buttons ?? (type === 'mouseup' ? 0 : 1),
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      ...init,
    });
    el.dispatchEvent(ev);
    return ev;
  }

  function touch(el, type, touches = [], changedTouches = touches) {
    const ev = new FakeEvent(type, {
      bubbles: true,
      cancelable: true,
      touches,
      targetTouches: touches,
      changedTouches,
    });
    el.dispatchEvent(ev);
    return ev;
  }

  return {
    window: win,
    document: doc,
    localStorage,
    sessionStorage,
    errors,
    stepRaf,
    advance,
    flushTimers,
    keyDown,
    keyUp,
    pressKey,
    typeWord,
    blurWindow,
    focusWindow,
    setHidden,
    pointer,
    mouse,
    touch,
    Event: FakeEvent,
    now: () => nowMs,
    perfNow: () => perfMs,
    setNow: (ms) => { nowMs = ms; },
    timerCount: () => timers.size,
    rafCount: () => rafs.size,
  };
}

function createRunner(suiteName) {
  let passed = 0;
  let failed = 0;
  if (suiteName) console.log(`\n[${suiteName}]`);
  function check(name, ok, detail = '') {
    if (ok) {
      passed++;
      console.log(`  PASS  ${name}`);
    } else {
      failed++;
      console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
    }
  }
  function finish() {
    console.log(`\nSummary: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
  return { check, finish, stats: () => ({ passed, failed }) };
}

module.exports = { loadPage, createRunner, FakeEvent, FakeElement };

'use strict';

const $ = id => document.getElementById(id);
const card = $('card');
const wheel = $('wheel');
const spinBtn = $('spin');
const buttons = $('buttons');
const fFree = $('f-free');
const fSafe = $('f-safe');
const historyBox = $('history-box');
const historyList = $('history');
const root = document.documentElement;

const SVG = 'http://www.w3.org/2000/svg';
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const HISTORY_KEY = 'pr-history';
const FILTER_KEY = 'pr-filters';
const HISTORY_MAX = 12;
const SPIN_MS = 3200;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let sources = [];   // all sources from the server
let segments = [];  // active sources only, in wheel order
let rotation = 0;   // current rotation of the wheel in degrees
let busy = false;
let lastMode = null; // 'wheel' or the key of a source
let renderCard = () => card.replaceChildren(el('small', t('start'))); // redraws the card in the current language

/* ---------- Helpers ---------- */

function el(tag, text, attrs) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
  return n;
}

function safeColor(c) {
  return COLOR_RE.test(c || '') ? c : '#71717a';
}

function safeUrl(u) {
  try {
    const p = new URL(u);
    return p.protocol === 'https:' ? p.href : null;
  } catch (e) {
    return null;
  }
}

function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode or full: not important */ }
}

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function setAccent(color) {
  root.style.setProperty('--accent', safeColor(color));
}

function setBusy(state) {
  busy = state;
  spinBtn.disabled = state;
  buttons.querySelectorAll('button').forEach(b => { b.disabled = state || b.dataset.off === '1'; });
}

/* ---------- Wheel ---------- */

function polar(angle, r) {
  const rad = (angle - 90) * Math.PI / 180;
  return [150 + r * Math.cos(rad), 150 + r * Math.sin(rad)];
}

function buildWheel() {
  wheel.replaceChildren();
  const n = segments.length;
  if (!n) return;
  const step = 360 / n;
  segments.forEach((src, i) => {
    const a0 = i * step;
    const a1 = a0 + step;
    let shape;
    if (n === 1) {
      shape = document.createElementNS(SVG, 'circle');
      shape.setAttribute('cx', 150); shape.setAttribute('cy', 150); shape.setAttribute('r', 140);
    } else {
      const [x0, y0] = polar(a0, 140);
      const [x1, y1] = polar(a1, 140);
      shape = document.createElementNS(SVG, 'path');
      shape.setAttribute('d', `M150 150 L${x0} ${y0} A140 140 0 ${step > 180 ? 1 : 0} 1 ${x1} ${y1} Z`);
    }
    shape.setAttribute('fill', safeColor(src.color));
    shape.addEventListener('click', () => roll(src.key));
    const title = document.createElementNS(SVG, 'title');
    title.textContent = src.name;
    shape.appendChild(title);
    wheel.appendChild(shape);

    const mid = a0 + step / 2;
    const [tx, ty] = polar(mid, 95);
    const label = document.createElementNS(SVG, 'text');
    label.setAttribute('x', tx);
    label.setAttribute('y', ty);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('dominant-baseline', 'middle');
    // Top edge points outwards: the segment under the pointer is upright after the spin
    label.setAttribute('transform', `rotate(${mid} ${tx} ${ty})`);
    label.textContent = src.name;
    wheel.appendChild(label);
  });
}

// Spins the wheel so that the segment of the source ends up under the pointer at the top.
function spinTo(key) {
  const i = segments.findIndex(s => s.key === key);
  if (i < 0) return Promise.resolve();
  const step = 360 / segments.length;
  const jitter = (Math.random() - 0.5) * step * 0.6;
  const target = (360 - (i * step + step / 2 + jitter)) % 360;
  const current = ((rotation % 360) + 360) % 360;
  const delta = ((target - current) + 360) % 360;
  rotation += (reducedMotion.matches ? 0 : 360 * 4) + delta;
  wheel.style.transform = `rotate(${rotation}deg)`;
  if (reducedMotion.matches) return Promise.resolve();
  return new Promise(res => setTimeout(res, SPIN_MS));
}

/* ---------- Rolling ---------- */

async function fetchModel(src) {
  const q = new URLSearchParams({ source: src.key });
  if (fFree.checked) q.set('free', '1');
  if (!fSafe.checked) q.set('nsfw', '1');
  const r = await fetch('/api/random?' + q.toString());
  let m = null;
  try { m = await r.json(); } catch (e) { /* non-JSON error from a reverse proxy */ }
  if (!r.ok || !m) {
    const err = new Error((m && m.error) || r.statusText || String(r.status));
    err.code = m && m.code;
    throw err;
  }
  return m;
}

async function roll(mode) {
  if (busy || !segments.length) return;
  const src = mode === 'wheel'
    ? segments[Math.floor(Math.random() * segments.length)]
    : segments.find(s => s.key === mode);
  if (!src) return;
  lastMode = mode;
  setBusy(true);
  if (mode !== 'wheel') setAccent(src.color);
  card.classList.remove('hit');
  setCard(() => card.replaceChildren(el('small', mode === 'wheel' ? t('spinning') : t('rollingOn', { name: src.name }))));
  // The result or the error only shows once the wheel has stopped
  const spin = spinTo(src.key);
  try {
    const m = await fetchModel(src);
    await spin;
    show(m, src);
    remember(m);
  } catch (e) {
    await spin;
    setAccent(src.color);
    showError(errorText(e, src));
  } finally {
    setBusy(false);
  }
}

function setCard(render) {
  renderCard = render;
  render();
}

// Error text in the current language; the server sends a code for it
function errorText(e, src) {
  const name = src ? src.name : '';
  switch (e.code) {
    case 'unknown_source': return () => t('unknownSource');
    case 'not_configured': return () => t('notConfigured', { name });
    case 'rate_limit': return () => t('rateLimit');
    case 'busy': return () => t('busy');
    case 'unavailable': return () => t('unavailable', { name });
    default: return () => t('error', { msg: e.message });
  }
}

function showError(text) {
  setCard(() => card.replaceChildren(el('small', text(), { class: 'error' })));
}

function filterNote(src) {
  const price = fFree.checked && !src.filters.free;
  const nsfw = fSafe.checked && !src.filters.nsfw;
  if (price && nsfw) return t('noFilterBoth', { name: src.name });
  if (price) return t('noFilterPrice', { name: src.name });
  if (nsfw) return t('noFilterNsfw', { name: src.name });
  return null;
}

function show(m, src) {
  setCard(() => renderResult(m, src));
}

function arrowIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M7 17 17 7M8.5 7H17v8.5');
  svg.appendChild(path);
  return svg;
}

function renderResult(m, src) {
  const url = safeUrl(m.url);
  if (!url) {
    card.replaceChildren(el('small', t('invalidLink'), { class: 'error' }));
    return;
  }
  const title = m.title || t('untitled');
  setAccent(m.color);
  // The image area always keeps its size; the letter shows until the image is there
  const media = el('div', null, { class: 'media' });
  media.appendChild(el('span', (m.sourceName || '?').charAt(0), { class: 'letter', 'aria-hidden': 'true' }));
  const image = safeUrl(m.image);
  if (image) {
    const img = el('img', null, { src: image, alt: title, referrerpolicy: 'no-referrer' });
    let tries = 0;
    img.onload = () => {
      // Nearly the same aspect ratio: fill the area instead of leaving thin strips (crops 15 % at most)
      const ratio = (img.naturalWidth / img.naturalHeight) / (media.clientWidth / media.clientHeight);
      if (Math.min(ratio, 1 / ratio) >= 0.85) img.classList.add('fill');
      img.classList.add('loaded');
      // A blurred copy fills the space next to images with another aspect ratio
      media.prepend(el('img', null, { class: 'backdrop', src: img.src, alt: '', 'aria-hidden': 'true', referrerpolicy: 'no-referrer' }));
      img.onload = null;
    };
    img.onerror = () => {
      // Cults and Thingiverse create preview images only on the first request
      if (!img.isConnected || ++tries > 3) { img.remove(); return; }
      setTimeout(() => { if (img.isConnected) img.src = image + '#' + tries; }, 3000 * tries);
    };
    media.appendChild(img);
  }
  media.appendChild(el('span', m.sourceName, { class: 'badge' }));
  const link = { href: url, target: '_blank', rel: 'noopener noreferrer' };
  const text = el('div', null, { class: 'text' });
  text.appendChild(el('a', title, { ...link, class: 'title' }));
  if (m.creator) text.appendChild(el('small', t('by', { creator: m.creator })));
  const note = src ? filterNote(src) : null;
  if (note) text.appendChild(el('span', note, { class: 'note' }));
  const opens = t('opens', { source: m.sourceName });
  const open = el('a', null, { ...link, class: 'open', title: opens, 'aria-label': title + ', ' + opens });
  open.appendChild(arrowIcon());
  const info = el('div', null, { class: 'info' });
  info.append(text, open);
  card.replaceChildren(media, info);
  card.classList.add('hit');
}

function updateButtonTitles() {
  buttons.querySelectorAll('button[data-off="1"]').forEach(b => { b.title = t('notConfigured', { name: b.textContent }); });
}

/* ---------- History ---------- */

function cleanEntry(m) {
  const url = safeUrl(m && m.url);
  if (!url) return null;
  return {
    url,
    title: String(m.title || '').slice(0, 200),
    creator: m.creator ? String(m.creator).slice(0, 80) : null,
    image: safeUrl(m.image),
    sourceName: String(m.sourceName || '').slice(0, 40),
    color: safeColor(m.color),
  };
}

function getHistory() {
  const list = load(HISTORY_KEY, []);
  return Array.isArray(list) ? list.map(cleanEntry).filter(Boolean).slice(0, HISTORY_MAX) : [];
}

function remember(m) {
  const entry = cleanEntry(m);
  if (!entry) return;
  const list = getHistory().filter(h => h.url !== entry.url);
  list.unshift(entry);
  store(HISTORY_KEY, list.slice(0, HISTORY_MAX));
  renderHistory();
  historyList.scrollLeft = 0;
}

let tiles = new Map(); // existing tiles are reused so that their images do not load again

function renderHistory() {
  const list = getHistory();
  const next = new Map();
  historyBox.hidden = list.length === 0;
  historyList.replaceChildren(...list.map(h => {
    const key = JSON.stringify([h, t('untitled')]);
    const known = tiles.get(key);
    if (known) {
      next.set(key, known);
      return known;
    }
    const b = el('button', null, { type: 'button', class: 'tile', title: (h.title || t('untitled')) + ' (' + h.sourceName + ')' });
    b.style.setProperty('--c', h.color);
    if (h.image) {
      const img = el('img', null, { class: 'thumb', src: h.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.onerror = () => img.replaceWith(el('div', (h.sourceName || '?').charAt(0), { class: 'thumb' }));
      b.appendChild(img);
    } else {
      b.appendChild(el('div', (h.sourceName || '?').charAt(0), { class: 'thumb' }));
    }
    b.appendChild(el('span', h.title || t('untitled'), { class: 'name' }));
    b.appendChild(el('span', h.sourceName, { class: 'from' }));
    b.addEventListener('click', () => { if (!busy) show(h, null); });
    next.set(key, b);
    return b;
  }));
  tiles = next;
}

$('history-clear').addEventListener('click', () => {
  store(HISTORY_KEY, []);
  renderHistory();
});

/* ---------- Filters and keyboard ---------- */

const savedFilters = load(FILTER_KEY, {});
if (typeof savedFilters.free === 'boolean') fFree.checked = savedFilters.free;
if (typeof savedFilters.safe === 'boolean') fSafe.checked = savedFilters.safe;
[fFree, fSafe].forEach(f => f.addEventListener('change', () => store(FILTER_KEY, { free: fFree.checked, safe: fSafe.checked })));

spinBtn.addEventListener('click', () => roll('wheel'));

document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable)) return;
  e.preventDefault();
  roll(lastMode || 'wheel');
});

/* ---------- Start ---------- */

fetch('/api/sources').then(r => {
  if (!r.ok) throw new Error(r.statusText || String(r.status));
  return r.json();
}).then(list => {
  sources = list.map(s => ({ ...s, color: safeColor(s.color), filters: s.filters || { free: false, nsfw: false } }));
  segments = sources.filter(s => s.enabled);
  buildWheel();
  for (const src of sources) {
    const b = el('button', src.name, { type: 'button' });
    b.style.setProperty('--btn', src.color);
    if (!src.enabled) {
      b.disabled = true;
      b.dataset.off = '1';
    }
    b.addEventListener('click', () => roll(src.key));
    buttons.appendChild(b);
  }
  updateButtonTitles();
  if (!segments.length) {
    spinBtn.disabled = true;
    showError(() => t('noPlatform'));
  }
}).catch(e => {
  showError(() => t('error', { msg: e.message }));
});

/* ---------- Language ---------- */

const langSelect = $('lang');
for (const [code, name] of Object.entries(LANGUAGES)) {
  langSelect.appendChild(el('option', name, { value: code, lang: code }));
}
langSelect.value = lang;
langSelect.addEventListener('change', () => {
  setLang(langSelect.value);
  updateButtonTitles();
  renderHistory();
  renderCard();
});

applyStatic();
renderCard();
renderHistory();

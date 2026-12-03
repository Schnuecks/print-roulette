'use strict';

const $ = id => document.getElementById(id);
const card = $('card');
const wheel = $('wheel');
const spinBtn = $('spin');
const buttons = $('buttons');
const fFree = $('f-free');
const fSafe = $('f-safe');
const fSpecial = $('f-special');
const legend = $('legend');
const againBtn = $('again');
const historyBox = $('history-box');
const historyList = $('history');
const root = document.documentElement;

const SVG = 'http://www.w3.org/2000/svg';
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const HISTORY_KEY = 'pr-history';
const FILTER_KEY = 'pr-filters';
const HISTORY_MAX = 12;
const SPIN_MS = 3200;
// Narrow fields between the platforms; the chance is the visible size
const SPECIALS = [{ key: 'jackpot', sign: '7' }, { key: 'joker', sign: '?' }, { key: 'blank', sign: '0' }];
const SPECIALS_TOTAL = 72; // degrees for all special fields together
const JACKPOT_MODELS = 3;
const JOKER_TASKS = 8;
const BLANK_TEXTS = 5;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let sources = [];   // all sources from the server
let platforms = []; // active sources only
let segments = [];  // fields of the wheel: platforms and special fields, with start and size in degrees
let rotation = 0;   // current rotation of the wheel in degrees
let busy = false;
let lastMode = null; // 'wheel' or the key of a source
let renderCard = renderIntro; // redraws the card in the current language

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
  againBtn.disabled = state;
  busy = state;
  spinBtn.disabled = state;
  fSpecial.disabled = state;
  legend.querySelectorAll('button').forEach(b => { b.disabled = state; });
  buttons.querySelectorAll('button').forEach(b => { b.disabled = state || b.dataset.off === '1'; });
}

/* ---------- Wheel ---------- */

function polar(angle, r) {
  const rad = (angle - 90) * Math.PI / 180;
  return [150 + r * Math.cos(rad), 150 + r * Math.sin(rad)];
}

function layoutSegments() {
  // Sources without a platform of their own (NASA) are special fields with a star
  const extra = sources.filter(s => s.special && s.enabled).map(src => ({ key: src.key, src }));
  const specials = fSpecial.checked && platforms.length ? [...SPECIALS, ...extra] : [];
  const specialSize = specials.length ? SPECIALS_TOTAL / specials.length : 0;
  const size = (360 - specials.length * specialSize) / platforms.length;
  const list = [];
  platforms.forEach((src, i) => {
    list.push({ key: src.key, src, size });
    specials.forEach((sp, k) => {
      if (Math.floor(k * platforms.length / specials.length) === i) list.push({ ...sp, special: true, size: specialSize });
    });
  });
  let start = 0;
  for (const seg of list) {
    seg.start = start;
    start += seg.size;
  }
  segments = list;
}

function buildWheel() {
  layoutSegments();
  renderLegend();
  if (card.classList.contains('intro')) renderCard();
  wheel.replaceChildren();
  for (const seg of segments) {
    const a0 = seg.start;
    const a1 = a0 + seg.size;
    let shape;
    if (segments.length === 1) {
      shape = document.createElementNS(SVG, 'circle');
      shape.setAttribute('cx', 150); shape.setAttribute('cy', 150); shape.setAttribute('r', 140);
    } else {
      const [x0, y0] = polar(a0, 140);
      const [x1, y1] = polar(a1, 140);
      shape = document.createElementNS(SVG, 'path');
      shape.setAttribute('d', `M150 150 L${x0} ${y0} A140 140 0 ${seg.size > 180 ? 1 : 0} 1 ${x1} ${y1} Z`);
    }
    const name = seg.src ? seg.src.name : t(seg.key);
    if (seg.special) shape.setAttribute('class', 'special');
    else shape.setAttribute('fill', safeColor(seg.src.color));
    // Jackpot, joker and blank are luck only: a click on them spins the wheel
    shape.addEventListener('click', () => roll(seg.src ? seg.key : 'wheel'));
    const title = document.createElementNS(SVG, 'title');
    title.textContent = name;
    shape.appendChild(title);
    wheel.appendChild(shape);

    const mid = a0 + seg.size / 2;
    const [tx, ty] = polar(mid, seg.special ? 108 : seg.size < 70 ? 104 : 95);
    if (seg.special && !seg.sign) {
      const star = document.createElementNS(SVG, 'polygon');
      star.setAttribute('class', 'sign');
      star.setAttribute('points', starPoints(tx, ty));
      star.setAttribute('transform', `rotate(${mid} ${tx} ${ty})`);
      wheel.appendChild(star);
      continue;
    }
    const label = document.createElementNS(SVG, 'text');
    if (!seg.special && seg.size < 70) label.setAttribute('class', 'narrow');
    if (seg.special) label.setAttribute('class', 'sign');
    label.setAttribute('x', tx);
    label.setAttribute('y', ty);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('dominant-baseline', 'middle');
    // Top edge points outwards: the segment under the pointer is upright after the spin
    label.setAttribute('transform', `rotate(${mid} ${tx} ${ty})`);
    label.textContent = seg.special ? seg.sign : name;
    wheel.appendChild(label);
  }
}

function starPoints(cx, cy) {
  return Array.from({ length: 10 }, (_, i) => {
    const [x, y] = polar(i * 36, i % 2 ? 4.6 : 11);
    return `${x - 150 + cx},${y - 150 + cy}`;
  }).join(' ');
}

function starIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-11 -11 22 22');
  svg.setAttribute('aria-hidden', 'true');
  const star = document.createElementNS(SVG, 'polygon');
  star.setAttribute('points', starPoints(0, 0));
  svg.appendChild(star);
  return svg;
}

// Explains the special fields below the wheel; a source like NASA can be rolled from here
function renderLegend() {
  const specials = segments.filter(s => s.special);
  legend.hidden = !specials.length;
  legend.replaceChildren(...specials.map(seg => {
    const item = seg.src
      ? el('button', null, { type: 'button', title: t('specialDirect', { name: seg.src.name }) })
      : el('span', null, { title: t(seg.key + 'Hint') });
    if (seg.sign) {
      item.appendChild(el('b', seg.sign));
    } else {
      item.appendChild(starIcon());
    }
    item.appendChild(el('span', seg.src ? seg.src.name : t(seg.key)));
    if (seg.src) {
      item.disabled = busy;
      item.addEventListener('click', () => roll(seg.key));
    }
    return item;
  }));
}

function segmentAt(angle) {
  return segments.find(s => angle < s.start + s.size) || segments[segments.length - 1];
}

// The pointer flicks whenever an edge between two fields passes it
function flickPointer(until) {
  const pointer = document.querySelector('.pointer');
  let last = null;
  const step = now => {
    const m = new DOMMatrixReadOnly(getComputedStyle(wheel).transform);
    const turned = Math.atan2(m.b, m.a) * 180 / Math.PI;
    const seg = segmentAt((360 - turned) % 360);
    if (last && seg !== last) {
      pointer.animate([{ transform: 'rotate(-20deg)' }, { transform: 'rotate(0deg)' }], { duration: 180, easing: 'ease-out' });
    }
    last = seg;
    if (now < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Spins the wheel so that the given field ends up under the pointer at the top.
function spinTo(seg) {
  const jitter = (Math.random() - 0.5) * seg.size * 0.6;
  const target = (720 - (seg.start + seg.size / 2 + jitter)) % 360;
  const current = ((rotation % 360) + 360) % 360;
  const delta = ((target - current) + 360) % 360;
  rotation += (reducedMotion.matches ? 0 : 360 * 4) + delta;
  wheel.style.transform = `rotate(${rotation}deg)`;
  if (reducedMotion.matches) return Promise.resolve();
  flickPointer(performance.now() + SPIN_MS);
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

// First visit: what this page does and what the special fields mean
function renderIntro() {
  const steps = el('ol');
  steps.append(...['step1', 'step2', 'step3'].map(key => el('li', t(key))));
  const parts = [el('strong', t('start')), steps];
  const specials = segments.filter(s => s.special);
  if (specials.length) {
    const list = el('dl');
    for (const seg of specials) {
      const sign = el('dt', seg.sign || null);
      if (!seg.sign) sign.appendChild(starIcon());
      list.append(sign, el('dd', seg.src ? seg.src.name + ': ' + t('specialModel') : t(seg.key) + ': ' + t(seg.key + 'Hint')));
    }
    parts.push(list);
  }
  card.replaceChildren(...parts);
  card.classList.add('intro');
}

// On small screens the card lies below the fold: bring it into view once there is a result
function revealCard() {
  const box = card.getBoundingClientRect();
  const visible = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
  if (visible >= Math.min(box.height, window.innerHeight) * 0.7) return;
  card.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

function rollAgain() {
  roll(segments.some(s => s.key === lastMode) ? lastMode : 'wheel');
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

async function roll(mode) {
  if (busy || !segments.length) return;
  const seg = mode === 'wheel' ? segmentAt(Math.random() * 360) : segments.find(s => s.key === mode);
  if (!seg) return;
  lastMode = mode;
  setBusy(true);
  if (mode !== 'wheel') setAccent(seg.src.color);
  setCard(() => card.replaceChildren(el('small', mode === 'wheel' ? t('spinning') : t('rollingOn', { name: seg.src.name }))));
  card.classList.add('rolling');
  // The result or the error only shows once the wheel has stopped
  const spin = spinTo(seg);
  try {
    if (seg.key === 'jackpot') await rollJackpot(spin);
    else if (seg.key === 'blank') await rollBlank(spin);
    else await rollModel(seg.src || pick(platforms), spin, seg.key === 'joker' ? 1 + Math.floor(Math.random() * JOKER_TASKS) : 0);
  } finally {
    setBusy(false);
    againBtn.hidden = false;
    // The blank has its own button and the jackpot waits for a choice; the space stays reserved
    againBtn.classList.toggle('off', card.matches('.blank, .jackpot'));
    revealCard();
  }
}

async function rollModel(src, spin, task) {
  try {
    const m = await fetchModel(src);
    await spin;
    show(m, src, task);
    remember(m);
  } catch (e) {
    await spin;
    setAccent(src.color);
    showError(errorText(e, src));
  }
}

// Three models at once, from different platforms if possible
async function rollJackpot(spin) {
  const order = platforms.map(src => [Math.random(), src]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
  const chosen = Array.from({ length: JACKPOT_MODELS }, (_, i) => order[i % order.length]);
  const results = await Promise.allSettled(chosen.map(fetchModel));
  await spin;
  const hits = results.map((r, i) => ({ m: r.value, src: chosen[i] })).filter(h => h.m && safeUrl(h.m.url));
  if (!hits.length) {
    const failed = results.findIndex(r => r.status === 'rejected');
    if (failed < 0) showError(() => t('invalidLink'));
    else showError(errorText(results[failed].reason, chosen[failed]));
    return;
  }
  setCard(() => {
    const row = el('div', null, { class: 'choices' });
    row.append(...hits.map(h => makeTile(cleanEntry(h.m), () => {
      show(h.m, h.src);
      remember(h.m);
    })));
    card.replaceChildren(el('strong', t('jackpot')), el('small', t('jackpotPick')), row);
    card.classList.add('jackpot');
  });
  confetti();
}

async function rollBlank(spin) {
  const n = 1 + Math.floor(Math.random() * BLANK_TEXTS);
  await spin;
  setCard(() => {
    const again = el('button', t('freeSpin'), { type: 'button', class: 'again' });
    again.addEventListener('click', () => roll('wheel'));
    card.replaceChildren(el('small', t('blank' + n)), again);
  });
  card.classList.add('blank');
}

function confetti() {
  if (reducedMotion.matches) return;
  const box = el('div', null, { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 48; i++) {
    const bit = el('i');
    bit.style.setProperty('--x', Math.random() * 100 + '%');
    bit.style.setProperty('--delay', Math.random() * 0.7 + 's');
    bit.style.setProperty('--turn', Math.random() * 900 - 450 + 'deg');
    if (i % 3) bit.style.setProperty('--bit', safeColor(platforms[i % platforms.length].color));
    box.appendChild(bit);
  }
  card.appendChild(box);
  setTimeout(() => box.remove(), 3500);
}

function setCard(render) {
  card.classList.remove('hit', 'jackpot', 'blank', 'intro', 'rolling');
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

function show(m, src, task) {
  againBtn.classList.remove('off');
  setCard(() => renderResult(m, src, task));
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

function renderResult(m, src, task) {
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
      if (Math.min(ratio, 1 / ratio) >= 0.85) {
        img.classList.add('fill');
      } else {
        // A blurred copy fills the space next to images with another aspect ratio
        media.prepend(el('img', null, { class: 'backdrop', src: img.src, alt: '', 'aria-hidden': 'true', referrerpolicy: 'no-referrer' }));
      }
      img.classList.add('loaded');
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
  if (task) media.appendChild(el('span', t('joker') + ': ' + t('joker' + task), { class: 'task' }));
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

function makeTile(h, onClick) {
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
  b.addEventListener('click', onClick);
  return b;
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
    const b = makeTile(h, () => {
      if (busy) return;
      show(h, null);
      revealCard();
    });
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
if (typeof savedFilters.special === 'boolean') fSpecial.checked = savedFilters.special;
[fFree, fSafe, fSpecial].forEach(f => f.addEventListener('change', () => {
  store(FILTER_KEY, { free: fFree.checked, safe: fSafe.checked, special: fSpecial.checked });
}));
fSpecial.addEventListener('change', buildWheel);

spinBtn.addEventListener('click', () => roll('wheel'));
againBtn.addEventListener('click', rollAgain);

document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable)) return;
  e.preventDefault();
  rollAgain();
});

/* ---------- Start ---------- */

fetch('/api/sources').then(r => {
  if (!r.ok) throw new Error(r.statusText || String(r.status));
  return r.json();
}).then(list => {
  sources = list.map(s => ({ ...s, color: safeColor(s.color), filters: s.filters || { free: false, nsfw: false } }));
  platforms = sources.filter(s => s.enabled && !s.special);
  buildWheel();
  for (const src of sources.filter(s => !s.special)) {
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
  buildWheel();
  renderHistory();
  renderCard();
});

applyStatic();
renderCard();
renderHistory();

'use strict';

const $ = id => document.getElementById(id);
const card = $('card');
const wheel = $('wheel');
const spinBtn = $('spin');
const dailyBtn = $('daily-btn');
const soundBtn = $('sound-toggle');
const buttons = $('buttons');
const fFree = $('f-free');
const fSafe = $('f-safe');
const fSpecial = $('f-special');
const fChallenge = $('f-challenge');
const legend = $('legend');
const againBtn = $('again');
const savedBox = $('saved-box');
const savedList = $('saved');
const savedCount = $('saved-count');
const historyBox = $('history-box');
const historyList = $('history');
const root = document.documentElement;

const SVG = 'http://www.w3.org/2000/svg';
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const HISTORY_KEY = 'pr-history';
const SAVED_KEY = 'pr-saved';
const FILTER_KEY = 'pr-filters';
const WHEEL_KEY = 'pr-wheel';
const SOUND_KEY = 'pr-sound';
const HISTORY_MAX = 12;
const SAVED_MAX = 50;
const SPIN_MS = 3200;
// Narrow fields between the platforms; the chance is the visible size
const SPECIALS = [{ key: 'jackpot', sign: '7' }, { key: 'joker', sign: '?' }, { key: 'blank', sign: '0' }];
const SPECIALS_TOTAL = 85; // degrees for all special fields together
const JACKPOT_MODELS = 3;
const JOKER_TASKS = 16;
const BLANK_TEXTS = 5;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let sources = [];          // all sources from the server
let platforms = [];        // active non-special sources
let excluded = new Set();  // platform keys removed from the wheel by the user
let editingWheel = false;  // when true, clicking a platform toggles it on/off the wheel
let dockHint = '';         // temporary caption under the icon dock (hover, focus or edit feedback)
let segments = [];         // fields of the wheel: platforms and special fields, with start and size in degrees
let rotation = 0;          // current rotation of the wheel in degrees
let busy = false;
let lastMode = null;       // 'wheel', 'daily', or the key of a source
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

function activePlatforms() {
  const list = platforms.filter(src => !excluded.has(src.key));
  return list.length ? list : platforms;
}

function setBusy(state) {
  againBtn.disabled = state;
  dailyBtn.disabled = state;
  busy = state;
  spinBtn.disabled = state || !segments.length;
  fSpecial.disabled = state;
  legend.querySelectorAll('button').forEach(b => { b.disabled = state; });
  updatePlatformButtons();
}

/* ---------- Web Audio (synthetic wheel sounds, no audio files) ---------- */

let soundEnabled = load(SOUND_KEY, true) !== false;
let audioCtx = null;

function getAudio() {
  if (!soundEnabled) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  } catch (e) {
    return null;
  }
}

function playTick() {
  const ctx = getAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(920, now);
  osc.frequency.exponentialRampToValueAtTime(260, now + 0.022);
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.026);
}

function playWin() {
  const ctx = getAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    const start = now + i * 0.075;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.07, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

function playBlank() {
  const ctx = getAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  [311.13, 233.08].forEach((freq, i) => {
    const start = now + i * 0.14;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.88, start + 0.16);
    gain.gain.setValueAtTime(0.07, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.2);
  });
}

function soundIcon(on) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const speaker = document.createElementNS(SVG, 'path');
  speaker.setAttribute('d', 'M11 5 6 9H2v6h4l5 4z');
  svg.appendChild(speaker);
  const wave = document.createElementNS(SVG, 'path');
  wave.setAttribute('d', on ? 'M15.5 8.5a5 5 0 0 1 0 7M18.8 5.8a9 9 0 0 1 0 12.4' : 'M22 9l-6 6M16 9l6 6');
  svg.appendChild(wave);
  return svg;
}

function updateSoundButton() {
  soundBtn.setAttribute('aria-pressed', String(soundEnabled));
  const label = t(soundEnabled ? 'soundOn' : 'soundOff');
  soundBtn.setAttribute('aria-label', label);
  soundBtn.title = label;
  soundBtn.replaceChildren(soundIcon(soundEnabled));
}

soundBtn.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  store(SOUND_KEY, soundEnabled);
  updateSoundButton();
  if (soundEnabled) playTick();
});

/* ---------- Icons ---------- */

function starPoints(cx, cy) {
  return Array.from({ length: 10 }, (_, i) => {
    const [x, y] = polar(i * 36, i % 2 ? 4.6 : 11);
    return `${x - 150 + cx},${y - 150 + cy}`;
  }).join(' ');
}

function museumPath() {
  // Classical facade: pediment, three columns, base (centred at 0,0 in a 22x22 box)
  return 'M0 -9 L9.5 -3.5 H-9.5 Z M-7.5 -2 H-4.5 V6 H-7.5 Z M-1.5 -2 H1.5 V6 H-1.5 Z M4.5 -2 H7.5 V6 H4.5 Z M-9.5 7 H9.5 V9.5 H-9.5 Z';
}

function specialIconSvg(key) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-11 -11 22 22');
  svg.setAttribute('aria-hidden', 'true');
  if (key === 'smithsonian') {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', museumPath());
    svg.appendChild(path);
  } else {
    const star = document.createElementNS(SVG, 'polygon');
    star.setAttribute('points', starPoints(0, 0));
    svg.appendChild(star);
  }
  return svg;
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

function bookmarkIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M6 4h12v17l-6-4-6 4z');
  svg.appendChild(path);
  return svg;
}

function shareIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13');
  svg.appendChild(path);
  return svg;
}

function checkIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M5 13l4 4L19 7');
  svg.appendChild(path);
  return svg;
}

const PLATFORM_ICONS = {
  // Bambu Lab / MakerWorld
  makerworld: 'M12.662 24V8.959l8.535 3.369V24zm-9.859-.003v-7.521l8.534-3.371-.001 10.892zM2.803 0h8.533l.001 11.672-8.534 3.369zm9.859 0h8.535v10.892l-8.535-3.371z',
  // Printables
  printables: 'M3.678 4.8 12 9.6v9.6l8.322-4.8V4.8L12 0ZM12 19.2l-8.322-4.8V24Z',
  // Cults3D
  cults: 'M12 2a10 10 0 1 0 8.2 15.7l-3.1-2.2A6.2 6.2 0 1 1 17.1 8.5l3.1-2.2A9.96 9.96 0 0 0 12 2Zm1.2 6.2L9.5 12l3.7 3.8 2.2-2.2L13.8 12l1.6-1.6-2.2-2.2Z',
  // Thingiverse
  thingiverse: 'M11.955.005C5.425-.152-.091 5.485.007 11.805c-.235 6.756 5.537 12.25 12.052 12.196C18.621 23.9 23.912 18.595 24 12.03 24.031 5.483 18.505-.18 11.955.005zm-.047 1.701a10.276 10.276 0 0 1 7.36 17.529 10.275 10.275 0 0 1-17.556-7.287C1.71 6.308 6.268 1.728 11.907 1.706zm-5.55 4.781c-.322 0-.358.033-.358.361v2.248c0 .351.04.391.398.391h3.823c.274 0 .274.004.274.265v9.736a.176.176 0 0 0 .051.146c.04.038.093.059.148.053h2.555c.247-.003.283-.035.283-.28v-9.32c0-.124.004-.239 0-.39s.055-.21.218-.21h3.9c.319.004.35-.032.35-.344V6.855c0-.34-.024-.363-.37-.363h-5.626z',
  // MyMiniFactory
  myminifactory: 'M12 1.5 2.5 6.8v10.4L12 22.5l9.5-5.3V6.8L12 1.5Zm0 2.5 6.8 3.8-6.8 3.8-6.8-3.8L12 4Zm-7.3 5.7 6.3 3.5v6.5l-2.3-1.3v-3.6l-1.7-.9v3.6l-2.3-1.3V9.7Zm14.6 0v6.5L13 19.7v-6.5l6.3-3.5Z',
};

function platformIconSvg(key) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PLATFORM_ICONS[key] || 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z');
  svg.appendChild(path);
  return svg;
}

function slidersIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M4 7h16M4 17h16M9 4v6M15 14v6');
  svg.appendChild(path);
  return svg;
}

/* ---------- Wheel ---------- */

function polar(angle, r) {
  const rad = (angle - 90) * Math.PI / 180;
  return [150 + r * Math.cos(rad), 150 + r * Math.sin(rad)];
}

function layoutSegments() {
  const active = activePlatforms();
  // Sources without a platform of their own (NASA, Smithsonian) are special fields
  const extra = sources.filter(s => s.special && s.enabled).map(src => ({ key: src.key, src }));
  const specials = fSpecial.checked && active.length ? [...SPECIALS, ...extra] : [];
  const specialSize = specials.length ? SPECIALS_TOTAL / specials.length : 0;
  const size = active.length ? (360 - specials.length * specialSize) / active.length : 0;
  const list = [];
  active.forEach((src, i) => {
    list.push({ key: src.key, src, size });
    specials.forEach((sp, k) => {
      if (Math.floor(k * active.length / specials.length) === i) list.push({ ...sp, special: true, size: specialSize });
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
      if (seg.key === 'smithsonian') {
        const icon = document.createElementNS(SVG, 'path');
        icon.setAttribute('class', 'sign');
        icon.setAttribute('d', museumPath());
        icon.setAttribute('transform', `translate(${tx} ${ty}) rotate(${mid}) scale(0.95)`);
        wheel.appendChild(icon);
      } else {
        const star = document.createElementNS(SVG, 'polygon');
        star.setAttribute('class', 'sign');
        star.setAttribute('points', starPoints(tx, ty));
        star.setAttribute('transform', `rotate(${mid} ${tx} ${ty})`);
        wheel.appendChild(star);
      }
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

function specialDescription(key) {
  const specific = 'special_' + key;
  return (STRINGS[lang] && STRINGS[lang][specific]) || (STRINGS[DEFAULT_LANG] && STRINGS[DEFAULT_LANG][specific])
    ? t(specific) : t('specialModel');
}

// Explains the chance special fields below the dock, or shows the hovered/active dock item caption
function renderLegend() {
  const specials = segments.filter(s => s.special && s.sign);
  if (dockHint) {
    legend.hidden = false;
    legend.replaceChildren(el('span', dockHint, { class: 'dock-label' }));
    return;
  }
  if (editingWheel) {
    legend.hidden = false;
    legend.replaceChildren(el('span', t('wheelEdit'), { class: 'dock-label' }));
    return;
  }
  legend.hidden = !specials.length;
  legend.replaceChildren(...specials.map(seg => {
    const item = el('span', null, { title: t(seg.key + 'Hint') });
    item.appendChild(el('b', seg.sign));
    item.appendChild(el('span', t(seg.key)));
    return item;
  }));
}

function setDockHint(text) {
  dockHint = text || '';
  renderLegend();
}

function segmentAt(angle) {
  return segments.find(s => angle < s.start + s.size) || segments[segments.length - 1];
}

// The pointer flicks and clicks whenever an edge between two fields passes it
function flickPointer(until) {
  const pointer = document.querySelector('.pointer');
  let last = null;
  const step = now => {
    const m = new DOMMatrixReadOnly(getComputedStyle(wheel).transform);
    const turned = Math.atan2(m.b, m.a) * 180 / Math.PI;
    const seg = segmentAt((360 - turned) % 360);
    if (last && seg !== last) {
      pointer.animate([{ transform: 'rotate(-20deg)' }, { transform: 'rotate(0deg)' }], { duration: 180, easing: 'ease-out' });
      playTick();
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
      if (!seg.sign) sign.appendChild(specialIconSvg(seg.key));
      list.append(sign, el('dd', seg.src ? seg.src.name + ': ' + specialDescription(seg.key) : t(seg.key) + ': ' + t(seg.key + 'Hint')));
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
  if (lastMode === 'daily') {
    roll('wheel');
    return;
  }
  const canRepeat = lastMode && (lastMode === 'wheel' || sources.some(s => s.key === lastMode && s.enabled));
  roll(canRepeat ? lastMode : 'wheel');
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function randomTask() {
  return 1 + Math.floor(Math.random() * JOKER_TASKS);
}

function dailyTask(dateStr) {
  let h = 0;
  for (let i = 0; i < dateStr.length; i++) h = (h * 31 + dateStr.charCodeAt(i)) >>> 0;
  return 1 + (h % JOKER_TASKS);
}

async function roll(mode) {
  if (busy || !segments.length) return;
  let seg = mode === 'wheel' ? segmentAt(Math.random() * 360) : segments.find(s => s.key === mode);
  let directSrc = null;
  if (!seg && mode !== 'wheel') {
    directSrc = sources.find(s => s.key === mode && s.enabled) || null;
    if (!directSrc) return;
  }
  if (!seg && !directSrc) return;
  getAudio(); // unlock audio context inside the user gesture
  lastMode = mode;
  setBusy(true);
  const src = directSrc || (seg && seg.src);
  if (mode !== 'wheel' && src) setAccent(src.color);
  setCard(() => card.replaceChildren(el('small', mode === 'wheel' ? t('spinning') : t('rollingOn', { name: src.name }))));
  card.classList.add('rolling');
  // The result or the error only shows once the wheel has stopped
  const spin = seg ? spinTo(seg) : Promise.resolve();
  try {
    if (seg && seg.key === 'jackpot') {
      await rollJackpot(spin);
    } else if (seg && seg.key === 'blank') {
      await rollBlank(spin);
    } else {
      const targetSrc = src || pick(activePlatforms());
      const task = (seg && seg.key === 'joker') || fChallenge.checked ? randomTask() : 0;
      await rollModel(targetSrc, spin, task);
    }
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
    if (src.special) {
      playWin();
      confetti();
    }
  } catch (e) {
    await spin;
    setAccent(src.color);
    showError(errorText(e, src));
  }
}

async function rollDaily() {
  if (busy) return;
  getAudio();
  lastMode = 'daily';
  setBusy(true);
  setCard(() => card.replaceChildren(el('small', t('dailyLoading'))));
  card.classList.add('rolling');
  try {
    const r = await fetch('/api/daily');
    let m = null;
    try { m = await r.json(); } catch (e) { /* non-JSON proxy error */ }
    if (!r.ok || !m) {
      const err = new Error((m && m.error) || r.statusText || String(r.status));
      err.code = m && m.code;
      throw err;
    }
    const src = sources.find(s => s.key === m.source) || null;
    const task = fChallenge.checked ? dailyTask(String(m.date || '')) : 0;
    show(m, src, task, { daily: true });
    remember(m);
    playWin();
  } catch (e) {
    showError(e.code === 'unavailable' ? () => t('dailyUnavailable') : errorText(e, null));
  } finally {
    setBusy(false);
    againBtn.hidden = false;
    againBtn.classList.remove('off');
    revealCard();
  }
}

// Three models at once, from different active platforms if possible
async function rollJackpot(spin) {
  const pool = activePlatforms();
  const order = pool.map(src => [Math.random(), src]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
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
  const task = fChallenge.checked ? randomTask() : 0;
  setCard(() => {
    const row = el('div', null, { class: 'choices' });
    row.append(...hits.map(h => makeTile(cleanEntry(h.m), () => {
      show(h.m, h.src, task);
      remember(h.m);
    })));
    card.replaceChildren(el('strong', t('jackpot')), el('small', t('jackpotPick')), row);
    card.classList.add('jackpot');
  });
  playWin();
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
  playBlank();
}

function confetti() {
  if (reducedMotion.matches) return;
  const pool = activePlatforms();
  const box = el('div', null, { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 48; i++) {
    const bit = el('i');
    bit.style.setProperty('--x', Math.random() * 100 + '%');
    bit.style.setProperty('--delay', Math.random() * 0.7 + 's');
    bit.style.setProperty('--turn', Math.random() * 900 - 450 + 'deg');
    if (i % 3 && pool.length) bit.style.setProperty('--bit', safeColor(pool[i % pool.length].color));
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

async function shareModel(m, task, btn) {
  const url = safeUrl(m.url);
  if (!url) return;
  const title = m.title || t('untitled');
  const taskLine = task ? t('joker' + task) : '';
  const summary = taskLine ? `${title} — ${taskLine}` : title;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Print Roulette', text: summary, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const copyText = [title, taskLine, url].filter(Boolean).join('\n');
  let copied = false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(copyText);
      copied = true;
    } catch (e) { /* fall back below */ }
  }
  if (!copied) {
    const area = el('textarea', copyText, { readonly: '', style: 'position:fixed;opacity:0' });
    document.body.appendChild(area);
    area.select();
    try { copied = document.execCommand('copy'); } catch (e) { /* ignore */ }
    area.remove();
  }
  if (copied && btn) {
    btn.classList.add('is-done');
    btn.title = t('shareCopied');
    btn.setAttribute('aria-label', t('shareCopied'));
    btn.replaceChildren(checkIcon());
    setTimeout(() => {
      if (!btn.isConnected) return;
      btn.classList.remove('is-done');
      btn.title = t('share');
      btn.setAttribute('aria-label', t('share'));
      btn.replaceChildren(shareIcon());
    }, 1800);
  }
}

function show(m, src, task, opts) {
  againBtn.classList.remove('off');
  setCard(() => renderResult(m, src, task, opts));
}

function renderResult(m, src, task, opts) {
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
    };
    // Some preview images take a second to appear on the CDN
    img.onerror = () => {
      if (++tries > 2) return img.remove();
      setTimeout(() => { if (img.isConnected) img.src = image; }, tries * 800);
    };
    media.appendChild(img);
  }
  if (m.sourceName) media.appendChild(el('span', m.sourceName, { class: 'badge' }));
  if (opts && opts.daily) media.appendChild(el('span', t('daily'), { class: 'daily-badge' }));
  if (task) media.appendChild(el('div', t('joker' + task), { class: 'task' }));

  const text = el('div', null, { class: 'text' });
  text.appendChild(el('a', title, { class: 'title', href: url, target: '_blank', rel: 'noopener noreferrer' }));
  const meta = m.creator ? t('by', { creator: m.creator }) : t('opens', { source: m.sourceName || '' });
  text.appendChild(el('small', meta));
  const note = src && !(opts && opts.daily) && filterNote(src);
  if (note) text.appendChild(el('span', note, { class: 'note' }));

  const actions = el('div', null, { class: 'actions' });

  const savedNow = isSaved(url);
  const saveBtn = el('button', null, {
    type: 'button',
    class: 'action-btn save' + (savedNow ? ' is-saved' : ''),
    'aria-pressed': String(savedNow),
    'aria-label': t(savedNow ? 'saveRemove' : 'saveAdd'),
    title: t(savedNow ? 'saveRemove' : 'saveAdd'),
  });
  saveBtn.appendChild(bookmarkIcon());
  saveBtn.addEventListener('click', () => {
    const nowSaved = toggleSaved(m);
    saveBtn.classList.toggle('is-saved', nowSaved);
    saveBtn.setAttribute('aria-pressed', String(nowSaved));
    const lbl = t(nowSaved ? 'saveRemove' : 'saveAdd');
    saveBtn.setAttribute('aria-label', lbl);
    saveBtn.title = lbl;
  });

  const shareBtn = el('button', null, {
    type: 'button',
    class: 'action-btn share',
    'aria-label': t('share'),
    title: t('share'),
  });
  shareBtn.appendChild(shareIcon());
  shareBtn.addEventListener('click', () => shareModel(m, task, shareBtn));

  const open = el('a', null, {
    class: 'open', href: url, target: '_blank', rel: 'noopener noreferrer',
    'aria-label': title + ' — ' + t('opens', { source: m.sourceName || '' }),
  });
  open.appendChild(arrowIcon());

  actions.append(saveBtn, shareBtn, open);

  const info = el('div', null, { class: 'info' });
  info.append(text, actions);
  card.replaceChildren(media, info);
  card.classList.add('hit');
}

/* ---------- Unified icon dock & wheel selection ---------- */

function bindDockCaption(node, getText) {
  node.addEventListener('mouseenter', () => setDockHint(getText()));
  node.addEventListener('focus', () => setDockHint(getText()));
  node.addEventListener('mouseleave', () => setDockHint(''));
  node.addEventListener('blur', () => setDockHint(''));
}

function buildPlatformButtons() {
  buttons.replaceChildren();
  for (const src of sources.filter(s => !s.special)) {
    const b = el('button', null, {
      type: 'button',
      class: 'platform-btn' + (src.enabled ? '' : ' is-off'),
      'data-key': src.key,
    });
    b.style.setProperty('--btn', src.color);
    b.appendChild(platformIconSvg(src.key));
    bindDockCaption(b, () => b.title);
    if (!src.enabled) {
      b.disabled = true;
      b.dataset.off = '1';
    } else {
      b.addEventListener('click', () => {
        if (busy) return;
        if (!editingWheel) {
          roll(src.key);
          return;
        }
        const onWheel = !excluded.has(src.key);
        if (onWheel && activePlatforms().length <= 1) {
          setDockHint(t('wheelMinOne'));
          return;
        }
        if (onWheel) excluded.add(src.key);
        else excluded.delete(src.key);
        store(WHEEL_KEY, [...excluded]);
        buildWheel();
        updatePlatformButtons();
        setDockHint(t(onWheel ? 'wheelExclude' : 'wheelInclude', { name: src.name }));
      });
    }
    buttons.appendChild(b);
  }

  const specialSources = fSpecial.checked ? sources.filter(s => s.special && s.enabled) : [];
  if (specialSources.length) {
    buttons.appendChild(el('span', null, { class: 'dock-sep', 'aria-hidden': 'true' }));
    for (const src of specialSources) {
      const b = el('button', null, { type: 'button', class: 'special-btn', 'data-key': src.key });
      b.appendChild(specialIconSvg(src.key));
      bindDockCaption(b, () => b.title);
      b.addEventListener('click', () => { if (!busy) roll(src.key); });
      buttons.appendChild(b);
    }
  }

  if (platforms.length > 1) {
    buttons.appendChild(el('span', null, { class: 'dock-sep', 'aria-hidden': 'true' }));
    const edit = el('button', null, { type: 'button', class: 'direct-edit', 'aria-pressed': 'false' });
    bindDockCaption(edit, () => edit.title);
    edit.addEventListener('click', () => {
      if (busy) return;
      editingWheel = !editingWheel;
      dockHint = '';
      updatePlatformButtons();
      renderLegend();
    });
    buttons.appendChild(edit);
  }
  updatePlatformButtons();
}

function updatePlatformButtons() {
  const activeCount = activePlatforms().length;
  buttons.classList.toggle('is-editing', editingWheel);
  buttons.querySelectorAll('.platform-btn').forEach(b => {
    const key = b.dataset.key;
    const src = sources.find(s => s.key === key);
    if (!src) return;
    if (!src.enabled) {
      b.disabled = true;
      const lbl = t('notConfigured', { name: src.name });
      b.title = lbl;
      b.setAttribute('aria-label', lbl);
      return;
    }
    const onWheel = !excluded.has(key);
    b.classList.toggle('is-excluded', !onWheel);
    const locked = editingWheel && onWheel && activeCount <= 1;
    b.disabled = busy || locked;
    let lbl;
    if (editingWheel) {
      b.setAttribute('aria-pressed', String(onWheel));
      lbl = locked ? t('wheelMinOne') : t(onWheel ? 'wheelExclude' : 'wheelInclude', { name: src.name });
    } else {
      b.removeAttribute('aria-pressed');
      lbl = t('specialDirect', { name: src.name });
    }
    b.title = lbl;
    b.setAttribute('aria-label', lbl);
  });
  buttons.querySelectorAll('.special-btn').forEach(b => {
    const src = sources.find(s => s.key === b.dataset.key);
    if (!src) return;
    b.disabled = busy;
    const lbl = t('specialDirect', { name: src.name });
    b.title = lbl;
    b.setAttribute('aria-label', lbl);
  });
  const edit = buttons.querySelector('.direct-edit');
  if (edit) {
    edit.disabled = busy;
    edit.setAttribute('aria-pressed', String(editingWheel));
    const lbl = t(editingWheel ? 'wheelEditDone' : 'wheelEdit');
    edit.setAttribute('aria-label', lbl);
    edit.title = lbl;
    edit.replaceChildren(editingWheel ? checkIcon() : slidersIcon());
  }
}

/* ---------- History & Saved list ---------- */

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

function getSaved() {
  const list = load(SAVED_KEY, []);
  return Array.isArray(list) ? list.map(cleanEntry).filter(Boolean).slice(0, SAVED_MAX) : [];
}

function isSaved(url) {
  return getSaved().some(item => item.url === url);
}

function toggleSaved(m) {
  const entry = cleanEntry(m);
  if (!entry) return false;
  const list = getSaved();
  const exists = list.some(item => item.url === entry.url);
  const next = exists ? list.filter(item => item.url !== entry.url) : [entry, ...list].slice(0, SAVED_MAX);
  store(SAVED_KEY, next);
  renderSaved();
  return !exists;
}

function removeSaved(url) {
  const next = getSaved().filter(item => item.url !== url);
  store(SAVED_KEY, next);
  renderSaved();
  if (card.classList.contains('hit')) renderCard();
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

let historyTiles = new Map();
let savedTiles = new Map();

function renderHistory() {
  const list = getHistory();
  const next = new Map();
  historyBox.hidden = list.length === 0;
  historyList.replaceChildren(...list.map(h => {
    const key = JSON.stringify([h, t('untitled')]);
    const known = historyTiles.get(key);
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
  historyTiles = next;
}

function renderSaved() {
  const list = getSaved();
  const next = new Map();
  savedBox.hidden = list.length === 0;
  savedCount.textContent = list.length ? `(${list.length})` : '';
  savedList.replaceChildren(...list.map(h => {
    const key = JSON.stringify([h, t('untitled'), t('saveRemove')]);
    const known = savedTiles.get(key);
    if (known) {
      next.set(key, known);
      return known;
    }
    const wrap = el('div', null, { class: 'tile-wrap' });
    const tile = makeTile(h, () => {
      if (busy) return;
      show(h, null);
      revealCard();
    });
    const rem = el('button', '×', {
      type: 'button',
      class: 'tile-remove',
      'aria-label': t('saveRemove'),
      title: t('saveRemove'),
    });
    rem.addEventListener('click', e => {
      e.stopPropagation();
      removeSaved(h.url);
    });
    wrap.append(tile, rem);
    next.set(key, wrap);
    return wrap;
  }));
  savedTiles = next;
}

$('history-clear').addEventListener('click', () => {
  store(HISTORY_KEY, []);
  renderHistory();
});

$('saved-clear').addEventListener('click', () => {
  store(SAVED_KEY, []);
  renderSaved();
  if (card.classList.contains('hit')) renderCard();
});

/* ---------- Filters and keyboard ---------- */

const savedFilters = load(FILTER_KEY, {});
if (typeof savedFilters.free === 'boolean') fFree.checked = savedFilters.free;
if (typeof savedFilters.safe === 'boolean') fSafe.checked = savedFilters.safe;
if (typeof savedFilters.special === 'boolean') fSpecial.checked = savedFilters.special;
if (typeof savedFilters.challenge === 'boolean') fChallenge.checked = savedFilters.challenge;
[fFree, fSafe, fSpecial, fChallenge].forEach(f => f.addEventListener('change', () => {
  store(FILTER_KEY, {
    free: fFree.checked,
    safe: fSafe.checked,
    special: fSpecial.checked,
    challenge: fChallenge.checked,
  });
}));
fSpecial.addEventListener('change', () => {
  buildWheel();
  buildPlatformButtons();
});

spinBtn.addEventListener('click', () => roll('wheel'));
againBtn.addEventListener('click', rollAgain);
dailyBtn.addEventListener('click', rollDaily);

document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target;
  if (target && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName) || target.isContentEditable)) return;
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
  const savedExcluded = load(WHEEL_KEY, []);
  if (Array.isArray(savedExcluded)) {
    const valid = new Set(platforms.map(p => p.key));
    excluded = new Set(savedExcluded.filter(k => valid.has(k)));
    if (excluded.size >= platforms.length) excluded.clear();
  }
  buildWheel();
  buildPlatformButtons();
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
  updateSoundButton();
  updatePlatformButtons();
  buildWheel();
  renderSaved();
  renderHistory();
  renderCard();
});

applyStatic();
updateSoundButton();
renderCard();
renderSaved();
renderHistory();

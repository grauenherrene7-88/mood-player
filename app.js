'use strict';
{
const VERSION = '1.3.0';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = x => Math.max(0, Math.min(1, x));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const fmt = t => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const jaSort = (a, b) => a.localeCompare(b, 'ja', {numeric: true, sensitivity: 'base'});

const MOODS = [
  {k: 'up',   n: 'テンション',     d: '強い・明るい'},
  {k: 'dark', n: '激しい・ダーク', d: '強い・暗い'},
  {k: 'calm', n: '穏やか',         d: '弱い・明るい'},
  {k: 'sad',  n: 'さみしげ',       d: '弱い・暗い'},
];
const MOODMAP = Object.fromEntries(MOODS.map(m => [m.k, m]));
const moodName = k => k ? MOODMAP[k].n : '未判定';

const svg = d => `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">${d}</svg>`;
const IC = {
  play: svg('<path d="M8 5v14l11-7z"/>'),
  pause: svg('<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>'),
  next: svg('<path d="M6 6l8.5 6L6 18zM16 6h2v12h-2z"/>'),
  prev: svg('<path d="M18 6l-8.5 6L18 18zM6 6h2v12H6z"/>'),
  repeat: svg('<path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/>'),
  repeat1: svg('<path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/><path d="M11 10h2v5h-1.5v-3.2H11z"/>'),
  shuffle: svg('<path d="M10.6 9.2L5.4 4 4 5.4l5.2 5.2zM14.5 4l2 2L4 18.6 5.4 20 17.9 7.5l2 2V4zm.3 9.4l-1.4 1.4 3.1 3.1-2 2h5.5v-5.5l-2 2z"/>'),
  down: svg('<path d="M7 9l5 5 5-5z"/>'),
  more: svg('<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>'),
  heart: svg('<path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3 1.7-1.9 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/>'),
  heartO: svg('<path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3 1.7-1.9 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2"/>'),
  note: svg('<path d="M9 17.5a3 3 0 1 1-2-2.83V5l11-2v11.5a3 3 0 1 1-2-2.83V7.2L9 8.5z"/>'),
};

/* ---------------- 保存（IndexedDB と端末内ファイル） ---------------- */
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('mood-player', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('songs', {keyPath: 'id'}); d.createObjectStore('art'); d.createObjectStore('meta'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    let out;
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const idbAll = s => tx(s, 'readonly', st => st.getAll());
const idbKeys = s => tx(s, 'readonly', st => st.getAllKeys());
const idbGet = (s, k) => tx(s, 'readonly', st => st.get(k));
const idbPut = (s, v, k) => tx(s, 'readwrite', st => k === undefined ? st.put(v) : st.put(v, k));
const idbDel = (s, k) => tx(s, 'readwrite', st => st.delete(k));
const idbClear = s => tx(s, 'readwrite', st => st.clear());

let dirP;
function musicDir() {
  if (!dirP) dirP = navigator.storage.getDirectory().then(r => r.getDirectoryHandle('music', {create: true}));
  return dirP;
}
async function saveFile(name, file) {
  const h = await (await musicDir()).getFileHandle(name, {create: true});
  const w = await h.createWritable();
  await file.stream().pipeTo(w);
}
async function loadFile(name) { return (await (await musicDir()).getFileHandle(name)).getFile(); }
async function removeFile(name) { try { await (await musicDir()).removeEntry(name); } catch (e) {} }

/* ---------------- 状態 ---------------- */
let songs = [];
const byId = new Map();
let tags = [];
let adj = {a: 0, v: 0};
let thr = {a: .5, v: .5};
const artKnown = new Set();
const artUrls = new Map();
let importing = null;   // {i, n}
let anaStatus = null;   // {i, n}
let analyzing = false;
let randN = 10;
try { randN = +localStorage.getItem('mp-randN') === 5 ? 5 : 10; } catch (e) {}
let pickScope = '', pickIds = [];
const RECENT_MAX = 50, TOP_MAX = 50;

const albumKey = s => s.album + '\u0001' + (s.albumArtist || s.artist);
const artKeyOf = s => s.album && s.album !== '不明なアルバム' ? 'a:' + albumKey(s) : 's:' + s.id;

/* ---------------- 曲調の判定 ---------------- */
// 生の特徴量から「強さ(a)」「明るさ(v)」を 0〜1 で出す
function scores(f) {
  // 拍がはっきりしない曲はテンポの数字を信用しない（ゆったり扱い）
  const tN = clamp((f.bpm - 70) / 90) * clamp((f.onset - 0.5) / 1.5);
  const rN = clamp((f.rms + 28) / 18);
  const oN = clamp((f.onset - 1) / 4);
  const cN = clamp((f.cent - 800) / 2200);
  const mN = clamp(0.5 + f.mode * 3);
  return {a: 0.4 * rN + 0.35 * oN + 0.25 * tN, v: 0.6 * mN + 0.25 * cN + 0.15 * tN};
}
const median = arr => { const a = [...arr].sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : .5; };
function computeThr() {
  const sc = songs.filter(s => s.feat).map(s => scores(s.feat));
  let ba = .5, bv = .5;
  // 曲数が多ければ手持ちの曲の分布に合わせて基準を寄せる
  if (sc.length >= 12) { ba = .5 * .5 + .5 * median(sc.map(x => x.a)); bv = .5 * .5 + .5 * median(sc.map(x => x.v)); }
  thr = {a: ba - adj.a, v: bv - adj.v};
}
function autoMood(s) {
  if (!s.feat) return null;
  const {a, v} = scores(s.feat);
  return a >= thr.a ? (v >= thr.v ? 'up' : 'dark') : (v >= thr.v ? 'calm' : 'sad');
}
const moodOf = s => s.moodManual || autoMood(s);

// --- 解析 ---
const SR = 22050, N = 2048, H = 512, HALF = N / 2;
const rev = new Uint32Array(N), cosT = new Float32Array(HALF), sinT = new Float32Array(HALF), win = new Float32Array(N);
{
  const bits = Math.log2(N);
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); }
  for (let i = 0; i < HALF; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = -Math.sin(2 * Math.PI * i / N); }
}
const pcOfBin = new Int8Array(HALF + 1).fill(-1);
for (let k = 1; k <= HALF; k++) { const f = k * SR / N; if (f >= 130 && f <= 2000) pcOfBin[k] = (((Math.round(12 * Math.log2(f / 440)) + 69) % 12) + 12) % 12; }
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const hs = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < hs; j++, k += step) {
        const l = i + j + hs, a = i + j;
        const tr = re[l] * cosT[k] - im[l] * sinT[k], ti = re[l] * sinT[k] + im[l] * cosT[k];
        re[l] = re[a] - tr; im[l] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
const KMAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KMIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function corr(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}
async function analyze(file) {
  const ab = await file.arrayBuffer();
  const oc = new OfflineAudioContext(1, SR, SR);
  const buf = await oc.decodeAudioData(ab);
  const len = buf.length, c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const segLen = Math.min(len, SR * 20);
  const starts = len <= SR * 60 ? [Math.floor((len - segLen) / 2)] : [0.25, 0.5, 0.75].map(p => Math.floor(len * p - segLen / 2));
  const fps = SR / H;
  const minL = Math.floor(60 * fps / 200), maxL = Math.ceil(60 * fps / 50);
  const ac = new Float64Array(maxL + 1);
  const chroma = new Float64Array(12);
  const re = new Float32Array(N), im = new Float32Array(N), prev = new Float32Array(HALF + 1);
  // 打楽器のような一瞬の音を除くため、直前2フレームの振幅も持っておく
  let m1 = new Float32Array(HALF + 1), m2 = new Float32Array(HALF + 1), m0 = new Float32Array(HALF + 1);
  let sq = 0, cnt = 0, sKM = 0, sM = 0, peaks = 0, secs = 0;
  for (const st of starts) {
    const nF = Math.floor((segLen - N) / H) + 1;
    if (nF < 8) continue;
    const env = new Float32Array(nF);
    prev.fill(0);
    for (let f = 0; f < nF; f++) {
      const o = st + f * H;
      for (let i = 0; i < N; i++) {
        const x = c1 ? (c0[o + i] + c1[o + i]) * 0.5 : c0[o + i];
        if (i < H) { sq += x * x; cnt++; }
        re[i] = x * win[i]; im[i] = 0;
      }
      fft(re, im);
      let flux = 0;
      for (let k = 1; k <= HALF; k++) {
        const m = Math.hypot(re[k], im[k]);
        const lm = Math.log1p(10 * m);
        const d = lm - prev[k]; if (d > 0) flux += d;
        prev[k] = lm;
        m0[k] = m;
        if (f >= 2) {
          const hm = Math.min(m0[k], m1[k], m2[k]);
          sKM += k * hm; sM += hm;
          const pc = pcOfBin[k]; if (pc >= 0) chroma[pc] += hm;
        }
      }
      const tmp = m2; m2 = m1; m1 = m0; m0 = tmp;
      env[f] = f ? flux : 0;
    }
    // 包絡から緩やかな変化を除いて拍の山だけ残す
    const w = 16, det = new Float32Array(nF);
    let acc = 0;
    for (let f = 0; f < nF; f++) {
      acc += env[f]; if (f >= w) acc -= env[f - w];
      const mean = acc / Math.min(f + 1, w);
      det[f] = Math.max(0, env[f] - mean);
    }
    // フレーム単位のずれで拍を取り逃さないよう、少しぼかしてから周期を探す
    const sm = new Float32Array(nF);
    for (let f = 2; f < nF - 2; f++) sm[f] = 0.1 * det[f - 2] + 0.2 * det[f - 1] + 0.4 * det[f] + 0.2 * det[f + 1] + 0.1 * det[f + 2];
    for (let L = minL; L <= maxL; L++) { let s = 0; for (let f = L; f < nF; f++) s += sm[f] * sm[f - L]; ac[L] += s / (nF - L); }
    let m = 0, v = 0; for (const x of det) m += x; m /= nF; for (const x of det) v += (x - m) ** 2; const sd = Math.sqrt(v / nF);
    const th = m + 0.8 * sd; let last = -99;
    for (let f = 1; f < nF - 1; f++) if (det[f] > th && det[f] >= det[f - 1] && det[f] >= det[f + 1] && f - last >= 5) { peaks++; last = f; }
    secs += nF / fps;
    await sleep(0);
  }
  let best = 0, bestL = 0;
  for (let L = minL; L <= maxL; L++) {
    const bpm = 60 * fps / L;
    const wgt = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.6) ** 2);
    if (ac[L] * wgt > best) { best = ac[L] * wgt; bestL = L; }
  }
  const ch = [...chroma];
  let maj = -1, min = -1;
  for (let r = 0; r < 12; r++) {
    const rot = i => ch[(i + r) % 12];
    const x = Array.from({length: 12}, (_, i) => rot(i));
    maj = Math.max(maj, corr(x, KMAJ)); min = Math.max(min, corr(x, KMIN));
  }
  const r2 = n => Math.round(n * 100) / 100;
  return {
    duration: buf.duration,
    feat: {
      bpm: bestL ? Math.round(60 * fps / bestL) : 100,
      rms: r2(10 * Math.log10(sq / Math.max(1, cnt) + 1e-12)),
      onset: r2(secs ? peaks / secs : 0),
      cent: Math.round(sM ? sKM / sM * SR / N : 0),
      mode: r2(maj - min),
    },
  };
}

async function startAnalysis() {
  if (analyzing) return;
  analyzing = true; wake(true);
  try {
    const list = songs.filter(s => !s.feat && !s.featErr);
    let i = 0;
    for (const s of list) {
      i++;
      if (!byId.has(s.id)) continue;
      anaStatus = {i, n: list.length}; progressUI();
      try {
        const r = await analyze(await loadFile(s.file));
        s.feat = r.feat; if (!s.duration) s.duration = r.duration;
      } catch (e) { console.warn('解析できませんでした', s.name, e); s.featErr = true; }
      if (byId.has(s.id)) await idbPut('songs', s);
      if (i % 5 === 0) { computeThr(); softRender(); }
      await sleep(20);
    }
  } finally {
    analyzing = false; anaStatus = null; computeThr(); progressUI(); softRender(); wake(false);
  }
}

/* ---------------- 取り込み ---------------- */
function readTags(file) {
  return new Promise(res => {
    if (!window.jsmediatags) return res({});
    const to = setTimeout(() => res({}), 15000);
    try {
      jsmediatags.read(file, {
        onSuccess: t => {
          clearTimeout(to);
          const g = t.tags || {};
          const raw = k => (g[k] && g[k].data) || '';
          res({title: g.title, artist: g.artist, album: g.album, track: g.track, picture: g.picture,
            albumArtist: typeof raw('TPE2') === 'string' ? raw('TPE2') : (typeof raw('aART') === 'string' ? raw('aART') : '')});
        },
        onError: () => { clearTimeout(to); res({}); },
      });
    } catch (e) { clearTimeout(to); res({}); }
  });
}
const AUDIO_RE = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav)$/i;
async function importFiles(fileList) {
  const files = [...fileList].filter(f => AUDIO_RE.test(f.name) || /^audio\//.test(f.type));
  if (!files.length) { toast('音楽ファイルが見つかりませんでした'); return; }
  if (importing) { toast('取り込み中です'); return; }
  try { if (navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
  wake(true);
  const seen = new Set(songs.map(s => s.name + '|' + s.size));
  let added = 0, failed = 0, skipped = 0, i = 0;
  importing = {i: 0, n: files.length};
  for (const f of files) {
    importing.i = ++i; progressUI();
    if (seen.has(f.name + '|' + f.size)) { skipped++; continue; }
    try {
      const id = uid();
      const ext = (f.name.match(/\.[a-z0-9]+$/i) || ['.mp3'])[0].toLowerCase();
      const t = await readTags(f);
      await saveFile(id + ext, f);
      const s = {
        id, file: id + ext, name: f.name, size: f.size,
        title: (t.title || '').trim() || f.name.replace(/\.[^.]+$/, ''),
        artist: (t.artist || '').trim() || '不明なアーティスト',
        album: (t.album || '').trim() || '不明なアルバム',
        albumArtist: (t.albumArtist || '').trim(),
        track: parseInt(t.track, 10) || 0,
        duration: 0, art: null, feat: null, moodManual: null, tags: [], added: Date.now(),
      };
      if (t.picture && t.picture.data && t.picture.data.length) {
        const key = artKeyOf(s); s.art = key;
        if (!artKnown.has(key)) {
          await idbPut('art', new Blob([new Uint8Array(t.picture.data)], {type: t.picture.format || 'image/jpeg'}), key);
          artKnown.add(key);
        }
      }
      await idbPut('songs', s);
      songs.push(s); byId.set(id, s); seen.add(f.name + '|' + f.size); added++;
    } catch (e) { console.error(e); failed++; }
    if (i % 10 === 0) softRender();
  }
  importing = null; progressUI(); wake(false);
  toast(`${added}曲を取り込みました` + (skipped ? `（${skipped}曲は取り込み済み）` : '') + (failed ? `（${failed}曲は失敗）` : ''));
  render();
  startAnalysis();
}

/* ---------------- 画面のスリープ防止（取り込み・解析中） ---------------- */
let wl = null;
async function wake(on) {
  try {
    if (on && !wl && navigator.wakeLock && document.visibilityState === 'visible') {
      wl = await navigator.wakeLock.request('screen');
      wl.addEventListener('release', () => { wl = null; });
    } else if (!on && wl && !importing && !analyzing) { await wl.release(); wl = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (importing || analyzing)) wake(true); });

/* ---------------- ジャケット画像 ---------------- */
async function artUrl(key) {
  if (!key) return null;
  if (artUrls.has(key)) return artUrls.get(key);
  const p = idbGet('art', key).then(b => b ? URL.createObjectURL(b) : null).catch(() => null);
  artUrls.set(key, p);
  return p;
}
function thumb(key, cls = 'th') { return `<span class="${cls}" ${key ? `data-art="${esc(key)}"` : ''}>${key ? '' : IC.note}</span>`; }
async function fillArt(root = document) {
  for (const el of $$('[data-art]', root)) {
    const k = el.dataset.art; el.removeAttribute('data-art');
    const u = await artUrl(k);
    if (u) { el.style.backgroundImage = `url("${u}")`; el.textContent = ''; }
    else el.innerHTML = IC.note;
  }
}

/* ---------------- 範囲（スコープ）と並び ---------------- */
const byTrack = (a, b) => jaSort(a.album, b.album) || (a.track - b.track) || jaSort(a.title, b.title);
function scopeSongs(scope) {
  const [type, ...rest] = scope.split(':'); const key = rest.join(':');
  let list;
  if (type === 'all') list = [...songs].sort((a, b) => jaSort(a.title, b.title));
  else if (type === 'mood') list = songs.filter(s => (moodOf(s) || 'none') === key).sort((a, b) => jaSort(a.title, b.title));
  else if (type === 'tag') list = songs.filter(s => s.tags.includes(key)).sort((a, b) => jaSort(a.title, b.title));
  else if (type === 'album') list = songs.filter(s => albumKey(s) === key).sort((a, b) => (a.track - b.track) || jaSort(a.title, b.title));
  else if (type === 'artist') list = songs.filter(s => s.artist === key).sort(byTrack);
  else if (type === 'fav') list = songs.filter(s => s.fav).sort((a, b) => jaSort(a.title, b.title));
  else if (type === 'recent') list = songs.filter(s => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, RECENT_MAX);
  else if (type === 'top') list = songs.filter(s => s.plays).sort((a, b) => (b.plays - a.plays) || (b.lastPlayed - a.lastPlayed)).slice(0, TOP_MAX);
  else list = [];
  return list;
}
function shuffled(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function scopeTitle(scope) {
  const [type, ...rest] = scope.split(':'); const key = rest.join(':');
  if (type === 'all') return 'すべての曲';
  if (type === 'mood') return key === 'none' ? '未判定' : moodName(key);
  if (type === 'tag') return '#' + key;
  if (type === 'album') return key.split('\u0001')[0];
  if (type === 'artist') return key;
  if (type === 'fav') return 'お気に入り';
  if (type === 'recent') return '最近聴いた曲';
  if (type === 'top') return 'よく聴く曲';
  return '';
}

/* ---------------- 再生 ---------------- */
const audio = new Audio();
audio.preload = 'auto';
let queue = [], qi = -1, repeat = 'off', curUrl = null, loadToken = 0;
const cur = () => byId.get(queue[qi]);

async function playIds(ids, start = 0, msg) {
  if (!ids.length) { toast('曲がありません'); return; }
  queue = ids.slice(); qi = start;
  await loadCurrent(true);
  if (msg) toast(msg);
}
async function loadCurrent(autoplay, at = 0) {
  const s = cur();
  if (!s) { updatePlayer(); return; }
  const tok = ++loadToken;
  resetListen();
  try {
    const f = await loadFile(s.file);
    if (tok !== loadToken) return;
    if (curUrl) URL.revokeObjectURL(curUrl);
    curUrl = URL.createObjectURL(f);
    audio.src = curUrl;
    if (at) audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; }, {once: true});
    if (autoplay) await audio.play();
  } catch (e) {
    console.warn(e);
    if (autoplay && e && e.name === 'NotAllowedError') toast('再生ボタンを押してください');
    else if (e && e.name !== 'AbortError') toast('再生できませんでした：' + s.title);
  }
  updatePlayer(); setSession(s); saveState();
}
function next(auto) {
  if (!queue.length) return;
  if (auto && repeat === 'one') { resetListen(); audio.currentTime = 0; audio.play(); return; }
  if (qi < queue.length - 1) qi++;
  else if (repeat === 'all') qi = 0;
  else { if (auto) { audio.pause(); audio.currentTime = 0; updatePlayer(); } return; }
  loadCurrent(true);
}
function prev() {
  if (!queue.length) return;
  if (audio.currentTime > 3 || qi === 0) { audio.currentTime = 0; return; }
  qi--; loadCurrent(true);
}
function togglePlay() {
  if (!cur()) return;
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
audio.addEventListener('ended', () => next(true));
audio.addEventListener('play', () => { updatePP(); });
audio.addEventListener('pause', () => { updatePP(); saveState(); });
audio.addEventListener('loadedmetadata', () => {
  const s = cur();
  if (s && !s.duration && isFinite(audio.duration)) { s.duration = audio.duration; idbPut('songs', s).catch(() => {}); }
  updateTime();
});
/* ---------------- 再生回数と履歴 ---------------- */
// 30秒以上（短い曲は半分以上）聴いたら1回と数える。早送りした分は数えない
let listened = 0, lastT = 0, counted = false;
function resetListen() { listened = 0; lastT = 0; counted = false; }
audio.addEventListener('seeked', () => { lastT = audio.currentTime; });
async function markPlayed(s) {
  s.plays = (s.plays || 0) + 1; s.lastPlayed = Date.now();
  try { await idbPut('songs', s); } catch (e) {}
  if (!$('#edit').hidden && editId === s.id) renderEdit();
  softRender();
}
let lastPos = 0;
audio.addEventListener('timeupdate', () => {
  const t = audio.currentTime, d = t - lastT;
  if (d > 0 && d < 1.5 && !audio.paused) listened += d;
  lastT = t;
  const s = cur();
  if (s && !counted) {
    const dur = isFinite(audio.duration) ? audio.duration : (s.duration || 60);
    if (listened >= Math.min(30, dur / 2)) { counted = true; markPlayed(s); }
  }
  updateTime();
  const now = Date.now();
  if (now - lastPos > 5000) { lastPos = now; saveState(); posState(); }
});

function setSession(s) {
  if (!('mediaSession' in navigator) || !s) return;
  const md = {title: s.title, artist: s.artist, album: s.album};
  navigator.mediaSession.metadata = new MediaMetadata(md);
  artUrl(s.art).then(u => {
    if (u && cur() === s) navigator.mediaSession.metadata = new MediaMetadata({...md, artwork: [{src: u, sizes: '512x512'}]});
  });
}
function posState() {
  try { if ('mediaSession' in navigator && isFinite(audio.duration)) navigator.mediaSession.setPositionState({duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1}); } catch (e) {}
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) {} };
  h('play', () => audio.play()); h('pause', () => audio.pause());
  h('previoustrack', prev); h('nexttrack', () => next(false));
  h('seekto', d => { audio.currentTime = d.seekTime; posState(); });
  h('seekbackward', d => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
  h('seekforward', d => { audio.currentTime = audio.currentTime + (d.seekOffset || 10); });
}
function saveState() {
  try { localStorage.setItem('mp-state', JSON.stringify({queue, qi, t: audio.currentTime || 0, repeat})); } catch (e) {}
}
async function restoreState() {
  try {
    const st = JSON.parse(localStorage.getItem('mp-state') || 'null');
    if (!st) return;
    repeat = st.repeat || 'off';
    queue = (st.queue || []).filter(id => byId.has(id));
    qi = Math.min(Math.max(0, st.qi | 0), queue.length - 1);
    if (queue.length) await loadCurrent(false, st.t || 0);
  } catch (e) {}
}

/* ---------------- プレイヤー表示 ---------------- */
function updatePP() {
  const icon = audio.paused ? IC.play : IC.pause;
  $('#minipp').innerHTML = icon; $('#ppbig').innerHTML = icon;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
}
let seeking = false;
function updateTime() {
  const d = isFinite(audio.duration) ? audio.duration : (cur() && cur().duration) || 0;
  const p = d ? audio.currentTime / d : 0;
  $('#minip').style.width = (p * 100) + '%';
  if (!seeking) $('#seek').value = Math.round(p * 1000);
  $('#tcur').textContent = fmt(audio.currentTime); $('#tdur').textContent = fmt(d);
}
function moodChip(s, act = 'editcur') {
  const m = moodOf(s) || 'none';
  return `<button class="chip on m-${m}" data-act="${act}" data-id="${esc(s.id)}"><i class="dot"></i>${esc(moodName(moodOf(s)))}${s.moodManual ? '' : (s.feat ? '（自動）' : '')}</button>`;
}
function updatePlayer() {
  const s = cur();
  $('#mini').hidden = !s;
  updatePP();
  if (!s) return;
  $('#minit').textContent = s.title; $('#minis').textContent = s.artist;
  $('#pt').textContent = s.title; $('#ps').textContent = s.artist + ' · ' + s.album;
  $('#pmood').innerHTML = moodChip(s) + heartBtn(s);
  const ma = $('#miniart'); ma.style.backgroundImage = ''; ma.innerHTML = IC.note;
  artUrl(s.art).then(u => { if (u && cur() === s) { ma.style.backgroundImage = `url("${u}")`; ma.textContent = ''; } });
  $('#rep').innerHTML = repeat === 'one' ? IC.repeat1 : IC.repeat;
  $('#rep').classList.toggle('on', repeat !== 'off');
  $('#rep').setAttribute('aria-label', {off: 'リピートなし', all: '全体リピート', one: '1曲リピート'}[repeat]);
  if (!$('#player').hidden) renderQueue();
  updateTime();
  // 一覧で再生中の行を強調
  for (const r of $$('.row[data-id]')) r.classList.toggle('cur', r.dataset.id === s.id);
}
function renderQueue() {
  $('#qh').textContent = `再生リスト（${qi + 1} / ${queue.length}曲）`;
  $('#queue').innerHTML = queue.map((id, i) => {
    const s = byId.get(id); if (!s) return '';
    return `<li class="row${i === qi ? ' cur' : ''}"><button class="main" data-act="jump" data-i="${i}"><span class="qn">${i + 1}</span><span class="tx"><span class="t">${esc(s.title)}</span><span class="s">${esc(s.artist)}</span></span><i class="dot m-${moodOf(s) || 'none'}"></i></button></li>`;
  }).join('');
  const c = $('#queue .cur'); if (c) c.scrollIntoView({block: 'nearest'});
}

/* ---------------- 画面 ---------------- */
let tab = 'home';
let stack = [];        // 詳細画面のスコープ
let search = '';
const lists = {};      // 一覧ごとの曲ID（タップで再生用）

function setTitle(t, back) { $('#ttl').textContent = t; $('#back').hidden = !back; $('#back').innerHTML = '‹'; }
function render() {
  for (const b of $$('nav button')) b.classList.toggle('on', b.dataset.tab === tab);
  const v = $('#view');
  if (stack.length) v.innerHTML = detailView(stack[stack.length - 1]);
  else v.innerHTML = ({home: homeView, songs: songsView, albums: albumsView, artists: artistsView, settings: settingsView})[tab]();
  fillArt(v);
  progressUI();
  const s = cur(); if (s) for (const r of $$('.row[data-id]')) r.classList.toggle('cur', r.dataset.id === s.id);
}
function softRender() { if (!stack.length && (tab === 'home' || tab === 'settings')) render(); }

function ago(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return m + '分前';
  const h = Math.floor(m / 60); if (h < 24) return h + '時間前';
  const d = Math.floor(h / 24); if (d < 7) return d + '日前';
  const dt = new Date(t); return `${dt.getMonth() + 1}/${dt.getDate()}`;
}
const playsTxt = s => s.plays ? ` · ${s.plays}回` : '';
function heartBtn(s) {
  return `<button class="fav${s.fav ? ' on' : ''}" data-act="fav" data-id="${esc(s.id)}" aria-pressed="${!!s.fav}" aria-label="お気に入り">${s.fav ? IC.heart : IC.heartO}</button>`;
}
function songRows(list, lid, sub) {
  lists[lid] = list.map(s => s.id);
  if (!list.length) return '<p class="empty">曲がありません</p>';
  sub = sub || (s => `${esc(s.artist)} · ${esc(s.album)}${playsTxt(s)}`);
  return '<ul class="list">' + list.map((s, i) =>
    `<li class="row" data-id="${esc(s.id)}"><button class="main" data-act="play" data-l="${lid}" data-i="${i}">${thumb(s.art)}<span class="tx"><span class="t">${esc(s.title)}</span><span class="s">${sub(s)}</span></span><i class="dot m-${moodOf(s) || 'none'}" title="${esc(moodName(moodOf(s)))}"></i></button>${heartBtn(s)}<button class="more" data-act="edit" data-id="${esc(s.id)}" aria-label="曲の設定">${IC.more}</button></li>`
  ).join('') + '</ul>';
}
function scopeButtons(scope, n) {
  return `<div class="tools"><button class="btn pri" data-act="rand" data-scope="${esc(scope)}">ランダム${randN}曲</button><button class="btn" data-act="all" data-scope="${esc(scope)}">${IC.play} 全部再生</button><button class="btn" data-act="shuf" data-scope="${esc(scope)}">${IC.shuffle} シャッフル</button></div>`;
}
function homeView() {
  setTitle('曲調プレイヤー', false);
  if (!songs.length) return `<div class="welcome"><h2>まず曲を取り込みましょう</h2><p>スマホに入っている音楽ファイルを選ぶと、アプリの中に保存されます。保存した曲はネットがなくても再生できます。</p><div class="tools"><button class="btn pri" data-act="pickfiles">ファイルを選ぶ</button><button class="btn" data-act="pickdir">フォルダを選ぶ</button></div></div>`;
  const cnt = {up: 0, dark: 0, calm: 0, sad: 0, none: 0};
  for (const s of songs) cnt[moodOf(s) || 'none']++;
  const tile = k => `<div class="tile m-${k}"><button class="tname" data-act="open" data-scope="mood:${k}">${MOODMAP[k].n}<span>${cnt[k]}曲 · ${MOODMAP[k].d}</span></button><div class="tbtn"><button data-act="rand" data-scope="mood:${k}">ランダム${randN}曲</button><button data-act="all" data-scope="mood:${k}">全部</button></div></div>`;
  const tagCount = t => songs.filter(s => s.tags.includes(t)).length;
  return `<div class="seg"><span>ランダムで選ぶ曲数</span>${[5, 10].map(n => `<button data-act="randn" data-n="${n}" class="${n === randN ? 'on' : ''}" aria-pressed="${n === randN}">${n}曲</button>`).join('')}</div>
  <button class="rand-all" data-act="rand" data-scope="all">すべての曲からランダム${randN}曲</button>
  <div class="quad"><span></span><span class="ax">明るい</span><span class="ax">暗い</span>
  <span class="ax v">強い</span>${tile('up')}${tile('dark')}
  <span class="ax v">弱い</span>${tile('calm')}${tile('sad')}</div>
  <p class="status" id="hstat"></p>
  ${cnt.none ? `<p class="status"><button class="chip" data-act="open" data-scope="mood:none"><i class="dot m-none"></i>未判定 ${cnt.none}曲</button></p>` : ''}
  <h2 class="sec">お気に入りと履歴</h2>
  <div class="taglist">${[['fav', IC.heart + ' お気に入り'], ['recent', '最近聴いた曲'], ['top', 'よく聴く曲']].map(([k, label]) => { const n = scopeSongs(k).length; return `<div class="tagrow${k === 'fav' ? ' favrow' : ''}"><button class="nm" data-act="open" data-scope="${k}">${label}<span>${n}曲</span></button>${n ? `<button class="b" data-act="rand" data-scope="${k}">ランダム${randN}曲</button><button class="b" data-act="all" data-scope="${k}">全部</button>` : ''}</div>`; }).join('')}</div>
  <h2 class="sec">自分のタグ</h2>
  ${tags.length ? '<div class="taglist">' + tags.map(t => `<div class="tagrow"><button class="nm" data-act="open" data-scope="tag:${esc(t)}">#${esc(t)}<span>${tagCount(t)}曲</span></button><button class="b" data-act="rand" data-scope="tag:${esc(t)}">ランダム${randN}曲</button><button class="b" data-act="all" data-scope="tag:${esc(t)}">全部</button></div>`).join('') + '</div>'
    : '<p class="mu" style="font-size:14px">曲の「⋯」から「切ない」「作業用」などのタグを自由に付けられます。</p>'}`;
}
function songsView() {
  setTitle('曲', false);
  return `<input class="search" id="q" type="search" placeholder="曲名・アーティスト・アルバムで検索" value="${esc(search)}">${scopeButtons('all')}<div id="sl">${songListFiltered()}</div>`;
}
function songListFiltered() {
  const q = search.trim().toLowerCase();
  const list = scopeSongs('all').filter(s => !q || (s.title + ' ' + s.artist + ' ' + s.album).toLowerCase().includes(q));
  return `<p class="mu" style="font-size:13px;margin:0 0 4px">${list.length}曲</p>` + songRows(list, 'songs');
}
function albumsView() {
  setTitle('アルバム', false);
  const m = new Map();
  for (const s of songs) { const k = albumKey(s); if (!m.has(k)) m.set(k, {k, album: s.album, artist: s.albumArtist || s.artist, art: s.art, n: 0}); const a = m.get(k); a.n++; if (!a.art && s.art) a.art = s.art; }
  const al = [...m.values()].sort((a, b) => jaSort(a.album, b.album));
  if (!al.length) return '<p class="empty">まだ曲がありません</p>';
  return '<div class="grid">' + al.map(a => `<button class="card" data-act="open" data-scope="album:${esc(a.k)}">${thumb(a.art)}<span class="t">${esc(a.album)}</span><span class="s">${esc(a.artist)} · ${a.n}曲</span></button>`).join('') + '</div>';
}
function artistsView() {
  setTitle('アーティスト', false);
  const m = new Map();
  for (const s of songs) { if (!m.has(s.artist)) m.set(s.artist, {n: 0, albums: new Set(), art: null}); const a = m.get(s.artist); a.n++; a.albums.add(s.album); if (!a.art && s.art) a.art = s.art; }
  const ar = [...m.entries()].sort((a, b) => jaSort(a[0], b[0]));
  if (!ar.length) return '<p class="empty">まだ曲がありません</p>';
  return '<ul class="list">' + ar.map(([n, a]) => `<li class="row"><button class="main" data-act="open" data-scope="artist:${esc(n)}">${thumb(a.art)}<span class="tx"><span class="t">${esc(n)}</span><span class="s">${a.albums.size}アルバム · ${a.n}曲</span></span></button></li>`).join('') + '</ul>';
}
function detailView(scope) {
  const list = scopeSongs(scope);
  const title = scopeTitle(scope);
  setTitle(title, true);
  const [type] = scope.split(':');
  let head = '';
  if (type === 'album' && list.length) head = `<div class="dhead">${thumb(list.find(s => s.art)?.art)}<div><h2>${esc(list[0].album)}</h2><p class="mu" style="margin:4px 0 0">${esc(list[0].albumArtist || list[0].artist)} · ${list.length}曲</p></div></div>`;
  else if (type === 'mood') { const k = scope.slice(5); head = `<p class="mu" style="margin:0 0 12px">${k === 'none' ? '解析待ち、または解析できなかった曲です。' : esc(MOODMAP[k].d) + ' · '}${list.length}曲</p>`; }
  else if (type === 'fav') head = `<p class="mu" style="margin:0 0 12px">${list.length}曲${list.length ? '' : '。曲の一覧や再生画面のハートを押すと、ここに入ります。'}</p>`;
  else if (type === 'recent') head = `<p class="mu" style="margin:0 0 12px">直近${RECENT_MAX}曲まで、新しい順に並びます。${list.length ? '' : '30秒以上聴いた曲がここに入ります。'}</p>`;
  else if (type === 'top') head = `<p class="mu" style="margin:0 0 12px">再生回数の多い順に${TOP_MAX}曲まで並びます。</p>`;
  else head = `<p class="mu" style="margin:0 0 12px">${list.length}曲</p>`;
  const sub = type === 'recent' ? (s => `${ago(s.lastPlayed)} · ${esc(s.artist)}${playsTxt(s)}`)
    : type === 'top' ? (s => `${s.plays}回 · ${esc(s.artist)}`) : null;
  return head + (list.length ? scopeButtons(scope) : '') + songRows(list, 'detail', sub);
}
let installEvt = null;
function settingsView() {
  setTitle('設定', false);
  const analyzed = songs.filter(s => s.feat).length, errs = songs.filter(s => s.featErr).length, manual = songs.filter(s => s.moodManual).length;
  const dirOK = 'webkitdirectory' in document.createElement('input');
  return `
  <div class="box"><h3>曲の取り込み</h3>
    <p>スマホの音楽ファイルを選んでください。アプリの中にコピーして保存するので、ネットがなくても再生できます。同じ曲は二重に取り込まれません。</p>
    <div class="tools"><button class="btn pri" data-act="pickfiles">ファイルを選ぶ</button>${dirOK ? '<button class="btn" data-act="pickdir">フォルダを選ぶ</button>' : ''}</div>
    <div id="impbox"></div>
  </div>
  <div class="box"><h3>曲調の自動判定</h3>
    <p>判定済み ${analyzed} / ${songs.length}曲${errs ? `（解析できなかった曲 ${errs}）` : ''}。手で直した曲 ${manual}曲は、判定し直しても変わりません。</p>
    <div id="anabox"></div>
    <div class="lbl">判定の基準を全体的にずらす</div>
    <div class="rng"><span>落ち着き寄り</span><input type="range" id="adja" min="-0.2" max="0.2" step="0.02" value="${adj.a}" aria-label="強さの基準"><span>テンション寄り</span></div>
    <div class="rng"><span>暗め</span><input type="range" id="adjv" min="-0.2" max="0.2" step="0.02" value="${adj.v}" aria-label="明るさの基準"><span>明るめ</span></div>
    <div class="tools" style="margin-top:10px"><button class="btn" data-act="reanalyze">すべて判定し直す</button></div>
  </div>
  <div class="box"><h3>タグ</h3>
    <p>タグは曲の「⋯」から付けられます。ここで追加・削除もできます。</p>
    <div class="chips">${tags.map(t => `<button class="chip" data-act="deltag" data-t="${esc(t)}">#${esc(t)} ✕</button>`).join('') || '<span class="mu" style="font-size:14px">まだありません</span>'}</div>
    <form class="addtag" id="tagform"><input id="newtag" placeholder="新しいタグ（例：切ない）" maxlength="20"><button class="btn">追加</button></form>
  </div>
  <div class="box"><h3>再生回数と履歴</h3><p>30秒以上（短い曲は半分以上）聴くと1回と数えます。お気に入りは消えません。</p><button class="btn" data-act="resetplays">再生回数と履歴をリセット</button></div>
  <div class="box"><h3>保存容量</h3><p id="quota">確認中…</p>${installEvt ? '<div class="tools"><button class="btn pri" data-act="install">ホーム画面に追加</button></div>' : ''}</div>
  <div class="box"><h3>全曲を削除</h3><p>アプリの中の曲と設定をすべて消します。スマホ本体の元の曲は消えません。</p><button class="btn danger" data-act="wipe" id="wipe">全曲を削除</button></div>
  <p class="mu" style="font-size:12px;text-align:center">曲調プレイヤー v${VERSION}</p>`;
}
async function showQuota() {
  const el = $('#quota'); if (!el) return;
  try {
    const e = await navigator.storage.estimate();
    const p = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const gb = n => (n / 1024 ** 3).toFixed(2) + 'GB';
    el.textContent = `使用中 ${gb(e.usage || 0)} / 使える上限の目安 ${gb(e.quota || 0)}。${p ? '保存データは自動では消されません。' : 'ホーム画面に追加すると、保存データが自動で消されにくくなります。'}`;
  } catch (err) { el.textContent = '容量を確認できませんでした'; }
}
function progressUI() {
  const bar = $('#bar');
  const st = importing ? importing : anaStatus;
  bar.style.width = st ? (st.i / st.n * 100) + '%' : '0';
  const imp = $('#impbox');
  if (imp) imp.innerHTML = importing ? `<div class="prog"><i style="width:${importing.i / importing.n * 100}%"></i></div><p>取り込み中 ${importing.i} / ${importing.n}　画面を開いたままにしてください</p>` : '';
  const ana = $('#anabox');
  if (ana) ana.innerHTML = anaStatus ? `<div class="prog"><i style="width:${anaStatus.i / anaStatus.n * 100}%"></i></div><p>判定中 ${anaStatus.i} / ${anaStatus.n}</p>` : '';
  const hs = $('#hstat');
  if (hs) hs.textContent = importing ? `取り込み中 ${importing.i} / ${importing.n}…` : anaStatus ? `曲調を判定中 ${anaStatus.i} / ${anaStatus.n}…（判定が済んだ曲から振り分けられます）` : '';
  if (tab === 'settings' && !stack.length) showQuota();
}

/* ---------------- ランダムに選んだ曲の確認 ---------------- */
function reroll() {
  pickIds = shuffled(scopeSongs(pickScope)).slice(0, randN).map(s => s.id);
  renderPick();
}
function renderPick() {
  const list = pickIds.map(id => byId.get(id)).filter(Boolean);
  const p = $('#pickp');
  p.innerHTML = `<h3>${esc(scopeTitle(pickScope))}からランダムに${list.length}曲</h3>
  <p class="mu" style="font-size:13px;margin:4px 0 8px">曲をタップすると、その曲から再生します。</p>
  ${list.length ? '<ul class="list">' + list.map((s, i) => `<li class="row"><button class="main" data-act="pickplay" data-i="${i}">${thumb(s.art)}<span class="tx"><span class="t">${esc(s.title)}</span><span class="s">${esc(s.artist)} · ${esc(s.album)}</span></span><i class="dot m-${moodOf(s) || 'none'}"></i></button></li>`).join('') + '</ul>' : '<p class="empty">曲がありません</p>'}
  <div class="tools" style="margin-top:14px">${list.length ? `<button class="btn pri" data-act="pickplay" data-i="0">${IC.play} 再生</button><button class="btn" data-act="reroll">${IC.shuffle} 選び直す</button>` : ''}<button class="btn" data-act="closepick" style="margin-left:auto">閉じる</button></div>`;
  fillArt(p);
}

/* ---------------- 曲の編集シート ---------------- */
let editId = null, wipeArmed = false, delArmed = false;
function openEdit(id) {
  editId = id; delArmed = false; guard();
  renderEdit();
  $('#edit').hidden = false;
}
function featText(f) {
  if (!f) return '';
  const {a, v} = scores(f);
  const lvl = x => x < .35 ? '弱め' : x < .65 ? 'ふつう' : '強め';
  const mode = f.mode > 0.04 ? '長調寄り' : f.mode < -0.04 ? '短調寄り' : '長調・短調どちらとも';
  return `テンポ ${f.onset < 1.2 ? 'ゆったり' : '約' + f.bpm} · ${mode} · 強さ ${lvl(a)} · 明るさ ${v < .4 ? '暗め' : v < .6 ? 'ふつう' : '明るめ'}`;
}
function renderEdit() {
  const s = byId.get(editId); if (!s) { $('#edit').hidden = true; return; }
  const am = autoMood(s);
  $('#editp').innerHTML = `
  <h3>${esc(s.title)}</h3><p class="mu" style="margin:2px 0 12px;font-size:14px">${esc(s.artist)} · ${esc(s.album)}</p>
  <div class="chips" style="margin-top:0"><button class="chip favchip${s.fav ? ' on' : ''}" data-act="fav" data-id="${esc(s.id)}">${s.fav ? IC.heart : IC.heartO} お気に入り</button><span class="mu" style="font-size:13px;align-self:center">${s.plays ? `再生 ${s.plays}回 · 最後に聴いたのは${ago(s.lastPlayed)}` : 'まだ再生記録はありません'}</span></div>
  <div class="lbl">曲調</div>
  <div class="chips">
    <button class="chip ${!s.moodManual ? 'on m-' + (am || 'none') : ''}" data-act="setmood" data-k="">自動（${esc(am ? moodName(am) : s.featErr ? '解析できず' : '判定待ち')}）</button>
    ${MOODS.map(m => `<button class="chip m-${m.k} ${s.moodManual === m.k ? 'on' : ''}" data-act="setmood" data-k="${m.k}"><i class="dot"></i>${m.n}</button>`).join('')}
  </div>
  ${s.feat ? `<p class="mu" style="font-size:12px;margin:-8px 0 14px">${esc(featText(s.feat))}</p>` : ''}
  <div class="lbl">タグ</div>
  <div class="chips">${tags.map(t => `<button class="chip ${s.tags.includes(t) ? 'on' : ''}" data-act="toggletag" data-t="${esc(t)}">#${esc(t)}</button>`).join('') || '<span class="mu" style="font-size:14px">タグはまだありません</span>'}</div>
  <form class="addtag" id="edittag"><input id="edtag" placeholder="新しいタグを作って付ける" maxlength="20"><button class="btn">追加</button></form>
  <div class="tools"><button class="btn" data-act="playnext">次に再生</button><button class="btn danger" data-act="delsong">${delArmed ? 'もう一度押すと削除' : 'この曲を削除'}</button><button class="btn" data-act="closeedit" style="margin-left:auto">閉じる</button></div>`;
}
async function saveSong(s) { await idbPut('songs', s); }
async function addTag(name) {
  name = name.trim().replace(/^#/, '');
  if (!name) return null;
  if (!tags.includes(name)) { tags.push(name); await idbPut('meta', tags, 'tags'); }
  return name;
}

/* ---------------- 操作 ---------------- */
document.addEventListener('click', async e => {
  const nb = e.target.closest('nav button');
  if (nb) { tab = nb.dataset.tab; stack = []; render(); window.scrollTo(0, 0); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, scope = el.dataset.scope;
  if (act !== 'wipe' && wipeArmed) { wipeArmed = false; const w = $('#wipe'); if (w) w.textContent = '全曲を削除'; }
  switch (act) {
    case 'rand': pickScope = scope; reroll(); $('#pick').hidden = false; guard(); break;
    case 'reroll': reroll(); break;
    case 'randn': randN = +el.dataset.n; try { localStorage.setItem('mp-randN', randN); } catch (err) {} render(); break;
    case 'pickplay': $('#pick').hidden = true; await playIds(pickIds, +el.dataset.i || 0); $('#player').hidden = false; renderQueue(); break;
    case 'closepick': $('#pick').hidden = true; break;
    case 'all': playIds(scopeSongs(scope).map(s => s.id)); break;
    case 'shuf': playIds(shuffled(scopeSongs(scope)).map(s => s.id), 0, 'シャッフル再生'); break;
    case 'open': stack.push(scope); guard(); render(); window.scrollTo(0, 0); break;
    case 'back': stack.pop(); render(); break;
    case 'play': playIds(lists[el.dataset.l], +el.dataset.i); break;
    case 'edit': openEdit(el.dataset.id); break;
    case 'fav': {
      const s = byId.get(el.dataset.id); if (!s) break;
      s.fav = !s.fav; await saveSong(s);
      for (const b of $$(`.fav[data-id="${CSS.escape(s.id)}"]`)) { b.classList.toggle('on', s.fav); b.innerHTML = s.fav ? IC.heart : IC.heartO; b.setAttribute('aria-pressed', s.fav); }
      if (!$('#edit').hidden && editId === s.id) renderEdit();
      toast(s.fav ? 'お気に入りに追加しました' : 'お気に入りから外しました');
      if (!stack.length && tab === 'home') render();
      break;
    }
    case 'resetplays': {
      if (!el.dataset.armed) { el.dataset.armed = '1'; el.textContent = 'もう一度押すとリセット'; break; }
      for (const s of songs) if (s.plays || s.lastPlayed) { s.plays = 0; s.lastPlayed = 0; await saveSong(s); }
      toast('再生回数と履歴をリセットしました'); render(); break;
    }
    case 'editcur': if (cur()) openEdit(cur().id); break;
    case 'pp': togglePlay(); break;
    case 'next': next(false); break;
    case 'prev': prev(); break;
    case 'jump': qi = +el.dataset.i; loadCurrent(true); break;
    case 'repeat': repeat = {off: 'all', all: 'one', one: 'off'}[repeat]; updatePlayer(); saveState(); toast({off: 'リピートなし', all: '全体をリピート', one: '1曲をリピート'}[repeat]); break;
    case 'shufq': { if (queue.length > qi + 2) { queue = [...queue.slice(0, qi + 1), ...shuffled(queue.slice(qi + 1))]; renderQueue(); saveState(); toast('残りの曲をシャッフルしました'); } break; }
    case 'player': $('#player').hidden = false; guard(); renderQueue(); break;
    case 'closeplayer': $('#player').hidden = true; break;
    case 'closeedit': $('#edit').hidden = true; break;
    case 'pickfiles': $('#fpick').click(); break;
    case 'pickdir': $('#dpick').click(); break;
    case 'setmood': { const s = byId.get(editId); s.moodManual = el.dataset.k || null; await saveSong(s); renderEdit(); updatePlayer(); render(); break; }
    case 'toggletag': { const s = byId.get(editId), t = el.dataset.t; s.tags = s.tags.includes(t) ? s.tags.filter(x => x !== t) : [...s.tags, t]; await saveSong(s); renderEdit(); render(); break; }
    case 'playnext': { const s = byId.get(editId); if (!queue.length) playIds([s.id]); else { queue.splice(qi + 1, 0, s.id); saveState(); toast('次に再生します'); } $('#edit').hidden = true; break; }
    case 'delsong': {
      if (!delArmed) { delArmed = true; renderEdit(); break; }
      const s = byId.get(editId);
      const qpos = queue.indexOf(s.id);
      if (qpos >= 0) { const wasCur = qpos === qi; queue.splice(qpos, 1); if (qpos < qi) qi--; if (wasCur) { audio.pause(); qi = Math.min(qi, queue.length - 1); if (queue.length) loadCurrent(false); else { audio.removeAttribute('src'); updatePlayer(); } } }
      await removeFile(s.file); await idbDel('songs', s.id);
      songs = songs.filter(x => x !== s); byId.delete(s.id);
      if (s.art && !songs.some(x => x.art === s.art)) { await idbDel('art', s.art); artKnown.delete(s.art); artUrls.delete(s.art); }
      $('#edit').hidden = true; toast('削除しました'); saveState(); render(); break;
    }
    case 'deltag': {
      const t = el.dataset.t; tags = tags.filter(x => x !== t); await idbPut('meta', tags, 'tags');
      for (const s of songs) if (s.tags.includes(t)) { s.tags = s.tags.filter(x => x !== t); await saveSong(s); }
      render(); break;
    }
    case 'reanalyze': {
      if (analyzing) { toast('判定中です'); break; }
      for (const s of songs) { s.feat = null; s.featErr = false; }
      await Promise.all(songs.map(saveSong));
      render(); startAnalysis(); break;
    }
    case 'install': if (installEvt) { installEvt.prompt(); installEvt = null; render(); } break;
    case 'wipe': {
      if (!wipeArmed) { wipeArmed = true; el.textContent = 'もう一度押すと全部消えます'; break; }
      wipeArmed = false;
      audio.pause(); audio.removeAttribute('src'); queue = []; qi = -1;
      for (const s of songs) await removeFile(s.file);
      await idbClear('songs'); await idbClear('art'); await idbClear('meta');
      songs = []; byId.clear(); tags = []; adj = {a: 0, v: 0}; artKnown.clear(); artUrls.clear();
      try { localStorage.removeItem('mp-state'); } catch (err) {}
      computeThr(); updatePlayer(); render(); toast('すべて削除しました'); break;
    }
  }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'tagform') { await addTag($('#newtag').value); render(); }
  if (e.target.id === 'edittag') {
    const t = await addTag($('#edtag').value); const s = byId.get(editId);
    if (t && s && !s.tags.includes(t)) { s.tags.push(t); await saveSong(s); }
    renderEdit(); render();
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') { search = e.target.value; $('#sl').innerHTML = songListFiltered(); fillArt($('#sl')); }
  if (e.target.id === 'seek') { seeking = true; const d = audio.duration || 0; $('#tcur').textContent = fmt(d * e.target.value / 1000); }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'seek') { const d = audio.duration; if (isFinite(d)) audio.currentTime = d * e.target.value / 1000; seeking = false; posState(); }
  if (e.target.id === 'adja' || e.target.id === 'adjv') {
    adj = {a: +$('#adja').value, v: +$('#adjv').value};
    await idbPut('meta', adj, 'adj'); computeThr(); updatePlayer(); toast('判定の基準を変えました');
  }
  if (e.target.id === 'fpick' || e.target.id === 'dpick') { const f = e.target.files; if (f && f.length) await importFiles(f); e.target.value = ''; }
});
for (const sh of ['#edit', '#player', '#pick']) $(sh).addEventListener('click', e => { if (e.target === $(sh)) $(sh).hidden = true; });
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2400); }
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'settings') render(); });
// Android の戻るボタンでシートを閉じる
function guard() { if (!(history.state && history.state.x)) history.pushState({x: 1}, ''); }
window.addEventListener('popstate', () => {
  if (!$('#edit').hidden) $('#edit').hidden = true;
  else if (!$('#pick').hidden) $('#pick').hidden = true;
  else if (!$('#player').hidden) $('#player').hidden = true;
  else if (stack.length) { stack.pop(); render(); }
  if (!$('#edit').hidden || !$('#player').hidden || !$('#pick').hidden || stack.length) guard();
});

/* ---------------- 起動 ---------------- */
async function init() {
  $('[data-act=closeplayer]').innerHTML = IC.down;
  $('[data-act=editcur]').innerHTML = IC.more;
  for (const b of $$('.ctl [data-act=prev]')) b.innerHTML = IC.prev;
  for (const b of $$('[data-act=next]')) b.innerHTML = IC.next;
  $('.ctl [data-act=shufq]').innerHTML = IC.shuffle;
  if (!navigator.storage || !navigator.storage.getDirectory) {
    $('#view').innerHTML = '<div class="welcome"><h2>このブラウザでは使えません</h2><p>AndroidのChromeで開いてください。</p></div>';
    return;
  }
  try {
    songs = await idbAll('songs');
    for (const s of songs) { byId.set(s.id, s); s.tags = s.tags || []; }
    tags = (await idbGet('meta', 'tags')) || [];
    adj = (await idbGet('meta', 'adj')) || {a: 0, v: 0};
    for (const k of await idbKeys('art')) artKnown.add(k);
  } catch (e) { console.error(e); toast('保存データを読み込めませんでした'); }
  computeThr();
  render();
  await restoreState();
  updatePlayer();
  if (songs.some(s => !s.feat && !s.featErr)) startAnalysis();
}
init();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
window.__mp = {audio, songs: () => songs, scores, analyze, moodOf, importFiles};
}

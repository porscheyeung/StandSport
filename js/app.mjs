import { CATEGORIES, CONFIG, LEVELS, THRESHOLDS } from './config.mjs';
import { EXERCISES, EXERCISE_ORDER } from './exercises.mjs';
import { personBox } from './geometry.mjs';
import { createSession } from './session.mjs';
import { addBoardEntry, boardKeyOf, createStorage } from './storage.mjs';
import { classifyCameraError, createCameraController, installAnalyticsBlocker } from './camera.mjs';
import { UI_ICONS, createGuidePlayer, staticThumbSVG } from './guides.mjs';

installAnalyticsBlocker();

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const IS_LOCAL = ['127.0.0.1', 'localhost', ''].includes(location.hostname);
const SIM = IS_LOCAL && params.has('sim');
const FORCE_CPU = params.has('cpu');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const storage = createStorage();
const DEFAULT_SETTINGS = { sound: true, debug: false, model: 'full', camera: '' };
const DEFAULT_SETUP = {
  players: 1, ex: 'squat', category: 'all',
  repMode: 'timed', holdMode: 'endurance',
  timed: 60, target: 20, holdLimit: 20,
  level: 'easy', names: ['', ''],
};
const settings = storage.read('settings', DEFAULT_SETTINGS);
const setup = storage.read('setup', DEFAULT_SETUP);
if (!EXERCISES[setup.ex]) setup.ex = 'squat';
let board = storage.read('board', {});

const LIMITS = { timed: [30, 60, 90], target: [10, 20, 30], countdown_hold: [10, 20, 30] };
const DEFAULT_NAMES = ['左方（藍）', '右方（橙）'];
const COLORS = ['#38bdf8', '#fb923c'];
const SOLO_COLOR = '#b8ff2c';
const LOST_MSG = '鎖定嘅人走咗：返回原位會自動重鎖，或點擊畫面上嘅人重新鎖定';
const TRACK_STATE_LABELS = {
  locked: '鎖定',
  grace: '遮擋寬限',
  relocking: '重鎖中',
  lost: '已失鎖',
  unlocked: '搜尋中',
};
const COUNTER_STATE_LABELS = {
  idle: '待機',
  rest: '準備位',
  moving: '動作中',
  peak: '已到位',
  returning: '回位中',
  lost: '已失鎖',
  waiting: '待就位',
  acquiring: '確認姿勢',
  holding: '計時中',
  ended: '已結束',
  descending: '下蹲中',
  bottom: '蹲底',
  takeoff: '起跳',
  airborne: '騰空',
  landing: '落地',
};
function fmtCounterState(raw) {
  if (!raw) return '待機';
  const parts = String(raw).split('/');
  const map = (s) => COUNTER_STATE_LABELS[s] || s;
  return parts.length === 2 ? `左${map(parts[0])}／右${map(parts[1])}` : map(parts[0]);
}
const JOINT_NAMES = {
  0: '頭', 11: '左膊', 12: '右膊', 13: '左踭', 14: '右踭', 15: '左手', 16: '右手',
  23: '左髖', 24: '右髖', 25: '左膝', 26: '右膝', 27: '左踝', 28: '右踝',
};

let screenPhase = 'home'; // home | message | play | result
let session = null;
let rafId = 0;
let simPoses = null;
let lastPoses = [];
let wakeLock = null;
let timers = [];
let dark = false;
let lastCountdownShown = 0;
let lastTimerBeep = 0;
let simClock = null;

const video = $('video');
const canvas = $('overlay');
const ctx = canvas.getContext('2d');
const camera = createCameraController(video);
const guidePlayer = createGuidePlayer($('guideAnim'));
const ui = [0, 1].map((i) => ({
  pp: $(`pp${i}`), meter: $(`meter${i}`), ready: $(`ready${i}`), toast: $(`toast${i}`), debug: $(`debug${i}`),
  toastTimer: 0, sticky: '', lastTip: 0, readyBeeped: false, debugExpanded: false,
}));
let lastOverlayLayout = { labels: [], playerBoxes: [], bystanderBoxes: [] };

function syncDebugBodyClasses() {
  const on = !!(settings.debug && session);
  document.body.classList.toggle('debug-on', on);
  document.body.classList.toggle('debug-expanded', on && ui.some((u, idx) => idx < (session?.players.length ?? 0) && u.debugExpanded));
}

ui.forEach((u) => {
  u.debug.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.dbg-toggle');
    if (!btn) return;
    ev.stopPropagation();
    u.debugExpanded = !u.debugExpanded;
    u.debug.classList.toggle('expanded', u.debugExpanded);
    btn.setAttribute('aria-expanded', String(u.debugExpanded));
    btn.textContent = u.debugExpanded ? '收合' : '展開';
    syncDebugBodyClasses();
  });
});

const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

// ---------- Static icon labels (zero emoji on buttons) ----------
$('boardBtn').innerHTML = `${UI_ICONS.trophy}<span>龍虎榜</span>`;
$('settingsBtn').innerHTML = `${UI_ICONS.settings}<span>設定</span>`;
$('p1Label').innerHTML = `${UI_ICONS.user}<span>單人挑戰</span>`;
$('p2Label').innerHTML = `${UI_ICONS.users}<span>雙人對戰</span>`;
$('privacyNote').innerHTML = `${UI_ICONS.shield}<span>影像只喺呢部裝置處理，唔會上傳、唔會錄影。</span>`;
$('homeBtn').innerHTML = `${UI_ICONS.back}<span>返回</span><small>(Esc)</small>`;
$('redoBtn').innerHTML = `${UI_ICONS.redo}<span>重新預備</span><small>(R)</small>`;
$('fsBtn').innerHTML = `${UI_ICONS.fullscreen}<span>全螢幕</span><small>(F)</small>`;
$('pauseBtn').innerHTML = `${UI_ICONS.pause}<span>暫停</span><small>(空白鍵)</small>`;
$('finishBtn').innerHTML = `${UI_ICONS.check}<span>完成</span><small>(Enter)</small>`;
$('resultBoardBtn').innerHTML = `${UI_ICONS.trophy}<span>龍虎榜</span>`;

// ---------- Audio ----------
let audio = null;
function ensureAudio() {
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function beep(freq = 880, dur = 0.1, delay = 0, type = 'sine', vol = 0.16) {
  if (!settings.sound || !audio) return;
  const t = audio.currentTime + delay;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
const sfx = {
  rep: (i) => { const f = i ? 740 : 988; beep(f, 0.08); beep(f * 1.335, 0.11, 0.06); },
  tick: () => beep(660, 0.11),
  go: () => beep(1047, 0.3, 0, 'triangle', 0.22),
  end: () => { beep(784, 0.14); beep(988, 0.14, 0.14); beep(1319, 0.36, 0.28); },
  warn: () => beep(300, 0.11, 0, 'square', 0.05),
  ready: () => beep(880, 0.09, 0, 'triangle'),
};

// ---------- Helpers ----------
const curEx = (id = session ? session.ex.id : setup.ex) => EXERCISES[id];
const isHoldEx = (e = curEx()) => e.kind === 'hold';
const activeMode = (s = setup) => (isHoldEx(EXERCISES[s.ex]) ? s.holdMode : s.repMode);
const activeLimit = (s = setup) => {
  const m = activeMode(s);
  if (m === 'timed') return s.timed;
  if (m === 'target') return s.target;
  if (m === 'countdown_hold') return s.holdLimit;
  return 0;
};
const fmtScore = (v, e = curEx()) => (isHoldEx(e) ? (Math.floor(v * 10) / 10).toFixed(1) : String(Math.round(v)));
const fmtClock = (s) => { const m = Math.floor(s / 60), r = Math.floor(s - m * 60); return `${m}:${String(r).padStart(2, '0')}`; };
const fmtSecs = (s) => (s >= 60 ? `${Math.floor(s / 60)} 分 ${(s % 60).toFixed(1)} 秒` : `${s.toFixed(1)} 秒`);
const playerName = (i) => (setup.names[i] || '').trim() || (setup.players === 1 ? '玩家' : DEFAULT_NAMES[i]);

function modeText(exId, mode, limit) {
  const e = EXERCISES[exId];
  if (mode === 'timed') return `計時賽 ${limit} 秒`;
  if (mode === 'target') return `目標賽 ${limit} ${e.unit}`;
  if (mode === 'countdown_hold') return `倒數挑戰 ${limit} 秒`;
  if (mode === 'endurance') return '撐最耐';
  return '自由練習';
}
const boardTitle = (exId, mode, limit, level) => `${EXERCISES[exId].name}・${modeText(exId, mode, limit)}・${LEVELS[level]}`;
const lowerWinsMode = (mode) => mode === 'target';

function levelNote(id, level) {
  const t = THRESHOLDS[id][level], pc = (v) => Math.round(v * 100);
  switch (id) {
    case 'squat': return `膝角約 ${t.knee}° 或以下、髖部下降最少 ${pc(t.hipDrop)}%；雙腳必須貼地，抬腳或彎腰唔計。`;
    case 'jack': return `雙臂平均舉到 ${t.arm}°（單臂最少 ${t.armMin}°），雙腿張開最少 ${t.leg}°；單邊踏步或只舉手唔計。`;
    case 'knees': return `膝頭升至髖部高度 ${pc(t.lift)}% 且整腳離地 ${pc(t.air)}%，上身前傾不超過 ${t.leanMax}°。`;
    case 'cross_crunch': return `提膝達 ${pc(t.lift)}% 並以對邊手踭靠近（距離比 ≤ ${t.dist2}），左右交替。`;
    case 'squat_hold': return `雙膝保持 ${t.kneeMin}–${t.kneeMax}°、髖降 ≥ ${pc(t.hipDrop)}%、前傾 ≤ ${t.leanMax}°；移腳或企起即停錶。`;
    case 'single_leg_balance': return `擺動腳離地 ≥ ${pc(t.air)}%、支撐膝 ≥ ${t.supportKnee}°、上身傾斜 ≤ ${t.leanMax}°；換腳或落地即停錶。`;
    case 'windmill': return `軀幹傾斜 ≥ ${t.lean}°、對側手腕觸近腳尖（距離比 ≤ ${t.dist2}）、雙膝 ≥ ${t.minKnee}°，回位企直後換邊。`;
    case 'side_lunge': return `主動膝 ≤ ${t.activeKnee}°、另一膝 ≥ ${t.straightKnee}°、髖橫移 ≥ ${pc(t.shift)}%、髖降 ≥ ${pc(t.hipDrop)}%，左右交替。`;
    case 'cross_punch': return `出拳手踭 ≥ ${t.elbow}°、越過中線 ≥ ${pc(t.cross)}% 並呈 ${t.angMin}–${t.angMax}° 斜上角，另一手護胸，收拳後換邊。`;
    case 'squat_jump': return `先蹲低（髖降 ≥ ${pc(t.hipDrop)}%、膝 ≤ ${t.knee}°），再雙腳齊跳離地 ≥ ${pc(t.air)}% 及髖升 ≥ ${pc(t.hipRise)}%，落地企穩先計。`;
    default: return '';
  }
}

function showScreen(id) {
  screenPhase = id;
  for (const s of ['home', 'message', 'game', 'result']) $(s).classList.toggle('hidden', s !== id);
}

function showMessage(title, html = '', actions = [], spinner = false) {
  showScreen('message');
  $('msgTitle').textContent = title;
  $('msgText').innerHTML = html;
  $('msgSpinner').classList.toggle('hidden', !spinner);
  const box = $('msgActions');
  box.innerHTML = '';
  for (const [label, fn, primary] of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (primary ? ' primary' : '');
    b.textContent = label;
    b.onclick = fn;
    box.append(b);
  }
  box.querySelector('button')?.focus();
}

function toast(i, text, kind = '', ms = 1500) {
  const u = ui[i];
  if (!u) return;
  clearTimeout(u.toastTimer);
  if (!ms) u.sticky = text;
  u.toast.textContent = text;
  u.toast.className = `toast lane${i}${kind ? ' ' + kind : ''}`;
  if (ms) {
    u.toastTimer = setTimeout(() => {
      u.toast.textContent = u.sticky;
      u.toast.className = `toast lane${i}${u.sticky ? ' warn' : ''}`;
    }, ms);
  }
}
function clearSticky(i) {
  const u = ui[i];
  if (!u) return;
  if (u.sticky && u.toast.textContent === u.sticky) u.toast.textContent = '';
  u.sticky = '';
}
function banner(text, small = false) {
  const b = $('banner');
  b.textContent = text;
  b.className = (small ? 'small ' : '') + (text ? 'pop' : '');
}

// ---------- Home Rendering ----------
function renderCategoryTabs() {
  const tabs = [{ id: 'all', label: '全部（10）' }, ...CATEGORIES.map((c) => ({ id: c.id, label: `${c.label}（${c.exercises.length}）` }))];
  $('catTabs').innerHTML = tabs.map((t) =>
    `<button type="button" class="cat-tab" role="tab" data-cat="${t.id}" aria-selected="${setup.category === t.id}">${t.label}</button>`
  ).join('');
}

function renderExerciseGrid() {
  const list = setup.category === 'all'
    ? EXERCISE_ORDER
    : (CATEGORIES.find((c) => c.id === setup.category)?.exercises || EXERCISE_ORDER);
  $('exCountBadge').textContent = `${list.length} 款動作`;
  $('exGrid').innerHTML = list.map((id) => {
    const e = EXERCISES[id];
    const kindLabel = e.kind === 'hold' ? '計時耐力' : (e.strategy === 'alternating' ? '左右交替' : '計次');
    return `<label class="ex-opt">
      <input type="radio" name="ex" value="${id}"${id === setup.ex ? ' checked' : ''}>
      <div class="ex-card">
        <div class="ex-thumb">${staticThumbSVG(id)}</div>
        <div class="ex-meta">
          <b>${e.name}</b>
          <div class="ex-sub"><span class="pill${e.kind === 'hold' ? ' hold' : ''}">${kindLabel}</span></div>
          <small>${e.view}</small>
        </div>
      </div>
    </label>`;
  }).join('');
}

function renderGuide() {
  const e = EXERCISES[setup.ex];
  const tagMap = {
    single: '計次動作（下）',
    independent: '左右獨立計次（下）',
    alternating: '左右交替計次（下）',
    compound_jump: '複合跳躍計次（下）',
    hold: '耐力計時動作（秒）',
  };
  $('guideKindTag').textContent = tagMap[e.strategy] || '企立動作';
  $('guideHeading').textContent = `${e.name}（${e.en}）`;
  $('guideView').textContent = `建議視角：${e.view}｜${e.setup}`;
  $('guideRule').textContent = `計分規則：${e.rule}`;
  $('guideSteps').innerHTML = e.guideSteps.map((s) => `<li>${esc(s)}</li>`).join('');
  $('guideLevelNote').textContent = `${LEVELS[setup.level]}級標準：${levelNote(setup.ex, setup.level)}`;
  guidePlayer.setExercise(setup.ex);
  guidePlayer.setPlaying(true);
  $('guideToggleBtn').textContent = guidePlayer.playing ? '暫停示範' : '播放示範';
}

function renderModeControls() {
  const e = EXERCISES[setup.ex];
  const hold = isHoldEx(e);
  const mode = activeMode();
  const options = hold
    ? [{ v: 'endurance', l: '撐最耐' }, { v: 'countdown_hold', l: '倒數挑戰' }]
    : [{ v: 'timed', l: '計時賽' }, { v: 'target', l: '目標賽' }, { v: 'free', l: '自由練習' }];

  $('modeSeg').innerHTML = options.map((o) =>
    `<label><input type="radio" name="mode" value="${o.v}"${mode === o.v ? ' checked' : ''}><span>${o.l}</span></label>`
  ).join('');

  const chips = LIMITS[mode] || [];
  const limEl = $('limits');
  if (!chips.length) {
    limEl.innerHTML = '';
    limEl.classList.add('hidden');
  } else {
    limEl.classList.remove('hidden');
    const cur = activeLimit();
    const unit = mode === 'target' ? e.unit : '秒';
    limEl.innerHTML = chips.map((v) =>
      `<label><input type="radio" name="limit" value="${v}"${cur === v ? ' checked' : ''}><span>${v} ${unit}</span></label>`
    ).join('');
  }

  const descMap = {
    timed: `限時 ${setup.timed} 秒內盡量做多啲有效次數。`,
    target: `最快完成 ${setup.target} ${e.unit} 者勝出；單人會記錄完成用時。`,
    free: '不限時間自由練習，隨時按「完成」結算。',
    endurance: '每人一段有效姿勢計時，撐得最耐者勝；失姿或離開會結束該段。',
    countdown_hold: `保持正確姿勢倒數 ${setup.holdLimit} 秒，達標即完成。`,
  };
  $('modeDesc').textContent = descMap[mode] || '';

  const key = boardKeyOf({ ex: setup.ex, mode, limit: activeLimit(), level: setup.level });
  const top = board[key]?.[0];
  $('bestLine').textContent = top
    ? `目前紀錄：${top.name}・${lowerWinsMode(mode) ? fmtSecs(top.v) : `${fmtScore(top.v, e)} ${e.unit}`}`
    : '呢個組合未有本機紀錄';
}

function renderHome() {
  renderCategoryTabs();
  renderExerciseGrid();
  for (const [name, value] of [['players', setup.players], ['level', setup.level]]) {
    const el = document.querySelector(`input[name=${name}][value="${value}"]`);
    if (el) el.checked = true;
  }
  $('names').classList.toggle('hidden', setup.players !== 2);
  $('name0').value = setup.names[0] || '';
  $('name1').value = setup.names[1] || '';
  renderGuide();
  renderModeControls();
  storage.write('setup', setup);
}

$('catTabs').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.cat-tab');
  if (!btn) return;
  setup.category = btn.dataset.cat;
  renderCategoryTabs();
  renderExerciseGrid();
  storage.write('setup', setup);
});

$('home').addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.name === 'players') {
    setup.players = Number(t.value);
    $('names').classList.toggle('hidden', setup.players !== 2);
  } else if (t.name === 'ex') {
    setup.ex = t.value;
    renderGuide();
    renderModeControls();
  } else if (t.name === 'mode') {
    if (isHoldEx()) setup.holdMode = t.value;
    else setup.repMode = t.value;
    renderModeControls();
  } else if (t.name === 'limit') {
    const v = Number(t.value);
    const m = activeMode();
    if (m === 'timed') setup.timed = v;
    else if (m === 'target') setup.target = v;
    else if (m === 'countdown_hold') setup.holdLimit = v;
    renderModeControls();
  } else if (t.name === 'level') {
    setup.level = t.value;
    renderGuide();
    renderModeControls();
  }
  storage.write('setup', setup);
});

for (const i of [0, 1]) {
  $(`name${i}`).addEventListener('input', (ev) => {
    setup.names[i] = ev.target.value;
    storage.write('setup', setup);
  });
}

$('guideToggleBtn').onclick = () => {
  guidePlayer.setPlaying(!guidePlayer.playing);
  $('guideToggleBtn').textContent = guidePlayer.playing ? '暫停示範' : '播放示範';
};
$('guideReplayBtn').onclick = () => {
  guidePlayer.replay();
  $('guideToggleBtn').textContent = guidePlayer.playing ? '暫停示範' : '播放示範';
};

// ---------- Settings & Leaderboard ----------
const dlgSettings = $('settings');
const dlgBoard = $('board');

async function listCameras() {
  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId);
    $('cameraField').classList.toggle('hidden', cams.length < 2);
    $('cameraSelect').innerHTML = cams.map((c, i) => `<option value="${esc(c.deviceId)}">${esc(c.label || `鏡頭 ${i + 1}`)}</option>`).join('');
    if (settings.camera) $('cameraSelect').value = settings.camera;
  } catch { /* ignore */ }
}

function openSettings() {
  const f = dlgSettings.querySelector('form');
  f.model.value = settings.model;
  f.sound.checked = settings.sound;
  f.debug.checked = settings.debug;
  listCameras();
  dlgSettings.showModal();
}

dlgSettings.addEventListener('close', () => {
  const f = dlgSettings.querySelector('form');
  settings.model = f.model.value;
  settings.sound = f.sound.checked;
  settings.debug = f.debug.checked;
  if (!settings.debug) ui.forEach((u) => { u.debug.classList.add('hidden'); u.debugExpanded = false; u.debug.classList.remove('expanded'); });
  syncDebugBodyClasses();
  if (!$('cameraField').classList.contains('hidden')) settings.camera = f.camera.value;
  storage.write('settings', settings);
});

let currentBoardContext = null;
function openBoard(ctxObj) {
  currentBoardContext = ctxObj;
  const key = boardKeyOf(ctxObj);
  const e = EXERCISES[ctxObj.ex];
  $('boardKey').textContent = boardTitle(ctxObj.ex, ctxObj.mode, ctxObj.limit, ctxObj.level);
  const rows = board[key] || [];
  $('boardList').innerHTML = rows.length
    ? rows.map((r) => `<li><strong>${esc(r.name)}</strong> — ${lowerWinsMode(ctxObj.mode) ? fmtSecs(r.v) : `${fmtScore(r.v, e)} ${e.unit}`} <small>(${esc(r.date)})</small></li>`).join('')
    : '<li>未有紀錄</li>';
  dlgBoard.showModal();
}

$('boardClear').onclick = () => {
  if (!currentBoardContext) return;
  delete board[boardKeyOf(currentBoardContext)];
  storage.write('board', board);
  openBoard(currentBoardContext);
  renderModeControls();
};
$('boardClearAll').onclick = () => {
  board = {};
  storage.write('board', board);
  if (currentBoardContext) openBoard(currentBoardContext);
  renderModeControls();
};

let beginSeq = 0;

// ---------- Game Lifecycle ----------
function goHome() {
  beginSeq++;
  clearTimers();
  stopLoop();
  camera.stopCamera();
  releaseWakeLock();
  session = null;
  showScreen('home');
  renderHome();
}

async function begin() {
  const myBegin = ++beginSeq;
  ensureAudio();
  guidePlayer.stop();
  if (!SIM) {
    if (!window.isSecureContext) {
      showMessage('需要 HTTPS 或 localhost 先開到鏡頭', '瀏覽器只容許 HTTPS 網址或本機 localhost 存取鏡頭。<br>請用 https:// 開啟，或本機執行 <code>npm start</code> 開啟 http://127.0.0.1:4192/', [['返回', goHome, true]]);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showMessage('瀏覽器唔支援鏡頭', '請改用最新版 Chrome 或 Edge。', [['返回', goHome, true]]);
      return;
    }
    showMessage('準備緊……', '請允許瀏覽器使用前置鏡頭。第一次載入姿勢模型約需 5–20 秒；影像只喺呢部裝置處理。', [['返回', goHome]], true);
    const modelP = camera.ensureLandmarker({
      modelKey: settings.model,
      numPoses: setup.players === 2 ? 4 : 3,
      forceCpu: FORCE_CPU,
    });
    modelP.catch(() => {});
    try {
      if (!camera.active) await camera.startCamera(settings.camera);
    } catch (e) {
      if (myBegin !== beginSeq || e?.name === 'CancelledError') {
        camera.stopCamera();
        return;
      }
      const info = classifyCameraError(e);
      showMessage(info.title, info.html, [['再試', () => begin(), true], ['返回', goHome]]);
      return;
    }
    if (myBegin !== beginSeq || screenPhase !== 'message') {
      camera.stopCamera();
      return;
    }
    try {
      await modelP;
    } catch (e) {
      if (myBegin !== beginSeq) return;
      console.error(e);
      showMessage('姿勢模型載入失敗', '請檢查網絡連線或離線快取，然後按「重試」。', [['重試', () => begin(), true], ['返回', goHome]]);
      return;
    }
    if (myBegin !== beginSeq || screenPhase !== 'message') {
      camera.stopCamera();
      return;
    }
  }
  startNewSession();
  startLoop();
}

function startNewSession() {
  const mode = activeMode();
  const limit = activeLimit();
  const names = [playerName(0), playerName(1)];
  session = createSession({
    exercise: setup.ex,
    level: setup.level,
    mode,
    limit,
    playerCount: setup.players,
    names,
    cfg: CONFIG,
  });
  document.body.classList.toggle('solo', setup.players === 1);
  const e = session.ex;
  $('exName').textContent = `${e.name}・${modeText(e.id, mode, limit)}・${LEVELS[setup.level]}`;
  session.players.forEach((_, i) => {
    const u = ui[i];
    u.pp.querySelector('.pname').textContent = names[i];
    u.pp.querySelector('.punit').textContent = e.unit;
    u.meter.classList.toggle('hidden', isHoldEx(e));
    u.sticky = '';
    u.toast.textContent = '';
    u.debug.innerHTML = '';
    u.debug.classList.add('hidden');
    u.debug.classList.remove('expanded');
    u.debugExpanded = false;
    u.ready.classList.remove('hidden', 'done');
    u.pp.classList.remove('lead');
    u.readyBeeped = false;
  });
  lastCountdownShown = 0;
  lastTimerBeep = 0;
  banner('');
  $('pausedLayer').classList.add('hidden');
  $('pauseBtn').classList.add('hidden');
  $('finishBtn').classList.add('hidden');
  $('gameHint').textContent = `預備：${e.readyText}，保持 ${CONFIG.readySeconds} 秒。追蹤錯人可點擊畫面重鎖。`;
  updateOrientHint();
  syncDebugBodyClasses();
  showScreen('game');
  updateHud();
}

function updateOrientHint() {
  const showHint = setup.players === 2 && session?.phase === 'ready' && window.innerWidth < 640 && window.innerHeight > window.innerWidth;
  $('orientHint').classList.toggle('hidden', !showHint);
}
window.addEventListener('resize', updateOrientHint);

function startLoop() {
  cancelAnimationFrame(rafId);
  const tick = () => {
    rafId = requestAnimationFrame(tick);
    try { frame(); } catch (e) { console.error(e); }
  };
  rafId = requestAnimationFrame(tick);
}
function stopLoop() { cancelAnimationFrame(rafId); rafId = 0; }

function runStep(poses, t, aspect) {
  if (!session || screenPhase !== 'game') return;
  lastPoses = poses;
  const prevPhase = session.phase;
  const step = session.step(poses, t, aspect);
  draw(poses, step.results);

  if (step.phase === 'ready') {
    if (prevPhase === 'countdown') {
      banner('');
      lastCountdownShown = 0;
      session.players.forEach((_, i) => ui[i].ready.classList.remove('hidden'));
      toast(0, '姿勢或站位改變，返回預備', 'warn', 1400);
    }
    renderReady(step.results);
  } else if (step.phase === 'countdown') {
    if (prevPhase === 'ready') {
      session.players.forEach((_, i) => { ui[i].ready.classList.add('hidden'); toast(i, '', '', 1); });
      $('gameHint').textContent = '保持預備姿勢，即將開始……';
    }
    if (step.countdownNum !== lastCountdownShown && step.countdownNum > 0) {
      lastCountdownShown = step.countdownNum;
      banner(String(step.countdownNum));
      sfx.tick();
    }
  } else if (step.phase === 'play') {
    if (prevPhase !== 'play') {
      banner('開始！', true);
      sfx.go();
      updateOrientHint();
      later(() => { if (session?.phase === 'play') banner(''); }, 750);
      $('pauseBtn').classList.toggle('hidden', session.isHold);
      $('finishBtn').classList.remove('hidden');
      $('finishBtn').innerHTML = `${UI_ICONS.check}<span>${session.isHold ? '結束' : '完成'}</span><small>${session.isHold ? '' : '(Enter)'}</small>`;
      $('gameHint').textContent = session.ex.rule;
      requestWakeLock();
    }
    if (!session.paused) handlePlayFeedback(step.results, t);
  } else if (step.phase === 'ended' && step.outcome) {
    if (prevPhase !== 'ended') onSessionEnded(step.outcome);
  }
  updateHud();
}

function frame() {
  if (!session || screenPhase !== 'game') return;
  if (SIM && simClock !== null) return;
  const now = performance.now();
  const t = now / 1000;
  if (SIM) {
    const poses = (simPoses || []).map((lm) => (lm && lm.lm ? lm : { lm, world: null }));
    runStep(poses, t, 1);
    return;
  }
  const det = camera.detect(now);
  if (!det.fresh) {
    updateHud();
    return;
  }
  runStep(det.poses, t, det.aspect);
}

function renderReady(results) {
  const e = session.ex;
  session.players.forEach((p, i) => {
    const u = ui[i], res = results[i];
    if (!res) return;
    u.ready.querySelector('.ring').style.setProperty('--p', p.readyProgress.toFixed(3));
    u.ready.querySelector('b').textContent = p.isReady ? 'OK' : `${Math.round(p.readyProgress * 100)}%`;
    u.ready.classList.toggle('done', p.isReady);
    let text;
    if (p.isReady) text = session.players.length > 1 && !session.players.every((x) => x.isReady) ? '準備好，等埋對手' : '準備好！';
    else if (res.lost) text = LOST_MSG;
    else if (!res.m) text = dark ? '睇唔到你，光線可能不足' : (session.players.length > 1 ? `請企入${i ? '右' : '左'}邊範圍` : '請企入鏡頭範圍');
    else if (!res.m.ok) text = res.m.hint;
    else if (res.m.ready) text = '好！保持唔好郁';
    else text = res.m.hint || e.readyText;
    u.ready.querySelector('p').textContent = `${e.readyText}｜${text}`;
    if (p.isReady && !u.readyBeeped) { u.readyBeeped = true; sfx.ready(); }
    if (!p.isReady) u.readyBeeped = false;
  });
  if (!SIM && camera.detectMs > 110 && settings.model === 'full') {
    $('gameHint').textContent = `裝置推論較慢（每幀 ${camera.detectMs.toFixed(0)} ms），建議喺「設定」改用「高速」模型。`;
  }
}

function handlePlayFeedback(results, t) {
  const e = session.ex;
  session.players.forEach((p, i) => {
    const u = ui[i], res = results[i];
    if (!res) return;
    if (!session.isHold && res.m?.ok && res.m.ch?.length) {
      setMeter(i, Math.max(...res.m.ch.map((c) => c.p)));
    }
    for (const ev of res.events) {
      if (ev.type === 'rep') {
        sfx.rep(i); bump(i);
        const sideHint = ev.nextSide != null ? `好！換做${ev.nextSide === 0 ? '左邊' : '右邊'}` : '好！';
        toast(i, sideHint, 'ok', 650);
      } else if (ev.type === 'wrongSide') {
        sfx.warn(); toast(i, ev.msg || '請換另一邊', 'warn', 1400);
      } else if (ev.type === 'shallow') {
        sfx.warn(); toast(i, `唔計：${ev.msg || e.shallow}`, 'warn', 1500);
      } else if (ev.type === 'fault') {
        sfx.warn(); toast(i, `唔計：${ev.msg}`, 'warn', 2100);
      } else if (ev.type === 'tooFast') {
        toast(i, '動作太快，做足全程先計', 'warn', 1300);
      } else if (ev.type === 'lost') {
        toast(i, res.lost ? LOST_MSG : (res.m && !res.m.ok ? res.m.hint : (dark ? '光線可能不足' : '睇唔到你，請返回畫面')), 'warn', 0);
      } else if (ev.type === 'back') {
        clearSticky(i); toast(i, '返嚟喇！', 'ok', 1000);
      } else if (ev.type === 'autoRelocked') {
        clearSticky(i); toast(i, '已自動重新鎖定，請企直半秒校準', 'ok', 1400);
      } else if (ev.type === 'recalibrated') {
        clearSticky(i); toast(i, '已重新校準，可以繼續', 'ok', 1100);
      } else if (ev.type === 'holdStart') {
        clearSticky(i); toast(i, '計時中，撐住！', 'ok', 1200);
      } else if (ev.type === 'holdBreak') {
        sfx.warn(); toast(i, `已停止：${ev.msg || '姿勢改變'}`, 'warn', 0);
      }
    }
    if (res.lost && u.sticky !== LOST_MSG) toast(i, LOST_MSG, 'warn', 0);
    else if (!res.lost && u.sticky === LOST_MSG) clearSticky(i);
    if (p.needsRecal && !res.lost) {
      toast(i, '請企直半秒完成重新校準', 'warn', 0);
    } else if (!res.lost && res.delayedHint && !u.sticky) {
      toast(i, res.delayedHint, 'warn', 1400);
    } else if (res.m?.ok && res.m.turnHint && !u.sticky && t - u.lastTip > 1.6) {
      u.lastTip = t;
      toast(i, res.m.turnHint, 'warn', 1500);
    } else if (res.m?.ok && res.m.tip && !u.sticky && t - u.lastTip > 2.4 && !u.toast.textContent) {
      u.lastTip = t;
      toast(i, res.m.tip, 'warn', 1300);
    }
  });
}

function setMeter(i, score) {
  const m = ui[i].meter;
  const s = Math.max(0, Math.min(1.3, score));
  m.querySelector('.fill').style.height = `${(s / 1.3) * 100}%`;
  m.classList.toggle('hit', score >= 1);
  m.setAttribute('aria-valuenow', String(Math.round(Math.min(score, 1) * 100)));
}
function bump(i) {
  const el = ui[i].pp.querySelector('.pcount');
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function updateHud() {
  if (!session) return;
  const e = session.ex;
  const mode = activeMode();
  const limit = activeLimit();
  const scores = session.players.map((p) => p.score);
  session.players.forEach((p, i) => {
    const u = ui[i];
    u.pp.querySelector('.pcount').textContent = fmtScore(scores[i], e);
    const showBar = mode === 'target' || mode === 'countdown_hold';
    const bar = u.pp.querySelector('.pbar');
    bar.classList.toggle('hidden', !showBar);
    if (showBar && limit > 0) bar.firstElementChild.style.width = `${Math.min(100, (scores[i] / limit) * 100)}%`;

    let st = '';
    if (session.phase === 'play') {
      if (session.isHold) {
        if (p.counter.ended) st = `已停止（${p.counter.endReason || '結束'}）`;
        else if (p.counter.holding) st = mode === 'countdown_hold' ? `計時中・剩餘 ${Math.max(0, limit - p.score).toFixed(1)} 秒` : '保持中・計時中';
        else st = '請進入姿勢';
      } else if (e.strategy === 'alternating') {
        const exp = p.counter.expectedSide;
        st = exp === null ? '任何一邊開始' : `下一邊：${exp === 0 ? '左邊' : '右邊'}`;
      } else if (mode === 'target') {
        st = `目標 ${limit} ${e.unit}`;
      }
    }
    u.pp.querySelector('.pstatus').textContent = st;
    if (session.players.length === 2) {
      u.pp.classList.toggle('lead', session.phase !== 'ready' && scores[i] > scores[1 - i]);
    }
  });

  const timer = $('timer');
  if (session.phase === 'ready' || session.phase === 'countdown') {
    timer.textContent = mode === 'timed' ? String(limit) : '0:00';
    timer.classList.remove('urgent');
    $('timerLabel').textContent = session.phase === 'ready' ? '預備中' : '倒數開始';
  } else if (mode === 'timed') {
    const left = Math.max(0, limit - session.elapsed);
    const shown = Math.ceil(left);
    if (session.phase === 'play' && shown <= 5 && shown > 0 && shown !== lastTimerBeep) {
      lastTimerBeep = shown;
      sfx.tick();
    }
    timer.textContent = String(shown);
    timer.classList.toggle('urgent', left <= 10);
    $('timerLabel').textContent = '剩餘秒數';
  } else {
    timer.textContent = fmtClock(session.elapsed);
    timer.classList.remove('urgent');
    $('timerLabel').textContent = '用時';
  }

  if (session.players.length === 2 && session.phase !== 'ready') {
    const d = scores[0] - scores[1];
    const lead = $('lead');
    const tol = session.isHold ? 0.15 : 1;
    if (Math.abs(d) < tol) { lead.textContent = '勢均力敵'; lead.style.color = ''; }
    else {
      const w = d > 0 ? 0 : 1;
      lead.textContent = `${playerName(w)} 領先 ${fmtScore(Math.abs(d), e)} ${e.unit}`;
      lead.style.color = COLORS[w];
    }
  } else {
    $('lead').textContent = '';
  }
}

function onSessionEnded(out) {
  releaseWakeLock();
  sfx.end();
  banner(out.reason || '完！', true);
  $('pauseBtn').classList.add('hidden');
  $('finishBtn').classList.add('hidden');
  later(() => showResult(out), SIM ? 180 : 1100);
}

function showResult(out) {
  stopLoop();
  camera.stopCamera();
  const e = EXERCISES[out.exercise];
  const today = new Date().toISOString().slice(0, 10);
  $('resultMode').textContent = boardTitle(out.exercise, out.mode, out.limit, out.level);
  $('resultTitle').textContent = out.names.length === 1
    ? (out.mode === 'target' && out.reached[0] ? `達標完成！用時 ${fmtSecs(out.elapsed)}` : (out.mode === 'countdown_hold' && out.reached[0] ? '倒數挑戰達標！' : '運動完成！'))
    : (out.winner < 0 ? '平手！' : `${out.names[out.winner]} 勝出！`);

  const key = boardKeyOf({ ex: out.exercise, mode: out.mode, limit: out.limit, level: out.level });
  const cards = out.names.map((name, i) => {
    const score = out.scores[i];
    const att = out.attempts[i];
    let detail = '';
    if (isHoldEx(e)) {
      detail = `最長連續 ${out.bestHold[i].toFixed(1)} 秒・狀態：${out.endReasons[i]}`;
    } else if (att > 0) {
      detail = `有效率 ${Math.round((score / att) * 100)}%（${score}／${att}）`;
    }
    let rank = null;
    if (score > 0 && out.reached[i]) {
      const val = lowerWinsMode(out.mode) ? out.elapsed : score;
      rank = addBoardEntry(board, key, { name, v: val, date: today }, { lowerWins: lowerWinsMode(out.mode) });
    }
    const tag = rank === 1 ? '新紀錄！' : rank ? `龍虎榜第 ${rank} 位` : '';
    return `<div class="rp ${out.names.length === 1 ? 'solo' : 'p' + i}${i === out.winner ? ' win' : ''}">
      <div class="n">${esc(name)}</div>
      <div class="s">${fmtScore(score, e)}<small>${e.unit}</small></div>
      <div class="d">${esc(detail)}</div>
      ${tag ? `<div class="tag">${tag}</div>` : ''}
    </div>`;
  });
  storage.write('board', board);

  $('resultPlayers').innerHTML = cards.join('');
  $('resultNote').textContent = out.limit > 0
    ? `目標／時限 ${out.limit} ${out.mode === 'target' ? e.unit : '秒'}・全場用時 ${fmtSecs(out.elapsed)}`
    : `全場用時 ${fmtSecs(out.elapsed)}`;
  showScreen('result');
  confetti(out.winner >= 0 || out.names.length === 1);
  $('againBtn').focus();
}

function confetti(on) {
  const box = $('confetti');
  box.innerHTML = '';
  if (!on || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cols = ['#38bdf8', '#fb923c', '#b8ff2c', '#ffffff', '#34d399'];
  for (let i = 0; i < 60; i++) {
    const el = document.createElement('i');
    el.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};animation-duration:${1.5 + Math.random() * 1.6}s;animation-delay:${Math.random() * 0.6}s`;
    box.append(el);
  }
  later(() => { box.innerHTML = ''; }, 4200);
}

// ---------- Click to Relock ----------
function stageGeom() {
  const rect = canvas.getBoundingClientRect();
  const va = SIM ? (rect.width / Math.max(1, rect.height)) : (video.videoWidth / video.videoHeight) || 16 / 9;
  let w = rect.width, h = rect.width / va;
  if (h > rect.height) { h = rect.height; w = h * va; }
  return { rect, va, w, h, ox: (rect.width - w) / 2, oy: (rect.height - h) / 2 };
}

$('overlay').addEventListener('click', (ev) => {
  if (!session || !['ready', 'countdown', 'play'].includes(session.phase) || !lastPoses.length) return;
  const g = stageGeom();
  const x = (g.rect.right - ev.clientX - g.ox) / g.w;
  const y = (ev.clientY - g.rect.top - g.oy) / g.h;
  const t = simClock !== null ? simClock : performance.now() / 1000;
  const changed = session.selectAt(x, y, lastPoses, t);
  for (const i of changed) {
    clearSticky(i);
    toast(i, '已重新鎖定，請企直校準', 'ok', 1400);
  }
});

// ---------- Canvas Overlay Drawing ----------
const BONES = [[11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [11, 13], [13, 15], [12, 14], [14, 16]];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function overlapArea(a, b) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return ix * iy;
}

function getHudObstaclesCanvas(g) {
  const out = [];
  const stageW = g.rect.width;
  for (const el of document.querySelectorAll('#game .hud .pp, #game .hud .center-box')) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const sx0 = r.left - g.rect.left - 4;
    const sx1 = r.right - g.rect.left + 4;
    const sy0 = r.top - g.rect.top - 4;
    const sy1 = r.bottom - g.rect.top + 4;
    out.push({ x0: stageW - sx1, y0: sy0, x1: stageW - sx0, y1: sy1 });
  }
  return out;
}

function placeLabelRect(text, box, { size = 14, stageW = 1000, stageH = 600, hudObs = [], avoidBoxes = [], placedLabels = [] } = {}) {
  ctx.save();
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  const tw = ctx.measureText(text).width + 16;
  const th = size + 12;
  ctx.restore();

  const clampX = (x) => Math.max(4, Math.min(stageW - tw - 4, x));
  const clampY = (y) => Math.max(4, Math.min(stageH - th - 4, y));
  const mk = (x, y) => {
    const x0 = clampX(x), y0 = clampY(y);
    return { x0, y0, x1: x0 + tw, y1: y0 + th };
  };

  let hudMaxY = 0;
  for (const o of hudObs) {
    if (Math.min(box.x1, o.x1) > Math.max(box.x0, o.x0)) hudMaxY = Math.max(hudMaxY, o.y1);
  }

  const candidates = [
    mk(box.x1 - tw, box.y0 - th - 4),        // above, visual-left aligned
    mk(box.x0, box.y0 - th - 4),             // above, visual-right aligned
    mk(box.x1 - tw - 6, box.y0 + 6),         // inside top, visual-left
    mk(box.x0 + 6, box.y0 + 6),              // inside top, visual-right
  ];
  if (hudMaxY > box.y0 && hudMaxY + 4 + th <= Math.max(box.y1, stageH - 8)) {
    candidates.push(
      mk(box.x1 - tw - 6, hudMaxY + 4),      // inside box just below HUD card (e.g. 320x640)
      mk(box.x0 + 6, hudMaxY + 4),
      mk((box.x0 + box.x1 - tw) / 2, hudMaxY + 4),
    );
  }
  candidates.push(
    mk(box.x1 - tw, box.y1 + 4),             // below box, visual-left
    mk(box.x0, box.y1 + 4),                  // below box, visual-right
    mk(box.x1 - tw - 6, box.y1 - th - 6),    // inside bottom, visual-left
    mk(box.x0 + 6, box.y1 - th - 6),         // inside bottom, visual-right
    mk((box.x0 + box.x1 - tw) / 2, box.y1 - th - 6),
  );

  let best = candidates[0], bestCost = Infinity;
  for (const cand of candidates) {
    let cost = 0;
    for (const o of hudObs) cost += overlapArea(cand, o) * 12;
    for (const l of placedLabels) cost += overlapArea(cand, l) * 12;
    for (const b of avoidBoxes) cost += overlapArea(cand, b) * 6;
    if (cost === 0) return cand;
    if (cost < bestCost) { bestCost = cost; best = cand; }
  }
  return best;
}

function drawLabelRect(text, rect, bg, fg, size = 16) {
  ctx.save();
  ctx.scale(-1, 1);
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  const tw = rect.x1 - rect.x0, th = rect.y1 - rect.y0;
  const lx = -rect.x1, ly = rect.y0;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(lx, ly, tw, th, 8);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.fillText(text, lx + 8, ly + th - 8);
  ctx.restore();
}

function draw(poses, results) {
  const g = stageGeom();
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(1, Math.round(g.rect.width * dpr)), ch = Math.max(1, Math.round(g.rect.height * dpr));
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, g.rect.width, g.rect.height);
  const P = (p) => [g.ox + p.x * g.w, g.oy + p.y * g.h];
  const pad = 0.02;
  const boxRect = (b) => [g.ox + (b.x0 - pad) * g.w, g.oy + (b.y0 - pad * 2) * g.h, (b.w + pad * 2) * g.w, (b.h + pad * 4) * g.h];
  const anyLost = results.some((r) => r.lost);
  const stageW = g.rect.width, stageH = g.rect.height;
  const hudObs = getHudObstaclesCanvas(g);
  const placedLabels = [];
  const toScreen = (r) => ({ x0: stageW - r.x1, y0: r.y0, x1: stageW - r.x0, y1: r.y1 });

  // Precompute locked player boxes & bystander boxes so labels avoid both HUD and other boxes
  const playerDraw = results.map((r, i) => {
    if (!r.lm) return null;
    const [x, y, w, h] = boxRect(personBox(r.lm));
    return { i, r, x, y, w, h, rect: { x0: x, y0: y, x1: x + w, y1: y + h } };
  });
  const playerBoxes = playerDraw.filter(Boolean).map((d) => d.rect);
  const bystanderDraw = [];
  poses.forEach((p, idx) => {
    if (results.some((r) => r.index === idx || r.absorbed?.includes(idx))) return;
    const [x, y, w, h] = boxRect(personBox(p.lm));
    bystanderDraw.push({ idx, x, y, w, h, rect: { x0: x, y0: y, x1: x + w, y1: y + h } });
  });

  // Draw bystander dashed boxes first (under player skeletons)
  for (const b of bystanderDraw) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.48)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.w, b.h, 14);
    ctx.stroke();
    ctx.restore();
  }

  const layoutLabels = [];
  // Draw locked players and place their labels first (avoiding HUD & other player box)
  for (const d of playerDraw) {
    if (!d) continue;
    const { i, r, x, y, w, h, rect } = d;
    const col = session.players.length === 1 ? SOLO_COLOR : COLORS[i];
    const good = r.m?.ok;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.9;
    for (const [a, b] of BONES) {
      if ((r.lm[a].visibility ?? 1) < 0.28 || (r.lm[b].visibility ?? 1) < 0.28) continue;
      ctx.beginPath();
      ctx.moveTo(...P(r.lm[a]));
      ctx.lineTo(...P(r.lm[b]));
      ctx.stroke();
    }
    for (const j of JOINTS) {
      const v = r.lm[j].visibility ?? 1;
      if (!settings.debug && v < 0.28) continue;
      const [jx, jy] = P(r.lm[j]);
      ctx.fillStyle = !settings.debug ? '#fff' : (v >= 0.5 ? '#34d399' : v >= 0.32 ? '#fbbf24' : '#f87171');
      ctx.beginPath();
      ctx.arc(jx, jy, settings.debug && v < 0.32 ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = good ? col : '#fbbf24';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.stroke();
    ctx.restore();
    const lblText = stageW < 420 ? playerName(i) : `已鎖定・${playerName(i)}`;
    const lblSize = stageW < 420 ? 12 : 14;
    const otherPlayerBoxes = playerDraw.filter((o) => o && o.i !== i).map((o) => o.rect);
    const lblRect = placeLabelRect(lblText, rect, {
      size: lblSize, stageW, stageH, hudObs, avoidBoxes: otherPlayerBoxes, placedLabels,
    });
    placedLabels.push(lblRect);
    drawLabelRect(lblText, lblRect, good ? col : '#fbbf24', '#09110a', lblSize);
    layoutLabels.push({ kind: 'player', player: i, text: lblText, ...toScreen(lblRect) });
  }

  // Place bystander labels avoiding HUD, all player boxes, and all placed labels
  for (const b of bystanderDraw) {
    const lblText = anyLost ? '按一下鎖定' : '旁觀（唔計）';
    const lblRect = placeLabelRect(lblText, b.rect, {
      size: 13, stageW, stageH, hudObs, avoidBoxes: playerBoxes, placedLabels,
    });
    placedLabels.push(lblRect);
    drawLabelRect(lblText, lblRect, 'rgba(11,15,23,0.78)', '#f0f5fc', 13);
    layoutLabels.push({ kind: 'bystander', text: lblText, ...toScreen(lblRect) });
  }

  lastOverlayLayout = {
    labels: layoutLabels,
    playerBoxes: playerBoxes.map(toScreen),
    bystanderBoxes: bystanderDraw.map((b) => toScreen(b.rect)),
  };

  renderDebugPanels(results);
}

function renderDebugPanels(results) {
  syncDebugBodyClasses();
  ui.forEach((u, i) => {
    const show = settings.debug && session && i < session.players.length && results[i];
    u.debug.classList.toggle('hidden', !show);
    if (!show) return;
    const r = results[i];
    const trackLabel = TRACK_STATE_LABELS[r.trackState] || '鎖定';
    const stateLabel = fmtCounterState(session.players[i].counter.state);
    const weakNames = (r.rawWeak || []).filter((j) => JOINT_NAMES[j]).map((j) => JOINT_NAMES[j]);
    const missList = r.m?.missing?.length ? r.m.missing : weakNames.slice(0, 4);
    const missStr = missList.length ? missList.join('、') : '無';
    const rows = [
      { cls: 'dbg-head', text: `追蹤：${trackLabel}｜狀態：${stateLabel}` },
      { cls: missList.length ? 'dbg-warn' : '', text: `缺失：${missStr}` },
    ];
    if (r.lm) {
      const pct = (idx) => Math.round((r.lm[idx]?.visibility ?? 0) * 100);
      rows.push({ cls: '', text: `左可見：膊${pct(11)} 髖${pct(23)} 膝${pct(25)} 踝${pct(27)}` });
      rows.push({ cls: '', text: `右可見：膊${pct(12)} 髖${pct(24)} 膝${pct(26)} 踝${pct(28)}` });
    }
    if (r.m?.dbg) {
      const metrics = Object.entries(r.m.dbg).map(([k, v]) => `${k} ${Math.round(Number(v)) || 0}`).join(' · ');
      if (metrics) rows.push({ cls: '', text: metrics });
    }
    rows.push({ cls: '', text: `推論：${camera.detectMs.toFixed(0)}ms` });
    const summaryText = `追蹤：${trackLabel}｜${stateLabel}｜${camera.detectMs.toFixed(0)}ms`;
    if (!u.debug.querySelector('.dbg-bar')) {
      u.debug.innerHTML = `<div class="dbg-bar"><span class="dbg-summary"></span><button type="button" class="dbg-toggle" aria-expanded="${u.debugExpanded}">${u.debugExpanded ? '收合' : '展開'}</button></div><div class="dbg-rows"></div>`;
    }
    u.debug.querySelector('.dbg-summary').textContent = summaryText;
    u.debug.querySelector('.dbg-rows').innerHTML = rows.map((row) => `<div class="dbg-row ${row.cls}">${esc(row.text)}</div>`).join('');
  });
}

// ---------- Brightness probe & WakeLock ----------
const probe = document.createElement('canvas');
probe.width = 32; probe.height = 18;
setInterval(() => {
  if (SIM || !camera.active || video.readyState < 2 || screenPhase !== 'game') return;
  try {
    const p = probe.getContext('2d', { willReadFrequently: true });
    p.drawImage(video, 0, 0, 32, 18);
    const d = p.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    dark = sum / (d.length / 4) < 45;
  } catch { /* ignore */ }
}, 1000);

async function requestWakeLock() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; } }
function releaseWakeLock() { try { wakeLock?.release(); } catch { /* ignore */ } wakeLock = null; }

// ---------- Controls & Keyboard ----------
function togglePause() {
  if (!session || session.phase !== 'play' || session.isHold) return;
  const next = !session.paused;
  session.setPaused(next, simClock !== null ? simClock : performance.now() / 1000);
  $('pausedLayer').classList.toggle('hidden', !next);
  $('pauseBtn').innerHTML = next
    ? `${UI_ICONS.play}<span>繼續</span><small>(空白鍵)</small>`
    : `${UI_ICONS.pause}<span>暫停</span><small>(空白鍵)</small>`;
  if (!next) session.players.forEach((_, i) => toast(i, '由起始姿勢重新開始', 'warn', 1300));
}

function finishCurrent() {
  if (!session || session.phase !== 'play') return;
  const out = session.finishNow(session.isHold ? '手動結束' : '完成！');
  if (out) onSessionEnded(out);
}

const toggleFullscreen = () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
};

$('startBtn').onclick = begin;
$('settingsBtn').onclick = openSettings;
$('boardBtn').onclick = () => openBoard({ ex: setup.ex, mode: activeMode(), limit: activeLimit(), level: setup.level });
$('resultBoardBtn').onclick = () => openBoard({ ex: setup.ex, mode: activeMode(), limit: activeLimit(), level: setup.level });
$('homeBtn').onclick = goHome;
$('resultHomeBtn').onclick = goHome;
$('redoBtn').onclick = () => { if (session) { session.resetReady(); startNewSession(); } };
$('fsBtn').onclick = toggleFullscreen;
$('pauseBtn').onclick = togglePause;
$('finishBtn').onclick = finishCurrent;
$('againBtn').onclick = () => {
  ensureAudio();
  $('confetti').innerHTML = '';
  if (!SIM && !camera.active) { begin(); return; }
  startNewSession();
  startLoop();
};

document.addEventListener('keydown', (e) => {
  if (dlgSettings.open || dlgBoard.open) return;
  const tag = document.activeElement?.tagName;
  const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag);
  if (e.key === 'Escape' && screenPhase !== 'home') { e.preventDefault(); goHome(); return; }
  if (typing) return;
  if ((e.code === 'Space' || e.key === ' ') && screenPhase === 'game' && session?.phase === 'play' && !session.isHold && tag !== 'BUTTON') {
    e.preventDefault();
    togglePause();
  } else if (e.key === 'Enter' && screenPhase === 'game' && session?.phase === 'play' && !session.isHold && activeMode() === 'free' && tag !== 'BUTTON') {
    e.preventDefault();
    finishCurrent();
  } else if ((e.key === 'r' || e.key === 'R') && screenPhase === 'game' && session) {
    e.preventDefault();
    startNewSession();
  } else if ((e.key === 'f' || e.key === 'F') && screenPhase === 'game') {
    e.preventDefault();
    toggleFullscreen();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && session?.phase === 'play') {
    const t = simClock !== null ? simClock : performance.now() / 1000;
    if (session.isHold) {
      session.setPaused(true, t);
      if (session.outcome) onSessionEnded(session.outcome);
    } else if (!session.paused) {
      togglePause();
    }
  } else if (!document.hidden && session?.phase === 'play' && wakeLock === null) {
    requestWakeLock();
  }
});
window.addEventListener('pagehide', () => camera.stopCamera());

// ---------- Service Worker registration (offline support on HTTPS/localhost) ----------
if (!SIM && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// ---------- Local Simulation Hook (only on localhost + ?sim) ----------
if (SIM) {
  window.__standSport = {
    inject(poses) { simPoses = poses; },
    step(poses, t, aspect = 1) {
      simClock = t;
      const list = (poses || []).map((lm) => (lm && lm.lm ? lm : { lm, world: null }));
      runStep(list, t, aspect);
    },
    setClock(t) { simClock = t; },
    get screen() { return screenPhase; },
    get phase() { return session?.phase ?? screenPhase; },
    get scores() { return session ? session.players.map((p) => p.score) : []; },
    get attempts() { return session ? session.players.map((p) => p.counter.attempts) : []; },
    get states() { return session ? session.players.map((p) => p.counter.state) : []; },
    get ready() { return session ? session.players.map((p) => p.isReady) : []; },
    get tracked() { return session ? session.players.map((p) => p.last.index) : []; },
    get trackStates() { return session ? session.players.map((p) => p.last.trackState) : []; },
    get lost() { return session ? session.players.map((p) => p.tracker.lost) : []; },
    get turnHints() { return session ? session.players.map((p) => p.last.m?.turnHint ?? null) : []; },
    get elapsed() { return session?.elapsed ?? 0; },
    get overlayLayout() { return lastOverlayLayout; },
    get board() { return board; },
  };
}

renderHome();

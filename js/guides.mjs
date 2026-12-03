// Clean linear SVG icons (no emoji anywhere on buttons) & animated stick-figure posture guides
export const UI_ICONS = {
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="3"/><path d="M16.5 20a5.5 5.5 0 0 1 5-4"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>',
  redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
};

// Keyframes for each exercise stick figure in a 100x100 viewBox:
// { head:[x,y], shL, shR, elL, elR, wrL, wrR, hipL, hipR, knL, knR, anL, anR }
const NEUTRAL = {
  head: [50, 16], shL: [41, 28], shR: [59, 28],
  elL: [36, 42], elR: [64, 42], wrL: [34, 55], wrR: [66, 55],
  hipL: [44, 52], hipR: [56, 52], knL: [43, 72], knR: [57, 72],
  anL: [42, 91], anR: [58, 91],
};

export const GUIDE_POSES = {
  squat: [
    NEUTRAL,
    {
      head: [50, 32], shL: [40, 44], shR: [60, 44],
      elL: [34, 52], elR: [66, 52], wrL: [42, 50], wrR: [58, 50],
      hipL: [42, 66], hipR: [58, 66], knL: [34, 72], knR: [66, 72],
      anL: [40, 91], anR: [60, 91],
    },
  ],
  jack: [
    NEUTRAL,
    {
      head: [50, 14], shL: [41, 26], shR: [59, 26],
      elL: [30, 18], elR: [70, 18], wrL: [40, 6], wrR: [60, 6],
      hipL: [44, 50], hipR: [56, 50], knL: [34, 70], knR: [66, 70],
      anL: [24, 90], anR: [76, 90],
    },
  ],
  knees: [
    NEUTRAL,
    {
      head: [50, 16], shL: [41, 28], shR: [59, 28],
      elL: [35, 40], elR: [65, 40], wrL: [34, 30], wrR: [64, 50],
      hipL: [44, 52], hipR: [56, 52], knL: [42, 52], knR: [57, 72],
      anL: [42, 72], anR: [58, 91],
    },
    NEUTRAL,
    {
      head: [50, 16], shL: [41, 28], shR: [59, 28],
      elL: [35, 40], elR: [65, 40], wrL: [36, 50], wrR: [66, 30],
      hipL: [44, 52], hipR: [56, 52], knL: [43, 72], knR: [58, 52],
      anL: [42, 91], anR: [58, 72],
    },
  ],
  cross_crunch: [
    {
      ...NEUTRAL,
      elL: [28, 22], elR: [72, 22], wrL: [39, 16], wrR: [61, 16],
    },
    {
      head: [48, 20], shL: [39, 32], shR: [57, 30],
      elL: [30, 26], elR: [51, 47], wrL: [39, 19], wrR: [55, 36],
      hipL: [44, 52], hipR: [56, 52], knL: [49, 51], knR: [57, 72],
      anL: [47, 72], anR: [58, 91],
    },
    {
      ...NEUTRAL,
      elL: [28, 22], elR: [72, 22], wrL: [39, 16], wrR: [61, 16],
    },
    {
      head: [52, 20], shL: [43, 30], shR: [61, 32],
      elL: [49, 47], elR: [70, 26], wrL: [45, 36], wrR: [61, 19],
      hipL: [44, 52], hipR: [56, 52], knL: [43, 72], knR: [51, 51],
      anL: [42, 91], anR: [53, 72],
    },
  ],
  squat_hold: [
    {
      head: [50, 32], shL: [40, 44], shR: [60, 44],
      elL: [33, 50], elR: [67, 50], wrL: [44, 48], wrR: [56, 48],
      hipL: [42, 66], hipR: [58, 66], knL: [34, 72], knR: [66, 72],
      anL: [38, 91], anR: [62, 91],
    },
    {
      head: [50, 33], shL: [40, 45], shR: [60, 45],
      elL: [33, 51], elR: [67, 51], wrL: [44, 49], wrR: [56, 49],
      hipL: [42, 67], hipR: [58, 67], knL: [34, 72], knR: [66, 72],
      anL: [38, 91], anR: [62, 91],
    },
  ],
  single_leg_balance: [
    {
      head: [50, 16], shL: [41, 28], shR: [59, 28],
      elL: [26, 30], elR: [74, 30], wrL: [14, 30], wrR: [86, 30],
      hipL: [44, 52], hipR: [56, 52], knL: [45, 72], knR: [68, 56],
      anL: [46, 91], anR: [68, 72],
    },
    {
      head: [50, 16], shL: [41, 28], shR: [59, 28],
      elL: [26, 28], elR: [74, 32], wrL: [14, 27], wrR: [86, 33],
      hipL: [44, 52], hipR: [56, 52], knL: [45, 72], knR: [69, 55],
      anL: [46, 91], anR: [69, 71],
    },
  ],
  windmill: [
    {
      head: [50, 18], shL: [41, 30], shR: [59, 30],
      elL: [25, 30], elR: [75, 30], wrL: [12, 30], wrR: [88, 30],
      hipL: [44, 54], hipR: [56, 54], knL: [36, 73], knR: [64, 73],
      anL: [26, 91], anR: [74, 91],
    },
    {
      head: [34, 42], shL: [38, 46], shR: [48, 56],
      elL: [38, 30], elR: [36, 74], wrL: [38, 14], wrR: [28, 88],
      hipL: [44, 56], hipR: [56, 56], knL: [36, 74], knR: [64, 74],
      anL: [26, 91], anR: [74, 91],
    },
    {
      head: [50, 18], shL: [41, 30], shR: [59, 30],
      elL: [25, 30], elR: [75, 30], wrL: [12, 30], wrR: [88, 30],
      hipL: [44, 54], hipR: [56, 54], knL: [36, 73], knR: [64, 73],
      anL: [26, 91], anR: [74, 91],
    },
    {
      head: [66, 42], shL: [52, 56], shR: [62, 46],
      elL: [64, 74], elR: [62, 30], wrL: [72, 88], wrR: [62, 14],
      hipL: [44, 56], hipR: [56, 56], knL: [36, 74], knR: [64, 74],
      anL: [26, 91], anR: [74, 91],
    },
  ],
  side_lunge: [
    {
      ...NEUTRAL,
      knL: [36, 72], knR: [64, 72], anL: [24, 91], anR: [76, 91],
    },
    {
      head: [34, 28], shL: [26, 40], shR: [42, 40],
      elL: [26, 50], elR: [42, 50], wrL: [34, 48], wrR: [36, 48],
      hipL: [30, 62], hipR: [42, 62], knL: [22, 72], knR: [58, 76],
      anL: [24, 91], anR: [76, 91],
    },
    {
      ...NEUTRAL,
      knL: [36, 72], knR: [64, 72], anL: [24, 91], anR: [76, 91],
    },
    {
      head: [66, 28], shL: [58, 40], shR: [74, 40],
      elL: [58, 50], elR: [74, 50], wrL: [64, 48], wrR: [66, 48],
      hipL: [58, 62], hipR: [70, 62], knL: [42, 76], knR: [78, 72],
      anL: [24, 91], anR: [76, 91],
    },
  ],
  cross_punch: [
    {
      ...NEUTRAL,
      elL: [34, 42], elR: [66, 42], wrL: [42, 35], wrR: [58, 35],
    },
    {
      ...NEUTRAL,
      elL: [34, 42], wrL: [42, 35],
      elR: [48, 28], wrR: [30, 18],
    },
    {
      ...NEUTRAL,
      elL: [34, 42], elR: [66, 42], wrL: [42, 35], wrR: [58, 35],
    },
    {
      ...NEUTRAL,
      elR: [66, 42], wrR: [58, 35],
      elL: [52, 28], wrL: [70, 18],
    },
  ],
  squat_jump: [
    NEUTRAL,
    {
      head: [50, 32], shL: [40, 44], shR: [60, 44],
      elL: [34, 54], elR: [66, 54], wrL: [30, 62], wrR: [70, 62],
      hipL: [42, 66], hipR: [58, 66], knL: [34, 72], knR: [66, 72],
      anL: [40, 91], anR: [60, 91],
    },
    {
      head: [50, 6], shL: [41, 17], shR: [59, 17],
      elL: [35, 10], elR: [65, 10], wrL: [34, 2], wrR: [66, 2],
      hipL: [44, 40], hipR: [56, 40], knL: [43, 58], knR: [57, 58],
      anL: [42, 76], anR: [58, 76],
    },
    NEUTRAL,
  ],
};

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpPose(p0, p1, t) {
  const out = {};
  for (const k of Object.keys(p0)) {
    out[k] = [lerp(p0[k][0], p1[k][0], t), lerp(p0[k][1], p1[k][1], t)];
  }
  return out;
}

export function renderPoseSVG(pose, { accent = '#b8ff2c', stroke = '#e5eefb', width = 64, height = 64 } = {}) {
  const line = (a, b, col = stroke, w = 3.2) =>
    `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
  return `<svg viewBox="0 0 100 100" width="${width}" height="${height}" aria-hidden="true">
    <line x1="12" y1="93" x2="88" y2="93" stroke="rgba(255,255,255,0.18)" stroke-width="2" stroke-linecap="round"/>
    ${line(pose.shL, pose.shR, stroke, 3.2)}
    ${line(pose.shL, pose.hipL, stroke, 3.0)}
    ${line(pose.shR, pose.hipR, stroke, 3.0)}
    ${line(pose.hipL, pose.hipR, stroke, 3.0)}
    ${line(pose.shL, pose.elL, accent, 3.0)}
    ${line(pose.elL, pose.wrL, accent, 3.0)}
    ${line(pose.shR, pose.elR, accent, 3.0)}
    ${line(pose.elR, pose.wrR, accent, 3.0)}
    ${line(pose.hipL, pose.knL, stroke, 3.4)}
    ${line(pose.knL, pose.anL, stroke, 3.4)}
    ${line(pose.hipR, pose.knR, stroke, 3.4)}
    ${line(pose.knR, pose.anR, stroke, 3.4)}
    <circle cx="${pose.head[0].toFixed(1)}" cy="${pose.head[1].toFixed(1)}" r="7.5" fill="${accent}"/>
  </svg>`;
}

export function staticThumbSVG(exId) {
  const frames = GUIDE_POSES[exId] || [NEUTRAL];
  return renderPoseSVG(frames[Math.min(1, frames.length - 1)], { width: 52, height: 52 });
}

export function createGuidePlayer(containerEl) {
  let exId = 'squat';
  let playing = true;
  let phaseT = 0;
  let raf = 0;
  let lastMs = 0;

  function draw() {
    const frames = GUIDE_POSES[exId] || [NEUTRAL];
    if (frames.length === 1) {
      containerEl.innerHTML = renderPoseSVG(frames[0], { width: 120, height: 120 });
      return;
    }
    const seg = Math.floor(phaseT) % frames.length;
    const next = (seg + 1) % frames.length;
    const frac = phaseT - Math.floor(phaseT);
    const eased = 0.5 - 0.5 * Math.cos(Math.PI * frac);
    const pose = lerpPose(frames[seg], frames[next], eased);
    containerEl.innerHTML = renderPoseSVG(pose, { width: 120, height: 120 });
  }

  function tick(ms) {
    if (!playing) return;
    if (lastMs) phaseT += Math.min(0.05, (ms - lastMs) / 1000) * 1.15;
    lastMs = ms;
    draw();
    raf = requestAnimationFrame(tick);
  }

  return {
    setExercise(id) {
      exId = id;
      phaseT = 0;
      lastMs = 0;
      draw();
    },
    setPlaying(on) {
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      playing = on && !reduced;
      cancelAnimationFrame(raf);
      lastMs = 0;
      if (playing) raf = requestAnimationFrame(tick);
      else draw();
    },
    replay() {
      phaseT = 0;
      this.setPlaying(true);
    },
    get playing() { return playing; },
    stop() { playing = false; cancelAnimationFrame(raf); },
  };
}

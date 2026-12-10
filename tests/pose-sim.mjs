// 33-point MediaPipe kinematic simulator for all 10 standing exercises + anti-cheat variants
const rad = (d) => (d * Math.PI) / 180;
const blank = (v, cx = 0.5, cy = 0.5) => Array.from({ length: 33 }, () => ({ x: cx, y: cy, z: 0, visibility: v }));
const set = (pts, i, x, y, z = 0) => { pts[i].x = x; pts[i].y = y; pts[i].z = z; };

function attachFeet(pts, sideIdx, ax, ay, s = 1, lift = 0) {
  const heel = sideIdx === 0 ? 29 : 30;
  const foot = sideIdx === 0 ? 31 : 32;
  const sign = sideIdx === 0 ? 1 : -1;
  set(pts, heel, ax - sign * 0.006 * s, ay + 0.012 * s - lift * 0);
  set(pts, foot, ax + sign * 0.015 * s, ay + 0.018 * s - lift * 0);
}

export function standing({
  bend = 0,
  bendL = null,
  bendR = null,
  arm = 12,
  armL = null,
  armR = null,
  spread = 8,
  spreadL = null,
  spreadR = null,
  liftL = 0,
  liftR = 0,
  airL = 0,
  airR = 0,
  hipShiftX = 0,
  jumpY = 0,
  cx = 0.5,
  s = 1,
  lean = 0,
  visibility = 0.99,
  floor = 0.90,
  handsHead = false,
  handsGuard = false,
  armsOut = false,
  footSlideX = 0,
} = {}) {
  const pts = blank(visibility, cx + hipShiftX, floor - 0.35 * s);
  const L = 0.19 * s;
  const torso = 0.24 * s;
  const armLen = 0.22 * s;
  const hw = 0.045 * s;
  const sw = 0.072 * s;

  const bL = bendL ?? bend;
  const bR = bendR ?? bend;
  const maxBend = Math.max(bL, bR);
  const hipY = floor - 2 * L * Math.cos(rad(maxBend)) - jumpY * (2 * L);
  const hipCx = cx + hipShiftX;
  const shY = hipY - torso * Math.cos(rad(lean));
  const shDx = torso * Math.sin(rad(lean));

  for (const [side, sideIdx, sign, bSide, lift, air, spOverride, armOverride] of [
    ['l', 0, 1, bL, liftL, airL, spreadL, armL],
    ['r', 1, -1, bR, liftR, airR, spreadR, armR],
  ]) {
    const idx = side === 'l'
      ? { s: 11, e: 13, w: 15, h: 23, k: 25, a: 27 }
      : { s: 12, e: 14, w: 16, h: 24, k: 26, a: 28 };
    const hx = hipCx + sign * hw;
    set(pts, idx.h, hx, hipY);

    if (lift > 0 || air > 0) {
      const effLift = Math.max(lift, air * 1.4);
      const ky = hipY + L * (1 - Math.min(1.05, effLift));
      const ay = Math.min(floor - air * (2 * L), ky + L * Math.cos(rad(Math.min(75, effLift * 55))));
      const kx = hx + sign * 0.025 * s;
      const ax = hx + sign * 0.04 * s;
      set(pts, idx.k, kx, ky);
      set(pts, idx.a, ax, ay);
      attachFeet(pts, sideIdx, ax, ay, s);
    } else {
      const sp = rad((spOverride ?? spread) / 2);
      const baseAx = cx + sign * (hw + 2 * L * Math.sin(sp)) + footSlideX;
      const ay = floor - jumpY * (2 * L);
      const midX = (hx + baseAx) / 2;
      const midY = (hipY + ay) / 2;
      const kneeOut = bSide > 0 ? L * Math.sin(rad(bSide)) : 0;
      const kx = midX + (hipShiftX ? sign * kneeOut * 1.15 : kneeOut);
      const ky = midY - (bSide > 0 ? 0.01 * s : 0);
      set(pts, idx.a, baseAx, ay);
      set(pts, idx.k, kx, ky);
      attachFeet(pts, sideIdx, baseAx, ay, s);
    }

    const sx = hipCx + sign * sw + shDx;
    set(pts, idx.s, sx, shY);
    if (handsHead) {
      set(pts, idx.e, sx + sign * 0.11 * s, shY - 0.04 * s);
      set(pts, idx.w, sx + sign * 0.03 * s, shY - 0.09 * s);
    } else if (handsGuard) {
      set(pts, idx.e, sx + sign * 0.04 * s, shY + 0.10 * s);
      set(pts, idx.w, sx - sign * 0.01 * s, shY + 0.06 * s);
    } else if (armsOut) {
      set(pts, idx.e, sx + sign * (armLen * 0.5), shY);
      set(pts, idx.w, sx + sign * armLen, shY);
    } else {
      const a = rad(armOverride ?? arm);
      set(pts, idx.e, sx + sign * (armLen / 2) * Math.sin(a), shY + (armLen / 2) * Math.cos(a));
      set(pts, idx.w, sx + sign * armLen * Math.sin(a), shY + armLen * Math.cos(a));
    }
  }
  set(pts, 0, hipCx + shDx, shY - 0.085 * s);
  return pts;
}

// Standing Cross Crunch: side='l' raises left knee + brings right elbow across
export function crossCrunchPose(k, { side = 'l', sameSideCheat = false, kneeOnly = false, ...o } = {}) {
  const isL = side === 'l';
  const pts = standing({
    handsHead: true,
    liftL: isL ? 0.9 * k : 0,
    liftR: isL ? 0 : 0.9 * k,
    airL: isL ? 0.14 * k : 0,
    airR: isL ? 0 : 0.14 * k,
    ...o,
  });
  if (k > 0.05 && !kneeOnly) {
    const kIdx = isL ? 25 : 26;
    const eIdx = sameSideCheat ? (isL ? 13 : 14) : (isL ? 14 : 13);
    const wIdx = sameSideCheat ? (isL ? 15 : 16) : (isL ? 16 : 15);
    const kPt = pts[kIdx];
    const e0 = { x: pts[eIdx].x, y: pts[eIdx].y };
    const ex = e0.x + (kPt.x - e0.x) * Math.min(1, k * 0.95);
    const ey = e0.y + (kPt.y - 0.02 - e0.y) * Math.min(1, k * 0.95);
    set(pts, eIdx, ex, ey);
    set(pts, wIdx, ex, ey - 0.05 * (o.s ?? 1));
  }
  return pts;
}

// Standing Windmill: wide stance, arms out; side='l' reaches left wrist to right foot
export function windmillPose(k, { side = 'l', sameSideCheat = false, squatCheat = false, ...o } = {}) {
  const s = o.s ?? 1;
  const pts = standing({
    spread: 38,
    armsOut: true,
    bend: squatCheat ? 45 * k : 0,
    lean: 58 * k,
    ...o,
  });
  if (k > 0.05) {
    const isL = side === 'l';
    const armW = isL ? 15 : 16, armE = isL ? 13 : 14, armS = isL ? 11 : 12;
    const otherW = isL ? 16 : 15, otherE = isL ? 14 : 13, otherS = isL ? 12 : 11;
    const targetAnkle = sameSideCheat ? (isL ? 27 : 28) : (isL ? 28 : 27);
    const tPt = pts[targetAnkle];
    const sPt = pts[armS];
    const wx = sPt.x + (tPt.x - sPt.x) * Math.min(1, k * 0.95);
    const wy = sPt.y + (tPt.y - 0.02 * s - sPt.y) * Math.min(1, k * 0.95);
    set(pts, armW, wx, wy);
    set(pts, armE, (sPt.x + wx) / 2, (sPt.y + wy) / 2);
    // Raise opposite arm vertically
    const os = pts[otherS];
    set(pts, otherE, os.x, os.y - 0.11 * s * k);
    set(pts, otherW, os.x, os.y - 0.22 * s * k);
  }
  return pts;
}

// Side Lunge: wide stance; side='l' shifts hip left (positive x in unmirrored coords) & bends left knee
export function sideLungePose(k, { side = 'l', headOnlyCheat = false, doubleKneeCheat = false, slideCheat = false, ...o } = {}) {
  const s = o.s ?? 1;
  const sign = side === 'l' ? 1 : -1;
  const L = 0.19 * s;
  const spread = 46;
  const sp = rad(spread / 2);
  const stanceW = 2 * (0.045 * s + 2 * L * Math.sin(sp));
  if (headOnlyCheat) {
    const pts = standing({ spread, ...o });
    set(pts, 0, pts[0].x + sign * 0.06 * s * k, pts[0].y);
    return pts;
  }
  if (doubleKneeCheat) {
    return standing({ spread, bend: 45 * k, hipShiftX: sign * stanceW * 0.32 * k, ...o });
  }
  return standing({
    spread,
    bendL: side === 'l' ? 46 * k : 0,
    bendR: side === 'r' ? 46 * k : 0,
    hipShiftX: sign * stanceW * 0.34 * k,
    footSlideX: slideCheat ? sign * 0.09 * s * k : 0,
    ...o,
  });
}

// Cross Punch: hands in guard; side='l' punches left wrist across toward right shoulder diagonally upward
export function crossPunchPose(k, { side = 'l', straightCheat = false, bothCheat = false, ...o } = {}) {
  const s = o.s ?? 1;
  const pts = standing({ handsGuard: true, ...o });
  const punchOne = (isL, amt) => {
    const sIdx = isL ? 11 : 12, eIdx = isL ? 13 : 14, wIdx = isL ? 15 : 16;
    const towardOpp = isL ? -1 : 1; // lShoulder is +x, rShoulder is -x
    const sh = pts[sIdx];
    const gW = { x: pts[wIdx].x, y: pts[wIdx].y };
    const u = straightCheat ? 0.01 * s : 0.18 * s;
    const v = 0.10 * s;
    const tx = gW.x + towardOpp * u * amt;
    const ty = gW.y - v * amt;
    set(pts, wIdx, tx, ty);
    set(pts, eIdx, sh.x + (tx - sh.x) * 0.5, sh.y + (ty - sh.y) * 0.5);
  };
  if (k > 0.02) {
    if (bothCheat) { punchOne(true, k); punchOne(false, k); }
    else punchOne(side === 'l', k);
  }
  return pts;
}

// Single-Leg Balance: side='l' lifts left foot (standing on right), side='r' lifts right foot
export function balancePose(k, { side = 'l', closeToCalf = false, hopOffsetX = 0, ...o } = {}) {
  const s = o.s ?? 1;
  const isL = side === 'l';
  const pts = standing({
    armsOut: true,
    liftL: isL ? 0.55 * k : 0,
    liftR: isL ? 0 : 0.55 * k,
    airL: isL ? 0.22 * k : 0,
    airR: isL ? 0 : 0.22 * k,
    cx: (o.cx ?? 0.5) + (isL ? -0.025 * s * k : 0.025 * s * k) + hopOffsetX,
    ...o,
  });
  if (closeToCalf && k > 0.2) {
    const supKnee = pts[isL ? 26 : 25];
    const swingA = isL ? 27 : 28;
    set(pts, swingA, supKnee.x + (isL ? 0.01 * s : -0.01 * s), supKnee.y + 0.04 * s);
    attachFeet(pts, isL ? 0 : 1, pts[swingA].x, pts[swingA].y, s);
  }
  return pts;
}

// Squat Jump phase pose: k in [0..3]:
// 0 = neutral standing, 1 = squat bottom, 2 = airborne apex, 3 = landed neutral
export function squatJumpPose(k, { singleLeg = false, outTop = false, ...o } = {}) {
  if (k <= 1) return standing({ bend: 46 * k, ...o });
  if (k <= 2) {
    const u = k - 1; // 0..1 going from bottom to airborne
    const bend = 46 * Math.max(0, 1 - u * 1.8);
    const jumpY = u > 0.45 ? (u - 0.45) / 0.55 * 0.11 : 0;
    const pts = standing({
      bend,
      jumpY: singleLeg ? 0 : jumpY,
      airL: singleLeg ? jumpY * 1.2 : 0,
      arm: 12 + 120 * Math.max(0, u - 0.3),
      ...o,
    });
    if (outTop && u > 0.5) pts[0].y = -0.02;
    return pts;
  }
  const u = Math.min(1, k - 2);
  const jumpY = (1 - u) * 0.11;
  return standing({
    bend: u > 0.4 && u < 0.75 ? 15 : 0,
    jumpY: singleLeg ? 0 : jumpY,
    airL: singleLeg ? jumpY * 1.2 : 0,
    ...o,
  });
}

export const MOVES = {
  squat: (k, o = {}) => standing({ bend: 48 * k, ...o }),
  jack: (k, o = {}) => standing({ arm: 12 + 158 * k, spread: 8 + 42 * k, jumpY: 0.065 * Math.sin(Math.min(1, Math.max(0, k)) * Math.PI), ...o }),
  kneeL: (k, o = {}) => standing({ liftL: k, airL: 0.14 * k, ...o }),
  kneeR: (k, o = {}) => standing({ liftR: k, airR: 0.14 * k, ...o }),
  crossCrunchL: (k, o = {}) => crossCrunchPose(k, { side: 'l', ...o }),
  crossCrunchR: (k, o = {}) => crossCrunchPose(k, { side: 'r', ...o }),
  squatHold: (k, o = {}) => standing({ bend: 46 * k, ...o }),
  balanceL: (k, o = {}) => balancePose(k, { side: 'l', ...o }),
  balanceR: (k, o = {}) => balancePose(k, { side: 'r', ...o }),
  windmillL: (k, o = {}) => windmillPose(k, { side: 'l', ...o }),
  windmillR: (k, o = {}) => windmillPose(k, { side: 'r', ...o }),
  sideLungeL: (k, o = {}) => sideLungePose(k, { side: 'l', ...o }),
  sideLungeR: (k, o = {}) => sideLungePose(k, { side: 'r', ...o }),
  crossPunchL: (k, o = {}) => crossPunchPose(k, { side: 'l', ...o }),
  crossPunchR: (k, o = {}) => crossPunchPose(k, { side: 'r', ...o }),
  squatJump: (k, o = {}) => squatJumpPose(k, o),
};

export function timeline(move, segments, { fps = 30, opts = {}, t0 = 0 } = {}) {
  const frames = [];
  let t = t0, cur = segments[0][0] ?? 0, mv = move;
  for (const [target, secs, m, segOpts] of segments) {
    if (m) mv = m;
    const n = Math.max(1, Math.round(secs * fps));
    const useOpts = segOpts ? { ...opts, ...segOpts } : opts;
    for (let i = 1; i <= n; i++) {
      t += 1 / fps;
      const k = target === null ? null : cur + ((target - cur) * i) / n;
      frames.push({ t, k, lm: k === null ? null : MOVES[mv](k, useOpts) });
    }
    if (target !== null) cur = target;
  }
  return frames;
}

export const reps = (n, down = 0.45, up = 0.45, k = 1, pause = 0.14) =>
  Array.from({ length: n }, () => [[k, down], [k, pause], [0, up], [0, pause]]).flat();

export const altReps = (pairs, moveL, moveR, down = 0.4, up = 0.4, k = 1) =>
  Array.from({ length: pairs }, () => [
    [0, 0.05, moveL], [k, down], [k, 0.12], [0, up], [0, 0.12],
    [0, 0.05, moveR], [k, down], [k, 0.12], [0, up], [0, 0.12],
  ]).flat();

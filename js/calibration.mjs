import { LM, SIDES, SIDE_LIST, dist, dist3, mid3, seen, sidePt } from './geometry.mjs';

const ema = (prev, v, a = 0.15) => (prev == null ? v : prev + a * (v - prev));

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function createBaseline() {
  return {
    frozen: false,
    samples: [],
    hipY: null,
    hipX: null,
    leg: null,
    torso: null,
    torso3: null,
    shoulderW: null,
    stanceW: null,
    thigh: [null, null],
    feet: [null, null],
    feetX: [null, null],
    elbowX: [null, null],
    guardWrist: [null, null],
    footLiftFrames: 0,
    balanceSupport: null,
    jackSync: null,
    prevHipY: null,
    prevT: null,
  };
}

function readFootTriplet(f, s) {
  const res = {};
  for (const k of ['ankle', 'heel', 'foot']) {
    const i = s[k];
    if (!f.p[i]?.imputed && seen(f, i, 0.34)) res[k] = { x: f.p[i].x, y: f.p[i].y };
  }
  return res;
}

export function sampleStanding(f, base, { allowUpdate = true, slow = false } = {}) {
  if (!allowUpdate || base.frozen) return;
  const sh = sidePt(f, 'shoulder');
  const hip = sidePt(f, 'hip');
  const ankle = sidePt(f, 'ankle');
  const leg = ankle.y - hip.y;
  const torso = dist(sh, hip);
  if (leg <= 0.05 || torso <= 0.04) return;

  const shW = seen(f, LM.lShoulder, 0.4) && seen(f, LM.rShoulder, 0.4)
    ? Math.abs(f.p[LM.lShoulder].x - f.p[LM.rShoulder].x)
    : null;
  const stanceW = seen(f, LM.lAnkle, 0.4) && seen(f, LM.rAnkle, 0.4)
    ? Math.abs(f.p[LM.lAnkle].x - f.p[LM.rAnkle].x)
    : null;
  const torso3 = f.w
    ? dist3(mid3(f.w[LM.lShoulder], f.w[LM.rShoulder]), mid3(f.w[LM.lHip], f.w[LM.rHip]))
    : null;

  const a = slow ? 0.06 : 0.22;
  if (!slow && base.samples.length < 45) {
    base.samples.push({
      hipY: hip.y, hipX: hip.x, leg, torso, torso3, shW, stanceW,
      thigh: SIDE_LIST.map((s) => (seen(f, s.knee, 0.45) && seen(f, s.hip, 0.45) ? f.p[s.knee].y - f.p[s.hip].y : null)),
      feet: SIDE_LIST.map((s) => readFootTriplet(f, s)),
      elbowX: SIDE_LIST.map((s) => (seen(f, s.elbow, 0.45) ? f.p[s.elbow].x : null)),
      guardWrist: SIDE_LIST.map((s) => (seen(f, s.wrist, 0.45) ? { x: f.p[s.wrist].x, y: f.p[s.wrist].y } : null)),
    });
    const med = (fn) => median(base.samples.map(fn).filter((v) => v != null && Number.isFinite(v)));
    base.hipY = med((x) => x.hipY);
    base.hipX = med((x) => x.hipX);
    base.leg = med((x) => x.leg);
    base.torso = med((x) => x.torso);
    base.torso3 = med((x) => x.torso3);
    base.shoulderW = med((x) => x.shW);
    base.stanceW = med((x) => x.stanceW);
    for (let i = 0; i < 2; i++) {
      base.thigh[i] = med((x) => x.thigh[i]);
      base.elbowX[i] = med((x) => x.elbowX[i]);
      const gx = med((x) => x.guardWrist[i]?.x);
      const gy = med((x) => x.guardWrist[i]?.y);
      if (gx != null && gy != null) base.guardWrist[i] = { x: gx, y: gy };
      const ft = {};
      for (const k of ['ankle', 'heel', 'foot']) {
        const fx = med((x) => x.feet[i]?.[k]?.x);
        const fy = med((x) => x.feet[i]?.[k]?.y);
        if (fx != null && fy != null) ft[k] = { x: fx, y: fy };
      }
      if (Object.keys(ft).length) {
        base.feet[i] = ft;
        base.feetX[i] = ft.ankle?.x ?? ft.heel?.x ?? ft.foot?.x ?? null;
      }
    }
    return;
  }

  base.hipY = ema(base.hipY, hip.y, a);
  base.hipX = ema(base.hipX, hip.x, a);
  base.leg = ema(base.leg, leg, a);
  base.torso = ema(base.torso, torso, a);
  if (torso3 != null) base.torso3 = ema(base.torso3, torso3, a);
  if (shW != null) base.shoulderW = ema(base.shoulderW, shW, a);
  if (stanceW != null) base.stanceW = ema(base.stanceW, stanceW, a);
  SIDE_LIST.forEach((s, i) => {
    if (seen(f, s.knee, 0.45) && seen(f, s.hip, 0.45)) {
      const q = f.p[s.knee].y - f.p[s.hip].y;
      if (q > 0.02) base.thigh[i] = ema(base.thigh[i], q, a);
    }
    const tri = readFootTriplet(f, s);
    if (Object.keys(tri).length) {
      base.feet[i] ??= {};
      for (const [k, pt] of Object.entries(tri)) {
        base.feet[i][k] = base.feet[i][k]
          ? { x: ema(base.feet[i][k].x, pt.x, a), y: ema(base.feet[i][k].y, pt.y, a) }
          : pt;
      }
      base.feetX[i] = base.feet[i].ankle?.x ?? base.feet[i].heel?.x ?? base.feet[i].foot?.x ?? base.feetX[i];
    }
    if (seen(f, s.elbow, 0.45)) base.elbowX[i] = ema(base.elbowX[i], f.p[s.elbow].x, a);
    if (seen(f, s.wrist, 0.45)) {
      base.guardWrist[i] = base.guardWrist[i]
        ? { x: ema(base.guardWrist[i].x, f.p[s.wrist].x, a), y: ema(base.guardWrist[i].y, f.p[s.wrist].y, a) }
        : { x: f.p[s.wrist].x, y: f.p[s.wrist].y };
    }
  });
}

// Single-foot air lift: min of available directly-observed calibrated foot points (ankle, heel, foot).
// Ignores imputed landmarks so occluded feet are never mistaken for grounded or airborne.
export function footAir(f, base, sideIdx, minVis = 0.32) {
  const s = SIDE_LIST[sideIdx];
  const ref = base.feet?.[sideIdx];
  const leg = base.leg;
  if (!ref || !leg) return null;
  const lifts = [];
  for (const k of ['ankle', 'heel', 'foot']) {
    if (ref[k] && !f.p[s[k]]?.imputed && seen(f, s[k], minVis)) {
      lifts.push((ref[k].y - f.p[s[k]].y) / leg);
    }
  }
  if (!lifts.length) return null;
  return Math.min(...lifts);
}

// Returns normalized upward ankle lift (>= 0) when directly observed (not imputed),
// or null when ankle data is occluded / unreliable so callers never confuse occlusion with grounded (0).
export function footAnkleLift(f, base, sideIdx, minVis = 0.32) {
  const s = SIDE_LIST[sideIdx];
  const ref = base.feet?.[sideIdx]?.ankle ?? base.feet?.[1 - sideIdx]?.ankle;
  const leg = base.leg;
  if (!ref || !leg || f.p[s.ankle]?.imputed || !seen(f, s.ankle, minVis)) return null;
  return Math.max(0, (ref.y - f.p[s.ankle].y) / leg);
}

export function footDrift(f, base, sideIdx, minVis = 0.32) {
  const s = SIDE_LIST[sideIdx];
  const ref = base.feet?.[sideIdx];
  const leg = base.leg;
  if (!ref || !leg) return { dx: 0, dy: 0, ok: false };
  let maxDx = 0, maxDy = 0, count = 0;
  for (const k of ['ankle', 'heel', 'foot']) {
    if (ref[k] && !f.p[s[k]]?.imputed && seen(f, s[k], minVis)) {
      maxDx = Math.max(maxDx, Math.abs(f.p[s[k]].x - ref[k].x) / leg);
      maxDy = Math.max(maxDy, Math.abs(f.p[s[k]].y - ref[k].y) / leg);
      count++;
    }
  }
  return { dx: maxDx, dy: maxDy, ok: count > 0 };
}

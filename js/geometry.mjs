import { CONFIG } from './config.mjs';

export const LM = {
  nose: 0,
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
  lHeel: 29, rHeel: 30,
  lFoot: 31, rFoot: 32,
};

export const SIDES = {
  l: { key: 'l', idx: 0, shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, foot: 31 },
  r: { key: 'r', idx: 1, shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, foot: 32 },
};

export const SIDE_LIST = [SIDES.l, SIDES.r];

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const deg = (r) => (r * 180) / Math.PI;
export const visOf = (p) => (p ? (p.visibility ?? p.v ?? 1) : 0);

export function angle(a, b, c) {
  if (!a || !b || !c) return 180;
  const v1 = [a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0)];
  const v2 = [c.x - b.x, c.y - b.y, (c.z ?? 0) - (b.z ?? 0)];
  const n = Math.hypot(...v1) * Math.hypot(...v2);
  if (!n) return 180;
  return deg(Math.acos(clamp((v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / n, -1, 1)));
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const mid3 = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 });
export const incline = (a, b) => deg(Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)));

export function distToSegment(p, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-9) return dist(p, a);
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

export function distToSegment3(p, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y, vz = (b.z ?? 0) - (a.z ?? 0);
  const len2 = vx * vx + vy * vy + vz * vz;
  if (len2 < 1e-9) return dist3(p, a);
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy + ((p.z ?? 0) - (a.z ?? 0)) * vz) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy), (p.z ?? 0) - ((a.z ?? 0) + t * vz));
}

export function makeFrame(lm, world = null, aspect = 1) {
  return {
    aspect,
    raw: lm,
    p: lm.map((q) => {
      const okNum = Number.isFinite(q?.x) && Number.isFinite(q?.y);
      return {
        x: okNum ? q.x * aspect : 0,
        y: okNum ? q.y : 0,
        v: okNum ? visOf(q) : 0,
        in: okNum && q.x > -0.03 && q.x < 1.03 && q.y > -0.03 && q.y < 1.03,
        imputed: !!q?.imputed,
      };
    }),
    w: world ? world.map((q) => ({ x: q.x, y: q.y, z: q.z ?? 0 })) : null,
  };
}

export const seen = (f, i, min = CONFIG.minVis) => !!(f.p[i] && f.p[i].v >= min && f.p[i].in);

// Strongly prefer visible/in-frame side so an occluded far side never drags down the near side.
export function sidePt(f, j, minVis = CONFIG.minVisPlay ?? 0.32) {
  const l = f.p[SIDES.l[j]], r = f.p[SIDES.r[j]];
  const lOk = l.in && l.v >= minVis;
  const rOk = r.in && r.v >= minVis;
  if (lOk && !rOk) return { x: l.x, y: l.y };
  if (rOk && !lOk) return { x: r.x, y: r.y };
  const wl = (l.in ? l.v * l.v * l.v : 0) + 1e-6;
  const wr = (r.in ? r.v * r.v * r.v : 0) + 1e-6;
  return { x: (l.x * wl + r.x * wr) / (wl + wr), y: (l.y * wl + r.y * wr) / (wl + wr) };
}

export function sideAvg(f, fn, joints, minVis = CONFIG.minVisPlay ?? 0.32) {
  const vals = SIDE_LIST.map((s) => {
    const inAll = joints.every((j) => f.p[s[j]].in);
    const v = inAll ? Math.min(...joints.map((j) => f.p[s[j]].v)) : 0;
    return { val: fn(s), v, ok: v >= minVis };
  });
  if (vals[0].ok && !vals[1].ok) return vals[0].val;
  if (vals[1].ok && !vals[0].ok) return vals[1].val;
  let sum = 0, wsum = 0;
  for (const item of vals) {
    const w = item.v * item.v * item.v + 1e-6;
    sum += item.val * w;
    wsum += w;
  }
  return sum / wsum;
}

export const sideVis = (f, joints) =>
  Math.max(...SIDE_LIST.map((s) => Math.min(...joints.map((j) => (f.p[s[j]].in ? f.p[s[j]].v : 0)))));

// 3D body-local horizontal lateral axis (right -> left) in XZ plane, invariant to yaw rotation.
export function bodyAxes3(f) {
  if (!f.w) return null;
  const W = f.w;
  const hdx = W[LM.lHip].x - W[LM.rHip].x;
  const hdz = W[LM.lHip].z - W[LM.rHip].z;
  const hn = Math.hypot(hdx, hdz);
  const sdx = W[LM.lShoulder].x - W[LM.rShoulder].x;
  const sdz = W[LM.lShoulder].z - W[LM.rShoulder].z;
  const sn = Math.hypot(sdx, sdz);
  if (hn < 1e-4 && sn < 1e-4) return null;
  const hx = hn >= 1e-4 ? hdx / hn : sdx / sn;
  const hz = hn >= 1e-4 ? hdz / hn : sdz / sn;
  const sx = sn >= 1e-4 ? sdx / sn : hx;
  const sz = sn >= 1e-4 ? sdz / sn : hz;
  return {
    hipLat: { x: hx, z: hz },
    shLat: { x: sx, z: sz },
    hipMid: mid3(W[LM.lHip], W[LM.rHip]),
    shMid: mid3(W[LM.lShoulder], W[LM.rShoulder]),
    hipW: hn,
    shW: sn,
  };
}

// Project 3D world landmarks onto the player's own coronal plane (lateral u along hipLat, vertical y).
export function coronalPoints(f, axes = bodyAxes3(f)) {
  if (!f.w || !axes) return null;
  const { x: ux, z: uz } = axes.hipLat;
  return f.w.map((p) => ({ x: p.x * ux + p.z * uz, y: p.y, z: 0 }));
}

// Estimate body yaw angle in degrees (0 = facing camera, 90 = pure side profile).
// Uses min(shoulderYaw, hipYaw) so upper-body twist during windmill/cross-crunch does not falsely read as standing sideways.
export function estimateYawDeg(f, base = null) {
  if (f.w) {
    const W = f.w;
    const shYaw = deg(Math.atan2(Math.abs(W[LM.lShoulder].z - W[LM.rShoulder].z), Math.max(1e-4, Math.abs(W[LM.lShoulder].x - W[LM.rShoulder].x))));
    const hipYaw = deg(Math.atan2(Math.abs(W[LM.lHip].z - W[LM.rHip].z), Math.max(1e-4, Math.abs(W[LM.lHip].x - W[LM.rHip].x))));
    return Math.min(shYaw, hipYaw);
  }
  const sh = sidePt(f, 'shoulder');
  const hip = sidePt(f, 'hip');
  const torso = base?.torso || Math.hypot(sh.x - hip.x, sh.y - hip.y) || 0.22;
  const shW = Math.abs(f.p[LM.lShoulder].x - f.p[LM.rShoulder].x);
  const hipW = Math.abs(f.p[LM.lHip].x - f.p[LM.rHip].x);
  const shRef = Math.max(base?.shoulderW ?? 0, torso * 0.56);
  const hipRef = torso * 0.36;
  const cosEst = clamp(Math.max(shW / Math.max(1e-4, shRef), hipW / Math.max(1e-4, hipRef)), 0, 1);
  return deg(Math.acos(cosEst));
}

// 3D torso lean angle from vertical (degrees), invariant to yaw.
export function torsoLean3(f) {
  if (!f.w) return null;
  const sh = mid3(f.w[LM.lShoulder], f.w[LM.rShoulder]);
  const hip = mid3(f.w[LM.lHip], f.w[LM.rHip]);
  const len = dist3(sh, hip);
  if (len < 1e-4) return null;
  // MediaPipe y increases downward; upright means hip.y > sh.y
  return deg(Math.acos(clamp((hip.y - sh.y) / len, -1, 1)));
}

export function footTarget(f, side) {
  const heelOk = seen(f, side.heel, 0.32);
  const footOk = seen(f, side.foot, 0.32);
  if (heelOk && footOk) return mid(f.p[side.heel], f.p[side.foot]);
  if (footOk) return f.p[side.foot];
  if (heelOk) return f.p[side.heel];
  return f.p[side.ankle];
}

export function footTarget3(f, side) {
  if (!f.w) return null;
  if (f.w[side.heel] && f.w[side.foot]) return mid3(f.w[side.heel], f.w[side.foot]);
  return f.w[side.ankle] ?? null;
}

function oneEuro({ minCutoff, beta, dCutoff }) {
  let x = null, dx = 0, lt = 0;
  const alpha = (cut, dt) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
  return (v, t) => {
    if (!Number.isFinite(v)) return x ?? 0;
    if (x === null) { x = v; lt = t; return v; }
    const dt = Math.max(1e-3, t - lt);
    lt = t;
    const d = (v - x) / dt;
    dx += alpha(dCutoff, dt) * (d - dx);
    x += alpha(minCutoff + beta * Math.abs(dx), dt) * (v - x);
    return x;
  };
}

export function createSmoother(opts = CONFIG.filter) {
  let f2 = null, f3 = null;
  const mk = (n) => Array.from({ length: n }, () => [oneEuro(opts), oneEuro(opts), oneEuro(opts)]);
  return {
    reset() { f2 = f3 = null; },
    push(lm, world, t) {
      if (!f2 || f2.length !== lm.length) { f2 = mk(lm.length); f3 = mk(lm.length); }
      const out = lm.map((q, i) => ({
        x: f2[i][0](q.x, t),
        y: f2[i][1](q.y, t),
        z: q.z ?? 0,
        visibility: visOf(q),
        imputed: !!q.imputed,
      }));
      const w = world
        ? world.map((q, i) => ({ x: f3[i][0](q.x, t), y: f3[i][1](q.y, t), z: f3[i][2](q.z ?? 0, t) }))
        : null;
      return { lm: out, world: w };
    },
  };
}

// Left/Right landmark label consistency filter (C2):
// Detects & repairs transient MediaPipe L<->R label swaps using previous-frame 2D + 3D continuity
// and anatomical attachment, without disturbing legitimate midline-crossing movements.
export function createSideConsistency({ maxGap = 0.75 } = {}) {
  let prev = null; // { lm, world, t }
  let swapCount = 0;

  const swapPairs = (arr, pairs) => {
    if (!arr) return;
    for (const [l, r] of pairs) {
      const tmp = arr[l];
      arr[l] = arr[r];
      arr[r] = tmp;
    }
  };

  const pairMotionCost = (lm, w, pLm, pW, pairs, swapped) => {
    let cost = 0;
    let count = 0;
    for (const [l, r] of pairs) {
      const cl = swapped ? lm[r] : lm[l];
      const cr = swapped ? lm[l] : lm[r];
      const pl = pLm[l], pr = pLm[r];
      if (cl && cr && pl && pr) {
        const wgt = Math.max(0.25, Math.min(visOf(cl), visOf(cr), visOf(pl), visOf(pr)));
        cost += (Math.hypot(cl.x - pl.x, cl.y - pl.y) + Math.hypot(cr.x - pr.x, cr.y - pr.y)) * wgt;
        count++;
      }
      if (w && pW) {
        const wl = swapped ? w[r] : w[l];
        const wr = swapped ? w[l] : w[r];
        const pwl = pW[l], pwr = pW[r];
        if (wl && wr && pwl && pwr) {
          cost += (dist3(wl, pwl) + dist3(wr, pwr)) * 0.45;
          count++;
        }
      }
    }
    return count > 0 ? cost : 0;
  };

  const parentAttachCost = (lm, w, parentPair, childPair, swapped) => {
    const [pL, pR] = parentPair;
    const [cL, cR] = childPair;
    const cl = swapped ? lm[cR] : lm[cL];
    const cr = swapped ? lm[cL] : lm[cR];
    let c = Math.hypot(lm[pL].x - cl.x, lm[pL].y - cl.y) + Math.hypot(lm[pR].x - cr.x, lm[pR].y - cr.y);
    if (w) {
      const wl = swapped ? w[cR] : w[cL];
      const wr = swapped ? w[cL] : w[cR];
      c += (dist3(w[pL], wl) + dist3(w[pR], wr)) * 0.45;
    }
    return c;
  };

  return {
    get swapCount() { return swapCount; },
    reset() { prev = null; },
    apply(rawLm, rawWorld, t) {
      const lm = rawLm.map((q) => ({ x: q.x, y: q.y, z: q.z ?? 0, visibility: visOf(q) }));
      const world = rawWorld ? rawWorld.map((q) => ({ x: q.x, y: q.y, z: q.z ?? 0 })) : null;
      let swappedAny = false;

      if (prev && t >= prev.t && (t - prev.t) <= maxGap) {
        const pLm = prev.lm, pW = prev.world;

        // 1. Shoulders [11, 12]
        const shKeep = pairMotionCost(lm, world, pLm, pW, [[11, 12]], false);
        const shSwap = pairMotionCost(lm, world, pLm, pW, [[11, 12]], true);
        if (shSwap < shKeep * 0.65 && (shKeep - shSwap) > 0.025) {
          swapPairs(lm, [[11, 12]]);
          swapPairs(world, [[11, 12]]);
          swappedAny = true;
        }

        // 2. Hips [23, 24]
        const hipKeep = pairMotionCost(lm, world, pLm, pW, [[23, 24]], false);
        const hipSwap = pairMotionCost(lm, world, pLm, pW, [[23, 24]], true);
        if (hipSwap < hipKeep * 0.65 && (hipKeep - hipSwap) > 0.02) {
          swapPairs(lm, [[23, 24]]);
          swapPairs(world, [[23, 24]]);
          swappedAny = true;
        }

        // 3. Arms [13,14] + [15,16]
        const armPairs = [[13, 14], [15, 16]];
        const armKeep = pairMotionCost(lm, world, pLm, pW, armPairs, false) + 0.25 * parentAttachCost(lm, world, [11, 12], [13, 14], false);
        const armSwap = pairMotionCost(lm, world, pLm, pW, armPairs, true) + 0.25 * parentAttachCost(lm, world, [11, 12], [13, 14], true);
        if (armSwap < armKeep * 0.62 && (armKeep - armSwap) > 0.04) {
          swapPairs(lm, armPairs);
          swapPairs(world, armPairs);
          swappedAny = true;
        } else {
          // 3b. Wrists alone [15, 16] (use temporal continuity only so legitimate cross-punch/windmill never false-swaps)
          const wrKeep = pairMotionCost(lm, world, pLm, pW, [[15, 16]], false);
          const wrSwap = pairMotionCost(lm, world, pLm, pW, [[15, 16]], true);
          if (wrSwap < wrKeep * 0.55 && (wrKeep - wrSwap) > 0.045) {
            swapPairs(lm, [[15, 16]]);
            swapPairs(world, [[15, 16]]);
            swappedAny = true;
          }
        }

        // 4. Legs [25,26], [27,28], [29,30], [31,32]
        const legPairs = [[25, 26], [27, 28], [29, 30], [31, 32]];
        const legKeep = pairMotionCost(lm, world, pLm, pW, [[25, 26], [27, 28]], false) + 0.25 * parentAttachCost(lm, world, [23, 24], [25, 26], false);
        const legSwap = pairMotionCost(lm, world, pLm, pW, [[25, 26], [27, 28]], true) + 0.25 * parentAttachCost(lm, world, [23, 24], [25, 26], true);
        if (legSwap < legKeep * 0.62 && (legKeep - legSwap) > 0.035) {
          swapPairs(lm, legPairs);
          swapPairs(world, legPairs);
          swappedAny = true;
        } else {
          // 4b. Ankles/feet alone
          const ftPairs = [[27, 28], [29, 30], [31, 32]];
          const ftKeep = pairMotionCost(lm, world, pLm, pW, [[27, 28]], false) + 0.25 * parentAttachCost(lm, world, [25, 26], [27, 28], false);
          const ftSwap = pairMotionCost(lm, world, pLm, pW, [[27, 28]], true) + 0.25 * parentAttachCost(lm, world, [25, 26], [27, 28], true);
          if (ftSwap < ftKeep * 0.58 && (ftKeep - ftSwap) > 0.035) {
            swapPairs(lm, ftPairs);
            swapPairs(world, ftPairs);
            swappedAny = true;
          }
        }
      }

      if (swappedAny) swapCount++;
      prev = { lm, world, t };
      return { lm, world, swapped: swappedAny };
    },
  };
}

// Per-landmark brief occlusion fallback during active play (A5):
// Holds last trusted position for up to holdSeconds when core torso is visible and an individual
// peripheral joint briefly dips below minVisPlay. Records originally weak landmarks for debug overlay.
export function createLandmarkStabilizer({ minVis = CONFIG.minVisPlay ?? 0.32, holdSeconds = 0.35 } = {}) {
  const lastGood = Array.from({ length: 33 }, () => null);
  return {
    reset() { lastGood.fill(null); },
    apply(lm, world, t, { playing = false } = {}) {
      const rawWeak = [];
      const coreIndices = [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip];
      const coreOkCount = coreIndices.filter((i) => {
        const p = lm[i];
        return p && Number.isFinite(p.x) && Number.isFinite(p.y)
          && p.x > -0.03 && p.x < 1.03 && p.y > -0.03 && p.y < 1.03
          && visOf(p) >= minVis;
      }).length;
      const allowImpute = playing && coreOkCount >= 2;

      const outLm = lm.map((q, i) => {
        const v = visOf(q);
        const inFrame = Number.isFinite(q?.x) && Number.isFinite(q?.y)
          && q.x > -0.03 && q.x < 1.03 && q.y > -0.03 && q.y < 1.03;
        if (inFrame && v >= minVis) {
          lastGood[i] = { x: q.x, y: q.y, z: q.z ?? 0, v, t, w: world?.[i] ? { ...world[i] } : null };
          return { x: q.x, y: q.y, z: q.z ?? 0, visibility: v };
        }
        rawWeak.push(i);
        if (allowImpute && lastGood[i] && t >= lastGood[i].t && (t - lastGood[i].t) <= holdSeconds) {
          return { x: lastGood[i].x, y: lastGood[i].y, z: lastGood[i].z, visibility: Math.max(v, minVis), imputed: true };
        }
        return { x: q?.x ?? 0, y: q?.y ?? 0, z: q?.z ?? 0, visibility: v };
      });

      const outWorld = world
        ? world.map((q, i) => {
          if (outLm[i].imputed && lastGood[i]?.w) return { ...lastGood[i].w };
          return { x: q.x, y: q.y, z: q.z ?? 0 };
        })
        : null;

      return { lm: outLm, world: outWorld, rawWeak };
    },
  };
}

export function boxIoU(a, b) {
  const ix0 = Math.max(a.x0, b.x0), iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1), iy1 = Math.min(a.y1, b.y1);
  const iw = Math.max(0, ix1 - ix0), ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(1e-6, a.w * a.h);
  const areaB = Math.max(1e-6, b.w * b.h);
  return inter / (areaA + areaB - inter);
}

export function personBox(lms, minVis = 0.25) {
  let pts = lms.filter((p) => visOf(p) >= minVis && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 4) pts = lms.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = x1 - x0, h = y1 - y0;

  // Torso-based center & size (shoulders + hips): immune to arm raises, leg spreads, bends & jumps (A1).
  const coreIdx = [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip];
  const coreAll = coreIdx.map((i) => lms[i]).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  const coreVis = coreAll.length ? coreAll.reduce((a, p) => a + visOf(p), 0) / coreAll.length : 0;
  const coreGood = coreAll.filter((p) => visOf(p) >= minVis);

  const keyIdx = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  const bodyVis = keyIdx.reduce((a, i) => a + visOf(lms[i]), 0) / keyIdx.length;

  let torsoCx, torsoCy, torsoW, torsoH, torsoSize;
  if (coreGood.length >= 2) {
    torsoCx = coreGood.reduce((a, p) => a + p.x, 0) / coreGood.length;
    torsoCy = coreGood.reduce((a, p) => a + p.y, 0) / coreGood.length;
    const txs = coreGood.map((p) => p.x), tys = coreGood.map((p) => p.y);
    torsoW = Math.max(...txs) - Math.min(...txs);
    torsoH = Math.max(...tys) - Math.min(...tys);
    const shPts = [LM.lShoulder, LM.rShoulder].map((i) => lms[i]).filter((p) => p && visOf(p) >= minVis && Number.isFinite(p.x));
    const hipPts = [LM.lHip, LM.rHip].map((i) => lms[i]).filter((p) => p && visOf(p) >= minVis && Number.isFinite(p.x));
    let torsoLen = 0;
    let shSpan = 0;
    if (shPts.length === 2) {
      shSpan = Math.hypot(shPts[0].x - shPts[1].x, shPts[0].y - shPts[1].y);
    }
    if (shPts.length && hipPts.length) {
      const sx = shPts.reduce((a, p) => a + p.x, 0) / shPts.length;
      const sy = shPts.reduce((a, p) => a + p.y, 0) / shPts.length;
      const hx = hipPts.reduce((a, p) => a + p.x, 0) / hipPts.length;
      const hy = hipPts.reduce((a, p) => a + p.y, 0) / hipPts.length;
      torsoLen = Math.hypot(sx - hx, sy - hy);
    }
    torsoSize = torsoLen > 0 ? Math.max(torsoLen, shSpan, 0.05) : Math.max(torsoW, torsoH, 0.05);
  } else {
    torsoCx = (x0 + x1) / 2;
    torsoCy = (y0 + y1) / 2;
    torsoW = w * 0.45;
    torsoH = h * 0.35;
    torsoSize = Math.max(0.05, Math.max(w, h) * 0.35);
  }

  return {
    x0, x1, y0, y1,
    cx: torsoCx, cy: torsoCy,
    w, h,
    size: Math.max(w, h),
    aspectRatio: h > 1e-4 ? w / h : 0.5,
    torsoCx, torsoCy, torsoW, torsoH, torsoSize,
    coreVis, bodyVis,
  };
}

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
      };
    }),
    w: world ? world.map((q) => ({ x: q.x, y: q.y, z: q.z ?? 0 })) : null,
  };
}

export const seen = (f, i, min = CONFIG.minVis) => !!(f.p[i] && f.p[i].v >= min && f.p[i].in);

export function sidePt(f, j) {
  const l = f.p[SIDES.l[j]], r = f.p[SIDES.r[j]];
  const wl = l.v * l.v + 1e-6, wr = r.v * r.v + 1e-6;
  return { x: (l.x * wl + r.x * wr) / (wl + wr), y: (l.y * wl + r.y * wr) / (wl + wr) };
}

export function sideAvg(f, fn, joints) {
  let sum = 0, wsum = 0;
  for (const s of SIDE_LIST) {
    const v = Math.min(...joints.map((j) => f.p[s[j]].v));
    const w = v * v + 1e-6;
    sum += fn(s) * w;
    wsum += w;
  }
  return sum / wsum;
}

export const sideVis = (f, joints) =>
  Math.max(...SIDE_LIST.map((s) => Math.min(...joints.map((j) => (f.p[s[j]].in ? f.p[s[j]].v : 0)))));

export function footTarget(f, side) {
  const heelOk = seen(f, side.heel, 0.35);
  const footOk = seen(f, side.foot, 0.35);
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
      }));
      const w = world
        ? world.map((q, i) => ({ x: f3[i][0](q.x, t), y: f3[i][1](q.y, t), z: f3[i][2](q.z ?? 0, t) }))
        : null;
      return { lm: out, world: w };
    },
  };
}

export function personBox(lms, minVis = 0.3) {
  let pts = lms.filter((p) => visOf(p) >= minVis && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 4) pts = lms.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const core = [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip].map((i) => lms[i]);
  const coreVis = core.reduce((a, p) => a + visOf(p), 0) / core.length;
  const good = coreVis >= 0.5;
  const cx = good ? core.reduce((a, p) => a + p.x, 0) / core.length : (x0 + x1) / 2;
  const cy = good ? core.reduce((a, p) => a + p.y, 0) / core.length : (y0 + y1) / 2;
  const w = x1 - x0, h = y1 - y0;
  return { x0, x1, y0, y1, cx, cy, w, h, size: Math.max(w, h), aspectRatio: h > 1e-4 ? w / h : 0.5, coreVis };
}

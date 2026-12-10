import { THRESHOLDS as T, CONFIG } from './config.mjs';
import {
  LM, SIDES, SIDE_LIST, angle, bodyAxes3, clamp, coronalPoints, dist, dist3, distToSegment, distToSegment3,
  estimateYawDeg, footTarget, footTarget3, incline, makeFrame, mid, mid3, seen, sideAvg, sidePt, torsoLean3,
} from './geometry.mjs';
import { createBaseline, footAir, footAnkleLift, footDrift, sampleStanding } from './calibration.mjs';

const no = (hint, extra = {}) => ({
  ok: false, valid: false, hint, ch: [], ready: false, holding: false, knownBad: false, ...extra,
});

function centers(f) {
  return {
    sh: sidePt(f, 'shoulder'),
    hip: sidePt(f, 'hip'),
    knee: sidePt(f, 'knee'),
    ankle: sidePt(f, 'ankle'),
  };
}

// Separate strict calibration framing (ready/recal: minVis=0.50, both sides as needed)
// from lenient in-play framing (play: minVisPlay=0.32, at least one side visible) (A5).
function standingFraming(f, { both = false, arms = false, elbows = false, strict = true } = {}) {
  const min = strict ? CONFIG.minVis : (CONFIG.minVisPlay ?? 0.32);
  const elMin = strict ? 0.45 : Math.min(0.30, min);
  const armMin = strict ? 0.35 : Math.min(0.28, min);
  const reqBoth = strict && both;
  const ok = (l, r, m = min) => (reqBoth ? seen(f, l, m) && seen(f, r, m) : seen(f, l, m) || seen(f, r, m));
  const missing = [];
  if (!seen(f, LM.nose, min) && !ok(LM.lShoulder, LM.rShoulder)) missing.push('頭');
  if (!ok(LM.lShoulder, LM.rShoulder)) missing.push('膊頭');
  if (elbows && !(strict ? (seen(f, LM.lElbow, elMin) && seen(f, LM.rElbow, elMin)) : (seen(f, LM.lElbow, elMin) || seen(f, LM.rElbow, elMin)))) {
    missing.push('手踭');
  }
  if (arms && !(strict ? (f.p[LM.lWrist].v >= armMin && f.p[LM.rWrist].v >= armMin) : (f.p[LM.lWrist].v >= armMin || f.p[LM.rWrist].v >= armMin))) {
    missing.push('雙手');
  }
  if (!ok(LM.lHip, LM.rHip)) missing.push('髖部');
  if (!ok(LM.lKnee, LM.rKnee)) missing.push('膝頭');
  if (!ok(LM.lAnkle, LM.rAnkle)) missing.push('腳踝');
  if (!missing.length) return null;
  let hint;
  if (missing.length >= 4) hint = '睇唔到你，請企入鏡頭範圍';
  else if (missing.includes('腳踝') || missing.includes('膝頭')) hint = `請行後少少，等全身入鏡（睇唔到${missing.join('、')}）`;
  else if (missing.includes('頭')) hint = '睇唔到頭，請行後少少';
  else hint = `睇唔到${missing.join('、')}，請調整站位`;
  return { hint, missing };
}

function standingSize(f) {
  const h = sidePt(f, 'ankle').y - Math.min(f.p[LM.nose].y, sidePt(f, 'shoulder').y);
  if (h > 0.97) return '太近，請行後少少';
  if (h < 0.28) return '太遠，請行近少少';
  return null;
}

const kneeAngle2 = (f) => sideAvg(f, (s) => angle(f.p[s.hip], f.p[s.knee], f.p[s.ankle]), ['hip', 'knee', 'ankle']);
const kneeAngle3 = (f) => (f.w ? sideAvg(f, (s) => angle(f.w[s.hip], f.w[s.knee], f.w[s.ankle]), ['hip', 'knee', 'ankle']) : null);
const sideKnee2 = (f, s) => angle(f.p[s.hip], f.p[s.knee], f.p[s.ankle]);
const sideKnee3 = (f, s) => (f.w ? angle(f.w[s.hip], f.w[s.knee], f.w[s.ankle]) : null);
const elbowAngle2 = (f, s) => angle(f.p[s.shoulder], f.p[s.elbow], f.p[s.wrist]);
const elbowAngle3 = (f, s) => (f.w ? angle(f.w[s.shoulder], f.w[s.elbow], f.w[s.wrist]) : null);
const leanAngle = (c) => 90 - incline(c.hip, c.sh);
const upright = (c, maxLean = 25) => c.sh.y < c.hip.y && c.hip.y < c.ankle.y && leanAngle(c) <= maxLean;
const legVisOk = (f, s, min = 0.40) => seen(f, s.hip, min) && seen(f, s.knee, min) && seen(f, s.ankle, min);
const observed = (f, idx, min = CONFIG.minVisPlay ?? 0.32) => seen(f, idx, min) && !f.p[idx]?.imputed;

function frontFactor(f, c) {
  const torso = Math.hypot(c.sh.x - c.hip.x, c.sh.y - c.hip.y) || 1e-6;
  return clamp((Math.abs(f.p[LM.lShoulder].x - f.p[LM.rShoulder].x) / torso - 0.25) / 0.25, 0, 1);
}

function yawBlend3(f, yaw) {
  return f.w ? clamp((yaw - 12) / 26, 0, 1) : 0;
}

function effectiveSideKnee(f, c, s, offset = 12) {
  const k2 = sideKnee2(f, s);
  const k3 = sideKnee3(f, s);
  const front = frontFactor(f, c);
  if (k3 == null) return k2;
  const kFront = Math.max(0, k3 - offset);
  return front * kFront + (1 - front) * k2;
}

function getTorsoRef(f, base, c) {
  const t2 = base.torso || Math.hypot(c.sh.x - c.hip.x, c.sh.y - c.hip.y) || 0.2;
  const t3 = base.torso3 || (f.w ? dist3(mid3(f.w[LM.lShoulder], f.w[LM.rShoulder]), mid3(f.w[LM.lHip], f.w[LM.rHip])) : null);
  return { t2, t3 };
}

function getLeg3Ref(f, base) {
  if (!f.w) return null;
  if (base.leg3) return base.leg3;
  const hip = mid3(f.w[LM.lHip], f.w[LM.rHip]);
  const ank = mid3(f.w[LM.lAnkle], f.w[LM.rAnkle]);
  const l = Math.abs(ank.y - hip.y);
  return l > 0.15 ? l : null;
}

function estimateFootAir(lf, base, sideIdx) {
  const a = footAir(lf, base, sideIdx);
  if (a !== null) return a;
  const s = SIDE_LIST[sideIdx], opp = SIDE_LIST[1 - sideIdx];
  const leg = base.leg || Math.max(0.15, Math.abs(lf.p[opp.ankle].y - lf.p[opp.hip].y));
  return (lf.p[opp.ankle].y - lf.p[s.ankle].y) / leg;
}

export const EXERCISES = {
  squat: {
    id: 'squat', name: '深蹲', en: 'Squat', category: 'lower',
    kind: 'reps', strategy: 'single', unit: '下', channels: 1,
    view: '正面、斜面或側面企立',
    readyText: '企直，雙腳貼地、全身入鏡',
    setup: '面向鏡頭或微側身企直，由頭到腳都要入鏡。',
    rule: '雙腳保持貼地，屈膝蹲低到大腿接近水平，再完全企直先計一下。',
    shallow: '屈膝蹲低少少',
    guideSteps: ['雙腳約膊闊貼地企直', '屈膝向後坐低，上身保持挺直', '完全企直返原位計一下'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.squat[level], g = T.squat;
      const miss = standingFraming(f, { strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f);
      const yaw = estimateYawDeg(f, base);
      const k2 = kneeAngle2(f), k3 = kneeAngle3(f);
      const front = frontFactor(f, c);
      const kStraight = k3 != null && front > 0.3 ? Math.min(k2, k3 + 10) : k2;
      const straight = kStraight >= g.straightKnee && upright(c, 25);

      const lifts = [0, 1].map((j) => footAnkleLift(lf, base, j, CONFIG.minVisPlay ?? 0.32));
      const rawLifts = [0, 1].map((j) => {
        if (lifts[j] !== null) return lifts[j];
        const s = SIDE_LIST[j];
        const ref = base.feet?.[j]?.ankle;
        const pt = lf.p[s.ankle];
        if (!ref || !base.leg || !pt || pt.imputed || !pt.in || pt.v < 0.08) return null;
        return Math.max(0, (ref.y - pt.y) / base.leg);
      });
      const lifted = rawLifts.some((v) => v !== null && v > g.maxFootLift);
      base.footLiftFrames = lifted ? (base.footLiftFrames ?? 0) + 1 : 0;
      if (lifted) {
        const msg = '雙腳貼地，企直再試一次';
        return {
          ok: true, valid: true, ch: [{ p: 0, rest: false }], ready: false,
          hint: msg, tip: msg,
          cancelRep: base.footLiftFrames >= g.footLiftFrames ? msg : null,
          dbg: { '左腳離地%': (rawLifts[0] ?? 0) * 100, '右腳離地%': (rawLifts[1] ?? 0) * 100, 轉身: yaw },
        };
      }

      const anyFootMissing = base.leg != null && (lifts[0] === null || lifts[1] === null);
      if (straight && !anyFootMissing) sampleStanding(f, base, { slow: base.samples.length >= 25 });
      const drop = base.leg ? (c.hip.y - base.hipY) / base.leg : 0;
      const sSide = Math.max(0, 170 - k2) / (170 - th.knee);
      const sFront = k3 == null ? sSide : Math.max(0, 165 - k3) / (165 - (th.knee + g.knee3Offset));
      const sKnee = front * sFront + (1 - front) * sSide;
      const sDrop = Math.max(0, drop) / th.hipDrop;
      let p = Math.min(sDrop, sKnee / g.kneeLeniency);
      let rest = kStraight >= g.restKnee && drop <= Math.min(g.restDrop, Math.max(0.06, 0.70 * th.hipDrop)) && upright(c, 32);

      // Single/both foot occlusion: freeze rep progress in counter up to lostSeconds (0.70s) without cancelling or completing.
      if (anyFootMissing) {
        if (p >= 0.85) p = 0.82;
        rest = false;
      }

      const ln = leanAngle(c);
      const fault = !anyFootMissing && !rest && ln > g.leanMax ? '唔好彎腰，要屈膝蹲低、挺直上身' : null;
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch: [{ p, rest }],
        occluded: anyFootMissing,
        occludedHint: anyFootMissing ? '睇唔清雙腳，請確保雙腳入鏡並貼地' : null,
        ready: straight && !sizeMsg && !anyFootMissing,
        hint: sizeMsg || (anyFootMissing ? '睇唔清雙腳，請確保雙腳入鏡' : (straight ? null : '請企直')),
        tip: null,
        fault,
        cancelRep: null,
        effort: Math.max(sDrop, sKnee),
        dbg: { 膝角2D: k2, 膝角3D: k3 ?? 0, '髖降%': drop * 100, 前傾: ln, 轉身: yaw },
      };
    },
  },

  jack: {
    id: 'jack', name: '開合跳', en: 'Jumping Jack', category: 'cardio',
    kind: 'reps', strategy: 'single', unit: '下', channels: 1,
    view: '正面企立，頭頂留空位',
    readyText: '企直，雙手垂低、雙腳合埋',
    setup: '面向鏡頭企直，預留頭頂舉手空間。',
    rule: '雙手一齊舉高過頭、雙腳一齊打開，再手放低、雙腳合返埋先計一下。',
    shallow: '雙手一齊舉高，雙腳一齊打開',
    guideSteps: ['雙手垂低、雙腳合埋企直', '跳起同時雙手舉過頭、雙腳打開', '跳返雙腳合埋、手放低計一下'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.jack[level], g = T.jack;
      const miss = standingFraming(f, { both: true, arms: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const C = coronalPoints(f);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);

      const armL2 = angle(P[LM.lHip], P[LM.lShoulder], P[LM.lWrist]);
      const armR2 = angle(P[LM.rHip], P[LM.rShoulder], P[LM.rWrist]);
      const leg2 = angle(P[LM.lAnkle], c.hip, P[LM.rAnkle]);

      let armL = armL2, armR = armR2, leg = leg2;
      if (C && w3 > 0) {
        const cHip = { x: (C[LM.lHip].x + C[LM.rHip].x) / 2, y: (C[LM.lHip].y + C[LM.rHip].y) / 2, z: 0 };
        const armLC = angle(C[LM.lHip], C[LM.lShoulder], C[LM.lWrist]);
        const armRC = angle(C[LM.rHip], C[LM.rShoulder], C[LM.rWrist]);
        const legC = angle(C[LM.lAnkle], cHip, C[LM.rAnkle]);
        armL = (1 - w3) * armL2 + w3 * armLC;
        armR = (1 - w3) * armR2 + w3 * armRC;
        leg = (1 - w3) * leg2 + w3 * legC;
      }
      const minV = CONFIG.minVisPlay ?? 0.32;
      const armMin = Math.min(0.28, minV);
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const lWrObs = observed(f, LM.lWrist, armMin), rWrObs = observed(f, LM.rWrist, armMin);
      const anyOccluded = !lAnkObs || !rAnkObs || !lWrObs || !rWrObs;

      const armAvg = (armL + armR) / 2;
      const armMinAng = Math.min(armL, armR);
      const rest = armL <= g.restArm && armR <= g.restArm && leg <= g.restLeg;
      const stand = rest && upright(c, 25) && kneeAngle2(f) >= 156;
      if (stand && !anyOccluded) {
        sampleStanding(f, base, { slow: base.samples.length >= 25 });
        const cHipX = C ? (C[LM.lHip].x + C[LM.rHip].x) / 2 : null;
        if (f.w && !base.leg3) {
          const l3 = Math.abs(mid3(f.w[LM.lAnkle], f.w[LM.rAnkle]).y - mid3(f.w[LM.lHip], f.w[LM.rHip]).y);
          if (l3 > 0.15) base.leg3 = l3;
        }
        base.jackRest = {
          l: lf.p[LM.lAnkle].x, r: lf.p[LM.rAnkle].x,
          yL: lf.p[LM.lAnkle].y, yR: lf.p[LM.rAnkle].y,
          cL: C ? C[LM.lAnkle].x : null, cR: C ? C[LM.rAnkle].x : null, cHipX,
          hipY: c.hip.y, hipX: c.hip.x, hopped: false,
        };
      }

      if (!rest && base.jackRest && base.leg && lAnkObs && rAnkObs) {
        const liftL = (base.jackRest.yL - lf.p[LM.lAnkle].y) / base.leg;
        const liftR = (base.jackRest.yR - lf.p[LM.rAnkle].y) / base.leg;
        const hipUp = (base.jackRest.hipY - c.hip.y) / base.leg;
        if ((liftL >= 0.022 && liftR >= 0.022) || (Math.max(liftL, liftR) >= 0.032 && hipUp >= 0.020)) {
          base.jackRest.hopped = true;
        }
      }

      const saAvg = (armAvg - g.armZero) / (th.arm - g.armZero);
      const saMin = (armMinAng - g.armZero) / (th.armMin - g.armZero);
      const sa = Math.min(saAvg, saMin);
      const sl = (leg - g.legZero) / (th.leg - g.legZero);
      const wm = th.wristMargin ?? 0.12;
      const wristsHigh = P[LM.lWrist].y <= P[LM.lShoulder].y + wm * (base.torso || 0.25)
        && P[LM.rWrist].y <= P[LM.rShoulder].y + wm * (base.torso || 0.25);

      let fault = null;
      if (!rest && Math.abs(armL - armR) > 52 && Math.max(armL, armR) > 85 && sl >= 0.5) {
        fault = '雙手要一齊舉高，唔好只舉一邊';
      }
      if (!rest && base.jackRest && base.leg && armAvg >= 78 && sl >= 0.85) {
        let outL, outR;
        if (C && w3 > 0.3 && base.jackRest.cL != null && base.leg3) {
          const signL = base.jackRest.cL >= base.jackRest.cHipX ? 1 : -1;
          outL = ((C[LM.lAnkle].x - base.jackRest.cL) * signL) / base.leg3;
          outR = ((C[LM.rAnkle].x - base.jackRest.cR) * (-signL)) / base.leg3;
        } else {
          const refL = base.jackRest.l, refR = base.jackRest.r;
          const signL = refL >= base.jackRest.hipX ? 1 : -1;
          outL = ((lf.p[LM.lAnkle].x - refL) * signL) / base.leg;
          outR = ((lf.p[LM.rAnkle].x - refR) * (-signL)) / base.leg;
        }
        if (Math.max(outL, outR) >= g.minAnkleOut && Math.min(outL, outR) < g.minAnkleOut * 0.25) {
          fault = '雙腳要一齊向兩邊打開，唔好單邊踏步';
        }
      }

      let p = Math.max(0, Math.min(sa, sl));
      if (yaw > 70) p = 0;
      if (p >= 1 && !wristsHigh) p = 0.92;
      if (p >= 1 && base.jackRest && !base.jackRest.hopped) {
        p = 0.82;
        if (!fault) fault = '要雙腳一齊跳離地面，唔好貼地滑開';
      }
      let tip = tooTurned ? '請面向鏡頭，方便辨認開合動作' : null;
      if (!tip && sa >= 1 && sl < 0.6) tip = '雙腳要一齊打開';
      else if (!tip && sl >= 1 && sa < 0.6) tip = '雙手要一齊舉高過頭';
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch: [{ p, rest }],
        occluded: anyOccluded,
        occludedHint: anyOccluded ? '睇唔清雙手或雙腳，請確保全身入鏡' : null,
        ready: stand && !sizeMsg && !tooTurned && !anyOccluded,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (stand ? null : '請企直，雙手垂低、雙腳合埋')),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        fault: anyOccluded ? null : fault, tip,
        effort: Math.max(0, Math.max(sa, sl)),
        dbg: { 左臂角: armL, 右臂角: armR, 兩腿角: leg, 轉身: yaw },
      };
    },
  },

  knees: {
    id: 'knees', name: '站立提腿', en: 'High Knees', category: 'cardio',
    kind: 'reps', strategy: 'independent', unit: '下', channels: 2,
    view: '正面企立',
    readyText: '企直，雙腳貼地、全身入鏡',
    setup: '面向鏡頭企直，由頭到腳都要入鏡。',
    rule: '單腳提起膝頭到接近髖部高度，上身保持企直，落返地先計一下。',
    shallow: '膝頭提高少少，上身保持企直',
    guideSteps: ['雙腳貼地企直面向鏡頭', '單腳提起膝頭到接近髖高，另一隻腳踩穩', '放低隻腳落地，輪流交替提腿'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.knees[level], g = T.knees;
      const miss = standingFraming(f, { both: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const tooTurned = yaw > 66;
      const ext = [P[LM.lKnee].y - P[LM.lHip].y, P[LM.rKnee].y - P[LM.rHip].y];
      const kL2 = sideKnee2(f, SIDES.l), kR2 = sideKnee2(f, SIDES.r);
      const kL = sideKnee3(f, SIDES.l) ?? effectiveSideKnee(f, c, SIDES.l, 0);
      const kR = sideKnee3(f, SIDES.r) ?? effectiveSideKnee(f, c, SIDES.r, 0);
      const k2 = (kL2 + kR2) / 2;
      const ln = f.w ? Math.max(leanAngle(c), torsoLean3(f) ?? 0) : leanAngle(c);
      const maxExt = Math.max(ext[0], ext[1], 0.02);
      const legEst = Math.max(base.leg ?? 0, Math.abs(c.ankle.y - c.hip.y), 0.15);
      const levelFeet = Math.abs(P[LM.lAnkle].y - P[LM.rAnkle].y) / legEst < 0.08 && Math.abs(ext[0] - ext[1]) / maxExt < 0.25;
      const minV = CONFIG.minVisPlay ?? 0.32;
      const anyFootOccluded = !observed(lf, LM.lAnkle, minV) || !observed(lf, LM.rAnkle, minV)
        || !observed(f, LM.lKnee, minV) || !observed(f, LM.rKnee, minV);
      const straight = k2 >= 160 && upright(c, 22) && levelFeet;
      if (straight && !anyFootOccluded) sampleStanding(f, base, { slow: base.samples.length >= 25 });

      const lifts = [0, 1].map((i) => {
        const ref = Math.max(base.thigh?.[i] ?? 0, 0.6 * maxExt, 0.02);
        return 1 - ext[i] / ref;
      });
      const airs = [0, 1].map((i) => estimateFootAir(lf, base, i));
      const bothAirMin = Math.max(th.air, 0.045);
      const bothUp = airs[0] >= bothAirMin && airs[1] >= bothAirMin;

      let fault = null;
      if (bothUp) fault = '唔好雙腳一齊跳，要單腳輪流提腿';
      else if (ln > th.leanMax) fault = '上身保持企直，唔好彎腰迎膝';

      const ch = [0, 1].map((i) => {
        const kneeAng = i === 0 ? kL : kR;
        const oppAir = airs[1 - i];
        const liftScore = Math.max(0, lifts[i]) / th.lift;
        const airScore = base.feet?.[i] ? Math.max(0, airs[i]) / th.air : (airs[i] >= th.air ? 1 : Math.max(0, airs[i]) / th.air);
        let p = Math.min(liftScore, airScore);
        if (f.w && kneeAng > g.maxKneeFlex && p >= 0.85) p = 0.80;
        if (oppAir > g.maxSupportAir && p >= 0.85) p = 0.75;
        if (bothUp) p = 0;
        const rest = lifts[i] <= g.restLift && airs[i] <= g.restAir;
        return { p, rest };
      });
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch,
        occluded: anyFootOccluded,
        occludedHint: anyFootOccluded ? '睇唔清雙腳，請確保雙腳入鏡' : null,
        ready: straight && !sizeMsg && !anyFootOccluded,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (straight ? null : '請企直')),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: tooTurned ? '請面向鏡頭，兩邊提腿會更準確' : null,
        fault: anyFootOccluded ? null : fault,
        cancelRep: !anyFootOccluded && bothUp ? fault : null,
        dbg: { '左膝%': lifts[0] * 100, '右膝%': lifts[1] * 100, '左離地%': airs[0] * 100, '右離地%': airs[1] * 100, 前傾: ln, 轉身: yaw },
      };
    },
  },

  cross_crunch: {
    id: 'cross_crunch', name: '企立交錯碰膝', en: 'Standing Cross Crunch', category: 'coord',
    kind: 'reps', strategy: 'alternating', unit: '下', channels: 2,
    view: '正面企立',
    readyText: '企直，雙手輕放頭側',
    setup: '面向鏡頭企直，雙手輕放耳邊或頭側，全身入鏡。',
    rule: '提起膝頭，用對邊手踭轉身靠近膝頭，再企直放低腳、左右交替。',
    shallow: '提起膝頭，用對邊手踭靠近',
    guideSteps: ['雙手輕放頭側、企直準備', '右膝抬高，同時左踭轉身靠近右膝', '企直放低腳後換另一邊'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.cross_crunch[level], g = T.cross_crunch;
      const miss = standingFraming(f, { both: true, elbows: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const C = coronalPoints(f);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);
      const { t2, t3 } = getTorsoRef(f, base, c);
      const k2 = kneeAngle2(f);
      const minV = CONFIG.minVisPlay ?? 0.32;
      const elMin = Math.min(0.30, minV);
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const elbowsApart2 = Math.abs(P[LM.lElbow].x - P[LM.rElbow].x) >= 0.55 * t2;
      const elbowsApart3 = f.w && t3 ? dist3(f.w[LM.lElbow], f.w[LM.rElbow]) >= 0.55 * t3 : false;
      const elbowsApart = elbowsApart2 || elbowsApart3;
      const elbowsUp = P[LM.lElbow].y < c.hip.y && P[LM.rElbow].y < c.hip.y;
      const allKeyObs = lAnkObs && rAnkObs && observed(f, LM.lElbow, elMin) && observed(f, LM.rElbow, elMin);
      const straight = k2 >= 158 && upright(c, 22) && elbowsApart && elbowsUp;
      if (straight && allKeyObs) {
        sampleStanding(f, base, { slow: base.samples.length >= 25 });
        if (C) {
          base.elbowC ??= [null, null];
          const a = base.samples.length >= 25 ? 0.06 : 0.22;
          base.elbowC[0] = base.elbowC[0] == null ? C[LM.lElbow].x : base.elbowC[0] + a * (C[LM.lElbow].x - base.elbowC[0]);
          base.elbowC[1] = base.elbowC[1] == null ? C[LM.rElbow].x : base.elbowC[1] + a * (C[LM.rElbow].x - base.elbowC[1]);
        }
      }

      const ext = [P[LM.lKnee].y - P[LM.lHip].y, P[LM.rKnee].y - P[LM.rHip].y];
      const lifts = [0, 1].map((i) => {
        const ref = Math.max(base.thigh?.[i] ?? 0, 0.6 * Math.max(...ext), 0.02);
        return 1 - ext[i] / ref;
      });
      const airs = [0, 1].map((i) => estimateFootAir(lf, base, i));
      const midX = (c.sh.x + c.hip.x) / 2;
      const cMidX = C ? (C[LM.lShoulder].x + C[LM.rShoulder].x + C[LM.lHip].x + C[LM.rHip].x) / 4 : null;
      let fault = null;

      // ch[0]: left knee + right elbow; ch[1]: right knee + left elbow
      const ch = [0, 1].map((i) => {
        const kSide = SIDE_LIST[i];
        const oppSide = SIDE_LIST[1 - i];
        const eOpp = P[oppSide.elbow];
        const eSame = P[kSide.elbow];
        const kneePt = P[kSide.knee];

        const d2 = dist(eOpp, kneePt) / t2;
        const dSame2 = dist(eSame, kneePt) / t2;
        const d3 = f.w && t3 ? dist3(f.w[oppSide.elbow], f.w[kSide.knee]) / t3 : null;
        const dSame3 = f.w && t3 ? dist3(f.w[kSide.elbow], f.w[kSide.knee]) / t3 : null;

        let elbowCrossed, elbowBack, elbowShiftNorm = 0;
        if (C && t3 && w3 > 0.25) {
          // Coronal 3D coordinates are invariant to yaw (lShoulder is always > rShoulder in C)
          const ownSignC = i === 0 ? -1 : 1; // oppSide is right (-1) when i=0, left (+1) when i=1
          const oppRefC = base.elbowC?.[1 - i] ?? C[oppSide.shoulder].x;
          const shiftC = ((oppRefC - C[oppSide.elbow].x) * ownSignC) / t3;
          const fromMidC = ((C[oppSide.elbow].x - cMidX) * ownSignC) / t3;
          elbowShiftNorm = shiftC;
          elbowCrossed = shiftC >= g.elbowShiftMin && fromMidC <= g.midlineBand;
          elbowBack = fromMidC >= g.midlineBand * 1.1;
        } else {
          const ownSign = Math.sign((base.elbowX?.[1 - i] ?? P[oppSide.shoulder].x) - midX) || (i === 0 ? -1 : 1);
          const oppElbowRefX = base.elbowX?.[1 - i] ?? P[oppSide.shoulder].x;
          const towardMidShift = ((oppElbowRefX - eOpp.x) * ownSign) / t2;
          const distFromMidSigned = ((eOpp.x - midX) * ownSign) / t2;
          elbowShiftNorm = towardMidShift;
          elbowCrossed = towardMidShift >= g.elbowShiftMin && distFromMidSigned <= g.midlineBand;
          elbowBack = distFromMidSigned >= g.midlineBand * 1.15;
        }

        const sLift = Math.max(0, lifts[i]) / th.lift;
        const sD2 = clamp((1.15 - d2) / (1.15 - th.dist2), 0, 1.3);
        const sD3 = d3 == null ? sD2 : clamp((1.35 - d3) / (1.35 - th.dist3), 0, 1.3);
        const sDist = d3 != null && w3 > 0.35 ? sD3 : Math.min(sD2, sD3);
        const footOk = airs[i] >= g.minAir && airs[1 - i] <= g.maxSupportAir;

        let p = Math.min(sLift, sDist);
        if (yaw > 68) p = 0;
        if (!elbowCrossed && p >= 0.75) p = 0.72;
        if (!footOk && p >= 0.75) p = 0.70;

        const sameSideHit = d3 != null && dSame3 != null
          ? (dSame3 < d3 * 0.85 && dSame3 <= th.dist3 * 1.1)
          : (dSame2 < d2 * 0.85 && dSame2 <= th.dist2 * 1.1);
        const kneeOnlyLiftMin = Math.max(th.lift * 1.15, 0.62);
        if (lifts[i] >= Math.max(th.lift, 0.45) && sameSideHit) {
          fault = '要用對邊手踭靠近膝頭，唔好同邊相碰';
        } else if (
          lifts[i] >= kneeOnlyLiftMin
          && !elbowCrossed
          && elbowShiftNorm < g.elbowShiftMin * 0.55
          && (d3 != null ? d3 > th.dist3 * 1.15 : d2 > th.dist2 * 1.2)
        ) {
          fault = '唔好只抬膝，對邊手踭要轉身靠近';
        }

        const rest = lifts[i] <= g.restLift && airs[i] <= g.maxSupportAir && elbowBack;
        const chOcc = !lAnkObs || !rAnkObs || !observed(f, kSide.knee, minV) || !observed(f, oppSide.elbow, elMin);
        return { p, rest, occluded: chOcc };
      });

      const anyOcc = ch.some((x) => x.occluded);
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch,
        occluded: ch.every((x) => x.occluded),
        occludedHint: anyOcc ? '睇唔清雙腳或手踭，請確保全身入鏡' : null,
        ready: straight && !sizeMsg && !tooTurned && allKeyObs,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (straight ? null : '請企直，雙手輕放頭側')),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: tooTurned ? '請面向鏡頭，方便辨認左右交替' : null,
        fault: anyOcc ? null : fault,
        dbg: { '左膝%': lifts[0] * 100, '右膝%': lifts[1] * 100, 轉身: yaw },
      };
    },
  },

  squat_hold: {
    id: 'squat_hold', name: '紮馬撐住', en: 'Squat Hold', category: 'lower',
    kind: 'hold', strategy: 'hold', unit: '秒', channels: 0,
    view: '正面或微斜企立',
    readyText: '先企直校準，準備好先蹲低紮馬',
    setup: '喺空地面向鏡頭企直校準，開始後蹲低紮馬並保持唔郁。',
    rule: '雙腳貼地，膝頭屈到合格深度並保持高度先計時；企起、踮腳或移腳會停錶。',
    shallow: '蹲低少少，雙腳貼地',
    guideSteps: ['雙腳約膊闊貼地企直校準', '倒數後蹲低到大腿接近水平', '保持高度唔郁撐住計秒'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.squat_hold[level], g = T.squat_hold;
      const miss = standingFraming(f, { both: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f);
      const yaw = estimateYawDeg(f, base);
      const minV = CONFIG.minVisPlay ?? 0.32;
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const anyFootOccluded = !lAnkObs || !rAnkObs;
      const k2 = kneeAngle2(f);
      const straight = k2 >= 158 && upright(c, 22);
      if (straight && !base.frozen && !anyFootOccluded) sampleStanding(f, base, { slow: base.samples.length >= 25 });

      const lVis = legVisOk(f, SIDES.l, 0.42);
      const rVis = legVisOk(f, SIDES.r, 0.42);
      let kL = effectiveSideKnee(f, c, SIDES.l, g.knee3Offset);
      let kR = effectiveSideKnee(f, c, SIDES.r, g.knee3Offset);
      // C3: When turned sideways and far knee is degraded, let visible near leg govern knee angle
      if (lVis && !rVis) kR = kL;
      else if (rVis && !lVis) kL = kR;

      const drop = base.leg ? (c.hip.y - base.hipY) / base.leg : 0;
      const ln = leanAngle(c);
      const dL = footDrift(lf, base, 0, minV), dR = footDrift(lf, base, 1, minV);
      const footDy = Math.max(lAnkObs && dL.ok ? dL.dy : 0, rAnkObs && dR.ok ? dR.dy : 0);
      const footMovedY = footDy > g.maxFootY;
      let footMovedX = false;
      if (base.holdFeetX && base.leg) {
        const dxL = lAnkObs ? Math.abs(lf.p[LM.lAnkle].x - base.holdFeetX[0]) / base.leg : 0;
        const dxR = rAnkObs ? Math.abs(lf.p[LM.rAnkle].x - base.holdFeetX[1]) / base.leg : 0;
        footMovedX = Math.max(dxL, dxR) > g.maxFootX;
      }

      let hint = null;
      if (footMovedY) hint = '雙腳保持貼地，唔好踮腳或抬腳';
      else if (footMovedX) hint = '雙腳踩穩原位，唔好跨步移動';
      else if (ln > th.leanMax) hint = '上身挺直少少，唔好過度彎腰';
      else if (drop < th.hipDrop || kL > th.kneeMax || kR > th.kneeMax) hint = '蹲低少少，保持呢個高度';
      else if (kL < th.kneeMin || kR < th.kneeMin) hint = '蹲得太低喇，輕微升返少少撐住';
      else if (lVis && rVis && Math.abs(kL - kR) > g.maxKneeDiff) hint = '兩邊腳平均受力';

      // Never credit hold seconds while either foot is occluded (prevents hiding a lifted foot to score).
      if (!hint && anyFootOccluded) {
        const occMsg = '睇唔清雙腳，請確保雙腳入鏡並貼地';
        const sizeMsg = standingSize(f);
        return {
          ok: true, valid: true,
          ch: [],
          holding: false,
          occluded: true,
          occludedHint: occMsg,
          knownBad: false,
          ready: false,
          hint: base.frozen ? occMsg : (sizeMsg || occMsg),
          tip: base.frozen ? occMsg : null,
          dbg: { 左膝: kL, 右膝: kR, '髖降%': drop * 100, 前傾: ln, '腳移Y%': footDy * 100, 轉身: yaw },
        };
      }

      const holding = !hint && base.leg != null && !anyFootOccluded;
      if (holding && base.frozen && !base.holdFeetX && lAnkObs && rAnkObs) {
        base.holdFeetX = [lf.p[LM.lAnkle].x, lf.p[LM.rAnkle].x];
      }
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch: [],
        holding,
        occluded: false,
        knownBad: !holding,
        ready: straight && !sizeMsg && base.leg != null && !anyFootOccluded,
        hint: base.frozen ? (hint || '保持呢個高度，撐住') : (sizeMsg || (straight ? null : '請企直校準')),
        tip: base.frozen ? hint : null,
        dbg: { 左膝: kL, 右膝: kR, '髖降%': drop * 100, 前傾: ln, '腳移Y%': footDy * 100, 轉身: yaw },
      };
    },
  },

  single_leg_balance: {
    id: 'single_leg_balance', name: '金雞獨立', en: 'Single-Leg Balance', category: 'coord',
    kind: 'hold', strategy: 'hold', unit: '秒', channels: 0,
    view: '正面企立',
    readyText: '先雙腳平排企直校準',
    setup: '面向鏡頭雙腳自然平排企直校準，開始後抬起一隻腳保持平衡。',
    rule: '抬起一隻腳離地並與支撐腳分開，支撐腳踩穩伸直、上身企直先計時。',
    shallow: '抬起一隻腳少少，另一隻腳踩穩',
    guideSteps: ['雙腳自然平排企直校準', '開始後抬起一隻腳明顯離地', '兩腳分開、望前面保持平衡撐住'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.single_leg_balance[level], g = T.single_leg_balance;
      const miss = standingFraming(f, { both: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f);
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const C = coronalPoints(f);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);
      const minV = CONFIG.minVisPlay ?? 0.32;
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const anyFootOccluded = !lAnkObs || !rAnkObs;
      const kL = sideKnee2(f, SIDES.l), kR = sideKnee2(f, SIDES.r);
      const straight = kL >= 158 && kR >= 158 && upright(c, 22);
      if (straight && !base.frozen && !anyFootOccluded) {
        sampleStanding(f, base, { slow: base.samples.length >= 25 });
        const l3 = getLeg3Ref(f, base);
        if (l3) base.leg3 = l3;
      }

      const ln = leanAngle(c);
      if (anyFootOccluded) {
        const badVis = yaw > 68 ? '請面向鏡頭，等鏡頭睇清兩隻腳' : (ln > th.leanMax ? '上身保持企直，望前面平衡' : null);
        const occMsg = '睇唔清雙腳，請確保雙腳入鏡';
        const sizeMsg = standingSize(f);
        return {
          ok: true, valid: true,
          ch: [],
          holding: false,
          occluded: !badVis,
          occludedHint: !badVis ? occMsg : null,
          knownBad: !!badVis,
          ready: false,
          hint: base.frozen ? (badVis || occMsg) : (sizeMsg || occMsg),
          turnHint: tooTurned ? '請面向鏡頭' : null,
          tip: base.frozen ? (badVis || occMsg) : null,
          dbg: { '左離地%': 0, '右離地%': 0, 前傾: ln, 支撐側: base.balanceSupport ?? -1, 轉身: yaw },
        };
      }

      const airL = estimateFootAir(lf, base, 0);
      const airR = estimateFootAir(lf, base, 1);
      const lUp = airL >= th.air;
      const rUp = airR >= th.air;
      const leg = base.leg || 0.4;
      const leg3 = getLeg3Ref(f, base);

      let hint = null;
      if (yaw > 68) {
        hint = '請面向鏡頭，等鏡頭睇清兩隻腳';
      } else if (!lUp && !rUp) {
        hint = '抬起一隻腳少少，另一隻腳踩穩';
      } else if (lUp && rUp) {
        hint = '保持一隻腳踩穩地面，唔好雙腳離地';
      } else {
        const swingIdx = lUp ? 0 : 1;
        const supIdx = 1 - swingIdx;
        if (base.balanceSupport != null && base.balanceSupport !== supIdx) {
          hint = '唔好換腳，單腳撐住';
        } else {
          const supSide = SIDE_LIST[supIdx];
          const swingSide = SIDE_LIST[swingIdx];
          const supDrift = footDrift(lf, base, supIdx);
          const supAnchorX = base.balanceSupportX ?? lf.p[supSide.ankle].x;
          const supDx = Math.abs(lf.p[supSide.ankle].x - supAnchorX) / leg;
          const supKnee2 = supIdx === 0 ? kL : kR;
          const supKnee3 = sideKnee3(f, supSide);
          const supKnee = supKnee3 != null ? Math.max(supKnee2, supKnee3) : supKnee2;
          const supFootPt = footTarget(f, supSide);
          const swingFootPt = footTarget(f, swingSide);
          const hipShift2 = Math.abs(c.hip.x - supFootPt.x) / leg;
          const hipShift3 = C && leg3 ? Math.abs(((C[LM.lHip].x + C[LM.rHip].x) / 2) - C[supSide.ankle].x) / leg3 : null;
          const hipShift = hipShift3 != null && w3 > 0 ? (1 - w3) * hipShift2 + w3 * hipShift3 : hipShift2;

          const sep2 = distToSegment(swingFootPt, f.p[supSide.knee], f.p[supSide.ankle]) / leg;
          const swingF3 = footTarget3(f, swingSide);
          const sep3 = f.w && swingF3 && leg3
            ? distToSegment3(swingF3, f.w[supSide.knee], f.w[supSide.ankle]) / leg3
            : null;
          const sep = sep3 != null && w3 > 0.2 ? sep3 : (sep3 != null ? Math.max(sep2, sep3) : sep2);

          if (supDrift.ok && (supDx > g.maxSupportX || supDrift.dy > g.maxSupportY)) {
            hint = '支撐腳踩穩原位，唔好跳步';
          } else if (supKnee < th.supportKnee) {
            hint = '支撐腳保持伸直';
          } else if (ln > th.leanMax) {
            hint = '上身保持企直，望前面平衡';
          } else if (hipShift > g.maxHipShift) {
            hint = '重心放穩喺支撐腳上';
          } else if (sep < g.minSep) {
            hint = '兩隻腳分開，唔好靠喺小腿借力';
          } else if (base.frozen && base.balanceSupport == null) {
            base.balanceSupport = supIdx;
            base.balanceSupportX = lf.p[supSide.ankle].x;
          }
        }
      }

      const holding = !hint && base.leg != null;
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch: [],
        holding,
        knownBad: !holding,
        ready: straight && !sizeMsg && base.leg != null && !tooTurned,
        hint: base.frozen ? (hint || (tooTurned ? '請面向鏡頭' : '兩隻腳分開，望前面保持平衡')) : (sizeMsg || (tooTurned ? '請面向鏡頭' : (straight ? null : '請雙腳平排企直校準'))),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: base.frozen ? (hint || (tooTurned ? '請面向鏡頭，等鏡頭睇清兩隻腳' : null)) : null,
        dbg: { '左離地%': airL * 100, '右離地%': airR * 100, 前傾: ln, 支撐側: base.balanceSupport ?? -1, 轉身: yaw },
      };
    },
  },

  windmill: {
    id: 'windmill', name: '企立風車觸腳', en: 'Standing Windmill', category: 'coord',
    kind: 'reps', strategy: 'alternating', unit: '下', channels: 2,
    view: '正面企立，雙腳闊站',
    readyText: '雙腳張開闊過膊頭，雙手打開企直',
    setup: '面向鏡頭，雙腳張開約 1.3–1.7 倍膊闊、雙臂打開企直。',
    rule: '伸手向對邊腳觸碰，雙膝保持伸直，再完全企直打開雙手、左右交替。',
    shallow: '伸手向對邊腳，再完全企直',
    guideSteps: ['雙腳闊過膊頭、雙手向兩側打開', '彎腰轉體，右手伸向左手對邊腳尖', '企直返開手姿勢，換左手碰右腳'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.windmill[level], g = T.windmill;
      const miss = standingFraming(f, { both: true, arms: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const C = coronalPoints(f);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);
      const { t2, t3 } = getTorsoRef(f, base, c);
      const kL = sideKnee3(f, SIDES.l) ?? sideKnee2(f, SIDES.l);
      const kR = sideKnee3(f, SIDES.r) ?? sideKnee2(f, SIDES.r);
      const minKnee = Math.min(kL, kR);
      const ln2 = leanAngle(c);
      const ln3 = torsoLean3(f);
      const ln = ln3 != null ? Math.max(ln2, ln3) : ln2;
      const shW = Math.abs(P[LM.lShoulder].x - P[LM.rShoulder].x) || 0.14;
      const stanceW = Math.abs(P[LM.lAnkle].x - P[LM.rAnkle].x);
      const wideStance2 = stanceW >= shW * 1.15;
      const wideStance3 = f.w ? dist3(f.w[LM.lAnkle], f.w[LM.rAnkle]) >= dist3(f.w[LM.lShoulder], f.w[LM.rShoulder]) * 1.15 : false;
      const wideStance = f.w && w3 > 0.2 ? wideStance3 : (wideStance2 || wideStance3);

      const wristsAboveHip = P[LM.lWrist].y <= c.hip.y + 0.08 * t2 && P[LM.rWrist].y <= c.hip.y + 0.08 * t2;
      const midX = c.hip.x;
      const lSign = Math.sign(P[LM.lShoulder].x - P[LM.rShoulder].x) || 1;
      const cMidX = C ? (C[LM.lHip].x + C[LM.rHip].x) / 2 : null;
      const wristsOwnSide = C && w3 > 0.2
        ? (C[LM.lWrist].x - cMidX) > 0 && (C[LM.rWrist].x - cMidX) < 0
        : ((P[LM.lWrist].x - midX) * lSign > 0 && (P[LM.rWrist].x - midX) * (-lSign) > 0);
      const minV = CONFIG.minVisPlay ?? 0.32;
      const armMin = Math.min(0.28, minV);
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const allKeyObs = lAnkObs && rAnkObs && observed(f, LM.lWrist, armMin) && observed(f, LM.rWrist, armMin);
      const straight = ln <= g.restLean && minKnee >= g.restKnee && wideStance && wristsAboveHip && wristsOwnSide;
      if (straight && allKeyObs) sampleStanding(f, base, { slow: base.samples.length >= 25 });

      const feetOk = estimateFootAir(lf, base, 0) <= g.maxFootAir && estimateFootAir(lf, base, 1) <= g.maxFootAir;
      let fault = null;
      if (!straight && minKnee < th.minKnee && ln >= th.lean * 0.7) {
        fault = '雙腳保持伸直，唔好用深蹲代替轉體';
      }

      // ch[0]: left wrist to right foot; ch[1]: right wrist to left foot
      const ch = [0, 1].map((i) => {
        const armSide = SIDE_LIST[i];
        const oppSide = SIDE_LIST[1 - i];
        const wrist = P[armSide.wrist];
        const oppFoot = footTarget(f, oppSide);
        const sameFoot = footTarget(f, armSide);

        const d2 = dist(wrist, oppFoot) / t2;
        const dSame2 = dist(wrist, sameFoot) / t2;
        const w3Pt = f.w?.[armSide.wrist], oppF3 = footTarget3(f, oppSide), sameF3 = footTarget3(f, armSide);
        const d3 = w3Pt && oppF3 && t3 ? dist3(w3Pt, oppF3) / t3 : null;
        const dSame3 = w3Pt && sameF3 && t3 ? dist3(w3Pt, sameF3) / t3 : null;

        let crossed;
        if (C && w3 > 0.2) {
          const oppSignC = i === 0 ? -1 : 1; // right foot is -x, left foot is +x in coronal C
          crossed = (C[armSide.wrist].x - cMidX) * oppSignC > 0;
        } else {
          const oppSign = Math.sign(oppFoot.x - midX) || (i === 0 ? -lSign : lSign);
          crossed = (wrist.x - midX) * oppSign > 0;
        }
        const belowKnee = wrist.y >= P[oppSide.knee].y - 0.05 * (base.leg || 0.35);

        const sLean = ln / th.lean;
        const sD2 = clamp((1.5 - d2) / (1.5 - th.dist2), 0, 1.3);
        const sD3 = d3 == null ? sD2 : clamp((1.7 - d3) / (1.7 - th.dist3), 0, 1.3);
        const sDist = d3 != null && w3 > 0.3 ? sD3 : Math.min(sD2, sD3);
        let p = Math.min(sLean, sDist);
        if (yaw > 68) p = 0;
        if ((!crossed || !belowKnee || !feetOk || minKnee < th.minKnee) && p >= 0.78) p = 0.75;

        const sameSideHit = d3 != null && dSame3 != null
          ? (dSame3 < d3 * 0.8 && dSame3 <= th.dist3 * 1.15)
          : (dSame2 < d2 * 0.8 && dSame2 <= th.dist2 * 1.15);
        if (ln >= th.lean * 0.85 && sameSideHit) {
          fault = '要用對邊手碰對邊腳，唔好同邊碰腳';
        }

        const rest = ln <= g.restLean && minKnee >= g.restKnee && wristsAboveHip && wristsOwnSide;
        const chOcc = !lAnkObs || !rAnkObs || !observed(f, armSide.wrist, armMin);
        return { p, rest, occluded: chOcc };
      });

      const anyOcc = ch.some((x) => x.occluded);
      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch,
        occluded: ch.every((x) => x.occluded),
        occludedHint: anyOcc ? '睇唔清雙腳或手腕，請確保全身入鏡' : null,
        ready: straight && !sizeMsg && !tooTurned && allKeyObs,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (!wideStance ? '雙腳再張開少少（闊過膊頭）' : (straight ? null : '企直打開雙手'))),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: tooTurned ? '請面向鏡頭，雙腳闊站更準確' : null,
        fault: anyOcc ? null : fault,
        dbg: { 前傾: ln, 最低膝角: minKnee, 站距比: stanceW / shW, 轉身: yaw },
      };
    },
  },

  side_lunge: {
    id: 'side_lunge', name: '側弓步', en: 'Side Lunge', category: 'lower',
    kind: 'reps', strategy: 'alternating', unit: '下', channels: 2,
    view: '正面企立，雙腳闊站',
    readyText: '雙腳闊站（約 1.5–2 倍膊闊），企直置中',
    setup: '面向鏡頭雙腳張開闊站企直，雙腳踩穩原位唔好移動。',
    rule: '髖部橫移向屈膝嗰邊並蹲低，另一隻腳保持伸直，返到中間換邊。',
    shallow: '髖移向屈膝嗰邊，另一邊腳伸直',
    guideSteps: ['雙腳張開闊站、重心置中企直', '向左側移髖屈左膝，右腳保持伸直', '推返上嚟返到中間，換另一邊'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.side_lunge[level], g = T.side_lunge;
      const miss = standingFraming(f, { both: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const axes = bodyAxes3(f);
      const C = coronalPoints(f, axes);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);

      const kL = effectiveSideKnee(f, c, SIDES.l, g.knee3Offset);
      const kR = effectiveSideKnee(f, c, SIDES.r, g.knee3Offset);
      const kL2 = sideKnee2(f, SIDES.l), kR2 = sideKnee2(f, SIDES.r);
      const kL3 = sideKnee3(f, SIDES.l), kR3 = sideKnee3(f, SIDES.r);
      const kLStraight = kL3 != null ? Math.max(kL2, kL3) : kL2;
      const kRStraight = kR3 != null ? Math.max(kR2, kR3) : kR2;

      const shW = Math.abs(P[LM.lShoulder].x - P[LM.rShoulder].x) || 0.14;
      const stanceW = Math.abs(P[LM.lAnkle].x - P[LM.rAnkle].x);
      const stanceW3 = f.w ? dist3(f.w[LM.lAnkle], f.w[LM.rAnkle]) : null;
      const shW3 = f.w ? dist3(f.w[LM.lShoulder], f.w[LM.rShoulder]) : null;
      const wideStance2 = stanceW >= shW * 1.25;
      const wideStance3 = stanceW3 && shW3 ? stanceW3 >= shW3 * 1.25 : false;
      const wideStance = f.w && w3 > 0.2 ? wideStance3 : (wideStance2 || wideStance3);

      const minV = CONFIG.minVisPlay ?? 0.32;
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const lKneeObs = observed(f, LM.lKnee, minV), rKneeObs = observed(f, LM.rKnee, minV);
      const anyLegOccluded = !lAnkObs || !rAnkObs || !lKneeObs || !rKneeObs;

      const straight = kLStraight >= 154 && kRStraight >= 154 && upright(c, 22) && wideStance;
      if (straight && !anyLegOccluded) {
        sampleStanding(f, base, { slow: base.samples.length >= 25 });
        if (stanceW3 && stanceW3 > 0.15) {
          const a = base.samples.length >= 25 ? 0.06 : 0.22;
          base.stanceW3 = base.stanceW3 == null ? stanceW3 : base.stanceW3 + a * (stanceW3 - base.stanceW3);
          const l3 = getLeg3Ref(f, base);
          if (l3) base.leg3 = l3;
        }
      }

      const refStance = Math.max(base.stanceW || stanceW, 0.12);
      const refHipX = base.hipX ?? ((P[LM.lAnkle].x + P[LM.rAnkle].x) / 2);
      const drop = base.leg ? (c.hip.y - base.hipY) / base.leg : 0;
      const dL = footDrift(lf, base, 0, minV), dR = footDrift(lf, base, 1, minV);
      let feetSlid = false;
      if (!anyLegOccluded && f.w && base.stanceW3 && stanceW3 && base.feet?.[0]?.ankle && base.feet?.[1]?.ankle && base.leg) {
        const baseMidX = (base.feet[0].ankle.x + base.feet[1].ankle.x) / 2;
        const curMidX = (lf.p[LM.lAnkle].x + lf.p[LM.rAnkle].x) / 2;
        const midShift = Math.abs(curMidX - baseMidX) / base.leg;
        const stanceDiff = Math.abs(stanceW3 - base.stanceW3) / (base.leg3 || 0.8);
        feetSlid = midShift > g.maxFootSlide || stanceDiff > g.maxFootSlide;
      } else {
        feetSlid = (lAnkObs && dL.ok && dL.dx > g.maxFootSlide) || (rAnkObs && dR.ok && dR.dx > g.maxFootSlide);
      }
      const feetLifted = (lAnkObs && estimateFootAir(lf, base, 0) > g.maxFootAir)
        || (rAnkObs && estimateFootAir(lf, base, 1) > g.maxFootAir);

      const dblKneeLim = Math.min(th.activeKnee + 8, th.straightKnee - 2);
      let fault = null;
      if (feetSlid || feetLifted) fault = '雙腳踩穩原位，唔好滑腳或移腳';
      else if (lKneeObs && rKneeObs && kL < dblKneeLim && kR < dblKneeLim) fault = '另一隻腳要保持伸直，唔好雙膝一齊屈';

      // Coronal 3D hip shift relative to ankle midpoint along hipLat (100% yaw-invariant)
      const cHipShift = C && stanceW3 && stanceW3 > 0.15
        ? (((C[LM.lHip].x + C[LM.rHip].x) / 2) - ((C[LM.lAnkle].x + C[LM.rAnkle].x) / 2)) / stanceW3
        : null;
      const absShiftNorm = cHipShift != null && w3 > 0
        ? (1 - w3) * Math.abs((c.hip.x - refHipX) / refStance) + w3 * Math.abs(cHipShift)
        : Math.abs((c.hip.x - refHipX) / refStance);

      const ch = [0, 1].map((i) => {
        const actSide = SIDE_LIST[i];
        const actFootX = base.feetX?.[i] ?? P[actSide.ankle].x;
        const dir = Math.sign(actFootX - refHipX) || (i === 0 ? 1 : -1);
        const shift2 = ((c.hip.x - refHipX) * dir) / refStance;
        const shift3 = cHipShift != null ? cHipShift * (i === 0 ? 1 : -1) : null;
        const shift = shift3 != null && w3 > 0 ? (1 - w3) * shift2 + w3 * shift3 : shift2;
        const actK = i === 0 ? kL : kR;
        const oppK = i === 0 ? kRStraight : kLStraight;

        const sShift = Math.max(0, shift) / th.shift;
        const sKnee = Math.max(0, 165 - actK) / (165 - th.activeKnee);
        const sDrop = Math.max(0, drop) / th.hipDrop;
        let p = Math.min(sShift, sKnee, sDrop);
        if (yaw > 68) p = 0;
        if ((oppK < th.straightKnee || feetSlid || feetLifted) && p >= 0.78) p = 0.74;

        const rest = absShiftNorm <= g.restShift
          && kLStraight >= g.restKnee && kRStraight >= g.restKnee && drop <= g.restDrop;
        return { p, rest };
      });

      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch,
        occluded: anyLegOccluded,
        occludedHint: anyLegOccluded ? '睇唔清雙腳，請確保雙腳入鏡並踩穩' : null,
        ready: straight && !sizeMsg && !tooTurned && !anyLegOccluded,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (!wideStance ? '雙腳再張開闊站（約 1.5 倍膊闊）' : (straight ? null : '企直返到中間'))),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: tooTurned ? '請面向鏡頭，方便辨認左右橫移' : null,
        fault,
        cancelRep: feetSlid ? fault : null,
        dbg: { 左膝: kL, 右膝: kR, '髖降%': drop * 100, 橫移: (c.hip.x - refHipX) / refStance, 轉身: yaw },
      };
    },
  },

  cross_punch: {
    id: 'cross_punch', name: '對角出拳', en: 'Cross Punch', category: 'coord',
    kind: 'reps', strategy: 'alternating', unit: '下', channels: 2,
    view: '正面企立，雙手放胸前護手',
    readyText: '企直，雙手微屈放胸前護手',
    setup: '面向鏡頭企直，雙拳放喺胸前護手位，留足夠出拳空間。',
    rule: '向對邊斜上方伸直手臂出拳，另一隻手保持護手，收返胸前後換邊。',
    shallow: '向對邊斜上方伸直手臂',
    guideSteps: ['企直，雙拳放喺胸前護手位', '一手向對側斜上方伸直出拳，另一手守胸前', '收返拳頭到胸前，換另一隻手'],
    measure(f, base, level, _lf = f, { strict = true } = {}) {
      const th = T.cross_punch[level], g = T.cross_punch;
      const miss = standingFraming(f, { both: true, arms: true, elbows: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f), P = f.p;
      const yaw = estimateYawDeg(f, base);
      const w3 = yawBlend3(f, yaw);
      const C = coronalPoints(f);
      const tooTurned = yaw > (CONFIG.maxYawFrontal ?? 60);
      const { t2, t3 } = getTorsoRef(f, base, c);

      const eL2 = elbowAngle2(f, SIDES.l), eR2 = elbowAngle2(f, SIDES.r);
      const eL3 = elbowAngle3(f, SIDES.l), eR3 = elbowAngle3(f, SIDES.r);
      const eL = eL3 != null && w3 > 0 ? (1 - w3) * eL2 + w3 * eL3 : eL2;
      const eR = eR3 != null && w3 > 0 ? (1 - w3) * eR2 + w3 * eR3 : eR2;

      const ln = leanAngle(c);
      const midX = (c.sh.x + c.hip.x) / 2;
      const shSignL = Math.sign(P[LM.lShoulder].x - P[LM.rShoulder].x) || 1;
      const cMidX = C ? (C[LM.lShoulder].x + C[LM.rShoulder].x + C[LM.lHip].x + C[LM.rHip].x) / 4 : null;

      const guardL = C && t3 && w3 > 0.25
        ? eL <= g.restElbow && (C[LM.lWrist].x - cMidX) >= -0.05 * t3
        : eL <= g.restElbow && (P[LM.lWrist].x - midX) * shSignL >= -0.05 * t2;
      const guardR = C && t3 && w3 > 0.25
        ? eR <= g.restElbow && (C[LM.rWrist].x - cMidX) <= 0.05 * t3
        : eR <= g.restElbow && (P[LM.rWrist].x - midX) * (-shSignL) >= -0.05 * t2;
      const minV = CONFIG.minVisPlay ?? 0.32;
      const elMin = Math.min(0.30, minV), armMin = Math.min(0.28, minV);
      const armsObs = observed(f, LM.lWrist, armMin) && observed(f, LM.rWrist, armMin)
        && observed(f, LM.lElbow, elMin) && observed(f, LM.rElbow, elMin);
      const bothGuard = guardL && guardR && upright(c, g.leanMax) && kneeAngle2(f) >= 154;
      if (bothGuard && armsObs) {
        sampleStanding(f, base, { slow: base.samples.length >= 25 });
        if (C) {
          base.guardWristC ??= [null, null];
          const a = base.samples.length >= 25 ? 0.06 : 0.22;
          for (const [idx, wIdx] of [[0, LM.lWrist], [1, LM.rWrist]]) {
            const pt = { x: C[wIdx].x, y: C[wIdx].y };
            base.guardWristC[idx] = base.guardWristC[idx]
              ? { x: base.guardWristC[idx].x + a * (pt.x - base.guardWristC[idx].x), y: base.guardWristC[idx].y + a * (pt.y - base.guardWristC[idx].y) }
              : pt;
          }
        }
      }

      const bothExtLim = Math.max(th.elbow * 0.95, g.guardElbowMax);
      const bothExtended = eL >= bothExtLim && eR >= bothExtLim;
      let fault = null;
      if (bothExtended) fault = '唔好雙手一齊揮，另一隻手要放胸前護手';
      else if (ln > g.leanMax) fault = '上身保持企直';

      const ch = [0, 1].map((i) => {
        const s = SIDE_LIST[i];
        const opp = SIDE_LIST[1 - i];
        const eAng = i === 0 ? eL : eR;
        const oppAng = i === 0 ? eR : eL;
        const wrist = P[s.wrist];
        const towardOpp = Math.sign(P[opp.shoulder].x - P[s.shoulder].x) || (i === 0 ? -shSignL : shSignL);

        let cross, travel, alpha, u;
        if (C && t3 && w3 > 0.25) {
          const towardOppC = i === 0 ? -1 : 1; // left punches toward right (-x), right toward left (+x)
          const cw = C[s.wrist];
          const gC = base.guardWristC?.[i] ?? { x: C[s.shoulder].x, y: (C[s.shoulder].y + (C[LM.lHip].y + C[LM.rHip].y) / 2) / 2 };
          cross = ((cw.x - cMidX) * towardOppC) / t3;
          u = (cw.x - gC.x) * towardOppC;
          const v = gC.y - cw.y;
          travel = Math.hypot(u, v) / t3;
          alpha = u > 1e-4 ? (Math.atan2(v, u) * 180) / Math.PI : -90;
        } else {
          cross = ((wrist.x - midX) * towardOpp) / t2;
          const guard = base.guardWrist?.[i] ?? { x: P[s.shoulder].x, y: (P[s.shoulder].y + c.hip.y) / 2 };
          u = (wrist.x - guard.x) * towardOpp;
          const v = guard.y - wrist.y;
          travel = Math.hypot(u, v) / t2;
          alpha = u > 1e-4 ? (Math.atan2(v, u) * 180) / Math.PI : -90;
        }

        const angOk = u > 0 && alpha >= th.angMin && alpha <= th.angMax;
        const guardOk = oppAng <= g.guardElbowMax;

        const sElbow = clamp((eAng - 105) / (th.elbow - 105), 0, 1.3);
        const sCross = clamp((cross + 0.08) / (th.cross + 0.08), 0, 1.3);
        const sTravel = travel / g.minTravel;
        let p = Math.min(sElbow, sCross, sTravel);
        if (yaw > 68) p = 0;
        if ((!angOk || !guardOk || bothExtended) && p >= 0.78) p = 0.74;

        if (eAng >= th.elbow && travel >= g.minTravel * 0.92 && cross < th.cross * 0.35) {
          fault = '要向對邊斜上方出拳，唔好向前直打';
        }

        const rest = (i === 0 ? guardL : guardR) && cross <= 0.05;
        return { p, rest };
      });

      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch,
        occluded: !armsObs,
        occludedHint: !armsObs ? '睇唔清雙手，請確保雙手入鏡' : null,
        ready: bothGuard && !sizeMsg && !tooTurned && armsObs,
        hint: sizeMsg || (tooTurned ? '請面向鏡頭' : (bothGuard ? null : '請企直，雙拳放胸前護手')),
        turnHint: tooTurned ? '請面向鏡頭' : null,
        tip: tooTurned ? '請面向鏡頭，方便辨認左右出拳' : null,
        fault: armsObs ? fault : (ln > g.leanMax ? '上身保持企直' : null),
        cancelRep: armsObs && bothExtended ? fault : null,
        dbg: { 左手踭: eL, 右手踭: eR, 前傾: ln, 轉身: yaw },
      };
    },
  },

  squat_jump: {
    id: 'squat_jump', name: '深蹲跳', en: 'Squat Jump', category: 'cardio',
    kind: 'reps', strategy: 'compound_jump', unit: '下', channels: 1,
    view: '正面或微斜企立，預留起跳空間',
    readyText: '企直，頭頂留足起跳空間',
    setup: '固定鏡頭正面或微斜企直，頭頂預留足夠空間，起跳唔好出鏡。',
    rule: '先蹲低，再雙腳一齊向上跳離地面，落地企穩先計一下。',
    shallow: '先蹲低，再雙腳一齊跳起',
    guideSteps: ['企直準備，頭頂留足空間', '屈膝蹲低蓄力，雙腳貼地', '雙腳一齊跳離地面，落地企穩計一下'],
    measure(f, base, level, lf = f, { strict = true } = {}) {
      const th = T.squat_jump[level], g = T.squat_jump;
      const miss = standingFraming(f, { both: true, strict });
      if (miss) return no(miss.hint, { missing: miss.missing });
      const c = centers(f);
      const yaw = estimateYawDeg(f, base);
      const k2 = kneeAngle2(f), k3 = kneeAngle3(f);
      const minV = CONFIG.minVisPlay ?? 0.32;
      const lAnkObs = observed(lf, LM.lAnkle, minV), rAnkObs = observed(lf, LM.rAnkle, minV);
      const bothFeetObs = lAnkObs && rAnkObs;
      const airL = estimateFootAir(lf, base, 0);
      const airR = estimateFootAir(lf, base, 1);
      const grounded = bothFeetObs && (base.leg ? (airL <= 0.035 && airR <= 0.035) : true);
      const straight = k2 >= g.restKnee && upright(c, 22) && grounded;
      if (straight && !base.frozen && bothFeetObs) sampleStanding(f, base, { slow: base.samples.length >= 25 });

      const drop = base.leg ? (c.hip.y - base.hipY) / base.leg : 0;
      const hipRise = base.leg ? (base.hipY - lf.p[LM.lHip].y * 0.5 - lf.p[LM.rHip].y * 0.5) / base.leg : 0;
      const front = frontFactor(f, c);
      const sSide = Math.max(0, 170 - k2) / (170 - th.knee);
      const sFront = k3 == null ? sSide : Math.max(0, 165 - k3) / (165 - (th.knee + g.knee3Offset));
      const sKnee = front * sFront + (1 - front) * sSide;
      const sDrop = Math.max(0, drop) / th.hipDrop;
      const squatP = Math.min(sDrop, sKnee / g.kneeLeniency);

      const ln = leanAngle(c);
      const outTop = lf.p[LM.nose].y < 0.01;
      const lAir = lAnkObs && airL >= th.air;
      const rAir = rAnkObs && airR >= th.air;
      // Both feet MUST be directly observed airborne; an occluded grounded foot can NEVER count as airborne.
      const bothAir = bothFeetObs && lAir && rAir && hipRise >= th.hipRise && !outTop;
      const singleFootAir = bothFeetObs && seen(lf, LM.lAnkle, 0.40) && seen(lf, LM.rAnkle, 0.40)
        && (lAir !== rAir) && Math.abs(airL - airR) >= th.air * 0.6;
      const hipMovingUp = base.prevHipY != null ? (base.prevHipY - c.hip.y) > 0.002 : false;
      base.prevHipY = c.hip.y;

      const settled = grounded && k2 >= g.restKnee && Math.abs(drop) <= g.restDrop && upright(c, 25);
      const bottom = squatP >= 1 && grounded && ln <= g.leanMax;
      const takeoff = bothFeetObs && k2 >= g.takeoffKnee && (hipMovingUp || hipRise > 0 || (airL > 0.015 && airR > 0.015));

      const sizeMsg = standingSize(f);
      return {
        ok: true, valid: true,
        ch: [{ p: Math.max(squatP, bothAir ? 1.15 : 0), rest: settled }],
        occluded: !bothFeetObs,
        occludedHint: !bothFeetObs ? '睇唔清雙腳，請確保雙腳入鏡' : null,
        ready: straight && !sizeMsg && !outTop && f.p[LM.nose].y > 0.12 && bothFeetObs,
        hint: outTop ? '跳出咗畫面頂，請行後少少' : (sizeMsg || (f.p[LM.nose].y <= 0.12 ? '頭頂空間唔夠起跳，請行後少少' : (straight ? null : '請企直'))),
        fault: ln > g.leanMax ? '唔好彎腰，要屈膝蹲低再跳' : null,
        phaseSignals: {
          squatP, drop, hipRise, k2, airL, airR, grounded, settled, bottom, takeoff, bothAir, singleFootAir, outTop,
          footOccluded: !bothFeetObs,
        },
        dbg: { '蹲幅%': squatP * 100, '左離地%': airL * 100, '右離地%': airR * 100, '髖升%': hipRise * 100, 膝角: k2, 轉身: yaw },
      };
    },
  },
};

export const EXERCISE_ORDER = [
  'squat', 'jack', 'knees',
  'cross_crunch', 'squat_hold', 'single_leg_balance',
  'windmill', 'side_lunge', 'cross_punch', 'squat_jump',
];

export function measureRaw(ex, lm, world, aspect, base = createBaseline(), level = 'standard') {
  const f = makeFrame(lm, world, aspect);
  return EXERCISES[ex].measure(f, base, level, f);
}

export { clamp };

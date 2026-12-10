// 3D 身體旋轉測試矩陣（C2/C3/C4/C5）：
// 將 10 款企立動作繞垂直軸旋轉 0°、±20°、±35°、±50° 投影到 2D，
// 加入遠側關鍵點可見度下降及左右標籤對調注入，驗證準確計數、不重複計、不誤計反例及過度側身提示。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer } from '../js/player.mjs';
import {
  altReps, balancePose, crossCrunchPose, crossPunchPose, reps,
  sideLungePose, squatJumpPose, standing, timeline, windmillPose,
} from './pose-sim.mjs';

const ANGLES = [0, 20, -20, 35, -35, 50, -50];
const LEFT_IDX = [11, 13, 15, 23, 25, 27, 29, 31];
const RIGHT_IDX = [12, 14, 16, 24, 26, 28, 30, 32];
const ALL_LR_PAIRS = [[11, 12], [13, 14], [15, 16], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
const ARM_LR_PAIRS = [[13, 14], [15, 16]];
const LEG_LR_PAIRS = [[25, 26], [27, 28], [29, 30], [31, 32]];

function swapPairs(arr, pairs) {
  for (const [l, r] of pairs) {
    const tmp = arr[l];
    arr[l] = arr[r];
    arr[r] = tmp;
  }
}

// Lift normalized 2D pose into realistic 3D metric space, rotate around vertical Y axis by yawDeg,
// project back to 2D, degrade far-side visibility, and optionally inject L<->R label swaps.
export function projectRotatedPose(lm2d, {
  yawDeg = 0,
  pivotX = 0.5,
  farVis = null,
  farLegOcclude = false,
  swapPairsList = null,
  extraZ = null,
} = {}) {
  const rad = (yawDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hx = (lm2d[23].x + lm2d[24].x) / 2;
  const hy = (lm2d[23].y + lm2d[24].y) / 2;
  const mScale = 2.1; // normalized torso ~0.24 -> ~0.50m real human scale

  const absYaw = Math.abs(yawDeg);
  const defaultFarVis = absYaw >= 45 ? 0.34 : absYaw >= 30 ? 0.38 : absYaw >= 15 ? 0.45 : 0.99;
  const effFarVis = farVis ?? defaultFarVis;
  const farSet = new Set(yawDeg > 10 ? RIGHT_IDX : yawDeg < -10 ? LEFT_IDX : []);
  const farLegSet = new Set(yawDeg > 10 ? [26, 28, 30, 32] : yawDeg < -10 ? [25, 27, 29, 31] : []);

  const lm = [];
  const world = [];

  for (let i = 0; i < 33; i++) {
    const p = lm2d[i];
    const dx = p.x - pivotX;
    const dy = p.y - hy;
    let dz = p.z ?? 0;
    if (i === 0) dz -= 0.045;
    if (i === 29 || i === 30) dz += 0.02;
    if (i === 31 || i === 32) dz -= 0.04;
    if (extraZ && extraZ[i] != null) dz += extraZ[i];

    const rx = dx * cos + dz * sin;
    const rz = -dx * sin + dz * cos;
    const ry = dy;

    let v = p.visibility ?? 0.99;
    if (farSet.has(i)) {
      v = Math.min(v, farLegOcclude && farLegSet.has(i) ? 0.22 : effFarVis);
    }

    lm.push({ x: pivotX + rx, y: hy + ry, z: rz, visibility: v });
    // World coordinates in MediaPipe are hip-centered meters
    const hipRx = (hx - pivotX) * cos;
    const hipRz = -(hx - pivotX) * sin;
    world.push({ x: (rx - hipRx) * mScale, y: ry * mScale, z: (rz - hipRz) * mScale });
  }

  if (swapPairsList) {
    swapPairs(lm, swapPairsList);
    swapPairs(world, swapPairsList);
  }

  return { lm, world };
}

// Run a sequence through createPlayer at a given yaw angle with far-side visibility drop & L/R swap injection.
function runRotated(ex, frames, {
  yawDeg = 0,
  level = 'standard',
  warmupLm = null,
  injectSwaps = true,
  farLegOcclude = false,
  farLegBriefOcclude = false,
  extraZFn = null,
} = {}) {
  const pl = createPlayer({ exercise: ex, level });
  const events = [];
  let t = 0;
  // Calibrate upright facing camera (or slightly angled if <=35) so calibration succeeds realistically
  const calYaw = Math.max(-20, Math.min(20, yawDeg));
  const baseLm = warmupLm || frames[0]?.lm || standing();
  for (let i = 0; i < 15; i++) {
    t += 1 / 30;
    const calPose = projectRotatedPose(baseLm, { yawDeg: calYaw, farVis: 0.85 });
    pl.update([calPose], t, 1, 'ready');
  }
  pl.resetForPlay();

  const offset = t;
  frames.forEach((fr, idx) => {
    if (!fr.lm) {
      const r = pl.update([], offset + fr.t, 1, 'play');
      events.push(...r.events);
      return;
    }
    let swapPairsList = null;
    if (injectSwaps && idx >= 4 && Math.abs(yawDeg) >= 20) {
      // Deterministic periodic swap injection (~12% of frames) testing full, arm, and leg L<->R flips
      if (idx % 17 === 5) swapPairsList = ALL_LR_PAIRS;
      else if (idx % 19 === 9) swapPairsList = ARM_LR_PAIRS;
      else if (idx % 23 === 11) swapPairsList = LEG_LR_PAIRS;
    }
    const briefDrop = farLegBriefOcclude && Math.abs(yawDeg) >= 45 && (idx % 28 === 10 || idx % 28 === 11);
    const pose = projectRotatedPose(fr.lm, {
      yawDeg,
      farLegOcclude: (farLegOcclude && Math.abs(yawDeg) >= 45) || briefDrop,
      swapPairsList,
      extraZ: extraZFn ? extraZFn(fr, idx) : null,
    });
    const r = pl.update([pose], offset + fr.t, 1, 'play');
    events.push(...r.events);
  });
  return { pl, score: pl.score, events, swapsFixed: pl.sideSwaps };
}

function makeSquatJumpSeq(n, opts = {}) {
  const oneJump = () => {
    const seq = [];
    for (let i = 1; i <= 12; i++) seq.push(squatJumpPose(i / 12, opts));
    for (let i = 0; i < 3; i++) seq.push(squatJumpPose(1, opts));
    for (let i = 1; i <= 10; i++) seq.push(squatJumpPose(1 + i / 10, opts));
    for (let i = 0; i < 4; i++) seq.push(squatJumpPose(2, opts));
    for (let i = 1; i <= 8; i++) seq.push(squatJumpPose(2 + i / 8, opts));
    for (let i = 0; i < 8; i++) seq.push(squatJumpPose(3, opts));
    return seq;
  };
  const frames = [];
  let t = 0;
  for (let i = 0; i < 8; i++) { t += 1 / 30; frames.push({ t, lm: standing() }); }
  for (let r = 0; r < n; r++) {
    for (const lm of oneJump()) { t += 1 / 30; frames.push({ t, lm }); }
  }
  return frames;
}

test('旋轉矩陣 1：深蹲（squat）0°/±20°/±35°/±50° 全部準確 5 下（含短暫遠側遮擋＋標籤對調），反例及 50° 遠側腳遮擋抬腳全為 0', () => {
  const seq = timeline('squat', [[0, 0.3], ...reps(5), [0, 0.3]]);
  for (const level of ['easy', 'standard', 'strict']) {
    for (const yawDeg of ANGLES) {
      const r = runRotated('squat', seq, { yawDeg, level, farLegBriefOcclude: true });
      assert.equal(r.score, 5, `squat ${level} yaw=${yawDeg}° 應得 5 下，實得 ${r.score}`);
    }
  }
  // Rotated anti-cheat: lifting knees instead of squatting at +35° -> 0
  const lifts = timeline('kneeL', [[0, 0.3], ...reps(2), [0, 0.1, 'kneeR'], ...reps(2), [0, 0.3]]);
  for (const level of ['easy', 'standard']) {
    assert.equal(runRotated('squat', lifts, { yawDeg: 35, level }).score, 0, `squat ${level} +35° 抬腳應為 0`);
  }

  // Sol & Opus paired occlusion test at 50°:
  // - visible_lift, occluded_lift_018, and sustained_occluded_085 (>0.70s grace) MUST be 0 on all 3 levels
  // - brief_occluded_030 (valid squat with 0.30s <= 0.70s far-foot occlusion at bottom) MUST score 4/4 on all 3 levels
  for (const level of ['easy', 'standard', 'strict']) {
    for (const mode of ['visible_lift', 'occluded_lift_018', 'sustained_occluded_085', 'brief_occluded_030']) {
      const pl = createPlayer({ exercise: 'squat', level });
      let t = 0;
      for (let i = 0; i < 15; i++) {
        t += 1 / 30;
        pl.update([projectRotatedPose(standing(), { yawDeg: 0 })], t, 1, 'ready');
      }
      pl.resetForPlay();
      const holdFrames = mode === 'sustained_occluded_085' ? 28 : 10;
      for (let rep = 0; rep < 4; rep++) {
        const totalF = 12 + holdFrames + 12 + 6;
        for (let i = 0; i < totalF; i++) {
          t += 1 / 30;
          const k = i < 12 ? i / 12 : i < 12 + holdFrames ? 1 : Math.max(0, 1 - (i - 12 - holdFrames) / 12);
          const lm = standing({ bend: 48 * k });
          if (k > 0.7 && (mode === 'visible_lift' || mode === 'occluded_lift_018')) {
            lm[28].y -= 0.14; lm[30].y -= 0.14; lm[32].y -= 0.14;
          }
          let farVis = 0.45;
          if (mode === 'visible_lift') farVis = 0.65;
          else if (mode === 'occluded_lift_018') farVis = k > 0.55 ? 0.18 : 0.45;
          else if (mode === 'sustained_occluded_085') farVis = i >= 12 && i < 12 + holdFrames ? 0.18 : 0.45;
          else if (mode === 'brief_occluded_030') farVis = i >= 12 && i < 21 ? 0.18 : 0.45; // 9f = 0.30s
          pl.update([projectRotatedPose(lm, { yawDeg: 50, farVis })], t, 1, 'play');
        }
      }
      const expected = mode === 'brief_occluded_030' ? 4 : 0;
      assert.equal(pl.score, expected, `squat 50° ${level} ${mode} 應為 ${expected}，實得 ${pl.score}`);
    }
  }
});

test('旋轉矩陣 2：開合跳（jack）0°/±20°/±35°/±50° 全部準確 5 下（含標籤對調），反例 0', () => {
  const seq = timeline('jack', [[0, 0.3], ...reps(5), [0, 0.3]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('jack', seq, { yawDeg });
    assert.equal(r.score, 5, `jack yaw=${yawDeg}° 應得 5 下，實得 ${r.score}`);
  }
  // Rotated anti-cheat at +35°: arms-only, legs-only, flat-slide -> 0
  const mk = (fn) => {
    const out = []; let t = 0;
    for (let rep = 0; rep < 3; rep++) {
      for (let i = 0; i < 30; i++) {
        t += 1 / 30;
        const k = i < 12 ? i / 12 : i < 18 ? 1 : Math.max(0, 1 - (i - 18) / 10);
        out.push({ t, lm: fn(k) });
      }
    }
    return out;
  };
  assert.equal(runRotated('jack', mk((k) => standing({ arm: 12 + 158 * k, spread: 8 })), { yawDeg: 35 }).score, 0, 'jack +35° 只舉手');
  assert.equal(runRotated('jack', mk((k) => standing({ arm: 12, spread: 8 + 42 * k })), { yawDeg: -35 }).score, 0, 'jack -35° 只開腳');
  assert.equal(runRotated('jack', mk((k) => standing({ arm: 12 + 158 * k, spread: 8 + 42 * k, jumpY: 0 })), { yawDeg: 35 }).score, 0, 'jack +35° 貼地滑開');
});

test('旋轉矩陣 3：站立提腿（knees）0°/±20°/±35°/±50° 全部準確 10 下（含標籤對調），反例 0', () => {
  const seq = timeline('kneeL', [[0, 0.25], ...altReps(5, 'kneeL', 'kneeR', 0.25, 0.25, 1), [0, 0.25]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('knees', seq, { yawDeg });
    assert.equal(r.score, 10, `knees yaw=${yawDeg}° 應得 10 下，實得 ${r.score}`);
    if (Math.abs(yawDeg) >= 20) assert.ok(r.swapsFixed > 0, `knees yaw=${yawDeg}° 應實際修正左右標籤對調`);
  }
  const lowSegs = timeline('kneeL', [[0, 0.25], ...altReps(3, 'kneeL', 'kneeR', 0.25, 0.25, 0.30), [0, 0.25]]);
  assert.equal(runRotated('knees', lowSegs, { yawDeg: 35 }).score, 0, 'knees +35° 碎步唔計');
});

test('旋轉矩陣 4：企立交錯碰膝（cross_crunch）0°/±20°/±35°/±50° 三級全部準確 4 下且不錯邊，反例 0', () => {
  const seq = timeline('crossCrunchL', [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', 0.4, 0.4, 1), [0, 0.25]]);
  for (const level of ['easy', 'standard', 'strict']) {
    for (const yawDeg of ANGLES) {
      const r = runRotated('cross_crunch', seq, { yawDeg, level, warmupLm: crossCrunchPose(0) });
      assert.equal(r.score, 4, `cross_crunch ${level} yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
      assert.equal(r.events.filter((e) => e.type === 'wrongSide').length, 0, `cross_crunch ${level} yaw=${yawDeg}° 不應因對調誤判錯邊`);
    }
  }
  // Same-side & knee-only cheats at +35° on easy & standard -> 0
  for (const level of ['easy', 'standard']) {
    const sameSide = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      return { t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', sameSideCheat: true }) };
    });
    assert.equal(runRotated('cross_crunch', sameSide, { yawDeg: 35, level, warmupLm: crossCrunchPose(0) }).score, 0, `cross_crunch ${level} +35° 同邊唔計`);
    const kneeOnly = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      return { t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', kneeOnly: true }) };
    });
    assert.equal(runRotated('cross_crunch', kneeOnly, { yawDeg: -35, level, warmupLm: crossCrunchPose(0) }).score, 0, `cross_crunch ${level} -35° 只抬膝唔計`);
  }
});

test('旋轉矩陣 5：紮馬撐住（squat_hold）0°/±20°/±35°/±50° 全部準確 ~5 秒（含短暫遠側遮擋），站立及遮擋抬腳反例 0', () => {
  const seq = Array.from({ length: 165 }, (_, i) => ({ t: (i + 1) / 30, lm: standing({ bend: 46 }) }));
  for (const yawDeg of ANGLES) {
    const r = runRotated('squat_hold', seq, { yawDeg, warmupLm: standing({ bend: 0 }), farLegBriefOcclude: true });
    assert.ok(r.score >= 4.4 && r.score <= 5.5, `squat_hold yaw=${yawDeg}° 預期約 5.0s（扣除短暫遮擋），實得 ${r.score}`);
  }
  const standOnly = Array.from({ length: 90 }, (_, i) => ({ t: (i + 1) / 30, lm: standing({ bend: 0 }) }));
  assert.equal(runRotated('squat_hold', standOnly, { yawDeg: 35, warmupLm: standing({ bend: 0 }) }).score, 0, 'squat_hold +35° 企直唔計');
  // 50° lifted far foot while occluded -> 0s
  const liftedFar = Array.from({ length: 120 }, (_, i) => {
    const lm = standing({ bend: 46 });
    lm[28].y -= 0.12; lm[30].y -= 0.12; lm[32].y -= 0.12;
    return { t: (i + 1) / 30, lm };
  });
  assert.equal(runRotated('squat_hold', liftedFar, { yawDeg: 50, warmupLm: standing({ bend: 0 }), farLegOcclude: true }).score, 0, 'squat_hold 50° 遮擋抬腳唔計');
});

test('旋轉矩陣 6：金雞獨立（single_leg_balance）0°/±20°/±35°/±50° 全部準確 ~5 秒（含標籤對調），靠小腿反例 0', () => {
  const seq = Array.from({ length: 160 }, (_, i) => ({ t: (i + 1) / 30, lm: balancePose(1, { side: 'l' }) }));
  for (const yawDeg of ANGLES) {
    const r = runRotated('single_leg_balance', seq, { yawDeg, warmupLm: standing({ armsOut: true }) });
    assert.ok(r.score >= 4.6 && r.score <= 5.4, `single_leg_balance yaw=${yawDeg}° 預期約 5.0s，實得 ${r.score}`);
  }
  const closeCalf = Array.from({ length: 60 }, (_, i) => ({ t: (i + 1) / 30, lm: balancePose(1, { side: 'l', closeToCalf: true }) }));
  assert.equal(runRotated('single_leg_balance', closeCalf, { yawDeg: 35, warmupLm: standing({ armsOut: true }) }).score, 0, '金雞獨立 +35° 靠小腿唔計');
});

test('旋轉矩陣 7：企立風車觸腳（windmill）0°/±20°/±35°/±50° 全部準確 4 下且不錯邊，反例 0', () => {
  const seq = timeline('windmillL', [[0, 0.25], ...altReps(2, 'windmillL', 'windmillR', 0.4, 0.4, 1), [0, 0.25]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('windmill', seq, { yawDeg, warmupLm: windmillPose(0) });
    assert.equal(r.score, 4, `windmill yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    assert.equal(r.events.filter((e) => e.type === 'wrongSide').length, 0, `windmill yaw=${yawDeg}° 不應誤判錯邊`);
  }
  const sameFoot = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: windmillPose(k, { side: 'l', sameSideCheat: true }) };
  });
  assert.equal(runRotated('windmill', sameFoot, { yawDeg: -35, warmupLm: windmillPose(0) }).score, 0, 'windmill -35° 同邊碰腳唔計');
});

test('旋轉矩陣 8：側弓步（side_lunge）0°/±20°/±35°/±50° 全部準確 4 下且不錯邊，反例 0', () => {
  const seq = timeline('sideLungeL', [[0, 0.25], ...altReps(2, 'sideLungeL', 'sideLungeR', 0.4, 0.4, 1), [0, 0.25]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('side_lunge', seq, { yawDeg, warmupLm: sideLungePose(0) });
    assert.equal(r.score, 4, `side_lunge yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    assert.equal(r.events.filter((e) => e.type === 'wrongSide').length, 0, `side_lunge yaw=${yawDeg}° 不應誤判錯邊`);
  }
  const dblKnee = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: sideLungePose(k, { side: 'l', doubleKneeCheat: true }) };
  });
  assert.equal(runRotated('side_lunge', dblKnee, { yawDeg: 35, warmupLm: sideLungePose(0) }).score, 0, 'side_lunge +35° 雙膝同屈唔計');
});

test('旋轉矩陣 9：對角出拳（cross_punch）0°/±20°/±35°/±50° 全部準確 4 下且不錯邊，直拳與雙揮反例 0', () => {
  const seq = timeline('crossPunchL', [[0, 0.25], ...altReps(2, 'crossPunchL', 'crossPunchR', 0.35, 0.35, 1), [0, 0.25]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('cross_punch', seq, { yawDeg, warmupLm: crossPunchPose(0) });
    assert.equal(r.score, 4, `cross_punch yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    assert.equal(r.events.filter((e) => e.type === 'wrongSide').length, 0, `cross_punch yaw=${yawDeg}° 不應誤判錯邊`);
  }
  const straight = Array.from({ length: 50 }, (_, i) => {
    const k = i < 15 ? i / 15 : i < 25 ? 1 : Math.max(0, 1 - (i - 25) / 15);
    return { t: (i + 1) / 30, lm: crossPunchPose(k, { side: 'l', straightCheat: true }) };
  });
  assert.equal(runRotated('cross_punch', straight, { yawDeg: 35, warmupLm: crossPunchPose(0) }).score, 0, 'cross_punch +35° 直拳唔計');
  const both = Array.from({ length: 50 }, (_, i) => {
    const k = i < 15 ? i / 15 : i < 25 ? 1 : Math.max(0, 1 - (i - 25) / 15);
    return { t: (i + 1) / 30, lm: crossPunchPose(k, { side: 'l', bothCheat: true }) };
  });
  assert.equal(runRotated('cross_punch', both, { yawDeg: -35, warmupLm: crossPunchPose(0) }).score, 0, 'cross_punch -35° 雙手齊揮唔計');
});

test('旋轉矩陣 10：深蹲跳（squat_jump）0°/±20°/±35°/±50° 全部準確 4 下（含短暫遠側遮擋），反例及遮擋單腳跳 0', () => {
  const seq = makeSquatJumpSeq(4);
  for (const yawDeg of ANGLES) {
    const r = runRotated('squat_jump', seq, { yawDeg, farLegBriefOcclude: true });
    assert.equal(r.score, 4, `squat_jump yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
  }
  const sqOnly = timeline('squat', [[0, 0.2], ...reps(3), [0, 0.2]]);
  assert.equal(runRotated('squat_jump', sqOnly, { yawDeg: 35 }).score, 0, 'squat_jump +35° 只蹲唔跳唔計');
  const singleLegOcc = makeSquatJumpSeq(3, { singleLeg: true });
  assert.equal(runRotated('squat_jump', singleLegOcc, { yawDeg: 50, farLegOcclude: true }).score, 0, 'squat_jump 50° 遮擋貼地腳單腳跳唔計');
});

test('過度轉身提示（C5）：側身 >60°（±72°）時需要正面嘅動作顯示「請面向鏡頭」而非靜默不計', () => {
  const frontalExercises = [
    ['jack', standing()],
    ['cross_crunch', crossCrunchPose(0)],
    ['single_leg_balance', standing({ armsOut: true })],
    ['windmill', windmillPose(0)],
    ['side_lunge', sideLungePose(0)],
    ['cross_punch', crossPunchPose(0)],
  ];
  for (const [ex, poseLm] of frontalExercises) {
    const pl = createPlayer({ exercise: ex, level: 'easy' });
    let t = 0;
    for (let i = 0; i < 10; i++) {
      t += 1 / 30;
      pl.update([projectRotatedPose(poseLm, { yawDeg: 0 })], t, 1, 'ready');
    }
    pl.resetForPlay();
    let res = null;
    for (let i = 0; i < 12; i++) {
      t += 1 / 30;
      res = pl.update([projectRotatedPose(poseLm, { yawDeg: 72 })], t, 1, 'play');
    }
    assert.ok(res.m?.ok, `${ex} 72° 側身應保持可辨認以輸出提示`);
    assert.ok(res.m?.turnHint?.includes('請面向鏡頭'), `${ex} 72° 應顯示「請面向鏡頭」，實得 ${res.m?.turnHint}`);
  }
});

test('真實 3D 深度（extraZ）旋轉驗證：深蹲髖後膝前、提膝向前、對角出拳向前於 easy/standard 及 0°/±35°/±50° 均準確', () => {
  // True 3D frontal squat: knees bend forward along -z (not sideways +x), hips shift back along +z
  const squatSeq = timeline('squat', [[0, 0.25], ...reps(4), [0, 0.25]]).map((fr) => {
    const lm = fr.lm.map((p) => ({ ...p }));
    // Keep knees aligned with hip/ankle in frontal X so all flexion lives in true 3D depth Z
    lm[25].x = (lm[23].x + lm[27].x) / 2;
    lm[26].x = (lm[24].x + lm[28].x) / 2;
    return { ...fr, lm };
  });
  const squatZ = (fr) => {
    const rad = (48 * fr.k * Math.PI) / 180;
    const kneeFwd = 0.19 * Math.sin(rad);
    return {
      23: 0.05 * fr.k, 24: 0.05 * fr.k, // hips shift slightly back (+z)
      25: -kneeFwd, 26: -kneeFwd,       // knees drive forward (-z)
    };
  };
  for (const level of ['easy', 'standard']) {
    for (const yawDeg of [0, 35, -35, 50, -50]) {
      const r = runRotated('squat', squatSeq, { yawDeg, level, extraZFn: squatZ });
      assert.equal(r.score, 4, `3D-Z squat ${level} yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    }
  }

  const kneeSeq = timeline('kneeL', [[0, 0.25], ...altReps(3, 'kneeL', 'kneeR', 0.25, 0.25, 1), [0, 0.25]]);
  const kneeZ = (fr) => {
    const lUp = fr.lm[25].y < fr.lm[26].y - 0.03;
    const rUp = fr.lm[26].y < fr.lm[25].y - 0.03;
    if (lUp) return { 25: -0.14 * fr.k, 27: -0.05 * fr.k };
    if (rUp) return { 26: -0.14 * fr.k, 28: -0.05 * fr.k };
    return null;
  };
  for (const level of ['easy', 'standard']) {
    for (const yawDeg of [0, 35, -35, 50, -50]) {
      const r = runRotated('knees', kneeSeq, { yawDeg, level, extraZFn: kneeZ });
      assert.equal(r.score, 6, `3D-Z knees ${level} yaw=${yawDeg}° 應得 6 下，實得 ${r.score}`);
    }
  }

  const punchSeq = timeline('crossPunchL', [[0, 0.25], ...altReps(2, 'crossPunchL', 'crossPunchR', 0.35, 0.35, 1), [0, 0.25]]);
  const punchZ = (fr) => {
    const lOut = Math.abs(fr.lm[15].x - fr.lm[11].x) > Math.abs(fr.lm[16].x - fr.lm[12].x) + 0.03;
    const rOut = Math.abs(fr.lm[16].x - fr.lm[12].x) > Math.abs(fr.lm[15].x - fr.lm[11].x) + 0.03;
    if (lOut) return { 13: -0.05 * fr.k, 15: -0.10 * fr.k };
    if (rOut) return { 14: -0.05 * fr.k, 16: -0.10 * fr.k };
    return null;
  };
  for (const level of ['easy', 'standard']) {
    for (const yawDeg of [0, 35, -35, 50, -50]) {
      const r = runRotated('cross_punch', punchSeq, { yawDeg, level, warmupLm: crossPunchPose(0), extraZFn: punchZ });
      assert.equal(r.score, 4, `3D-Z cross_punch ${level} yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    }
  }
});

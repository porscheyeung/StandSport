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
    const pose = projectRotatedPose(fr.lm, {
      yawDeg,
      farLegOcclude: farLegOcclude && Math.abs(yawDeg) >= 45,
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

test('旋轉矩陣 1：深蹲（squat）0°/±20°/±35°/±50° 全部準確 5 下（含遠側遮擋＋標籤對調），反例 0', () => {
  const seq = timeline('squat', [[0, 0.3], ...reps(5), [0, 0.3]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('squat', seq, { yawDeg, farLegOcclude: true });
    assert.equal(r.score, 5, `squat yaw=${yawDeg}° 應得 5 下，實得 ${r.score}`);
  }
  // Rotated anti-cheat: lifting knees instead of squatting at +35° -> 0
  const lifts = timeline('kneeL', [[0, 0.3], ...reps(2), [0, 0.1, 'kneeR'], ...reps(2), [0, 0.3]]);
  assert.equal(runRotated('squat', lifts, { yawDeg: 35 }).score, 0, 'squat +35° 抬腳應為 0');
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

test('旋轉矩陣 4：企立交錯碰膝（cross_crunch）0°/±20°/±35°/±50° 全部準確 4 下且不錯邊，反例 0', () => {
  const seq = timeline('crossCrunchL', [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', 0.4, 0.4, 1), [0, 0.25]]);
  for (const yawDeg of ANGLES) {
    const r = runRotated('cross_crunch', seq, { yawDeg, warmupLm: crossCrunchPose(0) });
    assert.equal(r.score, 4, `cross_crunch yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
    assert.equal(r.events.filter((e) => e.type === 'wrongSide').length, 0, `cross_crunch yaw=${yawDeg}° 不應因對調誤判錯邊`);
  }
  // Same-side cheat at +35° -> 0
  const sameSide = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', sameSideCheat: true }) };
  });
  assert.equal(runRotated('cross_crunch', sameSide, { yawDeg: 35, warmupLm: crossCrunchPose(0) }).score, 0, 'cross_crunch +35° 同邊唔計');
});

test('旋轉矩陣 5：紮馬撐住（squat_hold）0°/±20°/±35°/±50° 全部準確 ~5 秒（含遠側遮擋），站立反例 0', () => {
  const seq = Array.from({ length: 160 }, (_, i) => ({ t: (i + 1) / 30, lm: standing({ bend: 46 }) }));
  for (const yawDeg of ANGLES) {
    const r = runRotated('squat_hold', seq, { yawDeg, warmupLm: standing({ bend: 0 }), farLegOcclude: true });
    assert.ok(r.score >= 4.6 && r.score <= 5.4, `squat_hold yaw=${yawDeg}° 預期約 5.0s，實得 ${r.score}`);
  }
  const standOnly = Array.from({ length: 90 }, (_, i) => ({ t: (i + 1) / 30, lm: standing({ bend: 0 }) }));
  assert.equal(runRotated('squat_hold', standOnly, { yawDeg: 35, warmupLm: standing({ bend: 0 }) }).score, 0, 'squat_hold +35° 企直唔計');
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

test('旋轉矩陣 10：深蹲跳（squat_jump）0°/±20°/±35°/±50° 全部準確 4 下（含遠側遮擋），反例 0', () => {
  const seq = makeSquatJumpSeq(4);
  for (const yawDeg of ANGLES) {
    const r = runRotated('squat_jump', seq, { yawDeg, farLegOcclude: true });
    assert.equal(r.score, 4, `squat_jump yaw=${yawDeg}° 應得 4 下，實得 ${r.score}`);
  }
  const sqOnly = timeline('squat', [[0, 0.2], ...reps(3), [0, 0.2]]);
  assert.equal(runRotated('squat_jump', sqOnly, { yawDeg: 35 }).score, 0, 'squat_jump +35° 只蹲唔跳唔計');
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

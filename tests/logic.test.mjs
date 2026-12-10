// 完整純邏輯單元測試矩陣：覆蓋 10 款全企立動作、三級難度、全部防作弊反例、狀態機、多人追蹤、回合結算、隔離儲存及本地資產雜湊
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ASSET_HASHES, CONFIG, STORAGE_PREFIX } from '../js/config.mjs';
import { EXERCISES, EXERCISE_ORDER } from '../js/exercises.mjs';
import { createPlayer } from '../js/player.mjs';
import { createSession } from '../js/session.mjs';
import { createStorage } from '../js/storage.mjs';
import { assignPlayers, createTracker, dedupePoses } from '../js/tracker.mjs';
import {
  altReps, balancePose, crossCrunchPose, crossPunchPose, reps,
  sideLungePose, squatJumpPose, standing, timeline, windmillPose,
} from './pose-sim.mjs';

const LV = ['easy', 'standard', 'strict'];

function runPlayer(ex, frames, { level = 'standard', warmup = 15, moveForWarmup = null, warmupOpts = {} } = {}) {
  const pl = createPlayer({ exercise: ex, level });
  const events = [];
  let t = 0;
  // Pre-calibration standing frames (mirrors ready phase)
  if (warmup > 0) {
    const basePose = moveForWarmup ? moveForWarmup(0, warmupOpts) : (frames[0]?.lm || standing());
    for (let i = 0; i < warmup; i++) {
      t += 1 / 30;
      pl.update([{ lm: basePose, world: null }], t, 1, 'ready');
    }
    pl.resetForPlay();
  }
  const offset = t;
  for (const fr of frames) {
    const poses = fr.lm ? [{ lm: fr.lm, world: fr.world ?? null }] : [];
    const r = pl.update(poses, offset + fr.t, 1, 'play');
    events.push(...r.events);
  }
  return { pl, score: pl.score, attempts: pl.counter.attempts, events };
}

test('動作清單與規格：恰有 10 款企立動作，名稱與單位正確', () => {
  assert.equal(EXERCISE_ORDER.length, 10);
  assert.equal(EXERCISES.knees.name, '站立提腿');
  assert.equal(EXERCISES.squat_hold.kind, 'hold');
  assert.equal(EXERCISES.single_leg_balance.kind, 'hold');
  assert.equal(EXERCISES.squat_hold.unit, '秒');
  assert.equal(EXERCISES.single_leg_balance.unit, '秒');
  assert.equal(EXERCISES.squat_jump.strategy, 'compound_jump');
  for (const id of ['cross_crunch', 'windmill', 'side_lunge', 'cross_punch']) {
    assert.equal(EXERCISES[id].strategy, 'alternating', id);
  }
});

test('1. 深蹲：三級 5 下準確；半蹲、彎腰、左右抬腳、蹲底抬腳全為 0；單幀雜訊不誤取消', () => {
  for (const level of LV) {
    const r = runPlayer('squat', timeline('squat', [[0, 0.3], ...reps(5), [0, 0.3]]), { level });
    assert.equal(r.score, 5, `${level} 5 下`);
  }
  // 半蹲 3 次 -> 0
  const shallow = runPlayer('squat', timeline('squat', [[0, 0.3], ...reps(3, 0.45, 0.45, 0.45), [0, 0.3]]));
  assert.equal(shallow.score, 0);
  // 彎腰前傾 > 65° -> 0
  const bow = [];
  for (let i = 0; i < 60; i++) {
    const k = i < 20 ? i / 20 : i < 40 ? 1 - (i - 20) / 20 : 0;
    bow.push({ t: (i + 1) / 30, lm: standing({ bend: 35 * k, lean: 72 * k }) });
  }
  assert.equal(runPlayer('squat', bow).score, 0, '彎腰唔計');
  // 左右抬腳 -> 0
  const lifts = timeline('kneeL', [[0, 0.3], ...reps(2), [0, 0.1, 'kneeR'], ...reps(2), [0, 0.3]]);
  assert.equal(runPlayer('squat', lifts).score, 0, '抬腳唔計');
  // 蹲到底後抬腳兩幀再放低企直 -> 取消該下不補計，企直後再深蹲可恢復計數
  const bottomLift = [];
  let t = 0;
  const push = (lm, n = 1) => { for (let i = 0; i < n; i++) { t += 1 / 30; bottomLift.push({ t, lm }); } };
  push(standing(), 10);
  for (let i = 1; i <= 15; i++) push(standing({ bend: 48 * (i / 15) }));
  // Lift left foot for 4 frames while down
  const liftedDown = standing({ bend: 48 });
  liftedDown[27].y -= 0.12; liftedDown[29].y -= 0.12; liftedDown[31].y -= 0.12;
  push(liftedDown, 4);
  for (let i = 15; i >= 0; i--) push(standing({ bend: 48 * (i / 15) }));
  push(standing(), 12);
  // Now 1 clean squat
  for (let i = 1; i <= 15; i++) push(standing({ bend: 48 * (i / 15) }));
  push(standing({ bend: 48 }), 4);
  for (let i = 15; i >= 0; i--) push(standing({ bend: 48 * (i / 15) }));
  push(standing(), 10);
  assert.equal(runPlayer('squat', bottomLift).score, 1, '蹲底抬腳應取消該下，之後正常深蹲計 1');

  // 單幀腳踝雜訊後正常深蹲仍計
  const glitch = [];
  t = 0;
  const pushG = (lm, n = 1) => { for (let i = 0; i < n; i++) { t += 1 / 30; glitch.push({ t, lm }); } };
  pushG(standing(), 10);
  for (let i = 1; i <= 15; i++) pushG(standing({ bend: 48 * (i / 15) }));
  const oneFrameNoise = standing({ bend: 48 });
  oneFrameNoise[27].y -= 0.12;
  pushG(oneFrameNoise, 1);
  pushG(standing({ bend: 48 }), 4);
  for (let i = 15; i >= 0; i--) pushG(standing({ bend: 48 * (i / 15) }));
  pushG(standing(), 10);
  assert.equal(runPlayer('squat', glitch).score, 1, '單幀雜訊不應誤取消');
});

test('2. 開合跳：5 下準確；只舉手、只開腳、單臂舉高、單邊踏步均為 0', () => {
  for (const level of LV) {
    const r = runPlayer('jack', timeline('jack', [[0, 0.3], ...reps(5), [0, 0.3]]), { level });
    assert.equal(r.score, 5, `${level} 5 下`);
  }
  const makeCycle = (fn) => {
    const out = [];
    let t = 0;
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < 30; i++) {
        t += 1 / 30;
        const k = i < 12 ? i / 12 : i < 18 ? 1 : Math.max(0, 1 - (i - 18) / 10);
        out.push({ t, lm: fn(k) });
      }
    }
    return out;
  };
  assert.equal(runPlayer('jack', makeCycle((k) => standing({ arm: 12 + 158 * k, spread: 8 }))).score, 0, '只舉手');
  assert.equal(runPlayer('jack', makeCycle((k) => standing({ arm: 12, spread: 8 + 42 * k }))).score, 0, '只開腳');
  assert.equal(runPlayer('jack', makeCycle((k) => standing({ armL: 12 + 158 * k, armR: 12, spread: 8 + 42 * k, jumpY: 0.06 * Math.sin(k * Math.PI) }))).score, 0, '單臂');
  assert.equal(runPlayer('jack', makeCycle((k) => standing({ arm: 12 + 158 * k, spreadL: 8 + 65 * k, spreadR: 8, jumpY: 0.06 * Math.sin(k * Math.PI) }))).score, 0, '單邊踏步');
  // 雙腳全程貼地橫滑（jumpY = 0）→ 三級全部為 0
  for (const level of LV) {
    assert.equal(runPlayer('jack', makeCycle((k) => standing({ arm: 12 + 158 * k, spread: 8 + 42 * k, jumpY: 0 })), { level }).score, 0, `${level} 雙腳貼地滑開唔計`);
  }
});

test('3. 站立提腿：左右各 5 下得 10；微抬碎步、雙腳齊跳、彎腰迎膝均為 0', () => {
  for (const level of LV) {
    const segs = [[0, 0.25], ...altReps(5, 'kneeL', 'kneeR', 0.25, 0.25, 1), [0, 0.25]];
    assert.equal(runPlayer('knees', timeline('kneeL', segs), { level }).score, 10, `${level} 10 下`);
  }
  // 碎步微抬 -> 0
  const lowSegs = [[0, 0.25], ...altReps(3, 'kneeL', 'kneeR', 0.25, 0.25, 0.35), [0, 0.25]];
  assert.equal(runPlayer('knees', timeline('kneeL', lowSegs)).score, 0, '碎步唔計');
  // 雙腳齊跳 -> 0
  const bothJump = [];
  for (let i = 0; i < 60; i++) {
    const k = i % 20 < 10 ? (i % 20) / 10 : (20 - (i % 20)) / 10;
    bothJump.push({ t: (i + 1) / 30, lm: standing({ liftL: 0.9 * k, liftR: 0.9 * k, airL: 0.14 * k, airR: 0.14 * k }) });
  }
  assert.equal(runPlayer('knees', bothJump).score, 0, '雙腳齊跳唔計');
  // 彎腰迎膝 -> 0
  const leanKnee = [];
  for (let i = 0; i < 60; i++) {
    const k = i % 30 < 15 ? (i % 30) / 15 : (30 - (i % 30)) / 15;
    leanKnee.push({ t: (i + 1) / 30, lm: standing({ liftL: 0.9 * k, airL: 0.14 * k, lean: 45 * k }) });
  }
  assert.equal(runPlayer('knees', leanKnee).score, 0, '彎腰迎膝唔計');
});

test('4. 企立交錯碰膝：左、右、左、右得 4；同側碰、只抬膝、重複錯邊不加分', () => {
  for (const level of LV) {
    const segs = [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', 0.4, 0.4, 1), [0, 0.25]];
    assert.equal(runPlayer('cross_crunch', timeline('crossCrunchL', segs), { level }).score, 4, `${level} 4 下`);
  }
  // 同側相碰 -> 0
  const sameSide = [];
  for (let i = 0; i < 60; i++) {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    sameSide.push({ t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', sameSideCheat: true }) });
  }
  assert.equal(runPlayer('cross_crunch', sameSide, { moveForWarmup: crossCrunchPose }).score, 0, '同側相碰唔計');
  // 只抬膝唔轉肘 -> 0
  const kneeOnly = [];
  for (let i = 0; i < 60; i++) {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    kneeOnly.push({ t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', kneeOnly: true }) });
  }
  assert.equal(runPlayer('cross_crunch', kneeOnly, { moveForWarmup: crossCrunchPose }).score, 0, '只抬膝唔計');
  // 連續做左邊兩次再做右邊：第二下同側唔計且預期側維持右邊，跟住右邊計 2
  const repeatSide = timeline('crossCrunchL', [
    [0, 0.2], ...reps(1, 0.4, 0.4, 1),
    ...reps(1, 0.4, 0.4, 1), // wrong side (still L)
    [0, 0.1, 'crossCrunchR'], ...reps(1, 0.4, 0.4, 1),
    [0, 0.2],
  ]);
  const rr = runPlayer('cross_crunch', repeatSide);
  assert.equal(rr.score, 2);
  assert.ok(rr.events.some((e) => e.type === 'wrongSide'));
});

test('5. 紮馬撐住：有效 5 秒計時準確；企起、抬腳、跨步凍結並自動完結；不補回空檔與遮擋時間', () => {
  const frames = [];
  let t = 0;
  // Drop into squat hold and hold for 5.25s (0.25s acquire + 5.0s hold)
  for (let i = 0; i < 160; i++) {
    t += 1 / 30;
    frames.push({ t, lm: standing({ bend: 46 }) });
  }
  // Stand up for 0.5s -> triggers end
  for (let i = 0; i < 15; i++) {
    t += 1 / 30;
    frames.push({ t, lm: standing({ bend: 0 }) });
  }
  const r = runPlayer('squat_hold', frames, { moveForWarmup: () => standing({ bend: 0 }) });
  assert.ok(r.score >= 4.7 && r.score <= 5.3, `預期約 5.0s，實得 ${r.score}`);
  assert.equal(r.pl.counter.ended, true);

  // Brief occlusion (0.2s) recovers WITHOUT crediting missing gap
  const occ = [];
  t = 0;
  for (let i = 0; i < 75; i++) { t += 1 / 30; occ.push({ t, lm: standing({ bend: 46 }) }); } // 0.25 acquire + 2.25 hold
  for (let i = 0; i < 6; i++) { t += 1 / 30; occ.push({ t, lm: null }); } // 0.2s occlusion (<= 0.35s grace)
  for (let i = 0; i < 60; i++) { t += 1 / 30; occ.push({ t, lm: standing({ bend: 46 }) }); } // +2.0s hold
  const ro = runPlayer('squat_hold', occ, { moveForWarmup: () => standing({ bend: 0 }) });
  assert.equal(ro.pl.counter.ended, false);
  assert.ok(ro.score >= 3.9 && ro.score <= 4.35, `短暫遮擋不應補計空檔，實得 ${ro.score}`);

  // 2 fps slow device still accumulates verified time (dt = 0.5s <= 0.55s)
  const slow = [];
  t = 0;
  for (let i = 0; i < 12; i++) { t += 0.5; slow.push({ t, lm: standing({ bend: 46 }) }); }
  const rs = runPlayer('squat_hold', slow, { moveForWarmup: () => standing({ bend: 0 }) });
  assert.ok(rs.score >= 4.5 && rs.score <= 5.5, `2fps 耐力計時應正常，實得 ${rs.score}`);

  // 30s stale gap immediately terminates without adding 30s!
  const gap = [];
  t = 0;
  for (let i = 0; i < 45; i++) { t += 1 / 30; gap.push({ t, lm: standing({ bend: 46 }) }); }
  t += 30;
  gap.push({ t, lm: standing({ bend: 46 }) });
  const rg = runPlayer('squat_hold', gap, { moveForWarmup: () => standing({ bend: 0 }) });
  assert.equal(rg.pl.counter.ended, true);
  assert.ok(rg.score < 2.0, `30 秒空檔不得補計，實得 ${rg.score}`);
});

test('6. 金雞獨立：左右腳獨立 5 秒有效；雙腳落地、靠小腿借力、換腳、跳步均停錶', () => {
  for (const side of ['l', 'r']) {
    const frames = [];
    let t = 0;
    for (let i = 0; i < 160; i++) {
      t += 1 / 30;
      frames.push({ t, lm: balancePose(1, { side }) });
    }
    const r = runPlayer('single_leg_balance', frames, { moveForWarmup: () => standing({ armsOut: true }) });
    assert.ok(r.score >= 4.7 && r.score <= 5.3, `${side} 預期約 5s，實得 ${r.score}`);
  }
  // 靠小腿借力 -> 0 秒
  const cheat = Array.from({ length: 60 }, (_, i) => ({ t: (i + 1) / 30, lm: balancePose(1, { side: 'l', closeToCalf: true }) }));
  assert.equal(runPlayer('single_leg_balance', cheat, { moveForWarmup: () => standing({ armsOut: true }) }).score, 0, '靠小腿借力唔計');
  // 換腳 -> 停錶
  const swap = [];
  let t = 0;
  for (let i = 0; i < 60; i++) { t += 1 / 30; swap.push({ t, lm: balancePose(1, { side: 'l' }) }); }
  for (let i = 0; i < 15; i++) { t += 1 / 30; swap.push({ t, lm: balancePose(1, { side: 'r' }) }); }
  const rSwap = runPlayer('single_leg_balance', swap, { moveForWarmup: () => standing({ armsOut: true }) });
  assert.equal(rSwap.pl.counter.ended, true, '換腳應結束該段');
  assert.ok(rSwap.score < 2.2);
});

test('7. 企立風車觸腳：左右交替 4 下；同側觸腳、深蹲代替、未企直均為 0', () => {
  for (const level of LV) {
    const segs = [[0, 0.25], ...altReps(2, 'windmillL', 'windmillR', 0.4, 0.4, 1), [0, 0.25]];
    assert.equal(runPlayer('windmill', timeline('windmillL', segs), { level }).score, 4, `${level} 4 下`);
  }
  const sameFoot = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: windmillPose(k, { side: 'l', sameSideCheat: true }) };
  });
  assert.equal(runPlayer('windmill', sameFoot, { moveForWarmup: () => windmillPose(0) }).score, 0, '同側碰腳唔計');
  const squatSub = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: windmillPose(k, { side: 'l', squatCheat: true }) };
  });
  assert.equal(runPlayer('windmill', squatSub, { moveForWarmup: () => windmillPose(0) }).score, 0, '深蹲代替唔計');
  // 彎腰唔企直反覆左右揈手 -> 0
  const noStand = [];
  for (let i = 0; i < 90; i++) {
    const side = i % 30 < 15 ? 'l' : 'r';
    noStand.push({ t: (i + 1) / 30, lm: windmillPose(0.95, { side }) });
  }
  assert.equal(runPlayer('windmill', noStand, { moveForWarmup: () => windmillPose(0) }).score, 0, '未企直唔計');
});

test('8. 側弓步：左右交替 4 下；只擺頭、雙膝同屈、滑腳均為 0', () => {
  for (const level of LV) {
    const segs = [[0, 0.25], ...altReps(2, 'sideLungeL', 'sideLungeR', 0.4, 0.4, 1), [0, 0.25]];
    assert.equal(runPlayer('side_lunge', timeline('sideLungeL', segs), { level }).score, 4, `${level} 4 下`);
  }
  const makeLunge = (opts) => Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: sideLungePose(k, { side: 'l', ...opts }) };
  });
  assert.equal(runPlayer('side_lunge', makeLunge({ headOnlyCheat: true }), { moveForWarmup: () => sideLungePose(0) }).score, 0, '只擺頭唔計');
  assert.equal(runPlayer('side_lunge', makeLunge({ doubleKneeCheat: true }), { moveForWarmup: () => sideLungePose(0) }).score, 0, '雙膝同屈唔計');
  assert.equal(runPlayer('side_lunge', makeLunge({ slideCheat: true }), { moveForWarmup: () => sideLungePose(0) }).score, 0, '滑腳移腳唔計');
});

test('9. 對角出拳：左右交替 4 下；直拳、雙手齊揮、唔收手均為 0', () => {
  for (const level of LV) {
    const segs = [[0, 0.25], ...altReps(2, 'crossPunchL', 'crossPunchR', 0.35, 0.35, 1), [0, 0.25]];
    assert.equal(runPlayer('cross_punch', timeline('crossPunchL', segs), { level }).score, 4, `${level} 4 下`);
  }
  const makePunch = (opts) => Array.from({ length: 50 }, (_, i) => {
    const k = i < 15 ? i / 15 : i < 25 ? 1 : Math.max(0, 1 - (i - 25) / 15);
    return { t: (i + 1) / 30, lm: crossPunchPose(k, { side: 'l', ...opts }) };
  });
  assert.equal(runPlayer('cross_punch', makePunch({ straightCheat: true }), { moveForWarmup: () => crossPunchPose(0) }).score, 0, '直拳唔計');
  assert.equal(runPlayer('cross_punch', makePunch({ bothCheat: true }), { moveForWarmup: () => crossPunchPose(0) }).score, 0, '雙手齊揮唔計');
});

test('10. 深蹲跳：完整 5 下（落地企穩先加 1）；只蹲、只跳、單腳跳、跳出頂、缺幀跳格、未穩再跳均為 0', () => {
  const oneJump = (opts = {}) => {
    const seq = [];
    // descend 0->1 (12f), bottom (3f), takeoff+air 1->2 (10f), air hold (4f), land 2->3 (8f), settle (8f)
    for (let i = 1; i <= 12; i++) seq.push(squatJumpPose(i / 12, opts));
    for (let i = 0; i < 3; i++) seq.push(squatJumpPose(1, opts));
    for (let i = 1; i <= 10; i++) seq.push(squatJumpPose(1 + i / 10, opts));
    for (let i = 0; i < 4; i++) seq.push(squatJumpPose(2, opts));
    for (let i = 1; i <= 8; i++) seq.push(squatJumpPose(2 + i / 8, opts));
    for (let i = 0; i < 8; i++) seq.push(squatJumpPose(3, opts));
    return seq;
  };
  for (const level of LV) {
    const frames = [];
    let t = 0;
    for (let i = 0; i < 8; i++) { t += 1 / 30; frames.push({ t, lm: standing() }); }
    for (let r = 0; r < 5; r++) {
      for (const lm of oneJump()) { t += 1 / 30; frames.push({ t, lm }); }
    }
    const res = runPlayer('squat_jump', frames, { level });
    assert.equal(res.score, 5, `${level} 5 下`);
  }
  // 落地前得分仍為 0
  const halfJump = oneJump().slice(0, 27).map((lm, i) => ({ t: (i + 1) / 30, lm }));
  assert.equal(runPlayer('squat_jump', halfJump).score, 0, '未落地企穩前必須為 0');
  // 只蹲唔跳 -> 0
  assert.equal(runPlayer('squat_jump', timeline('squat', [[0, 0.2], ...reps(3), [0, 0.2]])).score, 0, '只蹲唔計');
  // 只跳唔蹲 -> 0
  const jumpOnly = [];
  for (let i = 0; i < 40; i++) {
    const jumpY = i >= 10 && i <= 20 ? 0.12 : 0;
    jumpOnly.push({ t: (i + 1) / 30, lm: standing({ jumpY }) });
  }
  assert.equal(runPlayer('squat_jump', jumpOnly).score, 0, '只跳唔計');
  // 單腳跳 -> 0
  const singleLeg = oneJump({ singleLeg: true }).map((lm, i) => ({ t: (i + 1) / 30, lm }));
  assert.equal(runPlayer('squat_jump', singleLeg).score, 0, '單腳跳唔計');
  // 跳出畫面頂 -> 0
  const outTop = oneJump({ outTop: true }).map((lm, i) => ({ t: (i + 1) / 30, lm }));
  assert.equal(runPlayer('squat_jump', outTop).score, 0, '跳出畫面頂唔計');
  // 空中出現大時間跳格 (>0.12s) -> 取消不補計
  const gapped = oneJump().map((lm, i) => ({ t: (i + 1) / 30 + (i > 22 ? 0.25 : 0), lm }));
  assert.equal(runPlayer('squat_jump', gapped).score, 0, '時間跳格唔計');
  // 空中持續 0.20s 無有效姿勢（每 40ms 送一個空姿勢）→ 必須取消不計分
  const missingAir = [];
  let tm = 0;
  const baseSeq = oneJump();
  for (let i = 0; i < baseSeq.length; i++) {
    tm += 1 / 30;
    missingAir.push({ t: tm, lm: baseSeq[i] });
    if (i === 27) {
      for (let g = 0; g < 5; g++) { tm += 0.04; missingAir.push({ t: tm, lm: null }); }
    }
  }
  assert.equal(runPlayer('squat_jump', missingAir).score, 0, '空中 0.20s 無姿勢空檔必須取消');
  // 重複／倒序時間戳不會重複計分
  const dup = [];
  let tt = 0;
  for (const lm of oneJump()) { tt += 1 / 30; dup.push({ t: tt, lm }); dup.push({ t: tt, lm }); }
  assert.equal(runPlayer('squat_jump', dup).score, 1, '重複時間戳只計 1');
});

test('追蹤與分區：同一 pose 不雙計；交叉歧義暫停；離開不轉旁人；點擊重鎖後須重新校準', () => {
  const t0 = createTracker({ zone: [0.5, 1.0001] });
  const t1 = createTracker({ zone: [0, 0.5] });
  const pLeft = { lm: standing({ cx: 0.75, s: 0.7 }), world: null };
  const pRight = { lm: standing({ cx: 0.25, s: 0.7 }), world: null };
  // Initial lock
  const r1 = assignPlayers([t0, t1], [pLeft, pRight], 1.0);
  assert.equal(r1[0].index, 0);
  assert.equal(r1[1].index, 1);
  // Permuted array indices still track same players without swapping!
  const r2 = assignPlayers([t0, t1], [pRight, pLeft], 1.1);
  assert.equal(r2[0].index, 1);
  assert.equal(r2[1].index, 0);
  // Single pose only assigned once
  const rSingle = assignPlayers([t0, t1], [pLeft], 1.2);
  assert.equal(rSingle.filter((r) => r.index >= 0).length, 1);

  // Player leaves for 2s -> lost; returning/replacement person squatting without standing to recalibrate scores 0,
  // auto-relocks after ~0.9s with needsRecal=true, and manual click-to-relock still works immediately
  const bystander = { lm: standing({ cx: 0.2, s: 0.7 }), world: null };
  const sess = createSession({ exercise: 'squat', playerCount: 1, mode: 'free' });
  let t = 0;
  for (let i = 0; i < 160; i++) { t += 1 / 30; sess.step([{ lm: standing({ cx: 0.65, s: 0.7 }), world: null }], t); }
  assert.equal(sess.phase, 'play');
  for (let i = 0; i < 65; i++) {
    t += 1 / 30;
    sess.step([], t);
  }
  assert.equal(sess.players[0].tracker.lost, true);
  // Continuous squatting person does NOT score without standing upright to recalibrate
  for (let i = 0; i < 45; i++) {
    t += 1 / 30;
    const k = i < 15 ? i / 15 : i < 25 ? 1 : Math.max(0, 1 - (i - 25) / 15);
    sess.step([{ lm: standing({ cx: 0.65, s: 0.7, bend: 48 * k }), world: null }], t);
  }
  assert.equal(sess.players[0].score, 0, '失蹤後重鎖未完成企直校準前不應得分');
  assert.equal(sess.players[0].needsRecal, true, '自動重鎖後必須先重新校準');
  // Click to relock bystander -> triggers recalibration
  const changed = sess.selectAt(0.2, 0.55, [bystander], t);
  assert.deepEqual(changed, [0]);
  assert.equal(sess.players[0].needsRecal, true, '手動重鎖後必須先重新校準');
});

test('v1.1 追蹤穩定性（A1/A2）：軀幹配對在 30fps 及 5fps 開合跳／風車／深蹲跳不失鎖；重疊雙骨架去重且不永久 lost', () => {
  // 5fps Jumping Jack: full arm raise + wide leg spread must NOT lose lock
  for (const fps of [30, 5]) {
    const jackFrames = timeline('jack', [[0, 0.4], ...reps(5, 0.5, 0.5, 1, 0.2), [0, 0.4]], { fps });
    const r = runPlayer('jack', jackFrames, { level: 'easy' });
    assert.equal(r.pl.tracker.lost, false, `jack ${fps}fps 不應失鎖`);
    assert.equal(r.score, 5, `jack ${fps}fps 應計 5 下`);
  }
  // 5fps Windmill: deep bend + arm reach must NOT lose lock
  for (const fps of [30, 5]) {
    const wmFrames = timeline('windmillL', [[0, 0.4], ...altReps(2, 'windmillL', 'windmillR', 0.6, 0.6, 1), [0, 0.4]], { fps });
    const r = runPlayer('windmill', wmFrames, { level: 'easy', moveForWarmup: () => windmillPose(0) });
    assert.equal(r.pl.tracker.lost, false, `windmill ${fps}fps 不應失鎖`);
    assert.equal(r.score, 4, `windmill ${fps}fps 應計 4 下`);
  }
  // 5fps Squat must NOT lose lock
  const sq5 = runPlayer('squat', timeline('squat', [[0, 0.4], ...reps(5, 0.6, 0.6, 1, 0.2), [0, 0.4]], { fps: 5 }), { level: 'easy' });
  assert.equal(sq5.pl.tracker.lost, false, 'squat 5fps 不應失鎖');
  assert.equal(sq5.score, 5, 'squat 5fps 應計 5 下');

  // 5fps Squat Jump: separate per-frame lock assertion AND scoring assertion (matching test title)
  {
    const plJ5 = createPlayer({ exercise: 'squat_jump', level: 'easy' });
    let tj = 0;
    for (let i = 0; i < 8; i++) {
      tj += 1 / 5;
      plJ5.update([{ lm: standing(), world: null }], tj, 1, 'ready');
    }
    plJ5.resetForPlay();
    for (let i = 0; i < 5; i++) {
      tj += 1 / 5;
      const r = plJ5.update([{ lm: standing(), world: null }], tj, 1, 'play');
      assert.equal(r.lost, false, `squat_jump 5fps 準備幀 ${i} 不應失鎖`);
      assert.equal(r.trackState, 'locked', `squat_jump 5fps 準備幀 ${i} 應維持鎖定`);
    }
    const keys5 = [0.4, 1.0, 1.0, 1.5, 2.0, 2.6, 3.0, 3.0, 3.0];
    for (let rep = 0; rep < 3; rep++) {
      for (const [fi, k] of keys5.entries()) {
        tj += 1 / 5;
        const r = plJ5.update([{ lm: squatJumpPose(k), world: null }], tj, 1, 'play');
        assert.equal(r.lost, false, `squat_jump 5fps 第 ${rep + 1} 下幀 ${fi} 不應失鎖`);
        assert.equal(r.trackState, 'locked', `squat_jump 5fps 第 ${rep + 1} 下幀 ${fi} 應維持鎖定`);
        assert.equal(r.index, 0, `squat_jump 5fps 第 ${rep + 1} 下幀 ${fi} 應鎖定索引 0`);
      }
    }
    assert.equal(plJ5.score, 3, `squat_jump 5fps 應準確計 3 下，實得 ${plJ5.score}`);
  }

  // Overlapping duplicate skeletons (same person detected twice by MediaPipe) -> deduped, never lost, no double count
  const dupLm = (lm) => lm.map((p) => ({ x: p.x + 0.015, y: p.y + 0.012, z: p.z, visibility: Math.max(0.2, (p.visibility ?? 0.99) * 0.72) }));
  const ded = dedupePoses([
    { lm: standing({ cx: 0.5, visibility: 0.95 }), world: null },
    { lm: dupLm(standing({ cx: 0.5, visibility: 0.95 })), world: null },
  ]);
  assert.equal(ded.length, 1, '同人重疊雙骨架應去重為 1');
  assert.deepEqual(ded[0].absorbed, [1]);

  const plDup = createPlayer({ exercise: 'squat', level: 'standard' });
  let t = 0;
  for (let i = 0; i < 15; i++) {
    t += 1 / 30;
    const baseLm = standing({ cx: 0.5 });
    plDup.update([{ lm: baseLm, world: null }, { lm: dupLm(baseLm), world: null }], t, 1, 'ready');
  }
  plDup.resetForPlay();
  const sqSeq = timeline('squat', [[0, 0.2], ...reps(4), [0, 0.2]]);
  for (const fr of sqSeq) {
    const r = plDup.update([{ lm: fr.lm, world: null }, { lm: dupLm(fr.lm), world: null }], t + fr.t, 1, 'play');
    assert.equal(r.lost, false, '重疊雙骨架不可令鎖定變 lost');
  }
  assert.equal(plDup.score, 4, '重疊雙骨架應準確計 4 下、不重複計分');

  // Ambiguous frame skips frame without immediately permanently losing lock
  const tr = createTracker();
  tr.update([{ lm: standing({ cx: 0.5 }), world: null }], 1.0);
  const amb = tr.miss(1.05, { ambiguous: true });
  assert.equal(amb.lost, false, '單幀曖昧不可即時永久 lost');
  assert.equal(amb.trackState, 'grace');
  const rec = tr.update([{ lm: standing({ cx: 0.5 }), world: null }], 1.1);
  assert.equal(rec.lost, false);
  assert.equal(rec.index, 0);
});

test('v1.1 自動重鎖與防旁人搶位（A3）：離開 2 秒回來自動重鎖保留分數；鎖定者在場時旁人走近不可搶位', () => {
  // 1. Solo leaves 2s and returns -> auto-relocks (~0.9s), recalibrates (~0.45s), keeps score and continues
  const sess = createSession({ exercise: 'squat', level: 'standard', playerCount: 1, mode: 'free' });
  let t = 0;
  const stepPose = (poses, frames = 1) => {
    for (let i = 0; i < frames; i++) { t += 1 / 30; sess.step(poses, t); }
  };
  stepPose([{ lm: standing({ cx: 0.5 }), world: null }], 150); // ready + countdown -> play
  assert.equal(sess.phase, 'play');
  // Score 2 squats
  for (const fr of timeline('squat', [[0, 0.1], ...reps(2), [0, 0.1]])) {
    stepPose([{ lm: fr.lm, world: null }]);
  }
  assert.equal(sess.players[0].score, 2);
  // Leave completely for 2.0s -> lost
  stepPose([], 62);
  assert.equal(sess.players[0].tracker.lost, true);
  // Return and stand straight for 1.6s (0.9s auto-relock + 0.45s recalibration)
  stepPose([{ lm: standing({ cx: 0.5 }), world: null }], 50);
  assert.equal(sess.players[0].tracker.lost, false, '返回後應自動重新鎖定');
  assert.equal(sess.players[0].needsRecal, false, '企直半秒後應完成重新校準');
  assert.equal(sess.players[0].score, 2, '自動重鎖應保留原本分數');
  // Do 2 more squats -> total 4
  for (const fr of timeline('squat', [[0, 0.1], ...reps(2), [0, 0.2]])) {
    stepPose([{ lm: fr.lm, world: null }]);
  }
  assert.equal(sess.players[0].score, 4, '自動重鎖後可繼續計分到 4');

  // 2. Bystander walks to center while locked player is STILL in frame -> CANNOT steal lock or score
  const sessBy = createSession({ exercise: 'squat', level: 'standard', playerCount: 1, mode: 'free' });
  t = 0;
  for (let i = 0; i < 150; i++) {
    t += 1 / 30;
    sessBy.step([{ lm: standing({ cx: 0.68, s: 0.72 }), world: null }], t);
  }
  assert.equal(sessBy.phase, 'play');
  // Locked player stands still at cx=0.68 while bystander walks right to center (0.50 -> 0.54) and squats 3 times!
  const bySquats = timeline('squat', [[0, 0.1], ...reps(3, 0.35, 0.35), [0, 0.2]], { opts: { cx: 0.50, s: 0.75 } });
  for (const fr of bySquats) {
    t += 1 / 30;
    sessBy.step([
      { lm: fr.lm, world: null }, // bystander put first in array to test order-independence
      { lm: standing({ cx: 0.68, s: 0.72 }), world: null },
    ], t);
  }
  assert.equal(sessBy.players[0].score, 0, '鎖定者在場時旁人走到中間深蹲不可搶位得分');
  assert.equal(sessBy.players[0].tracker.lost, false);
});

test('v1.1 遮擋寬限（A4）、寬鬆取景與提示延遲（A5）、耐力短暫失姿寬限（B2）', () => {
  // A4: 0.50s occlusion mid-squat (<= 0.70s) preserves rep progress; 0.90s cancels rep
  const makeMidOccSquat = (occSecs) => {
    const out = [];
    let t = 0;
    const add = (lm, n = 1) => { for (let i = 0; i < n; i++) { t += 1 / 30; out.push({ t, lm }); } };
    add(standing(), 10);
    for (let i = 1; i <= 15; i++) add(standing({ bend: 48 * (i / 15) }));
    add(standing({ bend: 48 }), 3);
    add(null, Math.round(occSecs * 30));
    for (let i = 15; i >= 0; i--) add(standing({ bend: 48 * (i / 15) }));
    add(standing(), 10);
    return out;
  };
  assert.equal(runPlayer('squat', makeMidOccSquat(0.50)).score, 1, '≤0.6s 短暫遮擋應保留該下進度');
  assert.equal(runPlayer('squat', makeMidOccSquat(0.90)).score, 0, '>0.7s 長時間遮擋應取消該下且不補計');

  // A5: Calibration strict (vis 0.36 fails ready) vs Play lenient (vis 0.36 succeeds) + hint delay > 0.5s
  const pl = createPlayer({ exercise: 'squat', level: 'easy' });
  const lowVisPose = standing();
  lowVisPose[27].visibility = 0.36; lowVisPose[28].visibility = 0.36;
  const rReady = pl.update([{ lm: lowVisPose, world: null }], 0.1, 1, 'ready');
  assert.equal(rReady.m.ok, false, '校準階段腳踝可見度 0.36 應嚴格拒絕');
  // Calibrate with good pose then play with 0.36 ankle visibility
  let t = 0.2;
  for (let i = 0; i < 15; i++) { t += 1 / 30; pl.update([{ lm: standing(), world: null }], t, 1, 'ready'); }
  pl.resetForPlay();
  for (const fr of timeline('squat', [[0, 0.2], ...reps(2), [0, 0.2]])) {
    const lm = fr.lm.map((p, idx) => (idx === 27 || idx === 28 ? { ...p, visibility: 0.36 } : p));
    pl.update([{ lm, world: null }], t + fr.t, 1, 'play');
  }
  assert.equal(pl.score, 2, '遊戲中腳踝可見度 0.36 應仍可準確計數');
  // Missing hint delay: at 0.30s continuous missing -> delayedHint is null; at 0.65s -> delayedHint shown
  const badPose = standing();
  for (const j of [25, 26, 27, 28, 29, 30, 31, 32]) badPose[j].visibility = 0.05;
  let lastRes = null;
  const tStart = t + 5;
  for (let i = 1; i <= 9; i++) lastRes = pl.update([{ lm: badPose, world: null }], tStart + i / 30, 1, 'play');
  assert.equal(lastRes.delayedHint, null, '缺失未達 0.5 秒不應顯示提示');
  for (let i = 10; i <= 24; i++) lastRes = pl.update([{ lm: badPose, world: null }], tStart + i / 30, 1, 'play');
  assert.ok(lastRes.delayedHint, '連續缺失超過 0.5 秒後應顯示提示');

  // B2: Hold exercises brief bad posture (0.30s < 0.45s) recovers without stopping AND without crediting bad interval
  for (const [ex, goodFn, warmFn] of [
    ['squat_hold', () => standing({ bend: 46 }), () => standing({ bend: 0 })],
    ['single_leg_balance', () => balancePose(1, { side: 'l' }), () => standing({ armsOut: true })],
  ]) {
    const frames = [];
    let th = 0;
    for (let i = 0; i < 70; i++) { th += 1 / 30; frames.push({ t: th, lm: goodFn() }); } // ~0.25 acq + ~2.08s hold
    for (let i = 0; i < 9; i++) { th += 1 / 30; frames.push({ t: th, lm: warmFn() }); }  // 0.30s brief wobble
    for (let i = 0; i < 60; i++) { th += 1 / 30; frames.push({ t: th, lm: goodFn() }); } // +2.0s hold
    const r = runPlayer(ex, frames, { moveForWarmup: warmFn });
    assert.equal(r.pl.counter.ended, false, `${ex} 0.30s 短暫失姿不應停錶`);
    assert.ok(r.score >= 3.8 && r.score <= 4.25, `${ex} 寬限時間不計秒（預期約 4.0s，實得 ${r.score}）`);
  }
});

test('回合與結算：倒數失姿退回預備；目標同幀達標判平手；雙人耐力一方失姿另一方繼續；只結算一次', () => {
  // Countdown abort
  const sAbort = createSession({ exercise: 'squat', playerCount: 1, mode: 'free' });
  let t = 0;
  for (let i = 0; i < 55; i++) { t += 1 / 30; sAbort.step([{ lm: standing(), world: null }], t); }
  assert.equal(sAbort.phase, 'countdown');
  // Bend down during countdown -> aborts back to ready
  t += 1 / 30;
  sAbort.step([{ lm: standing({ bend: 45 }), world: null }], t);
  assert.equal(sAbort.phase, 'ready');

  // Same-frame simultaneous target tie (target = 1)
  const sTie = createSession({ exercise: 'squat', playerCount: 2, mode: 'target', limit: 1 });
  t = 0;
  const pL = (b = 0) => ({ lm: standing({ cx: 0.75, s: 0.7, bend: b }), world: null });
  const pR = (b = 0) => ({ lm: standing({ cx: 0.25, s: 0.7, bend: b }), world: null });
  for (let i = 0; i < 150; i++) { t += 1 / 30; sTie.step([pL(0), pR(0)], t); }
  assert.equal(sTie.phase, 'play');
  for (let i = 1; i <= 15; i++) { t += 1 / 30; sTie.step([pL(48 * i / 15), pR(48 * i / 15)], t); }
  for (let i = 0; i < 4; i++) { t += 1 / 30; sTie.step([pL(48), pR(48)], t); }
  for (let i = 15; i >= 0; i--) { t += 1 / 30; sTie.step([pL(48 * i / 15), pR(48 * i / 15)], t); }
  for (let i = 0; i < 5; i++) { t += 1 / 30; sTie.step([pL(0), pR(0)], t); }
  assert.equal(sTie.phase, 'ended');
  assert.equal(sTie.outcome.winner, -1, '同一有效幀同時達標應判平手');
  const firstOut = sTie.outcome;
  assert.equal(sTie.finishNow('重複結算'), firstOut, '結算只可寫入一次');

  // 2P Hold endurance: P1 drops out, P0 keeps accumulating until P0 drops out
  const sHold = createSession({ exercise: 'squat_hold', playerCount: 2, mode: 'endurance' });
  t = 0;
  for (let i = 0; i < 150; i++) { t += 1 / 30; sHold.step([pL(0), pR(0)], t); }
  assert.equal(sHold.phase, 'play');
  for (let i = 0; i < 90; i++) { t += 1 / 30; sHold.step([pL(46), pR(46)], t); } // both hold ~2.75s
  for (let i = 0; i < 60; i++) { t += 1 / 30; sHold.step([pL(46), pR(0)], t); }  // P1 stands up, P0 continues +2s
  assert.equal(sHold.phase, 'play', '一方失姿時另一方應繼續');
  assert.equal(sHold.players[1].counter.ended, true);
  assert.equal(sHold.players[0].counter.ended, false);
  for (let i = 0; i < 15; i++) { t += 1 / 30; sHold.step([pL(0), pR(0)], t); }
  assert.equal(sHold.phase, 'ended');
  assert.equal(sHold.outcome.winner, 0);
  assert.ok(sHold.outcome.scores[0] > sHold.outcome.scores[1] + 1.5);

  // Hold no-start timeout: solo standing still > 10s must settle cleanly as ended ('逾時未開始')
  const sTimeout = createSession({ exercise: 'squat_hold', playerCount: 1, mode: 'endurance' });
  t = 0;
  for (let i = 0; i < 150; i++) { t += 1 / 30; sTimeout.step([{ lm: standing(), world: null }], t); }
  assert.equal(sTimeout.phase, 'play');
  for (let i = 0; i < 330; i++) { t += 1 / 30; sTimeout.step([{ lm: standing(), world: null }], t); }
  assert.equal(sTimeout.phase, 'ended', '耐力模式逾時未開始必須自動結算');
  assert.equal(sTimeout.outcome.scores[0], 0);
  assert.equal(sTimeout.outcome.endReasons[0], '逾時未開始');
});

test('儲存隔離：清除站立運動紀錄不影響舊版 sport-arena: 鍵；資料損壞時安全降級', () => {
  const mem = new Map([
    ['sport-arena:board', JSON.stringify({ squat: [{ name: '舊紀錄', v: 99 }] })],
    [`${STORAGE_PREFIX}board:v1`, '{corrupt json'],
  ]);
  const fake = {
    get length() { return mem.size; },
    key: (i) => [...mem.keys()][i],
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  const st = createStorage(fake);
  assert.deepEqual(st.read('board', {}), {});
  st.write('board', { squat: [{ name: '新', v: 10 }] });
  st.clearAllScoped();
  assert.equal(mem.has(`${STORAGE_PREFIX}board:v1`), false);
  assert.equal(mem.get('sport-arena:board'), JSON.stringify({ squat: [{ name: '舊紀錄', v: 99 }] }));
});

test('本地模型與 WASM 雜湊與清單完全一致', () => {
  for (const [rel, expected] of Object.entries(ASSET_HASHES)) {
    const abs = new URL(`../${rel}`, import.meta.url);
    const actual = createHash('sha256').update(readFileSync(abs)).digest('hex');
    assert.equal(actual, expected, `${rel} SHA-256 不符`);
  }
});

test('v1.1 重做回歸：旁人橫過鎖定者（不同大小／陣列順序／短暫遮擋）、重疊貼近深蹲、等距候選均不可搶鎖或代計分', () => {
  // 1. Opus crossing matrix: bystander walks 0.15 -> 0.85 at 0.4/s across locked player at 0.5 (s=0.75), then squats 3x
  const crossingCases = [
    { name: '旁人較近鏡頭無遮擋 (s=0.95)', byS: 0.95, order: 'byFirst', occlude: false, dropVis: false },
    { name: '旁人較近鏡頭遮擋0.3s (s=0.95)', byS: 0.95, order: 'byFirst', occlude: true, dropVis: false },
    { name: '旁人較小無遮擋 (s=0.60)', byS: 0.60, order: 'byFirst', occlude: false, dropVis: false },
    { name: '同大小旁人排前無遮擋', byS: 0.75, order: 'byFirst', occlude: false, dropVis: false },
    { name: '同大小玩家排前無遮擋', byS: 0.75, order: 'plFirst', occlude: false, dropVis: false },
    { name: '同大小陣列順序交替', byS: 0.75, order: 'alt', occlude: false, dropVis: false },
    { name: '同大小重疊時玩家可見度下降', byS: 0.75, order: 'byFirst', occlude: false, dropVis: true },
    { name: '同大小重疊時遮擋0.3s', byS: 0.75, order: 'byFirst', occlude: true, dropVis: false },
  ];
  for (const tc of crossingCases) {
    const sess = createSession({ exercise: 'squat', level: 'easy', playerCount: 1, mode: 'free' });
    let t = 0;
    for (let i = 0; i < 150; i++) {
      t += 1 / 30;
      sess.step([{ lm: standing({ cx: 0.5, s: 0.75 }), world: null }], t);
    }
    assert.equal(sess.phase, 'play');
    // 0.15 -> 0.85 at 0.4/s (1.75s = 53 frames at 30fps)
    for (let i = 0; i <= 53; i++) {
      t += 1 / 30;
      const byX = 0.15 + (0.70 * i) / 53;
      const overlap = Math.abs(byX - 0.5) < 0.06;
      const byPose = { lm: standing({ cx: byX, s: tc.byS, visibility: 0.99 }), world: null };
      const plPose = { lm: standing({ cx: 0.5, s: 0.75, visibility: overlap && tc.dropVis ? 0.45 : 0.95 }), world: null };
      let poses;
      if (overlap && tc.occlude) poses = [byPose];
      else if (tc.order === 'byFirst' || (tc.order === 'alt' && i % 2 === 0)) poses = [byPose, plPose];
      else poses = [plPose, byPose];
      sess.step(poses, t);
    }
    const lockAfterCross = sess.players[0].tracker.lockBox?.cx;
    assert.ok(Math.abs(lockAfterCross - 0.5) < 0.05, `${tc.name} 橫過後鎖定應留在 0.50，實得 ${lockAfterCross}`);
    for (const fr of timeline('squat', [[0, 0.1], ...reps(3), [0, 0.2]], { opts: { cx: 0.85, s: tc.byS } })) {
      t += 1 / 30;
      sess.step([{ lm: fr.lm, world: null }, { lm: standing({ cx: 0.5, s: 0.75 }), world: null }], t);
    }
    assert.equal(sess.players[0].score, 0, `${tc.name} 旁人深蹲 3 下不可令玩家加分`);
  }

  // 2. Opus dx=0.04 bystander squatting closely -> 0
  {
    const sess = createSession({ exercise: 'squat', level: 'easy', playerCount: 1, mode: 'free' });
    let t = 0;
    for (let i = 0; i < 150; i++) {
      t += 1 / 30;
      sess.step([{ lm: standing({ cx: 0.50, s: 0.75, visibility: 0.82 }), world: null }], t);
    }
    for (const fr of timeline('squat', [[0, 0.1], ...reps(4), [0, 0.2]], { opts: { cx: 0.54, s: 0.75, visibility: 0.99 } })) {
      t += 1 / 30;
      sess.step([{ lm: fr.lm, world: null }, { lm: standing({ cx: 0.50, s: 0.75, visibility: 0.82 }), world: null }], t);
    }
    assert.equal(sess.players[0].score, 0, '旁人緊貼 dx=0.04 深蹲不可加分');
  }

  // 3. Sol overlapping high-vis bystander walking 0.71 -> 0.506 then squatting 4x while vis=0.82 player stands at 0.50 -> 0
  {
    const sess = createSession({ exercise: 'squat', level: 'easy', playerCount: 1, mode: 'free' });
    let t = 0;
    for (let i = 0; i < 150; i++) {
      t += 1 / 30;
      sess.step([{ lm: standing({ cx: 0.50, s: 0.75, visibility: 0.82 }), world: null }], t);
    }
    for (let i = 0; i <= 30; i++) {
      t += 1 / 30;
      const byX = 0.71 - (0.204 * i) / 30;
      sess.step([
        { lm: standing({ cx: byX, s: 0.75, visibility: 0.99 }), world: null },
        { lm: standing({ cx: 0.50, s: 0.75, visibility: 0.82 }), world: null },
      ], t);
    }
    for (const fr of timeline('squat', [[0, 0.1], ...reps(4), [0, 0.2]], { opts: { cx: 0.506, s: 0.75, visibility: 0.99 } })) {
      t += 1 / 30;
      sess.step([
        { lm: fr.lm, world: null },
        { lm: standing({ cx: 0.50, s: 0.75, visibility: 0.82 }), world: null },
      ], t);
    }
    assert.equal(sess.players[0].score, 0, '高可見度旁人走近至 0.506 深蹲 4 下不可令原玩家得分');
  }

  // 4. Sol equidistant candidates (0.42 & 0.58 around 0.50) in assignPlayers -> ambiguous pause, lock unchanged
  {
    const tr = createTracker();
    assignPlayers([tr], [{ lm: standing({ cx: 0.50, s: 0.75 }), world: null }], 1.0);
    const res = assignPlayers([tr], [
      { lm: standing({ cx: 0.42, s: 0.75 }), world: null },
      { lm: standing({ cx: 0.58, s: 0.75 }), world: null },
    ], 1.2);
    assert.equal(res[0].index, -1, '等距候選必須略過本幀');
    assert.equal(res[0].ambiguous, true, '等距候選必須標記 ambiguous=true');
    assert.equal(res[0].lost, false, '等距候選不可即時變 lost');
    assert.ok(Math.abs(tr.lockBox.cx - 0.50) < 0.001, '等距候選不可更新鎖定位置');
  }
});

test('v1.1 重做回歸：10 款動作難度單調放寬掃描（15/20/24/30 fps × 7 速度）：輕鬆 ≥ 標準 ≥ 嚴格，零難度倒置', () => {
  const fpsList = [15, 20, 24, 30];
  const durList = [0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.60];
  const runAtFps = (ex, level, frames, warmupLm, fps) => {
    const pl = createPlayer({ exercise: ex, level });
    let t = 0;
    for (let i = 0; i < Math.max(10, Math.round(0.5 * fps)); i++) {
      t += 1 / fps;
      pl.update([{ lm: warmupLm, world: null }], t, 1, 'ready');
    }
    pl.resetForPlay();
    for (const fr of frames) pl.update([{ lm: fr.lm, world: null }], t + fr.t, 1, 'play');
    return pl.score;
  };
  const makeJumpSeq = (fps, dur) => {
    const frames = [];
    let t = 0;
    const pushPhase = (secs, fn) => {
      const n = Math.max(2, Math.round(secs * fps));
      for (let i = 1; i <= n; i++) { t += 1 / fps; frames.push({ t, lm: fn(i / n) }); }
    };
    pushPhase(0.25, () => standing());
    for (let r = 0; r < 4; r++) {
      pushPhase(dur, (u) => squatJumpPose(u));
      pushPhase(0.10, () => squatJumpPose(1));
      pushPhase(dur * 0.85, (u) => squatJumpPose(1 + u));
      pushPhase(0.14, () => squatJumpPose(2));
      pushPhase(dur * 0.7, (u) => squatJumpPose(2 + u));
      pushPhase(0.25, () => squatJumpPose(3));
    }
    return frames;
  };
  const sweepSpecs = [
    ['squat', () => standing(), (fps, d) => timeline('squat', [[0, 0.25], ...reps(4, d, d, 1, 0.12), [0, 0.25]], { fps })],
    ['jack', () => standing(), (fps, d) => timeline('jack', [[0, 0.25], ...reps(4, d, d, 1, 0.12), [0, 0.25]], { fps })],
    ['knees', () => standing(), (fps, d) => timeline('kneeL', [[0, 0.25], ...altReps(2, 'kneeL', 'kneeR', d, d, 1), [0, 0.25]], { fps })],
    ['cross_crunch', () => crossCrunchPose(0), (fps, d) => timeline('crossCrunchL', [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', d, d, 1), [0, 0.25]], { fps })],
    ['windmill', () => windmillPose(0), (fps, d) => timeline('windmillL', [[0, 0.25], ...altReps(2, 'windmillL', 'windmillR', d, d, 1), [0, 0.25]], { fps })],
    ['side_lunge', () => sideLungePose(0), (fps, d) => timeline('sideLungeL', [[0, 0.25], ...altReps(2, 'sideLungeL', 'sideLungeR', d, d, 1), [0, 0.25]], { fps })],
    ['cross_punch', () => crossPunchPose(0), (fps, d) => timeline('crossPunchL', [[0, 0.25], ...altReps(2, 'crossPunchL', 'crossPunchR', d, d, 1), [0, 0.25]], { fps })],
    ['squat_jump', () => standing(), (fps, d) => makeJumpSeq(fps, d)],
    ['squat_hold', () => standing(), (fps, d) => Array.from({ length: Math.round((2.0 + d * 4) * fps) }, (_, i) => ({ t: (i + 1) / fps, lm: standing({ bend: 46 }) }))],
    ['single_leg_balance', () => standing({ armsOut: true }), (fps, d) => Array.from({ length: Math.round((2.0 + d * 4) * fps) }, (_, i) => ({ t: (i + 1) / fps, lm: balancePose(1, { side: 'l' }) }))],
  ];

  for (const [ex, warmFn, seqFn] of sweepSpecs) {
    const isHold = EXERCISES[ex].kind === 'hold';
    const tol = isHold ? 0.05 : 0;
    let easyTotal = 0;
    for (const fps of fpsList) {
      for (const d of durList) {
        const frames = seqFn(fps, d);
        const sE = runAtFps(ex, 'easy', frames, warmFn(), fps);
        const sS = runAtFps(ex, 'standard', frames, warmFn(), fps);
        const sH = runAtFps(ex, 'strict', frames, warmFn(), fps);
        easyTotal += sE;
        assert.ok(sE + tol >= sS, `${ex} ${fps}fps d=${d}s 難度倒置：easy(${sE}) < standard(${sS})`);
        assert.ok(sS + tol >= sH, `${ex} ${fps}fps d=${d}s 難度倒置：standard(${sS}) < strict(${sH})`);
      }
    }
    if (!isHold) assert.equal(easyTotal, 112, `${ex} 預設 easy 應在全部 28 組（112 下）達到 100%，實得 ${easyTotal}/112`);
  }

  // Moderate-amplitude check (k=0.72) also strictly monotonic: easy >= standard >= strict
  for (const [ex, warmFn, frames] of [
    ['squat', () => standing(), timeline('squat', [[0, 0.25], ...reps(4, 0.4, 0.4, 0.72, 0.12), [0, 0.25]], { fps: 20 })],
    ['jack', () => standing(), timeline('jack', [[0, 0.25], ...reps(4, 0.4, 0.4, 0.72, 0.12), [0, 0.25]], { fps: 20 })],
    ['knees', () => standing(), timeline('kneeL', [[0, 0.25], ...altReps(2, 'kneeL', 'kneeR', 0.35, 0.35, 0.65), [0, 0.25]], { fps: 20 })],
    ['cross_crunch', () => crossCrunchPose(0), timeline('crossCrunchL', [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', 0.35, 0.35, 0.75), [0, 0.25]], { fps: 20 })],
    ['side_lunge', () => sideLungePose(0), timeline('sideLungeL', [[0, 0.25], ...altReps(2, 'sideLungeL', 'sideLungeR', 0.35, 0.35, 0.72), [0, 0.25]], { fps: 20 })],
  ]) {
    const sE = runAtFps(ex, 'easy', frames, warmFn(), 20);
    const sS = runAtFps(ex, 'standard', frames, warmFn(), 20);
    const sH = runAtFps(ex, 'strict', frames, warmFn(), 20);
    assert.ok(sE >= sS && sS >= sH, `${ex} 中等幅度應滿足 easy(${sE}) >= standard(${sS}) >= strict(${sH})`);
  }
});

test('v1.1 重做回歸：預設「輕鬆（easy）」難度下全部核心防作弊反例均為 0', () => {
  // Squat: bow + knee lifts -> 0 on easy
  const bow = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 40 ? 1 - (i - 20) / 20 : 0;
    return { t: (i + 1) / 30, lm: standing({ bend: 35 * k, lean: 72 * k }) };
  });
  assert.equal(runPlayer('squat', bow, { level: 'easy' }).score, 0, 'easy 深蹲彎腰');
  assert.equal(runPlayer('squat', timeline('kneeL', [[0, 0.3], ...reps(2), [0, 0.1, 'kneeR'], ...reps(2), [0, 0.3]]), { level: 'easy' }).score, 0, 'easy 深蹲抬腳');

  // Jack: arms-only, legs-only, single-arm, single-step, flat-slide -> 0 on easy
  const mkCycle = (fn) => {
    const out = []; let t = 0;
    for (let r = 0; r < 3; r++) for (let i = 0; i < 30; i++) {
      t += 1 / 30;
      const k = i < 12 ? i / 12 : i < 18 ? 1 : Math.max(0, 1 - (i - 18) / 10);
      out.push({ t, lm: fn(k) });
    }
    return out;
  };
  assert.equal(runPlayer('jack', mkCycle((k) => standing({ arm: 12 + 158 * k, spread: 8 })), { level: 'easy' }).score, 0, 'easy 開合跳只舉手');
  assert.equal(runPlayer('jack', mkCycle((k) => standing({ arm: 12, spread: 8 + 42 * k })), { level: 'easy' }).score, 0, 'easy 開合跳只開腳');
  assert.equal(runPlayer('jack', mkCycle((k) => standing({ armL: 12 + 158 * k, armR: 12, spread: 8 + 42 * k, jumpY: 0.06 * Math.sin(k * Math.PI) })), { level: 'easy' }).score, 0, 'easy 開合跳單臂');
  assert.equal(runPlayer('jack', mkCycle((k) => standing({ arm: 12 + 158 * k, spreadL: 8 + 65 * k, spreadR: 8, jumpY: 0.06 * Math.sin(k * Math.PI) })), { level: 'easy' }).score, 0, 'easy 開合跳單邊踏步');
  assert.equal(runPlayer('jack', mkCycle((k) => standing({ arm: 12 + 158 * k, spread: 8 + 42 * k, jumpY: 0 })), { level: 'easy' }).score, 0, 'easy 開合跳貼地滑');

  // Knees: both-feet jump + lean -> 0 on easy
  const bothJump = Array.from({ length: 60 }, (_, i) => {
    const k = i % 20 < 10 ? (i % 20) / 10 : (20 - (i % 20)) / 10;
    return { t: (i + 1) / 30, lm: standing({ liftL: 0.9 * k, liftR: 0.9 * k, airL: 0.14 * k, airR: 0.14 * k }) };
  });
  assert.equal(runPlayer('knees', bothJump, { level: 'easy' }).score, 0, 'easy 提腿雙腳齊跳');

  // Cross crunch: same-side + knee-only -> 0 on easy
  for (const opts of [{ sameSideCheat: true }, { kneeOnly: true }]) {
    const seq = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      return { t: (i + 1) / 30, lm: crossCrunchPose(k, { side: 'l', ...opts }) };
    });
    assert.equal(runPlayer('cross_crunch', seq, { level: 'easy', moveForWarmup: crossCrunchPose }).score, 0, `easy 交錯碰膝 ${JSON.stringify(opts)}`);
  }

  // Windmill, side_lunge, cross_punch, single_leg_balance, squat_jump anti-cheat on easy
  const wmSame = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: windmillPose(k, { side: 'l', sameSideCheat: true }) };
  });
  assert.equal(runPlayer('windmill', wmSame, { level: 'easy', moveForWarmup: () => windmillPose(0) }).score, 0, 'easy 風車同側');

  const slDbl = Array.from({ length: 60 }, (_, i) => {
    const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
    return { t: (i + 1) / 30, lm: sideLungePose(k, { side: 'l', doubleKneeCheat: true }) };
  });
  assert.equal(runPlayer('side_lunge', slDbl, { level: 'easy', moveForWarmup: () => sideLungePose(0) }).score, 0, 'easy 側弓步雙膝同屈');

  for (const opts of [{ straightCheat: true }, { bothCheat: true }]) {
    const seq = Array.from({ length: 50 }, (_, i) => {
      const k = i < 15 ? i / 15 : i < 25 ? 1 : Math.max(0, 1 - (i - 25) / 15);
      return { t: (i + 1) / 30, lm: crossPunchPose(k, { side: 'l', ...opts }) };
    });
    assert.equal(runPlayer('cross_punch', seq, { level: 'easy', moveForWarmup: () => crossPunchPose(0) }).score, 0, `easy 出拳 ${JSON.stringify(opts)}`);
  }

  const balCalf = Array.from({ length: 60 }, (_, i) => ({ t: (i + 1) / 30, lm: balancePose(1, { side: 'l', closeToCalf: true }) }));
  assert.equal(runPlayer('single_leg_balance', balCalf, { level: 'easy', moveForWarmup: () => standing({ armsOut: true }) }).score, 0, 'easy 金雞獨立靠小腿');
  assert.equal(runPlayer('squat_jump', timeline('squat', [[0, 0.2], ...reps(3), [0, 0.2]]), { level: 'easy' }).score, 0, 'easy 深蹲跳只蹲唔跳');
});

test('v1.1 建議優化：低幀率（6/8/10fps）深蹲跳準確計數；耐力固定低頻率與突發停格區分驗證', () => {
  // Low-FPS squat jump (6/8/10 fps) adapts maxFrameGap cleanly
  for (const fps of [6, 8, 10]) {
    const pl = createPlayer({ exercise: 'squat_jump', level: 'easy' });
    let t = 0;
    for (let i = 0; i < 10; i++) { t += 1 / fps; pl.update([{ lm: standing(), world: null }], t, 1, 'ready'); }
    pl.resetForPlay();
    for (let i = 0; i < 6; i++) { t += 1 / fps; pl.update([{ lm: standing(), world: null }], t, 1, 'play'); }
    for (let r = 0; r < 3; r++) {
      for (const k of [0.3, 0.7, 1.0, 1.0, 1.4, 2.0, 2.0, 2.5, 3.0, 3.0, 3.0]) {
        t += 1 / fps;
        pl.update([{ lm: squatJumpPose(k), world: null }], t, 1, 'play');
      }
    }
    assert.equal(pl.score, 3, `squat_jump ${fps}fps 應準確計 3 下，實得 ${pl.score}`);
  }

  // Hold low-frequency fixed interval (0.40s = 2.5fps) + recoverable temporary inference pause (1.20s / 1.80s)
  // vs true freeze (> holdStallTimeout 2.50s, e.g. 3.0s)
  for (const [ex, goodFn, warmFn] of [
    ['squat_hold', () => standing({ bend: 46 }), () => standing({ bend: 0 })],
    ['single_leg_balance', () => balancePose(1, { side: 'l' }), () => standing({ armsOut: true })],
  ]) {
    const slowFrames = [];
    let th = 0;
    for (let i = 0; i < 8; i++) { th += 0.40; slowFrames.push({ t: th, lm: goodFn() }); } // 0.4 acquire + 2.4s hold
    th += 1.20; // recoverable CPU inference stall (> 0.55s, <= 2.50s): pauses without ending, adds 0.0s!
    slowFrames.push({ t: th, lm: goodFn() });
    for (let i = 0; i < 4; i++) { th += 0.40; slowFrames.push({ t: th, lm: goodFn() }); } // +1.6s hold
    th += 1.80; // second recoverable stall: pauses without ending, adds 0.0s!
    slowFrames.push({ t: th, lm: goodFn() });
    for (let i = 0; i < 3; i++) { th += 0.40; slowFrames.push({ t: th, lm: goodFn() }); } // +1.2s hold
    const rOk = runPlayer(ex, slowFrames, { level: 'easy', moveForWarmup: warmFn });
    assert.equal(rOk.pl.counter.ended, false, `${ex} 可恢復的 1.2s/1.8s 推論延遲不應直接結算整局`);
    // Total verified time should be ~2.4 + 1.6 + 1.2 = 5.2s (NEVER crediting the 1.2s + 1.8s = 3.0s stall!)
    assert.ok(rOk.score >= 4.7 && rOk.score <= 5.6, `${ex} 推論暫停不應補計空檔（預期 ~5.2s，實得 ${rOk.score}）`);

    // True freeze (3.0s > holdStallTimeout 2.50s) MUST terminate immediately WITHOUT crediting the 3.0s gap
    const freezeFrames = [];
    th = 0;
    for (let i = 0; i < 6; i++) { th += 0.40; freezeFrames.push({ t: th, lm: goodFn() }); } // ~1.6s hold
    th += 3.00; // true freeze
    freezeFrames.push({ t: th, lm: goodFn() });
    const rFrz = runPlayer(ex, freezeFrames, { level: 'easy', moveForWarmup: warmFn });
    assert.equal(rFrz.pl.counter.ended, true, `${ex} 超過 holdStallTimeout (2.50s) 真正停格應結算`);
    assert.ok(rFrz.pl.counter.endReason?.includes('影像停止更新'), `${ex} 應註明影像停止更新`);
    assert.ok(rFrz.score <= 2.1, `${ex} 停格空檔 3.0s 必須計為 0 秒，實得 ${rFrz.score}`);

    // Steady slow loaded CPU (~1.25 fps, dt=0.80s) still acquires and credits verified frames cleanly, while 3.0s freeze still ends
    const slowCpu = [];
    th = 0;
    for (let i = 0; i < 4; i++) { th += 0.80; slowCpu.push({ t: th, lm: warmFn() }); } // waiting frames establish steady 0.80s cadence
    for (let i = 0; i < 8; i++) { th += 0.80; slowCpu.push({ t: th, lm: goodFn() }); } // acquire + ~4.8s hold
    const rSlowCpu = runPlayer(ex, slowCpu, { level: 'easy', moveForWarmup: warmFn });
    assert.equal(rSlowCpu.pl.counter.ended, false, `${ex} 穩定慢機 1.25fps 不應誤判停格或卡在待就位`);
    assert.ok(rSlowCpu.score >= 4.0 && rSlowCpu.score <= 5.8, `${ex} 穩定慢機 1.25fps 應準確累加有效秒數，實得 ${rSlowCpu.score}`);
  }
});

test('v1.1 重做2回歸：單腳／關鍵點遮擋凍結進度成對對照（無遮擋 vs 遮擋；全 10 款動作覆蓋）', () => {
  const hidePts = (lm, indices, vis = 0.10) => lm.map((p, i) => (indices.includes(i) ? { ...p, visibility: vis } : { ...p }));

  // 1. 深蹲（重現 Opus occ.mjs）：蹲底單腳踝 (28,30,32) vis=0.1/0.25/0.3 持續 0.15s 及 0.30s 不取消，仍計 3/3；
  //    遮擋期間不可完成計數；>0.70s 遮擋取消
  for (const level of ['easy', 'standard', 'strict']) {
    const baseSeq = timeline('squat', [[0, 0.25], ...reps(3, 0.45, 0.45, 1, 0.20), [0, 0.25]]);
    assert.equal(runPlayer('squat', baseSeq, { level }).score, 3, `squat ${level} 無遮擋應為 3/3`);
    for (const vis of [0.10, 0.25, 0.30]) {
      for (const durSec of [0.15, 0.30]) {
        const occFrames = Math.round(durSec * 30);
        // Mark bottom frames of each rep (k >= 0.99, first occFrames frames)
        let streak = 0;
        const occSeq = baseSeq.map((fr) => {
          if (fr.k >= 0.99) {
            streak++;
            if (streak <= occFrames) return { ...fr, lm: hidePts(fr.lm, [28, 30, 32], vis) };
          } else {
            streak = 0;
          }
          return fr;
        });
        assert.equal(runPlayer('squat', occSeq, { level }).score, 3, `squat ${level} 蹲底右腳踝 vis=${vis} 持續 ${durSec}s 應凍結不取消，得 3/3`);
      }
    }
    // Occluded during return-to-rest MUST NOT complete rep until visible again
    const plHoldRest = createPlayer({ exercise: 'squat', level });
    let t = 0;
    for (let i = 0; i < 15; i++) { t += 1 / 30; plHoldRest.update([{ lm: standing(), world: null }], t, 1, 'ready'); }
    plHoldRest.resetForPlay();
    for (const fr of timeline('squat', [[0, 0.2], [1, 0.45], [1, 0.15], [0, 0.45]])) {
      t += 1 / 30;
      const lm = fr.k < 0.25 ? hidePts(fr.lm, [28, 30, 32], 0.10) : fr.lm;
      plHoldRest.update([{ lm, world: null }], t, 1, 'play');
    }
    // Standing still with right foot hidden for 0.30s -> MUST still be 0 during occlusion!
    for (let i = 0; i < 9; i++) {
      t += 1 / 30;
      plHoldRest.update([{ lm: hidePts(standing(), [28, 30, 32], 0.10), world: null }], t, 1, 'play');
    }
    assert.equal(plHoldRest.score, 0, `squat ${level} 遮擋期間不可完成計數`);
    // Foot reappears grounded -> completes +1!
    for (let i = 0; i < 5; i++) {
      t += 1 / 30;
      plHoldRest.update([{ lm: standing(), world: null }], t, 1, 'play');
    }
    assert.equal(plHoldRest.score, 1, `squat ${level} 腳重新可見並貼地後應完成 +1`);

    // >0.70s (0.85s) single-foot occlusion at bottom MUST cancel rep -> 0/3
    const longOccSeq = timeline('squat', [[0, 0.2], [1, 0.45], [1, 0.90], [0, 0.45], [0, 0.2]]).map((fr) =>
      fr.k >= 0.99 ? { ...fr, lm: hidePts(fr.lm, [28, 30, 32], 0.10) } : fr
    );
    assert.equal(runPlayer('squat', longOccSeq, { level }).score, 0, `squat ${level} 超過 0.70s 遮擋應取消`);
  }

  // 2. 深蹲跳（重現 Sol independent.mjs jump + grace 成對對照）
  const makeJumpSeq = (n, { singleLeg = false, hideGrounded = false, preOccMode = null, preOccSecs = 0 } = {}) => {
    const out = [];
    let t = 0;
    const push = (lm) => { t += 1 / 30; out.push({ t, lm }); };
    for (let i = 0; i < 8; i++) push(standing());
    for (let r = 0; r < n; r++) {
      for (let i = 1; i <= 12; i++) {
        let lm = squatJumpPose(i / 12, { singleLeg });
        push(lm);
        if (i === 7 && preOccMode) {
          const nf = Math.round(preOccSecs * 30);
          for (let g = 0; g < nf; g++) {
            push(preOccMode === 'null' ? null : hidePts(lm, [28, 30, 32], 0.10));
          }
        }
      }
      for (let i = 0; i < 3; i++) push(squatJumpPose(1, { singleLeg }));
      for (let i = 1; i <= 10; i++) {
        let lm = squatJumpPose(1 + i / 10, { singleLeg });
        if (hideGrounded) lm = hidePts(lm, [28, 30, 32], 0.10);
        push(lm);
      }
      for (let i = 0; i < 4; i++) {
        let lm = squatJumpPose(2, { singleLeg });
        if (hideGrounded) lm = hidePts(lm, [28, 30, 32], 0.10);
        push(lm);
      }
      for (let i = 1; i <= 8; i++) push(squatJumpPose(2 + i / 8, { singleLeg }));
      for (let i = 0; i < 8; i++) push(squatJumpPose(3, { singleLeg }));
    }
    return out;
  };
  // Paired single-leg jump: visible vs hidden grounded foot -> BOTH 0!
  assert.equal(runPlayer('squat_jump', makeJumpSeq(3, { singleLeg: true, hideGrounded: false })).score, 0, '深蹲跳單腳跳（雙腳可見）應為 0');
  assert.equal(runPlayer('squat_jump', makeJumpSeq(3, { singleLeg: true, hideGrounded: true })).score, 0, '深蹲跳單腳跳（遮擋貼地腳 vis=0.10）仍必為 0');
  // Paired pre-takeoff grace: 0s occlusion vs 0.20s/0.45s occlusion during descending -> BOTH 1 (tracker not lost)!
  assert.equal(runPlayer('squat_jump', makeJumpSeq(1)).score, 1, '深蹲跳無遮擋應得 1');
  for (const mode of ['null', 'foot']) {
    for (const dur of [0.20, 0.45]) {
      const r = runPlayer('squat_jump', makeJumpSeq(1, { preOccMode: mode, preOccSecs: dur }));
      assert.equal(r.pl.tracker.lost, false, `深蹲跳下蹲 ${dur}s (${mode}) 遮擋不應失鎖`);
      assert.equal(r.score, 1, `深蹲跳下蹲 ${dur}s (${mode}) 遮擋應凍結保留進度，得 1`);
    }
    assert.equal(runPlayer('squat_jump', makeJumpSeq(1, { preOccMode: mode, preOccSecs: 0.85 })).score, 0, `深蹲跳下蹲 0.85s (${mode}) 超時應取消`);
  }

  // 3. 紮馬撐住（重現 Sol independent.mjs hold-foot 成對對照 + 遮擋暫停計秒）
  const raisedHold = (hideRaised) => Array.from({ length: 160 }, (_, i) => {
    let lm = standing({ bend: 46 });
    lm[28].y -= 0.14; lm[30].y -= 0.14; lm[32].y -= 0.14;
    if (hideRaised) lm = hidePts(lm, [28, 30, 32], 0.10);
    return { t: (i + 1) / 30, lm };
  });
  assert.equal(runPlayer('squat_hold', raisedHold(false), { moveForWarmup: () => standing({ bend: 0 }) }).score, 0, '紮馬抬腳（可見）應為 0 秒');
  assert.equal(runPlayer('squat_hold', raisedHold(true), { moveForWarmup: () => standing({ bend: 0 }) }).score, 0, '紮馬抬腳（遮擋抬起腳 vis=0.10）仍必為 0 秒');
  // Valid squat_hold with 0.35s single-foot occlusion pauses without ending & credits 0s for occluded window
  {
    const frames = [];
    let t = 0;
    for (let i = 0; i < 75; i++) { t += 1 / 30; frames.push({ t, lm: standing({ bend: 46 }) }); } // 0.25 acq + ~2.25s hold
    for (let i = 0; i < 11; i++) { t += 1 / 30; frames.push({ t, lm: hidePts(standing({ bend: 46 }), [28, 30, 32], 0.10) }); } // ~0.37s occ
    for (let i = 0; i < 60; i++) { t += 1 / 30; frames.push({ t, lm: standing({ bend: 46 }) }); } // +2.0s hold
    const r = runPlayer('squat_hold', frames, { moveForWarmup: () => standing({ bend: 0 }) });
    assert.equal(r.pl.counter.ended, false, '紮馬 0.37s 單腳遮擋寬限內不停錶');
    assert.ok(r.score >= 3.9 && r.score <= 4.35, `紮馬遮擋期間不可計秒（預期 ~4.2s，實得 ${r.score}）`);
  }

  // 4. 金雞獨立成對對照：靠小腿借力（可見 vs 遮擋）均為 0；合法姿勢 0.35s 單腳遮擋暫停不計秒不停錶
  for (const hide of [false, true]) {
    const seq = Array.from({ length: 120 }, (_, i) => {
      let lm = balancePose(1, { side: 'l', closeToCalf: true });
      if (hide) lm = hidePts(lm, [27, 29, 31], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('single_leg_balance', seq, { moveForWarmup: () => standing({ armsOut: true }) }).score, 0, `金雞獨立靠小腿 hide=${hide} 應為 0`);
  }
  {
    const frames = [];
    let t = 0;
    for (let i = 0; i < 75; i++) { t += 1 / 30; frames.push({ t, lm: balancePose(1, { side: 'l' }) }); }
    for (let i = 0; i < 11; i++) { t += 1 / 30; frames.push({ t, lm: hidePts(balancePose(1, { side: 'l' }), [28, 30, 32], 0.10) }); }
    for (let i = 0; i < 60; i++) { t += 1 / 30; frames.push({ t, lm: balancePose(1, { side: 'l' }) }); }
    const r = runPlayer('single_leg_balance', frames, { moveForWarmup: () => standing({ armsOut: true }) });
    assert.equal(r.pl.counter.ended, false, '金雞獨立 0.37s 單腳遮擋不停錶');
    assert.ok(r.score >= 3.9 && r.score <= 4.35, `金雞獨立遮擋不計秒（實得 ${r.score}）`);
  }

  // 5-10. 其餘 6 款計次動作（開合跳、提腿、交錯碰膝、風車、側弓步、出拳）：
  //       (a) 反例＋遮擋仍為 0；(b) 合法動作短暫單點遮擋（0.20s <= 0.70s）凍結不取消仍滿分
  const injectBriefOcc = (seq, indices, occFrames = 6) => {
    let streak = 0;
    return seq.map((fr) => {
      if (fr.k >= 0.95) {
        streak++;
        if (streak <= occFrames) return { ...fr, lm: hidePts(fr.lm, indices, 0.10) };
      } else {
        streak = 0;
      }
      return fr;
    });
  };

  // 5. 開合跳：貼地滑開（可見 vs 遮擋右腳）均為 0；合法 3 下＋0.20s 腳踝遮擋仍得 3
  for (const hide of [false, true]) {
    const slide = Array.from({ length: 100 }, (_, i) => {
      const cy = i % 32;
      const k = cy < 12 ? cy / 12 : cy < 18 ? 1 : Math.max(0, 1 - (cy - 18) / 12);
      let lm = standing({ arm: 12 + 158 * k, spread: 8 + 42 * k, jumpY: 0 });
      if (hide && k > 0.3) lm = hidePts(lm, [28, 30, 32], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('jack', slide).score, 0, `開合跳貼地滑開 hide=${hide} 應為 0`);
  }
  const jackValid = timeline('jack', [[0, 0.25], ...reps(3, 0.45, 0.45, 1, 0.20), [0, 0.25]]);
  assert.equal(runPlayer('jack', jackValid).score, 3, '開合跳無遮擋應得 3');
  assert.equal(runPlayer('jack', injectBriefOcc(jackValid, [28, 30, 32], 6)).score, 3, '開合跳 0.20s 單腳遮擋應凍結得 3');

  // 6. 站立提腿：雙腳齊跳（可見 vs 遮擋右腳）均為 0；合法 4 下＋0.20s 遮擋仍得 4
  for (const hide of [false, true]) {
    const hop = Array.from({ length: 90 }, (_, i) => {
      const k = Math.max(0, Math.sin((i / 30) * Math.PI * 2));
      let lm = standing({ liftL: 0.9 * k, liftR: 0.9 * k, airL: 0.12 * k, airR: 0.12 * k });
      if (hide && k > 0.2) lm = hidePts(lm, [28, 30, 32], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('knees', hop).score, 0, `站立提腿雙腳齊跳 hide=${hide} 應為 0`);
  }
  const kneesValid = timeline('kneeL', [[0, 0.25], ...altReps(2, 'kneeL', 'kneeR', 0.35, 0.35, 1), [0, 0.25]]);
  assert.equal(runPlayer('knees', kneesValid).score, 4, '站立提腿無遮擋應得 4');
  assert.equal(runPlayer('knees', injectBriefOcc(kneesValid, [28, 30, 32], 6)).score, 4, '站立提腿 0.20s 單腳遮擋應凍結得 4');

  // 7. 企立交錯碰膝：同側碰（可見 vs 遮擋對側手踭）均為 0；合法 4 下＋0.20s 腳踝遮擋仍得 4
  for (const hide of [false, true]) {
    const same = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      let lm = crossCrunchPose(k, { side: 'l', sameSideCheat: true });
      if (hide && k > 0.3) lm = hidePts(lm, [14], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('cross_crunch', same, { moveForWarmup: () => crossCrunchPose(0) }).score, 0, `交錯碰膝同側碰 hide=${hide} 應為 0`);
  }
  const ccValid = timeline('crossCrunchL', [[0, 0.25], ...altReps(2, 'crossCrunchL', 'crossCrunchR', 0.4, 0.4, 1), [0, 0.25]]);
  assert.equal(runPlayer('cross_crunch', ccValid, { moveForWarmup: () => crossCrunchPose(0) }).score, 4, '交錯碰膝無遮擋應得 4');
  assert.equal(runPlayer('cross_crunch', injectBriefOcc(ccValid, [28, 30, 32], 6), { moveForWarmup: () => crossCrunchPose(0) }).score, 4, '交錯碰膝 0.20s 腳踝遮擋應凍結得 4');

  // 8. 企立風車觸腳：同側碰腳（可見 vs 遮擋手腕）均為 0；合法 4 下＋0.20s 腳踝遮擋仍得 4
  for (const hide of [false, true]) {
    const same = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      let lm = windmillPose(k, { side: 'l', sameSideCheat: true });
      if (hide && k > 0.3) lm = hidePts(lm, [15], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('windmill', same, { moveForWarmup: () => windmillPose(0) }).score, 0, `風車同側碰腳 hide=${hide} 應為 0`);
  }
  const wmValid = timeline('windmillL', [[0, 0.25], ...altReps(2, 'windmillL', 'windmillR', 0.4, 0.4, 1), [0, 0.25]]);
  assert.equal(runPlayer('windmill', wmValid, { moveForWarmup: () => windmillPose(0) }).score, 4, '風車無遮擋應得 4');
  assert.equal(runPlayer('windmill', injectBriefOcc(wmValid, [28, 30, 32], 6), { moveForWarmup: () => windmillPose(0) }).score, 4, '風車 0.20s 腳踝遮擋應凍結得 4');

  // 9. 側弓步：滑腳（可見 vs 遮擋滑動腳）均為 0；合法 4 下＋0.20s 腳踝遮擋仍得 4
  for (const hide of [false, true]) {
    const slide = Array.from({ length: 60 }, (_, i) => {
      const k = i < 20 ? i / 20 : i < 30 ? 1 : Math.max(0, 1 - (i - 30) / 20);
      let lm = sideLungePose(k, { side: 'l', slideCheat: true });
      if (hide && k > 0.2) lm = hidePts(lm, [27, 29, 31], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('side_lunge', slide, { moveForWarmup: () => sideLungePose(0) }).score, 0, `側弓步滑腳 hide=${hide} 應為 0`);
  }
  const slValid = timeline('sideLungeL', [[0, 0.25], ...altReps(2, 'sideLungeL', 'sideLungeR', 0.4, 0.4, 1), [0, 0.25]]);
  assert.equal(runPlayer('side_lunge', slValid, { moveForWarmup: () => sideLungePose(0) }).score, 4, '側弓步無遮擋應得 4');
  assert.equal(runPlayer('side_lunge', injectBriefOcc(slValid, [28, 30, 32], 6), { moveForWarmup: () => sideLungePose(0) }).score, 4, '側弓步 0.20s 腳踝遮擋應凍結得 4');

  // 10. 對角出拳：雙手齊揮（可見 vs 遮擋護手）均為 0；合法 4 下＋0.20s 手腕遮擋仍得 4
  for (const hide of [false, true]) {
    const both = Array.from({ length: 60 }, (_, i) => {
      const k = i < 18 ? i / 18 : i < 28 ? 1 : Math.max(0, 1 - (i - 28) / 18);
      let lm = crossPunchPose(k, { side: 'l', bothCheat: true });
      if (hide && k > 0.2) lm = hidePts(lm, [14, 16], 0.10);
      return { t: (i + 1) / 30, lm };
    });
    assert.equal(runPlayer('cross_punch', both, { moveForWarmup: () => crossPunchPose(0) }).score, 0, `對角出拳雙揮 hide=${hide} 應為 0`);
  }
  const cpValid = timeline('crossPunchL', [[0, 0.25], ...altReps(2, 'crossPunchL', 'crossPunchR', 0.4, 0.4, 1), [0, 0.25]]);
  assert.equal(runPlayer('cross_punch', cpValid, { moveForWarmup: () => crossPunchPose(0) }).score, 4, '對角出拳無遮擋應得 4');
  assert.equal(runPlayer('cross_punch', injectBriefOcc(cpValid, [16], 6), { moveForWarmup: () => crossPunchPose(0) }).score, 4, '對角出拳 0.20s 護手遮擋應凍結得 4');
});

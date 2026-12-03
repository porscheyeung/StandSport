// 真人影片與相片關鍵點回歸測試（鎖定舊版三款企立動作結果＋跨動作負例＋耐力相片驗證）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../tools/replay.mjs';
import { EXERCISES, EXERCISE_ORDER } from '../js/exercises.mjs';
import { createBaseline } from '../js/calibration.mjs';
import { makeFrame } from '../js/geometry.mjs';

const F = (n) => new URL(`./fixtures/landmarks/${n}.json`, import.meta.url).pathname;
const count = (file, ex, level, opts = {}) => replay(F(file), ex, { level, ...opts });
const still = (n) => {
  const d = JSON.parse(readFileSync(F(`still_${n}`), 'utf8'));
  const f = d.frames[0];
  return makeFrame(
    f.poses[0].map(([x, y, z, visibility]) => ({ x, y, z, visibility })),
    f.world[0].map(([x, y, z]) => ({ x, y, z })),
    d.aspect,
  );
};
const LV = ['easy', 'standard', 'strict'];

test('真人影片・開合跳：三級難度全部準確 6 下（中間波比跳不誤計）', () => {
  for (const l of LV) assert.equal(count('jack_burpee', 'jack', l).score, 6, l);
});

test('真人影片・深蹲（側面）：三級難度全部 6 下，彎腰擺壺鈴不計', () => {
  for (const l of LV) assert.equal(count('squat_raise', 'squat', l).score, 6, l);
});

test('真人影片・深蹲（側面剪影）：三級難度全部 3 下，彎腰執嘢報犯規不計', () => {
  for (const l of LV) {
    const r = count('squat_kb_side', 'squat', l);
    assert.equal(r.score, 3, l);
    if (l === 'standard') assert.ok(r.log.some((e) => e.type === 'fault'), '標準級彎腰應有犯規事件');
  }
});

test('真人相片・深蹲（正面）：企直及四分一蹲不到位，半蹲至水平到位', () => {
  for (const l of LV) {
    const base = createBaseline();
    const m = (n) => EXERCISES.squat.measure(still(n), base, l).ch[0];
    assert.ok(m('sq_stand').rest, l);
    assert.ok(m('sq_quarter').p < 0.35, l);
    if (l !== 'strict') assert.ok(m('sq_bottom').p >= 1, l);
  }
});

test('真人相片・站立提腿（正面）：膝頭到髖高到位；碎步不到位（右腳落返地即 rest）', () => {
  for (const l of LV) {
    const hi = EXERCISES.knees.measure(still('knee_high'), createBaseline(), l).ch;
    const lo = EXERCISES.knees.measure(still('knee_low'), createBaseline(), l).ch;
    assert.ok(Math.max(hi[0].p, hi[1].p) >= 1, `${l} 高`);
    assert.ok(Math.max(lo[0].p, lo[1].p) < 0.3 && lo[1].rest, `${l} 低`);
  }
});

test('真人相片・紮馬撐住（正面）：企直校準後蹲至大腿水平進入保持，企直或四分一蹲唔計', () => {
  for (const l of ['easy', 'standard']) {
    const base = createBaseline();
    const st = still('sq_stand');
    for (let i = 0; i < 5; i++) EXERCISES.squat_hold.measure(st, base, l);
    base.frozen = true;
    assert.equal(EXERCISES.squat_hold.measure(st, base, l).holding, false, `${l} 企直不應計`);
    assert.equal(EXERCISES.squat_hold.measure(still('sq_quarter'), base, l).holding, false, `${l} 四分一蹲不應計`);
    assert.equal(EXERCISES.squat_hold.measure(still('sq_bottom'), base, l).holding, true, `${l} 深蹲位應計時`);
  }
});

test('真人影片跨動作負例：地上動作（掌上壓、仰臥起坐）及不相關動作不會在 10 款站立動作誤計', () => {
  const floorClips = ['pushup_interval', 'pushup_home', 'situp_demo', 'situp_home'];
  for (const clip of floorClips) {
    for (const ex of EXERCISE_ORDER) {
      const r = count(clip, ex, 'standard');
      assert.equal(r.score, 0, `${clip} 不應在 ${ex} 誤計（得 ${r.score}）`);
    }
  }
  // 開合跳頭 2.8 秒不應被誤計為深蹲、站立提腿、交錯碰膝、風車、側弓步、出拳、深蹲跳
  for (const ex of ['squat', 'knees', 'cross_crunch', 'windmill', 'side_lunge', 'cross_punch', 'squat_jump']) {
    assert.equal(count('jack_burpee', ex, 'standard', { to: 2.8 }).score, 0, `開合跳不應在 ${ex} 誤計`);
  }
  // 深蹲片不應被誤計為開合跳、出拳、深蹲跳
  for (const ex of ['jack', 'cross_punch', 'squat_jump']) {
    assert.equal(count('squat_raise', ex, 'standard').score, 0, `深蹲不應在 ${ex} 誤計`);
  }
});

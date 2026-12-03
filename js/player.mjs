import { CONFIG, THRESHOLDS } from './config.mjs';
import { createBaseline } from './calibration.mjs';
import { createCompoundJumpCounter, createCounter, createHoldCounter } from './counter.mjs';
import { EXERCISES } from './exercises.mjs';
import { createSmoother, makeFrame } from './geometry.mjs';
import { createTracker } from './tracker.mjs';

export function createPlayer({ exercise, level = 'standard', zone = [0, 1], cfg = CONFIG, reacquire = false } = {}) {
  const ex = EXERCISES[exercise];
  if (!ex) throw new Error(`Unknown exercise: ${exercise}`);
  const tracker = createTracker({ zone, cfg, reacquire });
  const smoother = createSmoother(cfg.filter);
  const lowLat = createSmoother(cfg.lowLatFilter);

  const mkCounter = () => {
    if (ex.kind === 'hold') return createHoldCounter({ cfg });
    if (ex.strategy === 'compound_jump') return createCompoundJumpCounter({ cfg, th: THRESHOLDS[exercise] });
    return createCounter({
      channels: ex.channels,
      strategy: ex.strategy,
      minRep: THRESHOLDS[exercise].minRep ?? 0.25,
      cfg,
    });
  };

  const counter = mkCounter();
  let base = createBaseline();
  let ready = { since: null, done: false };
  let last = { m: null, lm: null, index: -1, lost: false, ambiguous: false, t: 0 };
  let lastT = null;
  let needsRecal = false;
  let recalSince = null;

  function applyTracked(tr, t, aspect, phase) {
    if (lastT !== null && t <= lastT) {
      return { m: last.m, lm: last.lm, events: [], index: last.index, lost: last.lost, ambiguous: last.ambiguous };
    }
    lastT = t;

    let m = null, lm = null;
    if (tr.pose) {
      const sm = smoother.push(tr.pose.lm, tr.pose.world, t);
      const ll = lowLat.push(tr.pose.lm, tr.pose.world, t);
      lm = sm.lm;
      const f = makeFrame(sm.lm, sm.world, aspect);
      const lf = makeFrame(ll.lm, ll.world, aspect);
      base.frozen = (phase === 'play' && ex.kind === 'hold' && !needsRecal);
      m = ex.measure(f, base, level, lf);
    } else {
      smoother.reset();
      lowLat.reset();
    }

    last = { m, lm, index: tr.index, lost: tr.lost, ambiguous: !!tr.ambiguous, t };
    let events = [];

    if (phase === 'ready') {
      if (m && m.ok && m.ready) {
        if (ready.since === null) ready.since = t;
        if (t - ready.since >= cfg.readySeconds) ready.done = true;
      } else if (!ready.done || !m || !m.ok) {
        ready = { since: null, done: false };
      }
    } else if (phase === 'play') {
      if (needsRecal) {
        if (m && m.ok && m.ready) {
          if (recalSince === null) recalSince = t;
          if (t - recalSince >= 0.45) {
            needsRecal = false;
            recalSince = null;
            events.push({ type: 'recalibrated', t });
          }
        } else {
          recalSince = null;
        }
      } else {
        events = counter.update(m, t);
      }
    }
    return { m, lm, events, index: tr.index, lost: tr.lost, ambiguous: !!tr.ambiguous };
  }

  return {
    ex, tracker, counter, zone,
    get base() { return base; },
    get score() { return ex.kind === 'hold' ? counter.seconds : counter.reps; },
    get last() { return last; },
    get needsRecal() { return needsRecal; },
    get readyProgress() {
      return ready.done ? 1 : ready.since === null ? 0 : Math.min(1, (last.t - ready.since) / cfg.readySeconds);
    },
    get isReady() { return ready.done; },
    resetReady() { ready = { since: null, done: false }; },
    resetForPlay() {
      counter.reset();
      base.balanceSupport = null;
      base.balanceSupportX = null;
      base.holdFeetX = null;
      base.footLiftFrames = 0;
      base.prevHipY = null;
      needsRecal = false;
      recalSince = null;
    },
    resetAll() {
      tracker.reset();
      smoother.reset();
      lowLat.reset();
      counter.reset();
      base = createBaseline();
      ready = { since: null, done: false };
      last = { m: null, lm: null, index: -1, lost: false, ambiguous: false, t: 0 };
      lastT = null;
      needsRecal = false;
      recalSince = null;
    },
    switched() {
      smoother.reset();
      lowLat.reset();
      if (ex.kind === 'hold') {
        // Ended hold segments stay ended; active ones end cleanly
        if (!counter.ended) counter.interrupt();
      } else {
        counter.interrupt();
      }
      base = createBaseline();
      ready = { since: null, done: false };
      needsRecal = true;
      recalSince = null;
    },
    updateTracked(tr, t, aspect, phase) {
      return applyTracked(tr, t, aspect, phase);
    },
    update(poses, t, aspect, phase, taken = []) {
      const tr = tracker.update(poses, t, { autoLock: phase !== 'ready' || ready.since !== null || ready.done, taken });
      return applyTracked(tr, t, aspect, phase);
    },
  };
}

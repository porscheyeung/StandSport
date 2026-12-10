import { CONFIG, THRESHOLDS } from './config.mjs';
import { createBaseline } from './calibration.mjs';
import { createCompoundJumpCounter, createCounter, createHoldCounter } from './counter.mjs';
import { EXERCISES } from './exercises.mjs';
import { createLandmarkStabilizer, createSideConsistency, createSmoother, makeFrame } from './geometry.mjs';
import { createTracker } from './tracker.mjs';

export function createPlayer({ exercise, level = 'standard', zone = [0, 1], cfg = CONFIG, reacquire = false } = {}) {
  const ex = EXERCISES[exercise];
  if (!ex) throw new Error(`Unknown exercise: ${exercise}`);
  const tracker = createTracker({ zone, cfg, reacquire });
  const smoother = createSmoother(cfg.filter);
  const lowLat = createSmoother(cfg.lowLatFilter);
  const sideConsistency = createSideConsistency();
  const stabilizer = createLandmarkStabilizer({ minVis: cfg.minVisPlay ?? 0.32 });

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
  let last = {
    m: null, lm: null, index: -1, absorbed: [],
    lost: false, ambiguous: false, relocking: false, trackState: 'unlocked',
    rawWeak: [], delayedHint: null, t: 0,
  };
  let lastT = null;
  let lastPoseT = null;
  let missingHintSince = null;
  let needsRecal = false;
  let recalSince = null;

  function resetFilters() {
    smoother.reset();
    lowLat.reset();
    sideConsistency.reset();
    stabilizer.reset();
  }

  function applyTracked(tr, t, aspect, phase) {
    if (lastT !== null && t <= lastT) {
      return {
        m: last.m, lm: last.lm, events: [], index: last.index, absorbed: last.absorbed,
        lost: last.lost, ambiguous: last.ambiguous, relocking: last.relocking,
        trackState: last.trackState, rawWeak: last.rawWeak, delayedHint: last.delayedHint,
      };
    }
    lastT = t;
    const events = [];

    if (tr.autoRelocked) {
      resetFilters();
      if (ex.kind === 'hold') {
        if (!counter.ended) counter.interrupt();
      } else {
        counter.interrupt();
      }
      base = createBaseline();
      needsRecal = true;
      recalSince = null;
      missingHintSince = null;
      events.push({ type: 'autoRelocked', t });
    }

    const playing = phase === 'play' && !needsRecal;
    let m = null, lm = null, rawWeak = [];
    if (tr.pose) {
      if (lastPoseT !== null && (t - lastPoseT) > 0.45) {
        resetFilters();
      }
      lastPoseT = t;

      // C2: Repair transient L<->R label swaps before smoothing
      const consistent = sideConsistency.apply(tr.pose.lm, tr.pose.world, t);
      // A5: Brief single-joint fallback during active play
      const stab = stabilizer.apply(consistent.lm, consistent.world, t, { playing });
      rawWeak = stab.rawWeak;

      const sm = smoother.push(stab.lm, stab.world, t);
      const ll = lowLat.push(stab.lm, stab.world, t);
      lm = sm.lm;
      const f = makeFrame(sm.lm, sm.world, aspect);
      const lf = makeFrame(ll.lm, ll.world, aspect);
      base.frozen = (phase === 'play' && ex.kind === 'hold' && !needsRecal);
      m = ex.measure(f, base, level, lf, { strict: !playing });
    } else if (lastPoseT !== null && (t - lastPoseT) > 0.45) {
      resetFilters();
    }

    // A5: Delay missing/occluded landmark hint during active play (> hintDelaySeconds, ~0.5s)
    let delayedHint = null;
    if (playing && m && (!m.ok || m.occluded)) {
      if (missingHintSince === null) missingHintSince = t;
      if (t - missingHintSince >= (cfg.hintDelaySeconds ?? 0.50)) {
        delayedHint = m.occludedHint || m.hint;
      }
    } else {
      missingHintSince = null;
    }

    const trackState = tr.trackState || (tr.lost ? 'lost' : tr.pose ? 'locked' : 'unlocked');
    last = {
      m, lm, index: tr.index, absorbed: tr.absorbed || [],
      lost: !!tr.lost, ambiguous: !!tr.ambiguous, relocking: !!tr.relocking,
      trackState, rawWeak, delayedHint, t,
    };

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
        events.push(...counter.update(m, t));
      }
    }
    return {
      m, lm, events, index: tr.index, absorbed: tr.absorbed || [],
      lost: !!tr.lost, ambiguous: !!tr.ambiguous, relocking: !!tr.relocking,
      trackState, rawWeak, delayedHint,
    };
  }

  return {
    ex, tracker, counter, zone,
    get base() { return base; },
    get score() { return ex.kind === 'hold' ? counter.seconds : counter.reps; },
    get last() { return last; },
    get needsRecal() { return needsRecal; },
    get sideSwaps() { return sideConsistency.swapCount; },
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
      base.footMissingFrames = 0;
      base.prevHipY = null;
      needsRecal = false;
      recalSince = null;
      missingHintSince = null;
    },
    resetAll() {
      tracker.reset();
      resetFilters();
      counter.reset();
      base = createBaseline();
      ready = { since: null, done: false };
      last = {
        m: null, lm: null, index: -1, absorbed: [],
        lost: false, ambiguous: false, relocking: false, trackState: 'unlocked',
        rawWeak: [], delayedHint: null, t: 0,
      };
      lastT = null;
      lastPoseT = null;
      missingHintSince = null;
      needsRecal = false;
      recalSince = null;
    },
    switched() {
      resetFilters();
      if (ex.kind === 'hold') {
        if (!counter.ended) counter.interrupt();
      } else {
        counter.interrupt();
      }
      base = createBaseline();
      ready = { since: null, done: false };
      needsRecal = true;
      recalSince = null;
      missingHintSince = null;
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

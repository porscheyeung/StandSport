import { CONFIG, THRESHOLDS } from './config.mjs';

export function createCounter({ channels = 1, strategy = 'single', minRep = 0.25, cfg = CONFIG } = {}) {
  const mk = () => ({ state: 'idle', startT: 0, maxP: 0, frames: 0, faults: 0, faultMsg: null, peakFault: false, occSince: null });
  let ch = Array.from({ length: channels }, mk);
  const s = {
    reps: 0, attempts: 0, lostSince: null, lost: false,
    expectedSide: null, // null = any side first (for alternating), 0 = left, 1 = right
    lastT: null,
  };

  return {
    get reps() { return s.reps; },
    get attempts() { return s.attempts; },
    get expectedSide() { return s.expectedSide; },
    get state() { return s.lost ? 'lost' : ch.map((c) => c.state).join('/'); },
    get lost() { return s.lost; },
    reset() {
      ch = ch.map(mk);
      Object.assign(s, { reps: 0, attempts: 0, lostSince: null, lost: false, expectedSide: null, lastT: null });
    },
    interrupt() {
      ch = ch.map(mk);
      s.lostSince = null;
      s.lost = false;
      s.lastT = null;
    },
    update(m, t) {
      if (s.lastT !== null && t <= s.lastT) return [];
      s.lastT = t;
      const ev = [];

      if (!m || !m.ok) {
        if (s.lostSince === null) s.lostSince = t;
        if (!s.lost && t - s.lostSince >= cfg.lostSeconds) {
          s.lost = true;
          ch = ch.map(mk);
          ev.push({ type: 'lost', t });
        }
        return ev;
      }
      s.lostSince = null;
      if (s.lost) { s.lost = false; ev.push({ type: 'back', t }); }

      if (m.cancelRep) {
        if (ch.some((c) => !['idle', 'rest'].includes(c.state))) {
          s.attempts++;
          ev.push({ type: 'fault', t, msg: m.cancelRep });
        }
        ch = ch.map(mk);
        return ev;
      }

      // Independent side check: only one active lifted channel allowed at a time for knees
      if (strategy === 'independent' && channels === 2 && !m.occluded && !m.ch[0].occluded && !m.ch[1].occluded) {
        const bothActive = m.ch[0].p >= cfg.startP && !m.ch[0].rest && m.ch[1].p >= cfg.startP && !m.ch[1].rest;
        if (bothActive) {
          if (ch.some((c) => !['idle', 'rest'].includes(c.state))) {
            s.attempts++;
            ev.push({ type: 'fault', t, msg: '唔好雙腳一齊提，單腳輪流做' });
          }
          ch = ch.map(mk);
          return ev;
        }
      }

      m.ch.forEach((x, i) => {
        const c = ch[i];
        const occ = !!(m.occluded || x.occluded);
        if (occ) {
          if (c.state === 'idle' || c.state === 'rest') {
            c.occSince = null;
            return;
          }
          if (c.occSince === null) c.occSince = t;
          if (t - c.occSince > (cfg.lostSeconds ?? 0.70)) {
            ch[i] = mk();
            s.attempts++;
            ev.push({ type: 'fault', t, ch: i, msg: m.occludedHint || '關鍵點遮擋過長，請確保全身入鏡' });
          }
          return;
        }
        c.occSince = null;

        if (c.state !== 'idle' && c.state !== 'rest') {
          c.frames++;
          if (m.fault) { c.faults++; c.faultMsg = m.fault; }
        }
        switch (c.state) {
          case 'idle':
            if (x.rest) c.state = 'rest';
            break;
          case 'rest':
            if (x.p >= cfg.startP && !x.rest) {
              // For independent knees: other side must have landed before starting new side
              if (strategy === 'independent' && channels === 2 && !m.ch[1 - i].rest) break;
              Object.assign(c, {
                state: 'moving', startT: t, maxP: x.p, frames: 1,
                faults: m.fault ? 1 : 0, faultMsg: m.fault || null, peakFault: false,
              });
              if (x.p >= 1) {
                c.state = 'peak';
                if (m.fault) c.peakFault = true;
              }
            }
            break;
          case 'moving':
            c.maxP = Math.max(c.maxP, x.p);
            if (x.p >= 1) {
              c.state = 'peak';
              if (m.fault) c.peakFault = true;
            } else if (x.rest) {
              c.state = 'rest';
              if (c.maxP >= cfg.attemptP) {
                s.attempts++;
                ev.push({ type: 'shallow', t, ch: i });
              }
            }
            break;
          case 'peak':
            if (m.fault) c.peakFault = true;
            if (x.rest) {
              // Valid direct return from peak -> rest (separate frames already established)
              commit(c, i, t, ev);
            } else if (x.p < cfg.peakExitP) {
              c.state = 'returning';
            }
            break;
          case 'returning':
            if (x.p >= 1) {
              c.state = 'peak';
              if (m.fault) c.peakFault = true;
            } else if (x.rest) {
              commit(c, i, t, ev);
            }
            break;
        }
      });
      return ev;
    },
  };

  function commit(c, i, t, ev) {
    c.state = 'rest';
    if (strategy === 'alternating' && s.expectedSide !== null && i !== s.expectedSide) {
      ev.push({ type: 'wrongSide', t, ch: i, expected: s.expectedSide, msg: `請換做${s.expectedSide === 0 ? '左邊' : '右邊'}` });
      return;
    }
    s.attempts++;
    if (t - c.startT < minRep) {
      ev.push({ type: 'tooFast', t, ch: i });
    } else if (c.peakFault || (c.frames > 0 && c.faults / c.frames > cfg.faultRatio)) {
      ev.push({ type: 'fault', t, ch: i, msg: c.faultMsg });
    } else {
      s.reps++;
      if (strategy === 'alternating') s.expectedSide = 1 - i;
      ev.push({ type: 'rep', t, ch: i, nextSide: s.expectedSide });
    }
  }
}

// Compound jump state machine for squat_jump:
// idle -> rest -> descending -> bottom -> takeoff -> airborne -> landing -> settled (+1 -> rest)
export function createCompoundJumpCounter({ cfg = CONFIG, th = THRESHOLDS.squat_jump } = {}) {
  const initState = () => ({
    state: 'idle',
    startT: 0,
    phaseT: 0,
    airStartT: 0,
    airFrames: 0,
    settleStartT: 0,
    occSince: null,
    faultMsg: null,
  });
  let st = initState();
  const s = { reps: 0, attempts: 0, lostSince: null, lost: false, lastT: null, lastValidPoseT: null, dtHist: [] };

  const medianDt = () => {
    if (s.dtHist.length < 4) return 0;
    const sorted = [...s.dtHist].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const effMaxGap = () => {
    const med = medianDt();
    if (med < 0.095) return th.maxFrameGap;
    return Math.min(0.28, Math.max(th.maxFrameGap, med * 1.65));
  };

  const resetCycle = (toState = 'idle') => {
    st = { ...initState(), state: toState };
  };

  return {
    get reps() { return s.reps; },
    get attempts() { return s.attempts; },
    get state() { return s.lost ? 'lost' : st.state; },
    get lost() { return s.lost; },
    reset() {
      resetCycle('idle');
      Object.assign(s, { reps: 0, attempts: 0, lostSince: null, lost: false, lastT: null, lastValidPoseT: null, dtHist: [] });
    },
    interrupt() {
      resetCycle('idle');
      s.lostSince = null;
      s.lost = false;
      s.lastT = null;
      s.lastValidPoseT = null;
      s.dtHist = [];
    },
    update(m, t) {
      if (s.lastT !== null && t <= s.lastT) return [];
      const dt = s.lastT === null ? 0 : t - s.lastT;
      s.lastT = t;
      const ev = [];

      const maxGap = effMaxGap();
      const preTakeoff = st.state === 'descending' || st.state === 'bottom';
      const occLimit = cfg.lostSeconds ?? 0.70;
      if (!m || !m.ok || !m.phaseSignals) {
        if (s.lostSince === null) s.lostSince = t;
        if (preTakeoff) {
          // Freeze pre-takeoff squat progress during brief occlusion (<= lostSeconds ~0.70s)
          if (st.occSince === null) st.occSince = t;
          if (t - st.occSince > occLimit) {
            resetCycle('idle');
            ev.push({ type: 'fault', t, msg: '下蹲期間遮擋過長，請企穩再做' });
          }
        } else if (!['idle', 'rest'].includes(st.state) && s.lastValidPoseT !== null && t - s.lastValidPoseT > maxGap) {
          resetCycle('idle');
          ev.push({ type: 'fault', t, msg: '起跳期間失去追蹤，請企穩再做' });
        }
        if (!s.lost && t - s.lostSince >= cfg.lostSeconds) {
          s.lost = true;
          resetCycle('idle');
          ev.push({ type: 'lost', t });
        }
        return ev;
      }
      const validGap = s.lastValidPoseT === null ? 0 : t - s.lastValidPoseT;
      s.lastValidPoseT = t;
      s.lostSince = null;
      if (s.lost) { s.lost = false; ev.push({ type: 'back', t }); }

      // Track baseline steady frame interval (only while idle/rest or within maxGap so sudden stalls never inflate it)
      if (dt > 0 && dt <= 0.25 && (['idle', 'rest'].includes(st.state) || dt <= maxGap)) {
        s.dtHist.push(dt);
        if (s.dtHist.length > 9) s.dtHist.shift();
      }
      const activeMaxGap = effMaxGap();
      const sig = m.phaseSignals;

      // Single/both foot occlusion: freeze progress without advancing or completing jump.
      // Only use full 0.70s pre-takeoff grace while still crouching (not already extending into takeoff/flight).
      if (sig.footOccluded) {
        if (['idle', 'rest'].includes(st.state)) {
          st.occSince = null;
          return ev;
        }
        if (st.occSince === null) st.occSince = t;
        const stillCrouching = preTakeoff && sig.k2 < th.takeoffKnee && sig.hipRise <= 0.01;
        const limit = stillCrouching ? occLimit : activeMaxGap;
        if (t - st.occSince > limit) {
          resetCycle('idle');
          ev.push({ type: 'fault', t, msg: m.occludedHint || '起跳期間睇唔清雙腳，請企穩再做' });
        }
        return ev;
      }

      if (preTakeoff && st.occSince !== null) {
        const frozenDur = Math.max(0, t - st.occSince);
        st.occSince = null;
        if (frozenDur > occLimit || validGap > occLimit || dt > activeMaxGap) {
          resetCycle('idle');
          ev.push({ type: 'fault', t, msg: '下蹲期間遮擋過長，請企穩再做' });
          return ev;
        }
        st.phaseT += frozenDur;
      } else if (!['idle', 'rest'].includes(st.state)) {
        if (st.occSince !== null) {
          const frozenDur = Math.max(0, t - st.occSince);
          st.occSince = null;
          if (frozenDur > activeMaxGap) {
            resetCycle('idle');
            ev.push({ type: 'fault', t, msg: '起跳期間睇唔清雙腳，請企穩再做' });
            return ev;
          }
        }
        // Cancel incomplete jump if frame gap or missing-pose gap exceeds maxFrameGap during active jump
        if (dt > activeMaxGap || validGap > activeMaxGap) {
          resetCycle('idle');
          ev.push({ type: 'fault', t, msg: '畫面跳格或追蹤中斷，請企穩再做' });
          return ev;
        }
      } else {
        st.occSince = null;
      }
      if (sig.outTop && !['idle', 'rest'].includes(st.state)) {
        s.attempts++;
        resetCycle('idle');
        ev.push({ type: 'fault', t, msg: '跳出畫面頂，請行後少少' });
        return ev;
      }
      if (sig.singleFootAir && !['idle', 'rest'].includes(st.state)) {
        s.attempts++;
        resetCycle('idle');
        ev.push({ type: 'fault', t, msg: '要雙腳一齊跳，唔好單腳跳' });
        return ev;
      }

      switch (st.state) {
        case 'idle':
          if (sig.settled) st.state = 'rest';
          break;
        case 'rest':
          if (sig.squatP >= cfg.startP && sig.grounded && !sig.settled) {
            st.state = 'descending';
            st.startT = t;
            st.phaseT = t;
            st.faultMsg = m.fault || null;
          }
          break;
        case 'descending':
          if (m.fault) st.faultMsg = m.fault;
          if (sig.bottom) {
            st.state = 'bottom';
            st.phaseT = t;
          } else if (sig.bothAir) {
            // Jumped without squatting deep enough
            s.attempts++;
            resetCycle('idle');
            ev.push({ type: 'shallow', t, msg: '要先蹲低先好起跳' });
          } else if (sig.settled && t - st.startT > 0.15) {
            s.attempts++;
            resetCycle('rest');
            ev.push({ type: 'shallow', t });
          }
          break;
        case 'bottom':
          if (m.fault) st.faultMsg = m.fault;
          if (sig.bothAir) {
            st.state = 'airborne';
            st.phaseT = t;
            st.airStartT = t;
            st.airFrames = 1;
          } else if (sig.takeoff) {
            st.state = 'takeoff';
            st.phaseT = t;
          } else if (t - st.phaseT > th.maxBottomToTakeoff) {
            s.attempts++;
            resetCycle('idle');
            ev.push({ type: 'shallow', t, msg: '蹲低後要即刻雙腳跳起' });
          } else if (sig.settled) {
            s.attempts++;
            resetCycle('rest');
            ev.push({ type: 'shallow', t, msg: '淨係蹲唔計，要向上跳起' });
          }
          break;
        case 'takeoff':
          if (sig.bothAir) {
            st.state = 'airborne';
            st.phaseT = t;
            st.airStartT = t;
            st.airFrames = 1;
          } else if (t - st.phaseT > th.maxBottomToTakeoff) {
            s.attempts++;
            resetCycle('idle');
            ev.push({ type: 'shallow', t, msg: '雙腳要明顯離地跳起' });
          } else if (sig.settled && t - st.phaseT > 0.25) {
            s.attempts++;
            resetCycle('rest');
            ev.push({ type: 'shallow', t, msg: '雙腳要跳離地面' });
          }
          break;
        case 'airborne':
          if (sig.bothAir) {
            st.airFrames++;
            if (t - st.airStartT > th.maxAirborne) {
              resetCycle('idle');
              ev.push({ type: 'fault', t, msg: '離地時間異常，請企穩再試' });
            }
          } else if (sig.grounded) {
            const airDur = t - st.airStartT;
            const minAirF = medianDt() >= 0.095 ? 1 : th.minAirFrames;
            if (st.airFrames >= minAirF && airDur >= th.minAirDuration) {
              st.state = 'landing';
              st.phaseT = t;
              st.settleStartT = sig.settled ? t : 0;
            } else {
              s.attempts++;
              resetCycle('idle');
              ev.push({ type: 'shallow', t, msg: '跳高少少，雙腳要明顯離地' });
            }
          } else if (t - st.airStartT > th.maxAirborne) {
            resetCycle('idle');
          }
          break;
        case 'landing':
          if (sig.bothAir) {
            // Re-jumped before settling!
            s.attempts++;
            resetCycle('idle');
            ev.push({ type: 'fault', t, msg: '落地要企穩先再跳下一下' });
          } else if (sig.settled) {
            if (!st.settleStartT) st.settleStartT = t;
            if (t - st.settleStartT >= th.settleDuration) {
              s.attempts++;
              if (t - st.startT < th.minRep) {
                resetCycle('rest');
                ev.push({ type: 'tooFast', t });
              } else if (st.faultMsg) {
                const msg = st.faultMsg;
                resetCycle('rest');
                ev.push({ type: 'fault', t, msg });
              } else {
                s.reps++;
                resetCycle('rest');
                ev.push({ type: 'rep', t });
              }
            }
          } else {
            st.settleStartT = 0;
            if (t - st.phaseT > th.maxLandingToSettle) {
              s.attempts++;
              resetCycle('idle');
              ev.push({ type: 'fault', t, msg: '落地後請企直企穩' });
            }
          }
          break;
      }
      return ev;
    },
  };
}

// Verified-only Hold Counter:
// waiting -> acquiring (0.25s valid) -> holding -> ended
// Never credits unverified gap/occlusion/stale intervals!
export function createHoldCounter({ cfg = CONFIG } = {}) {
  const init = () => ({
    state: 'waiting', // waiting | acquiring | holding | ended
    total: 0,
    best: 0,
    cur: 0,
    acquireSince: null,
    lastValidT: null,
    lastT: null,
    occSince: null,
    badSince: null,
    badFrames: 0,
    stallAccum: 0,
    dtHist: [],
    endReason: null,
    breaks: 0,
    lost: false,
  });
  let s = init();

  const medianDt = () => {
    if (s.dtHist.length < 3) return 0;
    const sorted = [...s.dtHist].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  // Normal devices (>=2.2 fps) keep strict holdMaxDt (0.55s); steady slow CPUs (0.8-2.2 fps) adapt up to holdSlowMaxDt (1.25s).
  const effMaxDt = () => {
    const med = medianDt();
    if (med < 0.45) return cfg.holdMaxDt;
    return Math.min(cfg.holdSlowMaxDt ?? 1.25, Math.max(cfg.holdMaxDt, med * 1.45));
  };

  const endSegment = (reason, t, ev) => {
    if (s.state === 'ended') return;
    s.state = 'ended';
    s.best = Math.max(s.best, s.cur);
    s.endReason = reason;
    s.breaks++;
    ev.push({ type: 'holdBreak', t, msg: reason });
  };

  return {
    get seconds() { return s.total; },
    get best() { return Math.max(s.best, s.cur); },
    get current() { return s.cur; },
    get holding() { return s.state === 'holding'; },
    get ended() { return s.state === 'ended'; },
    get endReason() { return s.endReason; },
    get breaks() { return s.breaks; },
    get reps() { return s.total; },
    get attempts() { return 0; },
    get lost() { return s.lost; },
    get state() { return s.state; },
    reset() { s = init(); },
    // Pausing, switching tab, or exceeding no-start timeout ends the hold segment cleanly while preserving verified seconds
    endNow(reason = '已暫停或離開分頁', t = s.lastT ?? 0) {
      const ev = [];
      if (s.state !== 'ended') {
        s.acquireSince = null;
        endSegment(reason, t, ev);
      }
      s.lastValidT = null;
      return ev;
    },
    interrupt() {
      return this.endNow('已中斷');
    },
    update(m, t) {
      if (s.lastT !== null && t <= s.lastT) return [];
      const dtSinceLast = s.lastT === null ? 0 : t - s.lastT;
      s.lastT = t;
      const ev = [];
      if (s.state === 'ended') return ev;

      // Record steady frame intervals (ignore sudden multi-second stalls so they never inflate effMaxDt)
      if (dtSinceLast > 0 && dtSinceLast <= (cfg.holdSlowMaxDt ?? 1.25)) {
        if (s.state !== 'holding' || dtSinceLast <= effMaxDt() * 1.15) {
          s.dtHist.push(dtSinceLast);
          if (s.dtHist.length > 9) s.dtHist.shift();
        }
      }
      const maxDt = effMaxDt();

      // Inference lag / video stall > maxDt: NEVER credit the unverified gap.
      // Recoverable stalls (<= holdStallTimeout) pause timing; sustained freezes terminate cleanly.
      if (dtSinceLast > maxDt) {
        s.lastValidT = null;
        if (s.state === 'acquiring') {
          s.state = 'waiting';
          s.acquireSince = null;
        } else if (s.state === 'holding') {
          s.stallAccum += dtSinceLast;
          const stallTimeout = cfg.holdStallTimeout ?? 2.50;
          const stallMaxAccum = cfg.holdStallMaxAccum ?? 4.00;
          if (dtSinceLast > stallTimeout || s.stallAccum > stallMaxAccum) {
            endSegment('影像停止更新，已結算已驗證秒數', t, ev);
            return ev;
          }
        }
      }

      const visible = !!(m && m.ok);
      const occluded = !visible || !!m.occluded;
      const good = !occluded && !!m.holding;

      if (good) {
        s.occSince = null;
        s.badSince = null;
        s.badFrames = 0;
        if (dtSinceLast <= maxDt) s.stallAccum = 0;
        if (s.lost) { s.lost = false; ev.push({ type: 'back', t }); }

        if (s.state === 'waiting') {
          s.state = 'acquiring';
          s.acquireSince = t;
          s.lastValidT = t;
        } else if (s.state === 'acquiring') {
          if (t - s.acquireSince >= cfg.holdAcquire) {
            s.state = 'holding';
            s.cur = 0;
            s.lastValidT = t;
            ev.push({ type: 'holdStart', t });
          }
        } else if (s.state === 'holding') {
          if (s.lastValidT !== null) {
            const dt = t - s.lastValidT;
            if (dt > 0 && dt <= maxDt) {
              s.total += dt;
              s.cur += dt;
            }
          }
          s.lastValidT = t;
        }
        return ev;
      }

      // Not good: break verified-time continuity immediately so gaps are NEVER credited on recovery
      s.lastValidT = null;

      if (occluded) {
        // Occlusion / out of frame / required foot unseen: pause timing (0s credited) within grace
        if (s.occSince === null) s.occSince = t;
        if (s.state === 'acquiring') {
          s.state = 'waiting';
          s.acquireSince = null;
        } else if (s.state === 'holding' && t - s.occSince > cfg.holdGraceOcclusion) {
          endSegment(m?.occludedHint || m?.hint || '遮擋過長，停止計時', t, ev);
        }
        if (!visible && !s.lost && t - s.occSince >= cfg.lostSeconds) {
          s.lost = true;
          ev.push({ type: 'lost', t });
        }
        return ev;
      }

      // Visible but known bad posture
      s.occSince = null;
      if (s.lost) { s.lost = false; ev.push({ type: 'back', t }); }
      if (s.state === 'acquiring') {
        s.state = 'waiting';
        s.acquireSince = null;
        return ev;
      }
      if (s.state === 'holding') {
        if (s.badSince === null) { s.badSince = t; s.badFrames = 1; }
        else s.badFrames++;
        if (s.badFrames >= cfg.holdBadFrames && t - s.badSince >= cfg.holdBadConfirm) {
          endSegment(m.hint || '姿勢改變，停止計時', t, ev);
        }
      }
      return ev;
    },
  };
}

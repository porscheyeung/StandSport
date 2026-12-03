import { CONFIG } from './config.mjs';
import { EXERCISES } from './exercises.mjs';
import { createPlayer } from './player.mjs';
import { assignPlayers } from './tracker.mjs';

export function createSession({
  exercise,
  level = 'standard',
  mode = 'free', // reps: free | timed | target; hold: endurance | countdown_hold
  limit = 0,
  playerCount = 1,
  names = ['玩家', '玩家 2'],
  cfg = CONFIG,
} = {}) {
  const ex = EXERCISES[exercise];
  if (!ex) throw new Error(`Unknown exercise: ${exercise}`);
  const isHold = ex.kind === 'hold';
  const zones = playerCount === 2 ? [[0.5, 1.0001], [0, 0.5]] : [[0, 1.0001]];
  const players = zones.map((zone) => createPlayer({ exercise, level, zone, cfg }));

  let phase = 'ready'; // ready | countdown | play | ended
  let paused = false;
  let elapsed = 0;
  let lastTick = null;
  let countdownEnd = 0;
  let settled = false;
  let outcome = null;
  const startedHold = players.map(() => false);
  const reachedTargetAt = players.map(() => null);

  function buildOutcome(reason) {
    if (settled) return outcome;
    settled = true;
    phase = 'ended';
    const scores = players.map((p) => p.score);
    let winner = -1; // -1 = solo or tie
    if (playerCount === 2) {
      if (mode === 'target' || mode === 'countdown_hold') {
        const t0 = reachedTargetAt[0], t1 = reachedTargetAt[1];
        if (t0 !== null && t1 !== null) {
          if (Math.abs(t0 - t1) < 1e-6) winner = -1;
          else winner = t0 < t1 ? 0 : 1;
        } else if (t0 !== null) winner = 0;
        else if (t1 !== null) winner = 1;
        else {
          const d = roundScore(scores[0]) - roundScore(scores[1]);
          winner = d === 0 ? -1 : d > 0 ? 0 : 1;
        }
      } else {
        const s0 = roundScore(scores[0]), s1 = roundScore(scores[1]);
        winner = s0 === s1 ? -1 : s0 > s1 ? 0 : 1;
      }
    }
    outcome = {
      reason,
      exercise,
      level,
      mode,
      limit,
      elapsed,
      winner,
      scores,
      attempts: players.map((p) => p.counter.attempts),
      bestHold: players.map((p) => (isHold ? p.counter.best : 0)),
      endReasons: players.map((p) => (isHold ? (p.counter.endReason || (startedHold[players.indexOf(p)] ? '完成' : '未開始')) : '')),
      reached: players.map((_, i) => (mode === 'target' || mode === 'countdown_hold' ? reachedTargetAt[i] !== null : true)),
      names: names.slice(0, playerCount),
    };
    return outcome;
  }

  function roundScore(v) {
    return isHold ? Math.floor(v * 10) / 10 : Math.round(v);
  }

  return {
    ex, isHold, players,
    get phase() { return phase; },
    get paused() { return paused; },
    get elapsed() { return elapsed; },
    get settled() { return settled; },
    get outcome() { return outcome; },
    get countdownLeft() { return phase === 'countdown' ? Math.max(0, countdownEnd - (lastTick ?? 0)) : 0; },

    resetReady() {
      phase = 'ready';
      paused = false;
      elapsed = 0;
      lastTick = null;
      countdownEnd = 0;
      settled = false;
      outcome = null;
      startedHold.fill(false);
      reachedTargetAt.fill(null);
      players.forEach((p) => p.resetAll());
    },

    setPaused(p, t) {
      if (phase !== 'play' || settled || p === paused) return [];
      paused = p;
      lastTick = t;
      const evs = [];
      if (p && isHold) {
        players.forEach((pl, i) => {
          const e = pl.counter.endNow('已暫停或離開分頁', t);
          if (e.length) evs.push({ player: i, events: e });
        });
        if (players.every((pl) => pl.counter.ended)) buildOutcome('已暫停結算');
      } else if (!p && !isHold) {
        players.forEach((pl) => pl.counter.interrupt());
      }
      return evs;
    },

    finishNow(reason = '完成！') {
      return buildOutcome(reason);
    },

    selectAt(x, y, poses, t) {
      const taken = players.map((p) => p.last.index).filter((i) => i >= 0);
      const changed = [];
      players.forEach((p, i) => {
        const otherTaken = taken.filter((idx) => idx !== p.last.index);
        if (p.tracker.selectAt(x, y, poses, t, otherTaken)) {
          p.switched();
          changed.push(i);
        }
      });
      return changed;
    },

    step(poses, t, aspect = 1) {
      if (settled) return { results: [], phase, outcome, countdownNum: 0 };
      if (lastTick !== null && t < lastTick) return { results: [], phase, outcome, countdownNum: 0 };
      const dt = lastTick === null ? 0 : Math.min(0.5, t - lastTick);
      lastTick = t;

      const autoLocks = players.map((p) => phase !== 'ready' || p.readyProgress > 0 || p.isReady);
      const tracked = assignPlayers(players.map((p) => p.tracker), poses, t, { autoLocks, cfg });
      const pPhase = phase === 'ready' ? 'ready' : phase === 'play' && !paused ? 'play' : 'idle';
      const results = players.map((p, i) => p.updateTracked(tracked[i], t, aspect, pPhase));

      let countdownNum = 0;

      if (phase === 'ready') {
        if (players.every((p) => p.isReady)) {
          phase = 'countdown';
          countdownEnd = t + cfg.countdownSeconds;
          countdownNum = cfg.countdownSeconds;
        }
      } else if (phase === 'countdown') {
        // Abort countdown back to ready if any player loses tracking or posture
        const stillValid = results.every((r) => r.m && r.m.ok && r.m.ready && !r.lost);
        if (!stillValid) {
          phase = 'ready';
          players.forEach((p) => p.resetReady());
        } else {
          const left = countdownEnd - t;
          if (left <= 0) {
            phase = 'play';
            elapsed = 0;
            players.forEach((p) => p.resetForPlay());
          } else {
            countdownNum = Math.ceil(left);
          }
        }
      } else if (phase === 'play' && !paused) {
        elapsed += dt;

        // Collect all events from both players BEFORE evaluating win/tie!
        players.forEach((p, i) => {
          if (isHold) {
            if (p.counter.holding || p.counter.seconds > 0) startedHold[i] = true;
            if (!startedHold[i] && elapsed >= cfg.holdNoStartLimit && !p.counter.ended) {
              p.counter.endNow('逾時未開始', t);
            }
            if (mode === 'countdown_hold' && limit > 0 && p.score >= limit && reachedTargetAt[i] === null) {
              reachedTargetAt[i] = elapsed;
            }
          } else if (mode === 'target' && limit > 0 && p.score >= limit && reachedTargetAt[i] === null) {
            reachedTargetAt[i] = elapsed;
          }
        });

        // Evaluate end conditions
        if (!isHold && mode === 'timed' && limit > 0 && elapsed >= limit) {
          elapsed = limit;
          buildOutcome('時間到！');
        } else if (!isHold && mode === 'target' && reachedTargetAt.some((x) => x !== null)) {
          buildOutcome(playerCount > 1 ? '完成！' : '達標！');
        } else if (isHold && mode === 'countdown_hold' && reachedTargetAt.some((x) => x !== null)) {
          buildOutcome('達標完成！');
        } else if (isHold && players.every((p) => p.counter.ended)) {
          buildOutcome('結束！');
        }
      }

      return { results, phase, outcome, countdownNum };
    },
  };
}

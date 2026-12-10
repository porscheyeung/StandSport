import { CONFIG } from './config.mjs';
import { boxIoU, personBox, visOf } from './geometry.mjs';

const KEY_JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function meanLandmarkDist(lmA, lmB, minVis = 0.25) {
  let sum = 0, n = 0;
  for (const i of KEY_JOINTS) {
    const a = lmA[i], b = lmB[i];
    if (!a || !b) continue;
    if (visOf(a) >= minVis && visOf(b) >= minVis && Number.isFinite(a.x) && Number.isFinite(b.x)) {
      sum += Math.hypot(a.x - b.x, a.y - b.y);
      n++;
    }
  }
  return n >= 3 ? sum / n : Infinity;
}

// Deduplicate overlapping skeletons emitted by MediaPipe for the same person (A2).
// Keeps the higher-visibility detection and records absorbed original indices.
export function dedupePoses(poses) {
  const items = (poses || []).map((p, index) => {
    const box = personBox(p.lm);
    const quality = box.coreVis * 0.65 + box.bodyVis * 0.35;
    return { p, index, box, quality, absorbed: [] };
  });
  if (items.length <= 1) return items;

  const sorted = [...items].sort((a, b) => (b.quality - a.quality) || (a.index - b.index));
  const kept = [];
  for (const cand of sorted) {
    let mergedInto = null;
    for (const k of kept) {
      const refSize = Math.max(0.06, (cand.box.torsoSize + k.box.torsoSize) / 2);
      const dTorso = Math.hypot(cand.box.torsoCx - k.box.torsoCx, cand.box.torsoCy - k.box.torsoCy);
      const iou = boxIoU(cand.box, k.box);
      const lmDist = meanLandmarkDist(cand.p.lm, k.p.lm);
      const isDup = (dTorso < refSize * 0.55 && iou >= 0.42)
        || (dTorso < refSize * 0.35 && lmDist < refSize * 0.55)
        || iou >= 0.68
        || lmDist < refSize * 0.35;
      if (isDup) {
        mergedInto = k;
        break;
      }
    }
    if (mergedInto) {
      mergedInto.absorbed.push(cand.index);
    } else {
      kept.push(cand);
    }
  }
  // Restore original index order for deterministic tie-breaking
  kept.sort((a, b) => a.index - b.index);
  return kept;
}

// Tracks one player in an optional horizontal zone (unmirrored x in [0, 1]).
// Matches by torso center & torso size (immune to limb extension) with dt-scaled tolerance (A1),
// skips ambiguous frames without immediate permanent loss (A2), and supports automatic re-locking
// after absence while defending against bystanders when the locked player is present (A3).
export function createTracker({ zone = [0, 1], cfg = CONFIG, reacquire = false } = {}) {
  let lock = null; // { torsoCx, torsoCy, torsoSize, cx, cy, size, seenT, manual, lost, ambiguous }
  let relockCand = null; // { torsoCx, torsoCy, sinceT }
  let lastTrackState = 'unlocked';
  const isSplit = zone[1] - zone[0] < 0.99;
  const center = (zone[0] + zone[1]) / 2;
  const deadzone = isSplit ? (cfg.centerDeadzone ?? 0.03) : 0;

  const inZone = (b) => {
    const lo = zone[0] > 0 ? zone[0] + deadzone : zone[0];
    const hi = zone[1] < 1 ? zone[1] - deadzone : zone[1];
    return b.torsoCx >= lo && b.torsoCx < hi;
  };
  const inZoneStrict = (x) => x >= zone[0] && x < zone[1];
  const d2 = (b, x, y) => Math.hypot(b.torsoCx - x, b.torsoCy - y);

  function matchScore(b, t = null) {
    if (!lock) return Infinity;
    const dx = Math.abs(b.torsoCx - lock.torsoCx);
    const dy = Math.abs(b.torsoCy - lock.torsoCy);
    const dt = t != null ? Math.max(1 / 30, Math.min(2.0, t - lock.seenT)) : 1 / 30;
    // Allow generous vertical tolerance for low-FPS squats/jumps/bends while keeping horizontal jump tight against bystanders.
    const dtScaleX = 1 + Math.min(0.65, Math.max(0, dt - 0.06) * 1.5);
    const dtScaleY = 1 + Math.min(1.4, Math.max(0, dt - 0.05) * 3.5);
    const baseSize = Math.max(0.06, lock.torsoSize);
    const maxDx = Math.max(0.12, baseSize * 0.65) * dtScaleX;
    const maxDy = Math.max(cfg.trackMatchMin ?? 0.14, baseSize * 1.10) * dtScaleY;
    const sizeRatio = b.torsoSize / baseSize;
    if (dx > maxDx || dy > maxDy || sizeRatio <= 0.40 || sizeRatio >= 2.5) return Infinity;
    return Math.hypot(dx, dy) + Math.abs(1 - sizeRatio) * 0.12;
  }

  function keep(c, t, manual) {
    lock = {
      torsoCx: c.box.torsoCx,
      torsoCy: c.box.torsoCy,
      torsoSize: c.box.torsoSize,
      cx: c.box.cx,
      cy: c.box.cy,
      size: c.box.size,
      seenT: t,
      manual,
      lost: false,
      ambiguous: false,
    };
    relockCand = null;
    lastTrackState = 'locked';
  }

  function tryAutoRelock(list, t) {
    const minCore = cfg.minVisPlay ?? 0.32;
    const cand = list.filter((x) => inZone(x.box) && x.box.coreVis >= minCore);
    if (!cand.length) {
      relockCand = null;
      lastTrackState = 'lost';
      return { pose: null, index: -1, absorbed: [], lost: true, ambiguous: !!lock?.ambiguous, relocking: false, trackState: 'lost' };
    }
    // In 2P split mode, only auto-relock when there is uniquely ONE eligible person in this player's zone
    if (isSplit && cand.length !== 1) {
      relockCand = null;
      lastTrackState = 'lost';
      return { pose: null, index: -1, absorbed: [], lost: true, ambiguous: !!lock?.ambiguous, relocking: false, trackState: 'lost' };
    }
    const best = cand.length === 1
      ? cand[0]
      : cand.reduce((a, c) => {
        const sa = 0.65 * Math.hypot(a.box.torsoCx - lock.torsoCx, a.box.torsoCy - lock.torsoCy) + 0.35 * Math.abs(a.box.torsoCx - center);
        const sc = 0.65 * Math.hypot(c.box.torsoCx - lock.torsoCx, c.box.torsoCy - lock.torsoCy) + 0.35 * Math.abs(c.box.torsoCx - center);
        return sc < sa ? c : a;
      });

    const moveTol = Math.max(0.18, best.box.torsoSize * 1.25);
    if (relockCand && Math.hypot(best.box.torsoCx - relockCand.torsoCx, best.box.torsoCy - relockCand.torsoCy) <= moveTol) {
      relockCand.torsoCx = best.box.torsoCx;
      relockCand.torsoCy = best.box.torsoCy;
      if (t - relockCand.sinceT >= (cfg.autoRelockSeconds ?? 0.90)) {
        keep(best, t, false);
        return {
          pose: best.p, index: best.index, absorbed: best.absorbed || [],
          lost: false, ambiguous: false, autoRelocked: true, relocking: false, trackState: 'locked',
        };
      }
    } else {
      relockCand = { torsoCx: best.box.torsoCx, torsoCy: best.box.torsoCy, sinceT: t };
    }
    lastTrackState = 'relocking';
    return { pose: null, index: -1, absorbed: [], lost: true, ambiguous: !!lock?.ambiguous, relocking: true, trackState: 'relocking' };
  }

  return {
    zone,
    get locked() { return !!lock; },
    get lost() { return !!lock?.lost; },
    get ambiguous() { return !!lock?.ambiguous; },
    get relocking() { return lastTrackState === 'relocking'; },
    get trackState() { return lastTrackState; },
    get lockBox() { return lock ? { cx: lock.torsoCx, cy: lock.torsoCy, size: lock.size, torsoSize: lock.torsoSize } : null; },
    reset() { lock = null; relockCand = null; lastTrackState = 'unlocked'; },

    selectAt(x, y, poses, t, taken = []) {
      if (!inZoneStrict(x)) return false;
      const deduped = dedupePoses(poses);
      const hit = deduped
        .filter(({ index, box: b }) => !taken.includes(index)
          && inZoneStrict(b.torsoCx)
          && x >= b.x0 - 0.03 && x <= b.x1 + 0.03
          && y >= b.y0 - 0.05 && y <= b.y1 + 0.05);
      if (!hit.length) return false;
      keep(hit.reduce((a, c) => (d2(c.box, x, y) < d2(a.box, x, y) ? c : a)), t, true);
      return true;
    },

    matchCost(box, t = null) {
      return matchScore(box, t);
    },

    inZone(box) {
      return inZone(box);
    },

    center,

    accept(candidate, t) {
      if (!candidate) {
        return { pose: null, index: -1, absorbed: [], lost: !!lock?.lost, ambiguous: !!lock?.ambiguous, trackState: lastTrackState };
      }
      keep(candidate, t, !!lock?.manual);
      return { pose: candidate.p, index: candidate.index, absorbed: candidate.absorbed || [], lost: false, ambiguous: false, trackState: 'locked' };
    },

    miss(t, { ambiguous = false } = {}) {
      if (!lock) {
        lastTrackState = 'unlocked';
        return { pose: null, index: -1, absorbed: [], lost: false, ambiguous: false, trackState: 'unlocked' };
      }
      // Ambiguity only skips this frame — NEVER immediately sets permanent lost (A2).
      if (ambiguous) lock.ambiguous = true;
      else lock.ambiguous = false;
      if (t - lock.seenT > cfg.trackHoldSeconds) {
        lock.lost = true;
        lastTrackState = 'lost';
      } else {
        lastTrackState = 'grace';
      }
      return { pose: null, index: -1, absorbed: [], lost: lock.lost, ambiguous: lock.ambiguous, trackState: lastTrackState };
    },

    update(poses, t, { autoLock = true, taken = [], _deduped = null } = {}) {
      if (!autoLock && lock && !lock.manual) {
        lock = null;
        relockCand = null;
        lastTrackState = 'unlocked';
      }
      const list = (_deduped || dedupePoses(poses)).filter((x) => !taken.includes(x.index));

      if (lock) {
        if (lock.lost) {
          if (reacquire) {
            lock = null;
            relockCand = null;
            return this.update(poses, t, { autoLock, taken, _deduped: _deduped || undefined });
          }
          return tryAutoRelock(list, t);
        }

        const matches = list
          .map((x) => ({ x, cost: matchScore(x.box, t) }))
          .filter((m) => Number.isFinite(m.cost))
          .sort((a, b) => a.cost - b.cost);

        if (matches.length >= 2 && (matches[1].cost - matches[0].cost) < 0.04) {
          return this.miss(t, { ambiguous: true });
        }
        if (matches.length >= 1) {
          return this.accept(matches[0].x, t);
        }
        const res = this.miss(t);
        if (res.lost && reacquire) {
          lock = null;
          relockCand = null;
          return this.update(poses, t, { autoLock, taken, _deduped: _deduped || undefined });
        }
        if (res.lost) {
          return tryAutoRelock(list, t);
        }
        return res;
      }

      const minCore = cfg.minVisPlay ?? 0.32;
      const cand = list.filter((x) => inZone(x.box) && x.box.coreVis >= minCore);
      if (!cand.length) {
        lastTrackState = 'unlocked';
        return { pose: null, index: -1, absorbed: [], lost: false, ambiguous: false, trackState: 'unlocked' };
      }
      const best = cand.reduce((a, c) => (Math.abs(c.box.torsoCx - center) < Math.abs(a.box.torsoCx - center) ? c : a));
      return this.accept(best, t);
    },
  };
}

// Centralized multi-player pose assignment: deduplicates overlapping skeletons first (A2),
// assigns locked players by lowest torso match cost, and handles ambiguity without permanent loss.
export function assignPlayers(trackers, poses, t, { autoLocks = [], cfg = CONFIG } = {}) {
  const candidates = dedupePoses(poses);
  const results = trackers.map(() => null);
  const taken = new Set();

  // Pass 1: Locked (non-lost) trackers compete globally by lowest torso match cost
  const lockedPairs = [];
  trackers.forEach((tr, pi) => {
    const autoLock = autoLocks[pi] ?? true;
    if (!autoLock && tr.locked) return;
    if (!tr.locked || tr.lost) return;
    candidates.forEach((c) => {
      const cost = tr.matchCost(c.box, t);
      if (Number.isFinite(cost)) lockedPairs.push({ pi, c, cost });
    });
  });

  // Detect crossing ambiguity ONLY when two locked players share the SAME primary pose with very similar cost
  const bestByPlayer = new Map();
  for (const pair of lockedPairs) {
    const cur = bestByPlayer.get(pair.pi);
    if (!cur || pair.cost < cur.cost) bestByPlayer.set(pair.pi, pair);
  }
  const poseContenders = new Map();
  for (const pair of bestByPlayer.values()) {
    const arr = poseContenders.get(pair.c.index) || [];
    arr.push(pair);
    poseContenders.set(pair.c.index, arr);
  }
  const ambiguousPlayers = new Set();
  for (const [, arr] of poseContenders) {
    if (arr.length >= 2) {
      arr.sort((a, b) => a.cost - b.cost);
      if (arr[1].cost - arr[0].cost < 0.035) {
        ambiguousPlayers.add(arr[0].pi);
        ambiguousPlayers.add(arr[1].pi);
      }
    }
  }

  lockedPairs.sort((a, b) => a.cost - b.cost);
  for (const { pi, c } of lockedPairs) {
    if (results[pi] || taken.has(c.index) || ambiguousPlayers.has(pi)) continue;
    const tr = trackers[pi];
    taken.add(c.index);
    results[pi] = tr.accept(c, t);
  }

  // Pass 2: Handle unmatched locked trackers (grace / lost / auto-relock) and unlocked trackers
  trackers.forEach((tr, pi) => {
    if (results[pi]) return;
    if (ambiguousPlayers.has(pi)) {
      results[pi] = tr.miss(t, { ambiguous: true });
      return;
    }
    const autoLock = autoLocks[pi] ?? true;
    results[pi] = tr.update(poses, t, { autoLock, taken: [...taken], _deduped: candidates });
    if (results[pi].index >= 0) taken.add(results[pi].index);
  });

  void cfg;
  return results;
}

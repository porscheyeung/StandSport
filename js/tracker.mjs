import { CONFIG } from './config.mjs';
import { personBox } from './geometry.mjs';

// Tracks one player in an optional horizontal zone (unmirrored x in [0, 1]).
// Once locked, stays locked on the same person; when the person leaves, keeps lock & score
// without auto-switching to a bystander. Allows recovery if the same person cleanly returns,
// or explicit click-to-relock via selectAt().
export function createTracker({ zone = [0, 1], cfg = CONFIG, reacquire = false } = {}) {
  let lock = null; // { cx, cy, size, aspectRatio, seenT, manual, lost, ambiguous }
  const isSplit = zone[1] - zone[0] < 0.99;
  const center = (zone[0] + zone[1]) / 2;
  const deadzone = isSplit ? (cfg.centerDeadzone ?? 0.03) : 0;

  const inZone = (b) => {
    const lo = zone[0] > 0 ? zone[0] + deadzone : zone[0];
    const hi = zone[1] < 1 ? zone[1] - deadzone : zone[1];
    return b.cx >= lo && b.cx < hi;
  };
  const inZoneStrict = (x) => x >= zone[0] && x < zone[1];
  const d2 = (b, x, y) => Math.hypot(b.cx - x, b.cy - y);

  function matchScore(b) {
    if (!lock) return Infinity;
    const dx = Math.abs(b.cx - lock.cx);
    const dy = Math.abs(b.cy - lock.cy);
    const maxDx = Math.max(cfg.trackMatchMin, (lock.w ?? lock.size * 0.35) * 0.85);
    const maxDy = Math.max(cfg.trackMatchMin, (lock.h ?? lock.size) * 0.32);
    const sizeRatio = b.size / Math.max(0.01, lock.size);
    const arDiff = Math.abs((b.aspectRatio ?? 0.5) - (lock.aspectRatio ?? 0.5));
    if (dx > maxDx || dy > maxDy || sizeRatio <= 0.42 || sizeRatio >= 2.35 || arDiff > 0.65) return Infinity;
    return Math.hypot(dx, dy) + Math.abs(1 - sizeRatio) * 0.15;
  }

  function keep(c, t, manual) {
    lock = {
      cx: c.box.cx, cy: c.box.cy, w: c.box.w, h: c.box.h, size: c.box.size, aspectRatio: c.box.aspectRatio,
      seenT: t, manual, lost: false, ambiguous: false,
    };
  }

  return {
    zone,
    get locked() { return !!lock; },
    get lost() { return !!lock?.lost; },
    get ambiguous() { return !!lock?.ambiguous; },
    get lockBox() { return lock ? { cx: lock.cx, cy: lock.cy, size: lock.size } : null; },
    reset() { lock = null; },

    selectAt(x, y, poses, t, taken = []) {
      if (!inZoneStrict(x)) return false;
      const hit = (poses || [])
        .map((p, index) => ({ p, index, box: personBox(p.lm) }))
        .filter(({ index, box: b }) => !taken.includes(index)
          && inZoneStrict(b.cx)
          && x >= b.x0 - 0.03 && x <= b.x1 + 0.03
          && y >= b.y0 - 0.05 && y <= b.y1 + 0.05);
      if (!hit.length) return false;
      keep(hit.reduce((a, c) => (d2(c.box, x, y) < d2(a.box, x, y) ? c : a)), t, true);
      return true;
    },

    matchCost(box) {
      return matchScore(box);
    },

    inZone(box) {
      return inZone(box);
    },

    center,

    accept(candidate, t) {
      if (!candidate) return { pose: null, index: -1, lost: !!lock?.lost, ambiguous: !!lock?.ambiguous };
      keep(candidate, t, !!lock?.manual);
      return { pose: candidate.p, index: candidate.index, lost: false, ambiguous: false };
    },

    miss(t, { ambiguous = false } = {}) {
      if (!lock) return { pose: null, index: -1, lost: false, ambiguous: false };
      if (ambiguous) { lock.ambiguous = true; lock.lost = true; }
      else if (t - lock.seenT > cfg.trackHoldSeconds) lock.lost = true;
      return { pose: null, index: -1, lost: lock.lost, ambiguous: lock.ambiguous };
    },

    update(poses, t, { autoLock = true, taken = [] } = {}) {
      if (!autoLock && lock && !lock.manual) lock = null;
      const list = (poses || [])
        .map((p, index) => ({ p, index, box: personBox(p.lm) }))
        .filter((x) => !taken.includes(x.index));

      if (lock) {
        // Once a locked player has vanished beyond trackHoldSeconds, do NOT auto-match a bystander at the old spot
        // (unless reacquire=true for single-person offline video replay). Require explicit click-to-relock via selectAt().
        if (lock.lost && !reacquire) {
          return { pose: null, index: -1, lost: true, ambiguous: lock.ambiguous };
        }
        const matches = list
          .map((x) => ({ x, cost: matchScore(x.box) }))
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
          return this.update(poses, t, { autoLock, taken });
        }
        return res;
      }

      const cand = list.filter((x) => inZone(x.box) && x.box.coreVis >= cfg.minVis);
      if (!cand.length) return { pose: null, index: -1, lost: false, ambiguous: false };
      const best = cand.reduce((a, c) => (Math.abs(c.box.cx - center) < Math.abs(a.box.cx - center) ? c : a));
      return this.accept(best, t);
    },
  };
}

// Centralized multi-player pose assignment: ensures every detected pose is assigned to at most ONE player,
// resolving locked players first (lowest cost) and flagging crossing/ambiguous collisions cleanly.
export function assignPlayers(trackers, poses, t, { autoLocks = [], cfg = CONFIG } = {}) {
  const candidates = (poses || []).map((p, index) => ({ p, index, box: personBox(p.lm) }));
  const results = trackers.map(() => null);
  const taken = new Set();

  // Pass 1: Locked trackers compete globally by lowest match cost (avoids order bias & crossing steals)
  const lockedPairs = [];
  trackers.forEach((tr, pi) => {
    const autoLock = autoLocks[pi] ?? true;
    if (!autoLock && tr.locked) {
      // Let tr.update handle unlocking non-manual locks in pass 2
      return;
    }
    if (!tr.locked || tr.lost) return;
    candidates.forEach((c) => {
      const cost = tr.matchCost(c.box);
      if (Number.isFinite(cost)) lockedPairs.push({ pi, c, cost });
    });
  });

  // Detect crossing ambiguity ONLY when two locked players share the SAME best (primary) pose with similar cost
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
  for (const { pi, c, cost } of lockedPairs) {
    if (results[pi] || taken.has(c.index) || ambiguousPlayers.has(pi)) continue;
    const tr = trackers[pi];
    if (tr.lost && cost > 0.14) continue;
    taken.add(c.index);
    results[pi] = tr.accept(c, t);
  }

  // Pass 2: Handle unmatched locked trackers and unlocked trackers
  trackers.forEach((tr, pi) => {
    if (results[pi]) return;
    if (ambiguousPlayers.has(pi)) {
      results[pi] = tr.miss(t, { ambiguous: true });
      return;
    }
    const autoLock = autoLocks[pi] ?? true;
    results[pi] = tr.update(poses, t, { autoLock, taken: [...taken] });
    if (results[pi].index >= 0) taken.add(results[pi].index);
  });

  void cfg;
  return results;
}

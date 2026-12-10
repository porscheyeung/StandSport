import { CONFIG } from './config.mjs';
import { boxIoU, personBox, visOf } from './geometry.mjs';

const KEY_JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const CORE_SNAP_JOINTS = [11, 12, 23, 24, 25, 26, 27, 28];

function meanLandmarkDist(lmA, lmB, minVis = 0.25, joints = KEY_JOINTS) {
  if (!lmA || !lmB) return Infinity;
  let sum = 0, n = 0;
  for (const i of joints) {
    const a = lmA[i], b = lmB[i];
    if (!a || !b) continue;
    if (visOf(a) >= minVis && visOf(b) >= minVis && Number.isFinite(a.x) && Number.isFinite(b.x)) {
      sum += Math.hypot(a.x - b.x, a.y - b.y);
      n++;
    }
  }
  return n >= 3 ? sum / n : Infinity;
}

function anchorFitCost(cand, anchor) {
  if (!anchor) return Infinity;
  const dx = cand.box.torsoCx - anchor.torsoCx;
  const dy = cand.box.torsoCy - anchor.torsoCy;
  const sizeRatio = cand.box.torsoSize / Math.max(0.05, anchor.anchorSize || anchor.torsoSize);
  const snap = anchor.lmSnap ? meanLandmarkDist(cand.p.lm, anchor.lmSnap, 0.25, CORE_SNAP_JOINTS) : 0;
  return Math.hypot(dx, dy) + Math.abs(1 - sizeRatio) * 0.45 + (Number.isFinite(snap) ? snap * 0.35 : 0);
}

// Deduplicate overlapping skeletons emitted by MediaPipe for the same person (A2).
// Requires compatible torso & height scale and landmark pose similarity so bystanders of different
// distance or posture are NEVER merged into the locked player. When a known independent bystander
// is near a locked anchor, skips merging candidates in that overlap zone so assignment can verify
// identity continuity instead of silently absorbing the player.
export function dedupePoses(poses, { anchors = [], protectedZones = [] } = {}) {
  const items = (poses || []).map((p, index) => {
    const box = personBox(p.lm);
    const quality = box.coreVis * 0.65 + box.bodyVis * 0.35;
    let bestAnchorCost = Infinity;
    for (const a of anchors) {
      const c = anchorFitCost({ p, box }, a);
      if (c < bestAnchorCost) bestAnchorCost = c;
    }
    return { p, index, box, quality, bestAnchorCost, absorbed: [] };
  });
  if (items.length <= 1) return items;

  const inProtectedZone = (a, b) => {
    for (const z of protectedZones) {
      const da = Math.hypot(a.box.torsoCx - z.cx, a.box.torsoCy - z.cy);
      const db = Math.hypot(b.box.torsoCx - z.cx, b.box.torsoCy - z.cy);
      if (da <= z.r && db <= z.r) return true;
    }
    return false;
  };

  // Prefer keeping detections that stay continuous with an existing locked player, then higher quality
  const sorted = [...items].sort((a, b) => {
    const aNear = a.bestAnchorCost < 0.09;
    const bNear = b.bestAnchorCost < 0.09;
    if (aNear && bNear && Math.abs(a.bestAnchorCost - b.bestAnchorCost) >= 0.012) {
      return a.bestAnchorCost - b.bestAnchorCost;
    }
    if (aNear !== bNear) return aNear ? -1 : 1;
    return (b.quality - a.quality) || (a.index - b.index);
  });

  const kept = [];
  for (const cand of sorted) {
    let mergedInto = null;
    for (const k of kept) {
      if (inProtectedZone(cand, k)) continue;
      const sizeRatio = cand.box.torsoSize / Math.max(0.05, k.box.torsoSize);
      const heightRatio = cand.box.h / Math.max(0.10, k.box.h);
      if (sizeRatio < 0.80 || sizeRatio > 1.25 || heightRatio < 0.80 || heightRatio > 1.25) continue;

      const refSize = Math.max(0.06, (cand.box.torsoSize + k.box.torsoSize) / 2);
      const dTorso = Math.hypot(cand.box.torsoCx - k.box.torsoCx, cand.box.torsoCy - k.box.torsoCy);
      const iou = boxIoU(cand.box, k.box);
      const lmDist = meanLandmarkDist(cand.p.lm, k.p.lm);
      const isDup = (dTorso < refSize * 0.45 && lmDist < refSize * 0.45)
        || (dTorso < refSize * 0.28 && iou >= 0.55 && lmDist < refSize * 0.52);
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

function snapshotLm(lm) {
  if (!lm) return null;
  const out = new Array(lm.length);
  for (const i of CORE_SNAP_JOINTS) {
    const q = lm[i];
    if (q) out[i] = { x: q.x, y: q.y, z: q.z ?? 0, visibility: visOf(q) };
  }
  return out;
}

// Tracks one player in an optional horizontal zone (unmirrored x in [0, 1]).
// Matches by torso center & torso size (immune to limb extension) with dt-scaled tolerance (A1),
// skips ambiguous frames without immediate permanent loss (A2), tracks independent bystanders to
// prevent crossing/overlapping lock hijacking, and supports automatic re-locking after absence (A3).
export function createTracker({ zone = [0, 1], cfg = CONFIG, reacquire = false } = {}) {
  let lock = null; // { torsoCx, torsoCy, torsoSize, anchorSize, cx, cy, size, vx, vy, lmSnap, seenT, manual, lost, ambiguous }
  let relockCand = null; // { torsoCx, torsoCy, sinceT }
  let bystanders = []; // [{ cx, cy, size, vx, vy, seenT, seenCount, maxDistFromLock }]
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

  function activeBystanders(t) {
    return bystanders.filter((b) => t >= b.seenT && (t - b.seenT) <= 0.75 && (b.seenCount >= 2 || b.maxDistFromLock >= 0.14));
  }

  function predictBystander(b, t) {
    const dt = Math.max(0, Math.min(0.45, t - b.seenT));
    return { x: b.cx + b.vx * dt, y: b.cy + b.vy * dt };
  }

  function protectedZone(t) {
    if (!lock || lock.lost) return null;
    const radius = Math.max(0.22, lock.anchorSize * 1.3);
    for (const b of activeBystanders(t)) {
      const pred = predictBystander(b, t);
      const dPred = Math.hypot(pred.x - lock.torsoCx, pred.y - lock.torsoCy);
      const dLast = Math.hypot(b.cx - lock.torsoCx, b.cy - lock.torsoCy);
      if (Math.min(dPred, dLast) <= radius) {
        return { cx: lock.torsoCx, cy: lock.torsoCy, r: Math.max(0.18, lock.anchorSize * 1.1) };
      }
    }
    return null;
  }

  function matchBystanderTrack(cand, t) {
    let best = null;
    for (const b of activeBystanders(t)) {
      const ratio = cand.box.torsoSize / Math.max(0.05, b.size);
      if (ratio < 0.78 || ratio > 1.28) continue;
      const pred = predictBystander(b, t);
      const distPred = Math.hypot(cand.box.torsoCx - pred.x, cand.box.torsoCy - pred.y);
      const distLast = Math.hypot(cand.box.torsoCx - b.cx, cand.box.torsoCy - b.cy);
      const dist = Math.min(distPred, distLast);
      const lim = Math.max(0.11, cand.box.torsoSize * 0.65);
      if (dist <= lim && (!best || dist < best.dist)) {
        best = { b, dist, distPred, pred };
      }
    }
    return best;
  }

  // Returns true if a candidate matches an already-tracked moving/approaching bystander
  // closely enough that accepting it would risk silently hijacking the lock during overlap/occlusion.
  function isLikelyBystanderHijack(cand, t) {
    if (!lock || lock.lost) return false;
    const bm = matchBystanderTrack(cand, t);
    if (!bm) return false;
    const { b, distPred } = bm;
    const lockDist = Math.hypot(cand.box.torsoCx - lock.torsoCx, cand.box.torsoCy - lock.torsoCy);
    const dxLock = cand.box.torsoCx - lock.torsoCx;
    const movingX = Math.abs(b.vx) >= 0.12;
    const sameDirAsBystander = movingX && Math.abs(dxLock) >= 0.015 && Math.sign(dxLock) === Math.sign(b.vx);

    // 1. Moving bystander predicted right on top of this candidate (classic crossing/occlusion)
    if (movingX && distPred <= 0.055 && (distPred <= lockDist * 0.9 || sameDirAsBystander || lockDist < 0.045)) {
      return true;
    }
    // 2. Bystander size clearly matches this candidate much better than the locked player's anchor size
    const sizeErrLock = Math.abs(1 - cand.box.torsoSize / Math.max(0.05, lock.anchorSize));
    const sizeErrBy = Math.abs(1 - cand.box.torsoSize / Math.max(0.05, b.size));
    if (sizeErrLock > 0.12 && sizeErrBy + 0.06 < sizeErrLock && distPred < 0.09) {
      return true;
    }
    // 3. Approaching bystander has walked into overlap and candidate posture diverges sharply from locked player
    if (distPred < lockDist * 0.65 && lockDist >= 0.03) {
      return true;
    }
    return false;
  }

  function observeBystanders(unclaimed, t) {
    bystanders = bystanders.filter((b) => t >= b.seenT && (t - b.seenT) <= 0.85);
    const used = new Set();
    for (const c of unclaimed) {
      let bestIdx = -1, bestDist = Infinity;
      bystanders.forEach((b, idx) => {
        if (used.has(idx)) return;
        const ratio = c.box.torsoSize / Math.max(0.05, b.size);
        if (ratio < 0.75 || ratio > 1.33) return;
        const pred = predictBystander(b, t);
        const d = Math.min(
          Math.hypot(c.box.torsoCx - pred.x, c.box.torsoCy - pred.y),
          Math.hypot(c.box.torsoCx - b.cx, c.box.torsoCy - b.cy),
        );
        const lim = Math.max(0.15, c.box.torsoSize * 0.85);
        if (d <= lim && d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });

      const dFromLock = lock ? Math.hypot(c.box.torsoCx - lock.torsoCx, c.box.torsoCy - lock.torsoCy) : 1;
      if (bestIdx >= 0) {
        used.add(bestIdx);
        const b = bystanders[bestIdx];
        const dt = Math.max(1 / 60, t - b.seenT);
        const clampV = (v) => Math.max(-2.5, Math.min(2.5, v));
        const ivx = clampV((c.box.torsoCx - b.cx) / dt);
        const ivy = clampV((c.box.torsoCy - b.cy) / dt);
        b.vx = b.seenCount === 1 ? ivx : b.vx * 0.5 + ivx * 0.5;
        b.vy = b.seenCount === 1 ? ivy : b.vy * 0.5 + ivy * 0.5;
        b.cx = c.box.torsoCx;
        b.cy = c.box.torsoCy;
        b.size = b.size * 0.8 + c.box.torsoSize * 0.2;
        b.seenT = t;
        b.seenCount++;
        b.maxDistFromLock = Math.max(b.maxDistFromLock, dFromLock);
      } else {
        const sizeDiff = lock ? Math.abs(1 - c.box.torsoSize / Math.max(0.05, lock.anchorSize)) : 1;
        if (!lock || dFromLock >= 0.03 || sizeDiff >= 0.14) {
          bystanders.push({
            cx: c.box.torsoCx,
            cy: c.box.torsoCy,
            size: c.box.torsoSize,
            vx: 0,
            vy: 0,
            seenT: t,
            seenCount: 1,
            maxDistFromLock: dFromLock,
          });
        }
      }
    }
  }

  function matchScore(b, t = null, poseLm = null) {
    if (!lock) return Infinity;
    const dx = Math.abs(b.torsoCx - lock.torsoCx);
    const dy = Math.abs(b.torsoCy - lock.torsoCy);
    const dt = t != null ? Math.max(1 / 30, Math.min(2.0, t - lock.seenT)) : 1 / 30;
    // Allow generous vertical tolerance for low-FPS squats/jumps/bends while keeping horizontal jump tight against bystanders.
    const dtScaleX = 1 + Math.min(0.65, Math.max(0, dt - 0.06) * 1.5);
    const dtScaleY = 1 + Math.min(1.4, Math.max(0, dt - 0.05) * 3.5);
    const baseSize = Math.max(0.06, lock.anchorSize || lock.torsoSize);
    const maxDx = Math.max(0.12, baseSize * 0.65) * dtScaleX;
    const maxDy = Math.max(cfg.trackMatchMin ?? 0.14, baseSize * 1.10) * dtScaleY;
    // Torso projection may shorten during deep forward bends (windmill ~0.55x),
    // but cannot suddenly grow >1.22x unless a closer bystander stepped in front.
    const anchorRatio = b.torsoSize / baseSize;
    if (dx > maxDx || dy > maxDy || anchorRatio <= 0.42 || anchorRatio >= 1.22) return Infinity;

    let score = Math.hypot(dx, dy) + Math.abs(1 - anchorRatio) * 0.45;
    if (poseLm && lock.lmSnap && dt <= 0.35) {
      const snapDist = meanLandmarkDist(poseLm, lock.lmSnap, 0.25, CORE_SNAP_JOINTS);
      if (Number.isFinite(snapDist)) score += snapDist * 0.30;
    }
    return score;
  }

  function keep(c, t, manual) {
    const prev = lock && !lock.lost ? lock : null;
    const prevAnchor = prev?.anchorSize ?? c.box.torsoSize;
    const ratio = c.box.torsoSize / Math.max(0.05, prevAnchor);
    // Slowly adapt anchorSize only when close to baseline (ignores forward-bend foreshortening)
    const nextAnchor = (prev && ratio >= 0.88 && ratio <= 1.12)
      ? prevAnchor * 0.94 + c.box.torsoSize * 0.06
      : (prev ? prevAnchor : c.box.torsoSize);
    let vx = 0, vy = 0;
    if (prev && t > prev.seenT) {
      const dt = Math.max(1 / 60, t - prev.seenT);
      vx = prev.vx * 0.6 + ((c.box.torsoCx - prev.torsoCx) / dt) * 0.4;
      vy = prev.vy * 0.6 + ((c.box.torsoCy - prev.torsoCy) / dt) * 0.4;
    }
    lock = {
      torsoCx: c.box.torsoCx,
      torsoCy: c.box.torsoCy,
      torsoSize: c.box.torsoSize,
      anchorSize: nextAnchor,
      cx: c.box.cx,
      cy: c.box.cy,
      size: c.box.size,
      vx,
      vy,
      lmSnap: snapshotLm(c.p?.lm),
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
        lock = null; // fresh baseline anchor on relock
        keep(best, t, false);
        bystanders = [];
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
    get _anchor() { return lock && !lock.lost ? lock : null; },
    _protectedZone(t) { return protectedZone(t); },
    _isLikelyBystander(cand, t) { return isLikelyBystanderHijack(cand, t); },
    _observeBystanders(unclaimed, t) { observeBystanders(unclaimed, t); },
    reset() { lock = null; relockCand = null; bystanders = []; lastTrackState = 'unlocked'; },

    selectAt(x, y, poses, t, taken = []) {
      if (!inZoneStrict(x)) return false;
      const deduped = dedupePoses(poses);
      const hit = deduped
        .filter(({ index, box: b }) => !taken.includes(index)
          && inZoneStrict(b.torsoCx)
          && x >= b.x0 - 0.03 && x <= b.x1 + 0.03
          && y >= b.y0 - 0.05 && y <= b.y1 + 0.05);
      if (!hit.length) return false;
      lock = null;
      bystanders = [];
      keep(hit.reduce((a, c) => (d2(c.box, x, y) < d2(a.box, x, y) ? c : a)), t, true);
      return true;
    },

    matchCost(box, t = null, poseLm = null) {
      return matchScore(box, t, poseLm);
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
      // Keeps lock anchor frozen at last verified position/size so crossing bystanders cannot drag it.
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
        bystanders = [];
        lastTrackState = 'unlocked';
      }
      const pz = protectedZone(t);
      const deduped = _deduped || dedupePoses(poses, {
        anchors: lock && !lock.lost ? [lock] : [],
        protectedZones: pz ? [pz] : [],
      });
      const list = deduped.filter((x) => !taken.includes(x.index));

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
          .map((x) => ({ x, cost: matchScore(x.box, t, x.p?.lm) }))
          .filter((m) => Number.isFinite(m.cost))
          .sort((a, b) => a.cost - b.cost);

        if (matches.length >= 2 && (matches[1].cost - matches[0].cost) < 0.045) {
          if (!_deduped) observeBystanders(list, t);
          return this.miss(t, { ambiguous: true });
        }
        if (matches.length >= 1) {
          const chosen = matches[0].x;
          if (isLikelyBystanderHijack(chosen, t)) {
            if (!_deduped) observeBystanders(list, t);
            return this.miss(t, { ambiguous: true });
          }
          if (!_deduped) observeBystanders(list.filter((c) => c.index !== chosen.index), t);
          return this.accept(chosen, t);
        }
        if (!_deduped) observeBystanders(list, t);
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
      if (!_deduped) observeBystanders(list.filter((c) => c.index !== best.index), t);
      return this.accept(best, t);
    },
  };
}

// Centralized multi-player pose assignment: deduplicates overlapping skeletons with identity continuity
// and bystander overlap protection (A2), checks both per-player equidistant-candidate ambiguity and
// cross-player contention before accepting, and tracks bystanders to prevent crossing hijacks.
export function assignPlayers(trackers, poses, t, { autoLocks = [], cfg = CONFIG } = {}) {
  const anchors = trackers.map((tr) => tr._anchor).filter(Boolean);
  const protectedZones = trackers.map((tr) => tr._protectedZone?.(t)).filter(Boolean);
  const candidates = dedupePoses(poses, { anchors, protectedZones });
  const results = trackers.map(() => null);
  const taken = new Set();

  // Pass 1: Locked (non-lost) trackers evaluate all compatible candidates
  const lockedPairs = [];
  const pairsByPlayer = new Map();
  trackers.forEach((tr, pi) => {
    const autoLock = autoLocks[pi] ?? true;
    if (!autoLock && tr.locked) return;
    if (!tr.locked || tr.lost) return;
    const mine = [];
    candidates.forEach((c) => {
      const cost = tr.matchCost(c.box, t, c.p?.lm);
      if (Number.isFinite(cost)) {
        const pair = { pi, c, cost };
        mine.push(pair);
        lockedPairs.push(pair);
      }
    });
    if (mine.length) {
      mine.sort((a, b) => a.cost - b.cost);
      pairsByPlayer.set(pi, mine);
    }
  });

  const ambiguousPlayers = new Set();

  // Ambiguity check A: Single locked player has >=2 near-equidistant candidates (e.g., 0.42 & 0.58 around 0.50)
  for (const [pi, mine] of pairsByPlayer) {
    if (mine.length >= 2 && (mine[1].cost - mine[0].cost) < 0.045) {
      ambiguousPlayers.add(pi);
    }
  }

  // Ambiguity check B: Two locked players contend for the SAME primary pose with similar cost
  const poseContenders = new Map();
  for (const [pi, mine] of pairsByPlayer) {
    if (ambiguousPlayers.has(pi)) continue;
    const best = mine[0];
    const arr = poseContenders.get(best.c.index) || [];
    arr.push(best);
    poseContenders.set(best.c.index, arr);
  }
  for (const [, arr] of poseContenders) {
    if (arr.length >= 2) {
      arr.sort((a, b) => a.cost - b.cost);
      if (arr[1].cost - arr[0].cost < 0.04) {
        ambiguousPlayers.add(arr[0].pi);
        ambiguousPlayers.add(arr[1].pi);
      }
    }
  }

  // Ambiguity/hijack check C: Best candidate matches an active crossing/approaching bystander track
  for (const [pi, mine] of pairsByPlayer) {
    if (ambiguousPlayers.has(pi)) continue;
    if (trackers[pi]._isLikelyBystander?.(mine[0].c, t)) {
      ambiguousPlayers.add(pi);
    }
  }

  lockedPairs.sort((a, b) => a.cost - b.cost);
  for (const { pi, c } of lockedPairs) {
    if (results[pi] || taken.has(c.index) || ambiguousPlayers.has(pi)) continue;
    const tr = trackers[pi];
    if (tr._isLikelyBystander?.(c, t)) {
      ambiguousPlayers.add(pi);
      continue;
    }
    taken.add(c.index);
    results[pi] = tr.accept(c, t);
  }

  // Pass 2: Handle unmatched locked trackers (ambiguous / grace / lost / auto-relock) and unlocked trackers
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

  // Update bystander tracks with all unclaimed candidates so crossing/approaching bystanders stay tracked
  const unclaimed = candidates.filter((c) => !taken.has(c.index));
  trackers.forEach((tr) => {
    tr._observeBystanders?.(unclaimed, t);
  });

  void cfg;
  return results;
}

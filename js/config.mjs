export const LEVELS = { easy: '輕鬆', standard: '標準', strict: '嚴格' };

export const CATEGORIES = [
  { id: 'cardio', label: '心肺及節奏', desc: '提升心率同節奏爆發力', exercises: ['jack', 'knees', 'squat_jump'] },
  { id: 'lower', label: '下肢力量', desc: '鍛鍊大腿、臀部同下肢穩定', exercises: ['squat', 'side_lunge', 'squat_hold'] },
  { id: 'coord', label: '協調及平衡', desc: '核心轉體、手腳協調同單腳平衡', exercises: ['cross_crunch', 'windmill', 'cross_punch', 'single_leg_balance'] },
];

export const THRESHOLDS = {
  squat: {
    easy:     { knee: 125, hipDrop: 0.12 },
    standard: { knee: 110, hipDrop: 0.19 },
    strict:   { knee: 95,  hipDrop: 0.27 },
    knee3Offset: 12, kneeLeniency: 0.8, restKnee: 160, restDrop: 0.10, straightKnee: 165, leanMax: 60, minRep: 0.40,
    maxFootLift: 0.12, footLiftFrames: 2,
  },
  jack: {
    easy:     { arm: 105, leg: 24, armMin: 90 },
    standard: { arm: 125, leg: 30, armMin: 110 },
    strict:   { arm: 145, leg: 36, armMin: 130 },
    restArm: 55, restLeg: 22.5, armZero: 30, legZero: 12, minRep: 0.25,
    minAnkleOut: 0.035, syncWindow: 0.22,
  },
  knees: {
    easy:     { lift: 0.55, air: 0.04, leanMax: 30 },
    standard: { lift: 0.70, air: 0.06, leanMax: 25 },
    strict:   { lift: 0.82, air: 0.08, leanMax: 20 },
    restLift: 0.30, restAir: 0.045, maxKneeFlex: 142, maxSupportAir: 0.055, minRep: 0.12,
  },
  cross_crunch: {
    easy:     { lift: 0.50, dist2: 0.42, dist3: 0.68 },
    standard: { lift: 0.65, dist2: 0.33, dist3: 0.57 },
    strict:   { lift: 0.78, dist2: 0.25, dist3: 0.47 },
    restLift: 0.30, elbowShiftMin: 0.12, midlineBand: 0.08, minAir: 0.045, maxSupportAir: 0.055, minRep: 0.25,
  },
  squat_hold: {
    easy:     { kneeMin: 85, kneeMax: 135, hipDrop: 0.12, leanMax: 45 },
    standard: { kneeMin: 80, kneeMax: 120, hipDrop: 0.19, leanMax: 38 },
    strict:   { kneeMin: 75, kneeMax: 108, hipDrop: 0.25, leanMax: 32 },
    knee3Offset: 12, maxKneeDiff: 22, maxFootY: 0.05, maxFootX: 0.10,
  },
  single_leg_balance: {
    easy:     { air: 0.08, supportKnee: 145, leanMax: 22 },
    standard: { air: 0.12, supportKnee: 155, leanMax: 16 },
    strict:   { air: 0.16, supportKnee: 160, leanMax: 12 },
    maxSupportY: 0.04, maxSupportX: 0.08, maxHipShift: 0.26, minSep: 0.08,
  },
  windmill: {
    easy:     { lean: 32, dist2: 0.60, dist3: 0.82, minKnee: 135 },
    standard: { lean: 42, dist2: 0.48, dist3: 0.69, minKnee: 145 },
    strict:   { lean: 50, dist2: 0.38, dist3: 0.57, minKnee: 150 },
    restLean: 20, restKnee: 155, maxFootAir: 0.05, minRep: 0.25,
  },
  side_lunge: {
    easy:     { activeKnee: 130, straightKnee: 145, shift: 0.18, hipDrop: 0.07 },
    standard: { activeKnee: 115, straightKnee: 155, shift: 0.24, hipDrop: 0.11 },
    strict:   { activeKnee: 103, straightKnee: 160, shift: 0.30, hipDrop: 0.15 },
    knee3Offset: 10, restShift: 0.08, restKnee: 155, restDrop: 0.06, maxFootSlide: 0.12, maxFootAir: 0.055, minRep: 0.25,
  },
  cross_punch: {
    easy:     { elbow: 148, cross: 0.08, angMin: 10, angMax: 50 },
    standard: { elbow: 158, cross: 0.15, angMin: 15, angMax: 45 },
    strict:   { elbow: 165, cross: 0.22, angMin: 20, angMax: 40 },
    minTravel: 0.50, guardElbowMax: 135, restElbow: 115, leanMax: 25, minRep: 0.25,
  },
  squat_jump: {
    easy:     { hipDrop: 0.10, knee: 130, air: 0.035, hipRise: 0.020 },
    standard: { hipDrop: 0.16, knee: 115, air: 0.050, hipRise: 0.035 },
    strict:   { hipDrop: 0.22, knee: 105, air: 0.065, hipRise: 0.050 },
    knee3Offset: 12, kneeLeniency: 0.82, takeoffKnee: 145, restKnee: 158, restDrop: 0.10, leanMax: 60,
    maxBottomToTakeoff: 0.80, maxAirborne: 0.90, maxLandingToSettle: 1.20,
    minAirFrames: 2, minAirDuration: 0.045, settleDuration: 0.15, maxFrameGap: 0.12, minRep: 0.35,
  },
};

export const CONFIG = {
  minVis: 0.50,
  lostSeconds: 0.20,
  trackHoldSeconds: 1.50,
  trackMatchMin: 0.12,
  centerDeadzone: 0.03,
  readySeconds: 1.50,
  countdownSeconds: 3,
  startP: 0.30,
  peakExitP: 0.80,
  attemptP: 0.55,
  faultRatio: 0.40,
  holdAcquire: 0.25,
  holdMaxDt: 0.55,
  holdGraceOcclusion: 0.35,
  holdBadConfirm: 0.12,
  holdBadFrames: 2,
  holdNoStartLimit: 10.0,
  filter: { minCutoff: 2.2, beta: 9, dCutoff: 1 },
  lowLatFilter: { minCutoff: 8.0, beta: 25, dCutoff: 2 },
};

export const STORAGE_PREFIX = 'stand-sport:';
export const STORAGE_VERSION = 'v1';

export const MODELS = {
  full: {
    label: '高準確（建議）',
    local: './models/pose_landmarker_full.task',
    cdn: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    sha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  },
  lite: {
    label: '高速（舊電腦用）',
    local: './models/pose_landmarker_lite.task',
    cdn: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
};

export const VISION_VERSION = '1.2.3';
export const VISION_LOCAL = './vendor/tasks-vision/vision_bundle.mjs';
export const WASM_LOCAL = './vendor/tasks-vision/wasm';
export const VISION_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/vision_bundle.mjs`;
export const WASM_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;

export const ASSET_HASHES = {
  'models/pose_landmarker_full.task': '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  'models/pose_landmarker_lite.task': '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  'vendor/tasks-vision/vision_bundle.mjs': 'fb0c02c296f44ce0cc324ba16bd646d8773eb4a7847db4019cc4d0430db7a9b5',
  'vendor/tasks-vision/wasm/vision_wasm_internal.js': '2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309',
  'vendor/tasks-vision/wasm/vision_wasm_internal.wasm': '225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf',
};

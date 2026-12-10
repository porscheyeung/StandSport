export const LEVELS = { easy: '輕鬆', standard: '標準', strict: '嚴格' };

export const CATEGORIES = [
  { id: 'cardio', label: '心肺及節奏', desc: '提升心率同節奏爆發力', exercises: ['jack', 'knees', 'squat_jump'] },
  { id: 'lower', label: '下肢力量', desc: '鍛鍊大腿、臀部同下肢穩定', exercises: ['squat', 'side_lunge', 'squat_hold'] },
  { id: 'coord', label: '協調及平衡', desc: '核心轉體、手腳協調同單腳平衡', exercises: ['cross_crunch', 'windmill', 'cross_punch', 'single_leg_balance'] },
];

export const THRESHOLDS = {
  squat: {
    easy:     { knee: 140, hipDrop: 0.085 },
    standard: { knee: 124, hipDrop: 0.15 },
    strict:   { knee: 102, hipDrop: 0.24 },
    knee3Offset: 12, kneeLeniency: 0.82, restKnee: 155, restDrop: 0.10, straightKnee: 160, leanMax: 64, minRep: 0.35,
    maxFootLift: 0.13, footLiftFrames: 2,
  },
  jack: {
    easy:     { arm: 85,  leg: 23.0, armMin: 72,  wristMargin: 0.22 },
    standard: { arm: 106, leg: 26.5, armMin: 92,  wristMargin: 0.14 },
    strict:   { arm: 135, leg: 33.5, armMin: 120, wristMargin: 0.08 },
    restArm: 55, restLeg: 22.5, armZero: 30, legZero: 12, minRep: 0.22,
    minAnkleOut: 0.035, syncWindow: 0.22,
  },
  knees: {
    easy:     { lift: 0.38, air: 0.028, leanMax: 38 },
    standard: { lift: 0.56, air: 0.048, leanMax: 30 },
    strict:   { lift: 0.75, air: 0.072, leanMax: 22 },
    restLift: 0.25, restAir: 0.04, maxKneeFlex: 150, maxSupportAir: 0.065, minRep: 0.12,
  },
  cross_crunch: {
    easy:     { lift: 0.35, dist2: 0.56, dist3: 0.86 },
    standard: { lift: 0.52, dist2: 0.42, dist3: 0.69 },
    strict:   { lift: 0.72, dist2: 0.28, dist3: 0.51 },
    restLift: 0.26, elbowShiftMin: 0.09, midlineBand: 0.12, minAir: 0.032, maxSupportAir: 0.065, minRep: 0.22,
  },
  squat_hold: {
    easy:     { kneeMin: 70, kneeMax: 148, hipDrop: 0.085, leanMax: 56 },
    standard: { kneeMin: 70, kneeMax: 132, hipDrop: 0.15,  leanMax: 46 },
    strict:   { kneeMin: 70, kneeMax: 114, hipDrop: 0.225, leanMax: 35 },
    knee3Offset: 12, maxKneeDiff: 28, maxFootY: 0.065, maxFootX: 0.13,
  },
  single_leg_balance: {
    easy:     { air: 0.055, supportKnee: 135, leanMax: 30 },
    standard: { air: 0.095, supportKnee: 148, leanMax: 20 },
    strict:   { air: 0.145, supportKnee: 157, leanMax: 13.5 },
    maxSupportY: 0.055, maxSupportX: 0.11, maxHipShift: 0.32, minSep: 0.07,
  },
  windmill: {
    easy:     { lean: 22, dist2: 0.78, dist3: 1.02, minKnee: 124 },
    standard: { lean: 34, dist2: 0.60, dist3: 0.83, minKnee: 136 },
    strict:   { lean: 46, dist2: 0.42, dist3: 0.62, minKnee: 147 },
    restLean: 18, restKnee: 150, maxFootAir: 0.065, minRep: 0.22,
  },
  side_lunge: {
    easy:     { activeKnee: 143, straightKnee: 136, shift: 0.125, hipDrop: 0.048 },
    standard: { activeKnee: 127, straightKnee: 148, shift: 0.19,  hipDrop: 0.088 },
    strict:   { activeKnee: 109, straightKnee: 157, shift: 0.275, hipDrop: 0.138 },
    knee3Offset: 10, restShift: 0.09, restKnee: 152, restDrop: 0.055, maxFootSlide: 0.14, maxFootAir: 0.065, minRep: 0.22,
  },
  cross_punch: {
    easy:     { elbow: 134, cross: 0.055, angMin: 2,  angMax: 62 },
    standard: { elbow: 147, cross: 0.115, angMin: 8,  angMax: 54 },
    strict:   { elbow: 160, cross: 0.20,  angMin: 16, angMax: 44 },
    minTravel: 0.38, guardElbowMax: 142, restElbow: 120, leanMax: 30, minRep: 0.22,
  },
  squat_jump: {
    easy:     { hipDrop: 0.07,  knee: 143, air: 0.024, hipRise: 0.014 },
    standard: { hipDrop: 0.125, knee: 126, air: 0.040, hipRise: 0.028 },
    strict:   { hipDrop: 0.20,  knee: 110, air: 0.059, hipRise: 0.045 },
    knee3Offset: 12, kneeLeniency: 0.84, takeoffKnee: 140, restKnee: 154, restDrop: 0.10, leanMax: 64,
    maxBottomToTakeoff: 0.95, maxAirborne: 0.95, maxLandingToSettle: 1.30,
    minAirFrames: 2, minAirDuration: 0.045, settleDuration: 0.12, maxFrameGap: 0.12, minRep: 0.30,
  },
};

export const CONFIG = {
  minVis: 0.50,
  minVisPlay: 0.32,
  hintDelaySeconds: 0.50,
  lostSeconds: 0.70,
  trackHoldSeconds: 1.50,
  autoRelockSeconds: 0.90,
  trackMatchMin: 0.14,
  centerDeadzone: 0.03,
  poseConfidence: 0.40,
  maxYawFrontal: 60,
  readySeconds: 1.50,
  countdownSeconds: 3,
  startP: 0.30,
  peakExitP: 0.80,
  attemptP: 0.55,
  faultRatio: 0.40,
  holdAcquire: 0.25,
  holdMaxDt: 0.55,
  holdSlowMaxDt: 1.25,
  holdStallTimeout: 2.50,
  holdStallMaxAccum: 4.00,
  holdGraceOcclusion: 0.70,
  holdBadConfirm: 0.45,
  holdBadFrames: 2,
  holdNoStartLimit: 10.0,
  filter: { minCutoff: 2.0, beta: 10, dCutoff: 1 },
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

import { CONFIG, MODELS, VISION_CDN, VISION_LOCAL, WASM_CDN, WASM_LOCAL } from './config.mjs';

let analyticsBlocked = false;

export function installAnalyticsBlocker() {
  if (analyticsBlocked || typeof window === 'undefined' || !window.fetch) return;
  analyticsBlocked = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    if (/(^|\/\/)odml\.pa\.googleapis\.com/.test(url)) {
      return Promise.reject(new TypeError('Blocked telemetry endpoint'));
    }
    return realFetch(input, init);
  };
}

export function classifyCameraError(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') {
    return {
      title: '鏡頭權限被拒絕',
      html: '遊戲需要用前置鏡頭先可以自動計數。<br>請按網址列左邊嘅<strong>鎖頭或鏡頭圖示</strong>，將「鏡頭」改做<strong>允許</strong>，然後按「再試」。<br>影像只喺呢部裝置處理，唔會上傳、唔會錄影。',
    };
  }
  if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') {
    return {
      title: '搵唔到鏡頭',
      html: '請確認裝置有可用鏡頭並已接好，然後按「再試」。',
    };
  }
  if (n === 'NotReadableError' || n === 'AbortError' || n === 'TrackStartError') {
    return {
      title: '鏡頭被其他程式佔用',
      html: '請關閉 Zoom、Teams、相機或其他正在使用鏡頭嘅分頁，然後按「再試」。',
    };
  }
  const msg = String((e && (e.message || e.name)) || '未知錯誤').replace(/[<>&]/g, '');
  return {
    title: '開唔到鏡頭',
    html: `出現問題：${msg}。請重新整理網頁再試。`,
  };
}

export function createCameraController(videoEl) {
  let stream = null;
  let landmarker = null;
  let landmarkerModel = '';
  let lastVideoTime = -1;
  let detectMs = 0;
  let requestSeq = 0;

  async function startCamera(deviceId = '') {
    stopCamera();
    const mySeq = ++requestSeq;
    const constraints = {
      facingMode: 'user',
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
    };
    if (deviceId) constraints.deviceId = { exact: deviceId };
    let acquired = null;
    try {
      acquired = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
    } catch (e) {
      if (mySeq !== requestSeq) {
        const err = new Error('Camera request cancelled');
        err.name = 'CancelledError';
        throw err;
      }
      if (e.name === 'OverconstrainedError' && deviceId) {
        return startCamera('');
      }
      if (e.name === 'OverconstrainedError') {
        acquired = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } else {
        throw e;
      }
    }
    if (mySeq !== requestSeq) {
      acquired?.getTracks().forEach((t) => t.stop());
      const err = new Error('Camera request cancelled');
      err.name = 'CancelledError';
      throw err;
    }
    stream = acquired;
    videoEl.srcObject = stream;
    await videoEl.play().catch(() => {});
    if (mySeq !== requestSeq) {
      stopCamera();
      const err = new Error('Camera request cancelled');
      err.name = 'CancelledError';
      throw err;
    }
    if (!videoEl.videoWidth) {
      await new Promise((resolve) => {
        const onMeta = () => resolve();
        videoEl.addEventListener('loadedmetadata', onMeta, { once: true });
        setTimeout(resolve, 4000);
      });
    }
    if (mySeq !== requestSeq) {
      stopCamera();
      const err = new Error('Camera request cancelled');
      err.name = 'CancelledError';
      throw err;
    }
    lastVideoTime = -1;
    return stream;
  }

  function stopCamera() {
    requestSeq++;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (videoEl) videoEl.srcObject = null;
  }

  async function loadVision({ forceCdn = false } = {}) {
    installAnalyticsBlocker();
    if (!forceCdn) {
      try {
        const modUrl = new URL(VISION_LOCAL, document.baseURI).href;
        const wasmUrl = new URL(WASM_LOCAL, document.baseURI).href;
        const mod = await import(modUrl);
        return { mod, wasm: wasmUrl, source: 'local' };
      } catch (e) {
        console.warn('本地 tasks-vision 載入失敗，轉用固定版本 CDN', e);
      }
    }
    const mod = await import(VISION_CDN);
    return { mod, wasm: WASM_CDN, source: 'cdn' };
  }

  async function ensureLandmarker({ modelKey = 'full', numPoses = 3, forceCpu = false } = {}) {
    installAnalyticsBlocker();
    if (landmarker && landmarkerModel === modelKey) {
      await landmarker.setOptions({ numPoses });
      return landmarker;
    }
    if (landmarker) {
      try { landmarker.close(); } catch { /* ignore */ }
      landmarker = null;
    }
    const m = MODELS[modelKey] || MODELS.full;
    const delegates = forceCpu ? ['CPU'] : ['GPU', 'CPU'];
    const localModelUrl = new URL(m.local, document.baseURI).href;

    const plans = [
      { forceCdnVision: false, modelUrl: localModelUrl },
      { forceCdnVision: false, modelUrl: m.cdn },
      { forceCdnVision: true, modelUrl: localModelUrl },
      { forceCdnVision: true, modelUrl: m.cdn },
    ];

    let lastErr = null;
    for (const plan of plans) {
      let vision;
      try {
        vision = await loadVision({ forceCdn: plan.forceCdnVision });
      } catch (e) {
        lastErr = e;
        continue;
      }
      const fileset = {
        wasmLoaderPath: `${vision.wasm}/vision_wasm_internal.js`,
        wasmBinaryPath: `${vision.wasm}/vision_wasm_internal.wasm`,
      };
      for (const delegate of delegates) {
        try {
          const conf = CONFIG.poseConfidence ?? 0.40;
          landmarker = await vision.mod.PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: plan.modelUrl, delegate },
            runningMode: 'VIDEO',
            numPoses,
            minPoseDetectionConfidence: conf,
            minPosePresenceConfidence: conf,
            minTrackingConfidence: conf,
          });
          landmarkerModel = modelKey;
          console.info('PoseLandmarker ready:', plan.modelUrl, delegate, vision.source);
          return landmarker;
        } catch (e) {
          lastErr = e;
          console.warn('PoseLandmarker init failed:', plan.modelUrl, delegate, e);
        }
      }
    }
    throw lastErr || new Error('PoseLandmarker failed');
  }

  function detect(nowMs) {
    if (!landmarker || !videoEl || videoEl.readyState < 2) {
      return { poses: [], aspect: 16 / 9, fresh: false, videoTime: -1 };
    }
    const aspect = videoEl.videoWidth / videoEl.videoHeight || 16 / 9;
    if (videoEl.currentTime === lastVideoTime) {
      return { poses: [], aspect, fresh: false, videoTime: lastVideoTime };
    }
    lastVideoTime = videoEl.currentTime;
    const t0 = performance.now();
    const res = landmarker.detectForVideo(videoEl, nowMs);
    detectMs = detectMs ? detectMs * 0.85 + (performance.now() - t0) * 0.15 : performance.now() - t0;
    const poses = (res.landmarks || []).map((lm, i) => ({
      lm,
      world: res.worldLandmarks?.[i] ?? null,
    }));
    return { poses, aspect, fresh: true, videoTime: lastVideoTime };
  }

  return {
    get active() { return !!stream; },
    get detectMs() { return detectMs; },
    startCamera,
    stopCamera,
    ensureLandmarker,
    detect,
  };
}

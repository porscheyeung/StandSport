// Playwright 瀏覽器端到端測試（使用本機 ?sim 確定性時鐘，覆蓋 10 款動作、模式、雙人、重鎖、錯誤處理、隔離儲存、按鈕無 emoji 及五種視窗尺寸）
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const CUSTOM_SHOT_DIR = process.env.STAND_SPORT_SCREENSHOT_DIR || null;
function shotPath(testInfo, name) {
  if (CUSTOM_SHOT_DIR) {
    mkdirSync(CUSTOM_SHOT_DIR, { recursive: true });
    return join(CUSTOM_SHOT_DIR, name);
  }
  return testInfo.outputPath(name);
}

function rectOverlap(a, b) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return ix * iy;
}

async function driveSync(page, plans) {
  await page.evaluate(async (plans) => {
    const sim = await import('/tests/pose-sim.mjs');
    const tracks = plans.map((p) => sim.timeline(p.move, p.segments, { opts: p.opts || {} }));
    const n = Math.max(...tracks.map((t) => t.length));
    let baseT = window.__simT ?? 0;
    for (let i = 0; i < n; i++) {
      const t = baseT + (i + 1) / 30;
      const poses = tracks.map((tr) => (tr[i] ?? tr.at(-1)).lm).filter(Boolean);
      window.__standSport.step(poses, t, 1);
    }
    window.__simT = baseT + n / 30;
  }, plans);
}

const READY = [[0, 1.7], [0, 3.2]]; // 1.5s ready + 3s countdown
const reps = (n, d = 0.4, k = 1) => Array.from({ length: n }, () => [[k, d], [k, 0.12], [0, d], [0, 0.12]]).flat();
const alt = (pairs, l, r) => Array.from({ length: pairs }, () => [
  [0, 0.06, l], [1, 0.35], [1, 0.1], [0, 0.35], [0, 0.1],
  [0, 0.06, r], [1, 0.35], [1, 0.1], [0, 0.35], [0, 0.1],
]).flat();
const L = { cx: 0.75, s: 0.68 }, R = { cx: 0.25, s: 0.68 };

async function setupGame(page, { players = 1, ex = 'squat', mode, limit, level = 'standard', names = [] } = {}) {
  await page.goto('/?sim');
  await page.evaluate(() => { window.__simT = 0; window.__standSport.setClock(0); });
  await page.locator(`input[name=ex][value="${ex}"]`).check({ force: true });
  await page.locator(`input[name=players][value="${players}"]`).check({ force: true });
  if (mode) await page.locator(`input[name=mode][value="${mode}"]`).check({ force: true });
  if (limit) await page.locator(`input[name=limit][value="${limit}"]`).check({ force: true });
  await page.locator(`input[name=level][value="${level}"]`).check({ force: true });
  if (players === 2) {
    for (const [i, n] of names.entries()) await page.locator(`#name${i}`).fill(n);
  }
  await page.getByRole('button', { name: '開始運動' }).click();
  await expect.poll(() => page.evaluate(() => window.__standSport.phase)).toBe('ready');
}

test('首頁規格：10 款動作齊全、分類切換正常、按鈕零 emoji、觸控區 ≥44px、教學示範可暫停重播', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('站立運動');
  await expect(page.locator('input[name=ex]')).toHaveCount(10);
  await expect(page.locator('#exGrid')).toContainText('站立提腿');
  await expect(page.locator('#exGrid')).toContainText('企立交錯碰膝');
  await expect(page.locator('#exGrid')).toContainText('紮馬撐住');
  await expect(page.locator('#exGrid')).toContainText('金雞獨立');
  await expect(page.locator('#exGrid')).toContainText('企立風車觸腳');
  await expect(page.locator('#exGrid')).toContainText('側弓步');
  await expect(page.locator('#exGrid')).toContainText('對角出拳');
  await expect(page.locator('#exGrid')).toContainText('深蹲跳');

  // 預設難度應為「輕鬆」（easy）
  await expect(page.locator('input[name=level][value="easy"]')).toBeChecked();

  // 普通載入（無 ?sim）不應暴露測試注入 API
  expect(await page.evaluate(() => typeof window.__standSport)).toBe('undefined');

  // 所有按鈕不可含 emoji
  const emojiFound = await page.evaluate(() => {
    const re = /\p{Extended_Pictographic}/u;
    return [...document.querySelectorAll('button')].filter((b) => re.test(b.textContent || '')).map((b) => b.textContent);
  });
  expect(emojiFound).toEqual([]);

  // 所有主要操作按鈕（含教學示範控制）尺寸 >= 44x44
  for (const id of ['#startBtn', '#boardBtn', '#settingsBtn', '#guideToggleBtn', '#guideReplayBtn']) {
    const box = await page.locator(id).boundingBox();
    expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44);
    expect(box.width, `${id} width`).toBeGreaterThanOrEqual(44);
  }

  // 分類切換
  await page.getByRole('tab', { name: /下肢力量/ }).click();
  await expect(page.locator('input[name=ex]')).toHaveCount(3);
  await page.getByRole('tab', { name: /全部/ }).click();
  await expect(page.locator('input[name=ex]')).toHaveCount(10);

  // 教學示範暫停與重播
  await page.locator('#guideToggleBtn').click();
  await expect(page.locator('#guideToggleBtn')).toHaveText('播放示範');
  await page.locator('#guideReplayBtn').click();
  await expect(page.locator('#guideToggleBtn')).toHaveText('暫停示範');
});

const SOLO_REPS = [
  ['squat', 'squat', () => reps(3), 3],
  ['jack', 'jack', () => reps(3), 3],
  ['knees', 'kneeL', () => alt(2, 'kneeL', 'kneeR'), 4],
  ['cross_crunch', 'crossCrunchL', () => alt(2, 'crossCrunchL', 'crossCrunchR'), 4],
  ['windmill', 'windmillL', () => alt(2, 'windmillL', 'windmillR'), 4],
  ['side_lunge', 'sideLungeL', () => alt(2, 'sideLungeL', 'sideLungeR'), 4],
  ['cross_punch', 'crossPunchL', () => alt(2, 'crossPunchL', 'crossPunchR'), 4],
];

for (const [ex, move, seqFn, expected] of SOLO_REPS) {
  test(`單人自由練習：${ex} 正確計分 ${expected} 下並入榜`, async ({ page }) => {
    await setupGame(page, { ex, mode: 'free', names: ['測試員'] });
    await driveSync(page, [{ move, segments: [...READY, ...seqFn(), [0, 0.2]] }]);
    expect(await page.evaluate(() => window.__standSport.scores)).toEqual([expected]);
    await page.locator('#finishBtn').click();
    await expect(page.locator('#result')).toBeVisible();
    await expect(page.locator('#resultPlayers .s')).toContainText(String(expected));
  });
}

test('深蹲跳：完整 2 下落地企穩先加分', async ({ page }) => {
  await setupGame(page, { ex: 'squat_jump', mode: 'free' });
  await driveSync(page, [{ move: 'squatJump', segments: READY }]);
  await page.evaluate(async () => {
    const sim = await import('/tests/pose-sim.mjs');
    let t = window.__simT;
    const step = (lm) => { t += 1 / 30; window.__standSport.step([lm], t, 1); };
    for (let r = 0; r < 2; r++) {
      for (let i = 1; i <= 12; i++) step(sim.squatJumpPose(i / 12));
      for (let i = 0; i < 3; i++) step(sim.squatJumpPose(1));
      for (let i = 1; i <= 10; i++) step(sim.squatJumpPose(1 + i / 10));
      for (let i = 0; i < 4; i++) step(sim.squatJumpPose(2));
      for (let i = 1; i <= 8; i++) step(sim.squatJumpPose(2 + i / 8));
      for (let i = 0; i < 8; i++) step(sim.squatJumpPose(3));
    }
    window.__simT = t;
  });
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([2]);
});

test('紮馬撐住＆金雞獨立：倒數挑戰達標自動完成', async ({ page }) => {
  for (const [ex, move] of [['squat_hold', 'squatHold'], ['single_leg_balance', 'balanceL']]) {
    await setupGame(page, { ex, mode: 'countdown_hold', limit: 10 });
    await driveSync(page, [{ move, segments: [...READY, [1, 0.1], [1, 10.6]] }]);
    await expect(page.locator('#result')).toBeVisible();
    await expect(page.locator('#resultTitle')).toContainText('達標');
  }
});

test('雙人對戰：左 5 右 3 準確分區，旁觀者唔計且標籤不壓玩家框；目標賽同幀達標判平手', async ({ page }, testInfo) => {
  await setupGame(page, { players: 2, ex: 'squat', mode: 'free', names: ['大文', '小芬'] });
  await driveSync(page, [
    { move: 'squat', segments: [...READY, ...reps(5, 0.35), [0, 0.3]], opts: L },
    { move: 'squat', segments: [...READY, ...reps(3, 0.65), [0, 0.3]], opts: R },
    { move: 'squat', segments: [...READY, ...reps(6, 0.3), [0, 0.3]], opts: { cx: 0.51, s: 0.34, floor: 0.62 } },
  ]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([5, 3]);
  // Verify bystander '旁觀（唔計）' label does not collide with locked player boxes or labels
  const layout = await page.evaluate(() => window.__standSport.overlayLayout);
  const byLbl = layout.labels.find((l) => l.kind === 'bystander');
  expect(byLbl, '應繪製旁觀者標籤').toBeTruthy();
  expect(byLbl.text).toContain('旁觀');
  for (const pb of layout.playerBoxes) {
    expect(rectOverlap(byLbl, pb), '旁觀標籤不可壓在玩家框上').toBe(0);
  }
  for (const pl of layout.labels.filter((l) => l.kind === 'player')) {
    expect(rectOverlap(byLbl, pl), '旁觀標籤不可重疊玩家標籤').toBe(0);
  }
  await page.screenshot({ path: shotPath(testInfo, 'play-2p.png') });

  // 雙人目標賽同時達標 -> 平手
  await setupGame(page, { players: 2, ex: 'squat', mode: 'target', limit: 10, names: ['甲', '乙'] });
  await driveSync(page, [
    { move: 'squat', segments: [...READY, ...reps(10, 0.35), [0, 0.2]], opts: L },
    { move: 'squat', segments: [...READY, ...reps(10, 0.35), [0, 0.2]], opts: R },
  ]);
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#resultTitle')).toContainText('平手');
});

test('鎖定離開不轉追旁人；點擊畫面重鎖後須校準再計分', async ({ page }) => {
  await setupGame(page, { ex: 'squat', mode: 'free' });
  const by = { cx: 0.22, s: 0.68 };
  await driveSync(page, [
    { move: 'squat', segments: [...READY, ...reps(1), [0, 0.2], [null, 2.2]] },
    { move: 'squat', segments: [[0, 6.4], ...reps(2, 0.35)], opts: by },
  ]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([1]);
  await expect(page.locator('#toast0')).toContainText('鎖定嘅人走咗');
  // 旁人位於未鏡像 x=0.22 -> 鏡像畫面約 78%
  const box = await page.locator('#overlay').boundingBox();
  await page.mouse.click(box.x + box.width * 0.78, box.y + box.height * 0.58);
  await driveSync(page, [{ move: 'squat', segments: [[0, 0.7], ...reps(2), [0, 0.2]], opts: by }]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([3]);
});

test('v1.1 自動重鎖、除錯骨架狀態與過度轉身提示（A3/A7/C5）', async ({ page }) => {
  await setupGame(page, { ex: 'squat', mode: 'free', level: 'easy' });
  await driveSync(page, [{ move: 'squat', segments: [...READY, ...reps(2), [0, 0.2], [null, 2.0]] }]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([2]);
  expect(await page.evaluate(() => window.__standSport.lost)).toEqual([true]);
  // 玩家返回企直 1.6 秒（自動重鎖 0.9s + 企直校準 0.45s）再做 2 下 -> 保留 2 分並升至 4 分
  await driveSync(page, [{ move: 'squat', segments: [[0, 1.7], ...reps(2), [0, 0.2]] }]);
  expect(await page.evaluate(() => window.__standSport.lost)).toEqual([false]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([4]);

  // 過度側身（>60°）在開合跳時顯示「請面向鏡頭」
  await setupGame(page, { ex: 'jack', mode: 'free', level: 'easy' });
  await driveSync(page, [{ move: 'jack', segments: READY }]);
  await page.evaluate(async () => {
    const sim = await import('/tests/pose-sim.mjs');
    const lm = sim.standing();
    // Construct 72-degree rotated world + 2D pose
    const rad = (72 * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const hx = (lm[23].x + lm[24].x) / 2, hy = (lm[23].y + lm[24].y) / 2;
    const rotLm = lm.map((p, i) => {
      const dx = p.x - 0.5, dy = p.y - hy, dz = i === 0 ? -0.045 : 0;
      return { x: 0.5 + dx * cos + dz * sin, y: hy + dy, z: -dx * sin + dz * cos, visibility: 0.9 };
    });
    const rotW = lm.map((p, i) => {
      const dx = p.x - hx, dy = p.y - hy, dz = i === 0 ? -0.045 : 0;
      return { x: (dx * cos + dz * sin) * 2.1, y: dy * 2.1, z: (-dx * sin + dz * cos) * 2.1 };
    });
    let t = window.__simT;
    for (let i = 0; i < 15; i++) { t += 1 / 30; window.__standSport.step([{ lm: rotLm, world: rotW }], t, 1); }
    window.__simT = t;
  });
  expect(await page.evaluate(() => window.__standSport.turnHints[0])).toContain('請面向鏡頭');
  await expect(page.locator('#toast0')).toContainText('請面向鏡頭');
});

test('暫停凍結計數、Esc 返回、儲存隔離不破壞舊版 sport-arena: 資料', async ({ page }) => {
  await page.goto('/?sim');
  await page.evaluate(() => {
    localStorage.setItem('sport-arena:board', JSON.stringify({ old: 123 }));
  });
  await setupGame(page, { ex: 'squat', mode: 'free' });
  await driveSync(page, [{ move: 'squat', segments: [...READY, ...reps(1), [0, 0.2]] }]);
  await page.keyboard.press('Space');
  await expect(page.locator('#pausedLayer')).toBeVisible();
  await driveSync(page, [{ move: 'squat', segments: [...reps(2), [0, 0.2]] }]);
  expect(await page.evaluate(() => window.__standSport.scores)).toEqual([1]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#home')).toBeVisible();
  await page.locator('#boardBtn').click();
  await page.locator('#boardClearAll').click();
  const preserved = await page.evaluate(() => localStorage.getItem('sport-arena:board'));
  expect(preserved).toBe(JSON.stringify({ old: 123 }));
});

test('鏡頭錯誤處理：權限拒絕／找不到鏡頭／被佔用皆有清楚提示與再試按鈕', async ({ page }) => {
  for (const [err, title] of [
    ['NotAllowedError', '鏡頭權限被拒絕'],
    ['NotFoundError', '搵唔到鏡頭'],
    ['NotReadableError', '鏡頭被其他程式佔用'],
  ]) {
    await page.addInitScript((name) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('mock', name));
    }, err);
    await page.goto('/');
    await page.getByRole('button', { name: '開始運動' }).click();
    await expect(page.locator('#msgTitle')).toHaveText(title, { timeout: 20000 });
    await expect(page.getByRole('button', { name: '再試' })).toBeVisible();
  }
});

test('延遲取得鏡頭權限時返回首頁：晚到串流必須立即停止，不可留在首頁運行', async ({ page }) => {
  await page.addInitScript(() => {
    window.__trackState = 'none';
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => {
      window.__resolveCam = () => {
        const track = { readyState: 'live', stop() { this.readyState = 'ended'; window.__trackState = 'ended'; } };
        window.__trackState = 'live';
        resolve({ getTracks: () => [track] });
      };
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '開始運動' }).click();
  await expect(page.locator('#message')).toBeVisible();
  await page.getByRole('button', { name: '返回' }).click();
  await expect(page.locator('#home')).toBeVisible();
  await page.evaluate(() => window.__resolveCam());
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => window.__trackState)).toBe('ended');
  expect(await page.evaluate(() => document.querySelector('#video').srcObject)).toBeNull();
  await expect(page.locator('#home')).toBeVisible();
});

test('五種視窗尺寸版面（1440x900、1366x768、390x844、320x640、844x390）：無橫向溢出、比分卡不遮蓋人物框標籤', async ({ page }, testInfo) => {
  const sizes = [
    ['desktop-1440', 1440, 900],
    ['desktop-1366', 1366, 768],
    ['mobile-390', 390, 844],
    ['mobile-320', 320, 640],
    ['landscape-844', 844, 390],
  ];
  for (const [tag, width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto('/?sim');
    const overflowHome = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflowHome, `${tag} home overflow`).toBe(false);
    await page.screenshot({ path: shotPath(testInfo, `home-${tag}.png`), fullPage: true });

    await setupGame(page, { players: 2, ex: 'squat', mode: 'free' });
    await driveSync(page, [
      { move: 'squat', segments: [...READY, ...reps(1), [0, 0.2]], opts: L },
      { move: 'squat', segments: [...READY, ...reps(1), [0, 0.2]], opts: R },
    ]);
    const overflowPlay = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflowPlay, `${tag} play overflow`).toBe(false);
    const a = await page.locator('#pp0').boundingBox();
    const b = await page.locator('#pp1').boundingBox();
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 2);

    // Verify player labels avoid HUD scorecards (#pp0, #pp1, .center-box) — specifically fixes 320x640 overlap
    const hudCheck = await page.evaluate(() => {
      const stageR = document.querySelector('#stage').getBoundingClientRect();
      const hudRects = [...document.querySelectorAll('#game .hud .pp, #game .hud .center-box')].map((el) => {
        const r = el.getBoundingClientRect();
        return { x0: r.left - stageR.left, y0: r.top - stageR.top, x1: r.right - stageR.left, y1: r.bottom - stageR.top };
      });
      return { hudRects, labels: window.__standSport.overlayLayout.labels };
    });
    expect(hudCheck.labels.length, `${tag} should draw 2 player labels`).toBe(2);
    for (const lbl of hudCheck.labels) {
      for (const h of hudCheck.hudRects) {
        expect(rectOverlap(lbl, h), `${tag} player label "${lbl.text}" must not overlap HUD card`).toBe(0);
      }
    }
    await page.screenshot({ path: shotPath(testInfo, `play-${tag}.png`) });
  }
});

test('除錯骨架面板（A7 及手機可摺疊回歸）：桌面零重疊；手機預設摺疊於底部半透明不遮骨架與分數卡，展開後全中文零重疊', async ({ page }, testInfo) => {
  for (const [tag, width, height] of [['desktop-1440', 1440, 900], ['mobile-390', 390, 844], ['mobile-320', 320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/?sim');
    await page.evaluate(() => {
      localStorage.setItem('stand-sport:settings:v1', JSON.stringify({ sound: false, debug: true, model: 'full', camera: '' }));
    });
    await setupGame(page, { players: 1, ex: 'squat', mode: 'free', level: 'easy' });
    // Full-body near bottom edge (floor=0.96, s=0.85) + 1 squat so bottom toast "好！" also appears
    await driveSync(page, [{
      move: 'squat',
      segments: [...READY, ...reps(1, 0.35), [0, 0.1]],
      opts: { cx: 0.5, s: 0.85, floor: 0.96 },
    }]);

    const panel = page.locator('#debug0');
    await expect(panel).toBeVisible();
    const hudBox = await page.locator('#pp0').boundingBox();
    const stageBox = await page.locator('#stage').boundingBox();

    if (width <= 640) {
      // Mobile portrait: default collapsed to 1-line compact bar at bottom of stage (clear of HUD and center skeleton)
      const collapsedBox = await panel.boundingBox();
      expect(collapsedBox.height, `${tag} collapsed debug bar <= 48px`).toBeLessThanOrEqual(48);
      expect(collapsedBox.y, `${tag} collapsed debug bar docked below stage midpoint`).toBeGreaterThan(stageBox.y + stageBox.height * 0.55);
      expect(collapsedBox.y, `${tag} collapsed debug bar below HUD`).toBeGreaterThanOrEqual(hudBox.y + hudBox.height - 2);
      const toastBoxCollapsed = await page.locator('#toast0').boundingBox();
      if (toastBoxCollapsed && toastBoxCollapsed.height > 0) {
        expect(toastBoxCollapsed.y + toastBoxCollapsed.height, `${tag} toast above collapsed debug bar`).toBeLessThanOrEqual(collapsedBox.y + 2);
      }
      await expect(panel.locator('.dbg-toggle')).toHaveText('展開');
      await page.screenshot({ path: shotPath(testInfo, `debug-${tag}-collapsed.png`) });
      // Click toggle to expand detailed rows
      await panel.locator('.dbg-toggle').click();
      await expect(panel.locator('.dbg-toggle')).toHaveText('收合');
    }

    const txt = await panel.locator('.dbg-rows').textContent();
    expect(txt, `${tag} 應含追蹤中文`).toContain('追蹤：鎖定');
    expect(txt, `${tag} 應分列左可見`).toContain('左可見：');
    expect(txt, `${tag} 應分列右可見`).toContain('右可見：');
    expect(txt, `${tag} 不應出現英文內部狀態`).not.toMatch(/\b(rest|moving|idle|lost|peak|returning)\b/);

    // Verify all rows inside #debug0 stack cleanly without vertical overlap
    const rowBoxes = await page.locator('#debug0 .dbg-row').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      })
    );
    expect(rowBoxes.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < rowBoxes.length; i++) {
      expect(rowBoxes[i].top, `${tag} row ${i} should not overlap row ${i - 1}`).toBeGreaterThanOrEqual(rowBoxes[i - 1].bottom - 1);
    }

    // Verify #debug0 does not overlap top HUD (#pp0) or toast (#toast0) and stays inside viewport
    const pBox = await panel.boundingBox();
    const toastBox = await page.locator('#toast0').boundingBox();
    expect(pBox.y, `${tag} debug panel below HUD`).toBeGreaterThanOrEqual(hudBox.y + hudBox.height - 2);
    expect(pBox.x + pBox.width, `${tag} debug panel inside viewport right`).toBeLessThanOrEqual(width + 1);
    if (toastBox && toastBox.height > 0) {
      if (width <= 640) {
        expect(toastBox.y + toastBox.height, `${tag} toast above expanded bottom debug panel`).toBeLessThanOrEqual(pBox.y + 2);
      } else {
        expect(pBox.y + pBox.height, `${tag} debug panel above bottom toast`).toBeLessThanOrEqual(toastBox.y + 2);
      }
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow, `${tag} debug overflow`).toBe(false);
    await page.screenshot({ path: shotPath(testInfo, `debug-${tag}.png`) });
  }
});

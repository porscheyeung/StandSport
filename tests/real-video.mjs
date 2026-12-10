// 真 MediaPipe PoseLandmarker 端到端測試：用 FFmpeg 合成假鏡頭影片，經真實 getUserMedia → PoseLandmarker → 遊戲介面計數
// 用法：npm run test:real   （支援 --url https://...、--model lite、--screenshots <dir>、指定場景名如 node tests/real-video.mjs squat squat2p）
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const fx = resolve('tests/fixtures');
const dir = mkdtempSync(join(tmpdir(), 'stand-sport-real-'));
const args = process.argv.slice(2);
const opt = (flag, def = null) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : def; };
const urlArg = opt('--url');
const modelArg = opt('--model', 'full');
const screenshotDir = opt('--screenshots');
const only = args.filter((a, i) => !a.startsWith('--') && !['--url', '--model', '--screenshots'].includes(args[i - 1]));
const ff = (a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);
const LEAD = 26;

async function findFreePort(preferred = 4193) {
  const tryPort = (p) => new Promise((res) => {
    const srv = createServer();
    srv.once('error', () => res(null));
    srv.listen(p, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
  return (await tryPort(preferred)) ?? (await tryPort(0));
}

function frameFile(a, b) {
  if (!b) return `${fx}/${a}.jpg`;
  const out = join(dir, `${a}__${b}.jpg`);
  ff([
    '-i', `${fx}/${a}.jpg`, '-i', `${fx}/${b}.jpg`,
    '-filter_complex', '[0:v]scale=1280:720,crop=640:720:320:0[l];[1:v]scale=1280:720,crop=640:720:320:0[r];[l][r]hstack',
    '-frames:v', '1', '-update', '1', out,
  ]);
  return out;
}

function buildVideo(name, seq) {
  const list = join(dir, `${name}.txt`);
  const body = seq.map(([a, b, d]) => `file '${frameFile(a, b)}'\nduration ${d}\n`).join('')
    + `file '${frameFile(seq.at(-1)[0], seq.at(-1)[1])}'\n`;
  writeFileSync(list, body);
  const out = join(dir, `${name}.mjpeg`);
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-vf', 'scale=1280:720,fps=30', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '6', out]);
  return out;
}

const cyc = (n, up, rest, d, upB = rest, restB = rest) => Array(n).fill([[up, upB, d], [rest, restB, d]]).flat();
const solo = (seq) => seq.map(([a, , d]) => [a, null, d]);

// Multi-window hold video: fast hosts calibrate during the first 12s stand and hold in the first 8s window;
// heavily loaded hosts that finish model init later cleanly calibrate during the 2nd or 3rd 10s stand and hold in the following 8s window.
const SCENARIOS = {
  squat: {
    setup: { players: 1, ex: 'squat', repMode: 'free' },
    seq: solo([['sq_stand', 0, LEAD], ...cyc(5, 'sq_bottom', 'sq_stand', 1.3), ['sq_quarter', 0, 1.3], ['sq_stand', 0, 2], ...cyc(2, 'knee_high', 'sq_stand', 1.3), ['sq_stand', 0, 70]]),
    wait: 16, settle: 10, check: (s) => s[0] === 5,
  },
  squat2p: {
    setup: { players: 2, ex: 'squat', repMode: 'free' },
    seq: [['sq_stand', 'sq_stand', LEAD], ...cyc(3, 'sq_bottom', 'sq_stand', 1.3, 'sq_bottom', 'sq_stand'), ...cyc(2, 'sq_stand', 'sq_stand', 1.3, 'sq_bottom', 'sq_stand'), ['sq_quarter', 'sq_quarter', 1.3], ['sq_stand', 'sq_stand', 70]],
    wait: 16, settle: 3, check: (s) => s[0] === 5 && s[1] === 3,
  },
  knees: {
    setup: { players: 1, ex: 'knees', repMode: 'free' },
    seq: solo([['sq_stand', 0, LEAD], ['knee_low', 0, 1.5], ...cyc(4, 'knee_high', 'knee_low', 1.2), ['knee_low', 0, 70]]),
    wait: 15, settle: 3, check: (s) => s[0] === 4,
  },
  squat_hold: {
    setup: { players: 1, ex: 'squat_hold', holdMode: 'endurance' },
    seq: solo([['sq_stand', 0, 8.0], ['sq_bottom', 0, 5.5], ['sq_stand', 0, 8.0], ['sq_bottom', 0, 5.5], ['sq_stand', 0, 8.0], ['sq_bottom', 0, 5.5], ['sq_stand', 0, 35]]),
    hold: true,
  },
  single_leg_balance: {
    setup: { players: 1, ex: 'single_leg_balance', holdMode: 'endurance' },
    seq: solo([['sq_stand', 0, 8.0], ['knee_high', 0, 5.5], ['sq_stand', 0, 8.0], ['knee_high', 0, 5.5], ['sq_stand', 0, 8.0], ['knee_high', 0, 5.5], ['sq_stand', 0, 35]]),
    hold: true,
  },
};

const port = urlArg ? null : await findFreePort(4193);
const server = urlArg ? null : spawn('node', ['tools/serve.mjs', String(port)], { stdio: 'ignore' });
const base = urlArg || `http://127.0.0.1:${port}/`;
await new Promise((r) => setTimeout(r, 700));
const shotDir = screenshotDir ? resolve(screenshotDir) : join(dir, 'screenshots');
mkdirSync(shotDir, { recursive: true });
let failed = 0;

for (const [name, sc] of Object.entries(SCENARIOS)) {
  if (only.length && !only.includes(name)) continue;
  const video = buildVideo(name, sc.seq);
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const external = new Set();
    const baseHost = new URL(base).hostname;
    p.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol.startsWith('http') && u.hostname !== baseHost) external.add(u.hostname);
    });
    await p.goto(base + (base.includes('?') ? '&' : '?') + 'cpu');
    await p.evaluate(({ s, model }) => {
      localStorage.setItem('stand-sport:setup:v1', JSON.stringify({
        players: 1, ex: 'squat', category: 'all', repMode: 'free', holdMode: 'endurance',
        timed: 60, target: 20, holdLimit: 20, level: 'standard', names: ['', ''], ...s,
      }));
      localStorage.setItem('stand-sport:settings:v1', JSON.stringify({ sound: false, debug: true, model, camera: '' }));
    }, { s: sc.setup, model: modelArg });
    await p.reload();
    await p.getByRole('button', { name: '開始運動' }).click();

    await p.waitForFunction(() => document.querySelector('#timerLabel')?.textContent === '用時', null, { timeout: 120000 });
    const read = () => p.evaluate(() => [...document.querySelectorAll('.pp:not([style*="none"]) .pcount')].map((e) => Number(e.textContent)));

    let ok = false, detail = '';
    if (sc.hold) {
      await p.waitForSelector('#result:not(.hidden)', { timeout: 90000 });
      const txt = await p.locator('#resultPlayers .s').textContent();
      const desc = (await p.locator('#resultPlayers .d').textContent())?.trim() || '';
      const secs = Number(txt.replace(/[^\d.]/g, ''));
      await p.screenshot({ path: join(shotDir, `real-${modelArg}-${name}.png`) });
      ok = secs >= 3.5 && secs <= 9.0;
      detail = `耐力有效計時 ${secs} 秒（${desc}）`;
    } else {
      const seen = [];
      const t0 = Date.now();
      while (Date.now() - t0 < (LEAD + sc.wait + 40) * 1000) {
        seen.push((await read()).slice(0, sc.setup.players));
        await p.waitForTimeout(300);
        if (sc.check(seen.at(-1))) break;
      }
      await p.screenshot({ path: join(shotDir, `real-${modelArg}-${name}.png`) });
      const final = seen.at(-1);
      const steps = seen.slice(1).every((s, i) => s.every((v, k) => v - seen[i][k] === 0 || v - seen[i][k] === 1));
      await p.waitForTimeout((sc.settle ?? 3) * 1000);
      const later = (await read()).slice(0, sc.setup.players);
      ok = sc.check(final) && steps && sc.check(later);
      detail = `計數 ${JSON.stringify(final)}（${sc.settle ?? 3} 秒後 ${JSON.stringify(later)}）`;
    }
    const ext = external.size ? `；有外連：${[...external].join(', ')}` : '；零外連';
    if (external.size) ok = false;
    console.log(`${ok ? '通過' : '失敗'}  [${modelArg}] ${name}：${detail}${ext}`);
    if (!ok) failed++;
  } catch (e) {
    failed++;
    console.log(`失敗  [${modelArg}] ${name}：${e.message.split('\n')[0]}`);
  } finally {
    await browser.close();
  }
}

server?.kill();
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

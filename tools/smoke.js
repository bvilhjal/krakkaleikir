#!/usr/bin/env node
/* Runtime smoke test for krakkaleikir: drives the real app in headless Chrome
   over the DevTools protocol and plays every game to its end screen, then
   checks language switch, mute, reset, narrow screens and offline mode.
   No dependencies; needs Node >= 22 (fetch + WebSocket) and Chrome/Chromium
   (CHROME_PATH overrides discovery). Run from anywhere:

     node tools/smoke.js

   Screenshots land in a temporary directory printed at the end. Exit code 1
   on any failed check or page error. GitHub Actions runs it after check.js. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.wav': 'audio/wav'
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const mac = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  for (const c of mac) if (fs.existsSync(c)) return c;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      const p = path.join(dir, name);
      try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (e) { /* keep looking */ }
    }
  }
  throw new Error('Chrome/Chromium not found; set CHROME_PATH');
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function serve(isOffline, unavailable) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      // The service worker can still reach the server when CDP takes only the page offline.
      if (isOffline()) { req.socket.destroy(); return; }
      let p;
      try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
      catch (e) { res.writeHead(400); res.end(); return; }
      if (unavailable(p)) { res.writeHead(503); res.end('temporarily unavailable'); return; }
      if (p.endsWith('/')) p += 'index.html';
      const file = path.normalize(path.join(ROOT, p));
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map(); this.listeners = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id !== undefined && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
      } else if (m.method) {
        for (const fn of this.listeners) fn(m);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('cannot connect to ' + url)));
    });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.listeners.push(fn); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception;
      throw new Error('page eval: ' + ((d && (d.description || d.value)) || r.exceptionDetails.text));
    }
    return r.result.value;
  }
}

/* ---- page-side players (run inside the app via Runtime.evaluate) ---- */

// click answers until the round ends: wrong ones disable, the right one locks
// the question and the engine advances on its own
const PLAY_ROUND = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let guard = 0; guard < 500; guard++) {
    if (document.querySelector('.end-card')) return true;
    const place = document.querySelector('.measure-place:not(:disabled):not([hidden])');
    if (place) place.click();
    const btns = [...document.querySelectorAll('.q-stage .answer')];
    const enabled = btns.filter((b) => !b.disabled);
    if (enabled.length) enabled[0].click();
    await sleep(120);
  }
  return false;
})()`;

// the hundred chart: read the target number back out of Kóli's bubble
// (scoped to #game: the hidden menu keeps a guide of its own in the DOM)
const PLAY_TALNATAFLA = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let guard = 0; guard < 300; guard++) {
    if (document.querySelector('.end-card')) return true;
    const bubble = document.querySelector('#game .bubble-text');
    if (bubble) {
      const text = bubble.textContent;
      const S = KL_I18N.STR[KL_I18N.lang()];
      for (let n = 0; n <= 100; n++) {
        if (KL_I18N.fmt('talnatafla.find', { n: S['num.' + n] }) === text) {
          const btn = document.querySelector('.q-stage .number-cell[data-number="' + n + '"]');
          if (btn && !btn.disabled) { btn.click(); await sleep(150); }
          break;
        }
      }
    }
    await sleep(150);
  }
  return false;
})()`;

// Solve from the visible graph paper, independently of the game's answer data.
const PLAY_PAINT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let guard = 0; guard < 400; guard++) {
    if (document.querySelector('.end-card')) return true;
    const check = document.querySelector('.paint-check:not(:disabled)');
    if (check) {
      const source = [...document.querySelectorAll('.paint-source .paint-cell')];
      const target = [...document.querySelectorAll('.paint-target .paint-cell')];
      const n = Math.sqrt(source.length), lying = !!document.querySelector('.paint-board.lying');
      document.querySelector('.paint-palette .paint-tool:last-child').click();
      source.forEach((cell, i) => {
        const ink = cell.classList.contains('ink-0') ? 0 : cell.classList.contains('ink-1') ? 1 : -1;
        if (ink < 0) return;
        document.querySelectorAll('[data-ink]')[ink].click();
        const r = Math.floor(i / n), c = i % n;
        target[lying ? (n - 1 - r) * n + c : r * n + n - 1 - c].click();
      });
      check.click();
    }
    await sleep(150);
  }
  return false;
})()`;

// Play both clock levels and check that analog clocks and picture choices have
// usable accessible names. 'set' shows the target digitally; 'read' requires
// decoding both hands (the hour hand is halfway between hours at half past).
const PLAY_KLUKKAN = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const angle = (el) => parseFloat(/rotate\\(([-\\d.]+)/.exec(el.getAttribute('transform'))[1]);
  let read = 0, pick = 0, set = 0;
  // Ten 4.5s speech timeouts plus the polling intervals can exceed 45s.
  for (let guard = 0; guard < 400; guard++) {
    if (document.querySelector('.end-card')) return { ok: true, read, pick, set };
    const stage = document.querySelector('.q-stage');
    if (stage) {
      const digital = stage.querySelector('.digital');
      if (digital) {
        const parts = digital.textContent.split(':');
        const h = parseInt(parts[0], 10), m = parseInt(parts[1], 10);
        const nums = [...stage.querySelectorAll('.clock-num')].filter((b) => !b.disabled);
        if (nums.length) {
          const btn = nums.find((b) => parseInt(b.textContent, 10) === h);
          if (btn) { btn.click(); set++; await sleep(150); continue; }
        }
        const choices = [...stage.querySelectorAll('.clock-choice')].filter((b) => !b.disabled);
        if (choices.length) {
          if (choices.some((b) => !/^\\d{1,2}:(00|15|30|45)$/.test(b.getAttribute('aria-label') || ''))) {
            throw new Error('clock picture choice has no accessible digital-time name');
          }
          const btn = choices.find((b) => {
            const hands = b.querySelectorAll('svg > g[transform]');
            return hands.length >= 2 && Math.abs(angle(hands[0]) - m * 6) < 0.11 &&
              Math.abs(angle(hands[1]) - ((h % 12) + m / 60) * 30) < 0.11;
          });
          if (btn) { btn.click(); pick++; await sleep(150); continue; }
        }
      } else {
        const svg = stage.querySelector('.prompt svg');
        const hands = stage.querySelectorAll('.prompt svg > g[transform]');
        if (svg && hands.length >= 2) {
          const m = (Math.round(angle(hands[0]) / 6) % 60 + 60) % 60;
          const h = Math.floor((angle(hands[1]) + 0.01) / 30) % 12 || 12;
          const expected = h + ':' + (m < 10 ? '0' + m : String(m));
          if (svg.getAttribute('role') !== 'img' || svg.getAttribute('aria-label') !== expected) {
            throw new Error('analog clock lacks its accessible time label');
          }
          const buttons = [...stage.querySelectorAll('.answer')].filter((b) => !b.disabled);
          const digitalChoices = buttons.some((b) => b.textContent.includes(':'));
          const text = digitalChoices ? expected : String(h);
          const btn = buttons.find((b) => b.textContent === text);
          if (btn) { btn.click(); read++; await sleep(150); continue; }
        }
      }
    }
    await sleep(150);
  }
  return { ok: false, read, pick, set };
})()`;

// memory: always turn the true pair (the faces are identical SVG); one card may
// already be face up from the keyboard check
const PLAY_MINNI = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const face = (c) => c.querySelector('.mface.front').innerHTML;
  for (let guard = 0; guard < 150; guard++) {
    if (document.querySelector('.end-card')) return true;
    const cards = [...document.querySelectorAll('.mcard')];
    const up = cards.filter((c) => c.classList.contains('flipped') && !c.disabled);
    const down = cards.filter((c) => !c.disabled && !c.classList.contains('flipped'));
    if (up.length === 1 && down.length) {
      (down.find((c) => face(c) === face(up[0])) || down[0]).click();
      await sleep(550);
    } else if (down.length >= 2) {
      const a = down[0];
      const b = down.find((c) => c !== a && face(c) === face(a)) || down[1];
      a.click(); await sleep(90); b.click();
      await sleep(550);
    } else await sleep(150);
  }
  return false;
})()`;

async function main() {
  const exe = findChrome();
  let offline = false;
  const missingClip = '/audio/da/sund.kr.41.mp3';
  let blockClip = false, blockedRequests = 0;
  const srv = await serve(() => offline, (p) => {
    if (!blockClip || p !== missingClip) return false;
    blockedRequests++;
    return true;
  });
  const port = srv.address().port;
  const base = 'http://localhost:' + port; // 'localhost' so the service worker may register
  const dbg = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-smoke-profile-'));
  const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'krakkaleikir-smoke-'));
  const chrome = spawn(exe, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update',
    // the game advances on page-side timers; a backgrounded tab would throttle them
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--remote-debugging-port=' + dbg, '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore' });

  let passed = 0, failed = 0;
  const fail = (name, e) => { failed++; console.error('  ✗ ' + name + ': ' + e.message); };
  const test = async (name, fn) => {
    if (process.env.SMOKE_FILTER && !new RegExp(process.env.SMOKE_FILTER).test(name)) return;
    killer.refresh();
    try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { fail(name, e); }
  };
  const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

  let cdp = null;
  const pageErrors = [];
  // Bound a stalled test, without penalizing later games for earlier rounds.
  const killer = setTimeout(() => {
    console.error('smoke test made no progress for five minutes');
    try { chrome.kill('SIGKILL'); } catch (e) { /* already gone */ }
    process.exit(1);
  }, 300000);

  try {
    let target = null;
    for (let i = 0; i < 100 && !target; i++) {
      await sleep(200);
      try {
        const list = await (await fetch('http://127.0.0.1:' + dbg + '/json/list')).json();
        // the tab we launched with, not some page Chrome decides to open on its own
        target = list.find((t) => t.type === 'page' && t.url === 'about:blank') || list.find((t) => t.type === 'page');
      } catch (e) { /* chrome still starting */ }
    }
    if (!target) throw new Error('headless Chrome did not start (tried ' + exe + ')');
    cdp = await CDP.connect(target.webSocketDebuggerUrl);
    cdp.on((m) => {
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        pageErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
      }
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        const text = m.params.entry.text;
        if (offline && /net::|Failed to load resource/.test(text)) return; // expected while offline
        pageErrors.push(text + (m.params.entry.url ? ' at ' + m.params.entry.url : ''));
      }
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const waitFor = async (expr, what, timeout = 20000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (await cdp.eval(expr)) return;
        await sleep(120);
      }
      throw new Error('timeout waiting for ' + (what || expr));
    };
    const shot = async (name, settle = 800) => {
      await sleep(settle); // let entrance animations finish (cards deal in over ~0.7s)
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64'));
    };
    const openGame = async (id) => {
      await cdp.eval(`KL.nav('${id}')`);
      await waitFor(`!document.getElementById('game').hidden && document.querySelector('#game .question-card, #game .minni-wrap')`, 'game ' + id);
    };
    const toMenu = async () => {
      // KL.nav('') steps back one history entry; if an earlier test aborted
      // mid-game there may be several game entries above the menu
      for (let i = 0; i < 6; i++) {
        if (await cdp.eval(`!document.getElementById('menu').hidden`)) return;
        await cdp.eval(`KL.nav('')`);
        await sleep(250);
      }
      await waitFor(`!document.getElementById('menu').hidden`, 'menu');
    };
    const pickLevel = async (i) => {
      await cdp.eval(`document.querySelectorAll('.level-btn')[${i}].click()`);
    };
    // the menu cards are static HTML: wait for the scripts too, not just the markup
    const waitForApp = async () => {
      await waitFor(`document.readyState === 'complete' && typeof KL !== 'undefined'`, 'app scripts loaded');
      await waitFor(`document.querySelectorAll('.game-card').length === 11`, 'menu');
    };
    const reloadApp = async () => {
      await cdp.eval(`window.__beforeReload = true`);
      await cdp.send('Page.reload');
      await waitFor(`!window.__beforeReload`, 'new document');
      await waitForApp();
    };

    console.log('krakkaleikir smoke test — ' + base);
    const clipCount = fs.readdirSync(path.join(ROOT, 'audio'), { recursive: true }).filter(f => f.endsWith('.mp3')).length;
    const cachedClips = `caches.open('krakkaleikir-audio').then(c => c.keys()).then(keys => keys.length)`;
    await test('offline: a failed recording cannot block the new game and retries when online', async () => {
      // Start on a page that does not register a worker. Seed the old cache
      // with the wrong recording at a real path and keep one price offline.
      await cdp.send('Page.navigate', { url: base + '/tools/listen.html' });
      await waitFor(`document.querySelector('#groups .row')`, 'audio review loaded');
      const old = 'krakkaleikir-000000000000';
      const corrected = '/audio/is/sund.gate_q.mp3';
      await cdp.eval(`(async () => {
        localStorage.setItem('kl.stars.sund.tickets', '2');
        const c = await caches.open('${old}');
        await c.put('${corrected}', await fetch('/audio/is/sund.hut_q.mp3'));
      })()`);
      blockClip = true;
      try {
        await cdp.send('Page.navigate', { url: base + '/update.html#sund' });
        await waitFor(`navigator.serviceWorker.controller && document.querySelector('.sund-levels')`, 'pool opens with a missing recording', 30000);
        assert(await cdp.eval(`KL.getBest('stars.sund.tickets') === 2`), 'progress survived');
        await waitFor(`${cachedClips}.then(n => n === ${clipCount - 1})`, 'all other audio cached', 90000);
        assert(blockedRequests > 0, 'clip really failed');
        const digest = await cdp.eval(`(async () => {
          const bytes = await (await fetch('${corrected}')).arrayBuffer();
          return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join();
        })()`);
        assert(digest === require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, corrected))).digest().join(), 'corrected recording replaces the stale one');
      } finally {
        blockClip = false;
        await cdp.eval(`localStorage.removeItem('kl.stars.sund.tickets'); window.dispatchEvent(new Event('online'))`);
      }
      await waitFor(`caches.has('${old}').then(found => !found)`, 'old cache retired after retry');
      assert(await cdp.eval(cachedClips) === clipCount, 'every clip is available');
    });

    await cdp.send('Page.navigate', { url: base + '/' });
    await waitFor(`location.pathname === '/'`, 'menu URL');
    await waitForApp();

    await test('menu renders: 11 cards, the zoo, Kóli greets', async () => {
      assert(await cdp.eval(`document.querySelectorAll('#sticker-grid .sticker').length === 20 && document.querySelectorAll('#sticker-grid .zoo-area').length === 5`), 'zoo: 20 animals in 5 areas');
      assert(await cdp.eval(`KL_ART.ZOO.flatMap((a) => a.animals).sort().join() === KL_ART.ANIMALS.slice().sort().join()`), 'every animal lives in exactly one zoo area');
      assert(await cdp.eval(`document.querySelectorAll('#sticker-grid .family-sticker.waiting').length === 2 && !document.querySelector('[data-family]')`), 'Mom and Dad not here yet');
      assert(await cdp.eval(`document.querySelector('#menu .bubble-text').textContent.length > 0`), 'greeting');
      assert(await cdp.eval(`KL.stickers().length === 1`), 'first sticker is Kóli');
      assert(await cdp.eval(`document.querySelector('#score').textContent === ''`), 'menu score hidden before stars earned');
      await shot('menu-desktop');
    });

    await test('question generators: known answers, level boundaries, and recorded prompts in both languages', async () => {
      const errors = await cdp.eval(`(() => {
        const original = KL.runGame, lang = KL_I18N.lang(), errors = [];
        const check = (ok, message) => { if (!ok && errors.length < 12) errors.push(message); };
        const easyShapes = ['hringur', 'ferningur', 'þríhyrningur', 'rétthyrningur', 'sexhyrningur', 'stjarna', 'hjarta', 'tígull', 'hálfmáni'];
        const sides = { hringur: 0, sporbaugur: 0, þríhyrningur: 3, ferningur: 4, rétthyrningur: 4, tígull: 4, fimmhyrningur: 5, sexhyrningur: 6, átthyrningur: 8 };
        let cfg;
        KL.runGame = (c) => { cfg = c; };
        try {
          for (const l of KL_I18N.LANGS) {
            KL_I18N.setLang(l);
            const vocab = KL_I18N.audioVocab(l);
            for (const id of ['tolur', 'bokstafir', 'form', 'mynstur', 'klukkan', 'maelingar', 'ordmyndir']) {
              KL.games[id].start({});
              const heard = new Set();
              if (id === 'bokstafir') check(KL_I18N.WORDS[l].length >= 100, l + ': at least 100 listening words');
              for (const level of KL.games[id].levels) for (let round = 0; round < 20; round++) {
                const qs = cfg.makeQuestions(level.id);
                check(qs.length === 10, id + ': ten questions');
                if (id === 'bokstafir' && level.id !== 'letters') {
                  check(new Set(qs.map(q => q.word)).size === 10, l + ': ten distinct listening targets');
                  for (const q of qs) {
                    if (heard.size === KL_I18N.WORDS[l].length) heard.clear();
                    check(!heard.has(q.word), l + ': draw every word before repeating ' + q.word);
                    heard.add(q.word);
                  }
                }
                if (id === 'ordmyndir') {
                  check(new Set(qs.map((q) => q.target)).size === 10, id + ': ten different targets');
                  check(qs.filter((q) => KL_ART.isThing(q.target)).length === 5, id + ': five animals and five things');
                }
                for (const q of qs) {
                  const where = l + '/' + id + '/' + level.id;
                  const prompt = document.createElement('div'), choices = document.createElement('div');
                  const answers = cfg.build(q, prompt, choices, level.id);
                  check(answers.filter((a) => a.isCorrect).length === 1, where + ': exactly one correct choice');
                  const spoken = cfg.promptSpeech(q, level.id).concat(...answers.map((a) => a.speechParts || []));
                  check(spoken.every((key) => key in vocab), where + ': every spoken key is recorded');
                  if (id === 'mynstur') {
                    check(q.choices.length === 4 && new Set(q.choices.map((t) => t.id)).size === 4, where + ': distinct choices');
                    if (q.kind === 'visual') {
                      const ids = q.seq.map((t) => t.id);
                      const period = [1, 2, 3, 4].find((p) => ids.every((t, i) => t === ids[i % p]));
                      check(!!period && q.ans.id === ids[ids.length % period], where + ': answer continues the repeating unit');
                      check([...prompt.querySelectorAll('.pat-slot')].every((el) => el.getAttribute('role') === 'img' && el.getAttribute('aria-label')), where + ': sequence has accessible names');
                      cfg.onCorrect(q, null, prompt);
                      check(prompt.querySelector('.pat-slot.filled').getAttribute('aria-label') === KL.t(q.ans.labelKey), where + ': revealed answer has its new name');
                    } else {
                      const step = q.seq[1].n - q.seq[0].n;
                      check(step !== 0 && q.seq.every((t, i) => t.n === q.seq[0].n + i * step) && q.ans.n === q.seq[0].n + q.seq.length * step, where + ': constant-step answer');
                    }
                  } else if (id === 'form') {
                    check(new Set(q.choices).size === 4, where + ': distinct shapes');
                    if (level.id === 'easy') check(q.choices.every((s) => easyShapes.includes(s)), where + ': only easy shapes');
                    if (q.speechKey.startsWith('form.sides.')) {
                      const n = Number(q.speechKey.split('.').pop());
                      check(q.choices.filter((s) => sides[s] === n).length === 1 && sides[q.target] === n, where + ': exactly one shape has the requested side/corner count');
                    } else {
                      const valid = { rétthyrningur: ['rétthyrningur', 'ferningur'], tígull: ['tígull', 'ferningur'] }[q.target] || [q.target];
                      check(q.choices.filter((s) => valid.includes(s)).length === 1, where + ': no mathematically valid shape is a distractor');
                    }
                  } else if (id === 'tolur') {
                    const expected = q.type === 'work' ? q[q.blank] : q.type === 'shapes' ? q.terms.reduce((sum, id) => sum + q.values[id], 0) :
                      q.type === 'count' ? q.n : q.type.startsWith('miss_') ? q.b : q.type === 'sub' ? q.a - q.b : q.a + q.b;
                    check(answers.find((a) => a.isCorrect).el.textContent === String(expected), where + ': arithmetic/count answer');
                    check(new Set(answers.map((a) => a.el.textContent)).size === 4, where + ': four distinct answers');
                    if (q.type === 'work') {
                      check(q.a + q.b === q.c && q.c <= 100 && q.a >= 11 && q.b >= 1 && q.b <= 9, where + ': valid bounded equation');
                      check(qs.filter((x) => x.blank === 'a').length === 3 && qs.filter((x) => x.blank === 'b').length === 3, where + ': both missing-addend positions');
                      check(qs.some((x) => x.a === 93 && x.b === 7 && x.blank === 'c'), where + ': reaches 100');
                    }
                    if (q.type === 'shapes') {
                      check([...prompt.querySelectorAll('.shape-clue strong')].every((el, i) => Number(el.textContent) / 2 === q.values[i]), where + ': visible clues identify the values');
                      check(prompt.querySelectorAll('.riddle-shape[aria-label="' + KL.t('shape.þríhyrningur') + '"] polygon').length >= 2, where + ': triangle is drawn as a triangle');
                      check(qs.every((x) => x.values.join() === q.values.join()), where + ': clues stay fixed');
                    }
                    if (q.type === 'work' || q.type === 'shapes') {
                      check(!cfg.promptSpeech(q).includes('num.' + expected), where + ': missing value is not read out');
                      cfg.onCorrect(q, null, prompt);
                      check(prompt.querySelector('.work-blank.filled').textContent === String(expected), where + ': result revealed');
                    }
                  } else if (id === 'bokstafir' && level.id === 'letters') {
                    const alphabet = l === 'da' ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZÆØÅ' : 'AÁBDÐEÉFGHIÍJKLMNOÓPRSTUÚVXYÝÞÆÖ';
                    check(q.alpha.join('') === alphabet, where + ': complete alphabet');
                    const answer = answers.find((a) => a.isCorrect).el.textContent;
                    check(answer.toUpperCase() === q.ch && (q.type !== 'first' || q.ch === q.word[0].toUpperCase()), where + ': correct letter');
                  } else if (id === 'bokstafir') {
                    const key = cfg.promptSpeech(q)[1];
                    check(vocab[key] === q.word && cfg.retrySpeech(q)[0] === key && prompt.querySelector('.sound-btn').dataset.wordAudio === key, where + ': prompt, retry and replay say the target');
                    check(answers.length === 4 && new Set(answers.map(a => a.el.textContent)).size === 4, where + ': distinct words');
                    check(answers.every(a => vocab[a.speechParts[0]] === a.el.textContent && a.isCorrect === (a.el.textContent === q.word)), where + ': feedback matches each printed word');
                    if (!key.startsWith('word.')) {
                      cfg.onCorrect(q, null, prompt);
                      check(!!prompt.querySelector('.word-art-reveal svg'), where + ': picture appears after the answer');
                    }
                  } else if (id === 'ordmyndir') {
                    check(q.choices.length === 4 && new Set(q.choices).size === 4, where + ': four distinct choices');
                    const correct = answers.find((a) => a.isCorrect);
                    check(q.choices[answers.indexOf(correct)] === q.target, where + ': target matches the correct choice');
                    const picture = document.createElement('div');
                    picture.innerHTML = KL_ART.picture(q.target, q.mode === 'pictures' ? 104 : 128);
                    const nameKey = KL_ART.nameKey(q.target);
                    check(nameKey in vocab, where + ': ' + nameKey + ' is recorded');
                    check(new Set(q.choices.map((c) => KL.t(KL_ART.nameKey(c)))).size === 4, where + ': four different words');
                    const drawn = (q.mode === 'pictures' ? correct.el : prompt).querySelector('svg');
                    check(drawn.outerHTML === picture.firstChild.outerHTML, where + ': correct artwork');
                    const written = q.mode === 'pictures' ? prompt.querySelector('.match-word-text') : correct.el;
                    check(written.textContent === KL.t(nameKey), where + ': correct translated word');
                    check(!cfg.promptSpeech(q).includes(nameKey) && !cfg.retrySpeech(q).includes(nameKey), where + ': the answer is never read out before it is found');
                    if (q.mode === 'pictures') {
                      const wrong = answers.find((a) => !a.isCorrect);
                      check(cfg.wrongSpeech(q, q.mode, wrong)[0] === KL_ART.nameKey(wrong.id), where + ': a wrong picture says its own name');
                      check(prompt.querySelector('.match-word').tagName === 'DIV', where + ': the word card does not speak');
                    }
                    check(correct.speechParts[0] === nameKey, where + ': feedback pronounces the match');
                    cfg.onCorrect(q, correct, prompt);
                    check((q.mode === 'pictures' ? correct.el : prompt).querySelector('.word-reveal').textContent === KL.t(nameKey), where + ': matched word revealed');
                  } else if (id === 'maelingar') {
                    if (level.id === 'compare') {
                      const biggest = q.kind === 'longest' || q.kind === 'tallest';
                      const expected = Math[biggest ? 'max' : 'min'](...q.choices);
                      check(q.correct === expected && new Set(q.choices).size === 4, where + ': unique size comparison');
                      check(answers.every((a, i) => a.el.getAttribute('aria-label') === KL.fmt('maelingar.size', { n: q.choices[i] }) && a.speechParts.length === 0), where + ': comparisons give relative sizes without claiming physical units');
                      check(answers.every((a) => a.el.querySelector('svg').getAttribute('viewBox') === '0 0 180 150'), where + ': shared picture scale');
                      if (q.kind === 'longest' || q.kind === 'shortest') {
                        const lengths = answers.map((a) => Number(a.el.querySelector('.measure-pencil').dataset.length));
                        const best = Math[biggest ? 'max' : 'min'](...lengths);
                        check(Number(answers.find((a) => a.isCorrect).el.querySelector('.measure-pencil').dataset.length) === best, where + ': drawn length matches the answer');
                      }
                    } else {
                      check(q.correct >= 1 && q.correct <= 10, where + ': bounded measurement');
                      check(Number(answers.find((a) => a.isCorrect).el.firstChild.textContent) === q.correct, where + ': correct measured value');
                      if (level.id === 'weight') {
                        const drawn = [...prompt.querySelectorAll('.measure-weight')].map((el) => Number(el.dataset.kg));
                        check(drawn.length > 0 && drawn.every((w) => [1, 2, 5].includes(w)) && drawn.reduce((a, b) => a + b, 0) === q.correct, where + ': visible weights balance the parcel');
                      } else {
                        check(Number(prompt.querySelector('.measure-pencil').dataset.length) === q.correct * 28, where + ': ruler ticks match pencil endpoints');
                        check(answers.every((a) => a.el.disabled), where + ': first align the pencil');
                      }
                      cfg.onCorrect(q, null, prompt);
                      check(prompt.querySelector('.measure-result.filled').textContent === q.correct + (level.id === 'weight' ? ' kg' : ' cm'), where + ': measured result revealed');
                    }
                  }
                }
              }
            }
          }
          return errors;
        } finally { KL.runGame = original; KL_I18N.setLang(lang); }
      })()`);
      assert(errors.length === 0, errors.join(' | '));
    });

    await test('speech fallback waits for speech before the next clip and completion', async () => {
      const result = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const originalPlay = Audio.prototype.play, originalSpeak = speechSynthesis.speak;
        const plays = [];
        let utterance = null, rejected = false, done = false;
        try {
          KL_TTS.stop();
          Audio.prototype.play = function () {
            plays.push(this.src);
            if (!rejected && /koala\\.hello/.test(this.src)) {
              rejected = true;
              return Promise.reject(new DOMException('injected media failure', 'NotSupportedError'));
            }
            return originalPlay.call(this);
          };
          speechSynthesis.speak = (u) => { utterance = u; };
          KL_TTS.say(['koala.hello', 'num.1'], () => { done = true; });
          for (let i = 0; i < 30 && !utterance; i++) await sleep(50);
          await sleep(250);
          const nextBeforeEnd = plays.some((src) => /num\\.1/.test(src));
          const doneBeforeEnd = done;
          if (utterance && typeof utterance.onend === 'function') utterance.onend();
          for (let i = 0; i < 80 && !done; i++) await sleep(50);
          return { utterance: !!utterance, nextBeforeEnd, doneBeforeEnd, done,
            nextAfterEnd: plays.some((src) => /num\\.1/.test(src)) };
        } finally {
          KL_TTS.stop();
          Audio.prototype.play = originalPlay;
          speechSynthesis.speak = originalSpeak;
        }
      })()`);
      assert(result.utterance, 'fallback utterance created');
      assert(!result.nextBeforeEnd && !result.doneBeforeEnd, 'advanced before fallback speech ended: ' + JSON.stringify(result));
      assert(result.nextAfterEnd && result.done, 'sequence completed after fallback speech');
    });

    await test('speech fallback cancels on mute, replacement, and navigation; stale callbacks stay cancelled', async () => {
      const result = await cdp.eval(`(async () => {
        const tick = () => new Promise((r) => setTimeout(r, 0));
        const play = Audio.prototype.play, speak = speechSynthesis.speak, cancel = speechSynthesis.cancel;
        const utterances = [];
        let cancels = 0, completed = 0;
        try {
          KL_TTS.stop();
          Audio.prototype.play = () => Promise.reject(new DOMException('injected media failure', 'NotSupportedError'));
          speechSynthesis.speak = (u) => { utterances.push(u); };
          speechSynthesis.cancel = () => { cancels++; const u = utterances.at(-1); if (u && u.onerror) u.onerror(); };
          KL_TTS.say(['koala.hello', 'num.1'], () => { completed++; });
          await tick();
          const talking = document.querySelector('#menu .koala').classList.contains('talking');
          document.getElementById('sound-toggle').click();
          await tick();
          const muted = !KL_SOUND.on() && cancels === 1 && utterances.length === 1 && completed === 0;
          document.getElementById('sound-toggle').click();
          KL_TTS.say(['num.2'], () => { completed++; });
          await tick();
          KL_TTS.say(['num.3'], () => { completed++; });
          await tick();
          const replaced = cancels === 2 && utterances.length === 3 && completed === 0;
          KL.nav('tolur');
          await tick();
          const navigated = cancels === 3 && completed === 0;
          KL_TTS.stop();
          const beforeIdleStop = cancels;
          KL_TTS.stop();
          utterances.forEach((u) => { if (u.onend) u.onend(); });
          await tick();
          return { talking, muted, replaced, navigated, idleSafe: cancels === beforeIdleStop, completed };
        } finally {
          KL_TTS.stop();
          Audio.prototype.play = play;
          speechSynthesis.speak = speak;
          speechSynthesis.cancel = cancel;
          if (!KL_SOUND.on()) document.getElementById('sound-toggle').click();
        }
      })()`);
      assert(result.talking && result.muted && result.replaced && result.navigated && result.idleSafe && result.completed === 0, JSON.stringify(result));
    });

    await test('muting clears a blocked autoplay hint', async () => {
      assert(await cdp.eval(`(async () => {
        const play = Audio.prototype.play;
        try {
          Audio.prototype.play = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'));
          await new Promise(resolve => KL_TTS.say(['num.1'], resolve));
          const blocked = KL_TTS.blocked() && document.querySelector('.koala.hint');
          KL_SOUND.setOn(false);
          return !!blocked && !KL_TTS.blocked() && !document.querySelector('.koala.hint');
        } finally { Audio.prototype.play = play; KL_SOUND.setOn(true); }
      })()`), 'the guide no longer asks for a tap when muted');
    });

    await test('animal voices: all 20 start via the live path (13 files + 7 synth)', async () => {
      assert(await cdp.eval(`KL_SOUND.animals.length === 20`), '20 animals');
      assert(await cdp.eval(`KL_SOUND.animalFiles.length === 13`), '13 local clips');
      await cdp.eval(`(() => {
        KL_TTS.stop();
        window.__animalOriginalPlay = Audio.prototype.play;
        window.__animalOriginalStart = OscillatorNode.prototype.start;
        window.__animalPlays = [];
        window.__animalOscStarts = 0;
        Audio.prototype.play = function () { window.__animalPlays.push(this.src); return window.__animalOriginalPlay.call(this); };
        OscillatorNode.prototype.start = function () { window.__animalOscStarts++; return window.__animalOriginalStart.apply(this, arguments); };
      })()`);
      try {
        for (const id of await cdp.eval(`KL_SOUND.animals`)) {
          const before = await cdp.eval(`({ plays: window.__animalPlays.length, oscillators: window.__animalOscStarts })`);
          await cdp.eval(`KL_SOUND.animal(${JSON.stringify(id)})`);
          await sleep(80);
          const after = await cdp.eval(`({ plays: window.__animalPlays, oscillators: window.__animalOscStarts })`);
          if (await cdp.eval(`KL_SOUND.animalFiles.includes(${JSON.stringify(id + '.mp3')})`)) {
            assert(after.plays.slice(before.plays).some((src) => src.includes('/audio/animals/' + id + '.mp3')), id + ' file playback requested');
          } else {
            assert(after.oscillators > before.oscillators, id + ' synth started an oscillator');
          }
          await cdp.eval(`KL_SOUND.stopAnimal()`);
        }
      } finally {
        await cdp.eval(`(() => {
          KL_SOUND.stopAnimal();
          Audio.prototype.play = window.__animalOriginalPlay;
          OscillatorNode.prototype.start = window.__animalOriginalStart;
        })()`);
      }
    });

    await test('tolur: level 1-10 interactive counting, stars saved, sticker awarded, confetti', async () => {
      await openGame('tolur');
      await pickLevel(0);
      await waitFor(`document.querySelectorAll('.q-stage .answer').length === 4`, 'first question');
      const tolurRes = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        let tappedHerd = false;
        const say = KL.say, counts = [];
        KL.say = (parts, done) => { counts.push(parts.join(',')); return say(parts, done); };
        try { for (let guard = 0; guard < 500; guard++) {
          if (document.querySelector('.end-card')) return { ok: true, tappedHerd, counts };
          if (!tappedHerd) {
            const items = [...document.querySelectorAll('.q-stage .herd-item')];
            if (items.length) {
              items[0].click();
              if (items[0].querySelector('.tap-num').textContent !== '1') return { ok: false, reason: 'tap-num 1' };
              items[0].click();
              if (items[0].getAttribute('aria-pressed') !== 'true' || !items[0].getAttribute('aria-label').endsWith(': 1')) return { ok: false, reason: 'counted animal label' };
              if (items[1]) {
                items[1].click();
                if (items[1].querySelector('.tap-num').textContent !== '2') return { ok: false, reason: 'tap-num 2' };
              }
              tappedHerd = true;
            }
          }
          const btns = [...document.querySelectorAll('.q-stage .answer')];
          const enabled = btns.filter((b) => !b.disabled);
          if (enabled.length) enabled[0].click();
          await sleep(120);
        }
        return { ok: false, reason: 'timeout' };
        } finally { KL.say = say; }
      })()`);
      assert(tolurRes.ok && tolurRes.tappedHerd, 'round finished with interactive counting: ' + JSON.stringify(tolurRes));
      assert(tolurRes.counts.join(',') === 'num.1,num.1,num.2', 'counting speaks new counts and repeats without double counting: ' + tolurRes.counts);
      assert(await cdp.eval(`document.querySelectorAll('#fx .confetti').length > 0`), 'confetti');
      const stars = await cdp.eval(`parseInt(localStorage.getItem('kl.stars.tolur.10') || '0', 10)`);
      assert(stars >= 1 && stars <= 3, 'stars saved, got ' + stars);
      assert(await cdp.eval(`document.querySelector('.big-stars[role="img"]').getAttribute('aria-label') === KL.fmt('stars.aria', { n: ${stars}, t: 3 })`), 'result stars have an accessible count');
      // a prize only for at most three questions missed at the first try
      const firstTry = await cdp.eval(`parseInt(document.querySelector('.end-card p strong').textContent, 10)`);
      if (firstTry >= 7) {
        assert(await cdp.eval(`KL.stickers().length === 2 && !!document.querySelector('.sticker-reveal')`), 'good round: second animal awarded');
      } else {
        assert(await cdp.eval(`KL.stickers().length === 1 && !document.querySelector('.sticker-reveal') && !!document.querySelector('.prize-note small')`), 'too many misses (' + firstTry + '/10): no prize, the rule is shown');
      }
      await shot('tolur-end-desktop', 1500); // the sticker pops in over ~1.3s
      await toMenu();
      assert(await cdp.eval(`document.querySelector('.badge[data-game="tolur"] .inline-stars').getAttribute('aria-label') === KL.fmt('stars.aria', { n: ${stars}, t: 3 })`), 'badge shows the earned star count');
      assert(await cdp.eval(`document.querySelector('#score span').textContent.length > 0`), 'menu shows total stars');
    });

    await test('streak counter, second prize dresses Kóli, wardrobe toggles, tickle', async () => {
      // keep each question's answers so the round can be played without a mistake
      await cdp.eval(`localStorage.setItem('kl.rewards', '2')`); // every third prize is for Kóli
      const stickersBefore = await cdp.eval(`KL.stickers().length`);
      await cdp.eval(`(() => {
        const orig = KL.runGame;
        window.__answers = [];
        KL.runGame = (c) => { const b = c.build; c.build = (...a) => (window.__answers = b(...a) || []); return orig(c); };
        window.__restoreRunGame = () => { KL.runGame = orig; };
      })()`);
      try {
        await openGame('mynstur');
        await pickLevel(0);
        const res = await cdp.eval(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          let seen3 = false, spun = false, answered = 0;
          for (let guard = 0; guard < 400; guard++) {
            if (document.querySelector('.end-card')) return { ok: true, seen3, spun };
            const right = window.__answers.find((a) => a.isCorrect);
            if (right && !right.el.disabled && right.el.isConnected) {
              right.el.click();
              answered++;
              const st = document.querySelector('.streak');
              if (answered === 3) {
                seen3 = !st.hidden && st.textContent === '3';
                spun = document.querySelector('#game .guide .koala').classList.contains('spin');
              }
              if (answered < 3 && !st.hidden) return { ok: false, reason: 'streak shown before 3' };
            }
            await sleep(120);
          }
          return { ok: false, reason: 'timeout' };
        })()`);
        assert(res.ok && res.seen3 && res.spun, 'perfect round shows the streak and Kóli spins at 3: ' + JSON.stringify(res));
      } finally {
        await cdp.eval(`window.__restoreRunGame()`);
      }
      assert(await cdp.eval(`KL.stickers().length === ${stickersBefore} && KL.wardrobe().length === 1`), 'third prize is for Kóli, not an animal');
      const item = await cdp.eval(`KL.wardrobe()[0]`);
      assert(await cdp.eval(`Object.values(KL.outfit()).includes('${item}')`), 'Kóli puts the new item on');
      assert(await cdp.eval(`!!document.querySelector('.end-card .outfit-reveal') && document.querySelector('.end-card .guide .koala .k-outfit').children.length > 0`), 'end card shows the item and Kóli wearing it');
      await shot('outfit-end-desktop', 1500);
      await toMenu();
      assert(await cdp.eval(`document.querySelectorAll('#wardrobe-grid .outfit-item').length === KL_ART.OUTFIT_IDS.length && document.querySelectorAll('#wardrobe-grid button[data-outfit]').length === 1`), 'wardrobe: one item, rest locked');
      assert(await cdp.eval(`document.querySelector('#wardrobe-grid button[data-outfit]').getAttribute('aria-pressed') === 'true' && document.querySelector('#menu .hero .koala .k-outfit').children.length > 0`), 'menu Kóli wears it');
      await cdp.eval(`document.querySelector('#wardrobe-grid button[data-outfit]').click()`);
      assert(await cdp.eval(`Object.keys(KL.outfit()).length === 0 && document.querySelector('#wardrobe-grid button[data-outfit]').getAttribute('aria-pressed') === 'false' && document.querySelector('.wardrobe-koala .k-outfit').children.length === 0`), 'tap takes it off');
      await cdp.eval(`document.querySelector('#wardrobe-grid button[data-outfit]').click()`);
      assert(await cdp.eval(`Object.values(KL.outfit()).includes('${item}') && JSON.parse(localStorage.getItem('kl.outfit'))`), 'tap puts it back on and saves');
      await cdp.eval(`(() => { const k = document.querySelector('#menu .hero .koala'); k.click(); k.click(); k.click(); })()`);
      assert(await cdp.eval(`document.querySelector('#menu .hero .koala').classList.contains('spin')`), 'three quick taps tickle Kóli');
      await shot('wardrobe-desktop');
    });

    // Real MP3s still load, decode and fire onended, just 8x faster so the
    // remaining ten-question rounds hit the 1s visual floor cleanly in CI.
    await cdp.eval(`(() => {
      const orig = Audio.prototype.play;
      Audio.prototype.play = function () {
        try { this.playbackRate = 8; } catch (e) {}
        return orig.apply(this, arguments);
      };
    })()`);

    await test('Kóli dozes off with closed eyes; a tap wakes him and he says it again', async () => {
      await toMenu();
      const k = `document.querySelector('#menu .hero .koala')`;
      await waitFor(`!${k}.classList.contains('talking') && !${k}.classList.contains('hint')`, 'Kóli quiet');
      assert(await cdp.eval(`(() => { ${k}.classList.add('talking'); const slept = KL.doze(); ${k}.classList.remove('talking'); return !slept && !${k}.classList.contains('sleepy'); })()`), 'never dozes mid-sentence');
      assert(await cdp.eval(`KL.doze() === true && ${k}.classList.contains('sleepy')`), 'Kóli falls asleep');
      assert(await cdp.eval(`getComputedStyle(${k}.querySelector('.k-eyes')).display === 'none' && getComputedStyle(${k}.querySelector('.k-sleep-eyes')).display !== 'none'`), 'eyes closed');
      assert(await cdp.eval(`getComputedStyle(${k}, '::after').content.includes('Z')`), 'Zzz float up');
      assert(await cdp.eval(`(() => { const z = [...document.querySelectorAll('#sticker-grid .k-sleep-eyes, .wardrobe-koala .k-sleep-eyes')]; return z.length > 0 && z.every((e) => getComputedStyle(e).display === 'none'); })()`), 'other Kólis keep their eyes open');
      await shot('koala-dozing', 1700);
      const p = await cdp.eval(`(() => { window.scrollTo(0, 0); const r = ${k}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      // Wait for replay to finish. Kóli deliberately ignores doze() while speaking.
      await cdp.eval(`window.__replayed = null; window.__say = KL_TTS.say;
        KL_TTS.say = (parts, done) => __say(parts, () => { __replayed = parts[0]; if (done) done(); })`);
      try {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 });
        assert(await cdp.eval(`!${k}.classList.contains('sleepy') && ${k}.classList.contains('happy')`), 'a tap wakes him with a hop');
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', buttons: 0, clickCount: 1 });
        await waitFor(`__replayed && KL.t(__replayed) === document.querySelector('#menu .bubble-text').textContent`, 'he finishes repeating the greeting');
      } finally { await cdp.eval(`KL_TTS.say = __say`); }
      assert(await cdp.eval(`KL.doze() && (KL.koalaSay(KL.t('koala.next')), !${k}.classList.contains('sleepy'))`), 'saying something new wakes him');
    });

    await test('first-try answers in a row chime a step higher; a miss starts the scale again', async () => {
      await cdp.eval(`(() => {
        window.__steps = []; window.__play = KL_SOUND.play;
        KL_SOUND.play = (n, a) => { if (n === 'correct') __steps.push(a); return __play(n, a); };
        const orig = KL.runGame;
        window.__answers = [];
        KL.runGame = (c) => { const b = c.build; c.build = (...a) => (window.__answers = b(...a) || []); return orig(c); };
        try { KL.nav('mynstur'); } finally { KL.runGame = orig; }
      })()`);
      try {
        await pickLevel(0);
        const right = `(a) => (typeof a.isCorrect === 'function' ? a.isCorrect() : a.isCorrect)`;
        for (let q = 0; q < 6; q++) {
          await waitFor(`__answers.length > 0 && __answers[0].el.isConnected && !__answers.some((a) => a.el.disabled)`, 'question ' + q, 8000);
          if (q === 3) await cdp.eval(`__answers.find((a) => !(${right})(a)).el.click()`);
          await cdp.eval(`window.__cur = __answers; __answers.find(${right}).el.click()`);
          await waitFor(`__answers !== __cur`, 'next question', 8000);
        }
        const steps = await cdp.eval(`JSON.stringify(__steps)`);
        assert(steps === '[0,1,2,-1,0,1]', 'chime steps ' + steps);
      } finally {
        await cdp.eval(`KL_SOUND.play = __play`);
        await toMenu();
      }
    });

    await test('tolur: levels 1-20 and 3+? finish', async () => {
      await openGame('tolur');
      await pickLevel(1);
      await waitFor(`document.querySelectorAll('.q-stage .answer').length === 4`, 'first 1-20 question');
      assert(await cdp.eval(PLAY_ROUND), '1-20 round finished');
      assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.tolur.20') || '0', 10) >= 1`), '1-20 stars saved');
      await toMenu();

      await openGame('tolur');
      await pickLevel(2);
      await waitFor(`document.querySelectorAll('.q-stage .answer').length === 4`, 'first missing-number question');
      assert(await cdp.eval(`document.querySelectorAll('.q-stage .miss-box').length === 1`), 'missing-number box rendered');
      assert(await cdp.eval(PLAY_ROUND), 'missing-number round finished');
      assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.tolur.miss') || '0', 10) >= 1`), 'missing-number stars saved');
      await toMenu();
    });

    await test('minni: 6-pair keyboard flip, labels, full round, fewest flips, replay', async () => {
      await openGame('minni');
      assert(await cdp.eval(`!document.getElementById('score').hasAttribute('aria-label')`), 'a new board does not announce the menu star total');
      await pickLevel(0);
      await waitFor(`document.querySelectorAll('.mcard').length === 12`, 'board');
      assert(await cdp.eval(`document.querySelector('.mcard').tagName === 'BUTTON'`), 'cards are buttons');
      assert(await cdp.eval(`/Spjald 1/.test(document.querySelector('.mcard').getAttribute('aria-label'))`), 'face-down label');
      assert(await cdp.eval(`(() => { const c = document.querySelector('.mcard'); c.focus(); return document.activeElement === c; })()`), 'card takes focus');
      // Enter needs keyDown + text: rawKeyDown alone never fires the button's default action
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await waitFor(`document.querySelector('.mcard').classList.contains('flipped')`, 'Enter flips the card');
      // compare DOM-serialized SVG on both sides: innerHTML expands self-closing tags
      assert(await cdp.eval(`(() => {
        const face = document.querySelector('.mcard .mface.front').innerHTML;
        const a = KL_ART.PICTURES.find((x) => { const d = document.createElement('div'); d.innerHTML = KL_ART.picture(x, 72); return d.innerHTML === face; });
        return !!a && document.querySelector('.mcard').getAttribute('aria-label') === KL.t(KL_ART.nameKey(a));
      })()`), 'face-up label is the animal or thing shown');
      // complete the keyboard-started pair, then check matched cards leave play
      await cdp.eval(`(() => {
        const face = (c) => c.querySelector('.mface.front').innerHTML;
        const up = document.querySelector('.mcard.flipped');
        const down = [...document.querySelectorAll('.mcard')].filter((c) => !c.classList.contains('flipped'));
        (down.find((c) => face(c) === face(up)) || down[0]).click();
      })()`);
      await sleep(600); // the match resolves after 350ms
      assert(await cdp.eval(`document.querySelectorAll('.mcard.matched').length === 2 && [...document.querySelectorAll('.mcard.matched')].every((c) => c.disabled)`), 'matched pair is disabled');
      assert(await cdp.eval(PLAY_MINNI), 'round finished');
      assert(await cdp.eval(`localStorage.getItem('kl.flips.minni.6') === '6'`), 'perfect memory: 6 flips');
      assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.minni.6') || '0', 10) === 3`), '3 stars');
      assert(await cdp.eval(`document.querySelectorAll('.big-stars svg path[fill="#FFC93C"]').length === 3`), 'end screen shows 3 filled stars');
      await cdp.eval(`document.getElementById('kl-replay').click()`);
      await waitFor(`document.querySelectorAll('.mcard:not(.flipped)').length === 12`, 'replay deals a fresh board');
      assert(await cdp.eval(`document.querySelector('#score span').textContent === '0'`), 'flip counter reset');
      await toMenu();
    });

    await test('minni: 8-pair, 10-pair, and 12-pair boards finish and store bests', async () => {
      for (const [lvIdx, nPairs] of [[1, 8], [2, 10], [3, 12]]) {
        await openGame('minni');
        await pickLevel(lvIdx);
        await waitFor(`document.querySelectorAll('.mcard').length === ${nPairs * 2}`, nPairs + '-pair board');
        assert(await cdp.eval(PLAY_MINNI), nPairs + '-pair round finished');
        assert(await cdp.eval(`localStorage.getItem('kl.flips.minni.${nPairs}') === '${nPairs}'`), 'perfect memory: ' + nPairs + ' moves');
        assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.minni.${nPairs}') || '0', 10) === 3`), '3 stars');
        await toMenu();
      }
    });

    await test('minni for two: a miss passes the turn, a pair earns another go, the winner gets the crown, no stars', async () => {
      const keep = `JSON.stringify(Object.keys(localStorage).filter((k) => /^kl\\.(stars|flips|prizes|rewards|stickers|wardrobe)/.test(k)).sort().map((k) => [k, localStorage.getItem(k)]))`;
      const before = await cdp.eval(keep);
      const face = `const face = (c) => c.querySelector('.mface.front').innerHTML; const cards = [...document.querySelectorAll('.mcard')]; const a = cards[0];`;
      try {
        await openGame('minni');
        assert(await cdp.eval(`document.querySelector('[data-players="1"]').getAttribute('aria-pressed') === 'true'`), 'one player by default');
        await cdp.eval(`document.querySelector('[data-players="2"]').click()`);
        assert(await cdp.eval(`document.querySelector('[data-players="2"]').getAttribute('aria-pressed') === 'true' && document.querySelector('[data-players="1"]').getAttribute('aria-pressed') === 'false'`), 'two players chosen');
        await cdp.eval(`window.__steps = []; window.__play = KL_SOUND.play; KL_SOUND.play = (n, x) => { if (n === 'correct') __steps.push(x); return __play(n, x); }`);
        await pickLevel(0);
        await waitFor(`document.querySelectorAll('.mcard').length === 12 && document.querySelector('.duo-player.p1.active')`, 'two-player board');
        assert(await cdp.eval(`document.getElementById('score').textContent === '' && document.querySelector('#game .bubble-text').textContent.includes(KL.t('minni.start2'))`), 'no flip counter; Kóli explains the turns');
        await cdp.eval(`(() => { ${face} a.click(); cards.find((c) => c !== a && face(c) !== face(a)).click(); })()`);
        await waitFor(`document.querySelector('.duo-player.p2.active') && !document.querySelector('.mcard.flipped')`, 'a miss passes the turn', 3000);
        assert(await cdp.eval(`(() => {
          const say = KL_TTS.say;
          let replay;
          KL_TTS.say = parts => { replay = parts; };
          try { document.querySelector('#game .bubble').click(); } finally { KL_TTS.say = say; }
          return replay.join() === 'animal.morgaes';
        })()`), 'replay names the penguin after the turn passes');
        assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent.includes(KL.t('minni.turn2')) && document.querySelector('.duo-player.p2').getAttribute('aria-label') === KL.t('minni.p2') + ': ' + KL.fmt('minni.duo_pairs', { n: 0 })`), 'Kóli says whose turn it is');
        await shot('minni-duo-desktop');
        await cdp.eval(`(() => { ${face} a.click(); cards.find((c) => c !== a && face(c) === face(a)).click(); })()`);
        await waitFor(`document.querySelectorAll('.mcard.matched').length === 2`, 'pair found', 3000);
        assert(await cdp.eval(`document.querySelector('.duo-player.p2.active .duo-pairs').textContent === '1' && document.querySelector('.duo-player.p1 .duo-pairs').textContent === '0'`), 'the pair counts for player 2, who goes again');
        assert(await cdp.eval(PLAY_MINNI), 'round finished');
        assert(await cdp.eval(`!!document.querySelector('.duo-result .p2.winner .duo-crown') && !document.querySelector('.duo-result .p1 .duo-crown')`), 'the penguin wins the crown');
        assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent.includes(KL.t('minni.win2')) && !document.querySelector('.end-card .big-stars')`), 'winner announced, no stars');
        await shot('minni-duo-end');
        const steps = await cdp.eval(`JSON.stringify(__steps)`);
        assert(steps === '[0,1,2,3,4,5]', 'pairs in a row climb the scale: ' + steps);
        assert(await cdp.eval(keep) === before, 'no stars, flips, or prizes saved');
        await cdp.eval(`document.getElementById('kl-replay').click()`);
        await waitFor(`document.querySelectorAll('.mcard:not(.flipped)').length === 12 && document.querySelector('.duo-player.p1.active .duo-pairs').textContent === '0'`, 'replay keeps two players; the lion starts');
      } finally {
        await cdp.eval(`if (window.__play) { KL_SOUND.play = __play; delete window.__play; }`);
        await toMenu();
        await openGame('minni');
        await cdp.eval(`document.querySelector('[data-players="1"]').click()`);
        await toMenu();
      }
    });

    await test('talnatafla: explore filters, 1-20 with hints, and 1-100 finish', async () => {
      await openGame('talnatafla');
      await cdp.eval(`document.querySelector('.chip[data-pat="10"]').click()`);
      assert(await cdp.eval(`document.querySelectorAll('.number-cell.pat-hi').length === 10`), '10 multiples of 10 highlighted');
      await cdp.eval(`document.querySelectorAll('.number-cell')[41].click()`);
      assert(await cdp.eval(`document.querySelector('.number-value').textContent === '42'`), 'reading shows 42');
      assert(await cdp.eval(`document.querySelector('.number-name').textContent === KL.t('num.42')`), 'reading names 42');
      assert(await cdp.eval(`document.querySelectorAll('.number-cell')[41].getAttribute('aria-pressed') === 'true'`), 'pressed state');
      await cdp.eval(`document.querySelector('.number-play-20').click()`);
      await waitFor(`document.querySelectorAll('.q-stage .number-cell').length === 20`, '20-cell quiz board');
      assert(await cdp.eval(`document.querySelector('.number-scroll').getAttribute('aria-label') === KL.fmt('talnatafla.range', { min: 1, max: 20 })`), 'the quiz announces its actual range');
      const { hintSub, question } = await cdp.eval(`(() => {
        const text = document.querySelector('#game .bubble-text').textContent;
        const S = KL_I18N.STR[KL_I18N.lang()];
        let target = 1;
        for (let n = 1; n <= 20; n++) if (KL_I18N.fmt('talnatafla.find', { n: S['num.' + n] }) === text) { target = n; break; }
        const wrong = target === 1 ? 2 : 1;
        document.querySelectorAll('.q-stage .number-cell')[wrong - 1].click();
        document.querySelector('#game .bubble').click(); // interrupt the retry
        return { hintSub: document.querySelector('#game .bubble-sub').textContent, question: text };
      })()`);
      assert(/[↑↓]/.test(hintSub), 'higher/lower hint shown: ' + hintSub);
      assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === ${JSON.stringify(question)} && document.querySelector('#game .bubble-sub').textContent === ${JSON.stringify(hintSub)}`), 'replay keeps the target and the hint visible');
      assert(await cdp.eval(PLAY_TALNATAFLA), '1-20 round finished');
      assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.talnatafla.20') || '0', 10) >= 1`), '1-20 stars saved');
      await toMenu();

      await openGame('talnatafla');
      await cdp.eval(`document.querySelector('.number-play').click()`);
      await waitFor(`document.querySelectorAll('.q-stage .number-cell').length === 100`, '100-cell quiz board');
      assert(await cdp.eval(PLAY_TALNATAFLA), '1-100 round finished');
      assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.talnatafla') || '0', 10) >= 1`), '1-100 stars saved');
      await toMenu();
    });

    // Enumerate baskets independently of the game's generator, once per
    // combination. Swapping the order of two items is not another solution.
    const sund = `
      const prices = { gate: { adult: 20, child: 5 }, hut: { adult: 25, child: 10 }, shop: { ice: 8, pop: 5, juice: 12 } };
      function baskets(place, budget) {
        const ids = Object.keys(prices[place]), found = [];
        function visit(first, left, items) {
          if (!left) found.push(items);
          for (let i = first; i < ids.length; i++) {
            const price = prices[place][ids[i]];
            if (price <= left) visit(i, left - price, items.concat(ids[i]));
          }
        }
        visit(0, budget, []);
        return found;
      }
    `;
    await test('sund: posted prices, totals, alternative baskets and recorded prompts in both languages', async () => {
      await cdp.eval(`(() => {
        ${sund}
        const run = KL.runGame, lang = KL_I18N.lang(), sound = KL_SOUND.on();
        let cfg;
        try {
          KL_SOUND.setOn(false);
          KL.runGame = c => { cfg = c; };
          for (const l of KL_I18N.LANGS) {
            KL_I18N.setLang(l);
            KL.games.sund.start({});
            const vocab = KL_I18N.audioVocab(l);
            for (const lv of ['tickets', 'snacks', 'exact']) for (let round = 0; round < 10; round++) {
              const qs = cfg.makeQuestions(lv), exact = lv === 'exact';
              const check = (ok, message) => { if (!ok) throw new Error(l + '/' + lv + ': ' + message); };
              check(qs.length === 10 && new Set(qs.map(q => q.place + '/' + (exact ? q.total : q.items.slice().sort().join()))).size === 10, 'ten distinct questions');
              if (exact) check(new Set(qs.map(q => q.place)).size === 3, 'all venues visited');
              for (const [i, q] of qs.entries()) {
                const rates = prices[q.place], total = q.total;
                check(Number.isInteger(total) && total > 0 && total <= 100, 'bounded price');
                if (!exact) {
                  check(q.place === (lv === 'snacks' ? 'shop' : i < 5 ? 'gate' : 'hut'), 'right venue');
                  check(q.items.reduce((sum, id) => sum + rates[id], 0) === total, 'correct order total');
                }
                const ways = exact && baskets(q.place, total);
                if (exact) check(ways.length >= 2, 'two ways to spend ' + total + ' at ' + q.place);
                const spoken = cfg.promptSpeech(q, lv);
                check(spoken.includes('sund.' + (exact ? 'exact' : q.place) + '_q') && spoken.every(k => k in vocab), 'recorded question');
                check('sund.kr.' + total in vocab, 'recorded price for ' + total);
                if (exact) check(spoken.includes('sund.kr.' + total), 'spoken budget');
                if (round) continue; // one full set of rendered boards per language and level
                const prompt = document.createElement('div'), choices = document.createElement('div');
                const answers = cfg.build(q, prompt, choices, lv);
                for (const [id, price] of Object.entries(rates)) {
                  const label = prompt.querySelector('.sund-price[data-item="' + id + '"]');
                  check(label && Number(label.textContent.match(/[0-9]+/)?.[0]) === price, 'price of ' + id);
                }
                check(answers.every(a => (a.speechParts || []).every(k => k in vocab)), 'recorded feedback');
                if (!exact) {
                  const buttons = [...prompt.querySelectorAll('.sund-order [data-item]')];
                  const items = buttons.map(b => b.dataset.item);
                  check(items.sort().join() === q.items.slice().sort().join(), 'pictured order');
                  buttons[0].click();
                  check(buttons[0].querySelector('b').textContent === String(rates[buttons[0].dataset.item]) &&
                    buttons[1].querySelector('b').textContent === '?', 'tapping reveals only one price');
                  answers.find(a => !a.isCorrect).onTap(false);
                  check(buttons.every(b => b.querySelector('b').textContent === String(rates[b.dataset.item])) &&
                    prompt.querySelector('.sund-note').textContent.endsWith('= ?'), 'a miss shows the addends');
                  const amounts = answers.map(a => Number(a.el.dataset.value));
                  check(answers.length === 4 && new Set(amounts).size === 4 && amounts.includes(total), 'four distinct choices including the total');
                  check(answers.every((a, j) => a.isCorrect === (amounts[j] === total) && Number(a.el.textContent.match(/[0-9]+/)?.[0]) === amounts[j]), 'correct visible answer');
                } else {
                  const answer = answers[0], extra = Object.keys(rates)[0];
                  const change = (sign, id) => prompt.querySelector('.sund-' + sign + '[data-item="' + id + '"]').click();
                  check(answer.retryable && !answer.isCorrect(), 'empty basket fails');
                  for (const order of ways) {
                    for (const id of order) change('plus', id);
                    check(answer.isCorrect(), 'accept ' + order + ' for ' + total);
                    change('plus', extra);
                    check(!answer.isCorrect(), 'overpayment rejected');
                    change('minus', extra);
                    for (const id of order) change('minus', id);
                    check(!answer.isCorrect(), 'removing the order invalidates it');
                  }
                }
              }
            }
          }
        } finally { KL.runGame = run; KL_I18N.setLang(lang); KL_SOUND.setOn(sound); }
      })()`);
    });

    await test('sund: exact change stays editable after a miss and saves first-try stars', async () => {
      const sound = await cdp.eval('KL_SOUND.on()');
      try {
        await cdp.eval('KL_SOUND.setOn(false)');
        await openGame('sund');
        await pickLevel(2);
        // A 20 kr budget could be met by just one adult. One child or
        // one bag of popcorn is always too little for a multi-solution target.
        const item = await cdp.eval(`document.querySelector('.sund-board').dataset.place === 'shop' ? 'pop' : 'child'`);
        assert(await cdp.eval(`document.querySelector('.sund-plus[data-item="${item}"]').click();
          document.querySelector('.sund-check').click(); document.querySelector('.sund-check').classList.contains('wrong')`), 'underpayment rejected');
        await waitFor(`document.querySelector('.sund-check:not(:disabled)')`, 'retry enabled');
        assert(await cdp.eval(`(() => {
          const qty = document.querySelector('.sund-qty[data-item="${item}"]');
          if (Number(qty.textContent) !== 1) return false;
          document.querySelector('.sund-minus[data-item="${item}"]').click();
          return Number(document.querySelector('.sund-qty[data-item="${item}"]').textContent) === 0;
        })()`), 'basket retained and editable after retry');
        for (let i = 0; i < 10; i++) {
          assert(await cdp.eval(`(() => {
            ${sund}
            const place = document.querySelector('.sund-board').dataset.place;
            const budget = Number(document.querySelector('.sund-budget').dataset.value);
            const order = baskets(place, budget)[${i % 2}];
            for (const id of order) document.querySelector('.sund-plus[data-item="' + id + '"]').click();
            const check = document.querySelector('.sund-check');
            check.click();
            return check.classList.contains('correct') && !document.querySelector('.sund-plus:enabled, .sund-minus:enabled');
          })()`), 'exact order locks on success, question ' + (i + 1));
          await waitFor(`document.querySelector('.end-card') || !document.querySelector('.sund-check.correct')`, 'next order');
        }
        assert(await cdp.eval(`document.querySelector('.end-card') && localStorage.getItem('kl.stars.sund.exact') === '2'`), 'nine first tries earned two stars');
      } finally { await toMenu(); await cdp.eval(`KL_SOUND.setOn(${sound})`); }
    });

    await test('spegill: one true reflection per question; the wrong ones are the usual mix-ups', async () => {
      const errors = await cdp.eval(`(() => {
        const original = KL.runGame, errors = [];
        const check = (ok, m) => { if (!ok && errors.length < 12) errors.push(m); };
        let cfg;
        KL.runGame = (c) => { cfg = c; };
        try {
          KL.games.spegill.start({});
          for (const level of KL.games.spegill.levels) for (let round = 0; round < 30; round++) {
            if (level.id === 'paint') continue; // editable boards are checked below
            const qs = cfg.makeQuestions(level.id);
            check(qs.length === 10, level.id + ': ten questions');
            for (const q of qs) {
              const prompt = document.createElement('div'), choices = document.createElement('div');
              const answers = cfg.build(q, prompt, choices, level.id);
              const right = answers.filter((a) => a.isCorrect);
              check(right.length === 1, level.id + ': exactly one right answer');
              check(right[0].how === (q.axis === 'lying' ? 'v' : 'h'), level.id + ': the answer is the reflection in the mirror shown');
              const drawn = answers.map((a) => a.el.innerHTML);
              check(new Set(drawn).size === answers.length, level.id + ': all choices look different');
              check(answers.length === (level.id === 'hard' ? 4 : 3), level.id + ': choice count');
              if (q.kind === 'grid') {
                const looks = ['id', 'h', 'v', 'r'].map((how) => KL.spegill.sig(how === 'id' ? q.cells : KL.spegill.flip(q.cells, q.n, how)));
                check(new Set(looks).size === 4, level.id + ': pattern has no symmetry');
              }
              if (level.id === 'pictures') check(KL.spegill.PICTURES.includes(q.item), 'pictures: a lopsided picture');
            }
            if (level.id === 'hard') check(qs.some((q) => q.axis === 'lying'), 'hard: some mirrors lie down');
          }
        } finally { KL.runGame = original; }
        return errors;
      })()`);
      assert(errors.length === 0, errors.join(' | '));
    });

    await test('spegill: coloured reflections reject missing, extra, and wrong-colour cells on both axes', async () => {
      const errors = await cdp.eval(`(() => {
        const original = KL.runGame, errors = [];
        const check = (ok, m) => { if (!ok && errors.length < 12) errors.push(m); };
        let cfg;
        KL.runGame = (c) => { cfg = c; };
        try {
          KL.games.spegill.start({});
          for (let round = 0; round < 20; round++) for (const q of cfg.makeQuestions('paint')) {
            const prompt = document.createElement('div'), answers = document.createElement('div');
            const answer = cfg.build(q, prompt, answers)[0];
            check(!answer.isCorrect(), 'empty board is not solved');
            const cells = [...prompt.querySelectorAll('.paint-target button')];
            const tools = [...prompt.querySelectorAll('[data-ink]')];
            const expected = Array(q.n * q.n).fill(null);
            q.cells.forEach(([r, c, color]) => { expected[q.axis === 'lying' ? (q.n - 1 - r) * q.n + c : r * q.n + q.n - 1 - c] = color; });
            expected.forEach((color, i) => { if (color) { tools.find((t) => t.dataset.ink === color).click(); cells[i].click(); } });
            check(answer.isCorrect(), q.axis + ': correct reflection accepted');
            const full = expected.findIndex(Boolean), empty = expected.indexOf(null);
            tools.find((t) => t.dataset.ink && t.dataset.ink !== expected[full]).click(); cells[full].click();
            check(!answer.isCorrect(), 'right position, wrong colour is rejected');
            tools.find((t) => t.dataset.ink === expected[full]).click(); cells[full].click();
            check(answer.isCorrect(), 'colour can be corrected');
            cells[empty].click(); check(!answer.isCorrect(), 'extra coloured cell is rejected');
            tools[2].click(); cells[empty].click(); check(answer.isCorrect(), 'eraser restores reflection');
            cells[full].click(); check(!answer.isCorrect(), 'missing coloured cell is rejected');
            prompt.querySelector('.paint-tool:last-child').click();
            check(!answer.isCorrect() && !prompt.querySelector('.paint-target .ink-0, .paint-target .ink-1'), 'clear removes all paint');
          }
        } finally { KL.runGame = original; }
        return errors;
      })()`);
      assert(errors.length === 0, errors.join(' | '));
    });

    await test('spegill: colouring stays editable after a mistake, keyboard works, full round saves stars', async () => {
      await openGame('spegill');
      await pickLevel(3);
      await cdp.eval(`document.querySelector('.paint-check').click()`);
      await waitFor(`document.querySelector('.paint-check:not(:disabled)')`, 'check available after retry');
      assert(await cdp.eval(`!document.querySelector('.paint-target button:disabled') && !document.querySelector('.paint-check.used')`), 'work is still editable');
      await cdp.eval(`document.querySelector('.paint-target button').focus()`);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
      assert(await cdp.eval(`document.activeElement.dataset.cell === '1'`), 'arrow key moves to neighbouring square');
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      assert(await cdp.eval(`document.activeElement.classList.contains('ink-0')`), 'space paints a square');
      await shot('spegill-paint-desktop');
      assert(await cdp.eval(PLAY_PAINT), 'ten coloured reflections finished');
      assert(await cdp.eval(`localStorage.getItem('kl.stars.spegill.paint') === '2'`), 'mistake counts once, nine first-try answers earn two stars');
      await toMenu();
    });

    await test('spegill free drawing: taps and strokes are mirrored three ways; undo, clear, praise, no stars', async () => {
      assert(await cdp.eval(`['h', 'v', 'hv'].every((m) => {
        for (let i = 0; i < 100; i++) {
          const t = KL.spegill.twins(i, m, 10), key = t.slice().sort().join();
          if (t[0] !== i || t.length !== (m === 'hv' ? 4 : 2)) return false; // 10 is even: no square is its own reflection
          if (t.some((j) => KL.spegill.twins(j, m, 10).slice().sort().join() !== key)) return false;
        }
        return true;
      })`), 'a square and its reflections reflect back to the same squares');
      const keep = `JSON.stringify(Object.keys(localStorage).filter((k) => /^kl\\.(stars|prizes|rewards|stickers|wardrobe)/.test(k)).sort().map((k) => [k, localStorage.getItem(k)]))`;
      const before = await cdp.eval(keep);
      const painted = async () => cdp.eval(`[...document.querySelectorAll('.free-cell')].map((c, i) => c.style.backgroundColor ? i : -1).filter((i) => i >= 0).join()`);
      const centers = (ids) => cdp.eval(`(() => {
        document.querySelector('.free-grid').scrollIntoView({ block: 'center', behavior: 'instant' });
        const cells = document.querySelectorAll('.free-cell');
        return ${JSON.stringify(ids)}.map((i) => { const r = cells[i].getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
      })()`);
      const openFree = async () => {
        await openGame('spegill');
        await waitFor(`document.querySelector('.level-btn.level-extra')`, 'free drawing button');
        await cdp.eval(`document.querySelector('.level-extra').click()`);
        await waitFor(`document.querySelectorAll('.free-grid .free-cell').length === 100`, 'drawing sheet');
      };
      try {
        await openGame('spegill');
        await waitFor(`document.querySelector('.level-btn.level-extra')`, 'free drawing button');
        assert(await cdp.eval(`document.querySelectorAll('.level-btn').length === 5 && !document.querySelector('.level-extra .lv-stars') && KL.games.spegill.levels.length === 4`), 'an extra button, not a level with stars');
        await openFree();
        await cdp.eval(`document.querySelector('.free-clear').click(); document.querySelector('.free-mode[data-mode="h"]').click(); document.querySelector('.free-ink').click()`);
        assert(await painted() === '', 'clean sheet');
        assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === KL.t('spegill.free_q') && !document.querySelector('.free-axis-h').offsetParent && !!document.querySelector('.free-axis-v').offsetParent`), 'Kóli explains; the mirror stands in the middle');
        await cdp.eval(`document.querySelectorAll('.free-cell')[21].click()`);
        assert(await painted() === '21,28', 'Enter/Space-style tap paints (2,1) and its reflection (2,8)');
        // a real mouse tap paints once: its click must not rub the square out again
        let [c33] = await centers([33]);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...c33, button: 'left', buttons: 1, clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...c33, button: 'left', buttons: 0, clickCount: 1 });
        assert(await painted() === '21,28,33,36', 'mouse tap paints once: ' + await painted());
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        assert(await painted() === '21,28', 'Space immediately after a mouse click erases the same pair');
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' });
        assert(await cdp.eval(`document.activeElement.dataset.i === '43' && document.activeElement.tabIndex === 0 && document.querySelectorAll('.free-cell[tabindex="0"]').length === 1`), 'pointer then arrow leaves one tab stop');
        await cdp.eval(`document.querySelector('.free-undo').click()`);
        // a fast stroke skips squares; the line between them is filled in
        const [m50, m53] = await centers([50, 53]);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...m50, button: 'left', buttons: 1, clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...m53, button: 'left', buttons: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m50.x - 60, y: m50.y, button: 'left', buttons: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: m50.x - 60, y: m50.y, button: 'left', buttons: 0, clickCount: 1 });
        assert(await painted() === '21,28,33,36,50,51,52,53,56,57,58,59', 'mouse stroke fills the row and its reflection: ' + await painted());
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...c33, buttons: 0 });
        assert(await painted() === '21,28,33,36,50,51,52,53,56,57,58,59', 'hover after releasing outside the sheet does not paint');
        // touch: the sheet must not scroll away under the finger (touch-action: none)
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
        try {
          const [t70, t71, t72] = await centers([70, 71, 72]);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...t70, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...t71, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...t72, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } finally { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }); }
        await sleep(100);
        assert((await painted()).endsWith('70,71,72,77,78,79'), 'touch stroke paints: ' + await painted());
        await cdp.eval(`document.querySelector('.free-mode[data-mode="v"]').click(); document.querySelectorAll('.free-cell')[11].click()`);
        assert(await cdp.eval(`(() => { const c = document.querySelectorAll('.free-cell'); return !!c[11].style.backgroundColor && !!c[81].style.backgroundColor && !c[18].style.backgroundColor && !!document.querySelector('.free-axis-h').offsetParent; })()`), 'lying mirror reflects up and down');
        await cdp.eval(`document.querySelector('.free-mode[data-mode="hv"]').click(); document.querySelectorAll('.free-cell')[0].click()`);
        assert(await cdp.eval(`[0, 9, 90, 99].every((i) => document.querySelectorAll('.free-cell')[i].style.backgroundColor)`), 'four-way mirror paints all four corners');
        await shot('spegill-free-desktop');
        const full = await painted();
        await cdp.eval(`document.querySelectorAll('.free-cell')[99].click()`);
        assert(await cdp.eval(`[0, 9, 90, 99].every((i) => !document.querySelectorAll('.free-cell')[i].style.backgroundColor)`), 'starting on the same colour rubs out, mirrored too');
        await cdp.eval(`document.querySelector('.free-undo').click()`);
        assert(await painted() === full, 'undo brings the corners back');
        await cdp.eval(`document.querySelector('.free-clear').click()`);
        assert(await painted() === '', 'clear empties the sheet');
        await cdp.eval(`document.querySelector('.free-undo').click()`);
        assert(await painted() === full, 'clear can be undone');
        await cdp.eval(`document.querySelector('.free-ink:nth-child(4)').click(); document.querySelectorAll('.free-cell')[44].click()`);
        assert(await cdp.eval(`(() => { const c = document.querySelectorAll('.free-cell'); return c[44].style.backgroundColor === c[55].style.backgroundColor && c[44].style.backgroundColor !== c[0].style.backgroundColor && /Grænn|Grøn/.test(c[44].getAttribute('aria-label')); })()`), 'another colour; the square says its colour');
        await cdp.eval(`document.querySelector('.free-eraser').click(); document.querySelectorAll('.free-cell')[44].click()`);
        assert(await cdp.eval(`!document.querySelectorAll('.free-cell')[44].style.backgroundColor && !document.querySelectorAll('.free-cell')[55].style.backgroundColor`), 'the eraser rubs out mirrored squares');
        await cdp.eval(`document.querySelector('.free-show').click()`);
        assert(await cdp.eval(`document.querySelector('.free-board').classList.contains('shown') && document.querySelector('#game .guide .koala').classList.contains('spin') && document.querySelectorAll('#fx .confetti').length > 0`), 'Kóli admires the picture');
        // a language change waits until the drawing is left
        await cdp.eval(`document.querySelector('[data-lang="da"]').click()`);
        assert(await cdp.eval(`KL_I18N.lang() === 'is' && !document.getElementById('language-note').hidden && document.querySelectorAll('.free-cell').length === 100`), 'language change waits; the drawing stays');
        await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
        const kept = await painted();
        await toMenu();
        await openFree();
        assert(await painted() === kept, 'the drawing is still there when coming back');
        await cdp.eval(`document.querySelector('.free-clear').click(); document.querySelector('.free-show').click()`);
        assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === KL.t('spegill.free_q') && !document.querySelector('.free-board').classList.contains('shown')`), 'an empty sheet gets the instructions again');
        assert(await cdp.eval(`(() => {
          document.querySelector('.free-ink').click();
          const cell = document.querySelector('.free-cell'), clear = document.querySelector('.free-clear');
          for (let i = 0; i < 21; i++) { cell.click(); clear.click(); }
          return KL.spegill.drawing().undo.length === 40;
        })()`), 'strokes and clears share the 40-step undo limit');
        assert(await cdp.eval(keep) === before, 'no stars or prizes saved');
        // an iPad in landscape (home-screen app): the sheet and its buttons fit without scrolling
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 748, deviceScaleFactor: 2, mobile: true });
        await sleep(400);
        assert(await cdp.eval(`(() => { window.scrollTo(0, 0); const b = document.querySelector('.free-actions').getBoundingClientRect(); return b.bottom <= window.innerHeight + 2 && document.querySelector('.free-cell').getBoundingClientRect().width >= 36; })()`), 'iPad landscape: everything on one screen, squares >= 36px');
        await shot('spegill-free-ipad');
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await toMenu();
      }
    });

    await test('talnatafla: snake includes zero, winds in order, steps stop at bounds, quiz finishes', async () => {
      await openGame('talnatafla');
      await cdp.eval(`document.querySelector('[data-view="snake"]').click()`);
      assert(await cdp.eval(`(() => {
        const cells = [...document.querySelectorAll('.snake-board .number-cell')];
        return cells.length === 101 && cells.every((c, i) => Number(c.dataset.number) === i) && document.querySelectorAll('.snake-ten').length === 11;
      })()`), 'every number from 0 to 100 exactly once; tens highlighted');
      assert(await cdp.eval(`document.querySelector('[data-step="-1"]').disabled && document.querySelector('[data-step="-10"]').disabled`), 'cannot step below zero');
      await cdp.eval(`document.querySelector('[data-step="10"]').click(); document.querySelector('[data-step="-1"]').click()`);
      assert(await cdp.eval(`document.querySelector('.number-value').textContent === '9' && document.querySelector('.number-name').textContent === KL.t('num.9')`), 'forward and backward steps update the reading');
      await cdp.eval(`document.querySelector('[data-number="100"]').click()`);
      assert(await cdp.eval(`document.querySelector('[data-step="1"]').disabled && document.querySelector('[data-step="10"]').disabled`), 'cannot step beyond 100');
      await cdp.eval(`document.querySelector('[data-number="0"]').click(); document.querySelector('[data-pat="10"]').click()`);
      assert(await cdp.eval(`document.querySelectorAll('.snake-board .pat-hi').length === 11`), 'zero and tens highlighted');
      await shot('talnaslanga-desktop');
      await cdp.eval(`(() => {
        const run = KL.runGame;
        KL.runGame = (cfg) => { const make = cfg.makeQuestions; cfg.makeQuestions = () => [0, 100].concat(make().filter((n) => n !== 0 && n !== 100).slice(0, 8)); run(cfg); };
        try { document.querySelector('.number-play').click(); } finally { KL.runGame = run; }
      })()`);
      assert(await cdp.eval(PLAY_TALNATAFLA), 'snake quiz including zero and 100 finishes');
      await toMenu();
    });

    await test('spegill: drag with mouse and touch, a drop beside the frame flies back, tap answers too', async () => {
      try {
        for (const input of ['mouse', 'touch']) {
          if (input === 'touch') {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
            await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
          }
          await cdp.eval(`(() => {
            const orig = KL.runGame;
            window.__answers = [];
            KL.runGame = (c) => { const b = c.build; c.build = (...a) => (window.__answers = b(...a) || []); return orig(c); };
            try { KL.nav('spegill'); } finally { KL.runGame = orig; }
          })()`);
          await pickLevel(input === 'mouse' ? 1 : 0);
          await waitFor(`document.querySelectorAll('.q-stage .mirror-choice').length >= 3`, 'mirror question');
          await sleep(500);
          const pos = (sel) => cdp.eval(`(() => {
            const el = ${sel};
            el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          })()`);
          const drag = async (from, to) => {
            const mid = { x: Math.round((from.x + to.x) / 2), y: Math.round((from.y + to.y) / 2) };
            if (input === 'touch') {
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...mid, id: 1 }] });
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...to, id: 1 }] });
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } else {
              await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 });
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...mid, button: 'left', buttons: 1 });
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, button: 'left', buttons: 1 });
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1 });
            }
            await sleep(350);
          };
          const wrongSel = `window.__answers.find((a) => !a.isCorrect).el`, rightSel = `window.__answers.find((a) => a.isCorrect).el`;
          // a drop well away from the frame: nothing is answered
          const right0 = await pos(rightSel);
          await drag(right0, { x: right0.x + 4, y: right0.y + 160 });
          assert(await cdp.eval(`!document.querySelector('.mirror-slot.filled') && !window.__answers.some((a) => a.el.disabled) && ${rightSel}.style.transform === ''`), input + ': a stray drop flies back and answers nothing');
          // the wrong picture onto the frame: shaken off
          await drag(await pos(wrongSel), await pos(`document.querySelector('.mirror-slot')`));
          assert(await cdp.eval(`${wrongSel}.disabled && !document.querySelector('.mirror-slot.filled')`), input + ': a wrong drop is refused');
          if (input === 'touch') await shot('spegill-mobile');
          // the reflection onto the frame: it stays there
          await drag(await pos(rightSel), await pos(`document.querySelector('.mirror-slot')`));
          assert(await cdp.eval(`!!document.querySelector('.mirror-slot.filled svg') && ${rightSel}.classList.contains('placed')`), input + ': the reflection fills the frame');
          assert(await cdp.eval(`document.querySelector('.q-stage').getBoundingClientRect().right <= window.innerWidth + 1`), input + ': fits the screen');
          if (input === 'mouse') await shot('spegill-desktop');
          // next question: a plain tap on the reflection answers too
          await waitFor(`!document.querySelector('.mirror-slot.filled') && window.__answers.length && !window.__answers.some((a) => a.el.disabled)`, 'next mirror question', 8000);
          await cdp.eval(`${rightSel}.click()`);
          assert(await cdp.eval(`!!document.querySelector('.mirror-slot.filled')`), input + ': a tap answers');
          await toMenu();
          await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        }
      } finally {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await toMenu();
      }
    });

    await test('ruler: mouse and touch dragging snap at zero; keyboard and tap alternatives work', async () => {
      try {
        for (const [input, length] of [['mouse', 10], ['touch', 1], ['keyboard', 6], ['tap', 4], ['mixed', 7]]) {
          if (input === 'touch') {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
            await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
          }
          // Fix the first length so the smallest touch target and longest pencil
          // are both exercised; keep the real generator and game engine.
          await cdp.eval(`(() => {
            const run = KL.runGame;
            KL.runGame = (cfg) => {
              const make = cfg.makeQuestions;
              cfg.makeQuestions = (lv) => {
                const qs = make(lv), i = qs.findIndex((q) => q.correct === ${length});
                [qs[0], qs[i]] = [qs[i], qs[0]];
                return qs;
              };
              run(cfg);
            };
            try { KL.nav('maelingar'); } finally { KL.runGame = run; }
          })()`);
          await pickLevel(1);
          await sleep(450);
          assert(await cdp.eval(`document.querySelectorAll('.q-stage .answer:disabled').length === 4`), input + ': answers wait for alignment');
          const points = async () => cdp.eval(`(() => {
            const svg = document.querySelector('.measure-ruler'), pencil = svg.querySelector('.measure-pencil-drag');
            svg.scrollIntoView({ block: 'center', behavior: 'instant' });
            const p = svg.createSVGPoint();
            p.x = ${length * 14}; p.y = 10;
            const from = p.matrixTransform(pencil.getScreenCTM());
            p.x += 32; p.y = 122;
            const to = p.matrixTransform(svg.getScreenCTM());
            p.y = 68;
            const bad = p.matrixTransform(svg.getScreenCTM());
            return { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, bad: { x: bad.x, y: bad.y } };
          })()`);
          const drag = async (from, to) => {
            if (input === 'touch') {
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...to, id: 1 }] });
              await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } else {
              await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 });
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, button: 'left', buttons: 1 });
              await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1 });
            }
          };
          if (input === 'mouse' || input === 'touch') {
            let p = await points();
            await drag(p.from, p.bad);
            assert(await cdp.eval(`!document.querySelector('.measure-ruler.aligned') && document.querySelectorAll('.q-stage .answer:disabled').length === 4`), input + ': misplaced pencil keeps answers locked');
            p = await points();
            await drag(p.from, p.to);
          } else if (input === 'mixed') {
            // Enter can align a focused pencil while a pointer still has capture.
            await cdp.eval(`document.querySelector('.measure-pencil-drag').focus()`);
            const p = await points();
            await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p.from, button: 'left', buttons: 1, clickCount: 1 });
            assert(await cdp.eval(`!!document.querySelector('.measure-pencil-drag.dragging')`), 'drag started before pressing Enter');
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p.bad, button: 'left', buttons: 1 });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p.bad, button: 'left', buttons: 0, clickCount: 1 });
          } else if (input === 'keyboard') {
            const y = await cdp.eval(`(() => { const p = document.querySelector('.measure-pencil-drag'); p.focus(); return p.transform.baseVal.getItem(0).matrix.f; })()`);
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown' });
            assert(await cdp.eval(`document.querySelector('.measure-pencil-drag').transform.baseVal.getItem(0).matrix.f === ${y + 7}`), 'arrow moves the pencil');
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
          } else await cdp.eval(`document.querySelector('.measure-place').click()`);
          assert(await cdp.eval(`(() => {
            const svg = document.querySelector('.measure-ruler'), m = svg.querySelector('.measure-pencil-drag').transform.baseVal.getItem(0).matrix;
            return svg.classList.contains('aligned') && m.e === 32 && m.f === 112 && document.querySelectorAll('.q-stage .answer:not(:disabled)').length === 4;
          })()`), input + ': pencil snaps to zero and unlocks answers');
          if (input === 'touch') await shot('maelingar-ruler-placed-mobile');
          await toMenu();
          await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        }
      } finally {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await toMenu();
      }
    });

    await test('klukkan: whole, half, and quarter hour rounds finish', async () => {
      for (const [lvIdx, key, expectedPick, expectedSet] of [
        [0, 'whole', 0, 5],
        [1, 'half', 5, 0],
        [2, 'quarter', 5, 0]
      ]) {
        await openGame('klukkan');
        await pickLevel(lvIdx);
        await waitFor(`document.querySelector('.q-stage .answer, .q-stage .clock-num')`, 'first ' + key + ' question');
        const result = await cdp.eval(PLAY_KLUKKAN);
        assert(result.ok && result.read === 5 && result.pick === expectedPick && result.set === expectedSet,
          key + ' round: ' + JSON.stringify(result));
        assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.klukkan.${key}') || '0', 10) >= 1`), key + ' stars saved');
        await toMenu();
      }
    });

    for (const [id, lvIdx, slot, btnSel] of [
      ['tolur', 3, 'tolur.100', null],
      ['tolur', 4, 'tolur.shapes', null],
      ['bokstafir', 0, 'bokstafir.letters', null],
      ['bokstafir', 1, 'bokstafir.easy', '.sound-btn'],
      ['bokstafir', 2, 'bokstafir.hard', null],
      ['form', 0, 'form.easy', '.sound-btn'],
      ['form', 1, 'form.hard', null],
      ['mynstur', 0, 'mynstur.easy', null],
      ['mynstur', 1, 'mynstur.hard', null],
      ['maelingar', 0, 'maelingar.compare', null],
      ['maelingar', 1, 'maelingar.ruler', null],
      ['maelingar', 2, 'maelingar.weight', null],
      ['spegill', 0, 'spegill.pictures', null],
      ['spegill', 1, 'spegill.easy', null],
      ['spegill', 2, 'spegill.hard', null],
      ['sund', 0, 'sund.tickets', '.sund-order button'],
      ['sund', 1, 'sund.snacks', '.sund-order button'],
      ['ordmyndir', 0, 'ordmyndir.pictures', '.animal-prompt'],
      ['ordmyndir', 1, 'ordmyndir.words', '.animal-prompt']
    ]) {
      await test(`${id} (${slot.split('.')[1]}): full round finishes`, async () => {
        await openGame(id);
        await pickLevel(lvIdx);
        await waitFor(`document.querySelectorAll('.q-stage .answer').length >= (${JSON.stringify(id)} === 'spegill' ? 3 : 4)`, 'first question');
        if (id === 'form' && lvIdx === 0) {
          assert(await cdp.eval(`!/stroke-linejoin="round"|rx="/.test(KL.shapeSVG('ferningur', '#E07A5F', 100) + KL.shapeSVG('sexhyrningur', '#E07A5F', 100))`), 'shapes use sharp corners');
        }
        if (btnSel) await cdp.eval(`document.querySelector(${JSON.stringify(btnSel)}).click()`);
        if (id === 'maelingar') await shot('maelingar-' + slot.split('.')[1] + '-desktop');
        if (id === 'ordmyndir') await shot('ordmyndir-' + slot.split('.')[1] + '-desktop');
        if (id === 'tolur') await shot('tolur-' + slot.split('.')[1] + '-desktop');
        assert(await cdp.eval(PLAY_ROUND), 'round finished');
        assert(await cdp.eval(`parseInt(localStorage.getItem('kl.stars.${slot}') || '0', 10) >= 1`), 'stars saved');
        await toMenu();
      });
    }

    await test('language switch: Danish menu and game, aria-pressed, back to IS', async () => {
      await cdp.eval(`document.querySelector('[data-lang="da"]').click()`);
      await waitFor(`document.documentElement.lang === 'da'`, 'lang attribute');
      assert(await cdp.eval(`document.querySelector('.game-card[data-nav="tolur"] h2').textContent === 'Tal'`), 'card translated');
      assert(await cdp.eval(`document.querySelector('.game-card[data-nav="form"] h2').textContent === 'Former'`), 'form translated');
      assert(await cdp.eval(`document.querySelector('.game-card[data-nav="mynstur"] h2').textContent === 'Mønstre'`), 'mynstur translated');
      assert(await cdp.eval(`document.querySelector('.game-card[data-nav="maelingar"] h2').textContent === 'Måling'`), 'maelingar translated');
      assert(await cdp.eval(`document.querySelector('.game-card[data-nav="ordmyndir"] h2').textContent === 'Ord og billeder'`), 'ordmyndir translated');
      assert(await cdp.eval(`document.querySelector('[data-lang="da"]').getAttribute('aria-pressed') === 'true'`), 'aria-pressed');
      assert(await cdp.eval(`document.querySelector('#menu .bubble-text').textContent.indexOf('Hej') === 0`), 'Kóli greets in Danish');
      await openGame('mynstur');
      await pickLevel(0);
      assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === 'Hvad kommer næst?'`), 'Danish prompt');
      assert(await cdp.eval(PLAY_ROUND), 'full Danish round finished');
      await toMenu();
      await openGame('maelingar');
      await pickLevel(2);
      assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === 'Hvad vejer pakken?'`), 'Danish measuring prompt');
      assert(await cdp.eval(PLAY_ROUND), 'full Danish weighing round finished');
      await toMenu();
      for (const lv of [0, 1]) {
        await openGame('ordmyndir');
        await pickLevel(lv);
        assert(await cdp.eval(`document.querySelector('#game .bubble-text').textContent === KL.t('ordmyndir.${lv === 0 ? 'picture_q' : 'word_q'}')`), 'Danish matching prompt');
        assert(await cdp.eval(PLAY_ROUND), 'full Danish matching round finished');
        await toMenu();
      }
      await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
      await waitFor(`document.documentElement.lang === 'is'`, 'back to Icelandic');
    });

    await test('language changes preserve answers, paint, memory cards, and word replay', async () => {
      const sound = await cdp.eval(`KL_SOUND.on()`);
      const shortGame = async (id, level) => {
        await cdp.eval(`(() => {
          const run = KL.runGame;
          KL.runGame = cfg => {
            const make = cfg.makeQuestions, build = cfg.build;
            cfg.makeQuestions = lv => { window.__langQuestions = make(lv); return __langQuestions.slice(0, 3); };
            cfg.build = (...args) => (window.__langAnswers = build(...args));
            run(cfg);
          };
          try { KL.nav('${id}'); } finally { KL.runGame = run; }
          document.querySelectorAll('.level-btn')[${level}].click();
        })()`);
      };
      const correct = async () => {
        await cdp.eval(`window.__oldAnswer = __langAnswers[0].el; __langAnswers.find(a => a.isCorrect).el.click()`);
        await waitFor(`document.querySelector('.end-card') || !__oldAnswer.isConnected`, 'next question or result');
      };
      try {
        await toMenu();
        await cdp.eval(`KL_SOUND.setOn(false); document.querySelector('[data-lang="is"]').click()`);
        await shortGame('tolur', 3);
        await correct();
        await cdp.eval(`window.__wrong = __langAnswers.find(a => !a.isCorrect).el; __wrong.click(); document.querySelector('[data-lang="da"]').click()`);
        assert(await cdp.eval(`KL_I18N.lang() === 'is' && document.querySelectorAll('.progress .done').length === 1 && __wrong.isConnected && __wrong.disabled && !document.getElementById('language-note').hidden && document.querySelector('[data-lang="da"]').classList.contains('pending')`), 'question, completed answer and mistake survive the language request');
        await correct(); await correct();
        assert(await cdp.eval(`KL_I18N.lang() === 'da' && document.getElementById('language-note').hidden && document.querySelector('.end-card').innerHTML.includes(KL.fmt('end.score', { c: 2, t: 3 }))`), 'result is translated and still counts the mistake');
        await toMenu();

        await shortGame('spegill', 3);
        await cdp.eval(`window.__paint = document.querySelector('.paint-target button'); __paint.click(); document.querySelector('[data-lang="is"]').click()`);
        assert(await cdp.eval(`__paint.isConnected && __paint.classList.contains('ink-0') && KL_I18N.lang() === 'da'`), 'partial drawing stays in place');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 2, mobile: true });
        assert(await cdp.eval(`document.documentElement.scrollWidth <= 321 && document.getElementById('language-note').textContent.includes('Íslenska')`), 'pending notice fits and names the requested language');
        await shot('language-pending-mobile');
        await cdp.eval(`document.querySelector('[data-lang="da"]').click()`);
        assert(await cdp.eval(`document.getElementById('language-note').hidden && __paint.isConnected && __paint.classList.contains('ink-0')`), 'current language cancels the request without clearing paint');
        await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
        assert(await cdp.eval(PLAY_PAINT), 'drawing round still finishes');
        assert(await cdp.eval(`KL_I18N.lang() === 'is' && document.querySelector('.end-card')`), 'drawing result applies pending language');
        await toMenu();

        await openGame('minni'); await pickLevel(0);
        await cdp.eval(`window.__memory = document.querySelector('.mcard'); __memory.click(); document.querySelector('[data-lang="da"]').click()`);
        assert(await cdp.eval(`__memory.isConnected && __memory.classList.contains('flipped') && document.querySelectorAll('.mcard').length === 12 && KL_I18N.lang() === 'is'`), 'face-up card and memory board survive');
        assert(await cdp.eval(PLAY_MINNI), 'same memory round finishes');
        assert(await cdp.eval(`KL_I18N.lang() === 'da' && document.querySelector('.end-card').innerHTML.includes(KL.fmt('minni.end_flips', { n: 6 }))`), 'memory result uses the new language and original flip count');
        await toMenu();

        await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
        await shortGame('bokstafir', 1);
        await cdp.eval(`document.querySelector('[data-lang="da"]').click()`);
        await correct(); await correct(); await correct();
        await cdp.eval(`document.getElementById('kl-replay').click()`);
        assert(await cdp.eval(`KL_I18N.lang() === 'da' && __langQuestions.every(q => KL_I18N.WORDS.da.includes(q.word)) && __langAnswers.every(a => a.speechParts.every(key => key in KL_I18N.audioVocab('da')))`), 'replay generates words and recorded speech in the new language');
        await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
        await toMenu();
        assert(await cdp.eval(`KL_I18N.lang() === 'is' && document.getElementById('language-note').hidden`), 'leaving a round also applies the request');
      } finally {
        await toMenu();
        await cdp.eval(`document.querySelector('[data-lang="is"]').click(); KL_SOUND.setOn(${sound})`);
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });

    await test('muted listening rounds offer sound and replay the same word on unmute', async () => {
      try {
        for (const [lang, lv] of [['is', 1], ['da', 2]]) {
          await cdp.eval(`KL_SOUND.setOn(false); document.querySelector('[data-lang="${lang}"]').click()`);
          await openGame('bokstafir');
          await pickLevel(lv);
          assert(await cdp.eval(`(() => {
            const btn = document.querySelector('#game .sound-btn'), toggle = document.getElementById('sound-toggle');
            const say = KL_TTS.say, heard = [];
            if (KL_SOUND.on() || btn.textContent !== KL.t('bokstafir.unmute')) return false;
            KL_TTS.say = parts => heard.push(...parts);
            try {
              btn.click();
              if (!KL_SOUND.on() || toggle.getAttribute('aria-pressed') !== 'true' || btn.textContent) return false;
              toggle.click();
              if (btn.textContent !== KL.t('bokstafir.unmute')) return false;
              toggle.click();
              return heard.length === 2 && heard[0] === heard[1] && heard[0] === btn.dataset.wordAudio &&
                [...document.querySelectorAll('.answer.read')].some(b => b.textContent === KL_I18N.audioVocab(KL_I18N.lang())[heard[0]]);
            } finally { KL_TTS.say = say; }
          })()`), lang + ': either sound control plays the word once without changing the question');
          await toMenu();
        }
      } finally {
        await toMenu();
        await cdp.eval(`KL_SOUND.setOn(true); document.querySelector('[data-lang="is"]').click()`);
      }
    });

    await test('mute toggle persists and restores', async () => {
      await cdp.eval(`document.getElementById('sound-toggle').click()`);
      assert(await cdp.eval(`KL_SOUND.on() === false && localStorage.getItem('kl.sound') === 'off'`), 'muted');
      await cdp.eval(`document.getElementById('sound-toggle').click()`);
      assert(await cdp.eval(`KL_SOUND.on() === true && localStorage.getItem('kl.sound') === 'on'`), 'unmuted');
    });

    await test('zoo visitors: Mom comes at 10 animals, Dad at 20', async () => {
      const finishWith = async (have) => {
        await openGame('mynstur');
        return cdp.eval(`(() => {
          localStorage.setItem('kl.stickers', JSON.stringify(KL_ART.ANIMALS.slice(0, ${have})));
          localStorage.setItem('kl.rewards', '0');
          const said = [], ttsSay = KL_TTS.say;
          KL_TTS.say = (parts, done) => { said.push(...parts); return ttsSay(parts, done); };
          try {
            localStorage.removeItem('kl.prizes.smoke');
            KL.finish({ main: document.getElementById('game') }, { slotKey: 'smoke', stars: 1, earned: true, titleKey: 'end.title', lines: [], onReplay() {} });
          } finally { KL_TTS.say = ttsSay; }
          return { said, visitors: [...document.querySelectorAll('.end-card [data-family]')].map((b) => b.dataset.family), n: KL.stickers().length };
        })()`);
      };
      let r = await finishWith(8);
      assert(r.n === 9 && r.visitors.length === 0 && !r.said.some((k) => k.includes('family')), 'nobody at 9 animals: ' + JSON.stringify(r));
      r = await finishWith(9);
      assert(r.n === 10 && r.visitors.join() === 'mom' && r.said.includes('da:family.mom'), 'Mom arrives at 10 and speaks: ' + JSON.stringify(r));
      await shot('mom-arrives-desktop', 1500);
      await toMenu();
      assert(await cdp.eval(`!!document.querySelector('#sticker-grid [data-family="mom"]') && !document.querySelector('#sticker-grid [data-family="dad"]') && !!document.querySelector('#sticker-grid .family-sticker.waiting')`), 'menu: Mom visiting, Dad still to come');
      r = await finishWith(19);
      assert(r.n === 20 && r.visitors.join() === 'dad' && r.said.includes('is:family.dad'), 'Dad arrives at 20: ' + JSON.stringify(r));
      await toMenu();
      assert(await cdp.eval(`document.querySelectorAll('#sticker-grid [data-family]').length === 2 && document.querySelectorAll('#sticker-grid button.sticker').length === 20`), 'full zoo with both parents');
      await cdp.eval(`document.querySelector('.zoo').scrollIntoView()`);
      await shot('zoo-full-desktop');
      await cdp.eval(`localStorage.removeItem('kl.stars.smoke'); localStorage.removeItem('kl.prizes.smoke'); window.scrollTo(0, 0)`);
    });

    await test('prizes: only for a good round, at most three from one game, shown on the menu cards', async () => {
      await openGame('form');
      const end = (earned) => cdp.eval(`(() => {
        const said = [], ttsSay = KL_TTS.say;
        KL_TTS.say = (parts, done) => { said.push(...parts); return ttsSay(parts, done); };
        const before = KL.stickers().length + KL.wardrobe().length;
        try {
          KL.finish({ main: document.getElementById('game') }, { slotKey: 'form.easy', gameId: 'form', stars: 1, earned: ${earned}, ruleText: 'RULE', titleKey: 'end.title', lines: [], onReplay() {} });
        } finally { KL_TTS.say = ttsSay; }
        const note = document.querySelector('.end-card .prize-note');
        return { said, got: KL.stickers().length + KL.wardrobe().length - before, won: KL.prizesWon('form'), note: note ? note.textContent : '' };
      })()`);
      await cdp.eval(`localStorage.setItem('kl.stickers', JSON.stringify(['koala'])); localStorage.removeItem('kl.wardrobe'); localStorage.removeItem('kl.prizes.form')`);
      let r = await end(false);
      assert(r.got === 0 && r.won === 0 && r.said.includes('prize.retry') && r.note.includes('RULE'), 'a poor round gives no prize: ' + JSON.stringify(r));
      await shot('prize-retry-desktop', 900);
      for (let i = 1; i <= 3; i++) {
        r = await end(true);
        assert(r.got === 1 && r.won === i && !r.note, 'good round ' + i + ' gives a prize: ' + JSON.stringify(r));
      }
      r = await end(true);
      assert(r.got === 0 && r.won === 3 && r.said.includes('prize.done') && r.note === (await cdp.eval(`KL.t('prize.done')`)), 'a fourth prize from the same game is refused: ' + JSON.stringify(r));
      r = await end(false);
      assert(r.got === 0 && r.won === 3 && r.said.includes('prize.done') && !r.note.includes('RULE'), 'a capped game never promises a prize for trying again');
      await toMenu();
      assert(await cdp.eval(`document.querySelectorAll('.badge[data-game="form"] .prizes svg').length === 3 && document.querySelector('.badge[data-game="form"] .prizes').getAttribute('aria-label').includes('3') && document.querySelectorAll('.badge[data-game="klukkan"] .prizes svg').length === 3`), 'menu cards show three presents');
      await cdp.eval(`localStorage.setItem('kl.stickers', JSON.stringify(KL_ART.ANIMALS)); localStorage.setItem('kl.wardrobe', JSON.stringify(KL_ART.OUTFIT_IDS)); localStorage.setItem('kl.prizes.form', '2'); KL.renderMenu()`);
      assert(await cdp.eval(`document.querySelectorAll('.badge[data-game="form"] .prizes svg').length === 2 && !document.querySelector('.prizes svg rect[fill="none"]')`), 'a complete collection has no unreachable empty present');
      await cdp.eval(`localStorage.removeItem('kl.prizes.form'); localStorage.removeItem('kl.stars.form.easy')`);
    });

    await test('reset clears stars and stickers', async () => {
      await cdp.eval(`window.confirm = () => true; document.getElementById('reset-scores').click()`);
      assert(await cdp.eval(`localStorage.getItem('kl.stars.tolur.10') === null`), 'stars gone');
      assert(await cdp.eval(`KL.stickers().length === 1`), 'sticker book back to Kóli');
      assert(await cdp.eval(`KL.wardrobe().length === 0 && Object.keys(KL.outfit()).length === 0 && localStorage.getItem('kl.rewards') === null`), 'wardrobe emptied');
      assert(await cdp.eval(`!Object.keys(localStorage).some((k) => k.startsWith('kl.prizes.'))`), 'prize counts cleared');
      assert(await cdp.eval(`document.querySelector('#menu .hero .koala .k-outfit').children.length === 0`), 'Kóli undressed');
      assert(await cdp.eval(`document.querySelector('#score').textContent === ''`), 'menu score cleared');
    });

    await test('language and mute still work with blocked or full localStorage', async () => {
      for (const blockedRead of [true, false]) {
        const injected = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source:
          (blockedRead ? "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });" :
            "Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };")
        });
        try {
          await reloadApp();
          await cdp.eval(`document.querySelector('[data-lang="da"]').click(); document.getElementById('sound-toggle').click()`);
          assert(await cdp.eval(`KL_I18N.lang() === 'da' && document.documentElement.lang === 'da' && document.querySelector('.game-card[data-nav="tolur"] h2').textContent === 'Tal'`), 'Danish works with ' + (blockedRead ? 'blocked' : 'full') + ' storage');
          assert(await cdp.eval(`!KL_SOUND.on() && document.getElementById('sound-toggle').getAttribute('aria-pressed') === 'false'`), 'mute works without saving');
          await cdp.eval(`document.getElementById('sound-toggle').click(); document.querySelector('[data-lang="is"]').click()`);
          assert(await cdp.eval(`KL_SOUND.on() && KL_I18N.lang() === 'is'`), 'preferences can be changed again');
        } finally {
          await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.identifier });
          await reloadApp();
        }
      }
    });

    await test('progress survives blocked, full, and partially writable storage for this visit', async () => {
      for (const mode of ['blocked', 'full', 'partial']) {
        await toMenu();
        await cdp.eval(`KL.resetScores(); localStorage.setItem('kl.stars.form.easy', '1'); localStorage.setItem('kl.stickers', JSON.stringify(['koala', 'hundur']))`);
        const source = mode === 'blocked' ? "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });" :
          mode === 'full' ? "Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };" :
          "const set = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key === 'kl.stickers') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, key, value); };";
        const injected = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
        try {
          await reloadApp();
          await openGame('form');
          const result = await cdp.eval(`(() => {
            const before = KL.stickers().length;
            for (let i = 0; i < 4; i++) KL.finish({ main: document.getElementById('game') }, {
              slotKey: 'form.easy', gameId: 'form', stars: 3, earned: true, titleKey: 'end.title', lines: [], onReplay() {}
            });
            KL.saveBest('stars.form.easy', 1);
            KL.saveBest('flips.minni.6', 12, true); KL.saveBest('flips.minni.6', 18, true); KL.saveBest('flips.minni.6', 9, true);
            const outfit = KL.wardrobe()[0];
            KL.wear(outfit); KL.wear(outfit);
            return { animals: KL.stickers().length - before, clothes: KL.wardrobe().length, worn: Object.values(KL.outfit()).includes(outfit),
              stars: KL.getBest('stars.form.easy'), flips: KL.getBest('flips.minni.6'), prizes: KL.prizesWon('form'),
              notice: document.querySelector('.end-card .storage-note')?.textContent === KL.t('footer.temporary') };
          })()`);
          assert(result.animals === 2 && result.clothes === 1 && result.worn && result.stars === 3 && result.flips === 9 && result.prizes === 3 && result.notice, mode + ': earned progress and prize limit survive: ' + JSON.stringify(result));
          if (mode === 'partial') assert(await cdp.eval(`localStorage.getItem('kl.prizes.form') === null && localStorage.getItem('kl.rewards') === null && JSON.parse(localStorage.getItem('kl.stickers')).length === 2`), 'an animal that failed to save does not consume a saved prize');
          await toMenu();
          assert(await cdp.eval(`document.querySelectorAll('#sticker-grid button.sticker').length === KL.stickers().length && document.querySelectorAll('#wardrobe-grid [data-outfit]').length === 1 && document.getElementById('storage-note').getAttribute('data-i18n') === 'footer.temporary'`), mode + ': menu keeps earned animals, clothes and the saving notice');
          await cdp.eval(`document.querySelector('[data-lang="da"]').click()`);
          assert(await cdp.eval(`document.getElementById('storage-note').textContent === KL.t('footer.temporary') && KL.getBest('stars.form.easy') === 3`), mode + ': translating the menu preserves temporary progress');
          if (mode === 'full') await shot('temporary-progress-desktop');
          await cdp.eval(`window.confirm = () => true; document.getElementById('reset-scores').click()`);
          assert(await cdp.eval(`KL.stickers().join() === 'koala' && KL.wardrobe().length === 0 && Object.keys(KL.outfit()).length === 0 && KL.getBest('stars.form.easy') === 0 && KL.getBest('flips.minni.6') === 0 && KL.prizesWon('form') === 0 && document.getElementById('score').textContent === ''`), mode + ': reset clears temporary progress too');
        } finally {
          await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.identifier });
          await reloadApp();
          await cdp.eval(`KL.resetScores(); document.querySelector('[data-lang="is"]').click(); KL.renderMenu()`);
        }
      }
    });

    await test('klukkan: four digital times fit when the grid switches to four columns', async () => {
      try {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 844, deviceScaleFactor: 1, mobile: true });
        await cdp.eval(`(() => {
          const run = KL.runGame;
          KL.runGame = (cfg) => run({ ...cfg, makeQuestions: () => [{ type: 'read', time: { h: 11, m: 30 } }] });
          try { KL.nav('klukkan'); } finally { KL.runGame = run; }
        })()`);
        await pickLevel(1);
        await sleep(400);
        assert(await cdp.eval(`(() => {
          const card = document.querySelector('#game .question-card').getBoundingClientRect();
          const times = [...document.querySelectorAll('.q-stage .answer')];
          return times.length === 4 && times.every((el) => {
            const r = el.getBoundingClientRect();
            return el.textContent.length === 5 && r.left >= card.left && r.right <= card.right && el.scrollWidth <= el.clientWidth + 1;
          });
        })()`), 'all four five-character times are fully visible inside the card');
      } finally {
        await toMenu();
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });

    await test('narrow screens (320/390px): controls, pictures, long words, and game boards fit', async () => {
      try {
        for (const width of [320, 390]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
          const fits = `window.innerWidth === ${width} && document.documentElement.scrollWidth <= ${width} + 1`;
          await waitFor(fits, 'menu fits at ' + width);
          if (width === 390) await shot('menu-mobile');
          await openGame('minni');
          await pickLevel(0);
          await waitFor(`document.querySelectorAll('.mcard').length === 12`, 'board');
          assert(await cdp.eval(fits), 'memory board fits at ' + width);
          assert(await cdp.eval(`document.querySelector('#game-title').getBoundingClientRect().width >= 40`), 'usable title width at ' + width);
          assert(await cdp.eval(`document.querySelector('#score').getBoundingClientRect().right <= window.innerWidth + 1`), 'score stays on screen at ' + width);
          if (width === 390) await shot('minni-mobile');
          await toMenu();
          await openGame('spegill');
          await cdp.eval(`document.querySelector('.level-extra').click()`);
          await waitFor(`document.querySelectorAll('.free-cell').length === 100`, 'drawing sheet');
          assert(await cdp.eval(fits), 'free drawing fits at ' + width);
          assert(await cdp.eval(`(() => { const card = document.querySelector('#game .question-card').getBoundingClientRect(), g = document.querySelector('.free-board').getBoundingClientRect(); return g.left >= card.left && g.right <= card.right && document.querySelector('.free-cell').getBoundingClientRect().width >= 24; })()`), 'drawing sheet inside the card at ' + width);
          if (width === 390) await shot('spegill-free-mobile');
          await toMenu();
          await openGame('mynstur');
          await pickLevel(0);
          await waitFor(`document.querySelectorAll('.pat-slot').length === 6`, 'pattern row');
          assert(await cdp.eval(fits), 'mynstur fits at ' + width);
          await toMenu();
          for (const [lv, name] of [[0, 'compare'], [1, 'ruler'], [2, 'weight']]) {
            await openGame('maelingar');
            await pickLevel(lv);
            await waitFor(`document.querySelectorAll('.q-stage .answer').length === 4`, 'measurement choices');
            await sleep(400); // entrance animation must finish before measuring bounds
            assert(await cdp.eval(fits), 'maelingar ' + name + ' fits at ' + width);
            assert(await cdp.eval(`(() => {
              const card = document.querySelector('#game .question-card').getBoundingClientRect();
              return [...document.querySelectorAll('.q-stage svg')].every((svg) => {
                const r = svg.getBoundingClientRect();
                return r.left >= card.left && r.right <= card.right && r.width > 0 && r.height > 0;
              });
            })()`), 'measurement pictures are not clipped at ' + width);
            if (width === 390) await shot('maelingar-' + name + '-mobile');
            await toMenu();
          }
          for (const lang of ['is', 'da']) for (const lv of [0, 1]) {
            await cdp.eval(`(() => {
              KL_I18N.setLang('${lang}');
              const run = KL.runGame;
              KL.runGame = (cfg) => {
                const make = cfg.makeQuestions;
                cfg.makeQuestions = (mode) => {
                  const qs = make(mode);
                  qs[0].target = 'mariuhaena';
                  qs[0].choices = ['mariuhaena', 'morgaes', 'froskur', 'kottur'];
                  return qs;
                };
                run(cfg);
              };
              try { KL.nav('ordmyndir'); } finally { KL.runGame = run; }
            })()`);
            await pickLevel(lv);
            await sleep(400);
            assert(await cdp.eval(fits), 'ordmyndir ' + lang + '/' + lv + ' fits at ' + width);
            assert(await cdp.eval(`[...document.querySelectorAll('.match-word, .match-text')].every((el) => el.scrollWidth <= el.clientWidth + 1)`), 'long translated words are not clipped');
            if (width === 390 && lang === 'is') await shot('ordmyndir-' + (lv === 0 ? 'pictures' : 'words') + '-mobile');
            await toMenu();
          }
          await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
          await openGame('talnatafla');
          assert(await cdp.eval(fits), 'hundred chart page fits at ' + width);
          assert(await cdp.eval(`document.querySelector('.number-grid').scrollWidth <= document.querySelector('.number-scroll').clientWidth + 1`), 'all 10 columns fit without horizontal scroll at ' + width);
          if (width === 390) await shot('talnatafla-mobile');
          await cdp.eval(`document.querySelector('[data-view="snake"]').click()`);
          await sleep(400);
          assert(await cdp.eval(fits), 'snake page fits at ' + width);
          assert(await cdp.eval(`(() => {
            const scroll = document.querySelector('.snake-scroll');
            const cells = [...document.querySelectorAll('.snake-board .number-cell')];
            return scroll.scrollWidth <= scroll.clientWidth + 1 && cells.every((c) => c.getBoundingClientRect().width >= 44);
          })()`), 'snake fits without horizontal scrolling and has 44px touch targets');
          if (width === 390) await shot('talnaslanga-mobile');
          await toMenu();
          for (const lang of ['is', 'da']) {
            await cdp.eval(`document.querySelector('[data-lang="${lang}"]').click()`);
            for (const [id, lv] of [['tolur', 3], ['tolur', 4], ['spegill', 3], ['sund', 0], ['sund', 1], ['sund', 2]]) {
              await openGame(id);
              await pickLevel(lv);
              // Measure after the question slides in, even on a busy machine.
              await cdp.eval(`Promise.all(document.querySelector('.q-stage').getAnimations().map(a => a.finished)).then(() => true)`);
              assert(await cdp.eval(fits), id + ' workbook fits at ' + width + '/' + lang);
              assert(await cdp.eval(`(() => {
                const card = document.querySelector('#game .question-card').getBoundingClientRect();
                return [...document.querySelectorAll('.workbook, .paint-board, .shape-equation, .work-equation, .sund-board, .sund-price, .sund-check')].every((el) => {
                  const r = el.getBoundingClientRect();
                  return r.left >= card.left && r.right <= card.right && el.scrollWidth <= el.clientWidth + 1;
                });
              })()`), id + ' level ' + lv + ' is not clipped at ' + width + '/' + lang);
              if (width === 390 && lang === 'is') await shot(id + '-workbook-' + lv + '-mobile');
              await toMenu();
            }
            // Also measure the largest reflection and the three-shape equation.
            for (const [id, lv, offset] of [['spegill', 3, 4], ['tolur', 4, 6]]) {
              await cdp.eval(`(() => {
                const run = KL.runGame;
                KL.runGame = (cfg) => { const make = cfg.makeQuestions; cfg.makeQuestions = (level) => { const qs = make(level); return qs.slice(${offset}).concat(qs.slice(0, ${offset})); }; run(cfg); };
                try { KL.nav('${id}'); } finally { KL.runGame = run; }
              })()`);
              await pickLevel(lv);
              await sleep(400);
              assert(await cdp.eval(fits), id + ' largest workbook fits at ' + width);
              assert(await cdp.eval(`[...document.querySelectorAll('.paint-board, .shape-equation')].every((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right < window.innerWidth)`), 'largest exercise is not clipped');
              if (width === 390 && lang === 'is') await shot(id + '-workbook-largest-mobile');
              await toMenu();
            }
          }
          await cdp.eval(`document.querySelector('[data-lang="is"]').click()`);
        }
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      }
    });

    await test('offline: an update preserves drawings and temporary scores, then reloads a saved visit', async () => {
      await waitFor(`navigator.serviceWorker.controller !== null`, 'service worker controls the page', 30000);
      for (const mode of ['drawing', 'temporary', 'saved']) {
        await reloadApp();
        await openGame('spegill');
        if (mode === 'drawing') await cdp.eval(`document.querySelector('.level-extra').click(); document.querySelector('.free-cell').click()`);
        if (mode === 'temporary') await cdp.eval(`Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; KL.saveBest('stars.spegill.easy', 3)`);
        await cdp.eval(`window.__visit = true; navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))`);
        await toMenu();
        if (mode === 'saved') {
          await waitFor(`!window.__visit`, 'update at a safe menu');
          await waitForApp();
        } else {
          assert(await cdp.eval(`!!window.__visit && ${mode === 'drawing' ? 'KL.spegill.drawing().cells.some(Boolean)' : "KL.getBest('stars.spegill.easy') === 3"}`), mode + ' survives an update at the menu');
        }
      }
    });

    await test('offline: app loads from cache, nested stray URL redirects to the app', async () => {
      await waitFor(`navigator.serviceWorker.controller !== null`, 'service worker controls the page', 30000);
      await waitFor(`caches.match('./').then((r) => !!r)`, 'app shell cached');
      await waitFor(`${cachedClips}.then(n => n === ${clipCount})`, 'all recordings cached', 90000);
      offline = true;
      await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0, connectionType: 'none' });
      await reloadApp();
      await openGame('tolur');
      await waitFor(`document.querySelectorAll('.level-btn').length === 5`, 'game opens offline');
      await toMenu();
      await openGame('maelingar');
      await pickLevel(1);
      await waitFor(`document.querySelector('.measure-scene')`, 'measuring game opens offline');
      const clip = await cdp.eval(`fetch('audio/is/maelingar.ruler_q.mp3', { headers: { Range: 'bytes=0-63' } }).then(async (r) => ({ status: r.status, length: (await r.arrayBuffer()).byteLength, type: r.headers.get('Content-Type') }))`);
      assert(clip.status === 206 && clip.length === 64 && clip.type.startsWith('audio/mpeg'), 'new spoken prompt cached with byte-range support: ' + JSON.stringify(clip));
      await cdp.eval(`document.querySelector('.measure-place').click()`);
      assert(await cdp.eval(`!!document.querySelector('.measure-ruler.aligned') && document.querySelectorAll('.answer:not(:disabled)').length === 4`), 'pencil placement works offline');
      await toMenu();
      await cdp.send('Page.navigate', { url: base + '/games/ordmyndir.html' });
      await waitForApp();
      await waitFor(`document.querySelectorAll('.level-btn').length === 2 && location.hash === '#ordmyndir'`, 'word-picture bookmark works offline');
      for (const [lang, lv] of [['is', 0], ['da', 1]]) {
        await cdp.eval(`KL_I18N.setLang('${lang}'); KL.nav('ordmyndir')`);
        await pickLevel(lv);
        assert(await cdp.eval(`document.querySelectorAll('.q-stage .answer').length === 4 && !!document.querySelector('.animal-prompt')`), 'matching game opens offline in ' + lang);
        const audio = await cdp.eval(`fetch('audio/${lang}/ordmyndir.${lv === 0 ? 'picture_q' : 'word_q'}.mp3?replay=1', { headers: { Range: 'bytes=0-63' } }).then(async (r) => ({ status: r.status, length: (await r.arrayBuffer()).byteLength }))`);
        assert(audio.status === 206 && audio.length === 64, 'matching prompt cached in ' + lang);
        const missing = await cdp.eval(`(async () => {
          const lang = '${lang}', ctx = new AudioContext();
          const keys = new Set([...Object.values(KL_I18N.WORD_KEYS[lang]), ...KL_ART.PICTURES.map(KL_ART.nameKey)]);
          try {
            for (const key of keys) {
              const response = await fetch('audio/' + lang + '/' + encodeURIComponent(key) + '.mp3');
              if (!response.ok) return key;
              const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
              if (buffer.duration < 0.1 || !buffer.getChannelData(0).some(x => Math.abs(x) > 0.01)) return key;
            }
          } finally { await ctx.close(); }
          return '';
        })()`);
        assert(!missing, 'missing or silent offline word: ' + lang + '/' + missing);
      }
      for (const lang of ['is', 'da']) {
        await toMenu();
        await cdp.eval(`KL_I18N.setLang('${lang}'); KL.nav('talnatafla'); document.querySelector('[data-view="snake"]').click(); document.querySelector('[data-step="10"]').click()`);
        assert(await cdp.eval(`document.querySelector('.number-value').textContent === '10' && document.querySelectorAll('.snake-board .number-cell').length === 101`), 'snake works offline in ' + lang);
        await toMenu();
        for (const [id, lv, selector] of [['tolur', 3, '.work-equation'], ['tolur', 4, '.shape-equation'], ['spegill', 3, '.paint-target'], ['sund', 2, '.sund-budget']]) {
          await cdp.eval(`KL.nav('${id}')`);
          await pickLevel(lv);
          assert(await cdp.eval(`!!document.querySelector('${selector}')`), id + ' workbook opens offline in ' + lang);
          await toMenu();
        }
        const cached = await cdp.eval(`Promise.all(['num.0', 'tolur.shape_q', 'tolur.plus', 'tolur.equals', 'tolur.unknown', 'spegill.paint_q', 'spegill.paint_hint', 'sund.gate_q', 'sund.hut_q', 'sund.shop_q', 'sund.exact_q'].map(async (key) => {
          const r = await fetch('audio/${lang}/' + key + '.mp3', { headers: { Range: 'bytes=0-63' } });
          return r.status === 206 && (await r.arrayBuffer()).byteLength === 64;
        }))`);
        assert(cached.every(Boolean), 'workbook speech clips cached with byte-range support in ' + lang);
      }
      await cdp.eval(`KL_I18N.setLang('is')`);
      await toMenu();
      await cdp.eval(`window.__beforeFallback = true`);
      await cdp.send('Page.navigate', { url: base + '/nested/no-such-page' });
      await waitFor(`!window.__beforeFallback`, 'new document after offline navigation');
      await waitForApp();
      await waitFor(`window.location.pathname === '/'`, 'offline fallback returned to the app root');
      offline = false;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1, connectionType: 'wifi' });
    });

    await test('offline: the installed worker lets online visitors open the audio review page', async () => {
      await waitFor(`navigator.serviceWorker.controller !== null`, 'service worker controls the page', 30000);
      await cdp.send('Page.navigate', { url: base + '/tools/listen.html' });
      await waitFor(`location.pathname === '/tools/listen.html' && document.querySelector('#groups .row')`, 'audio review page with clips', 5000);
      for (const lang of ['is', 'da']) {
        assert(await cdp.eval(`(() => {
          document.querySelector('.bar [data-lang="${lang}"]').click();
          const keys = [...document.querySelectorAll('#groups section:first-child .row')].map(r => r.dataset.key);
          const all = [...document.querySelectorAll('#groups .row')].map(r => r.dataset.key);
          return keys.length === KL_I18N.WORDS['${lang}'].length && new Set(all).size === all.length &&
            all.length === Object.keys(KL_I18N.audioVocab('${lang}')).length;
        })()`), lang + ': word review includes every listening target and lists each clip once');
      }
    });

    await test('no page errors across the whole run', async () => {
      assert(pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
    });
  } catch (e) {
    failed++;
    console.error('  ✗ smoke run aborted: ' + e.message);
  } finally {
    clearTimeout(killer);
    try { chrome.kill('SIGTERM'); } catch (e) { /* already gone */ }
    setTimeout(() => { try { chrome.kill('SIGKILL'); } catch (e) { /* already gone */ } }, 3000).unref();
    srv.close();
    // Chrome may still be writing its profile after SIGTERM: retry, and never fail the run over it
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { /* temp dir, left behind */ }
    if (cdp) { try { cdp.ws.close(); } catch (e) { /* ignore */ } }
  }
  console.log(`\n${passed} passed, ${failed} failed; screenshots: ${shots}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });

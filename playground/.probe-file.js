'use strict';
// Reproduces the user's issue: open the game from file:// like a local page.
const path = require('path');
const { spawn } = require('child_process');
const CHROME = '/Applications/Chromium.app/Contents/MacOS/Chromium';
const CDP_PORT = 9249;
const FILE_URL = 'file://' + path.join(__dirname, 'games', 'flamingo-run', 'index.html');

async function main() {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + path.join(__dirname, '.chrome-file-probe'),
    'about:blank',
  ], { stdio: 'ignore' });
  let ws;
  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try { const res = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list'); targets = await res.json(); if (targets.length) break; } catch (_) {}
    }
    ws = await new Promise((resolve, reject) => {
      const s = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
      s.onopen = () => resolve(s); s.onerror = reject;
    });
    let msgId = 0; const pending = new Map(); const exceptions = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params.exceptionDetails.text + ' ' + ((msg.params.exceptionDetails.exception || {}).description || ''));
      }
    };
    const send = (m, p) => new Promise((resolve) => { const id = ++msgId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method: m, params: p || {} })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Page.navigate', { url: FILE_URL });
    await new Promise((r) => setTimeout(r, 1500));
    console.log('--- file:// probe ---');
    console.log('hook present:', await evaluate('!!(window.__flamingoRun && window.__flamingoRun.state)'));
    console.log('overlay text:', await evaluate('document.getElementById("overlay-text").textContent'));
    console.log('localStorage readable:', await evaluate('(() => { try { localStorage.getItem("x"); return "yes"; } catch (e) { return "THROWS: " + e.name + " " + e.message; } })()'));
    console.log('exceptions:', exceptions.length ? exceptions.join(' | ') : '(none)');
  } finally {
    if (ws) ws.close();
    chrome.kill();
    try { require('fs').rmSync(path.join(__dirname, '.chrome-file-probe'), { recursive: true, force: true }); } catch (_) {}
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
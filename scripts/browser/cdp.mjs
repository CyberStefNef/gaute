// Minimal Chrome DevTools Protocol driver for browser regression checks.
// It launches a local Chrome for Testing (or $GAUTE_CHROME) without adding a
// browser automation dependency and exposes the few page operations tests use.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export function findChrome() {
  const configured = process.env.GAUTE_CHROME || process.env.CHROME_PATH;
  if (configured) return configured;
  const cache = path.join(homedir(), '.cache/ms-playwright');
  if (existsSync(cache)) {
    const builds = readdirSync(cache)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const build of builds) {
      const binary = path.join(cache, build, 'chrome-linux64/chrome');
      if (existsSync(binary)) return binary;
    }
  }
  for (const binary of ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'])
    if (existsSync(binary)) return binary;
  return undefined;
}

export async function launchBrowser({ width = 390, height = 844 } = {}) {
  const binary = findChrome();
  if (!binary) throw Error('Chrome is unavailable. Set GAUTE_CHROME to a Chrome binary.');
  const profile = mkdtempSync(path.join(tmpdir(), 'gaute-cdp-'));
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      // Software WebGL: without a GPU, headless Chrome refuses MapLibre's context.
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let attempt = 0; !existsSync(portFile); attempt++) {
    if (attempt > 200) throw Error('Chrome did not start');
    await delay(50);
  }
  let port = '';
  while (!port) {
    port = readFileSync(portFile, 'utf8').split('\n')[0];
    if (!port) await delay(20);
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    } else for (const listener of listeners) listener(message);
  };
  const send = (method, params = {}, timeout = 30000) =>
    new Promise((resolve, reject) => {
      const messageId = ++id;
      const timer = setTimeout(() => {
        pending.delete(messageId);
        reject(Error(`${method} timed out after ${timeout}ms`));
      }, timeout);
      pending.set(messageId, {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      });
      socket.send(JSON.stringify({ id: messageId, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
  const evaluate = async (expression, timeout = 30000) => {
    const result = await send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      timeout,
    );
    if (result.exceptionDetails)
      throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  return {
    send,
    evaluate,
    on: (listener) => listeners.add(listener),
    async goto(url) {
      const loaded = new Promise((resolve) => {
        const listener = (message) => {
          if (message.method === 'Page.loadEventFired') {
            listeners.delete(listener);
            resolve();
          }
        };
        listeners.add(listener);
      });
      await send('Page.navigate', { url });
      await loaded;
    },
    /** Poll a page expression until it returns a truthy value. */
    async waitFor(expression, { timeout = 60000, interval = 100 } = {}) {
      const started = Date.now();
      for (;;) {
        const value = await evaluate(expression, timeout).catch(() => undefined);
        if (value) return value;
        if (Date.now() - started > timeout) throw Error(`Timed out waiting for ${expression}`);
        await delay(interval);
      }
    },
    async close() {
      socket.close();
      child.kill('SIGKILL');
      await delay(100);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

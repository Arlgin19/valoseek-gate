'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');

const root = path.join(__dirname, '..');
const headers = { Origin: 'https://demo.example', 'User-Agent': 'landing-regression-test' };
// A solved round submitted only to the isolated local test server.
const solved = {
  shape: 'star', slots: ['star', 'cross', 'circle'],
  target: { x: 360, y: 77 }, position: { x: 360, y: 77 }, duration: 1200,
  path: [[62, 196], [110, 150], [160, 170], [220, 100], [280, 110], [360, 77]]
};

for (const proxy of [false, true]) {
  test(`landing after verification (${proxy ? 'proxy' : 'standalone'})`, async t => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', GATE_SECRET: 'local-test-only',
        UPSTREAM_ORIGIN: proxy ? '127.0.0.1' : '', PUBLIC_HOST: 'demo.example' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    t.after(async () => {
      if (child.exitCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server did not start')), 10000);
      let output = '';
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
      child.stdout.on('data', data => {
        output += data;
        const match = /gate on (\d+)/.exec(output);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    const base = `http://127.0.0.1:${port}`;

    for (const suffix of ['', '?t=invalid']) {
      const denied = await fetch(base + '/landing.html' + suffix, { headers });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('access-control-allow-origin'), '*');
      assert.equal(await denied.text(), 'forbidden');
    }

    const verified = await fetch(base + '/api/verify', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(solved)
    });
    const result = await verified.json();
    assert.equal(result.ok, true);
    assert.equal(result.landing, undefined);
    const url = base + '/landing.html?t=' + encodeURIComponent(result.token);
    const landing = await fetch(url, { headers });
    assert.equal(landing.status, 200);
    assert.equal(landing.headers.get('access-control-allow-origin'), '*');
    assert.match(landing.headers.get('content-type'), /text\/html/);
    assert.equal(landing.headers.get('cache-control'), 'no-store');
    const html = await landing.text();
    assert.match(html, /<title>T1 × TenZ — Skin Roulette<\/title>/);
    assert.doesNotMatch(html, /<title>Checking<\/title>/);

    const changedClient = await fetch(url, { headers: { ...headers, 'User-Agent': 'another-client' } });
    assert.equal(changedClient.status, 403);

    // A fresh solve delivers HTML in the verified response, before another
    // browsing context can send a request with a different IP or User-Agent.
    const withLanding = await fetch(base + '/api/verify', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...solved, includeLanding: true })
    });
    const delivered = await withLanding.json();
    assert.equal(delivered.ok, true);
    assert.equal(delivered.landing, html);
    assert.equal(withLanding.headers.get('cache-control'), 'no-store');

    const invalidRound = await fetch(base + '/api/verify', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeLanding: true })
    });
    const rejected = await invalidRound.json();
    assert.equal(rejected.ok, false);
    assert.equal(rejected.landing, undefined);
  });
}

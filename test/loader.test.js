'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'g.js'), 'utf8');
const origin = 'https://gate.example';
const html = '<main>Demo landing</main>';

function createLoader({ storedToken = null, fetchImpl } = {}) {
  const listeners = [];
  const frames = [];
  const requests = [];
  const storage = new Map(storedToken ? [['vl_gate', storedToken]] : []);
  const makeElement = tag => ({
    tag, style: {}, attributes: [], children: [], innerHTML: '', isConnected: true,
    contentWindow: tag === 'iframe' ? {} : undefined,
    appendChild(child) { this.children.push(child); if (child.tag === 'iframe') frames.push(child); },
    setAttribute() {}, querySelectorAll() { return []; }
  });
  const body = makeElement('body');
  const document = {
    body, head: makeElement('head'), documentElement: makeElement('html'), title: 'Checking',
    currentScript: { src: origin + '/g.js', getAttribute() { return null; } },
    createElement: makeElement,
    getElementById(id) { return body.children.find(child => child.id === id) || null; }
  };
  const window = { addEventListener(type, listener) { if (type === 'message') listeners.push(listener); } };
  window.parent = window;
  vm.runInNewContext(source, {
    window, document, URL, Promise,
    location: { hostname: 'demo.example' },
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    DOMParser: class {
      parseFromString(value) {
        return { body: { innerHTML: value, attributes: [] }, head: { innerHTML: '' },
          querySelector: () => ({ textContent: 'Demo' }) };
      }
    },
    fetch: async url => {
      requests.push(url);
      if (fetchImpl) return fetchImpl(url);
      throw new Error('Unexpected network request');
    }
  });
  return { document, frames, requests, storage,
    message(data, overrides = {}) {
      const event = { origin, source: frames.at(-1)?.contentWindow, data, ...overrides };
      for (const listener of listeners) listener(event);
    }
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('fresh verification mounts delivered HTML without a second token request', async () => {
  const loader = createLoader();
  loader.message({ type: 'vg-ok', token: Date.now() + '.signed', landing: html });
  await flush();
  assert.equal(loader.document.body.innerHTML, html);
  assert.equal(loader.document.title, 'Demo');
  assert.deepEqual(loader.requests, []);
});

test('verification messages from unrelated origins or frames are ignored', async () => {
  const loader = createLoader();
  const data = { type: 'vg-ok', token: Date.now() + '.signed', landing: html };
  loader.message(data, { origin: 'https://unrelated.example' });
  loader.message(data, { source: {} });
  loader.frames[0].isConnected = false;
  loader.message(data);
  await flush();
  assert.equal(loader.document.body.innerHTML, '');
  assert.equal(loader.storage.size, 0);
  assert.deepEqual(loader.requests, []);
});

test('403 for a stored token clears it and presents a fresh puzzle', async () => {
  const loader = createLoader({
    storedToken: Date.now() + '.signed',
    fetchImpl: url => url.includes('/check?')
      ? { json: async () => ({ ok: true }) }
      : { ok: false, status: 403, headers: { get: () => 'text/plain' } }
  });
  await flush();
  assert.equal(loader.storage.size, 0);
  assert.equal(loader.frames.length, 1);
  loader.message({ type: 'vg-ok', token: Date.now() + '.new', landing: html });
  await flush();
  assert.equal(loader.document.body.innerHTML, html);
  assert.equal(loader.requests.length, 2);
});

import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const syncHandler = require('../api/sync.js');

const KEY = 'test-key';
const STATE = { channels: [{ id: 'UC1', title: 'A' }], videos: { UC1: [{ id: 'v1' }] }, saved: [] };

function setEnv() {
  process.env.SYNC_GITHUB_TOKEN = 'ghp_test';
  process.env.SYNC_REPO = 'someone/ytk-sync';
  process.env.SYNC_KEY = KEY;
}
function clearEnv() {
  delete process.env.SYNC_GITHUB_TOKEN;
  delete process.env.SYNC_REPO;
  delete process.env.SYNC_KEY;
}
test.after(clearEnv);

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: '',
    writeHead(code, headers) { this.status = code; this.headers = headers; },
    end(chunk) { this.body = chunk; }
  };
}

function makeGithub(initial = null) {
  const store = { doc: initial, sha: initial ? 'sha-1' : null, n: 1, calls: [] };
  const fetchImpl = async (url, opts = {}) => {
    store.calls.push({ url, opts });
    if (url.includes('debug.json')) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'GET') {
      if (!store.doc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ content: Buffer.from(store.doc).toString('base64'), sha: store.sha }) };
    }
    if (method === 'PUT') {
      const body = JSON.parse(opts.body);
      if (store.doc && body.sha !== store.sha) return { ok: false, status: 409, json: async () => ({}) };
      store.doc = Buffer.from(body.content, 'base64').toString('utf8');
      store.n += 1;
      store.sha = 'sha-' + store.n;
      return { ok: true, status: 200, json: async () => ({ content: { sha: store.sha } }) };
    }
    return { ok: false, status: 405, json: async () => ({}) };
  };
  return { store, fetchImpl };
}

async function runSync(req, fetchImpl) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl || (() => { throw new Error('unexpected fetch'); });
  const res = mockRes();
  try {
    await syncHandler(req, res);
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const keyed = (method, body) => ({ method, headers: { 'x-sync-key': KEY }, body });

test('api/sync returns 503 when env is missing', async () => {
  clearEnv();
  const r = await runSync(keyed('GET'));
  assert.equal(r.status, 503);
  assert.equal(r.json.error, 'SYNC_NOT_CONFIGURED');
});

test('api/sync rejects missing or wrong sync key with 401', async () => {
  setEnv();
  try {
    const r1 = await runSync({ method: 'GET', headers: {} });
    assert.equal(r1.status, 401);
    assert.equal(r1.json.error, 'UNAUTHORIZED');
    const r2 = await runSync({ method: 'GET', headers: { 'x-sync-key': 'nope' } });
    assert.equal(r2.status, 401);
  } finally { clearEnv(); }
});

test('api/sync GET returns rev 0 and null state when the file does not exist', async () => {
  setEnv();
  try {
    const gh = makeGithub(null);
    const r = await runSync(keyed('GET'), gh.fetchImpl);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { rev: 0, state: null });
    assert.match(gh.store.calls[0].url, /api\.github\.com\/repos\/someone\/ytk-sync\/contents\/state\.json$/);
    assert.equal(gh.store.calls[0].opts.headers.Authorization, 'Bearer ghp_test');
    assert.equal(r.headers['Cache-Control'], 'no-store');
  } finally { clearEnv(); }
});

test('api/sync PUT writes state, bumps rev and stores rev+state in the file', async () => {
  setEnv();
  try {
    const gh = makeGithub(null);
    const r1 = await runSync(keyed('PUT', { rev: 0, state: STATE }), gh.fetchImpl);
    assert.equal(r1.status, 200);
    assert.deepEqual(r1.json, { rev: 1 });
    const saved = JSON.parse(gh.store.doc);
    assert.equal(saved.rev, 1);
    assert.deepEqual(saved.state, STATE);
    const put = gh.store.calls.find((c) => c.opts.method === 'PUT');
    const payload = JSON.parse(put.opts.body);
    assert.equal(payload.message, 'sync: rev 1');
    assert.equal(payload.sha, undefined);
    assert.deepEqual(JSON.parse(Buffer.from(payload.content, 'base64').toString('utf8')).state, STATE);

    const r2 = await runSync(keyed('GET'), gh.fetchImpl);
    assert.equal(r2.json.rev, 1);
    assert.deepEqual(r2.json.state, STATE);
  } finally { clearEnv(); }
});

test('api/sync PUT with stale rev returns 409 with the remote state', async () => {
  setEnv();
  try {
    const remote = { rev: 2, updatedAt: '2026-12-22T00:00:00.000Z', state: STATE };
    const gh = makeGithub(JSON.stringify(remote));
    const r = await runSync(keyed('PUT', { rev: 1, state: { channels: [], videos: {}, saved: [] } }), gh.fetchImpl);
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'CONFLICT');
    assert.equal(r.json.rev, 2);
    assert.deepEqual(r.json.state, STATE);
    assert.equal(gh.store.calls.filter((c) => c.opts.method === 'PUT' && c.url.includes('state.json')).length, 0);
  } finally { clearEnv(); }
});

test('api/sync PUT maps a GitHub sha conflict to 409 with the fresh remote state', async () => {
  setEnv();
  try {
    let reads = 0;
    const fetchImpl = async (url, opts = {}) => {
      if ((opts.method || 'GET') === 'GET') {
        reads += 1;
        const rev = reads === 1 ? 1 : 3;
        const doc = { rev, state: { channels: [{ id: 'UC' + rev }], videos: {}, saved: [] } };
        return { ok: true, status: 200, json: async () => ({ content: Buffer.from(JSON.stringify(doc)).toString('base64'), sha: 'sha-' + rev }) };
      }
      return { ok: false, status: 409, json: async () => ({}) };
    };
    const r = await runSync(keyed('PUT', { rev: 1, state: STATE }), fetchImpl);
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'CONFLICT');
    assert.equal(r.json.rev, 3);
    assert.equal(r.json.state.channels[0].id, 'UC3');
  } finally { clearEnv(); }
});

test('api/sync validates body, size and methods', async () => {
  setEnv();
  try {
    const gh = makeGithub(null);
    const r1 = await runSync(keyed('PUT', { rev: -1, state: STATE }), gh.fetchImpl);
    assert.equal(r1.status, 400);
    assert.equal(r1.json.error, 'BAD_BODY');

    const r2 = await runSync(keyed('PUT', { rev: 0, state: { channels: 'nope' } }), gh.fetchImpl);
    assert.equal(r2.status, 400);

    const huge = { channels: [{ id: 'UC1', title: 'x'.repeat(950000) }], videos: {}, saved: [] };
    const r3 = await runSync(keyed('PUT', { rev: 0, state: huge }), gh.fetchImpl);
    assert.equal(r3.status, 413);
    assert.equal(r3.json.error, 'TOO_LARGE');

    const r4 = await runSync(keyed('POST', { rev: 0, state: STATE }), gh.fetchImpl);
    assert.equal(r4.status, 405);
    assert.equal(r4.json.error, 'METHOD_NOT_ALLOWED');
    assert.equal(gh.store.calls.filter((c) => c.url.includes('state.json')).length, 0);
  } finally { clearEnv(); }
});

import test from 'node:test';
import assert from 'node:assert';
import zlib from 'node:zlib';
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

function makeGithub(initial = null, options = {}) {
  const store = {
    doc: initial ? Buffer.from(initial, 'utf8') : null,
    sha: initial ? 'sha-1' : null,
    n: 1,
    calls: []
  };
  const fetchImpl = async (url, opts = {}) => {
    store.calls.push({ url, opts });
    if (url.includes('/git/blobs/')) {
      if (!store.doc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, arrayBuffer: async () => store.doc.buffer.slice(store.doc.byteOffset, store.doc.byteOffset + store.doc.byteLength) };
    }
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'GET') {
      if (!store.doc) return { ok: false, status: 404, json: async () => ({}) };
      const content = options.omitContent ? '' : store.doc.toString('base64');
      return { ok: true, status: 200, json: async () => ({ content, sha: store.sha }) };
    }
    if (method === 'PUT') {
      const body = JSON.parse(opts.body);
      if (store.doc && body.sha !== store.sha) return { ok: false, status: 409, json: async () => ({}) };
      store.doc = Buffer.from(body.content, 'base64');
      store.n += 1;
      store.sha = 'sha-' + store.n;
      return { ok: true, status: 200, json: async () => ({ content: { sha: store.sha } }) };
    }
    return { ok: false, status: 405, json: async () => ({}) };
  };
  return { store, fetchImpl };
}

function docJson(buffer) {
  return JSON.parse(zlib.gunzipSync(buffer).toString('utf8'));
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
    const saved = docJson(gh.store.doc);
    assert.equal(saved.rev, 1);
    assert.deepEqual(saved.state, STATE);
    const put = gh.store.calls.find((c) => c.opts.method === 'PUT');
    const payload = JSON.parse(put.opts.body);
    assert.equal(payload.message, 'sync: rev 1');
    assert.equal(payload.sha, undefined);
    const stored = Buffer.from(payload.content, 'base64');
    assert.deepEqual(docJson(stored).state, STATE);
    assert.ok(stored.length < JSON.stringify(STATE).length + 200, 'stored doc should be gzip-compressed');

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

    const huge = { channels: [{ id: 'UC1', title: 'x'.repeat(3 * 1024 * 1024 + 100) }], videos: {}, saved: [] };
    const r3 = await runSync(keyed('PUT', { rev: 0, state: huge }), gh.fetchImpl);
    assert.equal(r3.status, 413);
    assert.equal(r3.json.error, 'TOO_LARGE');

    const r4 = await runSync(keyed('POST', { rev: 0, state: STATE }), gh.fetchImpl);
    assert.equal(r4.status, 405);
    assert.equal(r4.json.error, 'METHOD_NOT_ALLOWED');
    assert.equal(gh.store.calls.filter((c) => c.url.includes('state.json')).length, 0);
  } finally { clearEnv(); }
});

test('api/sync accepts states over the old 900KB cap and stores them gzipped', async () => {
  setEnv();
  try {
    const channels = [];
    const videos = {};
    for (let c = 0; c < 16; c++) {
      const id = 'UC' + String(c).padStart(22, '0');
      channels.push({ id, title: 'არხი ' + c, addedAt: '2026-12-01T00:00:00.000Z' });
      videos[id] = Array.from({ length: 60 }, (_, i) => ({
        id: 'v' + c + '_' + i,
        title: 'ვიდეოს სათაური '.repeat(45) + i,
        published: '2026-12-10T00:00:00.000Z',
        views: 12345,
        thumb: 'https://i.ytimg.com/vi/v' + c + '_' + i + '/mqdefault.jpg',
        duration: 319,
        short: false
      }));
    }
    const saved = Array.from({ length: 400 }, (_, i) => ({
      channelId: channels[0].id, channelTitle: 'არხი 0', videoId: 's' + i,
      title: 'შენახული ვიდეო '.repeat(55) + i, published: '2026-12-10T00:00:00.000Z',
      views: 5, thumb: 'https://i.ytimg.com/vi/s' + i + '/mqdefault.jpg',
      duration: 46, short: false, savedAt: '2026-12-20T00:00:00.000Z'
    }));
    const big = { channels, videos, saved };
    const size = JSON.stringify(big).length;
    assert.ok(size > 900 * 1024, 'test state must exceed the old 900KB limit, got ' + size);
    assert.ok(size < 3 * 1024 * 1024, 'test state must stay under the new 3MB limit, got ' + size);

    const gh = makeGithub(null);
    const r = await runSync(keyed('PUT', { rev: 0, state: big }), gh.fetchImpl);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { rev: 1 });
    assert.ok(gh.store.doc.length < 700 * 1024, 'gzipped doc should be far below 1MB, got ' + gh.store.doc.length);
    const back = await runSync(keyed('GET'), gh.fetchImpl);
    assert.equal(back.status, 200);
    assert.equal(back.json.rev, 1);
    assert.equal(back.json.state.channels.length, 16);
    assert.equal(back.json.state.saved.length, 400);
  } finally { clearEnv(); }
});

test('api/sync falls back to the git blob API when the contents response omits content', async () => {
  setEnv();
  try {
    const gh = makeGithub(JSON.stringify({ rev: 4, updatedAt: '2026-12-22T00:00:00.000Z', state: STATE }), { omitContent: true });
    const r = await runSync(keyed('GET'), gh.fetchImpl);
    assert.equal(r.status, 200);
    assert.equal(r.json.rev, 4);
    assert.deepEqual(r.json.state, STATE);
    assert.ok(gh.store.calls.some((c) => c.url.includes('/git/blobs/sha-1')));
    assert.equal(gh.store.calls.find((c) => c.url.includes('/git/blobs/')).opts.headers.Accept, 'application/vnd.github.raw');
  } finally { clearEnv(); }
});

test('api/sync accepts a compact state without the videos cache', async () => {
  setEnv();
  try {
    const gh = makeGithub(null);
    const compact = {
      channels: [{ id: 'UC1', title: 'A', seenIds: ['v1'] }],
      saved: [{ videoId: 'v1' }],
      deletedChannels: { UC2: '2026-12-20T00:00:00.000Z' },
      deletedSaved: { v2: '2026-12-21T00:00:00.000Z' }
    };
    const r = await runSync(keyed('PUT', { rev: 0, state: compact }), gh.fetchImpl);
    assert.equal(r.status, 200);
    const back = await runSync(keyed('GET'), gh.fetchImpl);
    assert.deepEqual(back.json.state, compact);
    assert.equal(gh.store.calls.some((c) => c.url.includes('debug.json')), false);
  } finally { clearEnv(); }
});

test('api/sync returns 413 for oversized UTF-8 stream and does not write debug.json on 401', async () => {
  setEnv();
  try {
    const gh = makeGithub(null);
    const r401 = await runSync({ method: 'GET', headers: { 'x-sync-key': 'wrong' } }, gh.fetchImpl);
    assert.equal(r401.status, 401);
    assert.equal(gh.store.calls.length, 0);

    // Georgian chars are 3 UTF-8 bytes each, so ~1.2M chars exceed 3MB UTF-8 limit.
    const georgian = { channels: [{ id: 'UC1', title: 'ა'.repeat(1_200_000) }], saved: [] };
    const rUtf8 = await runSync(keyed('PUT', { rev: 0, state: georgian }), gh.fetchImpl);
    assert.equal(rUtf8.status, 413);
    assert.equal(rUtf8.json.error, 'TOO_LARGE');

    const streamBody = JSON.stringify({ rev: 0, state: georgian });
    const streamReq = {
      method: 'PUT',
      headers: { 'x-sync-key': KEY },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(streamBody, 'utf8');
      }
    };
    const rStream = await runSync(streamReq, gh.fetchImpl);
    assert.equal(rStream.status, 413);
    assert.equal(rStream.json.error, 'TOO_LARGE');

    const badTombstones = await runSync(keyed('PUT', { rev: 0, state: { channels: [], saved: [], deletedChannels: [] } }), gh.fetchImpl);
    assert.equal(badTombstones.status, 400);
    assert.equal(badTombstones.json.error, 'BAD_BODY');
  } finally { clearEnv(); }
});

test('api/sync trims whitespace from env vars', async () => {
  process.env.SYNC_GITHUB_TOKEN = '  ghp_trim  \n';
  process.env.SYNC_REPO = ' someone/repo\n';
  process.env.SYNC_KEY = ` ${KEY}\n`;
  try {
    const gh = makeGithub(null);
    const r = await runSync(keyed('GET'), gh.fetchImpl);
    assert.equal(r.status, 200);
    assert.match(gh.store.calls[0].url, /someone\/repo\/contents\/state\.json$/);
    assert.equal(gh.store.calls[0].opts.headers.Authorization, 'Bearer ghp_trim');
  } finally { clearEnv(); }
});

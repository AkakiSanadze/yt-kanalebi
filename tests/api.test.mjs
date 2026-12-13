import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const handler = require('../api/feed.js');
const XML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'feed.xml'), 'utf8');

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: '',
    writeHead(code, headers) {
      this.status = code;
      this.headers = headers;
    },
    end(chunk) {
      this.body = chunk;
    }
  };
}

async function runHandler(req, fetchImpl) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  const res = mockRes();
  try {
    await handler(req, res);
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('api/feed rejects non-GET with 405', async () => {
  const r = await runHandler({ method: 'POST', url: '/?url=@foo' }, () => { throw new Error('unexpected'); });
  assert.equal(r.status, 405);
  assert.equal(r.json.error, 'METHOD_NOT_ALLOWED');
});

test('api/feed rejects invalid or oversized url with 400', async () => {
  const r1 = await runHandler({ method: 'GET', url: '/?url=' }, () => { throw new Error('unexpected'); });
  assert.equal(r1.status, 400);
  assert.equal(r1.json.error, 'EMPTY');

  const longUrl = 'https://youtube.com/@' + 'a'.repeat(520);
  const r2 = await runHandler({ method: 'GET', url: '/?url=' + encodeURIComponent(longUrl) }, () => { throw new Error('unexpected'); });
  assert.equal(r2.status, 400);
  assert.equal(r2.json.error, 'BAD_URL');
});

test('api/feed returns 404 when handle page is 404 or missing channelId', async () => {
  const r1 = await runHandler({ method: 'GET', url: '/?url=@missing' }, async () => ({ ok: false, status: 404 }));
  assert.equal(r1.status, 404);
  assert.equal(r1.json.error, 'CHANNEL_NOT_FOUND');

  const r2 = await runHandler({ method: 'GET', url: '/?url=@noid' }, async () => ({
    ok: true,
    status: 200,
    text: async () => '<html><body>no channel id</body></html>'
  }));
  assert.equal(r2.status, 404);
  assert.equal(r2.json.error, 'CHANNEL_NOT_FOUND');
});

test('api/feed returns 502 FEED_INVALID when upstream returns HTML instead of Atom XML', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async () => ({
    ok: true,
    status: 200,
    text: async () => '<!doctype html><html>consent</html>'
  }));
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'FEED_INVALID');
});

test('api/feed returns 504 on timeout/abort', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    throw err;
  });
  assert.equal(r.status, 504);
  assert.equal(r.json.error, 'UPSTREAM_TIMEOUT');
});

test('api/feed resolves handle and returns parsed feed with cache headers and no wildcard CORS', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const calls = [];
  const r = await runHandler({ method: 'GET', url: '/?url=@GoogleDevelopers' }, async (url) => {
    calls.push(url);
    if (calls.length === 1) {
      return { ok: true, status: 200, text: async () => `<link rel="canonical" href="https://www.youtube.com/channel/${id}">` };
    }
    return { ok: true, status: 200, text: async () => XML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers['Access-Control-Allow-Origin'], undefined);
  assert.match(r.headers['Cache-Control'], /s-maxage=600/);
  assert.equal(r.json.channel.id, id);
  assert.equal(r.json.channel.title, 'Test & Channel');
  assert.equal(r.json.items.length, 2);
  assert.equal(r.json.source, 'rss');
});

test('api/feed falls back to channel HTML when RSS is down (503) and returns 200', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel.html'), 'utf8');
  const calls = [];
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    calls.push(url);
    if (calls.length === 1) return { ok: false, status: 503, text: async () => 'server error' };
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'html');
  assert.equal(r.json.channel.id, id);
  assert.equal(r.json.channel.title, 'Test & HTML Channel');
  assert.equal(r.json.items.length, 3);
  assert.match(calls[1], /\/videos$/);
});

test('api/feed falls back to channel HTML when RSS returns an HTML error page', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel.html'), 'utf8');
  const calls = [];
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    calls.push(url);
    if (calls.length === 1) return { ok: true, status: 200, text: async () => '<!doctype html><html>consent</html>' };
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'html');
  assert.equal(r.json.items.length, 3);
});

test('api/feed returns 502 FEED_FAILED when RSS fails and fallback page is unreachable', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async () => ({ ok: false, status: 503 }));
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'FEED_FAILED');
  assert.equal(r.json.status, 503);
});

test('api/feed falls back to channel HTML when RSS times out', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel.html'), 'utf8');
  let n = 0;
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async () => {
    n++;
    if (n === 1) {
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'html');
  assert.equal(r.json.items.length, 3);
});

test('api/feed returns 504 when both RSS and HTML fallback time out', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    throw err;
  });
  assert.equal(r.status, 504);
  assert.equal(r.json.error, 'UPSTREAM_TIMEOUT');
});

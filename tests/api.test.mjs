import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const handler = require('../api/feed.js');
const batchHandler = require('../api/feeds.js');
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
  const r = await runHandler({ method: 'GET', url: '/?url=@GoogleDevelopers' }, async (url) => {
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => XML };
    if (url.endsWith('/videos')) return { ok: false, status: 503 };
    return { ok: true, status: 200, text: async () => `<link rel="canonical" href="https://www.youtube.com/channel/${id}">` };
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
    if (url.includes('/feeds/videos.xml')) return { ok: false, status: 503, text: async () => 'server error' };
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'html');
  assert.equal(r.json.channel.id, id);
  assert.equal(r.json.channel.title, 'Test & HTML Channel');
  assert.equal(r.json.items.length, 3);
  assert.ok(calls.some((u) => u.endsWith('/videos')));
});

test('api/feed falls back to channel HTML when RSS returns an HTML error page', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel.html'), 'utf8');
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => '<!doctype html><html>consent</html>' };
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
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    if (url.includes('/feeds/videos.xml')) {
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

async function runBatch(req, fetchImpl) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  const res = mockRes();
  try {
    await batchHandler(req, res);
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('api/feeds rejects non-GET and malformed or oversized id lists', async () => {
  const r1 = await runBatch({ method: 'POST', url: '/?ids=UC_x5XG1OV2P6uZZ5FSM9Ttw' }, () => { throw new Error('unexpected'); });
  assert.equal(r1.status, 405);
  assert.equal(r1.json.error, 'METHOD_NOT_ALLOWED');

  for (const q of ['', 'ids=', 'ids=@handle', 'ids=' + Array.from({ length: 11 }, (_, i) => 'UC' + String(i).padStart(22, '0')).join(',')]) {
    const r = await runBatch({ method: 'GET', url: '/?' + q }, () => { throw new Error('unexpected'); });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'BAD_IDS');
  }
});

test('api/feeds returns per-channel results and short cache when one channel fails', async () => {
  const good = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const bad = 'UC' + 'b'.repeat(22);
  const r = await runBatch({ method: 'GET', url: `/?ids=${good},${bad}` }, async (url) => {
    if (url.includes(good)) return { ok: true, status: 200, text: async () => XML };
    return { ok: false, status: 503, text: async () => '' };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.results[good].ok, true);
  assert.equal(r.json.results[good].items.length, 2);
  assert.equal(r.json.results[good].source, 'rss');
  assert.equal(r.json.results[bad].ok, false);
  assert.equal(r.json.results[bad].error, 'FEED_FAILED');
  assert.match(r.headers['Cache-Control'], /s-maxage=60\b/);
});

test('api/feeds dedupes ids and uses the long cache when every channel succeeds', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const calls = [];
  const r = await runBatch({ method: 'GET', url: `/?ids=${id},${id}` }, async (url) => {
    calls.push(url);
    return { ok: true, status: 200, text: async () => XML };
  });
  assert.equal(r.status, 200);
  assert.equal(calls.filter((u) => u.includes('/feeds/videos.xml')).length, 1);
  assert.deepEqual(Object.keys(r.json.results), [id]);
  assert.equal(r.json.results[id].ok, true);
  assert.match(r.headers['Cache-Control'], /s-maxage=600/);
});

test('api/feed enriches RSS items with durations from the channel videos page', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel-meta.html'), 'utf8');
  const calls = [];
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    calls.push(url);
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => XML };
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'rss');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /\/videos$/);
  assert.equal(r.json.items.length, 2);
  const byId = new Map(r.json.items.map((it) => [it.id, it]));
  assert.equal(byId.get('aaabbbcccdd').duration, 319);
  assert.equal(byId.get('aaabbbcccdd').short, false);
  assert.equal(byId.get('eeefffggghh').duration, 46);
  assert.equal(byId.get('eeefffggghh').short, true);
});

test('api/feeds uses shorter cache when any channel falls back to HTML', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const HTML = fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'channel.html'), 'utf8');
  const r = await runBatch({ method: 'GET', url: `/?ids=${id}` }, async (url) => {
    if (url.includes('/feeds/videos.xml')) return { ok: false, status: 503 };
    return { ok: true, status: 200, text: async () => HTML };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.results[id].ok, true);
  assert.equal(r.json.results[id].source, 'html');
  assert.match(r.headers['Cache-Control'], /s-maxage=300\b/);
});

test('api/feed keeps RSS items when the videos page is unusable', async () => {
  const id = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
  const r = await runHandler({ method: 'GET', url: `/?url=${id}` }, async (url) => {
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => XML };
    return { ok: false, status: 503 };
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, 'rss');
  assert.equal(r.json.items.length, 2);
  assert.equal(r.json.items[0].duration, undefined);
});

'use strict';

const { config, sameKey, readDoc, writeDoc, MAX_SERIALIZED } = require('../lib/sync-store.js');

const TOO_LARGE = Symbol('TOO_LARGE');

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_SERIALIZED + 4096) return TOO_LARGE;
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  const chunks = [];
  let bytes = 0;
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > MAX_SERIALIZED + 4096) return TOO_LARGE;
      chunks.push(buf);
    }
  } catch (_) {
    return null;
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function validState(state) {
  if (!isPlainObject(state)) return false;
  const videosOk = state.videos === undefined || isPlainObject(state.videos);
  const delChOk = state.deletedChannels === undefined || isPlainObject(state.deletedChannels);
  const delSavedOk = state.deletedSaved === undefined || isPlainObject(state.deletedSaved);
  return Array.isArray(state.channels) && Array.isArray(state.saved) && videosOk && delChOk && delSavedOk;
}

module.exports = async function (req, res) {
  const reqHeaders = req.headers || {};
  const send = (code, obj) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(obj));
  };

  const cfg = config();
  if (!cfg) return send(503, { error: 'SYNC_NOT_CONFIGURED' });
  if (!sameKey(reqHeaders['x-sync-key'], cfg.key)) return send(401, { error: 'UNAUTHORIZED' });

  if (req.method === 'GET') {
    try {
      const doc = await readDoc(cfg);
      return send(200, { rev: doc.rev, state: doc.state });
    } catch (_) {
      return send(502, { error: 'SYNC_UPSTREAM_ERROR', detail: 'READ' });
    }
  }
  if (req.method !== 'PUT') return send(405, { error: 'METHOD_NOT_ALLOWED' });

  const body = await readJson(req);
  if (body === TOO_LARGE) return send(413, { error: 'TOO_LARGE' });
  if (!body || !Number.isInteger(body.rev) || body.rev < 0 || !validState(body.state)) {
    return send(400, { error: 'BAD_BODY' });
  }
  if (Buffer.byteLength(JSON.stringify(body.state), 'utf8') > MAX_SERIALIZED) {
    return send(413, { error: 'TOO_LARGE' });
  }

  try {
    const doc = await readDoc(cfg);
    if (doc.rev !== body.rev) return send(409, { error: 'CONFLICT', rev: doc.rev, state: doc.state });
    const result = await writeDoc(cfg, body.rev + 1, body.state, doc.sha);
    if (result.conflict) {
      const fresh = await readDoc(cfg);
      return send(409, { error: 'CONFLICT', rev: fresh.rev, state: fresh.state });
    }
    return send(200, { rev: body.rev + 1 });
  } catch (e) {
    const detail = String((e && e.message) || e || '').slice(0, 60);
    console.error('sync upstream error:', detail);
    return send(502, { error: 'SYNC_UPSTREAM_ERROR', detail });
  }
};

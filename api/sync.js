'use strict';

const { config, sameKey, readDoc, writeDoc, logDebug, MAX_SERIALIZED } = require('../lib/sync-store.js');

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  let raw = '';
  try {
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > MAX_SERIALIZED + 4096) return null;
    }
  } catch (_) {
    return null;
  }
  try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
}

function validState(state) {
  const videosOk = state && state.videos === undefined
    || (!!state && !!state.videos && typeof state.videos === 'object' && !Array.isArray(state.videos));
  return !!state && typeof state === 'object' && !Array.isArray(state)
    && Array.isArray(state.channels) && Array.isArray(state.saved) && videosOk;
}

module.exports = async function (req, res) {
  let cfgForLog = null;
  const reqHeaders = req.headers || {};
  const send = async (code, obj) => {
    if (cfgForLog && code !== 200 && code !== 405) {
      const bytes = Number(reqHeaders['content-length'] || 0) || undefined;
      await logDebug(cfgForLog, { method: req.method, status: code, error: obj && obj.error, detail: obj && obj.detail, bytes, ua: String(reqHeaders['user-agent'] || '').slice(0, 80) });
    }
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(obj));
  };

  const cfg = config();
  if (!cfg) return send(503, { error: 'SYNC_NOT_CONFIGURED' });
  cfgForLog = cfg;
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
  if (!body || !Number.isInteger(body.rev) || body.rev < 0 || !validState(body.state)) {
    return send(400, { error: 'BAD_BODY' });
  }
  if (JSON.stringify(body.state).length > MAX_SERIALIZED) return send(413, { error: 'TOO_LARGE' });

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

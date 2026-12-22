'use strict';

const crypto = require('node:crypto');

const API = 'https://api.github.com';
const FILE_PATH = 'state.json';
const MAX_SERIALIZED = 900 * 1024;

function config() {
  const token = process.env.SYNC_GITHUB_TOKEN || '';
  const repo = process.env.SYNC_REPO || '';
  const key = process.env.SYNC_KEY || '';
  if (!token || !repo || !key) return null;
  return { token, repo, key };
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'yt-kanalebi-sync',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

function sameKey(a, b) {
  const x = crypto.createHash('sha256').update(String(a || '')).digest();
  const y = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(x, y);
}

async function readDoc(cfg) {
  const res = await fetch(`${API}/repos/${cfg.repo}/contents/${FILE_PATH}`, {
    headers: headers(cfg.token),
    signal: AbortSignal.timeout(8000)
  });
  if (res.status === 404) return { rev: 0, state: null, sha: null };
  if (!res.ok) throw new Error(`GITHUB_READ_${res.status}`);
  const data = await res.json();
  let json = null;
  try {
    json = JSON.parse(Buffer.from(String(data.content || ''), 'base64').toString('utf8'));
  } catch (_) {
    json = null;
  }
  const rev = json && Number.isInteger(json.rev) && json.rev >= 0 ? json.rev : 0;
  const state = json && json.state && typeof json.state === 'object' ? json.state : null;
  return { rev, state, sha: data.sha || null };
}

async function writeDoc(cfg, rev, state, sha) {
  const body = JSON.stringify({ rev, updatedAt: new Date().toISOString(), state });
  const payload = { message: `sync: rev ${rev}`, content: Buffer.from(body, 'utf8').toString('base64') };
  if (sha) payload.sha = sha;
  const res = await fetch(`${API}/repos/${cfg.repo}/contents/${FILE_PATH}`, {
    method: 'PUT',
    headers: { ...headers(cfg.token), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000)
  });
  if (res.status === 409 || res.status === 422) return { conflict: true };
  if (!res.ok) throw new Error(`GITHUB_WRITE_${res.status}`);
  return { conflict: false };
}

const DEBUG_PATH = 'debug.json';
const DEBUG_CAP = 20;

// დიაგნოსტიკა: წარუმატებელი /api/sync მოთხოვნები ინახება პირადი რეპოს debug.json-ში
// (ბოლო 20 ჩანაწერი). best-effort — შეცდომას ჩუმად ვთმობთ.
async function logDebug(cfg, entry) {
  try {
    const getRes = await fetch(`${API}/repos/${cfg.repo}/contents/${DEBUG_PATH}`, {
      headers: headers(cfg.token),
      signal: AbortSignal.timeout(4000)
    });
    let sha = null;
    let entries = [];
    if (getRes.ok) {
      const data = await getRes.json();
      sha = data.sha || null;
      try { entries = JSON.parse(Buffer.from(String(data.content || ''), 'base64').toString('utf8')); } catch (_) { entries = []; }
      if (!Array.isArray(entries)) entries = [];
    }
    entries.push({ at: new Date().toISOString(), ...entry });
    const payload = { message: 'sync debug', content: Buffer.from(JSON.stringify(entries.slice(-DEBUG_CAP)), 'utf8').toString('base64') };
    if (sha) payload.sha = sha;
    await fetch(`${API}/repos/${cfg.repo}/contents/${DEBUG_PATH}`, {
      method: 'PUT',
      headers: { ...headers(cfg.token), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000)
    });
  } catch (_) { /* best effort */ }
}

module.exports = { config, sameKey, readDoc, writeDoc, logDebug, MAX_SERIALIZED };

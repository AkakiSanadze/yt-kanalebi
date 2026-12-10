import test from 'node:test';
import assert from 'node:assert';

globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

const S = await import('../js/store.js');
const fresh = () => S.load();

test('duplicate channel is not added', () => {
  const s = fresh();
  assert.ok(S.addChannel(s, { id: 'UC1', title: 'a' }));
  assert.equal(S.addChannel(s, { id: 'UC1' }), false);
  assert.equal(s.channels.length, 1);
});

test('channel cap is 25', () => {
  const s = fresh();
  for (let i = 0; i < 30; i++) S.addChannel(s, { id: 'UC' + i });
  assert.equal(s.channels.length, 25);
});

test('addVideos sorts newest first and caps at 60', () => {
  const s = fresh();
  const items = Array.from({ length: 80 }, (_, i) => ({
    id: 'v' + i,
    published: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T00:00:00+00:00`
  }));
  S.addVideos(s, 'UC1', items);
  assert.equal(s.videos.UC1.length, 60);
  assert.equal(s.videos.UC1[0].id, 'v27');
});

test('channel titles are trimmed', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', title: '  ტვინის გასაღები   ' });
  assert.equal(s.channels[0].title, 'ტვინის გასაღები');
  S.renameChannel(s, 'UC1', '  სხვა  ');
  assert.equal(s.channels[0].title, 'სხვა');
});

test('markSeen only moves forward', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.markSeen(s, 'UC1', '2026-12-10T00:00:00+00:00');
  S.markSeen(s, 'UC1', '2026-12-01T00:00:00+00:00');
  assert.equal(s.channels[0].lastSeenAt, '2026-12-10T00:00:00+00:00');
});

test('unread counts only videos newer than lastSeenAt', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [
    { id: 'a', published: '2026-12-01T00:00:00+00:00' },
    { id: 'b', published: '2026-12-09T00:00:00+00:00' }
  ]);
  S.markSeen(s, 'UC1', '2026-12-05T00:00:00+00:00');
  assert.equal(S.unread(s), 1);
});

test('removeChannel drops videos and resets filter', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [{ id: 'a', published: '2026-12-01T00:00:00+00:00' }]);
  s.settings.channel = 'UC1';
  S.removeChannel(s, 'UC1');
  assert.equal(s.channels.length, 0);
  assert.equal(s.videos.UC1, undefined);
  assert.equal(s.settings.channel, 'all');
});

test('load survives corrupted storage', () => {
  localStorage.setItem('ytk.v1', '{not json');
  const s = S.load();
  assert.deepEqual(s.channels, []);
  localStorage.removeItem('ytk.v1');
});

import test from 'node:test';
import assert from 'node:assert';

globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

const S = await import('../js/store.js');
const H = await import('../js/helpers.js');

test('relTime formats seconds, hours, days without 60m or 24h overflow', () => {
  const now = new Date('2026-12-11T12:00:00Z').getTime();
  assert.equal(H.relTime('2026-12-11T11:59:30Z', now), 'ახლახანს');
  assert.equal(H.relTime('2026-12-11T11:00:01Z', now), '59 წთ');
  assert.equal(H.relTime('2026-12-10T12:01:00Z', now), '23 სთ');
  assert.equal(H.relTime('2026-12-09T12:00:00Z', now), '2 დღე');
  assert.equal(H.relTime('bad', now), '');
});

test('createDebouncer coalesces calls and flushes immediately on now()', async () => {
  const calls = [];
  const debounced = H.createDebouncer(() => calls.push('save'), 20);
  debounced.soon();
  debounced.soon();
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(calls.length, 1);
  debounced.soon();
  debounced.now();
  assert.equal(calls.length, 2);
  debounced.soon();
  debounced.cancel();
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(calls.length, 2);
});

test('chunk splits ids into fixed-size request batches', () => {
  assert.equal(H.chunk([], 10).length, 0);
  assert.deepEqual(H.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(H.chunk(Array.from({ length: 100 }, (_, i) => i), 10).length, 10);
  assert.deepEqual(H.chunk([1, 2], 0), [[1], [2]]);
});

test('pageRows caps the render window and reports what remains', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ video: { id: 'v' + i } }));
  const first = H.pageRows(rows, 40);
  assert.equal(first.rows.length, 40);
  assert.equal(first.total, 120);
  assert.equal(first.hasMore, true);
  const tail = H.pageRows(rows, 120);
  assert.equal(tail.rows.length, 120);
  assert.equal(tail.hasMore, false);
  assert.deepEqual(H.pageRows(null, 40), { rows: [], total: 0, hasMore: false });
});

test('filterRows matches video title and channel title when channel=all', () => {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'TechTalk' });
  S.addChannel(s, { id: 'UC2', title: 'Cooking' });
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'Intro to JS', published: '2026-12-10T00:00:00Z' }]);
  S.addVideos(s, 'UC2', [{ id: 'v2', title: 'Khachapuri', published: '2026-12-11T00:00:00Z' }]);

  s.settings.q = 'techtalk';
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v1']);

  s.settings.q = 'khacha';
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v2']);
});

test('filterRows saved view filters by saved list, channel, query and onlyNew', () => {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'Tech' });
  S.addChannel(s, { id: 'UC2', title: 'Music' });
  S.addVideos(s, 'UC1', [
    { id: 'v1', title: 'JS', published: '2026-12-10T00:00:00Z', duration: 125, short: true },
    { id: 'v2', title: 'CSS', published: '2026-12-09T00:00:00Z' }
  ]);
  S.addVideos(s, 'UC2', [{ id: 'v3', title: 'Song', published: '2026-12-08T00:00:00Z', duration: 42 }]);
  const ch1 = s.channels[0];
  const ch2 = s.channels[1];
  S.toggleSaved(s, ch1, s.videos.UC1[0], '2026-12-12T00:00:00Z');
  S.toggleSaved(s, ch2, s.videos.UC2[0], '2026-12-13T00:00:00Z');
  s.settings.view = 'saved';
  const savedRows = H.filterRows(s);
  assert.deepEqual(savedRows.map((r) => r.video.id), ['v3', 'v1']);
  assert.equal(savedRows[0].video.duration, 42);
  assert.equal(savedRows[0].video.short, false);
  assert.equal(savedRows[1].video.duration, 125);
  assert.equal(savedRows[1].video.short, true);

  s.settings.q = 'js';
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v1']);
  s.settings.q = 'music';
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v3']);
  s.settings.q = '';
  s.settings.channel = 'UC1';
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v1']);

  s.settings.channel = 'all';
  S.markSeen(s, 'UC1', new Date().toISOString());
  s.settings.onlyNew = true;
  assert.deepEqual(H.filterRows(s).map((r) => r.video.id), ['v3']);
});

test('snapshotSeenState and restoreSeenState cleanly undo markChannelSeen', () => {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'A' });
  S.addVideos(s, 'UC1', [
    { id: 'v1', published: '2026-12-01T00:00:00Z' },
    { id: 'v2', published: '2026-12-05T00:00:00Z' }
  ]);
  S.toggleSeen(s, 'UC1', 'v2');
  assert.equal(S.unread(s), 1);

  const snap = H.snapshotSeenState(s, ['UC1']);
  S.markChannelSeen(s, 'UC1', '2026-12-10T00:00:00Z');
  assert.equal(S.unread(s), 0);

  H.restoreSeenState(s, snap);
  assert.equal(S.unread(s), 1);
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[0]), false);
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[1]), true);
});

test('timeoutSignal uses AbortSignal.timeout when the browser has it', () => {
  const sig = H.timeoutSignal(5000);
  assert.ok(sig instanceof AbortSignal);
  assert.equal(sig.aborted, false);
});

test('timeoutSignal falls back to AbortController when AbortSignal.timeout is missing', async () => {
  const original = AbortSignal.timeout;
  try {
    AbortSignal.timeout = undefined;
    const sig = H.timeoutSignal(30);
    assert.ok(sig instanceof AbortSignal);
    assert.equal(sig.aborted, false);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(sig.aborted, true);
    assert.equal(sig.reason && sig.reason.name, 'TimeoutError');
  } finally {
    AbortSignal.timeout = original;
  }
});

test('formatDuration formats m:ss and h:mm:ss and hides unknown', () => {
  assert.equal(H.formatDuration(46), '0:46');
  assert.equal(H.formatDuration(90), '1:30');
  assert.equal(H.formatDuration(319), '5:19');
  assert.equal(H.formatDuration(3599), '59:59');
  assert.equal(H.formatDuration(3600), '1:00:00');
  assert.equal(H.formatDuration(3723), '1:02:03');
  assert.equal(H.formatDuration('319'), '5:19');
  assert.equal(H.formatDuration(0), '');
  assert.equal(H.formatDuration(-5), '');
  assert.equal(H.formatDuration(undefined), '');
  assert.equal(H.formatDuration('abc'), '');
});

test('sortChannelsByUnreadCount orders channels by unread count descending, then newest unread', () => {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'One' });
  S.addChannel(s, { id: 'UC2', title: 'Five' });
  S.addChannel(s, { id: 'UC3', title: 'Zero' });
  S.addChannel(s, { id: 'UC4', title: 'Three' });
  S.addChannel(s, { id: 'UC5', title: 'Five Older' });
  const make = (prefix, n, baseDay) => Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    published: `2026-12-${String(baseDay + i).padStart(2, '0')}T00:00:00Z`
  }));
  S.addVideos(s, 'UC1', make('a', 1, 10));
  S.addVideos(s, 'UC2', make('b', 5, 10));
  S.addVideos(s, 'UC3', make('c', 2, 1));
  S.addVideos(s, 'UC4', make('d', 3, 10));
  S.addVideos(s, 'UC5', make('e', 5, 2));
  S.markChannelSeen(s, 'UC3', '2026-12-05T00:00:00Z');

  const sorted = H.sortChannelsByUnreadCount(s, s.channels);
  // UC2 and UC5 both have 5 unread — UC2's newest unread (Dec 14) beats UC5's (Dec 6).
  assert.deepEqual(sorted.map((c) => c.id), ['UC2', 'UC5', 'UC4', 'UC1', 'UC3']);
  assert.deepEqual(s.channels.map((c) => c.id), ['UC1', 'UC2', 'UC3', 'UC4', 'UC5']);
});

test('sortChannelsUnreadFirst floats unread channels by newest unread video and preserves seen order', () => {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'Seen Old' });
  S.addChannel(s, { id: 'UC2', title: 'Unread Older' });
  S.addChannel(s, { id: 'UC3', title: 'Seen Newer' });
  S.addChannel(s, { id: 'UC4', title: 'Unread Newest' });
  S.addVideos(s, 'UC1', [{ id: 'a1', published: '2026-12-15T00:00:00Z' }]);
  S.markChannelSeen(s, 'UC1', '2026-12-16T00:00:00Z');
  S.addVideos(s, 'UC2', [
    { id: 'b1', published: '2026-12-10T00:00:00Z' },
    { id: 'b2', published: '2026-12-20T00:00:00Z' }
  ]);
  // Mark b2 seen so UC2's newest *unread* video is b1 (Dec 10), not b2 (Dec 20).
  S.toggleSeen(s, 'UC2', 'b2');
  S.addVideos(s, 'UC3', [{ id: 'c1', published: '2026-12-18T00:00:00Z' }]);
  S.markChannelSeen(s, 'UC3', '2026-12-19T00:00:00Z');
  S.addVideos(s, 'UC4', [{ id: 'd1', published: '2026-12-12T00:00:00Z' }]);

  const sorted = H.sortChannelsUnreadFirst(s, s.channels);
  assert.deepEqual(sorted.map((c) => c.id), ['UC4', 'UC2', 'UC1', 'UC3']);
  // Original array is not mutated.
  assert.deepEqual(s.channels.map((c) => c.id), ['UC1', 'UC2', 'UC3', 'UC4']);
});

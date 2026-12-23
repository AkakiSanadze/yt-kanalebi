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

test('no channel cap', () => {
  const s = fresh();
  for (let i = 0; i < 40; i++) S.addChannel(s, { id: 'UC' + i });
  assert.equal(s.channels.length, 40);
});

test('addVideos sorts newest first and caps at 20', () => {
  const s = fresh();
  const items = Array.from({ length: 80 }, (_, i) => ({
    id: 'v' + i,
    published: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T00:00:00+00:00`
  }));
  S.addVideos(s, 'UC1', items);
  assert.equal(s.videos.UC1.length, 20);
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
  assert.equal(s.channels[0].lastSeenAt, '2026-12-10T00:00:00.000Z');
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

test('detachChannel drops videos, records tombstone and resets filter', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', addedAt: '2026-12-01T00:00:00Z' });
  S.addVideos(s, 'UC1', [{ id: 'a', published: '2026-12-01T00:00:00+00:00' }]);
  s.settings.channel = 'UC1';
  S.detachChannel(s, 'UC1', '2026-12-10T00:00:00Z');
  assert.equal(s.channels.length, 0);
  assert.equal(s.videos.UC1, undefined);
  assert.equal(s.settings.channel, 'all');
  assert.equal(s.deletedChannels.UC1, '2026-12-10T00:00:00.000Z');
});

test('detachChannel returns snapshot and restoreChannel restores order, videos and selection', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', title: 'A' });
  S.addChannel(s, { id: 'UC2', title: 'B' });
  S.addChannel(s, { id: 'UC3', title: 'C' });
  S.addVideos(s, 'UC2', [{ id: 'v1', published: '2026-12-01T00:00:00+00:00' }]);
  s.settings.channel = 'UC2';
  const snap = S.detachChannel(s, 'UC2');
  assert.equal(s.channels.length, 2);
  assert.deepEqual(s.channels.map((c) => c.id), ['UC1', 'UC3']);
  assert.equal(s.videos.UC2, undefined);
  assert.equal(s.settings.channel, 'all');
  assert.equal(snap.index, 1);
  assert.equal(snap.wasSelected, true);
  assert.ok(S.restoreChannel(s, snap));
  assert.deepEqual(s.channels.map((c) => c.id), ['UC1', 'UC2', 'UC3']);
  assert.equal(s.videos.UC2[0].id, 'v1');
  assert.equal(s.settings.channel, 'UC2');
});

test('restoreChannel refuses duplicate id and detachChannel rejects unknown ids', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  const snap = S.detachChannel(s, 'UC1');
  assert.equal(S.detachChannel(s, 'missing'), null);
  S.addChannel(s, { id: 'UC1' });
  assert.equal(S.restoreChannel(s, snap), false);
  assert.equal(s.channels.length, 1);
});

test('toggleSaved snapshots a video, enforces SAVED_CAP and tracks tombstones', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', title: 'Tech' });
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'One', published: '2026-12-01T00:00:00Z', views: 5 }]);
  const ch = s.channels[0];
  const video = s.videos.UC1[0];
  assert.equal(S.isSaved(s, 'v1'), false);
  assert.equal(S.toggleSaved(s, ch, video, '2026-12-12T00:00:00Z'), true);
  assert.equal(S.isSaved(s, 'v1'), true);
  assert.equal(s.saved.length, 1);
  assert.equal(s.saved[0].channelTitle, 'Tech');
  assert.equal(s.saved[0].savedAt, '2026-12-12T00:00:00.000Z');
  assert.equal(S.toggleSaved(s, ch, video, '2026-12-13T00:00:00Z'), false);
  assert.equal(s.saved.length, 0);
  assert.equal(s.deletedSaved.v1, '2026-12-13T00:00:00.000Z');

  // Re-saving clears the tombstone and bumps savedAt strictly past deletion.
  assert.equal(S.toggleSaved(s, ch, video, '2026-12-13T00:00:00Z'), true);
  assert.equal(s.deletedSaved.v1, undefined);
  assert.ok(s.saved[0].savedAt > '2026-12-13T00:00:00.000Z');

  // Cap at 500 items immediately in memory.
  for (let i = 0; i < 510; i++) {
    S.toggleSaved(s, ch, { id: 'cap' + i, title: 'T', published: '2026-12-01T00:00:00Z' }, '2026-12-14T00:00:00Z');
  }
  assert.equal(s.saved.length, 500);
});

test('load normalizes saved snapshots and saved view', () => {
  localStorage.setItem('ytk.v1', JSON.stringify({
    v: 1,
    channels: [{ id: 'UC1', title: 'Tech', group: '  ტექნოლოგია ' }],
    videos: {},
    settings: { view: 'saved' },
    saved: [
      { channelId: 'UC1', channelTitle: 'Tech', videoId: 'v1', title: 'One', published: '2026-12-01T00:00:00Z', views: '7', thumb: 'http://evil/x' },
      { videoId: 'v1' },
      {}
    ]
  }));
  const s = S.load();
  assert.equal(s.settings.view, 'saved');
  assert.equal(s.channels[0].group, 'ტექნოლოგია');
  assert.equal(s.saved.length, 1);
  assert.equal(s.saved[0].views, 7);
  assert.ok(s.saved[0].thumb.includes('ytimg.com'));
});

test('channel groups normalize, assign and list unique sorted names', () => {
  localStorage.removeItem('ytk.v1');
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'A', group: '  ტექნოლოგია   და  კოდი ' });
  S.addChannel(s, { id: 'UC2', title: 'B', group: 'ახალი ამბები' });
  S.addChannel(s, { id: 'UC3', title: 'C' });
  S.addChannel(s, { id: 'UC4', title: 'D', group: 'ტექნოლოგია და კოდი' });
  assert.equal(s.channels[0].group, 'ტექნოლოგია და კოდი');
  const expected = ['ახალი ამბები', 'ტექნოლოგია და კოდი'].sort((a, b) => a.localeCompare(b, 'ka'));
  assert.deepEqual(S.channelGroups(s), expected);
  assert.equal(S.setChannelGroup(s, 'UC3', ' მუსიკა '), true);
  assert.equal(s.channels[2].group, 'მუსიკა');
  S.setChannelGroup(s, 'UC3', 'x'.repeat(60));
  assert.equal(s.channels[2].group.length, 40);
  assert.equal(S.setChannelGroup(s, 'missing', 'x'), false);
});

test('load normalizes channel fields', () => {
  localStorage.setItem('ytk.v1', JSON.stringify({ v: 1, channels: [{ id: 'UC1' }], videos: {}, settings: {} }));
  const s = S.load();
  assert.equal(s.channels[0].title, 'UC1');
  assert.equal(s.channels[0].url, 'https://www.youtube.com/channel/UC1');
  assert.equal(s.channels[0].lastSeenAt, null);
  localStorage.removeItem('ytk.v1');
});

test('importState drops junk, prunes orphan videos, and normalizes videos', () => {
  const s = S.importState({
    channels: [null, { id: 'UC1', title: '  A  ' }, { title: 'no id' }],
    videos: {
      UC1: [{ id: 'v1', title: 't', published: '2026-12-01T00:00:00+00:00', views: '12' }, {}],
      ORPHAN: [{ id: 'v9', title: 'x', published: '2026-12-01T00:00:00+00:00' }]
    },
    settings: { channel: 'UC1' }
  }, { onlyNew: true });
  assert.equal(s.channels.length, 1);
  assert.equal(s.channels[0].title, 'A');
  assert.equal(s.channels[0].url, 'https://www.youtube.com/channel/UC1');
  assert.equal(s.videos.ORPHAN, undefined);
  assert.equal(s.videos.UC1.length, 1);
  assert.equal(s.videos.UC1[0].views, 12);
  assert.equal(s.settings.channel, 'UC1');
  assert.equal(s.settings.onlyNew, true);
});

test('published timestamps normalize to ISO Z', () => {
  const s = fresh();
  S.addVideos(s, 'UC1', [{ id: 'a', published: '2026-12-01T12:00:00+00:00' }]);
  assert.equal(s.videos.UC1[0].published, '2026-12-01T12:00:00.000Z');
});

test('save reports failure instead of throwing', () => {
  const real = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('quota'); };
  assert.equal(S.save(S.load()), false);
  localStorage.setItem = real;
  assert.equal(S.save(S.load()), true);
});

test('load survives corrupted storage', () => {
  localStorage.setItem('ytk.v1', '{not json');
  const s = S.load();
  assert.deepEqual(s.channels, []);
  localStorage.removeItem('ytk.v1');
});

test('toggleSeen toggles a single video without affecting older videos', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [
    { id: 'v1', published: '2026-12-01T00:00:00Z' },
    { id: 'v2', published: '2026-12-05T00:00:00Z' }
  ]);
  assert.equal(S.unread(s), 2);
  assert.ok(S.toggleSeen(s, 'UC1', 'v2'));
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[0]), false);
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[1]), true);
  assert.equal(S.unread(s), 1);
  // Toggle back to unseen
  assert.ok(S.toggleSeen(s, 'UC1', 'v2'));
  assert.equal(S.unread(s), 2);
});

test('toggleSeen can unmark a video older than lastSeenAt and markChannelSeen resets overrides', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [
    { id: 'v1', published: '2026-12-01T00:00:00Z' },
    { id: 'v2', published: '2026-12-05T00:00:00Z' }
  ]);
  S.markChannelSeen(s, 'UC1', '2026-12-10T00:00:00Z');
  assert.equal(S.unread(s), 0);
  assert.ok(S.toggleSeen(s, 'UC1', 'v1'));
  assert.equal(S.unread(s, 'UC1'), 1);
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[1]), true);
  S.markChannelSeen(s, 'UC1', '2026-12-11T00:00:00Z');
  assert.equal(S.unread(s), 0);
  assert.deepEqual(s.channels[0].seenIds, []);
  assert.deepEqual(s.channels[0].unseenIds, []);
});

test('importState sanitizes untrusted channel urls, thumbs, and invalid published dates', () => {
  const s = S.importState({
    channels: [{ id: 'UC1', url: 'https://evil.example/steal', title: 'X' }],
    videos: {
      UC1: [
        { id: 'v1', title: 'bad thumb', published: '2026-12-01T00:00:00Z', thumb: 'https://evil.example/px.png' },
        { id: 'v2', title: 'bad date', published: 'not-a-date' }
      ]
    }
  });
  assert.equal(s.channels[0].url, 'https://www.youtube.com/channel/UC1');
  assert.equal(s.videos.UC1[0].thumb, 'https://i.ytimg.com/vi/v1/mqdefault.jpg');
  assert.equal(s.videos.UC1[1].published, '');
  assert.equal(S.isNew(s.channels[0], s.videos.UC1[1]), false);
});

test('lastSeenAt and markSeen normalize timestamps to ISO Z and reject invalid dates', () => {
  const s = S.importState({
    channels: [
      { id: 'UC1', lastSeenAt: '2026-12-10T14:00:00+04:00' },
      { id: 'UC2', lastSeenAt: 'not-a-date' }
    ]
  });
  assert.equal(s.channels[0].lastSeenAt, '2026-12-10T10:00:00.000Z');
  assert.equal(s.channels[1].lastSeenAt, null);

  S.markSeen(s, 'UC1', '2026-12-10T15:00:00+04:00');
  assert.equal(s.channels[0].lastSeenAt, '2026-12-10T11:00:00.000Z');

  S.markSeen(s, 'UC1', 'garbage');
  assert.equal(s.channels[0].lastSeenAt, '2026-12-10T11:00:00.000Z');
});

test('addVideos with approximate source preserves existing published timestamp', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'Old title', published: '2026-12-08T09:15:00.000Z', views: 100 }]);
  // HTML fallback returns a drifting relative-derived timestamp, but fresher views/title
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'New title', published: '2026-12-09T12:34:56.000Z', views: 500 }], { approximateDates: true });
  assert.equal(s.videos.UC1[0].published, '2026-12-08T09:15:00.000Z');
  assert.equal(s.videos.UC1[0].title, 'New title');
  assert.equal(s.videos.UC1[0].views, 500);
});

test('clear removes persisted state from localStorage', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  assert.equal(S.save(s), true);
  S.clear();
  assert.equal(localStorage.getItem('ytk.v1'), null);
});

test('importState normalizes duration and short on videos and saved', () => {
  const s = S.importState({
    channels: [{ id: 'UC1' }],
    videos: {
      UC1: [
        { id: 'v1', title: 'a', published: '2026-12-01T00:00:00Z', duration: '319', short: 1 },
        { id: 'v2', title: 'b', published: '2026-12-02T00:00:00Z', duration: 'abc', short: 0 },
        { id: 'v3', title: 'c', published: '2026-12-03T00:00:00Z', duration: -5 }
      ]
    },
    saved: [{ videoId: 'v1', title: 'a', duration: 46.9, short: true }]
  });
  const byId = new Map(s.videos.UC1.map((v) => [v.id, v]));
  assert.equal(byId.get('v1').duration, 319);
  assert.equal(byId.get('v1').short, true);
  assert.equal(byId.get('v2').duration, 0);
  assert.equal(byId.get('v2').short, false);
  assert.equal(byId.get('v3').duration, 0);
  assert.equal(s.saved[0].duration, 46);
  assert.equal(s.saved[0].short, true);
});

test('addVideos keeps known duration and short when incoming items lack them', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1' });
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'a', published: '2026-12-02T00:00:00Z', duration: 319, short: true }]);
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'a2', published: '2026-12-02T00:00:00Z', duration: 0, short: false }]);
  assert.equal(s.videos.UC1[0].duration, 319);
  assert.equal(s.videos.UC1[0].short, true);
  assert.equal(s.videos.UC1[0].title, 'a2');
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'a2', published: '2026-12-02T00:00:00Z', duration: 400 }]);
  assert.equal(s.videos.UC1[0].duration, 400);
});

test('toggleSaved snapshots duration and short', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', title: 'Tech' });
  S.addVideos(s, 'UC1', [{ id: 'v1', title: 'One', published: '2026-12-01T00:00:00Z', duration: 46, short: true }]);
  S.toggleSaved(s, s.channels[0], s.videos.UC1[0], '2026-12-12T00:00:00Z');
  assert.equal(s.saved[0].duration, 46);
  assert.equal(s.saved[0].short, true);
});

test('setChannelGroup records groupAt and rejects unknown channels', () => {
  const s = fresh();
  S.addChannel(s, { id: 'UC1', title: 'A' });
  S.setChannelGroup(s, 'UC1', 'ტექნო', '2026-12-10T00:00:00Z');
  assert.equal(s.channels[0].groupAt, '2026-12-10T00:00:00.000Z');
  assert.equal(S.setChannelGroup(s, 'missing', 'x'), false);
});

test('settings.layout normalizes to grid or list', () => {
  assert.equal(S.load().settings.layout, 'grid');
  assert.equal(S.importState({ channels: [], settings: { layout: 'list' } }).settings.layout, 'list');
  assert.equal(S.importState({ channels: [], settings: { layout: 'weird' } }).settings.layout, 'grid');
});

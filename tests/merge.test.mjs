import test from 'node:test';
import assert from 'node:assert';

globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

const S = await import('../js/store.js');

const slim = (s) => ({
  channels: s.channels,
  videos: s.videos,
  saved: s.saved,
  deletedChannels: s.deletedChannels,
  deletedSaved: s.deletedSaved
});

function makeA() {
  const s = S.load();
  S.addChannel(s, { id: 'UC1', title: 'Alpha', addedAt: '2026-12-01T00:00:00Z' });
  S.addChannel(s, { id: 'UC2', title: 'Beta', addedAt: '2026-12-02T00:00:00Z' });
  S.setChannelGroup(s, 'UC1', 'ტექნო', '2026-12-10T00:00:00Z');
  S.addVideos(s, 'UC1', [
    { id: 'v1', title: 'One', published: '2026-12-05T00:00:00Z', views: 10 },
    { id: 'v2', title: 'Two', published: '2026-12-04T00:00:00Z' }
  ]);
  S.markSeen(s, 'UC1', '2026-12-06T00:00:00Z');
  S.toggleSaved(s, s.channels[0], s.videos.UC1.find((v) => v.id === 'v1'), '2026-12-11T00:00:00Z');
  return s;
}

function makeB() {
  const s = S.load();
  S.addChannel(s, { id: 'UC2', title: 'Beta', addedAt: '2026-12-02T00:00:00Z' });
  S.addChannel(s, { id: 'UC3', title: 'Gamma', addedAt: '2026-12-03T00:00:00Z' });
  S.addChannel(s, { id: 'UC1', title: 'Alpha', addedAt: '2026-12-01T00:00:00Z' });
  S.setChannelGroup(s, 'UC1', 'კოდი', '2026-12-12T00:00:00Z');
  S.addVideos(s, 'UC1', [
    { id: 'v1', title: 'One', published: '2026-12-05T00:00:00Z', views: 50, duration: 319, short: true },
    { id: 'v3', title: 'Three', published: '2026-12-03T00:00:00Z' }
  ]);
  S.markSeen(s, 'UC1', '2026-12-09T00:00:00Z');
  S.toggleSaved(s, s.channels.find((c) => c.id === 'UC1'), s.videos.UC1.find((v) => v.id === 'v1'), '2026-12-13T00:00:00Z');
  return s;
}

test('mergeStates unions channels and resolves group and seen timestamps', () => {
  const m = S.mergeStates(makeA(), makeB());
  assert.deepEqual(m.channels.map((c) => c.id), ['UC1', 'UC2', 'UC3']);
  assert.equal(m.channels[0].group, 'კოდი');
  assert.equal(m.channels[0].groupAt, '2026-12-12T00:00:00.000Z');
  assert.equal(m.channels[0].lastSeenAt, '2026-12-09T00:00:00.000Z');
});

test('mergeStates unions videos and saved entries keeping the richest metadata', () => {
  const m = S.mergeStates(makeA(), makeB());
  const byId = new Map(m.videos.UC1.map((v) => [v.id, v]));
  assert.deepEqual([...byId.keys()].sort(), ['v1', 'v2', 'v3']);
  assert.equal(byId.get('v1').views, 50);
  assert.equal(byId.get('v1').duration, 319);
  assert.equal(byId.get('v1').short, true);
  assert.equal(m.saved.length, 1);
  assert.equal(m.saved[0].duration, 319);
  assert.equal(m.saved[0].short, true);
  assert.equal(m.saved[0].savedAt, '2026-12-13T00:00:00.000Z');
});

test('mergeStates is commutative, idempotent and absorbs already-merged states', () => {
  const a = makeA();
  const b = makeB();
  const ab = S.mergeStates(a, b);
  const ba = S.mergeStates(b, a);
  assert.deepEqual(slim(ab), slim(ba));
  assert.deepEqual(slim(S.mergeStates(ab, ab)), slim(ab));
  assert.deepEqual(slim(S.mergeStates(ab, a)), slim(ab));
  assert.deepEqual(slim(S.mergeStates(a, null)), slim(S.mergeStates(a, a)));
});

test('mergeStates drops junk and keeps local settings', () => {
  const local = S.load();
  local.settings.q = 'js';
  local.settings.view = 'saved';
  S.addChannel(local, { id: 'UC1', title: 'Alpha' });
  const merged = S.mergeStates(local, {
    channels: [null, { id: 'UC1', title: '  Alpha ' }, { title: 'no id' }],
    videos: { UC1: [{ id: 'v1', title: 'One', published: '2026-12-05T00:00:00Z', duration: 12 }, {}, null], ORPHAN: [{ id: 'x' }] },
    saved: [{ videoId: 'v1', title: 'One' }, { videoId: 'v1' }, null]
  });
  assert.equal(merged.channels.length, 1);
  assert.equal(merged.videos.ORPHAN, undefined);
  assert.equal(merged.videos.UC1.length, 1);
  assert.equal(merged.videos.UC1[0].duration, 12);
  assert.equal(merged.saved.length, 1);
  assert.equal(merged.settings.q, 'js');
  assert.equal(merged.settings.view, 'saved');
});

test('syncPayloadState keeps only channels and saved, never the videos cache', () => {
  const s = makeA();
  const payload = S.syncPayloadState(s);
  assert.deepEqual(Object.keys(payload).sort(), ['channels', 'saved']);
  assert.equal(payload.videos, undefined);
  assert.equal(payload.channels.length, s.channels.length);
  assert.ok(JSON.stringify(payload).length < JSON.stringify(syncPayloadWithVideos(s)).length);
  // merging a compact remote state keeps the local videos cache intact
  const merged = S.mergeStates(s, { channels: s.channels, saved: s.saved });
  assert.equal(Object.keys(merged.videos.UC1).length, Object.keys(s.videos.UC1).length);
});

function syncPayloadWithVideos(s) {
  return { channels: s.channels, videos: s.videos, saved: s.saved };
}

test('mergeStates propagates deleted channels and saved videos via tombstones', () => {
  const a = makeA();
  const b = makeA();
  S.detachChannel(b, 'UC2', '2026-12-15T00:00:00Z');
  S.toggleSaved(b, b.channels[0], b.videos.UC1.find((v) => v.id === 'v1'), '2026-12-16T00:00:00Z');

  const ab = S.mergeStates(a, S.syncPayloadState(b));
  const ba = S.mergeStates(b, S.syncPayloadState(a));
  assert.deepEqual(ab.channels.map((c) => c.id), ['UC1']);
  assert.equal(ab.videos.UC2, undefined);
  assert.equal(ab.saved.length, 0);
  assert.equal(ab.deletedChannels.UC2, '2026-12-15T00:00:00.000Z');
  assert.equal(ab.deletedSaved.v1, '2026-12-16T00:00:00.000Z');
  assert.deepEqual(ab.channels, ba.channels);
  assert.deepEqual(ab.saved, ba.saved);
  assert.deepEqual(ab.deletedChannels, ba.deletedChannels);
  assert.deepEqual(ab.deletedSaved, ba.deletedSaved);

  // Re-adding after deletion supersedes the tombstone across syncs.
  const aAfterSync = S.mergeStates(a, S.syncPayloadState(ab));
  S.addChannel(aAfterSync, { id: 'UC2', title: 'Beta' }, '2026-12-20T00:00:00Z');
  S.toggleSaved(aAfterSync, aAfterSync.channels[0], { id: 'v1', title: 'One', published: '2026-12-05T00:00:00Z' }, '2026-12-21T00:00:00Z');
  const readded = S.mergeStates(aAfterSync, S.syncPayloadState(ab));
  assert.ok(readded.channels.some((c) => c.id === 'UC2'));
  assert.equal(readded.deletedChannels.UC2, undefined);
  assert.equal(readded.saved.length, 1);
  assert.equal(readded.deletedSaved.v1, undefined);
  assert.deepEqual(Object.keys(S.syncPayloadState(readded)).sort(), ['channels', 'saved']);
});

test('mergeStates preserves seenIds/unseenIds on fresh device with empty videos cache', () => {
  const remote = S.load();
  S.addChannel(remote, { id: 'UC1', title: 'Alpha', addedAt: '2026-12-01T00:00:00Z' });
  S.addVideos(remote, 'UC1', [
    { id: 'v1', published: '2026-12-10T00:00:00Z' },
    { id: 'v2', published: '2026-12-05T00:00:00Z' }
  ]);
  S.markSeen(remote, 'UC1', '2026-12-08T00:00:00Z');
  S.toggleSeen(remote, 'UC1', 'v1', '2026-12-11T00:00:00Z'); // mark v1 seen
  S.toggleSeen(remote, 'UC1', 'v2', '2026-12-12T00:00:00Z'); // unmark v2 back to new

  const freshDevice = S.load(); // videos: {}
  const merged = S.mergeStates(freshDevice, S.syncPayloadState(remote));
  assert.deepEqual(merged.channels[0].seenIds, ['v1']);
  assert.deepEqual(merged.channels[0].unseenIds, ['v2']);
  assert.equal(merged.channels[0].overrideAt.v1, '2026-12-11T00:00:00.000Z');
  assert.equal(merged.channels[0].overrideAt.v2, '2026-12-12T00:00:00.000Z');
});

test('mergeStates resolves single-video seen/unseen toggles by timestamp and markChannelSeen wins', () => {
  const devA = S.load();
  S.addChannel(devA, { id: 'UC1', title: 'Alpha', addedAt: '2026-12-01T00:00:00Z' });
  S.addVideos(devA, 'UC1', [{ id: 'v1', published: '2026-12-10T00:00:00Z' }]);
  S.toggleSeen(devA, 'UC1', 'v1', '2026-12-11T00:00:00Z'); // marked seen

  const devB = S.mergeStates(S.load(), S.syncPayloadState(devA));
  S.addVideos(devB, 'UC1', [{ id: 'v1', published: '2026-12-10T00:00:00Z' }]);
  assert.equal(S.isNew(devB.channels[0], devB.videos.UC1[0]), false);

  // User unmarks v1 back to new on devB at a later time.
  S.toggleSeen(devB, 'UC1', 'v1', '2026-12-12T00:00:00Z');
  assert.equal(S.isNew(devB.channels[0], devB.videos.UC1[0]), true);

  const syncedAB = S.mergeStates(devA, S.syncPayloadState(devB));
  const syncedBA = S.mergeStates(devB, S.syncPayloadState(devA));
  assert.deepEqual(syncedAB.channels[0].seenIds, []);
  assert.deepEqual(syncedAB.channels[0].unseenIds, []);
  assert.equal(S.isNew(syncedAB.channels[0], syncedAB.videos.UC1[0]), true);
  assert.deepEqual(syncedAB.channels, syncedBA.channels);

  // A newer markChannelSeen clears older overrides across devices.
  S.markChannelSeen(devA, 'UC1', '2026-12-15T00:00:00Z');
  const afterMarkAll = S.mergeStates(devB, S.syncPayloadState(devA));
  assert.equal(afterMarkAll.channels[0].lastSeenAt, '2026-12-15T00:00:00.000Z');
  assert.deepEqual(afterMarkAll.channels[0].seenIds, []);
  assert.deepEqual(afterMarkAll.channels[0].unseenIds, []);
  assert.deepEqual(afterMarkAll.channels[0].overrideAt, {});
  assert.equal(S.isNew(afterMarkAll.channels[0], afterMarkAll.videos.UC1[0]), false);
});

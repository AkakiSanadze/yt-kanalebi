import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('view controls live in the feed toolbar, not under the channel list', () => {
  const html = read('index.html');
  const rail = html.match(/<aside class="rail"[\s\S]*?<\/aside>/)[0];
  const toolbar = html.match(/<div class="toolbar"[\s\S]*?<\/div>\s*<noscript>/)[0];
  assert.doesNotMatch(rail, /id="only-new"|id="search"|id="mark-all"/);
  for (const id of ['only-new', 'search', 'mark-all']) {
    assert.match(toolbar, new RegExp(`id="${id}"`));
  }
});

test('dialogs and channel picker exist and topbar uses the icon sprite', () => {
  const html = read('index.html');
  assert.match(html, /<dialog id="add-dialog"/);
  assert.match(html, /<dialog id="channel-dialog"/);
  assert.match(html, /id="channel-picker-btn"/);
  assert.match(html, /<symbol id="i-refresh"/);
  assert.doesNotMatch(html, /🖥️|⚙️|↻|✕/);
});

test('desktop sidebar is viewport-bounded with its own scroll region', () => {
  const css = read('css/style.css');
  assert.match(css, /\.rail\{[^}]*max-height:calc\(100dvh/);
  assert.match(css, /\.channel-list\{[^}]*overflow-y:auto/);
  assert.match(css, /\.channel-scroll\{[^}]*position:relative/);
});

test('mobile hides the sidebar and uses the channel picker', () => {
  const css = read('css/style.css');
  const mobile = css.split('@media(max-width:980px){')[1] || '';
  assert.match(mobile, /\.rail\{display:none\}/);
  assert.match(mobile, /\.picker-btn\{display:inline-flex/);
});

test('channel removal uses manage mode and undo instead of confirm()', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  const css = read('css/style.css');
  assert.match(html, /id="manage-channels"/);
  assert.match(html, /id="manage-channels-sheet"/);
  assert.doesNotMatch(app, /confirm\(`წავშალო/);
  assert.match(app, /detachChannel/);
  assert.match(app, /restoreChannel/);
  assert.match(css, /\.channel-list\.is-managing \.channel-remove/);
});

test('mobile toolbar condenses search and bulk actions', () => {
  const html = read('index.html');
  const css = read('css/style.css');
  assert.match(html, /id="search-toggle"/);
  assert.match(html, /id="toolbar-more"/);
  assert.match(html, /id="mark-all-mobile"/);
  assert.match(html, /switch-label-short/);
  const mobile = css.split('@media(max-width:980px){')[1] || '';
  assert.match(mobile, /\.toolbar-search\{display:none/);
  assert.match(mobile, /\.toolbar\.is-search-open \.toolbar-search\{display:flex\}/);
  assert.match(mobile, /\.toolbar-action\{display:none\}/);
});

test('long channel names wrap to two lines instead of one-line ellipsis', () => {
  const css = read('css/style.css');
  assert.match(css, /\.channel-name\{[^}]*line-clamp:2/);
  assert.match(css, /\.channel-name\{[^}]*overflow-wrap:anywhere/);
});

test('watch later and channel group controls exist', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  const css = read('css/style.css');
  for (const id of [
    'view-feed', 'view-saved', 'saved-count',
    'channel-group-filter', 'channel-group-filter-sheet',
    'group-dialog', 'group-input', 'group-options'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="i-bookmark"/);
  assert.match(html, /id="i-tag"/);
  assert.match(app, /toggleSaved/);
  assert.match(app, /setChannelGroup/);
  assert.match(app, /channel-group-head/);
  assert.match(css, /\.feed-tabs\{/);
  assert.match(css, /\.channel-group-head\{/);
});

test('inline player dialog and card media badges exist', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  const css = read('css/style.css');
  for (const id of ['player-dialog', 'player-frame', 'player-title', 'player-channel', 'player-open', 'player-close']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="i-play"/);
  assert.match(app, /youtube-nocookie\.com\/embed\//);
  assert.match(app, /about:blank/);
  assert.match(app, /openPlayer\(/);
  assert.match(app, /playerDialog\.addEventListener\('close'/);
  assert.match(app, /formatDuration\(video\.duration\)/);
  assert.match(app, /badge-short/);
  assert.match(css, /\.badge-dur\{/);
  assert.match(css, /\.badge-short\{/);
  assert.match(css, /\.dialog\.player\{/);
  assert.match(css, /\.player-frame-wrap iframe\{/);
});

test('settings expose sync controls wired to /api/sync', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  for (const id of ['sync-key', 'sync-now', 'sync-off', 'sync-status']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="sync-key"[^>]*type="password"/);
  assert.match(app, /\/api\/sync/);
  assert.match(app, /x-sync-key/);
  assert.match(app, /mergeStates/);
  assert.match(app, /ytk\.sync/);
});

test('error and offline pages have matching styles in css/style.css', () => {
  const css = read('css/style.css');
  const h404 = read('404.html');
  const hoff = read('offline.html');
  assert.match(h404, /class="err-page"/);
  assert.match(hoff, /class="err-page"/);
  assert.match(hoff, /class="tag"/);
  assert.match(css, /\.err-page\{/);
  assert.match(css, /\.tag\{/);
});

test('channel list supports unread-first sorting, unread filter segment and group unread counts', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  const css = read('css/style.css');
  for (const id of [
    'channel-unread-filter-wrap', 'chan-filter-all', 'chan-filter-new', 'chan-new-count',
    'channel-unread-filter-sheet-wrap', 'chan-filter-all-sheet', 'chan-filter-new-sheet', 'chan-new-count-sheet',
    'channel-sort-wrap', 'chan-sort-recent', 'chan-sort-count',
    'channel-sort-sheet-wrap', 'chan-sort-recent-sheet', 'chan-sort-count-sheet'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(app, /sortChannelsUnreadFirst/);
  assert.match(app, /sortChannelsByUnreadCount/);
  assert.match(app, /channelOnlyNew/);
  assert.match(app, /channelSort === 'count'/);
  assert.match(app, /managingChannels \? list/);
  assert.match(css, /\.channel-filter-seg\{/);
  assert.match(css, /\.channel-sort-seg\{/);
  assert.match(css, /\.chan-sort-btn\{/);
  assert.match(css, /\.channel-group-meta\{/);
});

test('layout toggle, conditional hero, channel monograms, player copy and sheet handle exist', () => {
  const html = read('index.html');
  const app = read('js/app.js');
  const css = read('css/style.css');
  for (const id of ['layout-toggle', 'layout-toggle-mobile', 'player-copy', 'i-grid', 'i-list']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /class="sheet-handle"/);
  assert.match(app, /hasHeroCard/);
  assert.match(app, /channel-monogram/);
  assert.match(app, /is-dragging/);
  assert.match(css, /\.grid\.is-list\{/);
  assert.match(css, /\.grid\.has-hero \.card:first-child\{/);
  assert.match(css, /\.channel-monogram\{/);
});

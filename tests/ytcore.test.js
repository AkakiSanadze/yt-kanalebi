const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, buildItems } = require('../lib/ytcore.js');

const ID = 'UC_x5XG1OV2P6uZZ5FSM9Ttw';
const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'feed.xml'), 'utf8');

test('raw channel id', () => { assert.strictEqual(normalizeChannelInput(ID).id, ID); });
test('handle', () => { assert.strictEqual(normalizeChannelInput('@GoogleDevelopers').path, '/@GoogleDevelopers'); });
test('full url handle', () => { assert.strictEqual(normalizeChannelInput('https://www.youtube.com/@GoogleDevelopers').path, '/@GoogleDevelopers'); });
test('channel url', () => { assert.strictEqual(normalizeChannelInput(`https://youtube.com/channel/${ID}`).id, ID); });
test('c/ and user/ paths', () => {
  assert.strictEqual(normalizeChannelInput('https://www.youtube.com/c/SomeName').path, '/c/SomeName');
  assert.strictEqual(normalizeChannelInput('youtube.com/user/OldUser').path, '/user/OldUser');
});
test('query string ignored', () => { assert.strictEqual(normalizeChannelInput(`https://www.youtube.com/channel/${ID}?view=0`).id, ID); });
test('georgian handle accepted', () => {
  assert.strictEqual(normalizeChannelInput('@Brainkey-ტვინისგასაღები').path, '/@Brainkey-ტვინისგასაღები');
});
test('percent-encoded georgian handle decoded', () => {
  const enc = 'https://www.youtube.com/@Brainkey-%E1%83%A2%E1%83%95%E1%83%98%E1%83%9C%E1%83%98%E1%83%A1%E1%83%92%E1%83%90%E1%83%A1%E1%83%90%E1%83%A6%E1%83%94%E1%83%91%E1%83%98';
  assert.strictEqual(normalizeChannelInput(enc).path, '/@Brainkey-ტვინისგასაღები');
});
test('fetch path is percent-encoded', () => {
  assert.strictEqual(encodeChannelPath('/@Brainkey-ტვინისგასაღები'),
    '/@Brainkey-%E1%83%A2%E1%83%95%E1%83%98%E1%83%9C%E1%83%98%E1%83%A1%E1%83%92%E1%83%90%E1%83%A1%E1%83%90%E1%83%A6%E1%83%94%E1%83%91%E1%83%98');
});
test('foreign host rejected', () => { assert.throws(() => normalizeChannelInput('https://vimeo.com/x'), /BAD_HOST/); });
test('garbage rejected', () => { assert.throws(() => normalizeChannelInput('@'), /BAD_/); });
test('empty rejected', () => { assert.throws(() => normalizeChannelInput('   '), /EMPTY/); });

test('parses entries and decodes entities', () => {
  const r = parseFeedXml(XML);
  assert.strictEqual(r.channelTitle, 'Test & Channel');
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.items[0].title, 'Cats & dogs');
  assert.strictEqual(r.items[0].views, 1234);
  assert.strictEqual(r.items[0].thumb, 'https://i.ytimg.com/vi/aaabbbcccdd/hqdefault.jpg');
});
test('buildItems dedupes, sorts desc, caps', () => {
  const r = parseFeedXml(XML);
  const out = buildItems(r.items.concat(r.items), 1);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].id, 'eeefffggghh');
});
test('no thumbnail -> derived default', () => {
  assert.strictEqual(parseFeedXml(XML).items[1].thumb, 'https://i.ytimg.com/vi/eeefffggghh/mqdefault.jpg');
});
test('parses handle page html', () => {
  assert.strictEqual(extractChannelId('<script>{"externalId":"UC_x5XG1OV2P6uZZ5FSM9Ttw"}</script>'), ID);
  assert.strictEqual(extractChannelId('no id here'), '');
});
test('channel tab suffixes and uppercase protocol accepted', () => {
  assert.strictEqual(normalizeChannelInput('HTTP://www.youtube.com/@GoogleDevelopers/videos').path, '/@GoogleDevelopers');
  assert.strictEqual(normalizeChannelInput(`https://www.youtube.com/channel/${ID}/shorts`).id, ID);
  assert.strictEqual(normalizeChannelInput('https://www.youtube.com/c/SomeName/streams').path, '/c/SomeName');
});
test('double-escaped entities are decoded in a single pass', () => {
  const xml = '<feed><title>&amp;lt;tag&amp;gt; &amp;#39;</title></feed>';
  assert.strictEqual(parseFeedXml(xml).channelTitle, '&lt;tag&gt; &#39;');
});
test('extracts channel id from canonical link', () => {
  assert.strictEqual(extractChannelId(`<link rel="canonical" href="https://www.youtube.com/channel/${ID}">`), ID);
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, parseChannelHtml, relativeToIso, parseViewCount, parseDurationText, buildItems } = require('../lib/ytcore.js');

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

const HTML = fs.readFileSync(path.join(__dirname, 'fixtures', 'channel.html'), 'utf8');

test('relativeToIso parses English relative times', () => {
  const now = Date.now();
  const iso3d = relativeToIso('3 days ago');
  const diff = now - Date.parse(iso3d);
  assert.ok(diff > 3 * 86400000 - 60000 && diff < 3 * 86400000 + 60000);
  const iso1h = relativeToIso('Streamed 1 hour ago');
  assert.ok(Math.abs(now - Date.parse(iso1h) - 3600000) < 60000);
  assert.ok(Math.abs(now - Date.parse(relativeToIso('just now'))) < 60000);
  assert.strictEqual(relativeToIso('220K views'), '');
  assert.strictEqual(relativeToIso(''), '');
  assert.strictEqual(relativeToIso('8\u00a0hours ago'), relativeToIso('8 hours ago'));
});

test('parseViewCount handles K/M/commas/no-views', () => {
  assert.strictEqual(parseViewCount('220K views'), 220000);
  assert.strictEqual(parseViewCount('2.5M views'), 2500000);
  assert.strictEqual(parseViewCount('1,234 views'), 1234);
  assert.strictEqual(parseViewCount('No views'), 0);
  assert.strictEqual(parseViewCount(''), 0);
  assert.strictEqual(parseViewCount('12K views'), 12000);
});

test('parseChannelHtml extracts lockups, legacy renderers and channel title', () => {
  const r = parseChannelHtml(HTML);
  assert.strictEqual(r.channelTitle, 'Test & HTML Channel');
  assert.strictEqual(r.items.length, 3);
  const byId = new Map(r.items.map((it) => [it.id, it]));
  assert.strictEqual(byId.get('aaabbbcccdd').title, 'HTML Video One');
  assert.strictEqual(byId.get('aaabbbcccdd').views, 1234);
  assert.ok(Date.parse(byId.get('aaabbbcccdd').published) > 0);
  assert.strictEqual(byId.get('eeefffggghh').title, 'HTML & Video "Two"');
  assert.strictEqual(byId.get('eeefffggghh').views, 2500000);
  assert.strictEqual(byId.get('fff00011122').title, 'Legacy Video');
  assert.strictEqual(byId.get('fff00011122').views, 12000);
  assert.strictEqual(byId.get('fff00011122').thumb, 'https://i.ytimg.com/vi/fff00011122/mqdefault.jpg');
});

test('parseChannelHtml returns empty items for junk html', () => {
  const r = parseChannelHtml('<!doctype html><html>consent wall</html>');
  assert.strictEqual(r.items.length, 0);
  assert.strictEqual(r.channelTitle, '');
});

test('parseChannelHtml output feeds buildItems (desc by published)', () => {
  const out = buildItems(parseChannelHtml(HTML).items, 30);
  assert.deepStrictEqual(out.map((it) => it.id), ['eeefffggghh', 'aaabbbcccdd', 'fff00011122']);
});

test('parseViewCount handles B (billions)', () => {
  assert.strictEqual(parseViewCount('1.2B views'), 1200000000);
  assert.strictEqual(parseViewCount('3B views'), 3000000000);
});

test('parseChannelHtml handles window["ytInitialData"] and </script> inside JSON strings', () => {
  const html = `<!doctype html><html><body><script>
window["ytInitialData"] = {"metadata":{"channelMetadataRenderer":{"title":"Safe </script> Title"}},"contents":[{"lockupViewModel":{"contentId":"abc12345678","metadata":{"lockupMetadataViewModel":{"title":{"content":"Video </script> One"},"metadata":{"contentMetadataViewModel":{"metadataRows":[{"metadataParts":[{"text":{"content":"1.5B views"}}]},{"metadataParts":[{"text":{"content":"1 hour ago"}}]}]}}}}}}]};
</script></body></html>`;
  const r = parseChannelHtml(html);
  assert.strictEqual(r.channelTitle, 'Safe </script> Title');
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].id, 'abc12345678');
  assert.strictEqual(r.items[0].title, 'Video </script> One');
  assert.strictEqual(r.items[0].views, 1500000000);
});


const SHORTS_XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'feed-shorts.xml'), 'utf8');
const META_HTML = fs.readFileSync(path.join(__dirname, 'fixtures', 'channel-meta.html'), 'utf8');

test('parseDurationText parses m:ss and h:mm:ss and rejects junk', () => {
  assert.strictEqual(parseDurationText('5:19'), 319);
  assert.strictEqual(parseDurationText('0:46'), 46);
  assert.strictEqual(parseDurationText('59:59'), 3599);
  assert.strictEqual(parseDurationText('1:02:03'), 3723);
  assert.strictEqual(parseDurationText(''), 0);
  assert.strictEqual(parseDurationText('5:99'), 0);
  assert.strictEqual(parseDurationText('abc'), 0);
  assert.strictEqual(parseDurationText('1:2:3:4'), 0);
});

test('parseFeedXml flags shorts via the /shorts/ alternate link', () => {
  const byId = new Map(parseFeedXml(SHORTS_XML).items.map((it) => [it.id, it]));
  assert.strictEqual(byId.get('aaabbbcccdd').short, true);
  assert.ok(!byId.get('aaabbbcccdd').duration);
  assert.strictEqual(byId.get('eeefffggghh').short, false);
  assert.strictEqual(parseFeedXml(XML).items[0].short, false);
});

test('parseChannelHtml reads lockup badge durations, legacy lengthText and short contentType', () => {
  const r = parseChannelHtml(META_HTML);
  assert.strictEqual(r.items.length, 3);
  const byId = new Map(r.items.map((it) => [it.id, it]));
  assert.strictEqual(byId.get('aaabbbcccdd').duration, 319);
  assert.strictEqual(byId.get('aaabbbcccdd').short, false);
  assert.strictEqual(byId.get('eeefffggghh').duration, 46);
  assert.strictEqual(byId.get('eeefffggghh').short, true);
  assert.strictEqual(byId.get('fff00011122').duration, 3723);
  assert.strictEqual(byId.get('fff00011122').short, false);
});

test('parseChannelHtml without duration metadata still yields zero durations', () => {
  const r = parseChannelHtml(HTML);
  assert.ok(r.items.length > 0);
  assert.ok(r.items.every((it) => it.duration === 0 && it.short === false));
});

test('buildItems keeps duration and short fields', () => {
  const out = buildItems(parseChannelHtml(META_HTML).items, 30);
  const byId = new Map(out.map((it) => [it.id, it]));
  assert.strictEqual(byId.get('eeefffggghh').short, true);
  assert.strictEqual(byId.get('eeefffggghh').duration, 46);
  assert.strictEqual(byId.get('fff00011122').duration, 3723);
});

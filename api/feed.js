'use strict';

const { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, buildItems } = require('../lib/ytcore.js');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const timeout = () => AbortSignal.timeout(9000);

module.exports = async function (req, res) {
  const send = (code, obj, cache = 'public, max-age=60, s-maxage=600, stale-while-revalidate=1800') => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(obj));
  };

  if (req.method !== 'GET') return send(405, { error: 'METHOD_NOT_ALLOWED' }, 'no-store');

  let raw;
  try {
    raw = new URL(req.url, 'http://localhost').searchParams.get('url');
  } catch (_) {
    return send(400, { error: 'BAD_URL' }, 'no-store');
  }
  if (raw && raw.length > 512) return send(400, { error: 'BAD_URL' }, 'no-store');

  try {
    const channel = normalizeChannelInput(raw);
    let id = channel.id;
    let url = channel.url;

    if (!id) {
      const page = await fetch('https://www.youtube.com' + encodeChannelPath(channel.path), {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
        signal: timeout()
      });
      if (!page.ok) {
        return page.status === 404
          ? send(404, { error: 'CHANNEL_NOT_FOUND' }, 'no-store')
          : send(502, { error: 'CHANNEL_LOOKUP_FAILED', status: page.status }, 'no-store');
      }
      id = extractChannelId(await page.text());
      if (!id) return send(404, { error: 'CHANNEL_NOT_FOUND' }, 'no-store');
      url = 'https://www.youtube.com/channel/' + id;
    }

    const feed = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, {
      headers: { 'User-Agent': UA },
      signal: timeout()
    });
    if (!feed.ok) return send(502, { error: 'FEED_FAILED', status: feed.status }, 'no-store');

    const xml = await feed.text();
    if (!/<feed[\s>]/i.test(xml)) return send(502, { error: 'FEED_INVALID' }, 'no-store');

    const parsed = parseFeedXml(xml);
    send(200, {
      channel: { id, url, title: parsed.channelTitle },
      items: buildItems(parsed.items, 30)
    });
  } catch (e) {
    const message = e && e.message ? e.message : '';
    if (/^(EMPTY|BAD_)/.test(message)) return send(400, { error: message }, 'no-store');
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return send(504, { error: 'UPSTREAM_TIMEOUT' }, 'no-store');
    send(502, { error: 'UPSTREAM_ERROR' }, 'no-store');
  }
};

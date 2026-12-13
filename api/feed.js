'use strict';

const { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, parseChannelHtml, buildItems } = require('../lib/ytcore.js');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const timeout = (ms = 7000) => AbortSignal.timeout(ms);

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

    // Primary source: the undocumented RSS feed. YouTube's feed server has
    // recurring outages (404/5xx for valid channels), so every failure here
    // falls through to the HTML fallback below instead of erroring out.
    let parsed = null;
    let feedStatus = 0;
    let feedOk = true;
    let feedTimedOut = false;
    try {
      const feed = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, {
        headers: { 'User-Agent': UA },
        signal: timeout()
      });
      feedOk = feed.ok;
      feedStatus = feed.status;
      if (feed.ok) {
        const xml = await feed.text();
        if (/<feed[\s>]/i.test(xml)) parsed = parseFeedXml(xml);
      }
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) feedTimedOut = true;
      // network-level error or timeout: keep parsed null and try the fallback
      feedOk = false;
    }

    if (!parsed) {
      const fallback = await htmlFallback(url);
      if (fallback) {
        return send(200, {
          channel: { id, url, title: fallback.channelTitle },
          items: fallback.items,
          source: 'html'
        }, 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800');
      }
      if (feedTimedOut) return send(504, { error: 'UPSTREAM_TIMEOUT' }, 'no-store');
      if (!feedOk) return send(502, { error: 'FEED_FAILED', status: feedStatus }, 'no-store');
      return send(502, { error: 'FEED_INVALID' }, 'no-store');
    }

    send(200, {
      channel: { id, url, title: parsed.channelTitle },
      items: buildItems(parsed.items, 30),
      source: 'rss'
    });
  } catch (e) {
    const message = e && e.message ? e.message : '';
    if (/^(EMPTY|BAD_)/.test(message)) return send(400, { error: message }, 'no-store');
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return send(504, { error: 'UPSTREAM_TIMEOUT' }, 'no-store');
    send(502, { error: 'UPSTREAM_ERROR' }, 'no-store');
  }
};

// Fallback during YouTube RSS outages: scrape the public videos tab and read
// ytInitialData (lockupViewModel on the current UI, videoRenderer on older
// markup). Returns null when the page or its data is unusable so the caller
// can keep its original error mapping.
async function htmlFallback(channelUrl) {
  try {
    const page = await fetch(channelUrl.replace(/\/+$/, '') + '/videos', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: timeout()
    });
    if (!page.ok) return null;
    const parsed = parseChannelHtml(await page.text());
    const items = buildItems(parsed.items, 30);
    if (!items.length) return null;
    return { channelTitle: parsed.channelTitle, items };
  } catch (_) {
    return null;
  }
}
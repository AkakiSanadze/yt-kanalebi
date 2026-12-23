'use strict';

const { normalizeChannelInput, encodeChannelPath, extractChannelId, parseFeedXml, parseChannelHtml, buildItems } = require('./ytcore.js');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const timeout = (ms = 7000) => AbortSignal.timeout(ms);

class FeedError extends Error {
  constructor(code, httpStatus = 502, extra = {}) {
    super(code);
    this.code = code;
    this.httpStatus = httpStatus;
    this.extra = extra;
  }
}

async function getFeed(raw) {
  const channel = normalizeChannelInput(raw);
  let id = channel.id;
  let url = channel.url;

  if (!id) {
    const page = await fetch('https://www.youtube.com' + encodeChannelPath(channel.path), {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: timeout()
    });
    if (!page.ok) {
      if (page.status === 404) throw new FeedError('CHANNEL_NOT_FOUND', 404);
      throw new FeedError('CHANNEL_LOOKUP_FAILED', 502, { status: page.status });
    }
    id = extractChannelId(await page.text());
    if (!id) throw new FeedError('CHANNEL_NOT_FOUND', 404);
    url = 'https://www.youtube.com/channel/' + id;
  }

  // Primary source: the undocumented RSS feed; in parallel we read the public
  // /videos page both to enrich RSS entries with duration/short badges and as
  // an instant fallback when YouTube's feed server has an outage (404/5xx).
  const rssTask = (async () => {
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
      feedOk = false;
    }
    return { parsed, feedStatus, feedOk, feedTimedOut };
  })();

  const [rss, page] = await Promise.all([rssTask, htmlFallback(url)]);

  if (!rss.parsed) {
    if (page) {
      return {
        channel: { id, url, title: page.channelTitle },
        items: page.items,
        source: 'html'
      };
    }
    if (rss.feedTimedOut) throw new FeedError('UPSTREAM_TIMEOUT', 504);
    if (!rss.feedOk) throw new FeedError('FEED_FAILED', 502, { status: rss.feedStatus });
    throw new FeedError('FEED_INVALID', 502);
  }

  return {
    channel: { id, url, title: rss.parsed.channelTitle },
    items: mergeVideoMeta(buildItems(rss.parsed.items, 30), page),
    source: 'rss'
  };
}

function mergeVideoMeta(items, page) {
  if (!page || !Array.isArray(page.items) || !page.items.length) return items;
  const meta = new Map();
  for (const it of page.items) {
    if (it.duration || it.short) meta.set(it.id, { duration: it.duration || 0, short: !!it.short });
  }
  if (!meta.size) return items;
  return items.map((it) => {
    const m = meta.get(it.id);
    if (!m) return it;
    return { ...it, duration: m.duration || it.duration || 0, short: !!(it.short || m.short) };
  });
}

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
module.exports = { getFeed, mergeVideoMeta, FeedError };

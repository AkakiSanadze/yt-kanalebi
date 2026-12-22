'use strict';

// YouTube-ის საჯარო WEB client-ის გასაღები — youtube.com-ის საკუთარ HTML-ში წერია,
// საიდუმლო არ არის; innertube-ის player ენდპოინტი ავტორიზაციას არ ითხოვს.
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const CLIENT_VERSION = '2.20261221.00.00';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const VIDEO_ID_RE = /^[\w-]{11}$/;

function parsePlayerResponse(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.videoDetails?.lengthSeconds ?? data.microformat?.playerMicroformatRenderer?.lengthSeconds;
  const duration = Math.floor(Number(raw));
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return { duration };
}

async function getVideoMeta(id) {
  const videoId = String(id || '');
  if (!VIDEO_ID_RE.test(videoId)) return null;
  const res = await fetch(`https://www.youtube.com/youtubei/v1/player?prettyPrint=false&key=${INNERTUBE_KEY}`, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      'Origin': 'https://www.youtube.com',
      'Referer': 'https://www.youtube.com/',
      'X-Youtube-Client-Name': '1',
      'X-Youtube-Client-Version': CLIENT_VERSION
    },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: CLIENT_VERSION, hl: 'en', gl: 'US' } },
      videoId
    }),
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) return null;
  return parsePlayerResponse(await res.json().catch(() => null));
}

module.exports = { getVideoMeta, parsePlayerResponse, VIDEO_ID_RE };

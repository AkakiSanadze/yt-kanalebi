'use strict';

// YouTube-ის საჯარო WEB client-ის გასაღები — youtube.com-ის საკუთარ HTML-ში წერია,
// საიდუმლო არ არის; innertube-ის player ენდპოინტი ავტორიზაციას არ ითხოვს.
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const VIDEO_ID_RE = /^[\w-]{11}$/;

// Datacenter IP-ებზე (Vercel) WEB client-ს YouTube ხშირად აბრკოლებს bot-შემოწმებით;
// ამიტომ ვცდილობთ რამდენიმე კლიენტს თანმიმდევრობით და პირველივე ვარგის პასუხს ვიღებთ.
const CLIENTS = [
  {
    name: 'WEB',
    version: '2.20261221.00.00',
    ua: DESKTOP_UA,
    client: { clientName: 'WEB', clientVersion: '2.20261221.00.00', hl: 'en', gl: 'US' },
    headers: { 'X-Youtube-Client-Name': '1', 'X-Youtube-Client-Version': '2.20261221.00.00' }
  },
  {
    name: 'ANDROID',
    version: '19.44.38',
    ua: 'com.google.android.youtube/19.44.38 (Linux; U; Android 11) gzip',
    client: { clientName: 'ANDROID', clientVersion: '19.44.38', androidSdkVersion: 30, osName: 'Android', osVersion: '11', hl: 'en', gl: 'US' },
    headers: { 'X-Youtube-Client-Name': '3', 'X-Youtube-Client-Version': '19.44.38' }
  },
  {
    name: 'IOS',
    version: '20.10.4',
    ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)',
    client: { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '17.5.1.21F90', hl: 'en', gl: 'US' },
    headers: { 'X-Youtube-Client-Name': '5', 'X-Youtube-Client-Version': '20.10.4' }
  }
];

function parsePlayerResponse(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.videoDetails?.lengthSeconds ?? data.microformat?.playerMicroformatRenderer?.lengthSeconds;
  const duration = Math.floor(Number(raw));
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return { duration };
}

async function requestPlayer(client, videoId) {
  const res = await fetch(`https://www.youtube.com/youtubei/v1/player?prettyPrint=false&key=${INNERTUBE_KEY}`, {
    method: 'POST',
    headers: {
      'User-Agent': client.ua,
      'Content-Type': 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      'Origin': 'https://www.youtube.com',
      'Referer': 'https://www.youtube.com/',
      ...client.headers
    },
    body: JSON.stringify({ context: { client: client.client }, videoId }),
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) return { error: `HTTP_${res.status}` };
  const data = await res.json().catch(() => null);
  return { data };
}

async function getVideoMetaDetailed(id) {
  const videoId = String(id || '');
  if (!VIDEO_ID_RE.test(videoId)) return { meta: null, diag: [{ client: 'none', error: 'BAD_ID' }] };
  const diag = [];
  for (const client of CLIENTS) {
    try {
      const out = await requestPlayer(client, videoId);
      if (out.error) {
        diag.push({ client: client.name, error: out.error });
        continue;
      }
      const meta = parsePlayerResponse(out.data);
      if (meta) return { meta, diag };
      const status = out.data?.playabilityStatus || {};
      diag.push({
        client: client.name,
        status: status.status || '',
        reason: String(status.reason || '').slice(0, 80),
        hasDetails: !!out.data?.videoDetails
      });
    } catch (e) {
      diag.push({ client: client.name, error: String((e && e.name) || e).slice(0, 60) });
    }
  }
  return { meta: null, diag };
}

async function getVideoMeta(id) {
  const { meta } = await getVideoMetaDetailed(id);
  return meta;
}

module.exports = { getVideoMeta, getVideoMetaDetailed, parsePlayerResponse, VIDEO_ID_RE };

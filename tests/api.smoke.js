// Local smoke test for api/feed.js (dev only): node tests/api.smoke.js
const http = require('http');
const handler = require('../api/feed.js');

const cases = [
  ['@GoogleDevelopers', 200],
  ['https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw', 200],
  ['@Brainkey-ტვინისგასაღები', 200],
  ['https://www.youtube.com/@Brainkey-%E1%83%A2%E1%83%95%E1%83%98%E1%83%9C%E1%83%98%E1%83%A1%E1%83%92%E1%83%90%E1%83%A1%E1%83%90%E1%83%A6%E1%83%94%E1%83%91%E1%83%98', 200],
  ['https://vimeo.com/x', 400],
  ['@definitely-not-a-channel-zz9', 404]
];

const srv = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('url') || '';
  handler({ method: 'GET', url: '/?url=' + encodeURIComponent(q) }, res);
});

srv.listen(0, '127.0.0.1', async () => {
  const port = srv.address().port;
  let failed = 0;
  for (const [input, expected] of cases) {
    const started = Date.now();
    const [code, body] = await new Promise((resolve) => {
      http.get(`http://127.0.0.1:${port}/?url=` + encodeURIComponent(input), (r) => {
        let b = '';
        r.on('data', (d) => (b += d));
        r.on('end', () => resolve([r.statusCode, b]));
      });
    });
    const ok = code === expected;
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${code} ${Date.now() - started}ms ${input.slice(0, 40)} :: ${body.slice(0, 90)}`);
  }
  srv.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exitCode = failed ? 1 : 0;
});

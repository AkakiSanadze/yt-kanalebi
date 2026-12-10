# ჩემი არხები (yt-kanalebi)

პირადი YouTube დაფა: აძლევ არხების ლინკებს და ხედავ მხოლოდ მათ ახალ ვიდეოებს — YouTube-ის მთელი feed-ის გარეშე.

## როგორ მუშაობს

- არხები ინახება ბრაუზერის `localStorage`-ში. არც ექაუნთი, არც ბაზა, არც ტრეკერი.
- ვიდეოები მოდის არხის საჯარო RSS-დან (`youtube.com/feeds/videos.xml`), API გასაღების გარეშე.
- RSS-ს CORS ჰედერი არ აქვს, ამიტომ ბრაუზერი მას პატარა სერვერული პროქსიდან იღებს: `api/feed.js` (Vercel Function, 10 წთ ქეში).
- „ახალი“ ნიშნავს: გამოქვეყნებულია შენი ბოლო ნახვის დროის შემდეგ. „ნანახად“ ღილაკი ამ დროს წევს წინ.

## ლოკალურად

```bash
npm i -g vercel      # ან npx vercel@latest
vercel dev --listen 3010
# გახსენი http://localhost:3010
```

`file://`-ით გახსნა არ იმუშავებს — `/api/feed` სერვერს სჭირდება.

## ტესტები

```bash
node --test tests/          # 20 ტესტი: input ნორმალიზაცია, RSS პარსერი, storage
node tests/api.smoke.js     # ��ოცხალი პროქსის შემოწმება (ინტერნეტი საჭიროა)
```

## მონაცემთა სქემა (`localStorage["ytk.v1"]`)

```json
{
  "v": 1,
  "channels": [{ "id": "UC…", "title": "…", "url": "…", "addedAt": "ISO", "lastSeenAt": "ISO|null" }],
  "videos": { "UC…": [{ "id": "…", "title": "…", "published": "ISO", "views": 0, "thumb": "…" }] },
  "settings": { "onlyNew": false, "channel": "all", "q": "", "lastRefreshAt": "ISO|null" }
}
```

ლიმიტები: მაქს. 25 არხი, 60 ვიდეო არხზე (RSS მაქს. 15-ს აბრუნებს)。

## მალსახმობები

`R` — განახლება · `/` — ძებნა · `M` — ყველა ნანახად · `Esc` — პანელის დახურვა

## ლიცენზია

პირადი პროექტი.

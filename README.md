# Depot Cockpit — offline iOS install

A single-file, fully client-side app. No server, no backend, no accounts.
All data lives in the browser's `localStorage` on your device.

## Files

| File | Purpose |
|---|---|
| `index.html` | The app itself (unchanged logic, plus manifest links + service worker registration) |
| `sw.js` | Service worker — makes the app start without a network connection |
| `manifest.json` | App name, colours, icons for the home-screen entry |
| `icon-180.png` | iOS home-screen icon |
| `icon-192.png` / `icon-512.png` / `icon-512-maskable.png` | Manifest icons (Android/desktop) |
| `tools/release.mjs` | Release helper: copies the CHANGELOG version into `sw.js` and checks both (see section 3) |
| `.github/workflows/release-check.yml` | Runs that check on every push |

All paths are **relative**, so this works both at the root of a domain and in a
subfolder such as `https://username.github.io/depot/`.

## 1. Publish on GitHub Pages

1. Create a repository, e.g. `depot`.
2. Upload all files listed above to the repository root (drag-and-drop into the
   GitHub web UI works fine — no git client needed).
3. **Settings → Pages → Build and deployment → Source: “Deploy from a branch”**,
   branch `main`, folder `/ (root)`. Save.
4. Wait ~1 minute. The URL appears at the top of the same page:
   `https://username.github.io/depot/`

### Privacy note

GitHub Pages sites are **publicly reachable**, even when built from a private
repository (private-repo Pages requires a paid plan, and even then it is
access-controlled rather than truly hidden on the free tier). The published
files contain only the empty app — **none of your transaction data is ever
uploaded**, because everything is stored locally on the device. Still, if you
would rather the app itself not be findable:

- give the repo an unguessable name (`depot-7f3a91c4`), and/or
- use Cloudflare Pages / Netlify, which offer password protection, or
- self-host on any HTTPS URL you control.

What matters technically is only that the URL is **HTTPS** — service workers and
reliable `localStorage` persistence do not work over `file://`.

## 2. Install on the iPhone

1. Open the URL **in Safari** (not Chrome — only Safari can add to the home screen).
2. Let the page load fully once **while online**. This is when the service
   worker caches the app.
3. Share button → **Add to Home Screen** → Add.
4. Launch it from the home screen. It opens full-screen, without Safari's UI.
5. Test it: enable airplane mode and open the app again. It must start normally.

## 3. Updating the app later

When you change `index.html`:

1. Edit the file in the repo.
2. Add an entry at the top of the `CHANGELOG` array in `index.html` (new version
   number, today's date, one short line per feature in English and German) — it
   is what **Settings → Version history** shows, and the topmost entry is
   displayed as the version currently running.
   If the change adds a feature or a key figure, describe it in the `MANUAL`
   object next to it as well (it is what **Settings → Manual** shows); the helper
   checks that every text has both languages.
3. **Bump `VERSION` in `sw.js` to the same number.** Without it the phone keeps
   serving the cached old version. Let the helper do it (Node 18 or newer):

   ```sh
   node tools/release.mjs          # copies the CHANGELOG version into sw.js
   node tools/release.mjs --check  # changes nothing, exit code 1 on a problem
   ```

   Both also check that the CHANGELOG is well-formed (unique, rising versions,
   valid dates, both languages present) and that the app's script still parses.
   The GitHub Action `Release check` runs `--check` on every push, so if you edit
   the files in the GitHub web interface and forget the bump, the commit gets a
   red cross. Editing by hand still works: set `VERSION` in `sw.js` to the new number.
4. Commit. Open the app while online; it downloads the new version in the
   background and shows a notice.
5. Either open **Settings → Version → Reload now**, or fully close the app (swipe it
   away from the app switcher) and reopen it. The new version is now active.

Your saved data is untouched by updates — the cache, `localStorage` and IndexedDB
are separate stores.

## 4. Security posture

The app makes **no network requests of its own** — no `fetch`, no XHR, no
WebSocket, no beacons, no external scripts, fonts or CDNs. Your transaction data
only ever leaves the device when *you* trigger an export or backup and pick a
destination in the iOS share sheet.

This still holds with the price charts of version 35, and that is why they are
built the way they are. For a sale the app **composes** a Yahoo address and shows
it with a copy button; *you* open it in a browser tab, save the JSON and import it
again. The app never sends the request, so `connect-src 'self'` stays untouched —
had a price server been whitelisted instead, injected code could have used that
same channel to push your transaction data out of the device. There is deliberately
no outbound link in the app either, only an address to copy.

What this does *not* hide: when you open that address, Yahoo sees your IP and which
security you looked up. That is a browsing step you take knowingly, and it carries
no portfolio data — only the ticker and the date range. Everything that comes back
is checked field by field before it is stored (`cleanSeries()`), exactly like a
backup file.

Hardening applied:

- **Content-Security-Policy** (`<meta>` tag in the head). `connect-src 'self'`,
  `img-src 'self' data: blob:` and `form-action 'none'` mean that even injected
  code could not transmit anything to a foreign host. Delivered as a meta tag
  because GitHub Pages does not allow custom response headers.
- **Escaping.** `esc()` now also escapes `'`; a new `js()` helper is used
  wherever a value from a CSV lands inside an `onclick` attribute (ISINs,
  comment keys), and the `status` field is escaped rather than injected raw
  into a `class` attribute.
- **Image sources validated.** Only embedded `data:image/...;base64` values are
  rendered. Remote URLs, `svg+xml`, and attribute-breakout attempts are dropped.
  Pictures kept in IndexedDB are shown through `blob:` addresses the app creates
  itself from the stored bytes (PNG, JPEG, GIF, WebP and AVIF only); the policy
  already allowed `blob:`, so it is unchanged. IndexedDB is a local store like
  localStorage and makes no connection.
- **Backup import validated.** `cleanBackup()` accepts only the expected fields,
  coerces numbers, rebuilds transaction IDs and filters images. A tampered
  backup file can no longer inject content into the UI.

Remaining consideration: `localStorage` and IndexedDB are scoped to the **origin**
(`username.github.io`), not to the subfolder. Any other site you publish under
the same GitHub account can read this app's data. Other users' `github.io`
subdomains cannot. Use a dedicated account or a separate domain if that matters.

## 5. Backups

Browser storage is not permanent. iOS may clear it if the app is unused
for a long stretch, and it is wiped if you delete the home-screen icon and
Safari data. Use **Settings → Save backup (JSON)** regularly and save
the file to iCloud Drive or Files. That backup is also how you move to a new
device.

Since version 56 the data sits in two stores of the browser, both on the device:

- **IndexedDB** (database `depot-cockpit`) holds the two big things: `px`, the
  imported daily prices, one record per ticker, and `img`, the pictures of notes
  and logbook entries, stored as bytes. A note keeps only a short reference
  (`idb:…`) to its picture. Only what changed is written: saving one note no
  longer rewrites every screenshot.
- **localStorage** holds the rest under six keys: `dc_tx` (transactions), `dc_cmt`
  (notes), `dc_sym` (ISIN → ticker), `dc_ann` (annotations drawn on the price
  charts), `dc_log` (the logbook), `dc_rem` (reminders), `dc_watch` (the watchlist, since
  version 57) and `dc_cfg` (benchmark tickers and the price-update ignore list, since version 58), plus `dc_ui` for
  settings and `dc_chg`, the time of the last change, which the backup reminder compares
  with the last backup.

On the first start of version 56 the existing prices and pictures move over by
themselves; they are removed from localStorage only after IndexedDB has completed
the write and counted it back. Where a browser offers no IndexedDB (some private
windows), the app keeps everything in localStorage as before, including `dc_px`.

Transactions entered by hand carry a reference starting with `MANUAL-`. A corrected
import keeps the identity it was stored under (`idSrc`) and is marked `edited`, so
importing the same broker file again leaves the correction alone. Both survive a backup.

The backup format is unchanged: it embeds every picture as data and carries all
price series, so a backup from any version restores into any other. A price series
costs roughly 50 bytes per trading day — measured at 17.5 KB for 359 days of
`SAP.DE` — and **Settings → Delete price data** removes them all again without
touching the transactions.

### Dummy data

The first-start button creates a made-up depot. Nothing is flagged: it is recognised by reserved names – ISINs starting `ZZ0DEMO`, tickers `DEMOA.DE`…`DEMOE.DE` and `^DEMOIDX`, references starting `DEMO-` – so a backup carries it along and “Delete dummy data” works after a restore too. Do not use these names for real data.

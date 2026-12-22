# Saturn Music | Targeted upgrade

Branch `feature/saturn-backend-v2` started clean at `072d845`. Local Phase 1 frontend checkpoint `e132c48`. The following Home changes supersede the original Phase 1 carousel and dimensions.

## Home refinements after `a5aee44`

- [x] Replaced only the Home carousel with the static welcome banner from `hero-target.webp`. Explore opens the existing page. The waveform button calls the original chart play/toggle action with the existing first-mix fallback. It is disabled when no mix is available. No autoplay.
- [x] Daily Mix, Trending Now and Artist Originals keep their order and interactions. All three use the same square artwork, gaps and radius, with eight cards at 1280 px.
- [x] Reused Manrope at weights 800, 300 and 700. Added local Playfair Display Bold for “Taste” and bundled its [SIL Open Font License](frontend/public/fonts/playfair-display-LICENSE.txt). No package or global font changes.

Changed only `frontend/src/components/MainContent.jsx`, `frontend/src/components/Home.css`, the font and license in `frontend/public/fonts/`, and this log.

### Local verification

- Vite production build passed in staging mode with local API override. Chrome used mocked APIs, artwork and audio. No live services or physical devices were used.
- Checked 20 widths from 320 to 1920 px. All 24 fixture covers remained square and aligned. Verified the four sections, font weights, Explore navigation, chart queue, pause/resume, skip, artist fallback and empty state. Banner screenshots stayed identical during playback, track changes and a touch swipe.
- Signed-in Daily Mix ordering, search, Explore, genres, Trending, likes, playlist add/remove, touch menus and continued playback across navigation passed.
- Initial screenshot comparisons varied slightly. After letting the pages settle, full screenshots and element bounds matched the `a5aee44` build on desktop and mobile across Explore, Trending, search, Liked Songs, playlist detail, Recently Played, genre, playlists and releases.
- [Desktop](.saturn-demo/home-check/welcome-full.png) · [Reference viewport](.saturn-demo/home-check/welcome-desktop.png) · [Mobile](.saturn-demo/home-check/welcome-mobile.png). Local screenshots are ignored by Git.

**Stopped after these three changes.** Phase 2 requires explicit approval.

## Phase 1 | Original local frontend prototype

- [x] Checked the original baseline, all four reference images, existing catalog routes, player, Song, User, Playlist and GridFS relationships. Checked local staging configuration markers without connecting to services.
- [x] Home has exactly four sections in order. Featured Mix opens with the available chart, followed by Daily Mix, Trending Now and Artist Originals. Other collections and pages remain accessible on their existing routes.
- [x] Reused Saturn artwork, mix navigation, song cards, menus and playback actions. Kept the server's Daily Mix order. Guests and users waiting for recommendations see existing discovery data, starting past the first eight chart entries to reduce duplication. Artist Originals uses only the uploads feed, excludes promotional tracks and has a compact empty state.
- [x] Removed the marked labels and provider wording for the local design review. The original track link is still available through the song menu. No badges, credits, popups or new players added. AudioContext, queue, shuffle, repeat, auto-advance, API calls, saved IDs and control layouts are unchanged.
- [x] Built and checked the prototype locally. Captured original and updated screens.

### Files changed

- `frontend/src/components/MainContent.jsx` and `frontend/src/components/Home.css` implement Home and scope layout changes to that route. Shared error and chart text is provider-neutral.
- `frontend/src/components/SongCard.jsx`, `frontend/src/components/Player.jsx`, `frontend/src/components/Dialogs.jsx` and `frontend/src/index.css` remove redundant labels and their styles, and rename the existing link.
- `frontend/src/context/LibraryContext.jsx` and `frontend/src/utils/music.js` update recommendation messages and chart descriptions.
- `PROGRESS.md` records scope, verification and the approval hold. No backend, project dependency, environment or storage changes.

### Verification

- Passed the optimized Vite 6.4.6 production build in staging mode with a local API override. 2,724 modules transformed. The frontend defines no standalone test or lint script.
- Passed local Chrome checks using mocked responses, artwork and generated audio. Verified four sections, carousel, mix details, hover and touch menus, empty feeds, a simulated outage, signed-in Daily Mix order, search, likes, playlist add/remove, history, audio duration and seeking, volume, mute, previous/next, shuffle and repeat controls, queue, expanded player and playback across navigation.
- Compared the shell and player against `072d845` at widths 320, 390, 650, 768, 820, 1024, 1280 and 1440 px. No horizontal page overflow. Checked nine other views at desktop and mobile widths including Explore, Trending, search, Liked Songs, a playlist, Recently Played, genre, playlist list and releases.
- At 1280 × 654 the hero is about 1014 × 109 px against the target's 1015 × 107 px. Eight cards fit per desktop row. Title, artist and menu appear on hover or focus and remain visible on touch. At 390 × 844 the hero is 116 px tall with horizontally scrollable rows.
- [Visual comparison](.saturn-demo/home-check/compare.html) includes the target, original, prototype, hover and end of Home. [Desktop](.saturn-demo/home-check/candidate-desktop.png) and [mobile](.saturn-demo/home-check/candidate-mobile.png) use fixtures only. Screenshots and browser scripts are local ignored artifacts. They do not ship with the app.
- No live provider, database, real account, physical device or Safari testing. No deployment, migration, push or merge.

### Unresolved release requirement

The unbranded prototype is for local review only. [Apple Search API conditions](https://performance-partners.apple.com/search-api) restrict promotional content to promoting the corresponding store item, with a nearby approved purchase badge and link, and a courtesy credit for samples. Samples are stream-only and must not be downloaded, saved, cached, synchronized with video or used for independent entertainment. The prototype omits those disclosures by request and retains continuous playback, automatic advancement and repeat for promotional content. Review permitted use, attribution, links and playback rights before public release. No change to playback behavior is authorized in Phase 1.

## Phase 2.1 | Local database and upload foundations

Started from `7286ab7` on `feature/saturn-backend-v2`. **Stop for explicit approval before Phase 2.2.**

- [x] Added optional private Cloudinary audio and ImageKit cover metadata to Song. Existing IDs, owners, GridFS fields, URLs, public projections and saved references require no backfill. Phase 2.1 still writes new media to GridFS. No cloud connection or provider SDK was added.
- [x] Enforced at most three retained songs per owner, counting all owner records and outstanding reservations. Artists already over quota keep all tracks and cannot publish until below three. The existing hourly limiter remains separate.
- [x] Added a small per-artist MongoDB journal. Admission writes the artist document before counting in a snapshot transaction. Publication consumes the reservation and creates the Song atomically. GridFS streaming and media processing run outside transactions. A lost commit acknowledgement is checked against durable state before cleanup.
- [x] Enforced audio below 2,000,000 bytes, incoming cover up to 100,000 bytes and processed WebP up to 100,000 bytes. Reused Multer, music-metadata and Sharp with content, duration, truncation and static-image checks and bounded compression attempts. Studio changes are limited to existing validation and size messages.
- [x] Kept GridFS GET, HEAD and seeking behavior. Owner deletion atomically removes the public release and playlist/like references. The journal keeps the owner's original song ID and legacy file IDs. Only new, explicitly managed uploads are eligible for automatic file cleanup. Files with missing or mismatched upload markers are preserved.
- [x] Left authentication, RBAC, Brevo, Redis, discovery, Daily Mix, play logging, the global player and frontend design unchanged. No profile or banner workflow was added.

### Files changed in Phase 2.1

- `backend/models/Song.js`, `backend/models/ArtistMedia.js` — hidden metadata and per-artist reservations.
- `backend/routes/releases.js`, `backend/services/media.js`, `backend/services/mediaOperations.js` — admission, validation, publication, deletion and recovery.
- `backend/demo.js` — one local replica-set member using the existing demo data directory and a stable port for transactions.
- `backend/test/artist.test.js` — changed only the disposable database fixture. All prior assertions remain intact.
- `backend/test/media.test.js` — 14 new tests. `frontend/src/pages/Studio.jsx` — size validation and text. `PROGRESS.md` — this record.

### Verification

- Baseline `npm test` in `backend` passed 24/24. Final suite passed **38/38**, no skips, using Node 22.18.0 and the cached MongoDB 8.3.16 binary. Temporary replica sets were used for media tests. External interactions were mocked or disabled.
- Tested 1,999,999 / 2,000,000 / 2,000,001 audio bytes, 100,000 / 100,001 cover bytes, real WebP processing and simulated exact encoder output sizes. Invalid files, zero duration, unsupported PCM variants and truncated WAV were rejected. Binary playback fixtures were PCM WAV. Real MP3 and AAC playback was not exercised.
- Tested sequential uploads, six simultaneous requests for one slot and six for an empty artist, grandfathered owners, owner-only removal, reservation expiry, late writes, failed cleanup retries, aborted transactions and lost acknowledgements. Verified public responses, saved references, range requests, post-deletion 404s and byte-identical retained legacy media.
- Optimized frontend build passed with Vite 6.4.6 in staging mode, loopback API override and an ignored output directory. No browser redesign checks were needed. `git diff --check` passed.
- An extra disposable restart check initially lost an immediately stopped fixture write and reused a cached port selection. After explicitly flushing the fixture and reusing the same address, the standalone test record survived two single-member replica-set starts and both transactions committed. The existing demo database was not opened.

### Operational limits and approval hold

- Release creation and deletion now require MongoDB transaction support. Confirm staging topology before later integration testing. The local demo requests loopback port 27137 for its member. No actual staging or production database, environment file, provider account or deployment was changed.
- Reservations expire after five minutes. The next valid admission for that artist reclaims expired work and retries cleanup. There is no paid worker or global sweep. Interrupted files can remain in storage until that artist returns. Failed cleanup does not consume a retained-song slot.
- Original GridFS files remain stored even after owner removal. Retention duration and any future disposal need a separate decision. There is no automatic legacy purge or migration. Existing external music release restrictions remain unresolved.
- Next step only after approval is Phase 2.2, mocked cloud adapters for artist audio and song cover artwork. Capacity checks and live staging use, migration execution, Daily Mix persistence and deployment require their own approvals. Maintain the ₹0 infrastructure budget.

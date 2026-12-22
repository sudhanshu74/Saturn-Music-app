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

## Phase 2.2 | Backend storage adapters

Based on `636ecab` on `feature/saturn-backend-v2`. **Stopped for explicit Phase 2.3 approval.** No frontend changes. The approved design at `7286ab7` and the Phase 2.1 Studio limit messages remain intact.

### Implementation and files

- [x] `backend/services/cloudinary.js` uses the official signed server SDK with resource type `video` for audio. It rechecks a local file with the existing audio inspector and byte limit, supplies a buffer, refuses overwrites and checks the returned asset ID, public ID, type, format, duration, byte count and HTTPS delivery location.
- [x] `backend/services/imagekit.js` accepts only the processed cover buffer. Sharp verifies a static, decodable WebP within 100,000 bytes and 800 × 800 pixels. The adapter sends the original processed bytes without further recompression, disables overwrites and verifies the returned file ID, path, URL, size and dimensions.
- [x] `backend/services/providerRequest.js` bounds SDK waits to 12 seconds per request and sanitizes provider errors. A local SHA-256 digest and the allocated Song ID determine the expected provider name. The digest describes the submitted bytes. No remote file was downloaded to independently verify its contents.
- [x] `backend/models/Song.js` and `backend/models/ArtistMedia.js` extend private media metadata and the operation journal. `backend/services/mediaOperations.js` accepts independently injected audio and cover adapters. The normal release route supplies neither. Public URLs, GridFS playback, seeking and saved references are unchanged. Cloud-only test fixtures have no active public delivery path.
- [x] `backend/package.json` and `backend/package-lock.json` pin `cloudinary@2.12.0` for authenticated audio operations and `@imagekit/nodejs@7.15.0` for cover management. Only required transitive packages were added. `backend/.env.example` lists CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, IMAGEKIT_PRIVATE_KEY and IMAGEKIT_URL_ENDPOINT. Values alone cannot enable cloud uploads. Real environment files were untouched.
- [x] `backend/test/cloudMedia.test.js` adds 18 isolated tests. This `PROGRESS.md` records the checkpoint scope.

### Recovery and limits

The per-artist transactional admission checks an artist-scoped fingerprint of the submitted track metadata and bytes for cloud operations. An exact retry returns the existing public record. A matching in-flight request cannot consume a second reservation. A failed operation can be retried under a new reservation. The existing GridFS-only admission behavior is unchanged.

The journal records the deterministic destination before each remote write, then records the verified immutable provider ID. No provider request runs inside a database transaction. Ambiguous writes trigger lookup. A lost MongoDB commit acknowledgement is checked against the committed song. Cancelled or expired reservations cannot publish. Cleanup verifies the expected namespace, immutable identity and absence of committed references before provider deletion. GridFS retention remains independent of cloud cleanup.

Failed cleanup, mismatched identity and an unacknowledged upload that is still absent at lookup remain pending without occupying a song slot. The next admission for that artist with the relevant adapter can retry cleanup. A timed-out operation may still finish remotely. Persistent ambiguity requires review and the journal can grow. There is no background worker, live provider access, bulk cleanup or migration.

### Verification and next gate

- Final `npm test` in `backend` passed **56/56** with zero failures or skips, including 38 existing and 18 new tests. Node 22.18.0 used temporary MongoDB 8.3.16 databases and single-member replica sets. Both installed SDKs serialized uploads into in-memory mock transports. No real provider requests were made. `git diff --check` passed.
- Mocked lost upload and delete responses, interrupted writes, expired and reclaimed leases, partial storage failures, database rollback, lost commit acknowledgement, duplicate submissions, malformed provider replies, replacement IDs, shared committed assets, mixed GridFS storage, private metadata and unchanged API URLs. Original artist, GridFS, JWT and catalog assertions were preserved.
- Phase 2.3 requires separate approval for delivery and capacity safeguards. Before enabling uploads, verify free-plan status and remaining capacity, fail closed on stale or unknown usage, bound recovery traffic and verify the ₹0 billing constraints. Later authorized staging must confirm actual metadata and lookup semantics, CDN access, cache invalidation, HEAD, ranges and browser seeking. No live SDK account or delivery behavior was verified here.
- No production or staging account access, deployment, migration or Daily Mix changes. External promotional-content compliance remains a separate release blocker.

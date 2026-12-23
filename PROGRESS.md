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

## Phase 2.3 | Capacity and opt-in delivery

Started from `c8d08f2` on `feature/saturn-backend-v2`. No frontend changes in this phase. The design at `7286ab7` and the previously approved Studio validation remain intact. **Cloud uploads and CDN redirects remain off.** No account access, real provider operations, production or staging database access, migrations, dependency changes, deployment or push.

### Configuration and rollback

Only `backend/.env.example` changed. All settings are server-side. Restart all backend processes together after changing configuration.

| Name | Default | Meaning |
| --- | --- | --- |
| `SATURN_MEDIA_UPLOAD_MODE` | `gridfs` | Only exact `cloud` opts into both adapters. Unknown values fail closed. Switch back to `gridfs` to use local storage for new uploads. |
| `SATURN_MEDIA_MAX_BYTES` | `268435456` | Aggregate 256 MiB ceiling. Positive decimal integer, downward only. Admission stops at 70% of this value. |
| `SATURN_CDN_REDIRECTS` | `false` | Only exact `true` permits validated 307s. Independent of upload mode. |
| `SATURN_CDN_EMERGENCY_STOP` | `false` | Set to `true` to suppress new redirects, even with redirects enabled. Malformed values also suppress them. This does not stop uploads or revoke existing CDN URLs. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | unset | Cloudinary product environment and server credentials. Delivery alone only needs the cloud name. |
| `IMAGEKIT_URL_ENDPOINT`, `IMAGEKIT_PRIVATE_KEY` | unset | Exact `https://ik.imagekit.io/<id>` without trailing slash, plus server credential for uploads. Delivery alone only needs the endpoint. |
| `IMAGEKIT_CAPACITY_JSON` | unset | One JSON object attested by the operator from the matching account dashboard. Refresh before seven days or immediately on plan, endpoint or material usage changes. |

Use the following fields for the manual checkpoint. Do not enter estimates, example values or plan maxima in place of measured usage.

- `plan` must be `"Forever Free"`, `endpoint` must exactly match `IMAGEKIT_URL_ENDPOINT`, and `verifiedAt` must be the actual UTC verification timestamp in `YYYY-MM-DDTHH:mm:ss.sssZ` format. Future timestamps and ages of seven days or more are refused.
- `storageBytes`, `storageLimitBytes`, `bandwidthBytes` and `bandwidthLimitBytes` are nonnegative JSON integers for current total DAM usage, entitled storage, current billing-period bandwidth used and entitled bandwidth. Limits must be positive. Round reported usage up and allowances down. Leave cloud mode off if these cannot be established. The operator is trusted. The server cannot independently prove dashboard values or detect a later provider-side change.

### Public documentation and verification boundaries

- [Cloudinary Free](https://cloudinary.com/pricing) advertises 25 shared credits. [Cloudinary accounting](https://cloudinary.com/documentation/billing_and_plans) combines current storage with rolling 30-day delivery and transformation usage. Standard free-plan equivalents are 1 GB storage, 1 GB transfer or 1,000 standard transformations per credit. They draw from one pool. Special workloads can differ.
- [Admin API usage](https://cloudinary.com/documentation/admin_api#usage) is periodic and scoped to the configured product environment. The installed SDK requests current `GET /usage` without a historical date. The validator checks Free, positive limit up to 25, finite usage, consistent percentage, component counters and credits, current UTC request day, and last update today or yesterday. It takes the highest of reported, component, percentage-derived and conservative raw-counter estimates. A [published response example](https://dev.classmethod.jp/en/articles/cloudinary-usage-api-deep-dive/) informed the fixture. Actual schema, reporting lag, shared-account scope and entitlement still require staging confirmation.
- [ImageKit Free](https://imagekit.io/plans/) lists 3 GB DAM and 20 GB monthly bandwidth. [Usage Analytics](https://imagekit.io/docs/usage-analytics) documents dashboard reporting. No reliable API for both account-wide usage and entitlements was identified in the reviewed documentation or installed Node SDK. Listing files cannot establish transfer usage. The checkpoint caps accepted limits at 3 and 20 billion bytes respectively.
- These are public limits and validation ceilings. Neither account was checked. No payment method, upgrade, overage, scheduler or additional service was enabled.

### Admission, accounting and recovery

- [x] `backend/services/cloudinary.js`, `mediaCapacity.js`, `mediaRuntime.js` and `backend/routes/releases.js` load clients only for selected cloud operations. One in-flight check per process, a five-minute success cache capped at UTC midnight and checkpoint expiry, a 60-second failure cooldown and 12-second SDK request timeouts limit calls. Invalid configuration, unverifiable capacity and exhaustion return 503. Storage failures still fail the upload. No cloud-mode write falls back to GridFS. Ordinary reads and unrelated routes need no provider connectivity.
- [x] `backend/models/ArtistMedia.js` and `backend/services/mediaOperations.js` journal exact validated audio and processed cover bytes. A shared `media_capacity` admission document serializes different artists' snapshot transactions. Its account-bound readings reject older reports and same-timestamp reductions in usage or increases in limits, even after an admission refusal. Changing provider identities requires explicit review. Provider I/O stays outside transactions.
- [x] The transaction counts all recorded GridFS file lengths, including retained originals, plus published cloud metadata and all reserved or unresolved cleanup bytes, including the incoming operation. Actual app cloud inventory is added to reported provider usage even if already reflected. This deliberately double-counts some bytes to cover reporting lag. In-flight GridFS files can also count twice briefly. Inventory is recalculated from MongoDB for this small catalog. It measures media bytes, excluding database overhead and untracked orphan chunks.
- [x] Project audio against shared Cloudinary credits at 1 billion bytes per storage credit. Project WebP against ImageKit storage. Evaluate measured ImageKit bandwidth separately. Reservations never stand in for future bandwidth or transformations. The highest provider or aggregate fraction wins. At 60% log a warning, at 70% reject admission, at 80% deny discretionary work in the policy result. No migration or discretionary processor exists here. Future callers must enforce that result. GridFS-only mode uses the local aggregate guard without provider checks.
- [x] Publication and unpublication atomically transfer charges between journal and song. Cancellation fences late publication. Lost writes, unverified identities, referenced assets and failed deletions remain charged until reconciled. Persist immutable identity and deletion intent before deletion. A missing upload alone cannot clear an uncertain write. Retry one oldest pending cleanup on that artist's next admission plus expired leases. New admissions stop above 256 active or cleanup entries globally. Deletions can still add necessary records. No TTL evicts unresolved work or preserved legacy references. Offline adapters, persistent ambiguity, inactive artists or a full journal may require manual review.

### Delivery options still awaiting approval

- [x] Existing GET and HEAD routes at `/api/releases/:id/audio` and `/api/releases/:id/cover` resolve only published songs. When both switches allow it, an empty, private, no-store 307 points to the exact account, asset type, Song ID, digest and format under Cloudinary `video/upload/[vN/]saturn/audio/` or ImageKit `/saturn/covers/`. No arbitrary remote fetch, path transformations, credentials, internal IDs in JSON or provider lookup. The destination necessarily exposes the public asset path. Invalid or disabled cloud references use an existing local file or 404. GridFS retains MIME, HEAD, 206 and 416 behavior. Missing art still uses `/art/orbit.webp` in the song response.
- Direct redirects avoid routing full files through Render. A copied public URL can be replayed outside Saturn and consume bandwidth. Disabling redirects or deleting the Saturn record stops new Saturn access, but cannot revoke leaked URLs or browser caches. [Cloudinary invalidation](https://cloudinary.com/documentation/invalidate_cached_media_assets_on_the_cdn) can require enablement and has path/version constraints. Cached copies can persist for up to 30 days. [ImageKit purging](https://imagekit.io/docs/cdn-caching-and-purging) is separate from file deletion. No purge guarantees are assumed.
- [Cloudinary restricted delivery](https://cloudinary.com/documentation/control_access_to_media) can require authenticated assets and signed URLs. Ordinary signatures alone do not establish expiry. Advanced token/cookie access cannot be assumed on Free. [ImageKit security](https://imagekit.io/docs/media-delivery-basic-security) describes private assets and expiring signatures. Unsigned access must actually be restricted and plan eligibility checked. A backend proxy could enforce session checks but adds Render bandwidth, connection, range and latency costs and would still require protecting the origin. No final public delivery policy has been chosen.
- Delayed reporting, usage outside Saturn, copied links, provider changes, cache misses and other service limits remain risks. These controls cannot guarantee ₹0 billing. Leave switches off when entitlements, billing safeguards or remaining headroom are uncertain.

### Verification and Phase 2.4 gate

- [x] `backend/test/capacity.test.js` adds 18 tests. `backend/test/cloudMedia.test.js` injects synthetic usage into existing fixtures without changing assertions. Final `npm test` in `backend` passed **74/74** (56 existing, 18 new), zero failures or skips. Temporary MongoDB 8.3.16 databases and replica sets, Node 22.18.0, mock SDK transports and no real provider requests. `git diff --check` passed.
- Covered current SDK GET path and timeout, unsupported plans, malformed/expired reports, shared polling, exact thresholds, cross-artist reservations, lagging reports, exhaustion, uncertain uploads, aborted publication, failed cleanup, missing configuration, no GridFS fallback, hostile destinations, 307 GET/HEAD with Range, deletion, emergency shutdown, mixed storage and legacy byte ranges. No test followed a redirect to a real CDN. No live MIME, seeking, cache eviction or browser claims.
- [ ] **Stop for explicit Phase 2.4 approval.** Before live tests, authorize dedicated staging resources, accounts, test-only uploads/deletions and a delivery policy. Confirm isolated MongoDB replica set and provider identities, free entitlements, no billing or overages, actual usage periods and sharing across environments. Compare the current Cloudinary response to dashboard credits and counters. Verify ImageKit figures and checkpoint, remaining transfer/storage, API limits and any free restrictions on signatures or invalidation.
- [ ] With separate approval, use small authorized MP3, PCM WAV, AAC M4A and WebP fixtures. Verify actual response formats, canonical URLs, byte counts, duration, lookup identities, duplicate retries, failure compensation and delayed accounting. Test direct URL reuse, restrictions, cache purge/invalidation and post-delete access on those fixtures only. Keep all legacy originals.
- [ ] Test desktop Chrome and Safari plus iOS Safari and Android Chrome with the unchanged player. Follow GET and HEAD through 307. Inspect Range forwarding, 206/416, Content-Range, Content-Length, MIME, CORS, seeking, pause/resume, queue changes, missing covers, mixed GridFS playback and emergency rollback. Compare measured provider and Render traffic before any wider activation. Return staging switches to off. Production activation, any migration, Daily Mix persistence and external music-provider compliance remain separate decisions.

## Phase 2.3.4 | Protected storage and playback authorization foundation

Parent `051ff2d`, branch `feature/saturn-backend-v2`. No streaming gateway, Worker, playback route, player changes, migrations or new dependencies. No live media, database or Redis access during this phase. Earlier staging testing established that both signed recordings could still be delivered immediately after deletion. Treat provider signatures as persistent secrets.

### Storage and compatibility

- [x] `backend/services/cloudinary.js` uses video/authenticated for new audio. Local audio inspection and checksum validation precede the original-byte upload. Require matching name, size, format, duration, canonical account path, provider identity, version, compatible audio codec and no video track. AAC may return as MP4 with video/mp4. A future gateway must handle that MIME only after audio-only validation. Lookups request media metadata. Missing or inconsistent evidence fails closed and may require manual cleanup review. Provider responses alone do not independently verify remote bytes.
- [x] `backend/models/Song.js` and `backend/models/ArtistMedia.js` retain optional private delivery type and version through publication and recovery. Legacy missing types mean upload for old asset lookup and cleanup only. Existing journal and reference guards continue to protect committed songs. No backfill.
- [x] `backend/services/mediaRuntime.js` and `backend/routes/releases.js` require explicit protected upload activation. Authenticated audio never enters the legacy redirect path and returns 404 on the existing public route even if a GridFS copy exists. Unmarked legacy GridFS playback, previously public records and ImageKit cover delivery keep existing behavior. The internal signedOrigin helper disables SDK analytics, validates the expected song and version, and must never be used in client JSON, Location headers, caches or logs.

### Internal interface and controls

- [x] `backend/services/playbackAuthorization.js` exports a factory for trusted backend callers. issue({token, songId}) returns only a random permission and expiry. renew adds the existing permission and rotates it. reserve requires that permission and a separately supplied access JWT. Supply validated inclusive start/end offsets or head=true. The service reads the authoritative record and checks the verified account, role, active device session and asset identity. Legacy JWTs without sid need normal session renewal first. No guest policy has changed.
- [x] A random generation per session replaces the prior grant. One expiring Redis key per account holds at most the existing five session grants, bounded stream leases and a fixed 60-second request/byte window. GET plus atomic compare-and-set via EVAL, with bounded retries under contention. Redis errors deny authorization without changing discovery caching. Requests across devices share account limits. Leases persist across permission rotation. Call release() on completion or abort and stop transfers by the lease deadline. A gateway must enforce the admitted byte range, HEAD semantics and deadline. No stream is opened here.
- [x] `backend/services/deliveryBudget.js` atomically debits one request and the entire permitted response length (zero bytes for HEAD) before returning a lease. MongoDB collection media_delivery holds one majority-acknowledged document with at most 31 daily buckets, conservatively including the current and previous 30 UTC days. Redis loss cannot replenish this budget. No refunds on abort, stale grants or uncertain writes. Failed admissions may temporarily retain a Redis lease. This bounds authorized payloads, not protocol overhead, origin retries or overall provider consumption.
- [x] One active-user query and one Song lookup per operation, plus file length for GridFS. Reservations add one shared MongoDB update and a Redis recheck. Release uses another Redis read and conditional write. No duplicated JWT lookup within one call. Future edge integration must use an authenticated backend authorization interface. Keep database, general JWT and Cloudinary secrets confined to the backend. No client or edge code receives provider credentials.

### Defaults, rollback and next gate

- `backend/.env.example` documents SATURN_PROTECTED_UPLOADS=false (requires cloud mode and existing capacity checks), SATURN_PLAYBACK_ENABLED=false, SATURN_PLAYBACK_STOP=false. Invalid switch settings fail closed. SATURN_PLAYBACK_BYTES=0 and SATURN_PLAYBACK_REQUESTS=0 block admission until both budgets are explicitly set. Choose values below confirmed remaining provider and host capacity. REDIS_URL must identify an isolated Redis with EVAL support.
- Account defaults are SATURN_PLAYBACK_REQUESTS_PER_MINUTE=60, SATURN_PLAYBACK_BYTES_PER_MINUTE=6000000, SATURN_PLAYBACK_STREAMS=2 (maximum 32). SATURN_PLAYBACK_TTL_SECONDS=60 and SATURN_PLAYBACK_LEASE_SECONDS=90 (maximum 3600 each) are capped by access expiry. SATURN_PLAYBACK_REDIS_TIMEOUT_MS=1500 (maximum 10000).
- Rollback: set SATURN_PLAYBACK_STOP=true, SATURN_PLAYBACK_ENABLED=false, SATURN_PROTECTED_UPLOADS=false, SATURN_CDN_REDIRECTS=false and SATURN_CDN_EMERGENCY_STOP=true, then restart all processes. Use gridfs mode for explicitly approved local writes only. Preserve metadata, journals, ledger and originals. Never downgrade authenticated assets to public. Do not roll back to code that ignores protected dual references. New admissions can be stopped independently of existing guest playback. Already delivered bytes cannot be recalled.
- [ ] Keep disabled pending review. Verify real Redis scripting, timeout, eviction and concurrency behavior in approved isolation. Verify the strict provider response fields with authorized fixtures before enabling uploads. Confirm edge eligibility and browser authorization separately. A future gateway must enforce streaming cancellation, IP limits and revocation during active transfers. External promotional-content compliance remains unresolved.

### Verification

- [x] Final backend npm test passed **86/86**, including all 74 existing tests and 12 additions, with zero failures or skips. Used cached local MongoDB binaries and disposable databases, mock provider transports and a deterministic Redis test double. The Redis Lua script itself was not executed against a real server.
- [x] `backend/test/cloudMedia.test.js`, `backend/test/capacity.test.js` and `backend/test/playback.test.js` cover authenticated upload and recovery, signed origin structure, legacy handling, independent proof, session binding, expiration, renewal, revocation, deletion, concurrent byte/request admission, stream leases, emergency stop, storage failures and public response isolation. The initial playback fixture used a private session helper and was corrected to use the existing login function.

## Phase 2.3.5 | Local secure playback compatibility prototype

Based on `8eede109ddd0b85bbca54a36a69ea93a7825a79e`. Only `tools/playback-lab/{mock.cjs,client.js,worker.js,run.cjs}` and this log. No production imports, route, registration, UI, auth, guest policy, provider or environment changes. Disabled by isolation. This browser Service Worker is unrelated to Cloudflare Workers.

### Reproduction and scope

Use Node 22, installed Chrome and a disposable external Playwright 1.66.1 installation with Firefox and WebKit. No project dependencies changed. From the repository root in PowerShell, with the external test installation already present:

```powershell
$lab = Join-Path $env:TEMP 'saturn-235-8eede10'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $lab 'browsers'
$env:NODE_PATH = Join-Path $lab 'node_modules'
node tools/playback-lab/run.cjs
```

The harness starts two ephemeral HTTP origins on 127.0.0.1, launches disposable browser contexts and closes them and the servers afterward. It generates original mono 44.1 kHz PCM WAVs in RAM. The mock writes up to 16 KiB per 20 ms timer, subject to scheduling and backpressure. Separate ports exercise CORS with credentials omitted. They are same-site and do not reproduce actual Vercel/Render deployment. Autoplay is relaxed for automated desktop playback. No mobile gesture claims.

- Worker requests proof from the initiating controlled page on demand. Exact protected GET paths only, no query parameters. Separate in-memory mock bearer and track grant, one retry on expiration, Range forwarding, pull-based streaming, response-header allowlist, cancellation by tab. The mock uses forced expiry and reissue and does not execute real JWT or Redis logic.
- Blob path uses the same proof, bounded streaming read, strict length below 2,000,000 bytes, reused current selection, cancellation and URL revocation. The selected track may remain in browser memory. Already delivered audio cannot be revoked.
- Chrome initially reused buffered media on reselection of a stable URL. Each new selection now gets a fresh nonsecret path suffix, with no authority conveyed by the suffix. Pause/resume retains the current source. Never store that temporary path in playlists or history.
- Measurements below are single local samples under concurrent browser testing. Startup is play invocation to play promise resolution. Byte counters record gateway payload writes as observed from the runner, including in-flight bytes. Early stop was requested 150 ms after playback began. Heap is a noisy Chrome JS heap delta, excluding native decoder memory. No production estimates.

### Measured results

| Engine / transport | Start ms (500000 / 1000000 / 1999998 B) | Bytes at start | Bytes on early stop | Extra bytes during two seeks on largest | JS heap delta bytes |
| --- | --- | --- | --- | --- | --- |
| Chrome 159 worker | 378 / 386 / 384 | 245760 each | 344064 / 344064 / 327680 | 49152 | 28387 / 237015 / 13376 |
| Chrome 159 Blob | 964 / 1934 / 3850 | whole file | whole file | 0 | 1055674 / 2054067 / 4100239 |
| Firefox 162 worker | 62 / 46 / 47 | 32768 each | 131072 / 114688 / 114688 | 32768 | unavailable |
| Firefox 162 Blob | 911 / 1808 / 3783 | whole file | whole file | 0 | unavailable |

- [x] Chrome and Firefox passed play/pause, forward/back seeks, next/previous, automatic advance, shuffle/repeat, rapid switch cancellation, forced expiry/reissue, logout, revocation and explicit retry after an interrupted response. One grant POST, one audio GET and two OPTIONS per measured start. No extra transfer on reselect. Seeking run used three Chrome worker GETs, two Firefox worker GETs and one Blob GET each including the initial load. All 13 Blob URLs per supported engine were revoked. Exact 2000000-byte Blob rejected.
- [x] All three engines passed activation, 200/206/416 fetch checks, rejection outside route scope, missing proof, permission-only and unauthorized context checks, two-tab isolation, revocation and reload followed by explicit session restoration. Zero Cache Storage keys, localStorage items or IndexedDB databases inspected after reload. No gateway cookies or URL query credentials. Mock origin only, no provider URLs. Chrome CDP worker stop and subsequent authorized request passed. Firefox/WebKit process termination unverified. Tabs used distinct synthetic sessions.
- [!] Windows Playwright WebKit 27.2 played the HTTP WAV control but returned native media error 4 for both transports. Worker path generated zero protected transfers, Blob generated one. Unsupported capability recorded separately from successful HTTP checks. Do not infer Safari behavior. Home screen/background and lock-screen playback unverified because headless pages never became hidden. Real iPhone, Safari, MP3/AAC decoding, cross-site refresh and device memory remain outstanding.
- [x] Backend npm test passed 86/86 with no failures or skips, isolated MongoDB and mocked providers. No changes to production code.

### Decision and remaining gates

Prefer the worker when native playback is verified. Use authenticated Blob for compatible browsers only. Never downgrade failed authorization to a public path. Keep both isolated. Before integration, adapt the existing backend issue/renew/reserve interface to HTTP with independent proof, explicit expiry versus revocation responses, and no credentials in URLs. Renew before expiry or issue fresh after checking the active session. Coalesce overlapping grants, coordinate the single generation per sid across tabs, normalize open/suffix ranges, enforce lease deadlines, release on cancellation and reconcile reserved versus actual bytes. Full-response reservations currently remain charged even on early cancellation. Require exact CORS origins and header allowlists, client-bound worker messages, no-store and no redirects. Keep all provider signatures server-side. Resolve WebKit and real mobile controls before rollout.

Separate Redis integration plan pending approval: run a disposable loopback Redis instance using a unique namespace, with persistence off and isolated MongoDB. Exercise real EVAL compare-and-set races from multiple clients, lease caps, TTL rollover, grant replacement, aggregate exhaustion and stale releases. Inject disconnects and timeout before and after CAS, evict the exact session key under memory pressure, restart Redis and verify denial until reauthorization and no durable budget reset. Check discovery cache fallback independently. Destroy only disposable resources.

Rollback requires stopping the lab and closing its temporary browser profiles. No app switch or data restoration needed. Revert only this lab checkpoint if its files are no longer wanted. No live gateway, provider, player or Redis integration approved here.

## Phase 2.3.6 | Redis integration, accounting and browser hardening

Parent `110c9f7b1f4d120ef933e65c3570e307d552073d`. Local only. No gateway, production player, auth contract, guest policy, provider access, staging credentials, project packages or deployment changes. Protected features remain off by default.

### Real Redis and backend verification

- [x] Backend npm test **90/90**, zero failures/skips (86 baseline plus 4). Updated `backend/test/playback.test.js`. Separately ran `backend/integration/redisPlayback.cjs` against Redis 7.4.12 and a disposable MongoDB replica set. Approved official redis:7.4-alpine image, disposable Docker Desktop container, host 127.0.0.1:50393 only, tmpfs /data, no snapshots or append-only log. Verified container ID and label before removal. Removed only this container, left Docker images intact.
- [x] Actual Redis Lua CAS across two clients, generation races, shared stream limits, grant and lease expiry, stale grants, forced server pause (50 ms client deadline), simulated lost acknowledgement after real EVAL, real allkeys-lru eviction, disconnected client, independent catalog fallback with synthetic discovery, Docker restart, loss of permissions and persistence of MongoDB capacity all passed. Redis key eviction still loses short-window counters and active lease state. A new authorized session can rebuild that state. Never treat Redis alone as a durable spending limit.
- Reproduction requires approval for a new disposable container. Use Docker Desktop Linux engine, image redis:7.4-alpine, label saturn.temp=236-110c9f7, random 127.0.0.1 host mapping to 6379, tmpfs at /data and disabled persistence. Pass the Docker CLI path and full test container ID to node backend/integration/redisPlayback.cjs. Requires an empty instance. The suite intentionally forces eviction and restarts only the validated container. Never use a shared instance.

### Server-only contract

- [x] `backend/services/playbackAuthorization.js` adds an independent command deadline and optional 32-character lowercase hexadecimal tab IDs scoped to a verified account, current device session and independent permission. One generation per slot, default one slot per session with no tab parameter. Opt-in SATURN_PLAYBACK_TABS=2 through 8. Expired slots are pruned on access and account keys expire automatically. All tabs share request, byte and concurrency limits. Logout rejects further authorization across those tabs. Active streams still need gateway cancellation.
- [x] `backend/services/deliveryBudget.js` keeps a UUID hold and debits request, downstream range and full origin size atomically before any transfer. For HEAD both payload charges are zero. Older daily buckets conservatively initialize origin from historical bytes. The rolling 31-day ledger holds at most SATURN_PLAYBACK_MAX_PENDING=512 live settlement records by default (maximum 4096). SATURN_PLAYBACK_ORIGIN_BYTES defaults to SATURN_PLAYBACK_BYTES. See `backend/.env.example`.
- A trusted future gateway must call beginOrigin() before any upstream I/O and use lease.write(destination, buffer) for every downstream payload write. It counts bytes before socket handoff, including backpressure. On a known terminal outcome call finish() once all writes have stopped. The atomic hold removal prevents duplicate refunds. Verified cancellation before origin access can release both byte holds. After origin access retain the entire origin allowance even on partial delivery. Ambiguous outcomes use release() only, with no refund. Abandoned holds are pruned on subsequent admission without refund. No arbitrary client settlement or unverified remote gateway reports. A retry needs its own reservation. Request and short-window throttling charges remain conservative.
- 100-byte test with 24 queued downstream bytes settled at 24 downstream and 100 origin. Concurrent independent settlements applied exactly once. Full-size origin charging per range is deliberately conservative and can reduce available plays. Ledger work scales with live holds, bounded by configuration. No live gateway transport or cross-system atomic commit is claimed.

### Browser lab

`tools/playback-lab/fixtures.ps1` generates original tones, MP3 and M4A via Windows Media Foundation, plus a one-day self-signed loopback TLS certificate in a fresh temp folder. Use Windows PowerShell from the repo root with Git for Windows OpenSSL and the external Playwright setup above. Pass the printed directory to `node tools/playback-lab/formats.cjs`. Changes to `client.js` and `mock.cjs` add MIME-aware Blob handling and a loopback-only cookie route. The mock uses a Secure, HttpOnly, SameSite=Strict cookie scoped to /native/. The independent binding request precedes timing. Synthetic public codec controls are lab-only. Do not deploy the mock or its certificate settings.

- [x] Both run.cjs and formats.cjs completed. Chrome 159 and Firefox 162 played, paused, sought forward/back and resumed on all three transports. Measured final single samples below show startup ms / bytes written by mock at playback start. Concurrent headless runs, local throttling, no production estimates. Worker and Blob include grant acquisition. Cookie measurements exclude initial binding.

| Browser and recording | Worker | Blob | Same-origin cookie |
| --- | --- | --- | --- |
| Chrome MP3 254801 B | 114 / 65536 | 558 / 254801 | 116 / 81920 |
| Chrome AAC 260087 B audio/mp4 | 170 / 129015 | 572 / 260087 | 210 / 161783 |
| Chrome AAC video/mp4 | 239 / 161783 | 539 / 260087 | 159 / 145399 |
| Firefox MP3 | 65 / 32768 | 505 / 254801 | 63 / 32768 |
| Firefox AAC audio/mp4 | 486 / 260087 | 486 / 260087 | 465 / 260087 |
| Firefox AAC video/mp4 | 507 / 260087 | 484 / 260087 | 471 / 260087 |

- [!] Windows Playwright WebKit 27.2 played identical plain HTTP WAV, MP3 and M4A controls. Native self-signed HTTPS controls failed without an HTTP media request. Worker and cookie playback failed before authorized transfers, Blob downloaded fully and failed with media error 4. Both MP4 MIME variants failed. Direct worker fetch produced 206 and correct MIME/length on all engines. Unauthorized and revoked cookie requests were refused. Results point to Windows native media loading/TLS and Blob handling limitations, with no single root cause proven. Browser TLS exceptions are confined to temporary test contexts. No iPhone results.
- Prefer native cookie delivery if an approved same-origin gateway exists. Otherwise retain the worker candidate for cross-origin authorization. Blob remains a tested Chrome/Firefox fallback only. Firefox downloaded this AAC fixture in full even with ranges. Test optimized MP4 layout separately before generalizing.
- Next gate: use isolated trusted HTTPS and synthetic fixtures only on an authorized physical iPhone. Restrict firewall access to the device on a private network, no public tunnels or production credentials. Use a certificate valid for the test hostname, explicit user gestures, real Safari normal/private modes and Web Inspector. Compare direct controls first, then ranges, two-tab revocation, lock screen, foreground, seeks and interrupted recovery. Remove temporary trust and close the listener afterward.
- Rollback: stop lab processes, discard temporary profiles, keep playback disabled and tab limit one. Do not run the older ledger writer against active holds. Drain leases and preserve origin and downstream totals before any downgrade. Stop for review before live gateway or player work.

## Phase 2.3.7 — Physical Safari verification complete

- [x] Based on `5940b4c`. Only `tools/playback-lab/` and this log changed. Shared the mock Range responder in `mock.cjs`. Extended `fixtures.ps1` with optional private IP generation via `certificate.cjs`. Added `mobile.cjs`, `mobile.html`, `mobile.js`, `mobile-smoke.cjs` and [the iPhone runbook](tools/playback-lab/IPHONE.md).
- [x] Generated original MP3 (254801 B), AAC/M4A (260087 B) and in-memory WAV (1411244 B). OpenSSL verified loopback IP and server purpose. Headless desktop Chrome on approved random loopback HTTPS passed 12/12 format and transport combinations including seeking, pause/resume and track changes. Protected probes passed missing proof 403, forced expiry 401 and renewal 206. Two paired tabs lost authorization after logout. Browser certificate exceptions applied only in the smoke test. Listener closed and generated test folder removed. JS syntax and six PowerShell snippets checked.
- [x] [iPhone 15 Plus results](tools/playback-lab/SAFARI-RESULTS.md) — 12/12 combinations played. Startup ms for MP3, AAC/M4A, WAV respectively were plain 251/575/118, Worker 138/796/313, cookie 120/587/152 and Blob 683/833/2840. All protected transports passed short background, lock-screen and media-control tests.
- [x] Server body bytes for plain and cookie were 254803/260089/1411246, Blob 254801/260087/1411244 and Worker WAV 1427630. Repeated requests prevented isolating Worker MP3 and AAC per-play totals. Provider consumption was not measured.
- [x] Protected probes passed 206 authorized, 403 missing proof, 401 expired and 206 renewed. Cookie natural expiry, independent two-tab permissions and cross-tab logout with renewal denial passed. Already buffered bytes cannot be recalled.
- [x] Listener exited, port closed, phone-only rule absent in both stores, other compared rule settings unchanged, firewall enabled and Public profile unchanged. Developer confirmed iPhone certificate removal. Verified temporary laptop key, certificates, fixtures and directory removed.
- [x] Isolated backend npm test rerun with cached MongoDB 8.3.16 and disposable fixtures passed 90/90 in 32.075 s, zero skips or failures. Lab source and artifact checks passed.
- Prefer native secure cookies, then Worker, then Blob. Preserve authenticated Cloudinary storage, GridFS and original player. No cloud activation or delivery changes. Private browsing, physical track changes, interrupted networks, sustained playback, real sessions and origin, deployment topology, ₹0 capacity and provider compliance remain open. Stop before Phase 2.3.8.

## Phase 2.3.8 — Capped Express gateway and browser Service Worker

Parent `6359d6f`. Option A approved. Local implementation only. Protected delivery and cloud uploads stay disabled. No production readiness or provider capacity claim.

- [x] `backend/app.js`, `routes/releases.js`, `routes/playback.js` (under backend) retain stable release URLs. Direct protected media stays 404, with an opt-in response marker. Exact frontend origins only. POST /api/playback/:id/grant needs an existing bearer JWT and active sid. GET/HEAD /api/playback/:id/audio also need X-Playback. No query credentials, redirects, arbitrary origin input, provider headers or signed URLs in responses. A playback-only 240/minute IP limit protects the routes.
- [x] `backend/services/playbackAuthorization.js` and `deliveryBudget.js` validate single inclusive, open and suffix byte ranges against authoritative sizes. Invalid authorized ranges return 416. HEAD uses metadata and counts one admission without payload. Each GET reserves one full origin file plus requested downstream bytes before I/O. Origin remains fully charged after opening, even on cancellation. Trusted local metering settles unwritten downstream bytes once. Ambiguous debits remain conservative. Redis leases and durable outstanding holds bound concurrent transfers per account. Redis loss denies protected delivery. The gateway includes the entire partially overlapping first day of a rolling 31-day window (up to 32 UTC buckets).
- [x] Backpressure, disconnect cancellation, hard deadlines and session, asset, role and generation rechecks before sending origin data and about once a second during longer transfers. One monitor read cycle uses a Redis GET and two Mongo reads. Invalidation is bounded by polling and store deadlines. Already handed-off bytes cannot be recalled. The earliest permission, JWT or lease deadline can interrupt slow responses.
- [x] `frontend/src/context/AudioContext.jsx` delegates source assignment, start and cleanup to `frontend/src/utils/protectedPlayback.js`. The opt-in `frontend/public/saturn-playback.js` only intercepts virtual release paths. Proof is supplied by the selecting tab over MessageChannel. Media and grant fetches omit cookies, disable caching and refuse redirects. Range requests refresh a nearly expired permission with a new grant. The worker never renews login credentials. Existing app token rotation can be reused for the same sid. Guest and Apple sources retain their original paths. No UI, playlist, RBAC, authentication, discovery or upload workflow changes.
- [x] Render Express retains server-only signing. Browser Service Worker is primary for the separate origins. Native cookies remain a future first-party candidate. No Blob fallback added because progressive playback worked. No Cloudflare Worker or Vercel media proxy.

### Configuration and rollback

- See both `.env.example` files. No real environment changes. Before any future activation verify free-plan eligibility, no billing/overages and available Render workspace and Cloudinary shared credit headroom after non-audio traffic, other reservations and margin. Also check Redis and Mongo capacity. No automatic dashboard access. Keep delivery off if any figure is uncertain.
- `SATURN_PLAYBACK_CAPACITY_JSON` must contain a manually verified JSON object. Fields are backend (exact BACKEND_URL), cloud (exact CLOUDINARY_CLOUD_NAME), verifiedAt (UTC ISO string with milliseconds, less than 24 hours old), noOverages (boolean true), renderBytes and cloudBytes (integer safe remaining allocations at least the configured independent budgets). Expired, mismatched, missing or insufficient values deny access. Never predate or forecast verification. Renewing this statement does not clear usage. This is an operator assertion, not real-time provider enforcement.
- Require valid FRONTEND_URL, BACKEND_URL, REDIS_URL, existing session secrets, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET server-side. Explicit SATURN_PLAYBACK_BYTES initial 500000000, SATURN_PLAYBACK_ORIGIN_BYTES and SATURN_PLAYBACK_REQUESTS independently positive only after approval. Keep SATURN_PROTECTED_UPLOADS=false and SATURN_CDN_REDIRECTS=false. Future activation requires SATURN_PLAYBACK_ENABLED=true and SATURN_PLAYBACK_STOP=false. Build the HTTPS frontend with VITE_API_URL pointing to the trusted API origin and VITE_PROTECTED_PLAYBACK=true only after backend verification. For separate tab generations pair VITE_PLAYBACK_TABS=true with SATURN_PLAYBACK_TABS=2 through 8. Otherwise a fresh grant supersedes the previous device grant.
- 500 MB admits roughly 250 complete 2 MB payloads, or 1,000 at 500 KB, before extra ranges, retries and independent caps. For four GET ranges at 2 MB, allow 8 MB of origin budget per play. Request ceilings cover admitted media transfers, not all service traffic. HTTP overhead, other users of shared infrastructure and plan changes cannot be controlled by this ledger. Capacity exhaustion blocks protected playback only. Do not count on unlimited free hosting.
- Emergency stop: set SATURN_PLAYBACK_STOP=true and restart all API processes. Disable SATURN_PLAYBACK_ENABLED and rebuild with VITE_PROTECTED_PLAYBACK=false. Old workers cannot obtain new grants. Preserve the ledger, sessions, storage metadata and GridFS originals. Do not enable public audio redirects.

### Verification and limits

- [x] `backend/test/playback.test.js` and `backend/integration/browserPlayback.cjs`. First consolidated run passed all 90 existing tests and five new HTTP tests. The optional browser case initially called a private clear helper. Corrected to the public forget action. Firefox with all storage disabled could not register the worker. With third-party cookies blocked and first-party storage available, Chrome and Firefox passed cross-site playback and seeking, copied URL denial, missing token denial and GridFS compatibility. Two additional tests cover client abort and live emergency stop. Final focused run passed 9/9 including these checks. Across runs 98 distinct tests passed. No repeated full cycle.
- Reproduce with cached MongoDB binary, MONGOMS_RUNTIME_DOWNLOAD=false, SATURN_BROWSER_TEST=1, NODE_PATH and PLAYWRIGHT_BROWSERS_PATH pointing to the existing temporary Playwright setup, then npm test in backend. Browser fixture uses the real AudioProvider, browser worker and gateway on localhost and 127.0.0.1, generated WAV, fake Redis and mocked Cloudinary. No provider traffic. Frontend npm run build passed with inert origin and feature off. Worker artifact verified.
- [ ] No live or staging activation. First-party worker storage, secure context and active access JWT required. Login refresh still depends on existing auth policy. Real cross-site iPhone Safari, deployed CORS, slow networks, long playback, provider metering and shared capacity remain unverified. Prior iPhone results used the standalone laboratory. External promotional-content compliance remains separate. Stop for review.

## Phase 2.4 — Live desktop staging, 24 December 2026

Parent `7dfe33e`. **Partial verification. AAC publication blocked.** The developer approved bounded staging operations, then limited additional audio attempts, and skipped phone testing. No more retries authorized. No hosted activation, production connection, provider upgrade or migration.

### Safety and scope

- `backend/integration/stagingPreflight.cjs` reads only the two staging files and checks loopback origins, disabled defaults, SRV target, authenticated staging-only readWrite role and provider reports. Running it contacts staging Atlas and Cloudinary read-only. Redis isolation must be confirmed separately. The actual run verified saturn_staging and saturn_staging_user, development mode and localhost ports 5000/5173. Operator confirmed dedicated saturn-staging Upstash. The staging files were left intact. Existing extra settings are not evidence of activation. Missing playback keys default off.
- Temporary process settings only. `backend/routes/playback.js` uses localBytes instead of renderBytes exclusively for a non-Render development request with loopback socket endpoints on port 5000 and the exact local backend origin. Local allowance 50,000,000 downstream bytes, 100,000,000 origin bytes, 150 admissions and two concurrent leases. Hosted verification still requires Render headroom. No hosted statement generated.
- Real HTTPS provider calls, isolated users with generated passwords, test-only login, local Vite frontend and Express backend. Temporary test orchestration stayed outside the repository. No new persisted keys, tokens, pairing information or generated media.

### Outcomes

- [x] Staging login, refresh rotation, artist enablement, owner listing, listener deletion denial, likes and playlist additions, log-play, local search and Daily Mix inclusion. No assertion about external chart availability or real email delivery.
- [x] Synthetic GridFS byte range matched. No pre-existing staging legacy songs. HTTP 413 at exactly 2,000,000 audio bytes and 100,001 cover bytes. 100,000-byte PNG input produced a 154-byte WebP. Verified ImageKit ID, path, MIME, size and dimensions. Cover metadata retrieval initially rejected the returned timestamp query. `backend/services/imagekit.js` now accepts only an exact updatedAt match on lookup. Verified absence after deletion.
- [x] `backend/services/cloudinary.js` checks authenticated signed metadata URLs against the SDK, stores a canonical unsigned internal reference, accepts flat codec metadata and requires a separate matching audio-only lookup for ambiguous upload descriptors. Early MP3 acknowledgments were rejected. Reconciled the initial journal by exact identity, creation time and checksum. Corrected MP3 publishing, private references and ownership passed. Two final synthetic MP3 releases using the same source bytes streamed byte-for-byte. Two retained releases plus a reserved third slot rejected a fourth with 409. Three simultaneously published cloud tracks were not demonstrated.
- [!] Real AAC/M4A returned authenticated MP4 with an AAC codec and an ambiguous video descriptor. Independent metadata did not confirm both has_audio=true and has_video=false. The final attempt failed closed with 500. No AAC playback claim. Do not retry without separate approval. Next investigation should capture sanitized flag presence and distinguish absent flags from conflicting evidence before considering another trusted proof of audio-only content.
- [x] Actual Upstash authorization, missing proof and wrong-account denial, forced short TTL expiry, two of three concurrent reservations, downstream denial, health endpoint after denial, emergency stop and logout revocation. Final persistent ledger 18 admissions, 4,030,911 downstream body bytes, 4,076,816 origin debits and zero holds. This is metered traffic, not provider billing.
- [x] Chrome and Firefox on different localhost ports played protected MP3s through the existing Studio and player. Seek, pause/resume, next/previous and control toggles passed. Corrected a browser test locator from button to link, then verified the two-item queue, shuffle transition and repeat restart. Browser runs used synthetic sessions. Different ports are cross-origin but same-site. Physical Safari skipped by request. No claim for deployed cross-site playback.
- [x] Cloudinary Free usage validation returned about 24.807 credits headroom after cleanup, subject to reporting lag. ImageKit attestation from Dec 23 remained valid with 3,000,000 storage and 19,999,979,800 bandwidth bytes remaining at that reading. Atlas final staging data 2,358 bytes and indexes 901,120 bytes. Operator's previous cluster headroom about 510 MB. Upstash INFO command counters 36 to 389 are not monthly billing counters. Previous operator figures 499,770 commands, ~9.999 GB traffic and ~249.6 MB storage remaining. No fresh account-wide Atlas/Upstash dashboard or Render reading.
- [x] Removed test releases, fixture GridFS data, temporary users, playlists, artist journals and playback keys. Verified no remaining pending artist operations or delivery holds. Verified published provider asset absence by lookup, including the corrected ImageKit reconciliation. Failed upload cleanup also used provider deletion acknowledgments. No global cleanup or claim of immediate CDN cache revocation. Preserved accounting and normal discovery TTLs. Loopback processes exited, ports 5000/5173/8443 closed, temporary files removed. No firewall or trust changes.
- [x] Isolated default regression baseline 97/97. Added two provider regression cases and a hosted local-budget rejection assertion in `backend/test/cloudMedia.test.js` and `backend/test/playback.test.js`. Final affected tests 42/42. No repeated isolated browser lab. Keep hosted delivery and uploads off. Stop for review.

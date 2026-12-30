# Saturn Music deployment and rollback

## Current production

| Component | Current role |
| --- | --- |
| Vercel | React frontend built by Vite |
| Hostless | Primary Express API |
| MongoDB Atlas | Application data, metadata and active GridFS storage for artist audio and artwork |
| Upstash Redis | Discovery and Daily Mix caching |
| Brevo | Signup verification links and password reset emails |
| Cloudinary and ImageKit | Implemented adapters for authenticated MP3 audio and WebP artwork, both inactive |
| Render | Deferred manual failover, currently unprepared for immediate use |

The Hostless migration and 11 production smoke checks were reported successful. Historical results in [PROGRESS.md](PROGRESS.md) describe earlier environments. Protected playback and cloud uploads remain off. No media migration is part of a routine release.

## Configuration

Use the sanitized [backend](backend/.env.example) and [frontend](frontend/.env.example) templates as references. Keep real environment files local and hosted secrets in the appropriate host settings. Never include secrets in Git, logs or public Vite variables.

- **Hostless** runs from `backend`. Use the tested Node 22.x runtime, install with `npm ci --omit=dev`, start with `npm start` and accept the host-provided `PORT`. The health path `/api/health` reports MongoDB connection readiness only. Never host the demo entry point.
- Set NODE_ENV=production. Retain MONGO_URI with the existing database, distinct JWT_SECRET and REFRESH_TOKEN_SECRET, BREVO_API_KEY and verified EMAIL_USER. FRONTEND_URL is the exact Vercel HTTPS origin. BACKEND_URL is the exact Hostless HTTPS origin. Neither takes a path, trailing slash or /api. Leave EXTRA_FRONTEND_ORIGINS empty unless explicitly approving additional comma-separated exact trusted origins. ITUNES_COUNTRY is optional, two letters, default US.
- **Vercel** builds the Vite project in `frontend`. Install with `npm ci --include=dev`, build with `npm run build` and serve `dist`. Set `VITE_API_URL` to the same origin as `BACKEND_URL`. Keep `VITE_PROTECTED_PLAYBACK` and `VITE_PLAYBACK_TABS` off. Rebuild for changes. Keep preview environments isolated. Retain the SPA rewrite in `vercel.json`. Verify that `/saturn-playback.js` returns JavaScript before enabling the worker.
- The current GridFS configuration uses SATURN_MEDIA_UPLOAD_MODE=gridfs, SATURN_MEDIA_MAX_BYTES=268435456 or a smaller positive ceiling, SATURN_PROTECTED_UPLOADS=false, SATURN_CDN_REDIRECTS=false, SATURN_CDN_EMERGENCY_STOP=false, SATURN_PLAYBACK_ENABLED=false and SATURN_PLAYBACK_STOP=false. Leave optional cloud secrets and attestations unset until required. Origin and request budgets default to zero. Use backend/.env.example for remaining limits. No separate Redis host, port, REST token, email password or Vite provider credentials are consumed.
- Use the private Upstash TLS connection URL for `REDIS_URL`. Discovery can fall back to local caching and provider requests during outages. Protected playback requires working Redis authorization and fails closed. Before enabling that feature, verify TLS, authentication, Lua support and command headroom in an approved isolated environment.
- Atlas must support transactions and majority writes. Verify Mongoose index creation permissions and actual indexes before traffic. Check unique users.email, songs.owner, songs.createdAt descending plus _id descending, playlists unique (user,isLikes) partial on isLikes=true and dailymixes.expiresAt TTL 0. Retain GridFS media.files and media.chunks indexes. Artist journal, daily snapshots and media_capacity/media_delivery use unique _id. Collections initialize on demand. No backfill, index drops, GridFS migration or ledger resets.

## Signup and reset rollout

The production table describes the existing deployment. This branch changes new signups to email codes using the existing MongoDB connection and Brevo. Signup, legacy links, login and password reset work during Redis outages. Before rollout, verify Brevo delivery, clock agreement and permission to create the `signup_challenges` collection and its indexes. Verify the unique `_id` index and the single-field TTL index on `purgeAt` with `expireAfterSeconds` set to zero.

Each email digest has one record. The code expires 15 minutes after signup, even if MongoDB has not deleted the record. A successful verification or fifth miss removes the pending registration and code digests. The send history remains until 15 minutes after the last send to enforce the rolling limit across new challenges. MongoDB reclaims records asynchronously. Signup fails closed if the database cannot confirm a challenge operation.

For an approved rollout, publish the compatible frontend first. It accepts the existing link-signup response as well as the new challenge response. Check the signup page after refreshing the client, then roll out the API. Older frontend builds cannot complete a code challenge. Preserve distinct signing keys and the unique email index. Check listener and artist registration, resend, legacy links, reset and session revocation.

The new API accepts previously issued plaintext reset codes only until their original expiry. For rollback, restore the link-based API before the older frontend. Pending signup challenges must be restarted and users with a digest-backed reset may need a fresh code. No change to the stored passwords of existing accounts is required.

## Release checks

For an approved release, retain the previous working frontend and API deployment identifiers, configuration revisions and a recoverable backup privately. Run the [local regression checks](README.md#local-regression-checks) first.

1. Resolve [Apple promotional terms](https://performance-partners.apple.com/search-api). Artwork and previews must promote the corresponding store item with a nearby approved direct purchase badge and preview credit “provided courtesy of iTunes”. Stream previews only. No saving, downloading, caching audio, video synchronization, independent entertainment or unrelated promotion. Current unbranded cards, mixes and continuous playback need a compliant approved design or separate rights before release. Preserve saved references. Verify artist rights separately.
2. Verify current free allowances for Hostless compute and transfer, Vercel builds and transfer, Atlas storage including indexes, Upstash commands and traffic, and Brevo sends. Allow for retries, reporting delays and non-media use. Check provider terms and exclude paid upgrades or billable overages.
3. For signup, follow the frontend-first sequence above. For an ordinary API-first release, keep cloud switches off. Check health 200, exact credentialed CORS, unauthorized playlists and daily-mix 401, existing account, playlist, likes, recommendations, search, GridFS seeking and unrelated-origin denial. Verify loading and Retry feedback without resubmitting writes. Promote the matching web build if still pending. Reload /studio, check signup, real mail verification, password reset, refresh after 15 minutes, two-tab logout, queue, seek, repeat, shuffle, play history and stable Daily Mix. Use approved accounts only.

## Optional verification

- From the repository root, run `node --test --test-concurrency=1 backend/test/signupOtp.test.js backend/test/signupAvailability.test.js` for isolated signup checks using disposable MongoDB, mocked email and simulated cache outages. No Redis server is needed.
- With Playwright and Chrome available, `node qa/check-recovery.cjs` exercises signup and recovery against a local `frontend/dist` build with intercepted requests.
- `node qa/replay-recovery.mjs` compares local and historical request behavior using mocked requests and virtual time. Run it from the repository root with the referenced commits available.
- `qa/check-jwt-upgrade.cjs` requires a separate legacy checkout and a disposable local database. See the script header for the checkout argument.
- The opt-in backend browser test requires `SATURN_BROWSER_TEST=1`, externally available Playwright, Chrome and Firefox, plus the frontend dependencies. See `backend/integration/browserPlayback.cjs` and the setup notes in `PROGRESS.md`.
- Reserve `backend/integration/redisPlayback.cjs` for a disposable local Redis instance. `backend/integration/stagingPreflight.cjs` reads both staging files and contacts staging Atlas and Cloudinary. `qa/check-api.cjs` contacts the supplied API and can trigger catalogue requests. These checks are separate from the default offline suites and need appropriate access.

## Future cloud media checks

Cloud delivery requires separate approval and isolated staging verification. The current gateway still reads the legacy `renderBytes` field for every hosted request. Verify the Hostless capacity contract and actual available headroom before activation. Historical Render measurements cannot establish Hostless capacity. Verify guest access, browser support, ranges, streaming and disconnect handling before changing existing public GridFS delivery.

1. Validate protected delivery in staging. Set REDIS_URL and server-only CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET. Set positive SATURN_PLAYBACK_REQUESTS, SATURN_PLAYBACK_ORIGIN_BYTES and SATURN_PLAYBACK_BYTES (initial maximum 500000000 downstream over 31 days). Include overhead outside the body-byte ledger. Origin can debit an entire file per Range. SATURN_PLAYBACK_CAPACITY_JSON requires backend and cloud matching the configured origin and cloud name, noOverages=true, numeric renderBytes and cloudBytes covering respective allocations, verifiedAt from actual verification in UTC ISO milliseconds ending Z, younger than 24 hours. Renew only after rechecking. Set SATURN_PLAYBACK_ENABLED=true then build with VITE_PROTECTED_PLAYBACK=true. Leave tabs at 1 unless coordinated with VITE_PLAYBACK_TABS=true and SATURN_PLAYBACK_TABS=2 through 8.
2. Test new cloud uploads last, once both playback and artwork delivery are ready. Add IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT (https://ik.imagekit.io/ID without trailing slash), IMAGEKIT_CAPACITY_JSON with plan "Forever Free", matching endpoint, verifiedAt in the same format under seven days old, integer used storageBytes and bandwidthBytes and totals storageLimitBytes and bandwidthLimitBytes. Cloudinary usage checked automatically. Admission requires projected usage below 70% of each tracked limit. Use SATURN_MEDIA_UPLOAD_MODE=cloud and SATURN_PROTECTED_UPLOADS=true together. Enable SATURN_CDN_REDIRECTS only after checking artwork delivery and inventorying any legacy public assets. Authenticated audio never redirects. Test approved MP3, WebP, quota, deletion and ledger settlement in staging. AAC/M4A cloud publishing remains deferred.

### Physical Safari check

Use the actual integrated frontend and API on separately approved isolated HTTPS sites matching the cross-site topology, never a public tunnel or production data. Use a disposable account and authorized staging MP3. In normal iPhone Safari with default privacy settings sign in, play and seek, pause and resume, lock briefly, return, skip and confirm Range 206. After access expiry trigger a protected API call and verify refresh and another play. Check copied worker URL denial in another tab, then logout and verify new requests fail. Record only status codes, timings and symptoms. Remove test data by exact ID after approval. Worker requests omit cookies but account renewal depends on Secure HttpOnly SameSite=None Partitioned cookies. [WebKit CHIPS support](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/) alone cannot establish compatibility. Hold if storage, renewal or worker control fails.

## Rollback and manual failover

For a normal release rollback, restore the last compatible Hostless API and Vercel frontend with their matching configuration. Repeat the account, library and GridFS playback checks. Preserve database contents and signing keys.

Render is a deferred recovery option. There is no automatic switchover or ready standby. Before a separately approved manual cutover, prepare a compatible backend revision, verify free capacity and network access, provision the private service settings, and validate the new API origin, CORS and session behavior. A change of API origin requires a matching Vercel build and may require a fresh login. Verify the smoke checks before relying on Render.

### Future protected media rollback

Set SATURN_PLAYBACK_STOP=true, SATURN_CDN_EMERGENCY_STOP=true and SATURN_PROTECTED_UPLOADS=false with cloud mode retained to block uploads. Restart all API instances. Disable SATURN_PLAYBACK_ENABLED and SATURN_CDN_REDIRECTS. Verify denied grants, uploads and protected audio plus healthy unrelated endpoints. Previously buffered bytes and issued CDN links cannot be recalled. Restore the last compatible Vercel build with worker flags off, reload clients and check worker control. Restore only an API version that honors protected assets, reservations and current sessions. Older versions cannot read sealed signup links, so allow 15 minutes or reissue links. Returning to gridfs enables local uploads. Preserve all media, journals, ledgers, IDs and signing keys. Never restore public audio fallback.

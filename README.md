# Saturn Music

Saturn Music combines Apple’s iTunes previews with full tracks published by artists. The React frontend runs on Vercel and the Express API runs on Hostless. MongoDB Atlas stores application data and uploaded media in GridFS. Upstash Redis caches discovery results and Daily Mix snapshots. Brevo delivers signup verification links and password reset codes.

Cloudinary audio storage, ImageKit cover storage and protected playback are implemented but inactive in production. Render is a deferred manual failover option and is not configured for immediate use. See [deployment and rollback](DEPLOY.md) for the current configuration, release checks and remaining cloud media work.

## Signup and recovery on this branch

New listeners and artists verify signup with a six-digit email code. MongoDB stores signup challenges and Brevo delivers the codes. Signup, login and password reset work without Redis. Previously issued verification links remain valid until their signed deadline. The API creates the account only after verification.

Signup codes expire 15 minutes after registration starts. Wait 60 seconds between sends. Each challenge allows three resends and five incorrect attempts in total. Requesting another code replaces the previous one. Password reset uses a separate ten-minute code with a 60-second cooldown and five incorrect attempts per account across active resends. New and replacement passwords must fit within 72 UTF-8 bytes. Existing logins are unchanged.

## Try locally

Use Node.js 22.18.0 and npm for the tested local workflow. From the repository root, install both projects from their lockfiles on first setup. Leave `VITE_API_URL` empty for the demo, including in any local Vite environment file. A configured origin directs the built client to that API even when the page is served locally.

```sh
npm run setup
npm run demo
```

Open [the local app](http://127.0.0.1:3000). The first launch downloads a MongoDB executable. The demo stores its own local data under `.saturn-demo/`. It uses real iTunes data and requires an internet connection for Apple content. There are no bundled songs. You can still publish and play your own music if Apple is offline.

Only use test credentials in demo mode. Signup and password reset codes appear on screen. The demo stores challenges in its local MongoDB instance, binds to loopback and refuses to run in production. Production email goes through Brevo.

For separate development servers, use an isolated MongoDB replica set and development-only credentials. Copy `backend/.env.example` to `backend/.env` and configure it for local use. The backend loads `.env` from its working directory. Vite loads `.env.staging` only in staging mode. Run `npm run dev --prefix backend` and `npm run dev --prefix frontend` in separate terminals. Vite proxies requests to the local API on port 5000 unless you set `VITE_API_URL`. The local development site runs on port 5173.

## Listening and publishing

- Guests can search, explore genres and play music. Signed-in listeners have playlists, likes and a personal Daily Mix. Recently played tracks are saved per account on the current browser.
- Sign up as an artist or choose **Upload → Enable artist access** from a verified listener account. This one-way upgrade keeps the account ID and library. Your username is the public artist name.
- In **Artist Studio**, select **Upload track**, add audio and optional cover art, preview the release and confirm you have publishing rights. Published tracks appear in New releases, search and mixes. Only their owner can remove them.
- Maximum three retained uploads per artist including reservations. Audio must be below 2,000,000 bytes. GridFS accepts MP3, PCM WAV or AAC M4A. Cloud admission accepts MP3 only. JPEG, PNG or WebP covers must fit 100,000 bytes before and after WebP processing.
- Each verified artist has a limit of 25 upload attempts per hour per server. Artist media is public and stored in MongoDB GridFS. Removing a release also removes saved copies from database playlists and likes. Previously downloaded files and items in open browser queues may persist.
- Press Ctrl+K or ⌘K to search, Space to play or pause when the page has focus and Esc to close dialogs. Tap the current song on mobile for the full player. Motion respects reduced-motion preferences.

## Where the music comes from

| View | Data source |
| --- | --- |
| Trending | Apple’s Top Songs feed for the configured storefront. Entries without playable previews are skipped. |
| New releases | The latest 50 artist uploads from MongoDB. |
| Search | iTunes Search plus matching uploaded titles, artists, albums and genres. |
| Daily Mix | Up to 20 distinct tracks. The last two artists in the listener’s history influence the mix. Chart tracks and new uploads supply discovery and cold starts. |
| Featured mixes and genres | Derived from live chart data, recent releases and the listener’s mix. |
| Liked Songs | A dedicated system playlist kept separate from older user-created playlists of the same name. |

The server caches Apple search results for an hour, chart data for 15 minutes and personalized Apple results for up to a day. Keys include the storefront. Daily Mix snapshots use listener ID and six-hour IST windows starting at midnight, 06:00, noon and 18:00. Plays influence future windows. Local releases are rechecked on every mix read.

See [release checks](DEPLOY.md#release-checks) for the outstanding Apple promotional compliance review.

## Session compatibility

Use separate existing signing keys for access and refresh JWTs. The API accepts active original sessions and migrates their cookies on renewal. A verified device gets an access token for up to 15 minutes and a single-use refresh cookie with a fixed seven-day deadline. Session checks enforce logout and password reset on subsequent protected requests. The browser shares refresh work across tabs when Web Locks are available. New refresh tokens are stored as digests. Original entries migrate when used and may remain in the existing array until renewed, removed or evicted.

The API uses secure, HttpOnly, partitioned cookies on HTTPS. A browser that rejects cross-site cookies and lacks partitioned cookie support may require a new login. Check the actual domains and target browsers before promoting the UI.

## Local regression checks

Run these from the repository root with the local API setting described above. The root test script runs the backend suite. The frontend uses Node’s built-in test runner.

```sh
npm test
npm test --prefix frontend
npm run build
```

Backend tests use temporary local MongoDB instances and mocked external services. For offline testing, point `MONGOMS_SYSTEM_BINARY` at a local MongoDB executable and disable downloads with `MONGOMS_RUNTIME_DOWNLOAD=false`. Leave `SATURN_BROWSER_TEST` unset for the default suite. The frontend tests cover artwork selection, session renewal, cancellation and recovery. The build writes to `frontend/dist/`.

See [optional verification](DEPLOY.md#optional-verification) before running integration or hosted checks. [PROGRESS.md](PROGRESS.md) records historical results and earlier hosting assumptions.

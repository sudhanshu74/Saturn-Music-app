# Saturn Music

Saturn combines Apple’s iTunes previews with full tracks published by artists. The React frontend can be deployed on Vercel and the Express API on Render. MongoDB stores accounts, playlists, listening preferences and original media. Redis is optional.

**Upgrading an existing installation?** Follow [DEPLOY.md](DEPLOY.md) for branch, host settings, deployment order, smoke tests and rollback. Keep your current MongoDB connection and signing secrets.

## Try locally

Use Node.js 24 LTS and npm. From the repository root, run

```sh
npm run setup
npm run demo
```

Open [the local app](http://127.0.0.1:3000). The first launch downloads a MongoDB executable. The demo stores its own local data under `.saturn-demo/`. It uses real iTunes data and requires an internet connection for Apple content. There are no bundled songs. You can still publish and play your own music if Apple is offline.

Only use test credentials in demo mode. Verification links and password reset codes appear on screen. The demo entry point binds to loopback and refuses to run in production. Production email goes through Brevo.

To use your own development database and email, copy `backend/.env.example` to `backend/.env` and configure it. Run `npm run dev --prefix backend` and `npm run dev --prefix frontend` in separate terminals. Vite proxies requests to the local API on port 5000 unless you set `VITE_API_URL`. The local development site runs on port 5173.

## Listening and publishing

- Guests can search, explore genres and play music. Signed-in listeners have playlists, likes and a personal Daily Mix. Recently played tracks are saved per account on the current browser.
- Sign up as an artist or choose **Upload → Enable artist access** from a verified listener account. This one-way upgrade keeps the account ID and library. Your username is the public artist name.
- In **Artist Studio**, select **Upload track**, add audio and optional cover art, preview the release and confirm you have publishing rights. Published tracks appear in New releases, search and mixes. Only their owner can remove them.
- MP3, PCM WAV and AAC M4A audio are supported up to 30 MB. The server checks the file format and duration. JPEG, PNG or WebP artwork up to 5 MB and 25 megapixels is re-encoded to WebP. Browser support varies by audio format.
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

The server caches Apple search results for an hour, chart data for 15 minutes and personalized Apple results for up to a day. Keys include the storefront. Daily Mix keys also include the UTC date, listener ID and recent artist preferences. MongoDB releases are fetched fresh. The player logs successful playback and updates recommendations without replacing the active queue.

Apple content is labeled as previews. Full playback is available for uploaded releases. Review Apple’s current terms, artwork usage, attribution, playback restrictions and your music rights before a public rollout.

## Session compatibility

Use separate existing signing keys for access and refresh JWTs. The API accepts active original sessions and migrates their cookies on renewal. A verified device gets an access token for up to 15 minutes and a single-use refresh cookie with a fixed seven-day deadline. Session checks enforce logout and password reset on subsequent protected requests. The browser shares refresh work across tabs when Web Locks are available. New refresh tokens are stored as digests. Original entries migrate when used and may remain in the existing array until renewed, removed or evicted.

The API uses secure, HttpOnly, partitioned cookies on HTTPS. A browser that rejects cross-site cookies and lacks partitioned cookie support may require a new login. Check the actual domains and target browsers before promoting the UI.

## Checks

```sh
npm test
npm run build
```

Tests run against an isolated MongoDB server. They cover access control, artist ownership, file validation, byte-range playback, playlist cleanup, account upgrades, Apple response parsing, personalization and provider failure. They stub email and Apple responses. No production database, API key or account is required.

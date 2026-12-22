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

## Phase 2 | Awaiting explicit approval

- [ ] After approval, verify the isolated staging database and available free-tier capacity before integration tests or enabling uploads.
- [ ] Add backward-compatible MongoDB media references, Cloudinary audio and ImageKit WebP processing. Validate actual content and handle failed uploads. Enforce three retained songs per artist under concurrency, audio below 2,000,000 bytes, covers up to 100,000 bytes, profiles up to 50,000 bytes and existing banners only up to 150,000 bytes.
- [ ] Preserve existing IDs, ownership, GridFS files and playback. Prepare optional dry-run and verified single-song migration, retry and rollback. Migration execution requires separate approval.
- [ ] Run focused staging regressions, document results and create a separate local checkpoint. Maintain the ₹0 budget.

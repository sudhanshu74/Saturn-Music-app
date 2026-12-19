# Upgrade Saturn on GitHub, Render and Vercel

This update targets [sudhanshu74/Saturn-Music-app](https://github.com/sudhanshu74/Saturn-Music-app) at commit `b442dc4d4aff13ab51cab51e8b94f963839a0e73`. It keeps the existing `backend/` and `frontend/` directories. Reuse the current hosts and database.

## 1. Prepare two pull requests

Use the merge kit's START-HERE.md guide from a clean clone. Merge the API change first, with the original frontend still in place. Confirm the Render deployment passed its health and compatibility checks before merging the UI. The kit keeps the existing folders and production commands. Only commits merged into a host's configured production branch should reach production. Verify your branch and auto-deploy settings on both services.

The full source in the kit is a reference copy of the final tree. The two patches already contain all changes. Keep the original Git history and environment files.

On the updated tree, Node.js 24 LTS supports the following commands from the repository root.

```sh
npm run setup
npm test
npm run build
```

The tests create a disposable MongoDB database. The first run may download MongoDB. To try the UI locally, run `npm run demo` with no production Vite environment file or exported API URL. The demo binds to loopback, uses generated keys and displays test email links locally. Never use real credentials in demo mode.

## 2. Check your existing services before merging

Keep working host settings. The table below is a reference for comparison. Record the last good deployment on each host and back up MongoDB. Keep the existing database name, signing keys and verified sender. No account migration or playlist import is required. Existing accounts retain the stored role `user` or `admin` until a verified listener enables `artist`. Artist tools use the stored role and account ID, independent of any browser role selection.

| Setting | Render API | Vercel web app |
| --- | --- | --- |
| Root directory | `backend` | `frontend` |
| Node.js | 24 LTS | 24 LTS |
| Install / build | `npm ci --omit=dev` | Install with `npm ci --include=dev`, build with `npm run build` |
| Start / output | `npm start` | `dist` |
| Health check | `/api/health` after the new API is running | Visit `/` and reload `/studio` |

These commands assume the listed root directories. If a service already builds from the repository root, use the corresponding `--prefix backend` or `--prefix frontend` command and set Vercel output to `frontend/dist`. Prefer the listed roots to retain the existing Vercel SPA rewrite in `frontend/vercel.json`. Render sets `PORT` automatically.

### Render environment

| Key | What to set |
| --- | --- |
| `NODE_ENV` | `production` |
| `MONGO_URI` | Keep your current connection string including its database name. |
| `JWT_SECRET`, `REFRESH_TOKEN_SECRET` | Keep both existing distinct values. Changing them will invalidate sessions. |
| `BREVO_API_KEY`, `EMAIL_USER` | Keep your Brevo key and verified sender for verification and password reset. |
| `FRONTEND_URL` | Exact public HTTPS origin of the Vercel production site or its custom domain. Used for CORS and post-verification redirects. |
| `BACKEND_URL` | Exact public HTTPS origin of the Render API. Used to build verification links. |
| `REDIS_URL` | Keep the existing value if configured. The API falls back to an in-process cache. |
| `ITUNES_COUNTRY` | Optional two-letter storefront such as `IN` or `US`. Defaults to `US`. Redeploy the API after changing it. |
| `EXTRA_FRONTEND_ORIGINS` | Optional comma-separated list of additional trusted HTTPS origins. Grant access only to sites you control. |

### Vercel environment

Set `VITE_API_URL` to the **same public HTTPS origin as Render’s BACKEND_URL**. Use the origin alone with no `/api` suffix or path. Set the correct scope for Production and any Preview deployments. Rebuild the frontend after changing this value. Vite embeds it at build time.

Keep secrets exclusively in Render. Never put database credentials, signing secrets, mail credentials or Redis credentials in Vite variables, GitHub or the patch. Do not run the demo command on either host.

## 3. Verify the rollout

1. For an authenticated preview, use a separate staging database, signing keys and Render service with a trusted preview origin. Point the preview at staging. Keep production CORS restricted to your own origins.
2. Review the API pull request and keep the previous Vercel UI running. After Render builds the API from the merged commit, verify `/api/health` and run the read-only check below. Pass the two HTTPS origins without paths.

```sh
node qa/check-api.cjs "$BACKEND_URL" "$FRONTEND_URL"
```

3. The check verifies the database, credentialed CORS, protected endpoints, releases and chart availability. A provider outage can make the chart check fail. Check the cause before proceeding. Log in through the original frontend, verify an old playlist, play a preview and open Daily Mix.
4. Review and merge the web change. Check Vercel's production URL, including a direct reload of `/studio`. Test renewal after 15 minutes, logout across tabs, email verification and password reset. Check a test artist's upload and seeking in another account. Verify that the owner can remove a release without deleting other saved songs.
5. Production sets Secure, HttpOnly, SameSite=None and Partitioned. Cookies issued by the original API convert on successful refresh. Browsers that already blocked the previous cookie may need one fresh login. Browsers without partitioned cookie support may require related custom domains when third-party cookies are blocked. No custom domain is required to use the current hosting configuration.

## Storage and rollback

MongoDB stores metadata in `songs` and file data in `media.files` and `media.chunks`. A persistent Render disk is unnecessary. Budget storage, bandwidth and backups for full recordings. Allow multipart requests over 35 MB if using an additional reverse proxy. Keep Range headers for seeking. For public uploads, plan rights review, content moderation, storage quotas and cleanup for interrupted uploads.

If the UI fails, restore the previous Vercel deployment and keep the updated API running. Revert the web pull request in GitHub before the next automatic rollout. The original UI was tested against the new API.

If the API fails before promotion, hold the UI. Check the Render build, health response, dependency install and environment first. The old API cannot renew rotated cookies, and its user schema does not accept artist accounts. Before reverting the API after new data has been created, prefer a compatible fix that retains the session and role changes. Restoring an old API may require users to log in again. Preserve MongoDB, including GridFS, and avoid resetting the database.

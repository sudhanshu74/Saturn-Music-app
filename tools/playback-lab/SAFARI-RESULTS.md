# Physical Safari results · Phase 2.3.7

On 23 December 2026 an iPhone 15 Plus accessed the [isolated HTTPS lab](IPHONE.md) over home Wi-Fi. Evidence came from device event logs, server body counters, screenshots and listener observations. This was a single-origin simulation with synthetic sessions and 16-second tones. No live provider, Saturn application server or production account participated.

## Playback

All 12 combinations played to completion. Startup is elapsed time from Play fresh to the first playing event in the reported run. Entries show milliseconds and server response body bytes. These measurements exclude headers, TLS and upstream delivery. Server writes do not establish bytes received or billed.

| Transport | MP3 (254,801 B) | AAC/M4A (260,087 B) | WAV (1,411,244 B) |
|---|---:|---:|---:|
| Plain HTTPS | 251 / 254,803 | 575 / 260,089 | 118 / 1,411,246 |
| Service Worker | 138 / uncertain | 796 / uncertain | 313 / 1,427,630 |
| Native secure cookie | 120 / 254,803 | 587 / 260,089 | 152 / 1,411,246 |
| Authenticated Blob | 683 / 254,801 | 833 / 260,087 | 2,840 / 1,411,244 |

Safari used HTTP 206 ranges for plain, cookie and Worker playback. Native cookie transfers included a two-byte probe. Worker WAV included 16,386 extra bytes. Cumulative Worker MP3 and AAC logs included repeated transfers, so per-play consumption is unresolved. Blob downloads completed with HTTP 200 before playback. The lab deliberately paces response chunks. These are single observations, unsuitable for forecasting production throughput.

Seeking and pause/resume worked across transports. Some individual actions were confirmed by the listener only. The Worker MP3 trace shows seeking and completion but lacks a distinct manual pause/resume sequence. The listener confirmed uninterrupted MP3 background and lock-screen playback with lock-screen controls and pause/resume for all three protected transports. Short, buffered tones cannot establish sustained background fetching. Windows WebKit failures did not recur here. Their cause remains unknown.

## Access and revocation

- Cookie, Worker and Blob probes returned 206 with two bytes when authorized, 403 with zero bytes without proof, 401 with zero bytes after forced expiry and 206 after renewal. Worker and Blob probes exercised the shared upstream route directly. These checks cover new requests only. Existing buffers and downloaded Blobs may survive revocation.
- A cookie permission configured for 60 seconds returned 401 after 129.58 seconds without renewal. The exact expiry instant was not measured.
- A first two-tab check occurred after expiry. The repeat completed within 15 seconds with four 206 results across MP3 and AAC. Logout returned 204. Both tabs then received 403 with zero media bytes and the second tab could no longer renew (403).

## Cleanup

The approved one-off rule was restricted to one phone IP, one laptop Wi-Fi IP, Node.js and TCP 8443 on the existing Public profile. The listener exited after 45 minutes. Port 8443 was closed. The rule was absent from both persistent and active stores. Compared settings for other rules were unchanged. All three firewall profiles remained enabled. The developer confirmed iPhone profile removal. The ten generated laptop files including the private key and fixtures and their temporary folder were removed. No proof of deletion of separate public certificate copies in messaging or Files was collected.

## Decision and limits

Prefer native secure-cookie progressive delivery if an approved same-origin topology supports it. Keep Service Worker streaming secondary and authenticated Blob as a last resort. Keep signed authenticated Cloudinary audio references server-side. Preserve GridFS originals and the existing Saturn player. Keep uploads and protected delivery inactive pending approval and verified ₹0 capacity.

Private Browsing, physical next/previous controls, network interruption recovery, cellular behavior, long playback, background renewal, cross-site cookie policy, actual JWT/Redis integration with Safari, live origin delivery, gateway eligibility and cost remain unverified. External discovery compliance is a separate release issue. These results establish laboratory feasibility only.

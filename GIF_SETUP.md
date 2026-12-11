# Cove GIF providers — setup and limits

Nothing here is deployed. Local workspace only.

## How search works now

Web (`public/gif-picker.js`) and Android (`android/src/app/cove/chat/GifProvider.java`)
call GIPHY and Tenor **directly from the device**:

- the query reaches the provider exactly as typed (case, punctuation, spaces);
- trending is requested only when the search field is empty;
- a provider error is shown as an error — there is no substitute feed;
- GIPHY is requested at `rating=pg` and any response rated above `g`/`pg` is dropped;
- Tenor uses `contentfilter=high`;
- provider order is preserved, duplicates are removed by provider id;
- the Tenor tab and its footer credit only appear when a legacy Tenor key is
  configured, because Tenor's public API ended.

The Worker only serves `/api/gif-config` (per-platform provider settings) and keeps
`/api/gifs` + `/api/dm-gifs` as compatibility shims for already-installed clients.
The old Wikimedia Commons "fallback catalogue" is removed.

## Keys still required

| Variable | Who uses it | Notes |
| --- | --- | --- |
| `GIPHY_WEB_API_KEY` | web + PWA | GIPHY asks for a separate key per platform |
| `GIPHY_ANDROID_API_KEY` | Android app | falls back to `GIPHY_API_KEY` if unset |
| `GIPHY_API_KEY` | both | single-key deployments |
| `TENOR_API_KEY` | both | **only for a pre-existing legacy key** |

Alternatively a space owner can paste a GIPHY key in the picker footer
(`POST /api/gifs/key`); it is stored per space and wins over the deployment key.

Create keys at <https://developers.giphy.com/dashboard/>. New keys are beta keys
limited to **100 API calls/hour**; production keys need GIPHY's review and
commercial terms. Locally, put them in `.dev.vars` (git-ignored). On the hosted
site they must be added as Sites secrets — not committed, not sent through chat.

## Tenor status

Google announced the Tenor API wind-down in January 2026 and **fully disabled it on
30 June 2026**; no new API clients have been accepted since 13 January 2026. There is
no supported Tenor v2 endpoint left for Cove to call. The picker hides the Tenor
tab unless a Tenor key is configured, so a normal space never shows a dead tab. The
adapter remains in place so a legacy enterprise key can be configured; with a key
the tab returns, and a provider error is shown rather than pretending.

GIPHY publishes a Tenor-compatible surface (`api.giphy.com/v2/*`). It is not a second
catalogue — it is GIPHY's library behind Tenor's URL shape — so it would not honestly
be labelled "Tenor".

## Quotas to watch

- GIPHY beta: 100 calls/hour per key. The picker debounces searches (300 ms), cancels
  superseded requests, caches responses for 2 minutes and requests 24 GIFs per page.
- Tenor: rate limits and caching rules apply per key (see Google's Tenor docs).

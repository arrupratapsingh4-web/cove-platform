# Cove — Complete Product Documentation, Technical Analysis & Improvement Roadmap

**Source:** Latest Local Cove Workspace (`41,385` LOC across Backend, Web, and Native Android)  
**Hosted Preview Reference:** `https://cove-zdij2v-preview.freebuff.site`  
**Document Type:** Read-Only Product Documentation, Technical Architecture Audit & Roadmap  

---

## 1. Executive Summary

### What Cove Is
Cove is a private, lightweight, cross-platform messaging and community coordination platform built around **Spaces** (dedicated topic/group rooms) and **Direct Messages (DMs)**, paired with native productivity and ephemeral communication primitives: **Temporary Conversations** (48-hour rooms with a rolling 7-day creation cooldown), **Polls**, **Voice Messages**, **Scheduled Messages**, **Message Reminders**, **Saved Messages & Collections**, **Space Pulse** (temporary activity cards), **Space Events & RSVP**, **Quick Catch-up**, **Advanced Message Search**, and **Guest Mode**.

### Problem It Attempts to Solve
Conventional chat platforms split everyday small-group coordination across bloated enterprise tools (Slack) or noisy social/gaming ecosystems (Discord), while consumer messengers (WhatsApp/Telegram) lack lightweight community structure, personal message organization, and scoped ephemeral rooms. Cove aims to combine Discord-style Spaces and DMs with built-in lightweight coordination tools (events, polls, reminders, saved collections, quick catch-up, temporary rooms, and frictionless guest entry) on a low-cost serverless stack.

### Intended Users
- Study groups, college clubs, hackathon teams, and close-knit friend circles needing private Spaces plus DMs.
- Small communities that want event RSVPs, polls, reminders, and saved message collections without setting up bots or paid workspace tiers.
- Temporary collaborators or visitors joining a Space briefly via **Guest Mode** without creating an account.

### Current Development Status (Honest Assessment)
- **Backend & Web:** Feature-rich and verified locally (`36/36` automated tests passing in `tests/cove.test.mjs`, `npm run check` and `check-els.mjs` passing, live local Wrangler + Headless Chrome DOM check passing with `0` console errors).
- **Native Android (`app.cove.chat` v3.9, `versionCode=14`, `238,046` bytes):** Compiled, signed (`v1/v2/v3` via `cove-native.jks`), installed and cold-launched cleanly on BlueStacks (`SM-S908E`, Android 11, `17.4 MB` PSS, `0` crashes), with Login, Sign-Up, and Guest Mode UI verified against Preview HTTPS. Authenticated Android flows (Voice, Scheduled, Polls, GIFs, Search, Saved, Pulse, Catch-up) are implemented in Java and verified in DEX bytecode, **but remain runtime-untested on device** due to lack of an active Preview test account during this audit.

### Strongest Capabilities vs. Biggest Limitations
- **Strengths:** Clean ownership of serverless stack (Cloudflare Workers + D1 + R2 + Supabase Auth), zero-dependency native Android APK (`232.5 KB`), distinctive feature set (48h Temporary Conversations, Space Pulse, Guest Mode with 24h cleanup, Saved Collections, Reminders, Events), and strong automated regression suite (`36` integration tests).
- **Limitations:** No background push notifications (FCM/APNs) on mobile; 15-minute cron precision for Scheduled Messages; monolithic single-file Worker (`8,725` LOC) and Web JS (`10,854` LOC); Android `LinearLayout` thread rendering instead of `RecyclerView`; and incomplete live runtime verification of newer Android authenticated screens.

---

## 2. Complete Feature Documentation

Every feature below is documented with: **(1) Purpose**, **(2) User Interaction**, **(3) Technical Implementation**, **(4) Platform Support**, and **(5) Known Limitations**.

### 2.1 Accounts and Authentication
1. **What it does:** Email/password registration, login, password recovery, email verification resend, account suspension gating, multi-account switching (Android), and temporary Guest Mode access.
2. **User interaction:** Users enter email/password on the gate screen (`Log in` / `Create an account` / `Forgot password?`), or click `Continue as Guest` to enter a `Space ID` and `Display Name`.
3. **Technical:** Normal accounts authenticate via Supabase Auth (`/auth/v1/token`, `/signup`, `/recover`), issuing JWTs validated by `accountFor()` (`src/worker.js:1279`) against Supabase JWKS/userinfo and synced to `accounts`. Guest Mode (`POST /api/guest/join`) issues a scoped `guest_<id>.<secret>` token stored hashed in `guest_sessions` with a `90s` heartbeat lease. Disposable emails are blocked server-side via `POST /api/auth/email-check`.
4. **Platforms:** Web & Native Android.
5. **Limitations:** No OAuth/SSO providers (Google/GitHub) or 2FA/TOTP; Supabase signup requires email confirmation before first login.

### 2.2 Profiles and Personalization
1. **What it does:** Custom display names, `@username`, bio, profile avatar & banner uploads, online visibility privacy toggle, themes (`Dark`, `Light`, `Midnight`, `AMOLED Black`, `System Default`), accent styles (`Purple`, `Ocean`, `Lavender`), and compact/comfortable layout density.
2. **User interaction:** Accessible from Settings / Profile modal (Web) and `MeScreen` / `ProfileDialog` (Android). Theme changes apply immediately without restart and preview live.
3. **Technical:** Stored in `accounts` (`display_name`, `username`, `bio`, `avatar_url`, `banner_url`, `theme`, `accent`, `compact_mode`, `show_online`) and synced via `/api/bootstrap` and `/api/profile`. Images upload to Cloudflare R2 (`/api/avatars/*`, `/api/banners/*`).
4. **Platforms:** Web & Android (`Ui.java` theme palettes + `MeScreen.java`).
5. **Limitations:** Custom CSS themes are not supported; compact mode on Android has fewer granular spacing differences than Web.

### 2.3 Friends and Direct Messages (DMs)
1. **What it does:** Friend search, friend requests (accept/reject/cancel), blocking, Discord-style DM sidebar (5-entry visible viewport with independent scrolling), full unlimited conversation list (`LIMIT 60` removed), complete cursor-based older-message pagination, message editing, delete-for-me / delete-for-everyone, replies, reactions, typing indicators, attachments, GIFs, voice messages, and advanced search.
2. **User interaction:** Users add friends via `Friends` view, open any DM, scroll upward to load older batches, right-click/long-press messages for actions, or click `New Messages ↓` when scrolled up.
3. **Technical:** `dm_conversations`, `dm_participants`, `dm_messages`, `dm_reactions`, `dm_message_hidden`, `friendships`, `friend_requests`, `blocks`. Reaction hydration (`dmReactionMap`) chunks queries under D1's 100-parameter bind limit (`tests/cove.test.mjs` verified with >100 reacted messages and 220-message pagination).
4. **Platforms:** Web & Native Android (`DmScreen.java`, `FriendsScreen.java`, `ChatsScreen.java`).
5. **Limitations:** Group DMs (3+ users outside Spaces) are not supported; DMs are strictly 1-to-1 (Spaces serve multi-user rooms).

### 2.4 Spaces
1. **What it does:** Create/join Spaces by slug ID, Space icons, owner/admin/member/guest roles, member kick/ban, pinned messages (`space_pins`), per-Space display names, per-Space notification levels (`All`, `Mentions`, `Muted`), **Allow Guest Access** toggle, and **Space Pulse** temporary activity cards (`Studying`, `Gaming`, `Open to chat`, `Need help`, `Watching`, `Custom`).
2. **User interaction:** Users switch Spaces from the sidebar (Web) or `SpacesScreen` (Android), manage roles/settings from the Space menu, pin important messages, or post a Pulse card with an optional emoji and expiry duration.
3. **Technical:** `spaces`, `users`, `invites`, `messages`, `reactions`, `space_pins`, `space_reads`, `space_pulses`, `space_pulse_joins`. `renderThread({ scrollToBottom: true })` pins initial Space entry and message sends to the latest messages while `pinSpaceBottomUntil` guards against late-loading images.
4. **Platforms:** Web & Native Android (`SpaceScreen.java`, `PulseDialog.java`).
5. **Limitations:** No nested channels/threads inside a single Space (each Space is a single main stream plus Temporary Conversations).

### 2.5 Temporary Conversations
1. **What it does:** Ephemeral sub-rooms inside a Space that auto-expire **48 hours** after creation, subject to a **rolling 7-day account cooldown** per user.
2. **User interaction:** Any Space member can create a Temporary Conversation; members exchange messages, replies, and reactions inside it until expiration.
3. **Technical:** `temp_conversations`, `temp_messages`, `temp_reactions`, `temp_conv_cooldowns`. `purgeExpiredTempConversations()` runs in `scheduled()` cron and deletes expired messages, reactions, and associated R2 files.
4. **Platforms:** Web & Native Android (`SpaceScreen.java`).
5. **Limitations:** Fixed 48h duration and 7-day cooldown (not per-Space configurable); guests cannot create Temporary Conversations.

### 2.6 Polls
1. **What it does:** Single-choice and multiple-choice polls inside Spaces with vote changing, manual close by creator/mod, optional expiration, and live vote count updates.
2. **User interaction:** Click/tap `Poll`, enter question + options + settings, vote or change vote inline.
3. **Technical:** `polls`, `poll_options`, `poll_votes` hydrated via chunked `pollHydrateMap` in `/api/feed`.
4. **Platforms:** Web & Native Android (`SpaceScreen.java`).
5. **Limitations:** Polls are Space-only (not available in DMs).

### 2.7 Voice Messages
1. **What it does:** Record audio directly from Space or DM composers, preview/discard before sending, upload securely to R2, and play back with seekbar and `1x / 1.5x / 2x` speed controls.
2. **User interaction:** Click/tap `🎤`, grant microphone permission, record (up to `5 min` / `10 MB`), preview or discard, then send.
3. **Technical:** Web uses browser `MediaRecorder` (`audio/mp4`, `audio/webm;codecs=opus`, `audio/ogg;codecs=opus`) uploading raw bytes to `/api/files` or `/api/me/dm-files`. Android uses `VoiceHelper.java` (`MediaRecorder` `MPEG_4`/`AAC` `.m4a` + `MediaPlayer` with `PlaybackParams`). Metadata preserves `kind: "audio"` and `durationMs` via `sanitizeMedia()`.
4. **Platforms:** Web & Native Android (`VoiceHelper.java`, `MediaHelper.java`).
5. **Limitations:** WebM/Opus recorded on older browsers requires Android 10+ (API 29+) for `MediaPlayer` playback; Android `.m4a` (AAC) plays universally on modern browsers. Android runtime mic/playback not yet verified on live hardware.

### 2.8 Scheduled Messages
1. **What it does:** Compose a Space or DM message for future delivery, list pending/sent/failed items, edit body/time, or cancel before delivery.
2. **User interaction:** Click/tap `⏰` in the composer, choose delivery delay/time (with clear `15-minute cron` notice), and manage pending items.
3. **Technical:** `scheduled_messages` table (`status`: `pending`, `sending`, `sent`, `failed`, `cancelled`). `deliverScheduledMessages()` runs in Cloudflare Worker `scheduled()` every `15 minutes` (`*/15 * * * *`), using an atomic `UPDATE ... WHERE status = 'pending'` claim to prevent duplicate delivery and re-checking Space/DM membership and account status.
4. **Platforms:** Web & Native Android (`ScheduledMessagesDialog.java`). Guests blocked (`401`).
5. **Limitations:** Maximum **15-minute delivery precision** dictated by `wrangler.jsonc` cron trigger (`*/15 * * * *`).

### 2.9 Message Reminders
1. **What it does:** Private personal reminders attached to any Space, DM, or Temp Conversation message (`30 min`, `1 hour`, `3 hours`, `Tomorrow`, `Next week`, or custom date/time), with due notifications, jump-to-message, snooze, and completion.
2. **User interaction:** Right-click/long-press message -> `Remind me about this`; view due/upcoming reminders in the Reminders dialog.
3. **Technical:** `message_reminders` table scoped strictly by `account_id`. If the original message is deleted or expired, the API returns an unavailable marker without leaking deleted content.
4. **Platforms:** Web & Native Android (`RemindersDialog.java`).

### 2.10 Space Events & RSVP
1. **What it does:** Lightweight Space calendar events (`Study session`, `Gaming`, `Meeting`, `Watch party`, `Discussion`) with title, description, location, start time, optional participant limit, and `Going` / `Interested` / `Not going` RSVPs.
2. **User interaction:** Open `Events` in Space header to browse upcoming/past events, create/edit/cancel events, and toggle RSVP.
3. **Technical:** `space_events` and `space_event_rsvps` tables (`PRIMARY KEY (event_id, account_id)`), moderator/creator delete cascade.
4. **Platforms:** Web & Native Android (`SpaceEventsDialog.java`).

### 2.11 Saved Messages, Collections & Quick Catch-up
1. **Saved Messages & Collections:** Private bookmarks from Spaces/DMs organized into custom collections (`Study`, `Important`, etc.) via `saved_collections` and `saved_items`. References original message IDs without duplicating content; handles deleted/expired originals safely. Supported on Web & Android (`SavedDialog.java`).
2. **Quick Catch-up:** Aggregates unread Space and DM counts, latest sender, preview, and `firstUnread` ID (`space_reads` / `dm_participants`) without marking messages read until the user explicitly opens and views the conversation. Supported on Web & Android (`CatchupDialog.java`).

### 2.12 Other Features (Search, Typing, GIFs, Notifications, Offline/Drafts)
- **Advanced Message Search:** Filter by keyword, sender, date range, and media type (`text`, `links`, `images`, `videos`, `documents`, `GIFs`, `polls`), with `?around=<msgId>` context jump and pagination across full windows (`SearchDialog.java` + Web Search modal).
- **Live Typing Indicators:** Debounced `typing_states` with auto-expiry and SSE broadcast; clears immediately on send.
- **GIF Integration:** GIPHY search (`GifPicker.java` + Web GIF panel) keeping provider ranking, rating filters, and safe provenance/analytics URLs; Tenor gracefully reports shutdown if unconfigured.
- **Drafts, Offline Queue & Quiet Hours:** Per-conversation automatic draft saving (`localStorage` / Android `SharedPreferences`), `clientId` idempotency for retrying failed sends without duplicates, and Quiet Hours notification suppression.

---

## 3. Technical Architecture

### System Component Overview
Cove uses a three-tier serverless + native client architecture:
- **Clients:** Single-page Web PWA (`public/index.html`, `app.js`, `styles.css`, `sw.js`) and Zero-Dependency Native Android (`app.cove.chat`, Java 8 + Android SDK 34).
- **Edge Compute & API:** Single Cloudflare Worker (`src/worker.js`, `8,725` LOC) serving static assets (`env.ASSETS`), REST JSON endpoints (`/api/*`), NDJSON/SSE streams (`/api/events`), and 15-minute Cron Triggers (`scheduled()`).
- **Data & Storage:** Cloudflare D1 (`SQLite`, 44 tables) as authoritative state; Cloudflare R2 (`env.FILES`) for attachments, avatars, banners, Space icons, and voice audio; Supabase Auth for identity/JWTs and optional Broadcast.

```
+-----------------------+          +-----------------------+
|   Web Browser (PWA)   |          |  Native Android APK   |
|  app.js + sw.js       |          |  Java 8 (No Gradle)   |
+-----------+-----------+          +-----------+-----------+
            | HTTPS + Bearer JWT / guest_token |
            +-----------------+----------------+
                              |
                              v
             +---------------------------------+
             |   Cloudflare Worker (worker.js) |
             |  REST /api/* | SSE | Cron (15m) |
             +--+-------------+-------------+--+
                |             |             |
      +---------+--+    +-----+------+    +-+------------------+
      | Cloudflare |    | Cloudflare |    |   Supabase Auth    |
      | D1 (44 tbl)|    | R2 (FILES) |    |  JWT / JWKS / User |
      +------------+    +------------+    +--------------------+
```

### Core Data Flows (10 Operations)

1. **User Login:** Client -> Supabase `/auth/v1/token` -> receives JWT -> sends `Authorization: Bearer <jwt>` to Worker `/api/bootstrap` -> Worker validates JWT (`accountFor`) -> ensures row in `accounts` -> returns profile, Spaces, themes, and notification prefs.
2. **Sending a Message:** Client attaches `clientId` (idempotency key) -> optimistic UI render -> `POST /api/messages` (or `/api/dms/:id/messages`) -> Worker checks `allowRate` + `memberIn` + `sanitizeMedia` -> inserts into `messages` (`UNIQUE(space_id, user_id, client_id)`) -> broadcasts event to SSE subscribers -> client replaces optimistic row.
3. **Receiving Realtime Message:** Client maintains `EventSource` / `HttpURLConnection` stream to `/api/events` (or `poll()` fallback) -> Worker pushes new row JSON -> Web `applyFeed()` / `appendSpaceMessagesFast()` appends row; if user is scrolled up, preserves `scrollTop` and reveals `New Messages ↓`.
4. **Uploading an Attachment / Voice Note:** Client sends raw binary bytes with `Content-Type` and `X-File-Name` to `POST /api/files?space=...` (or `/api/me/dm-files`) -> Worker validates MIME allowlist & size cap -> writes object to R2 (`env.FILES.put`) with `Content-Disposition: attachment` & `X-Content-Type-Options: nosniff` -> returns `{ file: { key, url, kind, size, type } }`.
5. **Searching Messages:** Client submits query + filters to `GET /api/search` -> Worker verifies membership -> executes parameterized SQL with `LIKE` / type filters & cursor pagination -> returns matching snippets; selecting a result fetches `/api/feed?around=<msgId>` (or `/dms/:id/messages?around=`) and highlights the target row.
6. **Saving a Message:** User clicks Save -> `POST /api/saved` with `{ sourceKind, messageId, collectionId }` -> Worker verifies caller has read access to source Space/DM -> inserts pointer into `saved_items` (never duplicating text); `GET /api/saved` joins live source row and masks deleted/expired originals.
7. **Creating a Temporary Conversation:** Member sends `POST /api/temp-conversations` -> Worker checks `temp_conv_cooldowns` (`7-day` rolling check) -> atomically inserts `temp_conversations` (`expires_at = now + 48h`) and updates cooldown -> broadcasts in `/api/feed` `tempConversations[]`.
8. **Typing Indicators:** Client debounces keystrokes -> `POST /api/typing` -> Worker rate-limits (`60 / 10s`) and upserts `typing_states (expires_at = now + 5s)` -> pushes SSE typing update -> auto-expires or clears on `POST /api/messages`.
9. **Space Pulse:** Member sends `POST /api/pulses` with category, text, emoji, duration -> Worker stores in `space_pulses` -> other members toggle join via `space_pulse_joins` -> `GET /api/feed` filters `expires_at > now`.
10. **Quick Catch-up:** Client requests `GET /api/catchup` -> Worker queries unread counts (`id > last_read_id`) across member Spaces and `dm_participants` without mutating read cursors -> returns counts, latest sender, and `firstUnread` ID.

---

## 4. Database & Backend Analysis

### Schema Summary (`44` D1 Tables)
- **Core Spaces & Identity:** `spaces` (with `allow_guest`), `users` (with `is_guest`, `guest_session_id`), `accounts`, `devices`, `invites`, `presence`, `rate_limits`, `cove_meta`.
- **Messaging & Media:** `messages`, `reactions`, `space_pins`, `space_reads`, `space_display_names`, `space_notification_prefs`.
- **DMs & Social:** `friendships`, `friend_requests`, `blocks`, `dm_conversations`, `dm_pairs`, `dm_requests`, `dm_participants`, `dm_messages`, `dm_reactions`, `dm_message_hidden`, `dm_events`, `friend_notification_prefs`.
- **Distinctive Modules:** `temp_conversations`, `temp_messages`, `temp_reactions`, `temp_conv_cooldowns`, `polls`, `poll_options`, `poll_votes`, `typing_states`, `saved_collections`, `saved_items`, `space_pulses`, `space_pulse_joins`, `message_reminders`, `space_events`, `space_event_rsvps`, `guest_sessions`, `scheduled_messages`.

### Key Relationships
```
accounts (id) ──< users (account_id, space_id) >── spaces (id, slug)
   │                                                   │
   ├──< dm_participants >── dm_conversations           ├──< messages ──< reactions
   ├──< saved_collections ──< saved_items              ├──< polls ──< poll_options ──< poll_votes
   ├──< message_reminders                              ├──< temp_conversations ──< temp_messages
   └──< scheduled_messages                             ├──< space_pulses ──< space_pulse_joins
                                                       ├──< space_events ──< space_event_rsvps
                                                       └──< guest_sessions
```

### Security, Rate Limiting & Scheduled Cleanup
- **Auth Gates:** `accountFor()` validates Supabase JWTs; `guestFor()` validates `guest_<id>.<secret>` SHA-256 hashes against `guest_sessions` (`ended_at IS NULL AND expires_at > now`). Guests are restricted at `handleApi` (`src/worker.js:6018`) to Space-scoped messaging/read routes only.
- **File Security:** R2 files are served through Worker endpoints (`/api/files/*`, `/api/dm-files/*`) with membership checks and XSS-safe headers (`nosniff`, `attachment`), preventing direct public bucket enumeration.
- **Cron Cleanup (`scheduled()`):** Runs every 15 minutes (`*/15 * * * *`):
  1. `purgeExpiredTempConversations`: deletes >48h temp convs + R2 files.
  2. `cleanupExpiredGuests`: ends expired `90s` guest leases (removing `users` row immediately) and after `24h` deletes only that guest session's `reactions`, `messages`, and R2 audio/files.
  3. `deliverScheduledMessages`: atomically claims `pending` messages (`status = 'sending'`) and delivers them to Spaces/DMs.

---

## 5. Web vs. Android Feature Comparison

| Feature | Web PWA | Native Android (`3.9`) | Runtime Verification Status |
|---|---|---|---|
| Login / Sign-up / Recovery | Yes | Yes | Web: Tested locally; Android: UI tested on BlueStacks |
| Guest Mode | Yes | Yes | Web: Unit + Chrome DOM tested; Android: Dialog + Preview rejection tested on BlueStacks |
| Spaces & Roles / Bans / Pins | Yes | Yes | Web: Tested; Android: Compiled in DEX (untested authenticated) |
| DMs & Discord-style Sidebar | Yes | Yes (Chats/DMs tab) | Web: Tested (`>60` convs, `>220` msgs); Android: Compiled |
| Voice Messages | Yes | Yes (`VoiceHelper`) | Backend R2 audio tested (`36/36`); Client mic/player untested on live hardware |
| Scheduled Messages | Yes | Yes (`ScheduledMessagesDialog`) | Backend CRUD + cron tested; Client UI untested on live hardware |
| Message Editing & Replies | Yes | Yes | Backend & Web tested; Android compiled |
| Polls & Temp Conversations | Yes | Yes | Backend & Web tested; Android compiled |
| GIF Search (GIPHY) | Yes | Yes (`GifPicker`) | Backend tested; Android compiled |
| Advanced Search & `?around=` | Yes | Yes (`SearchDialog`) | Backend tested; Android compiled |
| Saved Messages & Collections | Yes | Yes (`SavedDialog`) | Backend tested; Android compiled |
| Space Pulse & Events/RSVP | Yes | Yes (`PulseDialog`, `SpaceEventsDialog`) | Backend tested; Android compiled |
| Quick Catch-up & Reminders | Yes | Yes (`CatchupDialog`, `RemindersDialog`) | Backend tested; Android compiled |
| Themes & Compact Mode | Yes (5 modes + accents) | Yes (`Ui.java` palettes) | Web verified; Android compiled |
| Accessibility (TalkBack/Scaling) | ARIA labels | `contentDescription` + min touch targets | Static audit passed; TalkBack runtime untested |

---

## 6. Advantages and Strengths of Cove
1. **Unified Feature Density Without External Bots:** Polls, 48h Temporary Conversations, Events/RSVP, Reminders, Saved Collections, and Guest Mode are native first-party features rather than third-party plugins.
2. **Ultra-Lean Native Android Client:** Zero Gradle/AndroidX bloat keeps `Cove-Latest-Android.apk` at **`238,046 bytes`** (`~232.5 KB`) with `189 ms` cold launch and `17.4 MB` PSS RAM on BlueStacks.
3. **Full Infrastructure Ownership:** Runs on Cloudflare's free/low-cost serverless tier (Workers + D1 + R2) with Supabase Auth, avoiding per-seat SaaS lock-in.
4. **Thoughtful Privacy & Hygiene:** 7-day cooldown prevents Temporary Conversation spam; Guest Mode isolates temporary visitors and auto-purges their data after 24h without touching registered users' history.

---

## 7. Flaws, Weaknesses and Technical Risks

| ID | Sev | Component | Issue & Evidence | Impact & Recommended Fix |
|---|---|---|---|---|
| **R1** | **P1** | Android / Web | **No Background Push Notifications (FCM/APNs):** Notifications rely on open Web tabs or foreground Android polling (`MainActivity.java`). | Users miss messages when Android app is closed. *Fix:* Integrate FCM with Worker trigger on DM/mention insert. |
| **R2** | **P1** | Android UI (`SpaceScreen`, `DmScreen`) | **No `RecyclerView` View Recycling:** Thread rendering inflates views into `LinearLayout` inside `ScrollView` (`ThreadPager.java`). | Memory/scroll jank in 500+ message threads. *Fix:* Introduce lightweight `ListView`/`RecyclerView` adapter pooling. |
| **R3** | **P1** | Worker Cron (`wrangler.jsonc:29`) | **15-Minute Scheduled Message Precision:** Cron `*/15 * * * *` means scheduled messages can fire up to 14m59s after target time. | Inaccurate for time-sensitive reminders/messages. *Fix:* Upgrade to 1-minute cron (`* * * * *`) or Cloudflare Durable Objects alarms. |
| **R4** | **P1** | Worker (`src/worker.js:149`) | **D1 Write Contention on Rate Limits:** `allowRate()` writes to D1 `rate_limits` on high-frequency events (`typing`, `search`, `msg`). | Increases D1 row writes & p95 latency under load. *Fix:* Move ephemeral rate limits (`typing`) to Workers Rate Limiting API or memory/KV. |
| **R5** | **P2** | Architecture | **Single-File Monoliths:** `src/worker.js` (`8,725` LOC) and `public/app.js` (`10,854` LOC) have no module splitting or TypeScript. | Harder maintenance & higher regression risk. *Fix:* Split Worker routes & Web controllers into ES modules. |
| **R6** | **P2** | Guest Mode (`src/worker.js`) | **IP-Only Rate Limit on Guest Join:** `guestJoin()` relies on IP hash rate limit (`15/min`) without CAPTCHA/Turnstile. | Automated bots could flood an open-guest Space. *Fix:* Add optional Cloudflare Turnstile on `/api/guest/join`. |
| **R7** | **P2** | Audio Cross-Compat | **WebM/Opus on Older Android:** Browsers defaulting to `audio/webm;codecs=opus` may fail on Android `< 10` (`MediaPlayer`). | Voice notes from Web fail on legacy Android. *Fix:* Prefer `audio/mp4` (AAC) in Web `MediaRecorder` when supported. |
| **R8** | **P3** | Android Layout | **Landscape Sign-Up Edge Spacing:** Verified on BlueStacks (`2560x1440`) that `"Already have an account?"` sits close to bottom viewport edge (`bs_signup.png`). | Minor visual tightness on landscape tablets. *Fix:* Add bottom padding (`24dp`) inside `AuthScreen` `ScrollView`. |

---

## 8. Performance and Latency Report

### Measured Local Test Timings (`tests/cove.test.mjs`, Node v24 + Miniflare D1/R2)
All timings below are directly observed from the latest `36/36` automated test run (`total duration: 9,925 ms`):
- **Space Setup (Create Space + Members + Roles):** `1,100 ms`
- **Security / Auth Gate Checks (JWT + Suspensions):** `47 ms`
- **DM Pagination (220 msgs + chunked `dmReactionMap`):** `996 ms`
- **Space Pagination (>220 msgs + `pollHydrateMap`):** `1,028 ms`
- **Message Editing + Sync + Persistence:** `239 ms`
- **Typing Indicators (Space/DM/Temp + SSE):** `236 ms`
- **Advanced Search (`?around=` jump):** `178 ms` (`1,492 ms` across multi-window non-matching scan)
- **Saved Messages / Space Pulse / Quick Catch-up / Bootstrap:** `134–194 ms`
- **Guest Mode Lifecycle (Join + Feed + Msg + Auth Block + Heartbeat + Logout):** `184 ms`
- **Scheduled Messages CRUD:** `42 ms`
- **Voice Audio R2 Upload + Serving + `durationMs`:** `67 ms`

### Android Runtime Metrics (BlueStacks `SM-S908E`, Android 11)
- **Cold App Launch (`am start -W`):** `189 ms` (`TotalTime: 189`, `WaitTime: 191`)
- **Memory Footprint (`dumpsys meminfo`):** `17,445 KB` PSS (`~17.0 MB`), `124,900 KB` RSS

### Biggest Bottlenecks & Top Optimizations
1. **D1 Cold-Isolate `cove_meta` Check + `allowRate` Writes:** Moving rate limits off D1 for typing/presence cuts write latency significantly.
2. **Advanced Search Multi-Window Full Scan:** Adding dedicated FTS5 virtual tables in D1 for `messages.body` and `dm_messages.body` would drop multi-window search from `~1.5s` to `<50 ms`.
3. **Android View Recycling:** Replacing `LinearLayout` thread inflation with recycled views will eliminate jank on 500+ message Spaces.

---

## 9. Comparison With Other Messaging Applications

| Dimension | Cove | Discord | Telegram | Slack | WhatsApp |
|---|---|---|---|---|---|
| **Core Model** | Spaces + 1:1 DMs + Guest | Servers/Channels + DMs | Chats/Groups/Channels | Workspaces/Channels | Phone-based 1:1 & Groups |
| **Temporary Rooms** | Built-in 48h Temp Conv (7d cooldown) | No native auto-purge room | Secret Chats / Auto-delete | No | Disappearing messages |
| **Guest Access** | Built-in Space ID + Display Name (24h purge) | Invite-only account | Account required | Paid guest accounts | Phone number required |
| **Built-in Coordination** | Polls, Events/RSVP, Reminders, Pulse, Saved | Polls, Events (no Reminders/Pulse) | Polls, Saved Messages, Scheduled | Reminders, Scheduled, Huddles | Polls, Events (Groups) |
| **Push & Calls** | No FCM push, no voice/video calls | Full push + WebRTC voice/video | Full push + calls | Full push + Huddles | Full push + E2EE calls |
| **Maturity & Scale** | Early / Indie MVP | Mature global scale | Mature global scale | Enterprise mature | Mature global scale |

*Objective assessment:* Cove cannot match Discord, Telegram, Slack, or WhatsApp in real-time voice/video calling, mobile push reliability, or global scale. Its differentiation lies in bundling **structured small-group coordination** (Pulse, Events, Reminders, Saved Collections, Polls, Quick Catch-up) with **low-friction ephemeral workflows** (48h Temp Convs, Guest Mode) on a self-owned serverless stack.

---

## 10. Improvement Roadmap

| Stage | Priority Item | Expected Benefit | Complexity | Backend / Web / Android Requirements |
|---|---|---|---|---|
| **P0 — Critical** | **FCM Push Notifications** | Reliable background alerts on Android | Medium | Worker FCM HTTP v1 dispatch + `device_push_tokens` table; Android `FirebaseMessagingService` (or UnifiedPush) |
| **P0 — Critical** | **Turnstile on Guest Join** | Stops automated guest spam in open Spaces | Low | Verify Turnstile token in `/api/guest/join`; render widget on Web `#guest-panel` |
| **P1 — High** | **D1 FTS5 Full-Text Search** | 10x faster message search on large Spaces | Medium | Additive FTS5 virtual tables + triggers in `ensureSchema`; update `searchMessages()` |
| **P1 — High** | **1-Minute Cron / DO Alarms** | Exact-minute Scheduled Messages & Reminders | Medium | Switch `wrangler.jsonc` cron to `* * * * *` (paid Workers plan) or Durable Object alarms |
| **P1 — High** | **Android View Recycling** | Smooth 60fps scrolling on 1,000+ messages | High | Replace `LinearLayout` thread list in `SpaceScreen` / `DmScreen` with recycled adapter |
| **P2 — Product** | **Split `worker.js` & `app.js`** | Faster iteration, cleaner reviews, fewer bugs | Medium | Extract ES modules (`routes/*.js`, `ui/*.js`) bundled via Wrangler / esbuild |
| **P2 — Product** | **Cross-Platform Voice Transcoding / AAC** | 100% Web <-> Android audio compatibility | Low | Prefer `audio/mp4` on Web `MediaRecorder`; waveform preview bars |
| **P3 — Long-Term** | **WebRTC Voice Rooms / Huddles** | Live study/gaming voice rooms inside Spaces | High | Cloudflare Calls / LiveKit SFU integration + Android WebRTC |

**Top 5 Highest-Impact Priorities:** (1) FCM background push notifications for Android, (2) D1 FTS5 full-text search indexing, (3) 1-minute cron/Durable Object scheduling precision, (4) Android thread view recycling (`RecyclerView`/adapter), and (5) Turnstile bot protection on Guest Mode.

---

## 11. Product and Business Potential
- **Target Audience & Use Cases:** Student study cohorts, college clubs, hackathon squads, indie project teams, and friend groups wanting private spaces with built-in events, polls, reminders, and zero-signup guest entry.
- **Positioning:** *"Lightweight private spaces with built-in coordination — without Discord clutter or Slack pricing."*
- **Possible Monetization (Speculative):** Freemium Space tiers (higher R2 storage quotas, larger upload limits, custom Space domains, longer Scheduled/Temp retention, and hosted team Spaces).
- **Infrastructure & Risks:** Cloudflare Workers/D1/R2 + Supabase Auth keep fixed baseline costs very low at early user counts, but competing against entrenched network effects (Discord/WhatsApp) is the primary adoption hurdle.

---

## 12. Overall Evaluation

| Dimension | Rating | Reasoning |
|---|---|---|
| **Feature Completeness** | **8.0 / 10** | Impressively broad feature set (Spaces, DMs, Polls, Temp Convs, Voice, Scheduled, Reminders, Events, Pulse, Saved, Catch-up, Guest Mode), missing only voice/video calls and mobile push. |
| **User Experience** | **7.0 / 10** | Clean dark/purple UI, fixed scroll pinning, and native Android feel; held back by modal-heavy secondary flows and missing mobile push. |
| **Performance** | **7.0 / 10** | Fast cold boot (`189 ms`, `17.4 MB` RAM on Android) and sub-200ms core APIs; D1 rate-limit writes, non-FTS search scans, and Android `LinearLayout` inflation limit scale. |
| **Security** | **7.5 / 10** | Strong JWT validation, parameterized SQL, R2 XSS headers, strict Guest token isolation, and 36 security/regression tests; lacks Turnstile on Guest join. |
| **Reliability** | **7.5 / 10** | Idempotent `clientId` sending, atomic scheduled claims, chunked D1 reaction queries, and 36 passing tests; 15m cron precision and untested authenticated Android runtime lower confidence. |
| **Android Implementation** | **7.0 / 10** | Remarkable zero-dependency `232 KB` native APK with broad parity; needs full authenticated live device testing and `RecyclerView` migration. |
| **Web Implementation** | **8.0 / 10** | Complete PWA with themes, drafts, offline retry, service worker, and verified DOM flows; `10.8k`-line single-file `app.js` needs modularization. |
| **Maintainability** | **5.5 / 10** | Monolithic `worker.js` (`8,725` LOC) and `app.js` (`10,854` LOC) without TypeScript or module boundaries slow refactoring. |
| **Product Differentiation** | **7.5 / 10** | Temp Convs (48h + 7d cooldown), Guest Mode (24h auto-purge), Space Pulse, and native Reminders/Events create a distinct niche. |
| **Overall Maturity** | **7.0 / 10** | Solid, well-tested local product ready for controlled beta once FCM push and live Android authenticated testing are completed. |

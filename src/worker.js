/**
 * Cove — small private spaces.
 *
 * Anyone can create a space (it gets a unique, shareable space ID) or join one
 * by entering that ID and picking a name that is unique inside the space.
 *
 * Identity is an account, never a device or a network. The client signs in
 * with email + password against Supabase Auth; Supabase issues a JWT whose
 * `sub` is the account UUID, and the Worker verifies that token on every
 * request. Every space, membership, message, reaction and upload in this
 * database is tied to that UUID, and every read goes through a membership
 * check for it — so one account can never reach another account's data.
 *
 * Messages can be edited by their author at any age and deleted by their
 * author for 24 hours, and can carry uploaded files or GIFs.
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SPACE_ICON_BYTES = 5 * 1024 * 1024;
const SPACE_ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const SAFE_INLINE_MEDIA = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/ogg",
  "audio/webm",
  "audio/mp4",
]);
const DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;
const TEMP_CONV_LIFETIME_MS = 48 * 60 * 60 * 1000;
const TEMP_CONV_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const TYPING_TTL_MS = 6000;
const MAX_TEXT = 4000;
const PULSE_CATEGORIES = new Set(["studying", "gaming", "chat", "help", "watching", "custom"]);

const COLORS = [
  "#8B7CFF",
  "#4FE3C1",
  "#FFB35C",
  "#FF7C92",
  "#6EC5FF",
  "#C9E265",
  "#E39BFF",
  "#7FE0A0",
];

const MEDIA_KINDS = new Set(["image", "video", "audio", "file", "gif"]);
const MEDIA_PROVIDERS = new Set(["giphy", "tenor"]);
const FILE_KEY = /^u\d+\/[a-f0-9]{16,64}\.[a-z0-9]{1,8}$/;
const FILE_OWNER = /^u(\d+)\//;
const NAME_CHARS = /^[\p{L}\p{N} ._-]+$/u;
const AVATAR_KEY = /^avatars\/[0-9a-f-]{20,64}\/[a-f0-9]{8,32}\.[a-z0-9]{2,5}$/i;
const BANNER_KEY = /^banners\/[0-9a-f-]{20,64}\/[a-f0-9]{8,32}\.[a-z0-9]{2,5}$/i;
const DM_FILE_KEY = /^dm\/[0-9a-f-]{20,64}\/[a-f0-9]{16,32}\.[a-z0-9]{1,8}$/i;
const TEMP_FILE_KEY = /^temp\/\d+\/u\d+\/[a-f0-9]{16,32}\.[a-z0-9]{1,8}$/;
const SPACE_ICON_KEY = /^space-icons\/[a-z0-9-]{1,48}\/[a-f0-9]{8,32}\.[a-z0-9]{2,5}$/i;
const VISIBILITIES = new Set(["everyone", "friends", "private"]);
const MESSAGE_PRIVACY = new Set(["everyone", "friends", "requests"]);
const FRIEND_REQUEST_PRIVACY = new Set(["everyone", "friends", "nobody"]);
const ONLINE_VISIBILITIES = new Set(["everyone", "friends", "nobody"]);
const PROFILE_THEMES = new Set(["dark", "midnight", "amoled", "light", "system"]);
const PROFILE_ACCENTS = new Set(["violet", "ocean", "lavender", "emerald", "amber", "rose"]);
const PROFILE_LAYOUTS = new Set(["comfortable", "compact"]);
const NOTIFICATION_LEVELS = new Set(["all", "mentions", "muted"]);
const TIME_HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/* Confirmed disposable-inbox providers. Domains are matched case-insensitively
 * and include their subdomains. vtmpj.net was verified as a 10minutemail.com
 * domain before being listed; ordinary providers are never inferred by TLD. */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "10minutemail.com", "10minutemail.net", "vtmpj.net", "vtmpj.com",
  "gonrr.net", "jbsze.com", "jbsze.net", "kjkpc.net", "onldm.net",
  "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "grr.la",
  "mailinator.com", "mailinator.net", "maildrop.cc", "getnada.com",
  "tempmail.com", "temp-mail.org", "throwawaymail.com", "yopmail.com",
  "dispostable.com", "fakeinbox.com", "trashmail.com", "mintemail.com",
  "emailondeck.com", "moakt.com", "minuteinbox.com", "burnermail.io",
]);
/* Accounts created before this policy remain usable and are flagged for
 * moderation instead of being deleted or silently locked out. */
const DISPOSABLE_POLICY_START = Date.UTC(2026, 11, 4);

function normalizeEmailDomain(email) {
  const value = String(email ?? "").trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at < 1 || at === value.length - 1) return "";
  return value.slice(at + 1).replace(/\.+$/, "");
}

function isDisposableEmail(email) {
  const domain = normalizeEmailDomain(email);
  if (!domain || !domain.includes(".")) return false;
  const labels = domain.split(".");
  for (let i = 0; i < labels.length - 1; i += 1) {
    if (DISPOSABLE_EMAIL_DOMAINS.has(labels.slice(i).join("."))) return true;
  }
  return false;
}

function isCoveAdmin(env, email) {
  const list = String(env.COVE_ADMIN_EMAILS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return Boolean(email && list.includes(String(email).toLowerCase()));
}

const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomSuffix(length = 4) {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

async function allowRate(db, key, limit, windowMs) {
  const start = Math.floor(Date.now() / windowMs) * windowMs;
  try {
    const row = await db
      .prepare(
        `INSERT INTO rate_limits (bucket_key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(bucket_key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .bind(key, start)
      .first();
    return Number(row?.count ?? 1) <= limit;
  } catch {
    return true;
  }
}

function clientIp(request) {
  return String(
    request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0] ||
      "unknown",
  ).trim();
}

/** Lowercase, no spaces — the part of a space ID people type and share. */
function spaceBase(raw) {
  const base = String(raw ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  return base || "cove";
}

function normalizeSpaceKey(raw) {
  let value = String(raw ?? "").trim().toLowerCase();
  if (!value) return "";
  // Accept a full link, a path such as /s/design-crew-k3f9, or the bare ID.
  const path = value.match(/\/s\/([a-z0-9-]+)/);
  if (path) value = path[1];
  return value.replace(/[^a-z0-9-]/g, "").slice(0, 48);
}

function cleanName(raw) {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 24);
  return name;
}

function validName(name) {
  return Boolean(name) && name.length >= 2 && NAME_CHARS.test(name);
}

function cleanSpaceName(raw) {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}

function readToken(request) {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

function splitToken(raw) {
  const value = String(raw ?? "").trim();
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const id = value.slice(0, dot);
  const secret = value.slice(dot + 1);
  if (!id || !secret) return null;
  return { id, secret };
}


/* ------------------------------------------------------------------ schema */

let schemaReady = false;

async function addColumn(db, table, column, type) {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all();
  const names = (info.results ?? []).map((row) => row.name);
  if (names.includes(column)) return;
  await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).run();
}

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value ?? ""));
  } catch {
    return null;
  }
}

function codepointSlice(value, maxCodepoints) {
  return [...String(value ?? "")].slice(0, maxCodepoints).join("");
}

function formatCooldownRemaining(remainingMs) {
  const ms = Math.max(0, Number(remainingMs) || 0);
  if (!ms) return "0 days, 0 hours";
  const hourMs = 60 * 60 * 1000;
  const dayMs = 24 * hourMs;
  let days = Math.floor(ms / dayMs);
  let hours = Math.ceil((ms % dayMs) / hourMs);
  if (hours >= 24) {
    days += 1;
    hours = 0;
  }
  const dayWord = days === 1 ? "day" : "days";
  const hourWord = hours === 1 ? "hour" : "hours";
  return `${days} ${dayWord}, ${hours} ${hourWord}`;
}

async function readLimitedBytes(request, maxBytes, tooLargeError) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: json({ error: tooLargeError }, 413) };
  }
  if (!request.body) {
    return { buffer: new ArrayBuffer(0) };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { error: json({ error: tooLargeError }, 413) };
      }
      chunks.push(value);
    }
  } catch {
    return { error: json({ error: "Could not read upload body." }, 400) };
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { buffer: combined.buffer };
}

const SCHEMA_VERSION = 15;

async function ensureSchema(db) {
  if (schemaReady) return;
  // Cloudflare may start a fresh isolate at any time. A tiny version table
  // avoids replaying every DDL statement and backfill on those cold starts.
  try {
    const row = await db.prepare("SELECT value FROM cove_meta WHERE key = 'schema_version'").first();
    if (Number(row?.value ?? 0) >= SCHEMA_VERSION) {
      schemaReady = true;
      return;
    }
  } catch { /* first deploy: the marker table does not exist yet */ }
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS spaces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      owner_id INTEGER,
      icon_key TEXT,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      secret_hash TEXT NOT NULL,
      device_hash TEXT,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      revoked_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      username TEXT,
      display_name TEXT,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      banner_url TEXT,
      pronouns TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      date_of_birth TEXT,
      dob_exact INTEGER NOT NULL DEFAULT 0,
      show_bio TEXT NOT NULL DEFAULT 'friends',
      show_pronouns TEXT NOT NULL DEFAULT 'friends',
      show_location TEXT NOT NULL DEFAULT 'private',
      show_interests TEXT NOT NULL DEFAULT 'private',
      show_website TEXT NOT NULL DEFAULT 'private',
      show_dob TEXT NOT NULL DEFAULT 'private',
      show_mutual_spaces TEXT NOT NULL DEFAULT 'friends',
      status TEXT NOT NULL DEFAULT 'offline',
      privacy_friend_requests TEXT NOT NULL DEFAULT 'everyone',
      privacy_messages TEXT NOT NULL DEFAULT 'friends',
      online_visibility TEXT NOT NULL DEFAULT 'everyone',
      theme TEXT NOT NULL DEFAULT 'dark',
      layout TEXT NOT NULL DEFAULT 'comfortable',
      sound INTEGER NOT NULL DEFAULT 1,
      notif_messages INTEGER NOT NULL DEFAULT 1,
      notif_requests INTEGER NOT NULL DEFAULT 1,
      notif_accepts INTEGER NOT NULL DEFAULT 1,
      notif_unread INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS friend_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_account TEXT NOT NULL,
      to_account TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(from_account, to_account)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS friendships (
      a TEXT NOT NULL,
      b TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (a, b)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS blocks (
      blocker TEXT NOT NULL,
      blocked TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker, blocked)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at INTEGER NOT NULL,
      last_message_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_pairs (
      a TEXT NOT NULL,
      b TEXT NOT NULL,
      conversation_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (a, b)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_account TEXT NOT NULL,
      to_account TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(from_account, to_account)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_participants (
      conversation_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      last_read_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      sender_account TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      media TEXT,
      client_id TEXT,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_reactions (
      message_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, account_id, emoji)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_message_hidden (
      message_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      hidden_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS dm_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      message_id INTEGER,
      actor_account TEXT,
      payload TEXT,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_display_names (
      space_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      PRIMARY KEY (space_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_notification_prefs (
      account_id TEXT NOT NULL,
      space_id INTEGER NOT NULL,
      platform TEXT NOT NULL DEFAULT 'web',
      badge INTEGER NOT NULL DEFAULT 1,
      sound INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, space_id, platform)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS friend_notification_prefs (
      account_id TEXT NOT NULL,
      friend_account TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'web',
      badge INTEGER NOT NULL DEFAULT 1,
      sound INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, friend_account, platform)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_pins (
      account_id TEXT NOT NULL,
      space_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, space_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_reads (
      account_id TEXT NOT NULL,
      space_id INTEGER NOT NULL,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, space_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS realtime_topics (
      account_id TEXT PRIMARY KEY,
      topic TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (
      bucket_key TEXT NOT NULL,
      window_start INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (bucket_key, window_start)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS presence (
      account_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      last_seen_at INTEGER NOT NULL,
      platform TEXT NOT NULL DEFAULT 'web',
      PRIMARY KEY (account_id, device_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      media TEXT,
      client_id TEXT,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      created_by INTEGER,
      max_uses INTEGER NOT NULL DEFAULT 0,
      uses INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      revoked_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS reactions (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS temp_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      creator_account_id TEXT NOT NULL,
      creator_user_id INTEGER NOT NULL,
      creator_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS temp_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      temp_conversation_id INTEGER NOT NULL,
      space_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      media TEXT,
      reply_to INTEGER,
      client_id TEXT,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS temp_reactions (
      message_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS temp_conv_cooldowns (
      account_id TEXT PRIMARY KEY,
      last_created_at INTEGER NOT NULL,
      next_eligible_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER NOT NULL,
      message_id INTEGER,
      creator_user_id INTEGER NOT NULL,
      creator_account_id TEXT NOT NULL,
      question TEXT NOT NULL,
      multiple_choice INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER,
      closed_at INTEGER,
      closed_by_user_id INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS poll_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      label TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id INTEGER NOT NULL,
      option_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, option_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS typing_states (
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (target_kind, target_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS saved_collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS saved_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      collection_id INTEGER,
      source_kind TEXT NOT NULL,
      space_id INTEGER,
      space_slug TEXT,
      conversation_id INTEGER,
      temp_conversation_id INTEGER,
      message_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_pulses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'custom',
      emoji TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_pulse_joins (
      pulse_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      emoji TEXT NOT NULL DEFAULT '✋',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (pulse_id, account_id, emoji)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS message_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      space_id INTEGER,
      space_slug TEXT,
      conversation_id INTEGER,
      temp_conversation_id INTEGER,
      message_id INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      remind_at INTEGER NOT NULL,
      completed_at INTEGER,
      created_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      starts_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      deleted_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS space_event_rsvps (
      event_id INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'going',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, account_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS guest_sessions (
      id TEXT PRIMARY KEY,
      space_id INTEGER NOT NULL,
      space_slug TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      display_name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_heartbeat INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER,
      cleanup_at INTEGER,
      cleaned_up INTEGER NOT NULL DEFAULT 0
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_guest_sessions_expiry ON guest_sessions(ended_at, expires_at)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_guest_sessions_cleanup ON guest_sessions(cleaned_up, cleanup_at)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS scheduled_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      space_id INTEGER,
      space_slug TEXT,
      conversation_id INTEGER,
      body TEXT NOT NULL,
      media TEXT,
      deliver_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_text TEXT,
      delivered_message_id INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due ON scheduled_messages(status, deliver_at)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_messages_space_id ON messages (space_id, id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_id ON dm_messages (conversation_id, id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_devices_user ON devices (user_id)`),
  ]);

  // Older single-space databases need these columns before any index uses them.
  await addColumn(db, "users", "space_id", "INTEGER");
  await addColumn(db, "spaces", "allow_guest", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "users", "is_guest", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "users", "guest_session_id", "TEXT");
  await addColumn(db, "messages", "space_id", "INTEGER");
  await addColumn(db, "messages", "media", "TEXT");
  await addColumn(db, "messages", "edited_at", "INTEGER");
  await addColumn(db, "messages", "deleted_at", "INTEGER");
  await addColumn(db, "messages", "client_id", "TEXT");
  await addColumn(db, "messages", "reply_to", "INTEGER");
  await addColumn(db, "messages", "pinned_at", "INTEGER");
      await addColumn(db, "users", "banned_at", "INTEGER");
  await addColumn(db, "users", "left_at", "INTEGER");
  await addColumn(db, "devices", "ip_hash", "TEXT");
  await addColumn(db, "spaces", "gif_key", "TEXT");
  await addColumn(db, "spaces", "icon_key", "TEXT");
  // Identity columns: a member row belongs to a Supabase account UUID, and a
  // space remembers which account created it.
  await addColumn(db, "users", "account_id", "TEXT");
  await addColumn(db, "spaces", "owner_account_id", "TEXT");
  // Account profile columns (added for the social layer).
  await addColumn(db, "accounts", "username", "TEXT");
  await addColumn(db, "accounts", "display_name", "TEXT");
  await addColumn(db, "accounts", "bio", "TEXT");
  await addColumn(db, "accounts", "avatar_url", "TEXT");
  await addColumn(db, "accounts", "status", "TEXT");
  await addColumn(db, "accounts", "privacy_friend_requests", "TEXT");
  await addColumn(db, "accounts", "privacy_messages", "TEXT");
  await addColumn(db, "accounts", "online_visibility", "TEXT");
  await addColumn(db, "accounts", "presence_until", "INTEGER");
  await addColumn(db, "accounts", "theme", "TEXT");
  await addColumn(db, "accounts", "accent", "TEXT");
  await addColumn(db, "accounts", "layout", "TEXT");
  await addColumn(db, "accounts", "dnd_enabled", "INTEGER");
  await addColumn(db, "accounts", "dnd_start", "TEXT");
  await addColumn(db, "accounts", "dnd_end", "TEXT");
  await addColumn(db, "space_notification_prefs", "level", "TEXT");
  await addColumn(db, "friend_notification_prefs", "level", "TEXT");
  await addColumn(db, "accounts", "sound", "INTEGER");
  await addColumn(db, "accounts", "notif_messages", "INTEGER");
  await addColumn(db, "accounts", "notif_requests", "INTEGER");
  await addColumn(db, "accounts", "notif_accepts", "INTEGER");
  await addColumn(db, "accounts", "notif_unread", "INTEGER");
  await addColumn(db, "accounts", "banner_url", "TEXT");
  await addColumn(db, "accounts", "pronouns", "TEXT");
  await addColumn(db, "accounts", "location", "TEXT");
  await addColumn(db, "accounts", "interests", "TEXT");
  await addColumn(db, "accounts", "website", "TEXT");
  await addColumn(db, "accounts", "date_of_birth", "TEXT");
  await addColumn(db, "accounts", "dob_exact", "INTEGER");
  await addColumn(db, "accounts", "show_bio", "TEXT");
  await addColumn(db, "accounts", "show_pronouns", "TEXT");
  await addColumn(db, "accounts", "show_location", "TEXT");
  await addColumn(db, "accounts", "show_interests", "TEXT");
  await addColumn(db, "accounts", "show_website", "TEXT");
  await addColumn(db, "accounts", "show_dob", "TEXT");
  await addColumn(db, "accounts", "show_mutual_spaces", "TEXT");
  await addColumn(db, "accounts", "suspended_at", "INTEGER");
  await addColumn(db, "accounts", "suspended_reason", "TEXT");
  await addColumn(db, "dm_messages", "client_id", "TEXT");
  await addColumn(db, "dm_messages", "reply_to", "INTEGER");
  await addColumn(db, "dm_conversations", "last_message_at", "INTEGER");
  await addColumn(db, "space_pins", "position", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "messages", "poll_id", "INTEGER");


  await db.batch([
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_messages_space ON messages (space_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_users_space ON users (space_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions (message_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_users_account ON users (account_id)`),
  ]);

  // Names are unique inside their space. Legacy rows might already clash, so a
  // failed index must not stop the site; the insert checks still enforce it.
  // Members who left free their name, so this index only covers active ones.
  try {
    const existing = await db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_users_space_name'")
      .first();
    if (existing && !String(existing.sql ?? "").includes("left_at IS NULL")) {
      await db.prepare("DROP INDEX IF EXISTS idx_users_space_name").run();
    }
    await db
      .prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_space_name ON users (space_id, name COLLATE NOCASE) WHERE left_at IS NULL",
      )
      .run();
  } catch {
    /* duplicates in very old data; uniqueness is still checked on join */
  }

  // Space names are unique; space IDs are generated once and never change.
  try {
    await db
      .prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_spaces_name ON spaces (name COLLATE NOCASE)")
      .run();
  } catch {
    /* legacy duplicates; creates and renames are still checked below */
  }

  try {
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_username ON accounts (username COLLATE NOCASE)").run();
  } catch { /* legacy duplicates; checked on set */ }
  try {
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_friend_requests_to ON friend_requests (to_account, status)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_friend_requests_from ON friend_requests (from_account, status)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_friendships_a ON friendships (a)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships (b)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_blocks_blocker ON blocks (blocker)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks (blocked)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_participants_account ON dm_participants (account_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages (conversation_id, id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_messages_client ON dm_messages (conversation_id, client_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_reactions_message ON dm_reactions (message_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_events_conversation ON dm_events (conversation_id, id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_requests_to ON dm_requests (to_account, status)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_requests_from ON dm_requests (from_account, status)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_edited ON messages (space_id, edited_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_deleted ON messages (space_id, deleted_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_space_pinned ON messages (space_id, pinned_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_space_client ON messages (space_id, user_id, client_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_temp_conv_space_exp ON temp_conversations (space_id, expires_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_temp_msg_conv_id ON temp_messages (temp_conversation_id, id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_temp_msg_client ON temp_messages (temp_conversation_id, user_id, client_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_temp_react_msg ON temp_reactions (message_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_polls_space_upd ON polls (space_id, updated_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_poll_options_poll ON poll_options (poll_id, position)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_poll_votes_poll_acc ON poll_votes (poll_id, account_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_typing_target_exp ON typing_states (target_kind, target_id, expires_at)").run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_collections_acct_name ON saved_collections (account_id, name COLLATE NOCASE)").run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_items_unique ON saved_items (account_id, source_kind, message_id)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_saved_items_acct ON saved_items (account_id, collection_id, created_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_space_pulses_active ON space_pulses (space_id, deleted_at, expires_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_space_created ON messages (space_id, deleted_at, created_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_created ON dm_messages (conversation_id, deleted_at, created_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_temp_messages_conv_created ON temp_messages (temp_conversation_id, deleted_at, created_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_reminders_acct_due ON message_reminders (account_id, completed_at, remind_at)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_space_events_active ON space_events (space_id, deleted_at, starts_at)").run();
  } catch { /* best effort */ }

  await migrateLegacySpace(db);
  await ensureUsernames(db);
  await ensureDmPairs(db);
  await db.prepare("CREATE TABLE IF NOT EXISTS cove_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  await db
    .prepare("INSERT INTO cove_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(String(SCHEMA_VERSION))
    .run();

  schemaReady = true;
}

/**
 * The first version of Cove had exactly one space and no space column. Keep
 * that data reachable at /s/cove instead of orphaning it.
 */
async function migrateLegacySpace(db) {
  const spaces = await db.prepare("SELECT COUNT(*) AS total FROM spaces").first();
  if (spaces && spaces.total > 0) return;

  const users = await db.prepare("SELECT COUNT(*) AS total FROM users").first();
  if (!users || users.total === 0) return;

  const owner = await db
    .prepare("SELECT id, created_at FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
    .first();

  const now = Date.now();
  const created = await db
    .prepare("INSERT INTO spaces (slug, name, owner_id, created_at) VALUES (?, ?, ?, ?)")
    .bind("cove", "Cove", owner?.id ?? null, owner?.created_at ?? now)
    .run();
  const spaceId = created.meta.last_row_id;

  await db.prepare("UPDATE users SET space_id = ? WHERE space_id IS NULL").bind(spaceId).run();
  await db.prepare("UPDATE messages SET space_id = ? WHERE space_id IS NULL").bind(spaceId).run();
}

/**
 * Every account needs a stable, globally unique username. Existing accounts are
 * backfilled from their email/display name once; their UUID never changes.
 */
async function assignUsername(db, row) {
  if (!row || row.username) return row?.username ?? null;
  const emailBase = String(row.email ?? "").split("@")[0] || "";
  let seed = String(emailBase || row.display_name || "").trim();
  // Older rows could contain the literal string "null" (or "null_Name")
  // when a display name was missing. Never turn that into a username.
  if (!seed || /^(null|undefined)(_|$)/i.test(seed)) seed = "cove";
  let base = `${seed}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 16);
  if (base.length < 3) base = `cove_${base}`.slice(0, 16);
  if (base.length < 3) base = "cove_user";
  let candidate = base;
  for (let i = 2; i < 10000; i += 1) {
    const taken = await db
      .prepare("SELECT 1 AS found FROM accounts WHERE username = ? COLLATE NOCASE AND id IS NOT ? LIMIT 1")
      .bind(candidate, row.id)
      .first();
    if (!taken) break;
    candidate = `${base.slice(0, 15)}_${i}`.slice(0, 20);
  }
  await db
    .prepare("UPDATE accounts SET username = ? WHERE id = ? AND (username IS NULL OR username = '')")
    .bind(candidate, row.id)
    .run();
  return candidate;
}

async function ensureUsernames(db) {
  const rows = await db
    .prepare("SELECT id, email, display_name, username FROM accounts WHERE username IS NULL OR username = '' LIMIT 500")
    .all();
  for (const row of rows.results ?? []) await assignUsername(db, row);
}

/** Canonical 1:1 conversation map so two people never get duplicate DMs. */
async function ensureDmPairs(db) {
  const rows = await db
    .prepare(
      `SELECT c.id, MIN(p.account_id) AS a, MAX(p.account_id) AS b, c.created_at,
              (SELECT MAX(m.created_at) FROM dm_messages m WHERE m.conversation_id = c.id) AS last_at
         FROM dm_conversations c JOIN dm_participants p ON p.conversation_id = c.id
        GROUP BY c.id HAVING COUNT(*) = 2`,
    )
    .all();
  for (const row of rows.results ?? []) {
    await db
      .prepare("INSERT OR IGNORE INTO dm_pairs (a, b, conversation_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(row.a, row.b, row.id, row.created_at ?? Date.now())
      .run();
    if (row.last_at) {
      await db
        .prepare("UPDATE dm_conversations SET last_message_at = ? WHERE id = ? AND last_message_at IS NULL")
        .bind(row.last_at, row.id)
        .run();
    }
  }
}

/* -------------------------------------------------------------------- auth */

/**
 * Accounts come from Supabase Auth. The browser signs in and gets a JWT; this
 * Worker checks the token's signature and expiry, then uses its `sub` claim
 * (the account UUID) as the only identity there is.
 */

const jwksCache = { url: "", at: 0, keys: [] };
const accountCache = new Map();
const ACCOUNT_CACHE_MS = 5_000;

function invalidateAccountCacheFor(accountId) {
  for (const [tok, entry] of accountCache.entries()) {
    if (entry?.account?.id === accountId) accountCache.delete(tok);
  }
}

/*
 * Presence is a heartbeat, not a login flag. `accounts.status` used to be set
 * to "online" when a profile was opened and never cleared, so anyone who had
 * ever used Cove stayed online forever. A device now keeps a row fresh while
 * it is connected, and a row that stops being refreshed expires on its own.
 * Logging out removes just that device's row, so other devices keep a person
 * online; the last device to leave is offline immediately.
 */
const PRESENCE_TTL_MS = 120_000;
const PRESENCE_TOUCH_MS = 40_000;
const PRESENCE_DEVICE_RE = /^[A-Za-z0-9_-]{6,64}$/;

function presenceDeviceId(request, payload = null) {
  const header = String(request.headers.get("x-cove-device") ?? "").trim();
  if (PRESENCE_DEVICE_RE.test(header)) return header;
  const body = String(payload?.deviceId ?? "").trim();
  return PRESENCE_DEVICE_RE.test(body) ? body : "";
}

function presenceDeviceValue(value) {
  const text = String(value ?? "").trim();
  return PRESENCE_DEVICE_RE.test(text) ? text : "";
}

/**
 * Presence columns for an accounts row. The `presence` table remains the
 * per-device record (so one device leaving does not log the others out);
 * accounts.status/last_seen_at are its cheap summary, refreshed by the
 * heartbeat, which keeps list queries single-statement and fast.
 */
function presenceColumns(alias) {
  // presence_until is a deadline written only by heartbeats and logouts, so
  // ordinary API traffic (or an old session) can never keep someone online.
  return `CASE WHEN ${alias}.presence_until > ? THEN 1 ELSE 0 END AS online,
              ${alias}.last_seen_at AS presence_last_seen`;
}

/** Refreshes this device's heartbeat, writing only when the row is stale. */
async function touchPresence(db, accountId, deviceId, platform) {
  if (!accountId || !PRESENCE_DEVICE_RE.test(String(deviceId ?? ""))) return;
  const now = Date.now();
  await db.batch([
    db.prepare(
      `INSERT INTO presence (account_id, device_id, last_seen_at, platform) VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, device_id) DO UPDATE
         SET last_seen_at = excluded.last_seen_at, platform = excluded.platform
       WHERE last_seen_at < ?`,
    ).bind(accountId, deviceId, now, platform || "web", now - PRESENCE_TOUCH_MS),
    db.prepare("UPDATE accounts SET last_seen_at = ?, status = 'online', presence_until = ? WHERE id = ?")
      .bind(now, now + PRESENCE_TTL_MS, accountId),
  ]);
}

/** Public project settings. The publishable key is safe in client code. */
const SUPABASE_FALLBACK_URL = "https://nyewotrpixfwgbgwdfky.supabase.co";
const SUPABASE_FALLBACK_KEY = "sb_publishable_1OTTC_0WuG7YBwZuwZW7bA_DZrvBkxk";

function supabaseBase(env) {
  const url = String(env.SUPABASE_URL ?? "").trim() || SUPABASE_FALLBACK_URL;
  return url.replace(/\/+$/, "");
}

function supabaseKey(env) {
  return String(env.SUPABASE_ANON_KEY ?? "").trim() || SUPABASE_FALLBACK_KEY;
}

/**
 * Realtime transport. D1 stays the only source of truth. Each account gets an
 * unguessable topic; only the authenticated owner can learn it. The Worker
 * publishes a small event after a message is validated and persisted, and the
 * browser reconnects to the normal authenticated API for the authoritative
 * record. The SSE stream remains the fallback when Broadcast is unavailable.
 */
async function realtimeTopic(db, accountId) {
  const existing = await db
    .prepare("SELECT topic FROM realtime_topics WHERE account_id = ? LIMIT 1")
    .bind(accountId)
    .first();
  if (existing?.topic) return existing.topic;
  const now = Date.now();
  const topic = `cove-${crypto.randomUUID()}`;
  await db
    .prepare(
      "INSERT OR IGNORE INTO realtime_topics (account_id, topic, created_at, updated_at) VALUES (?, ?, ?, ?)",
    )
    .bind(accountId, topic, now, now)
    .run();
  const saved = await db
    .prepare("SELECT topic FROM realtime_topics WHERE account_id = ? LIMIT 1")
    .bind(accountId)
    .first();
  return saved?.topic || topic;
}

async function broadcastTopics(env, topics, payload, event) {
  try {
    const messages = [...new Set((topics || []).filter(Boolean))].map((topic) => ({
      topic: String(topic).replace(/^realtime:/, ""),
      event,
      payload,
      private: false,
    }));
    if (!messages.length) return;
    await fetch(`${supabaseBase(env)}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: supabaseKey(env),
        authorization: `Bearer ${supabaseKey(env)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ messages }),
    });
  } catch (error) {
    console.warn("realtime broadcast failed", error?.message ?? error);
  }
}

async function broadcastRealtime(env, db, accountIds, payload, event = "new_message") {
  const ids = [...new Set((accountIds || []).filter(Boolean))];
  if (!ids.length) return;
  const marks = ids.map(() => "?").join(",");
  const rows = await db
    .prepare(`SELECT topic FROM realtime_topics WHERE account_id IN (${marks})`)
    .bind(...ids)
    .all();
  await broadcastTopics(env, (rows.results ?? []).map((row) => row.topic), payload, event);
}

function afterResponse(ctx, promise) {
  if (ctx?.waitUntil) ctx.waitUntil(promise);
  else promise.catch(() => undefined);
}

function base64UrlBytes(value) {
  const text = String(value ?? "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlJson(value) {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlBytes(value)));
  } catch {
    return null;
  }
}

async function signingKeys(env, force = false) {
  const base = supabaseBase(env);
  if (!base) return [];
  if (!force && jwksCache.url === base && Date.now() - jwksCache.at < 10 * 60 * 1000) {
    return jwksCache.keys;
  }

  let keys = [];
  try {
    const response = await fetch(`${base}/auth/v1/.well-known/jwks.json`, {
      headers: { apikey: supabaseKey(env) },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`jwks ${response.status}`);
    const data = await response.json();
    keys = Array.isArray(data.keys) ? data.keys : [];
  } catch (error) {
    console.error("jwks fetch failed", error?.message ?? error);
  }

  jwksCache.url = base;
  jwksCache.at = Date.now();
  jwksCache.keys = keys;
  return keys;
}

const JWT_ALGS = {
  ES256: {
    importParams: { name: "ECDSA", namedCurve: "P-256" },
    verifyParams: { name: "ECDSA", hash: "SHA-256" },
  },
  ES384: {
    importParams: { name: "ECDSA", namedCurve: "P-384" },
    verifyParams: { name: "ECDSA", hash: "SHA-384" },
  },
  RS256: {
    importParams: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    verifyParams: { name: "RSASSA-PKCS1-v1_5" },
  },
};

function validTokenClaims(payload, env) {
  if (!payload || typeof payload !== "object") return false;
  const now = Date.now();
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp * 1000 <= now) {
    return false;
  }
  if (typeof payload.nbf === "number" && payload.nbf * 1000 > now + 30_000) {
    return false;
  }
  if (payload.iss !== undefined) {
    const expectedIss = `${supabaseBase(env)}/auth/v1`;
    const actualIss = String(payload.iss ?? "").replace(/\/+$/, "");
    if (actualIss !== expectedIss) return false;
  }
  if (payload.aud !== undefined) {
    const audOk =
      payload.aud === "authenticated" ||
      (Array.isArray(payload.aud) && payload.aud.includes("authenticated"));
    if (!audOk) return false;
  }
  return true;
}

/**
 * Verifies a Supabase access token and returns its claims, or null. Projects
 * with asymmetric signing keys are verified locally against the project's
 * JWKS; projects still using a shared HS256 secret are verified by asking
 * Supabase, so no secret ever has to be stored here.
 */
async function verifyAccessToken(token, env) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  const header = base64UrlJson(headerPart);
  const payload = base64UrlJson(payloadPart);
  if (!header || !payload) return null;
  if (!validTokenClaims(payload, env)) return null;

  const alg = JWT_ALGS[header.alg];
  if (alg) {
    const keys = await signingKeys(env);
    const matches = (key) =>
      (!header.kid || key.kid === header.kid) &&
      (!key.use || key.use === "sig") &&
      (!key.alg || key.alg === header.alg);
    const jwk = keys.find(matches);
    const check = async (candidate) => {
      try {
        const key = await crypto.subtle.importKey("jwk", candidate, alg.importParams, false, ["verify"]);
        return await crypto.subtle.verify(
          alg.verifyParams,
          key,
          base64UrlBytes(signaturePart),
          encoder.encode(`${headerPart}.${payloadPart}`),
        );
      } catch (error) {
        console.error("jwt verify failed", error?.message ?? error);
        return false;
      }
    };

    if (jwk && (await check(jwk))) return payload;

    // A rotated signing key looks exactly like this, so refetch once before
    // rejecting the request.
    const rotated = (await signingKeys(env, true)).find(matches);
    if (rotated) {
      if (await check(rotated)) return payload;
    }
    return null;
  }

  const base = supabaseBase(env);
  if (!base) return null;
  try {
    const response = await fetch(`${base}/auth/v1/user`, {
      headers: {
        apikey: supabaseKey(env),
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return null;
    const user = await response.json();
    if (!user?.id) return null;
    return { ...payload, sub: user.id, email: user.email ?? payload.email ?? "" };
  } catch (error) {
    console.error("token check failed", error?.message ?? error);
    return null;
  }
}

async function rememberAccount(env, db, id, email, token) {
  const now = Date.now();
  // One upsert with RETURNING replaces the former select + upsert + select
  // (three D1 round trips) on every isolate that has not cached this account.
  let row = await db
    .prepare(
      `INSERT INTO accounts (id, email, created_at, last_seen_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         email = CASE WHEN excluded.email != '' THEN excluded.email ELSE accounts.email END,
         last_seen_at = excluded.last_seen_at
       RETURNING id, email, display_name, username, suspended_at, suspended_reason, created_at`,
    )
    .bind(id, email, now, now)
    .first();
  if (!row) return null;

  // First sight: adopt the real Supabase signup timestamp once (best effort).
  if (Number(row.created_at) === now) {
    try {
      const response = await fetch(`${supabaseBase(env)}/auth/v1/user`, {
        headers: { apikey: supabaseKey(env), authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        const parsed = Date.parse((await response.json())?.created_at ?? "");
        if (Number.isFinite(parsed)) {
          await db.prepare("UPDATE accounts SET created_at = ? WHERE id = ?").bind(parsed, id).run();
          row = { ...row, created_at: parsed };
        }
      }
    } catch {}
  }
  if (!row.username) await assignUsername(db, row);
  return {
    id,
    email: row.email ?? email,
    createdAt: row.created_at,
    suspendedAt: row.suspended_at ?? null,
    suspendedReason: row.suspended_reason ?? null,
  };
}

/** The account behind this request, or null. */
async function accountFor(request, env, db, rawToken = null) {
  const token = rawToken || readToken(request);
  if (!token) return null;

  const now = Date.now();
  const cached = accountCache.get(token);
  if (cached && cached.until > now && cached.expMs > now) return cached.account;
  if (cached) accountCache.delete(token);

  const payload = await verifyAccessToken(token, env);
  const id = String(payload?.sub ?? "");
  if (!/^[0-9a-f-]{20,64}$/i.test(id)) return null;
  const expMs = Number(payload.exp) * 1000;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return null;

  const account = await rememberAccount(env, db, id, String(payload.email ?? "").toLowerCase(), token);
  if (!account) return null;
  const lifetime = expMs - Date.now();
  if (lifetime <= 0) return null;
  accountCache.set(token, {
    account,
    expMs,
    until: Date.now() + Math.min(ACCOUNT_CACHE_MS, lifetime),
  });
  if (accountCache.size > 500) accountCache.clear();
  return account;
}

/* ----------------------------------------------------------- account profile */

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

/** A label safe to show to a person: never email, never null placeholders. */
function safeDisplayName(row, fallback = "Cove user") {
  for (const value of [row?.display_name, row?.username]) {
    const text = String(value ?? "").trim();
    if (!text || text.includes("@") || /^(null|undefined)(_|$)/i.test(text)) continue;
    return text;
  }
  return fallback;
}

function cleanUsername(raw) {
  return String(raw ?? "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
}

function validUsername(u) {
  return USERNAME_RE.test(u);
}

async function getAccountProfile(db, accountId) {
  const row = await db.prepare("SELECT * FROM accounts WHERE id = ?").bind(accountId).first();
  if (!row) return null;
  return {
    id: row.id,
    email: row.email ?? "",
    username: row.username ?? null,
    // Email is authentication data, never a display identity.
    displayName: safeDisplayName(row),
    bio: row.bio ?? "",
    avatarUrl: avatarUrlFor(row.avatar_url),
    bannerUrl: bannerUrlFor(row.banner_url),
    pronouns: row.pronouns ?? "",
    location: row.location ?? "",
    interests: row.interests ?? "",
    website: row.website ?? "",
    dateOfBirth: row.date_of_birth ?? "",
    dobExact: Boolean(row.dob_exact ?? 0),
    showBio: row.show_bio ?? "friends",
    showPronouns: row.show_pronouns ?? "friends",
    showLocation: row.show_location ?? "private",
    showInterests: row.show_interests ?? "private",
    showWebsite: row.show_website ?? "private",
    showDob: row.show_dob ?? "private",
    showMutualSpaces: row.show_mutual_spaces ?? "friends",
    status: row.status ?? "offline",
    privacyFriendRequests: row.privacy_friend_requests ?? "everyone",
    privacyMessages: row.privacy_messages ?? "friends",
    onlineVisibility: row.online_visibility ?? "everyone",
    theme: row.theme ?? "dark",
    accent: row.accent ?? "violet",
    layout: row.layout ?? "comfortable",
    dndEnabled: Boolean(row.dnd_enabled ?? 0),
    dndStart: row.dnd_start ?? "22:00",
    dndEnd: row.dnd_end ?? "07:00",
    sound: Boolean(row.sound ?? 1),
    notif: {
      messages: Boolean(row.notif_messages ?? 1),
      requests: Boolean(row.notif_requests ?? 1),
      accepts: Boolean(row.notif_accepts ?? 1),
      unread: Boolean(row.notif_unread ?? 1),
    },
    hasUsername: Boolean(row.username),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

async function updateAccountProfile(db, accountId, patch) {
  const fields = [];
  const values = [];
  const set = (col, val) => { fields.push(`${col} = ?`); values.push(val); };
  if (patch.username !== undefined) set("username", patch.username);
  if (patch.displayName !== undefined) set("display_name", patch.displayName);
  if (patch.bio !== undefined) set("bio", String(patch.bio).slice(0, 280));
  if (patch.avatarUrl !== undefined) set("avatar_url", patch.avatarUrl);
  if (patch.bannerUrl !== undefined) set("banner_url", patch.bannerUrl);
  if (patch.pronouns !== undefined) set("pronouns", String(patch.pronouns).slice(0, 40));
  if (patch.location !== undefined) set("location", String(patch.location).slice(0, 80));
  if (patch.interests !== undefined) set("interests", String(patch.interests).slice(0, 240));
  if (patch.website !== undefined) set("website", String(patch.website).slice(0, 200));
  if (patch.dateOfBirth !== undefined) set("date_of_birth", patch.dateOfBirth || null);
  if (patch.dobExact !== undefined) set("dob_exact", patch.dobExact ? 1 : 0);
  if (patch.showBio !== undefined) set("show_bio", VISIBILITIES.has(patch.showBio) ? patch.showBio : "friends");
  if (patch.showPronouns !== undefined) set("show_pronouns", VISIBILITIES.has(patch.showPronouns) ? patch.showPronouns : "friends");
  if (patch.showLocation !== undefined) set("show_location", VISIBILITIES.has(patch.showLocation) ? patch.showLocation : "private");
  if (patch.showInterests !== undefined) set("show_interests", VISIBILITIES.has(patch.showInterests) ? patch.showInterests : "private");
  if (patch.showWebsite !== undefined) set("show_website", VISIBILITIES.has(patch.showWebsite) ? patch.showWebsite : "private");
  if (patch.showDob !== undefined) set("show_dob", VISIBILITIES.has(patch.showDob) ? patch.showDob : "private");
  if (patch.showMutualSpaces !== undefined) set("show_mutual_spaces", VISIBILITIES.has(patch.showMutualSpaces) ? patch.showMutualSpaces : "friends");
  if (patch.status !== undefined) set("status", patch.status === "online" ? "online" : "offline");
  if (patch.privacyFriendRequests !== undefined && FRIEND_REQUEST_PRIVACY.has(patch.privacyFriendRequests)) {
    set("privacy_friend_requests", patch.privacyFriendRequests);
  }
  if (patch.privacyMessages !== undefined && MESSAGE_PRIVACY.has(patch.privacyMessages)) {
    set("privacy_messages", patch.privacyMessages);
  }
  if (patch.onlineVisibility !== undefined && ONLINE_VISIBILITIES.has(patch.onlineVisibility)) {
    set("online_visibility", patch.onlineVisibility);
  }
  if (patch.theme !== undefined && PROFILE_THEMES.has(patch.theme)) set("theme", patch.theme);
  if (patch.accent !== undefined && PROFILE_ACCENTS.has(patch.accent)) set("accent", patch.accent);
  if (patch.layout !== undefined && PROFILE_LAYOUTS.has(patch.layout)) set("layout", patch.layout);
  if (patch.dndEnabled !== undefined) set("dnd_enabled", patch.dndEnabled ? 1 : 0);
  if (patch.dndStart !== undefined && TIME_HHMM.test(patch.dndStart)) set("dnd_start", patch.dndStart);
  if (patch.dndEnd !== undefined && TIME_HHMM.test(patch.dndEnd)) set("dnd_end", patch.dndEnd);
  if (patch.sound !== undefined) set("sound", patch.sound ? 1 : 0);
  if (patch.notif) {
    if (patch.notif.messages !== undefined) set("notif_messages", patch.notif.messages ? 1 : 0);
    if (patch.notif.requests !== undefined) set("notif_requests", patch.notif.requests ? 1 : 0);
    if (patch.notif.accepts !== undefined) set("notif_accepts", patch.notif.accepts ? 1 : 0);
    if (patch.notif.unread !== undefined) set("notif_unread", patch.notif.unread ? 1 : 0);
  }
  if (!fields.length) return;
  values.push(accountId);
  await db.prepare(`UPDATE accounts SET ${fields.join(", ")} WHERE id = ?`).bind(...values).run();
}

async function usernameAvailable(db, username, exceptAccountId = null) {
  if (!validUsername(username)) return false;
  const row = await db
    .prepare("SELECT id FROM accounts WHERE username = ? COLLATE NOCASE AND id IS NOT ? LIMIT 1")
    .bind(username, exceptAccountId)
    .first();
  return !row;
}

async function findAccountByUsername(db, username) {
  return db.prepare("SELECT * FROM accounts WHERE username = ? COLLATE NOCASE LIMIT 1").bind(username).first();
}

function canSeeField(visibility, isSelf, isFriend) {
  if (isSelf) return true;
  if (visibility === "everyone") return true;
  if (visibility === "friends") return isFriend;
  return false;
}

async function mutualSpacesFor(db, viewerId, targetId) {
  if (!viewerId || !targetId) return [];
  const rows = await db
    .prepare(
      `SELECT s.slug AS id, s.name, s.icon_key
         FROM users a
         JOIN users b ON b.space_id = a.space_id AND b.account_id = ?
         JOIN spaces s ON s.id = a.space_id
        WHERE a.account_id = ? AND a.left_at IS NULL AND a.banned_at IS NULL
          AND b.left_at IS NULL AND b.banned_at IS NULL
        ORDER BY s.name COLLATE NOCASE ASC LIMIT 20`,
    )
    .bind(targetId, viewerId)
    .all();
  return (rows.results ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    iconUrl: spaceIconUrl({ icon_key: row.icon_key }),
  }));
}

function visiblePresence(row, isSelf, isFriend) {
  const onlineVisibility = row?.online_visibility ?? "everyone";
  const canSeeOnline =
    isSelf ||
    onlineVisibility === "everyone" ||
    (onlineVisibility === "friends" && isFriend);
  const online = canSeeOnline && Boolean(row?.online);
  return {
    canSeeOnline,
    status: online ? "online" : "offline",
    lastSeenAt: canSeeOnline ? Number(row?.presence_last_seen ?? row?.last_seen_at ?? 0) || null : null,
  };
}

/** Public profile: privacy is enforced here, never only in the browser. */
async function publicAccountProfile(db, viewerId, targetId) {
  if (await isBlockedEither(db, viewerId, targetId)) return null;
  const row = await db
    .prepare(`SELECT a.*, ${presenceColumns("a")} FROM accounts a WHERE a.id = ?`)
    .bind(Date.now(), targetId)
    .first();
  if (!row) return null;
  const isSelf = viewerId === targetId;
  const isFriend = !isSelf && (await areFriends(db, viewerId, targetId));
  let friendStatus = isSelf ? "self" : isFriend ? "friends" : "none";
  let friendRequestId = null;
  if (!isSelf && !isFriend) {
    const outgoing = await db
      .prepare("SELECT id FROM friend_requests WHERE from_account = ? AND to_account = ? AND status = 'pending' LIMIT 1")
      .bind(viewerId, targetId)
      .first();
    if (outgoing) {
      friendStatus = "outgoing";
      friendRequestId = outgoing.id;
    } else {
      const incoming = await db
        .prepare("SELECT id FROM friend_requests WHERE from_account = ? AND to_account = ? AND status = 'pending' LIMIT 1")
        .bind(targetId, viewerId)
        .first();
      if (incoming) {
        friendStatus = "incoming";
        friendRequestId = incoming.id;
      }
    }
  }

  const vis = visiblePresence(row, isSelf, isFriend);

  const profile = {
    id: row.id,
    username: row.username ?? null,
    displayName: safeDisplayName(row),
    avatarUrl: avatarUrlFor(row.avatar_url),
    bannerUrl: bannerUrlFor(row.banner_url),
    status: vis.status,
    lastSeenAt: vis.lastSeenAt,
    onlineVisible: vis.canSeeOnline,
    createdAt: row.created_at,
    isSelf,
    isFriend,
    friendStatus,
    friendRequestId,
    mutualSpaces: [],
  };

  if (canSeeField(row.show_bio ?? "friends", isSelf, isFriend)) profile.bio = row.bio ?? "";
  if (canSeeField(row.show_pronouns ?? "friends", isSelf, isFriend)) profile.pronouns = row.pronouns ?? "";
  if (canSeeField(row.show_location ?? "private", isSelf, isFriend)) profile.location = row.location ?? "";
  if (canSeeField(row.show_interests ?? "private", isSelf, isFriend)) profile.interests = row.interests ?? "";
  if (canSeeField(row.show_website ?? "private", isSelf, isFriend)) profile.website = row.website ?? "";
  if (canSeeField(row.show_dob ?? "private", isSelf, isFriend) && row.date_of_birth) {
    if (row.dob_exact) profile.dateOfBirth = row.date_of_birth;
    else {
      const date = new Date(`${row.date_of_birth}T00:00:00Z`);
      if (!Number.isNaN(date.getTime())) {
        profile.birthday = {
          month: date.getUTCMonth() + 1,
          year: date.getUTCFullYear(),
        };
      }
    }
  }
  if (canSeeField(row.show_mutual_spaces ?? "friends", isSelf, isFriend)) {
    profile.mutualSpaces = await mutualSpacesFor(db, viewerId, targetId);
  }

  return profile;
}

async function searchUsers(db, q, accountId) {
  const term = String(q ?? "").trim().toLowerCase().slice(0, 40);
  if (!term) return [];
  const rows = await db
    .prepare(
      `SELECT a.id, a.username, a.display_name, a.avatar_url, a.online_visibility,
              ${presenceColumns("a")},
              EXISTS(
                SELECT 1 FROM friendships f
                 WHERE (f.a = ? AND f.b = a.id) OR (f.a = a.id AND f.b = ?)
              ) AS is_friend
         FROM accounts a
        WHERE a.username IS NOT NULL AND a.username LIKE ? COLLATE NOCASE
          AND a.id != ?
          AND NOT EXISTS (
            SELECT 1 FROM blocks b
             WHERE (b.blocker = ? AND b.blocked = a.id) OR (b.blocker = a.id AND b.blocked = ?)
          )
        ORDER BY a.username COLLATE NOCASE ASC
        LIMIT 20`,
    )
    .bind(Date.now(), accountId, accountId, `%${term}%`, accountId, accountId, accountId)
    .all();

  return (rows.results ?? []).map((r) => {
    const vis = visiblePresence(r, false, Boolean(r.is_friend));
    return {
      id: r.id,
      username: r.username,
      displayName: safeDisplayName(r, r.username),
      avatarUrl: avatarUrlFor(r.avatar_url),
      status: vis.status,
      lastSeenAt: vis.lastSeenAt,
    };
  });
}

/* -------------------------------------------------------------- friendships */

async function areFriends(db, a, b) {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  const row = await db.prepare("SELECT 1 AS found FROM friendships WHERE a = ? AND b = ?").bind(lo, hi).first();
  return Boolean(row);
}

async function isBlockedEither(db, a, b) {
  const row = await db
    .prepare("SELECT 1 AS found FROM blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?) LIMIT 1")
    .bind(a, b, b, a)
    .first();
  return Boolean(row);
}

function accountSummary(profile) {
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    status: profile.status,
    createdAt: profile.createdAt,
  };
}

/** Shapes an accounts row like accountSummary() for the set-based list reads. */
function accountRowSummary(row, isFriend = false) {
  if (!row) return null;
  const vis = visiblePresence(row, false, isFriend);
  return {
    id: row.id,
    username: row.username ?? null,
    displayName: safeDisplayName(row),
    avatarUrl: avatarUrlFor(row.avatar_url),
    status: vis.status,
    lastSeenAt: vis.lastSeenAt,
    createdAt: row.created_at ?? null,
  };
}

/*
 * Friends and requests used to look each profile up in a loop, which cost one
 * D1 round trip per friend. These joins return the same summaries in a single
 * statement, so the list cost no longer grows with the number of friends.
 */
async function friendsList(db, accountId) {
  const rows = await db
    .prepare(
      `SELECT a.id, a.username, a.display_name, a.avatar_url, a.created_at, a.online_visibility,
              ${presenceColumns("a")},
              f.created_at AS friends_since
         FROM friendships f
         JOIN accounts a ON a.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
        WHERE f.a = ? OR f.b = ?
        ORDER BY f.created_at DESC
        LIMIT 500`,
    )
    .bind(Date.now(), accountId, accountId, accountId)
    .all();
  return (rows.results ?? []).map((row) => ({
    ...accountRowSummary(row, true),
    friendsSince: row.friends_since,
  }));
}

async function pendingRequests(db, accountId) {
  const rows = await db
    .prepare(
      `SELECT fr.id AS request_id, fr.created_at AS request_created,
              a.id, a.username, a.display_name, a.avatar_url, a.created_at, a.online_visibility,
              ${presenceColumns("a")}
         FROM friend_requests fr
         JOIN accounts a ON a.id = fr.from_account
        WHERE fr.to_account = ? AND fr.status = 'pending'
        ORDER BY fr.created_at DESC
        LIMIT 200`,
    )
    .bind(Date.now(), accountId)
    .all();
  return (rows.results ?? []).map((row) => ({
    requestId: row.request_id,
    from: accountRowSummary(row, false),
    createdAt: row.request_created,
  }));
}

async function sentRequests(db, accountId) {
  const rows = await db
    .prepare(
      `SELECT fr.id AS request_id, fr.created_at AS request_created,
              a.id, a.username, a.display_name, a.avatar_url, a.created_at, a.online_visibility,
              ${presenceColumns("a")}
         FROM friend_requests fr
         JOIN accounts a ON a.id = fr.to_account
        WHERE fr.from_account = ? AND fr.status = 'pending'
        ORDER BY fr.created_at DESC
        LIMIT 200`,
    )
    .bind(Date.now(), accountId)
    .all();
  return (rows.results ?? []).map((row) => ({
    requestId: row.request_id,
    to: accountRowSummary(row, false),
    createdAt: row.request_created,
  }));
}

async function blockedList(db, accountId) {
  const rows = await db
    .prepare(
      `SELECT b.created_at AS blocked_at,
              a.id, a.username, a.display_name, a.avatar_url, a.created_at
         FROM blocks b JOIN accounts a ON a.id = b.blocked
        WHERE b.blocker = ?
        ORDER BY b.created_at DESC
        LIMIT 200`,
    )
    .bind(accountId)
    .all();
  return (rows.results ?? []).map((row) => ({
    id: row.id,
    username: row.username ?? null,
    displayName: safeDisplayName(row),
    avatarUrl: avatarUrlFor(row.avatar_url),
    status: "offline",
    lastSeenAt: null,
    createdAt: row.created_at ?? null,
    blockedAt: row.blocked_at,
  }));
}

/* ---------------------------------------------------------- direct messages */

async function findOrCreateDm(db, a, b) {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  const pair = await db
    .prepare("SELECT conversation_id FROM dm_pairs WHERE a = ? AND b = ? LIMIT 1")
    .bind(lo, hi)
    .first();
  if (pair) return pair.conversation_id;

  // Older databases predate dm_pairs. Reuse their oldest 1:1 conversation.
  const existing = await db
    .prepare(
      `SELECT dp1.conversation_id AS id
         FROM dm_participants dp1 JOIN dm_participants dp2
           ON dp1.conversation_id = dp2.conversation_id
        WHERE dp1.account_id = ? AND dp2.account_id = ?
        ORDER BY dp1.conversation_id ASC LIMIT 1`,
    )
    .bind(a, b)
    .first();
  if (existing) {
    await db
      .prepare("INSERT OR IGNORE INTO dm_pairs (a, b, conversation_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(lo, hi, existing.id, Date.now())
      .run();
    return existing.id;
  }

  const now = Date.now();
  const created = await db.prepare("INSERT INTO dm_conversations (created_at) VALUES (?)").bind(now).run();
  const convId = created.meta.last_row_id;
  await db.batch([
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)").bind(convId, a, now, now),
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)").bind(convId, b, now, 0),
    db.prepare("INSERT OR IGNORE INTO dm_pairs (a, b, conversation_id, created_at) VALUES (?, ?, ?, ?)").bind(lo, hi, convId, now),
  ]);
  return convId;
}

async function dmConversations(db, accountId) {
  // Previously this ran two extra queries per conversation (other participant
  // + last message) plus a profile lookup. One joined statement returns the
  // whole sidebar list in a single D1 round trip.
  const rows = await db
    .prepare(
      `SELECT c.id, c.created_at, c.last_message_at,
              (SELECT COUNT(*) FROM dm_messages m
                WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
                  AND m.sender_account != ?
                  AND m.created_at > COALESCE((SELECT last_read_at FROM dm_participants WHERE conversation_id = c.id AND account_id = ?),0)) AS unread,
              a.id AS other_id, a.username, a.display_name, a.avatar_url, a.online_visibility,
              ${presenceColumns("a")},
              EXISTS(
                SELECT 1 FROM friendships f
                 WHERE (f.a = ? AND f.b = a.id) OR (f.a = a.id AND f.b = ?)
              ) AS is_friend,
              lm.id AS last_id, lm.body AS last_body, lm.media AS last_media,
              lm.created_at AS last_created_at, lm.sender_account AS last_sender
         FROM dm_conversations c
         JOIN dm_participants me ON me.conversation_id = c.id AND me.account_id = ?
         JOIN dm_participants otherp ON otherp.conversation_id = c.id AND otherp.account_id != ?
         JOIN accounts a ON a.id = otherp.account_id
         JOIN dm_messages lm ON lm.id = (
                SELECT m.id FROM dm_messages m
                 WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
                 ORDER BY m.id DESC LIMIT 1)
        WHERE c.id IN (SELECT conversation_id FROM dm_participants WHERE account_id = ?)
        ORDER BY COALESCE(c.last_message_at, lm.created_at, c.created_at) DESC, c.id DESC`,
    )
    .bind(accountId, accountId, accountId, Date.now(), accountId, accountId, accountId, accountId, accountId, accountId)
    .all();

  return (rows.results ?? []).map((r) => {
    const media = parseMedia(r.last_media);
    const vis = r.other_id ? visiblePresence(r, false, Boolean(r.is_friend)) : null;
    return {
      id: r.id,
      other: r.other_id
        ? {
            id: r.other_id,
            username: r.username ?? null,
            displayName: safeDisplayName(r),
            avatarUrl: avatarUrlFor(r.avatar_url),
            status: vis.status,
            lastSeenAt: vis.lastSeenAt,
          }
        : null,
      unread: r.unread ?? 0,
      lastMessage: r.last_id
        ? {
            id: r.last_id,
            body: r.last_body || media[0]?.name || (media[0]?.kind === "gif" ? "GIF" : "Attachment"),
            createdAt: r.last_created_at,
            mine: r.last_sender === accountId,
          }
        : null,
      createdAt: r.created_at,
      lastMessageAt: r.last_message_at ?? r.created_at,
    };
  });
}

function dmMessagePublic(row, accountId) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderAccountId: row.sender_account,
    senderName: safeDisplayName(row),
    senderUsername: row.username ?? null,
    senderAvatar: avatarUrlFor(row.avatar_url),
    body: row.body ?? "",
    media: parseMedia(row.media),
    clientId: row.client_id ?? null,
    createdAt: row.created_at,
    editedAt: row.edited_at ?? null,
    replyTo: row.reply_to ?? null,
    reactions: Array.isArray(row.reactions) ? row.reactions : [],
    mine: row.sender_account === accountId,
  };
}

const DM_MESSAGE_SELECT = `SELECT m.*, a.username, a.display_name, a.avatar_url
  FROM dm_messages m LEFT JOIN accounts a ON a.id = m.sender_account`;

async function dmReactionMap(db, messageIds, accountId) {
  const ids = [...new Set(messageIds.map(Number).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  // D1 caps a statement at 100 bound parameters, so a full page of messages
  // needs its reaction lookup split across a few chunks.
  for (let start = 0; start < ids.length; start += 90) {
    const chunk = ids.slice(start, start + 90);
    const slots = chunk.map(() => "?").join(",");
    const rows = await db
      .prepare(
        `SELECT message_id, emoji, COUNT(*) AS total,
                MAX(CASE WHEN account_id = ? THEN 1 ELSE 0 END) AS mine
           FROM dm_reactions WHERE message_id IN (${slots})
          GROUP BY message_id, emoji ORDER BY MIN(created_at) ASC`,
      )
      .bind(accountId, ...chunk)
      .all();
    for (const row of rows.results ?? []) {
      if (!out.has(row.message_id)) out.set(row.message_id, []);
      out.get(row.message_id).push({
        emoji: row.emoji,
        count: Number(row.total ?? 0),
        mine: Boolean(row.mine),
      });
    }
  }
  return out;
}

async function dmMessagesFor(db, conversationId, after, accountId, before = 0, around = 0) {
  let rows;
  let hasMore = false;
  let hasNewer = false;
  if (around > 0 && !after && !before) {
    const [olderRes, newerRes] = await db.batch([
      db
        .prepare(
          `${DM_MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
             AND m.id <= ? ORDER BY m.id DESC LIMIT 51`,
        )
        .bind(conversationId, accountId, around),
      db
        .prepare(
          `${DM_MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
             AND m.id > ? ORDER BY m.id ASC LIMIT 51`,
        )
        .bind(conversationId, accountId, around),
    ]);
    let older = olderRes.results ?? [];
    let newer = newerRes.results ?? [];
    hasMore = older.length > 50;
    hasNewer = newer.length > 50;
    if (hasMore) older = older.slice(0, 50);
    if (hasNewer) newer = newer.slice(0, 50);
    const list = [...older.reverse(), ...newer];
    const reactions = await dmReactionMap(db, list.map((row) => row.id), accountId);
    return {
      messages: list.map((row) => dmMessagePublic({ ...row, reactions: reactions.get(row.id) || [] }, accountId)),
      hasMore,
      hasNewer,
    };
  }
  if (after) {
    rows = await db
      .prepare(
        `${DM_MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
           AND m.id > ? ORDER BY m.id ASC LIMIT 200`,
      )
      .bind(conversationId, accountId, after)
      .all();
  } else if (before) {
    rows = await db
      .prepare(
        `${DM_MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
           AND m.id < ? ORDER BY m.id DESC LIMIT 51`,
      )
      .bind(conversationId, accountId, before)
      .all();
  } else {
    rows = await db
      .prepare(
        `${DM_MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)
           ORDER BY m.id DESC LIMIT 101`,
      )
      .bind(conversationId, accountId)
      .all();
  }
  let list = rows.results ?? [];
  if (!after) {
    const pageSize = before ? 50 : 100;
    hasMore = list.length > pageSize;
    if (hasMore) list = list.slice(0, pageSize);
    list = [...list].reverse();
  }
  const reactions = await dmReactionMap(db, list.map((row) => row.id), accountId);
  return {
    messages: list.map((row) => dmMessagePublic({ ...row, reactions: reactions.get(row.id) || [] }, accountId)),
    hasMore,
    hasNewer,
  };
}

async function dmRequestsFor(db, accountId) {
  // Joined profile data removes the per-request profile lookup.
  const rows = await db
    .prepare(
      `SELECT r.id, r.created_at, (r.to_account = ?) AS incoming,
              a.id AS other_id, a.username, a.display_name, a.avatar_url, a.online_visibility,
              ${presenceColumns("a")}
         FROM dm_requests r
         JOIN accounts a ON a.id = CASE WHEN r.from_account = ? THEN r.to_account ELSE r.from_account END
        WHERE r.status = 'pending' AND (r.from_account = ? OR r.to_account = ?)
        ORDER BY r.created_at DESC LIMIT 30`,
    )
    .bind(accountId, Date.now(), accountId, accountId, accountId)
    .all();
  return (rows.results ?? []).map((row) => {
    const vis = visiblePresence(row, false, false);
    return {
      id: row.id,
      incoming: Boolean(row.incoming),
      other: {
        id: row.other_id,
        username: row.username ?? null,
        displayName: safeDisplayName(row),
        avatarUrl: avatarUrlFor(row.avatar_url),
        status: vis.status,
        lastSeenAt: vis.lastSeenAt,
      },
      createdAt: row.created_at,
    };
  });
}

async function logDmEvent(db, conversationId, kind, messageId, actor, payload) {
  await db
    .prepare("INSERT INTO dm_events (conversation_id, kind, message_id, actor_account, payload, created_at) VALUES (?,?,?,?,?,?)")
    .bind(conversationId, kind, messageId ?? null, actor, payload ? JSON.stringify(payload) : null, Date.now())
    .run();
}

/** The member row this account holds in a space, including left/banned rows. */
async function memberRowFor(db, accountId, spaceKey) {
  if (!accountId) return null;
  return db
    .prepare(
      `SELECT u.id AS user_id, u.name, u.color, u.role, u.space_id, u.account_id,
              u.banned_at, u.left_at,
              s.slug AS space_slug, s.name AS space_name, s.icon_key AS space_icon_key,
              s.owner_id, s.owner_account_id
         FROM users u JOIN spaces s ON s.id = u.space_id
        WHERE s.slug = ? AND u.account_id = ?
        ORDER BY (u.left_at IS NOT NULL) ASC, u.id DESC
        LIMIT 1`,
    )
    .bind(spaceKey, accountId)
    .first();
}

function memberFrom(row, account) {
  return {
    id: row.user_id,
    accountId: row.account_id ?? account?.id ?? null,
    email: account?.email ?? "",
    name: row.name,
    color: row.color,
    role: row.role,
    spaceId: row.space_id,
    space: {
      id: row.space_slug,
      name: row.space_name,
      iconUrl: spaceIconUrl({ icon_key: row.space_icon_key }),
    },
  };
}

/** The membership for this request in a space, or null when not allowed in. */
async function memberIn(request, env, db, spaceKey, account = null) {
  if (!account) {
    const guest = await guestFor(request, db, spaceKey);
    if (guest) return guest;
  }
  const who = account || (await accountFor(request, env, db));
  if (!who) return null;
  const row = await memberRowFor(db, who.id, normalizeSpaceKey(spaceKey));
  if (!row || row.left_at || row.banned_at) return null;
  return memberFrom(row, who);
}

/**
 * One-time bridge for members who existed before accounts: a still-present
 * device token proves that member row belongs to whoever is signing up on the
 * same device, so their old messages keep their author.
 */
async function claimLegacyMember(db, raw, spaceId, accountId) {
  const parsed = splitToken(raw);
  if (!parsed || !accountId) return null;

  const row = await db
    .prepare(
      `SELECT d.user_id, d.device_hash, u.space_id, u.left_at, u.banned_at, u.account_id
         FROM devices d JOIN users u ON u.id = d.user_id
        WHERE d.id = ? AND d.revoked_at IS NULL`,
    )
    .bind(parsed.id)
    .first();

  if (!row || !row.device_hash) return null;
  if (row.space_id !== spaceId || row.left_at || row.banned_at || row.account_id) return null;
  if ((await sha256(parsed.secret)) !== row.device_hash) return null;

  await db.prepare("UPDATE users SET account_id = ? WHERE id = ?").bind(accountId, row.user_id).run();
  return row.user_id;
}

async function nameTaken(db, spaceId, name, exceptId = null) {
  const row = await db
    .prepare(
      `SELECT id FROM users
        WHERE space_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?
          AND left_at IS NULL
        LIMIT 1`,
    )
    .bind(spaceId, name, exceptId)
    .first();
  return Boolean(row);
}


function publicUser(user) {
  return { id: user.id, name: user.name, color: user.color, role: user.role };
}

function avatarUrlFor(key) {
  if (!key) return null;
  if (String(key).startsWith("/api/")) return key;
  return `/api/avatars/${key}`;
}

function bannerUrlFor(key) {
  if (!key) return null;
  if (String(key).startsWith("/api/")) return key;
  return `/api/banners/${key}`;
}

function spaceIconUrl(space) {
  if (!space?.icon_key) return null;
  if (String(space.icon_key).startsWith("/api/")) return space.icon_key;
  return `/api/space-icons/${String(space.icon_key).replace(/^space-icons\//, "")}`;
}

function publicSpace(space) {
  return {
    id: space.slug,
    name: space.name,
    iconUrl: spaceIconUrl(space),
    allowGuest: Boolean(space.allow_guest),
  };
}

/* ---------------------------------------------------------------- messages */

function parseMedia(raw) {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function isSafeMediaUrl(value, allowInternal = true) {
  const s = String(value ?? "");
  if (!s) return false;
  if (/^https?:\/\//i.test(s)) return true;
  if (!allowInternal) return false;
  return s.startsWith("/api/files/") || s.startsWith("/api/dm-files/");
}

function sanitizeMedia(items, owner = null) {
  if (!Array.isArray(items)) return [];
  return items
    .slice(0, 10)
    .map((item) => {
      const kind = MEDIA_KINDS.has(item?.kind) ? item.kind : "file";
      const out = { kind };
      if (item.key) out.key = String(item.key).slice(0, 200);
      if (item.url) out.url = String(item.url).slice(0, 1200);
      if (item.preview && isSafeMediaUrl(item.preview)) out.preview = String(item.preview).slice(0, 1200);
      if (item.name) out.name = String(item.name).slice(0, 120);
      if (item.type) out.type = String(item.type).slice(0, 90);
      if (Number.isFinite(item.size)) out.size = Math.max(0, Math.floor(item.size));
      if (Number.isFinite(item.width)) out.width = Math.floor(item.width);
      if (Number.isFinite(item.height)) out.height = Math.floor(item.height);
      if (Number.isFinite(item.durationMs) && item.durationMs >= 0) {
        out.durationMs = Math.min(60 * 60 * 1000, Math.floor(item.durationMs));
      }
      // A searched GIF keeps its source so history, attribution and the native
      // client can tell where it came from. Renditions stay optional.
      if (MEDIA_PROVIDERS.has(String(item.provider))) out.provider = String(item.provider);
      if (item.providerId) out.providerId = String(item.providerId).slice(0, 80);
      if (item.pageUrl && isSafeMediaUrl(item.pageUrl, false)) out.pageUrl = String(item.pageUrl).slice(0, 1200);
      if (item.mp4 && isSafeMediaUrl(item.mp4, false)) out.mp4 = String(item.mp4).slice(0, 1200);
      if (item.webp && isSafeMediaUrl(item.webp, false)) out.webp = String(item.webp).slice(0, 1200);
      if (item.analytics && typeof item.analytics === "object") {
        const analytics = {};
        for (const action of ["onload", "onclick", "onsent"]) {
          const link = isSafeMediaUrl(item.analytics[action], false) ? String(item.analytics[action]).slice(0, 1200) : "";
          if (link) analytics[action] = link;
        }
        if (Object.keys(analytics).length) out.analytics = analytics;
      }
      return out;
    })
    .filter((item) => {
      const rawKey = item.key || (item.url?.startsWith("/api/files/") ? item.url.slice("/api/files/".length) : item.url?.startsWith("/api/dm-files/") ? item.url.slice("/api/dm-files/".length) : "");
      if (owner?.spaceUserId) {
        if (item.url?.startsWith("/api/dm-files/")) return false;
        if (item.url?.startsWith("/api/files/") || item.key) {
          const k = rawKey;
          if (!FILE_KEY.test(k) || !k.startsWith(`u${owner.spaceUserId}/`)) return false;
          if (item.url?.startsWith("/api/files/") && item.url !== `/api/files/${k}`) return false;
          item.key = k;
        }
      } else if (owner?.dmAccountId) {
        if (item.url?.startsWith("/api/files/")) return false;
        if (item.url?.startsWith("/api/dm-files/") || item.key) {
          const k = rawKey;
          if (!DM_FILE_KEY.test(k) || !k.startsWith(`dm/${owner.dmAccountId}/`)) return false;
          if (item.url?.startsWith("/api/dm-files/") && item.url !== `/api/dm-files/${k}`) return false;
          item.key = k;
        }
      }
      if (item.url) return isSafeMediaUrl(item.url);
      return Boolean(item.key) && (FILE_KEY.test(item.key) || DM_FILE_KEY.test(item.key));
    });
}

const MESSAGE_SELECT = `SELECT m.id, m.user_id, m.body, m.media, m.client_id, m.created_at, m.edited_at,
                              m.reply_to, m.pinned_at, m.poll_id,
                              u.name, u.color, u.account_id, acc.avatar_url,
                              r.body AS reply_body, r.deleted_at AS reply_deleted,
                              ru.name AS reply_name
                         FROM messages m
                         JOIN users u ON u.id = m.user_id
                         LEFT JOIN accounts acc ON acc.id = u.account_id
                         LEFT JOIN messages r ON r.id = m.reply_to
                         LEFT JOIN users ru ON ru.id = r.user_id`;

function publicMessage(row, pollMap = null) {
  const out = {
    id: row.id,
    user_id: row.user_id,
    body: row.body ?? "",
    media: parseMedia(row.media),
    clientId: row.client_id ?? null,
    created_at: row.created_at,
    edited_at: row.edited_at ?? null,
    pinned_at: row.pinned_at ?? null,
    reply_to: row.reply_to ?? null,
    poll_id: row.poll_id ?? null,
    poll: row.poll_id && pollMap ? (pollMap.get(row.poll_id) ?? null) : null,
    name: row.name,
    color: row.color,
    accountId: row.account_id ?? null,
    avatarUrl: avatarUrlFor(row.avatar_url),
  };

  if (row.reply_to) {
    out.reply = {
      id: row.reply_to,
      name: row.reply_name ?? "someone",
      body: row.reply_deleted ? "" : row.reply_body ?? "",
      deleted: Boolean(row.reply_deleted),
    };
  }

  return out;
}

async function pollHydrateMap(db, pollIds, accountId) {
  const ids = [...new Set((pollIds || []).map(Number).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const pollRows = [];
  const optionRows = [];
  const voteRows = [];
  const mineRows = [];
  // Keep IN-clause bindings <= 91 parameters per query to stay safely under
  // Cloudflare D1's 100-variable limit on large threads.
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const slots = chunk.map(() => "?").join(",");
    const [pollsRes, optionsRes, votesRes, mineRes] = await db.batch([
      db.prepare(`SELECT * FROM polls WHERE id IN (${slots})`).bind(...chunk),
      db
        .prepare(
          `SELECT id, poll_id, position, label FROM poll_options
            WHERE poll_id IN (${slots}) ORDER BY poll_id ASC, position ASC, id ASC`,
        )
        .bind(...chunk),
      db
        .prepare(
          `SELECT poll_id, option_id, COUNT(*) AS votes FROM poll_votes
            WHERE poll_id IN (${slots}) GROUP BY poll_id, option_id`,
        )
        .bind(...chunk),
      accountId
        ? db
            .prepare(`SELECT poll_id, option_id FROM poll_votes WHERE poll_id IN (${slots}) AND account_id = ?`)
            .bind(...chunk, accountId)
        : db.prepare("SELECT NULL AS poll_id, NULL AS option_id WHERE 0"),
    ]);
    if (pollsRes.results?.length) pollRows.push(...pollsRes.results);
    if (optionsRes.results?.length) optionRows.push(...optionsRes.results);
    if (votesRes.results?.length) voteRows.push(...votesRes.results);
    if (mineRes.results?.length) mineRows.push(...mineRes.results);
  }
  const now = Date.now();
  const optionsByPoll = new Map();
  for (const opt of optionRows) {
    if (!optionsByPoll.has(opt.poll_id)) optionsByPoll.set(opt.poll_id, []);
    optionsByPoll.get(opt.poll_id).push(opt);
  }
  const counts = new Map();
  for (const v of voteRows) {
    counts.set(`${v.poll_id}:${v.option_id}`, Number(v.votes ?? 0));
  }
  const mine = new Set();
  for (const m of mineRows) {
    mine.add(`${m.poll_id}:${m.option_id}`);
  }
  for (const p of pollRows) {
    const opts = (optionsByPoll.get(p.id) || []).map((o) => ({
      id: o.id,
      label: o.label,
      votes: counts.get(`${p.id}:${o.id}`) ?? 0,
      voted: mine.has(`${p.id}:${o.id}`),
    }));
    const totalVotes = opts.reduce((sum, o) => sum + o.votes, 0);
    const expired = Boolean(p.expires_at && p.expires_at <= now);
    const closed = Boolean(p.closed_at) || expired;
    out.set(p.id, {
      id: p.id,
      question: p.question,
      multipleChoice: Boolean(p.multiple_choice),
      expiresAt: p.expires_at ?? null,
      closedAt: p.closed_at ?? null,
      expired,
      closed,
      creatorUserId: p.creator_user_id,
      creatorAccountId: p.creator_account_id,
      totalVotes,
      options: opts,
      createdAt: p.created_at,
    });
  }
  return out;
}

const isModerator = (user) => user.role === "owner" || user.role === "admin";

const REACTION_SELECT = `SELECT r.message_id, r.emoji, COUNT(*) AS count,
              MAX(CASE WHEN r.user_id = ? THEN 1 ELSE 0 END) AS mine
         FROM reactions r
        WHERE r.message_id IN (
          SELECT id FROM messages WHERE space_id = ? AND deleted_at IS NULL
          ORDER BY id DESC LIMIT 200
        )
        GROUP BY r.message_id, r.emoji
        ORDER BY r.message_id ASC, MIN(r.created_at) ASC`;

function reactionMapFromRows(rows) {
  const out = {};
  for (const row of rows ?? []) {
    const key = String(row.message_id);
    if (!out[key]) out[key] = [];
    out[key].push({ emoji: row.emoji, count: row.count, mine: Boolean(row.mine) });
  }
  return out;
}

async function spaceReactionMapForIds(db, messageIds, userId, isTemp = false) {
  const ids = [...new Set((messageIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return {};
  const table = isTemp ? "temp_reactions" : "reactions";
  const allRows = [];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const slots = chunk.map(() => "?").join(",");
    const res = await db
      .prepare(
        `SELECT r.message_id, r.emoji, COUNT(*) AS count,
                MAX(CASE WHEN r.user_id = ? THEN 1 ELSE 0 END) AS mine
           FROM ${table} r
          WHERE r.message_id IN (${slots})
          GROUP BY r.message_id, r.emoji
          ORDER BY r.message_id ASC, MIN(r.created_at) ASC`,
      )
      .bind(userId, ...chunk)
      .all();
    if (res.results?.length) allRows.push(...res.results);
  }
  return reactionMapFromRows(allRows);
}

async function reactionMap(db, user) {
  const rows = await db.prepare(REACTION_SELECT).bind(user.id, user.spaceId).all();
  return reactionMapFromRows(rows.results);
}

async function loadFeed(db, url, user) {
  const after = Number(url.searchParams.get("after") ?? 0) || 0;
  const since = Number(url.searchParams.get("since") ?? 0) || 0;
  // before = the oldest id the client already holds; returns the page just
  // above it so a thread can be read backwards instead of only forwards.
  const before = Number(url.searchParams.get("before") ?? 0) || 0;
  const around = Number(url.searchParams.get("around") ?? 0) || 0;
  const now = Date.now();

  const select = MESSAGE_SELECT;

  // These reads are independent. On hosted D1 every statement is a network
  // round trip (~200-300ms), so one batch() turns six sequential waits into
  // one. Keeping them in a single snapshot also stops members/messages from
  // disagreeing mid-render.
  const [messageResult, newerAroundResult, changedResult, memberResult, youResult, pinnedResult, reactionResult, pollResult, tempResult] =
    await db.batch([
      around && !after && !before
        ? db
            .prepare(
              `${select} WHERE m.space_id = ? AND m.deleted_at IS NULL AND m.id <= ?
                ORDER BY m.id DESC LIMIT 51`,
            )
            .bind(user.spaceId, around)
        : after
          ? db
              .prepare(
                `${select} WHERE m.space_id = ? AND m.deleted_at IS NULL AND m.id > ?
                  ORDER BY m.id ASC LIMIT 200`,
              )
              .bind(user.spaceId, after)
          : before
            ? db
                .prepare(
                  `${select} WHERE m.space_id = ? AND m.deleted_at IS NULL AND m.id < ?
                    ORDER BY m.id DESC LIMIT 51`,
                )
                .bind(user.spaceId, before)
            : db
                .prepare(
                  `${select} WHERE m.space_id = ? AND m.deleted_at IS NULL
                    ORDER BY m.id DESC LIMIT 101`,
                )
                .bind(user.spaceId),
      around && !after && !before
        ? db
            .prepare(
              `${select} WHERE m.space_id = ? AND m.deleted_at IS NULL AND m.id > ?
                ORDER BY m.id ASC LIMIT 51`,
            )
            .bind(user.spaceId, around)
        : db.prepare("SELECT NULL AS id WHERE 0"),
      // since = 0 means "everything ever changed", which a client asks for first.
      db
        .prepare(
          `SELECT m.id, m.user_id, m.body, m.media, m.created_at, m.edited_at, m.deleted_at
             FROM messages m
            WHERE m.space_id = ?
              AND ((m.edited_at IS NOT NULL AND m.edited_at >= ?)
                OR (m.deleted_at IS NOT NULL AND m.deleted_at >= ?))
            ORDER BY m.id ASC LIMIT 200`,
        )
        .bind(user.spaceId, since, since),
      db
        .prepare(
          `SELECT u.id, COALESCE(sdn.display_name, u.name) AS name, u.color, u.role, u.created_at,
                  u.account_id, acc.avatar_url, acc.username
             FROM users u
             LEFT JOIN space_display_names sdn ON sdn.space_id = u.space_id AND sdn.account_id = u.account_id
             LEFT JOIN accounts acc ON acc.id = u.account_id
            WHERE u.space_id = ? AND u.banned_at IS NULL AND u.left_at IS NULL ORDER BY u.id ASC LIMIT 500`,
        )
        .bind(user.spaceId),
      db.prepare("SELECT avatar_url FROM accounts WHERE id = ?").bind(user.accountId ?? ""),
      db
        .prepare(
          `${select} WHERE m.space_id = ? AND m.pinned_at IS NOT NULL AND m.deleted_at IS NULL
            ORDER BY m.pinned_at ASC LIMIT 20`,
        )
        .bind(user.spaceId),
      db.prepare(REACTION_SELECT).bind(user.id, user.spaceId),
      db
        .prepare(
          `SELECT p.id FROM polls p JOIN messages m ON m.id = p.message_id
            WHERE p.space_id = ? AND m.deleted_at IS NULL
            ORDER BY p.id DESC LIMIT 100`,
        )
        .bind(user.spaceId),
      db
        .prepare(
          `SELECT * FROM temp_conversations
            WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?
            ORDER BY created_at DESC LIMIT 25`,
        )
        .bind(user.spaceId, now),
    ]);

  let messages = messageResult.results ?? [];
  let hasMore = false;
  let hasNewer = false;
  if (around && !after && !before) {
    let older = messages;
    let newer = newerAroundResult.results ?? [];
    hasMore = older.length > 50;
    hasNewer = newer.length > 50;
    if (hasMore) older = older.slice(0, 50);
    if (hasNewer) newer = newer.slice(0, 50);
    messages = [...older.reverse(), ...newer];
  } else if (!after) {
    const pageSize = before ? 50 : 100;
    hasMore = messages.length > pageSize;
    if (hasMore) messages = messages.slice(0, pageSize);
    messages = [...messages].reverse();
  }
  const changedRows = changedResult.results ?? [];
  const members = memberResult.results ?? [];
  const youRow = (youResult.results ?? [])[0] ?? null;
  const pinnedRows = pinnedResult.results ?? [];
  const pollIds = [
    ...messages.map((m) => m.poll_id).filter(Boolean),
    ...pinnedRows.map((m) => m.poll_id).filter(Boolean),
    ...(pollResult.results ?? []).map((p) => p.id),
  ];
  const [pollMap, pulses, typists] = await Promise.all([
    pollHydrateMap(db, pollIds, user.accountId),
    listSpacePulses(db, user.spaceId, user.accountId, now),
    activeTypists(db, "space", String(user.spaceId), user.accountId, now),
  ]);
  const pollsObj = {};
  for (const [pid, poll] of pollMap.entries()) pollsObj[String(pid)] = poll;
  const tempConversations = (tempResult.results ?? []).map((row) => publicTempConversation(row, now));

  const reactions = before || around
    ? await spaceReactionMapForIds(
        db,
        messages.map((m) => m.id),
        user.id,
        false,
      )
    : reactionMapFromRows(reactionResult.results);

  return {
    messages: messages.map((row) => publicMessage(row, pollMap)),
    // Only a history response carries hasMore; a forward page never ends a thread.
    ...(after ? {} : { hasMore, ...(around ? { hasNewer } : {}) }),
    reactions,
    polls: pollsObj,
    tempConversations,
    pulses,
    typists,
    pinned: pinnedRows.map((row) => publicMessage(row, pollMap)),
    changed: changedRows.map((row) =>
      row.deleted_at
        ? { id: row.id, deleted_at: row.deleted_at, deleted: true }
        : {
            id: row.id,
            body: row.body ?? "",
            media: parseMedia(row.media),
            edited_at: row.edited_at,
          },
    ),
    now,
    space: user.space ?? null,
    you: { ...publicUser(user), avatarUrl: avatarUrlFor(youRow?.avatar_url) },
    members: members.map((m) => ({
      id: m.id,
      accountId: m.account_id ?? null,
      name: m.name,
      color: m.color,
      role: m.role,
      avatarUrl: avatarUrlFor(m.avatar_url),
      username: m.username ?? null,
      joinedAt: m.created_at,
    })),
  };
}

async function feed(db, url, user) {
  return json(await loadFeed(db, url, user));
}

async function postMessage(request, db, user, env, ctx) {
  const startedAt = performance.now();
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
  const media = sanitizeMedia(payload.media, { spaceUserId: user.id });
  if (!body && !media.length) return json({ error: "Message is empty." }, 400);

  const clientId = payload.clientId ? String(payload.clientId).slice(0, 80) : null;

  // Rate limit, dedupe and reply validation are independent, so they share one
  // wall-clock round trip instead of three sequential waits.
  const [allowed, [duplicateResult, replyResult]] = await Promise.all([
    allowRate(db, `space-msg:${user.accountId ?? user.id}`, 30, 10_000),
    db.batch([
    clientId
      ? db.prepare(`${MESSAGE_SELECT} WHERE m.space_id = ? AND m.user_id = ? AND m.client_id = ? LIMIT 1`)
          .bind(user.spaceId, user.id, clientId)
      : db.prepare("SELECT NULL AS id WHERE 0"),
    payload.replyTo
      ? db.prepare("SELECT id FROM messages WHERE id = ? AND space_id = ? AND deleted_at IS NULL")
          .bind(Number(payload.replyTo), user.spaceId)
        : db.prepare("SELECT NULL AS id WHERE 0"),
    ]),
  ]);
  if (!allowed) {
    return json({ error: "You're sending messages too quickly. Wait a moment." }, 429);
  }
  const duplicate = (duplicateResult.results ?? [])[0];
  if (duplicate) return json({ message: publicMessage(duplicate), clientId, duplicate: true });

  let replyTo = null;
  if (payload.replyTo) {
    const target = (replyResult.results ?? [])[0];
    if (!target) return json({ error: "The message you're replying to is gone." }, 404);
    replyTo = target.id;
  }

  const now = Date.now();
  const inserted = await db
    .prepare(
      "INSERT INTO messages (space_id, user_id, body, media, client_id, created_at, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(
      user.spaceId,
      user.id,
      body,
      media.length ? JSON.stringify(media) : null,
      clientId,
      now,
      replyTo,
    )
    .first();

  const [storedRes] = await db.batch([
    db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).bind(inserted.id),
    db
      .prepare("DELETE FROM typing_states WHERE target_kind = 'space' AND target_id = ? AND account_id = ?")
      .bind(String(user.spaceId), user.accountId ?? ""),
  ]);
  const stored = (storedRes.results ?? [])[0];
  const message = publicMessage(stored);
  const serverMs = Math.round((performance.now() - startedAt) * 10) / 10;
  afterResponse(ctx, (async () => {
    const rows = await db
      .prepare(
        "SELECT account_id FROM users WHERE space_id = ? AND account_id IS NOT NULL AND banned_at IS NULL AND left_at IS NULL",
      )
      .bind(user.spaceId)
      .all();
    await broadcastRealtime(
      env,
      db,
      (rows.results ?? []).map((row) => row.account_id),
      { kind: "space", space: user.space.id, message },
    );
  })());
  return json({ message, clientId, serverMs }, 200, { "Server-Timing": `space;dur=${serverMs}` });
}

async function editMessage(request, db, user, id, env = null, ctx = null) {
  if (!(await allowRate(db, `space-edit:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "Too many edits. Wait a moment." }, 429);
  }
  const row = await db
    .prepare("SELECT * FROM messages WHERE id = ? AND space_id = ?")
    .bind(id, user.spaceId)
    .first();
  if (!row || row.deleted_at) return json({ error: "That message is gone." }, 404);
  if (row.poll_id) return json({ error: "Poll messages cannot be edited." }, 400);
  if (row.user_id !== user.id) {
    return json({ error: "You can only edit your own messages." }, 403);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
  if (!body && !parseMedia(row.media).length) {
    return json({ error: "Message is empty." }, 400);
  }

  const now = Date.now();
  await db
    .prepare("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?")
    .bind(body, now, id)
    .run();

  const updated = await db
    .prepare(`${MESSAGE_SELECT} WHERE m.id = ?`)
    .bind(id)
    .first();

  const message = publicMessage(updated);
  if (env && ctx) {
    afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { id }));
  }
  return json({ message });
}

async function deleteMessage(env, db, user, id, ctx = null) {
  if (!(await allowRate(db, `space-del:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "Too many deletes. Wait a moment." }, 429);
  }
  const row = await db
    .prepare("SELECT * FROM messages WHERE id = ? AND space_id = ?")
    .bind(id, user.spaceId)
    .first();
  if (!row || row.deleted_at) return json({ error: "That message is already gone." }, 404);

  const mine = row.user_id === user.id;
  const mod = isModerator(user);
  if (!mine && !mod) {
    return json({ error: "You can only delete your own messages." }, 403);
  }
  // Admins and the owner can remove anything; authors keep the 24 hour window.
  if (mine && !mod && Date.now() - row.created_at > DELETE_WINDOW_MS) {
    return json({ error: "Messages can only be deleted within 24 hours of sending." }, 403);
  }

  if (env.FILES) {
    for (const item of parseMedia(row.media)) {
      if (item.key && FILE_KEY.test(item.key) && item.key.startsWith(`u${row.user_id}/`)) {
        await env.FILES.delete(item.key).catch(() => undefined);
      }
    }
  }

  const now = Date.now();
  const stmts = [
    db
      .prepare("UPDATE messages SET deleted_at = ?, body = '', media = NULL, poll_id = NULL WHERE id = ?")
      .bind(now, id),
    db.prepare("DELETE FROM reactions WHERE message_id = ?").bind(id),
  ];
  if (row.poll_id) {
    stmts.push(db.prepare("DELETE FROM poll_votes WHERE poll_id = ?").bind(row.poll_id));
    stmts.push(db.prepare("DELETE FROM poll_options WHERE poll_id = ?").bind(row.poll_id));
    stmts.push(db.prepare("DELETE FROM polls WHERE id = ?").bind(row.poll_id));
  }
  await db.batch(stmts);

  if (ctx) {
    afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { id }));
  }
  return json({ ok: true, id, deleted_at: now });
}

async function broadcastSpaceSignal(env, db, spaceId, slug, event = "space_update", extra = {}) {
  try {
    const rows = await db
      .prepare(
        "SELECT account_id FROM users WHERE space_id = ? AND account_id IS NOT NULL AND banned_at IS NULL AND left_at IS NULL",
      )
      .bind(spaceId)
      .all();
    await broadcastRealtime(
      env,
      db,
      (rows.results ?? []).map((row) => row.account_id),
      { kind: event, space: slug, ...extra },
      event,
    );
  } catch {}
}

/* -------------------------------------------------------------- moderation */

/* Who reacted with one emoji. Counts stay in the feed; identities are only
 * fetched when someone opens the reactor list, so normal reads stay small. */
async function messageReactors(db, user, id, url) {
  const emoji = codepointSlice(String(url.searchParams.get("emoji") ?? "").replace(/[\s\u0000-\u001f]/g, ""), 16);
  if (!emoji) return json({ error: "Pick a reaction." }, 400);
  const message = await db
    .prepare("SELECT id FROM messages WHERE id = ? AND space_id = ? AND deleted_at IS NULL")
    .bind(id, user.spaceId)
    .first();
  if (!message) return json({ error: "Message not found." }, 404);
  const rows = await db
    .prepare(
      `SELECT a.id AS account_id, a.username, a.display_name, a.avatar_url, u.name AS member_name
         FROM reactions r JOIN users u ON u.id = r.user_id
         LEFT JOIN accounts a ON a.id = u.account_id
        WHERE r.message_id = ? AND r.emoji = ?
        ORDER BY r.created_at ASC
        LIMIT 200`,
    )
    .bind(id, emoji)
    .all();
  const reactors = (rows.results ?? []).map((row, index) => ({
    id: row.account_id || `member-${index}`,
    username: row.username ?? null,
    displayName: safeDisplayName(row, row.member_name || "Cove member"),
    avatarUrl: avatarUrlFor(row.avatar_url),
  }));
  return json({ emoji, count: reactors.length, users: reactors });
}

async function toggleReaction(request, db, user, id, env = null, ctx = null) {
  if (!(await allowRate(db, `space-react:${user.accountId ?? user.id}`, 60, 10_000))) {
    return json({ error: "You're reacting too quickly. Wait a moment." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const emoji = codepointSlice(String(payload.emoji ?? "").replace(/[\s\u0000-\u001f]/g, ""), 16);
  if (!emoji) return json({ error: "Pick a reaction." }, 400);

  // Message check + "is this mine already" are independent: one round trip.
  const [messageResult, existingResult] = await db.batch([
    db.prepare("SELECT id, deleted_at FROM messages WHERE id = ? AND space_id = ?").bind(id, user.spaceId),
    db.prepare("SELECT 1 AS found FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?")
      .bind(id, user.id, emoji),
  ]);
  const message = (messageResult.results ?? [])[0];
  if (!message || message.deleted_at) return json({ error: "That message is gone." }, 404);
  const existing = (existingResult.results ?? [])[0];

  const mutate = existing
    ? db.prepare("DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?")
        .bind(id, user.id, emoji)
    : db.prepare("INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)")
        .bind(id, user.id, emoji, Date.now());

  // The batch runs in order, so the read sees the mutation it follows.
  const [, rows] = await db.batch([
    mutate,
    db.prepare(
      `SELECT emoji, COUNT(*) AS count, MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
         FROM reactions WHERE message_id = ?
        GROUP BY emoji ORDER BY MIN(created_at) ASC`,
    ).bind(user.id, id),
  ]);

  if (env && ctx) {
    afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { id }));
  }

  return json({
    id,
    reactions: (rows.results ?? []).map((row) => ({
      emoji: row.emoji,
      count: row.count,
      mine: Boolean(row.mine),
    })),
  });
}

async function pinMessage(request, db, user, id, env = null, ctx = null) {
  if (!isModerator(user)) {
    return json({ error: "Only owners and admins can pin messages." }, 403);
  }
  const message = await db
    .prepare("SELECT id, deleted_at FROM messages WHERE id = ? AND space_id = ?")
    .bind(id, user.spaceId)
    .first();
  if (!message || message.deleted_at) return json({ error: "That message is gone." }, 404);

  let pinned = true;
  try {
    const payload = await request.json();
    if (payload && payload.pinned === false) pinned = false;
  } catch {
    pinned = true;
  }

  const at = pinned ? Date.now() : null;
  await db.prepare("UPDATE messages SET pinned_at = ? WHERE id = ?").bind(at, id).run();

  if (env && ctx) {
    afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { id }));
  }

  return json({ id, pinned_at: at });
}

async function setMemberRole(request, db, user, id) {
  if (user.role !== "owner") {
    return json({ error: "Only the space owner can change who is an admin." }, 403);
  }

  const target = await db
    .prepare("SELECT * FROM users WHERE id = ? AND space_id = ? AND banned_at IS NULL AND left_at IS NULL")
    .bind(id, user.spaceId)
    .first();
  if (!target) return json({ error: "That person isn't in this space." }, 404);
  if (target.role === "owner") return json({ error: "The owner's role can't be changed." }, 403);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const role = payload.role === "admin" ? "admin" : "member";
  await db.prepare("UPDATE users SET role = ? WHERE id = ?").bind(role, target.id).run();

  return json({
    member: { id: target.id, name: target.name, color: target.color, role },
  });
}

async function setMemberBan(request, db, user, id) {
  if (!isModerator(user)) {
    return json({ error: "Only admins can remove people." }, 403);
  }

  const target = await db
    .prepare("SELECT * FROM users WHERE id = ? AND space_id = ?")
    .bind(id, user.spaceId)
    .first();
  if (!target) return json({ error: "That person isn't in this space." }, 404);
  if (target.role === "owner") {
    return json({ error: "The space owner can't be removed." }, 403);
  }
  if (target.role === "admin" && user.role !== "owner") {
    return json({ error: "Only the space owner can remove an admin." }, 403);
  }

  let banned = true;
  try {
    const payload = await request.json();
    if (payload && payload.banned === false) banned = false;
  } catch {
    banned = true;
  }

  const now = Date.now();
  await db
    .prepare("UPDATE users SET banned_at = ? WHERE id = ?")
    .bind(banned ? now : null, target.id)
    .run();

  if (banned) {
    await db
      .prepare("UPDATE devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL")
      .bind(now, target.id)
      .run();
  }

  return json({ ok: true, id: target.id, banned });
}

/* ------------------------------------------------------------------- files */

const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
};

function extensionFor(type, name) {
  if (EXTENSIONS[type]) return EXTENSIONS[type];
  const match = String(name ?? "").match(/\.([a-z0-9]{1,8})$/i);
  return match ? match[1].toLowerCase() : "bin";
}

function safeUploadMeta(rawType, rawName) {
  const cleanType = String(rawType || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const isSafeMedia = SAFE_INLINE_MEDIA.has(cleanType);
  const storedType = isSafeMedia
    ? cleanType
    : cleanType === "application/pdf" || cleanType === "text/plain"
      ? cleanType
      : "application/octet-stream";
  const kind = isSafeMedia && cleanType.startsWith("image/")
    ? "image"
    : isSafeMedia && cleanType.startsWith("video/")
      ? "video"
      : isSafeMedia && cleanType.startsWith("audio/")
        ? "audio"
        : "file";
  const ext = isSafeMedia || storedType === "application/pdf" || storedType === "text/plain"
    ? extensionFor(storedType, rawName)
    : extensionFor("application/octet-stream", rawName);
  return { storedType, kind, ext };
}

function safeMediaHeaders(storedType, extra = {}) {
  const type = String(storedType || "application/octet-stream").split(";")[0].trim().toLowerCase();
  const isSafeInline = SAFE_INLINE_MEDIA.has(type);
  const headers = {
    "content-type": isSafeInline ? type : "application/octet-stream",
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    ...extra,
  };
  if (!isSafeInline) {
    headers["content-disposition"] = 'attachment; filename="download"';
  }
  return headers;
}

async function uploadDmFile(request, env, db, account) {
  if (!env.FILES) return json({ error: "File storage isn't configured." }, 500);
  if (!(await allowRate(db, `upload:${account.id}`, 30, 60_000))) {
    return json({ error: "Too many uploads. Wait a moment." }, 429);
  }
  const rawType = request.headers.get("content-type") || "application/octet-stream";
  let name = "file";
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") || "file");
  } catch {
    name = "file";
  }
  const read = await readLimitedBytes(request, MAX_FILE_BYTES, "That file is over 25 MB.");
  if (read.error) return read.error;
  const buffer = read.buffer;
  if (!buffer.byteLength) return json({ error: "That file is empty." }, 400);
  const { storedType, kind, ext } = safeUploadMeta(rawType, name);
  const key = `dm/${account.id}/${randomHex(10)}.${ext}`;
  await env.FILES.put(key, buffer, { httpMetadata: { contentType: storedType } });
  return json(
    {
      file: {
        kind,
        key,
        url: `/api/dm-files/${key}`,
        name: name.replace(/[^\w.\-() ]+/g, " ").trim().slice(0, 120) || "file",
        type: storedType,
        size: buffer.byteLength,
      },
    },
    201,
  );
}

async function serveDmFile(request, env, db, account, key) {
  if (!env.FILES) return json({ error: "File storage isn't configured." }, 500);
  if (!DM_FILE_KEY.test(key)) return json({ error: "Not found." }, 404);
  const participant = await db
    .prepare(
      `SELECT 1 AS found FROM dm_messages m JOIN dm_participants p ON p.conversation_id = m.conversation_id
        WHERE p.account_id = ? AND m.deleted_at IS NULL AND instr(m.media, ?) > 0 LIMIT 1`,
    )
    .bind(account.id, key)
    .first();
  if (!participant) return json({ error: "Not found." }, 404);
  const object = await env.FILES.get(key);
  if (!object) return json({ error: "Not found." }, 404);
  return new Response(object.body, {
    headers: safeMediaHeaders(object.httpMetadata?.contentType, {
      "content-length": String(object.size),
      "cache-control": "private, max-age=604800",
    }),
  });
}

/**
 * Legacy DM GIF search shim. New clients search providers directly on the
 * device; already-installed clients still call this endpoint.
 */
function searchDmGifs(env, url) {
  return gifSearch(env, null, url, null);
}

async function uploadFile(request, env, db, user) {
  if (!env.FILES) return json({ error: "File storage isn't configured." }, 500);
  if (!(await allowRate(db, `upload:${user.accountId ?? user.id}`, 30, 60_000))) {
    return json({ error: "Too many uploads. Wait a moment." }, 429);
  }
  const rawType = request.headers.get("content-type") || "application/octet-stream";
  let name = "file";
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") || "file");
  } catch {
    name = "file";
  }

  const read = await readLimitedBytes(request, MAX_FILE_BYTES, "That file is over 25 MB.");
  if (read.error) return read.error;
  const buffer = read.buffer;
  if (!buffer.byteLength) return json({ error: "That file is empty." }, 400);

  const { storedType, kind, ext } = safeUploadMeta(rawType, name);
  const key = `u${user.id}/${randomHex(10)}.${ext}`;
  await env.FILES.put(key, buffer, { httpMetadata: { contentType: storedType } });

  return json(
    {
      file: {
        kind,
        key,
        url: `/api/files/${key}`,
        name: name.replace(/[^\w.\-() ]+/g, " ").trim().slice(0, 120) || "file",
        type: storedType,
        size: buffer.byteLength,
      },
    },
    201,
  );
}

/* --------------------------------------------------------- avatars/icons */

function validGifHeader(buffer) {
  const b = new Uint8Array(buffer);
  if (b.length < 10) return false;
  return (
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  );
}

/** Reads an uploaded image body, enforcing type, binary signature, and size. */
async function imagePayload(request) {
  let type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpg") type = "image/jpeg";
  if (!SAFE_INLINE_MEDIA.has(type) || !type.startsWith("image/")) {
    return { error: json({ error: "That image type isn't supported." }, 400) };
  }
  const read = await readLimitedBytes(request, MAX_IMAGE_BYTES, "That image is too large (max 5 MB).");
  if (read.error) return { error: read.error };
  const buffer = read.buffer;
  if (!buffer.byteLength) return { error: json({ error: "That image is empty." }, 400) };
  if (type === "image/gif") {
    if (!validGifHeader(buffer)) return { error: json({ error: "That file isn't a valid GIF image." }, 400) };
  } else {
    const dims = imageDimensions(type, buffer);
    if (!dims || !dims.width || !dims.height) {
      return { error: json({ error: "That file isn't a valid PNG, JPG or WebP image." }, 400) };
    }
  }
  return { type, buffer };
}

function readU16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU24LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function readU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16)
    | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

/** Reads dimensions from the file itself, not from the upload's Content-Type. */
function imageDimensions(type, buffer) {
  const b = new Uint8Array(buffer);
  if (type === "image/png") {
    if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) {
      return null;
    }
    if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
    return { width: readU32BE(b, 16), height: readU32BE(b, 20) };
  }

  if (type === "image/jpeg") {
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 9 < b.length) {
      if (b[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (b[offset] === 0xff) offset += 1;
      const marker = b[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > b.length) break;
      const length = readU16BE(b, offset);
      if (length < 2 || offset + length > b.length) break;
      const isFrame = marker >= 0xc0 && marker <= 0xcf
        && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        return { width: readU16BE(b, offset + 5), height: readU16BE(b, offset + 3) };
      }
      offset += length;
    }
    return null;
  }

  if (type === "image/webp") {
    if (b.length < 30 || b[0] !== 0x52 || b[1] !== 0x49 || b[2] !== 0x46 || b[3] !== 0x46
      || b[8] !== 0x57 || b[9] !== 0x45 || b[10] !== 0x42 || b[11] !== 0x50) {
      return null;
    }
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8X") {
      return { width: 1 + readU24LE(b, 24), height: 1 + readU24LE(b, 27) };
    }
    if (chunk === "VP8L") {
      if (b[20] !== 0x2f) return null;
      const width = 1 + (((b[21] | (b[22] << 8)) & 0x3fff));
      const height = 1 + (((b[22] >> 6) | (b[23] << 2) | (b[24] << 10)) & 0x3fff);
      return { width, height };
    }
    if (chunk === "VP8 ") {
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return { width: readU16LE(b, 26) & 0x3fff, height: readU16LE(b, 28) & 0x3fff };
    }
  }
  return null;
}

/** Space pictures are normalized by both clients to a 512px square. */
async function spaceIconPayload(request) {
  let type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpg") type = "image/jpeg";
  if (!SPACE_ICON_TYPES.has(type)) {
    return { error: json({ error: "Space pictures must be PNG, JPG or WebP." }, 400) };
  }
  const read = await readLimitedBytes(request, MAX_SPACE_ICON_BYTES, "That picture is too large (max 5 MB).");
  if (read.error) return { error: read.error };
  const buffer = read.buffer;
  if (!buffer.byteLength) return { error: json({ error: "That picture is empty." }, 400) };
  const size = imageDimensions(type, buffer);
  if (!size || !size.width || !size.height) {
    return { error: json({ error: "That file isn't a valid PNG, JPG or WebP image." }, 400) };
  }
  if (size.width !== 512 || size.height !== 512) {
    return { error: json({ error: "Space pictures must be exactly 512 × 512 pixels." }, 400) };
  }
  return { type, buffer, width: size.width, height: size.height };
}

/** An account can only ever replace its own picture: the path comes from the token. */
/** Banner pictures use the same private upload path as avatars. */
async function uploadBanner(request, env, db, account) {
  if (!env.FILES) return json({ error: "Image storage isn't configured." }, 500);
  const image = await imagePayload(request);
  if (image.error) return image.error;

  const old = await db.prepare("SELECT banner_url FROM accounts WHERE id = ?").bind(account.id).first();
  const oldKey = String(old?.banner_url ?? "").replace(/^\/api\/banners\//, "");
  const key = `banners/${account.id}/${randomHex(10)}.${extensionFor(image.type)}`;
  await env.FILES.put(key, image.buffer, { httpMetadata: { contentType: image.type } });
  await db.prepare("UPDATE accounts SET banner_url = ? WHERE id = ?").bind(`/api/banners/${key}`, account.id).run();
  if (oldKey && oldKey.startsWith(`banners/${account.id}/`)) {
    await env.FILES.delete(oldKey).catch(() => undefined);
  }
  return json({ bannerUrl: `/api/banners/${key}` });
}

async function removeBanner(env, db, account) {
  const old = await db.prepare("SELECT banner_url FROM accounts WHERE id = ?").bind(account.id).first();
  const oldKey = String(old?.banner_url ?? "").replace(/^\/api\/banners\//, "");
  await db.prepare("UPDATE accounts SET banner_url = NULL WHERE id = ?").bind(account.id).run();
  if (env.FILES && oldKey && oldKey.startsWith(`banners/${account.id}/`)) {
    await env.FILES.delete(oldKey).catch(() => undefined);
  }
  return json({ bannerUrl: null });
}

async function uploadAvatar(request, env, db, account) {
  if (!env.FILES) return json({ error: "Image storage isn't configured." }, 500);
  const image = await imagePayload(request);
  if (image.error) return image.error;

  const old = await db.prepare("SELECT avatar_url FROM accounts WHERE id = ?").bind(account.id).first();
  const oldKey = String(old?.avatar_url ?? "").replace(/^\/api\/avatars\//, "");

  const key = `avatars/${account.id}/${randomHex(10)}.${extensionFor(image.type)}`;
  await env.FILES.put(key, image.buffer, { httpMetadata: { contentType: image.type } });
  await db.prepare("UPDATE accounts SET avatar_url = ? WHERE id = ?").bind(`/api/avatars/${key}`, account.id).run();
  if (oldKey && oldKey.startsWith(`avatars/${account.id}/`)) {
    await env.FILES.delete(oldKey).catch(() => undefined);
  }

  return json({ avatarUrl: `/api/avatars/${key}` });
}

async function removeAvatar(env, db, account) {
  const old = await db.prepare("SELECT avatar_url FROM accounts WHERE id = ?").bind(account.id).first();
  const oldKey = String(old?.avatar_url ?? "").replace(/^\/api\/avatars\//, "");
  await db.prepare("UPDATE accounts SET avatar_url = NULL WHERE id = ?").bind(account.id).run();
  if (env.FILES && oldKey && oldKey.startsWith(`avatars/${account.id}/`)) {
    await env.FILES.delete(oldKey).catch(() => undefined);
  }
  return json({ avatarUrl: null });
}

/** Sends a picture change to every active member of the space. */
async function broadcastSpaceIcon(env, db, spaceId, slug, iconUrl) {
  // One joined read replaces the member lookup + topic lookup pair, so a
  // picture change reaches members after a single D1 round trip.
  const rows = await db
    .prepare(
      `SELECT DISTINCT t.topic
         FROM users u JOIN realtime_topics t ON t.account_id = u.account_id
        WHERE u.space_id = ? AND u.left_at IS NULL AND u.banned_at IS NULL
          AND u.account_id IS NOT NULL AND t.topic IS NOT NULL`,
    )
    .bind(spaceId)
    .all();
  await broadcastTopics(env, (rows.results ?? []).map((row) => row.topic),
    { kind: "space_icon", space: slug, iconUrl }, "space_icon");
}

/** Owners and admins can change the space picture; members can only see it. */
async function uploadSpaceIcon(request, env, db, account, slug, ctx) {
  if (!env.FILES) return json({ error: "Image storage isn't configured." }, 500);
  const key = normalizeSpaceKey(slug);
  // Space + membership in one round trip (two sequential reads previously).
  const space = await db
    .prepare(
      `SELECT s.*, u.role AS member_role, u.left_at AS member_left_at, u.banned_at AS member_banned_at
         FROM spaces s LEFT JOIN users u ON u.space_id = s.id AND u.account_id = ?
        WHERE s.slug = ?`,
    )
    .bind(account.id, key)
    .first();
  if (!space) return json({ error: "That space no longer exists." }, 404);
  if (space.member_left_at || space.member_banned_at || !space.member_role) {
    return json({ error: "You're not in this space." }, 403);
  }
  if (space.member_role !== "owner" && space.member_role !== "admin") {
    return json({ error: "Only the owner or an admin can change the space picture." }, 403);
  }

  const image = await spaceIconPayload(request);
  if (image.error) return image.error;

  const objectKey = `space-icons/${key}/${randomHex(10)}.${extensionFor(image.type)}`;
  await env.FILES.put(objectKey, image.buffer, { httpMetadata: { contentType: image.type } });
  await db.prepare("UPDATE spaces SET icon_key = ? WHERE id = ?").bind(objectKey, space.id).run();
  if (space.icon_key && space.icon_key !== objectKey) {
    await env.FILES.delete(space.icon_key).catch(() => undefined);
  }
  const iconUrl = spaceIconUrl({ icon_key: objectKey });
  if (ctx) ctx.waitUntil(broadcastSpaceIcon(env, db, space.id, space.slug, iconUrl));

  return json({ iconUrl, space: { id: space.slug, name: space.name, iconUrl } });
}

async function removeSpaceIcon(env, db, account, slug, ctx) {
  const key = normalizeSpaceKey(slug);
  const space = await db
    .prepare(
      `SELECT s.*, u.role AS member_role, u.left_at AS member_left_at, u.banned_at AS member_banned_at
         FROM spaces s LEFT JOIN users u ON u.space_id = s.id AND u.account_id = ?
        WHERE s.slug = ?`,
    )
    .bind(account.id, key)
    .first();
  if (!space) return json({ error: "That space no longer exists." }, 404);
  if (space.member_left_at || space.member_banned_at || !space.member_role) {
    return json({ error: "You're not in this space." }, 403);
  }
  if (space.member_role !== "owner" && space.member_role !== "admin") {
    return json({ error: "Only the owner or an admin can change the space picture." }, 403);
  }
  await db.prepare("UPDATE spaces SET icon_key = NULL WHERE id = ?").bind(space.id).run();
  if (env.FILES && space.icon_key) await env.FILES.delete(space.icon_key).catch(() => undefined);
  if (ctx) ctx.waitUntil(broadcastSpaceIcon(env, db, space.id, space.slug, null));
  return json({ iconUrl: null, space: { id: space.slug, name: space.name, iconUrl: null } });
}

/** Avatars and space pictures are read by <img> tags, so they are not 
 *  credentialed; uploads are scoped to the signed-in account above. */
async function servePublicImage(env, key, pattern) {
  if (!env.FILES) return json({ error: "Image storage isn't configured." }, 500);
  if (!pattern.test(key)) return json({ error: "Not found." }, 404);
  const object = await env.FILES.get(key);
  if (!object) return json({ error: "Not found." }, 404);
  return new Response(object.body, {
    headers: safeMediaHeaders(object.httpMetadata?.contentType, {
      "cache-control": "public, max-age=31536000, immutable",
    }),
  });
}

/**
 * header, so file reads also accept the same access token as ?t=.
 */
async function fileCredential(request, env, db, spaceId) {
  const token = readToken(request) || new URL(request.url).searchParams.get("t");
  if (!token) return { ok: false };

  const account = await accountFor(request, env, db, token);
  if (!account) return { ok: false };
  if (account.suspendedAt) return { ok: false, suspended: true, reason: account.suspendedReason };

  const row = await db
    .prepare(
      `SELECT 1 AS found FROM users
        WHERE space_id = ? AND account_id = ? AND left_at IS NULL AND banned_at IS NULL
        LIMIT 1`,
    )
    .bind(spaceId, account.id)
    .first();

  return { ok: Boolean(row) };
}

async function serveFile(request, env, db, key) {
  if (!env.FILES) return json({ error: "File storage isn't configured." }, 500);
  if (!FILE_KEY.test(key)) return json({ error: "Not found." }, 404);

  // Only members of the space that owns the file can read it.
  const ownerId = Number(key.match(FILE_OWNER)?.[1] ?? 0);
  if (!ownerId) return json({ error: "Not found." }, 404);
  const owner = await db.prepare("SELECT space_id FROM users WHERE id = ?").bind(ownerId).first();
  if (!owner) return json({ error: "Not found." }, 404);
  const cred = await fileCredential(request, env, db, owner.space_id);
  if (cred.suspended) {
    return json({ code: "account_suspended", error: cred.reason || "This account is suspended." }, 403);
  }
  if (!cred.ok) {
    return json({ error: "Not found." }, 404);
  }

  const object = await env.FILES.get(key);
  if (!object) return json({ error: "Not found." }, 404);

  return new Response(object.body, {
    headers: safeMediaHeaders(object.httpMetadata?.contentType, {
      "content-length": String(object.size),
      "cache-control": "private, max-age=604800",
    }),
  });
}

/* -------------------------------------------------------------------- gifs */

/*
 * GIF providers.
 *
 * Web and Android both search GIPHY and Tenor directly from the client: GIPHY
 * requires its Search calls to be made client-side, and a direct call keeps the
 * user's exact words and the provider's relevance ranking untouched.
 *
 * The Worker therefore does two things:
 *   1. `/gif-config` hands each platform its own provider settings (GIPHY asks
 *      for separate web and Android keys).
 *   2. `/gifs` and `/dm-gifs` stay as compatibility shims for clients that are
 *      already installed, with the same relevance, rating and error rules.
 *
 * Invariants:
 *   - an empty query is the ONLY thing that returns trending;
 *   - a provider failure returns an error and no results — never a substitute
 *     feed, never another site's catalogue;
 *   - GIPHY is queried at rating `pg` and responses are re-checked, so `r`
 *     content cannot slip through;
 *   - provider order is preserved; duplicates are removed by id.
 */

const GIF_MAX_LIMIT = 50;
const GIF_DEFAULT_LIMIT = 24;
const GIF_QUERY_MAX = 80;
const GIPHY_ALLOWED_RATINGS = new Set(["g", "pg"]);
const GIF_KEY_SHAPE = /^[A-Za-z0-9_-]{8,80}$/;

const GIF_CATEGORIES = [
  { id: "reactions", label: "Reactions", query: "reaction" },
  { id: "happy", label: "Happy", query: "happy" },
  { id: "sad", label: "Sad", query: "sad" },
  { id: "laughing", label: "Laughing", query: "laughing" },
  { id: "hello", label: "Hello", query: "hello" },
  { id: "love", label: "Love", query: "love" },
  { id: "celebration", label: "Celebration", query: "celebration" },
  { id: "animals", label: "Animals", query: "animals" },
  { id: "anime", label: "Anime", query: "anime" },
  { id: "gaming", label: "Gaming", query: "gaming" },
  { id: "memes", label: "Memes", query: "memes" },
  { id: "sports", label: "Sports", query: "sports" },
];

const GIF_ATTRIBUTION = {
  giphy: { text: "Powered By GIPHY", url: "https://giphy.com" },
  tenor: { text: "Powered by Tenor", url: "https://tenor.com" },
};

/* Google shut the public Tenor API down on 30 June 2026. The adapter stays so
 * a legacy enterprise key can still be configured, but Tenor is never reported
 * as available by default. */
const TENOR_DISCONTINUED =
  "Tenor's public API was discontinued by Google on 30 June 2026, so Tenor search is unavailable.";

const GIF_CACHE_TTL_MS = 120000;
const GIF_CACHE_MAX = 64;
const gifResultCache = new Map();

function gifCacheGet(key) {
  const hit = gifResultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > GIF_CACHE_TTL_MS) {
    gifResultCache.delete(key);
    return null;
  }
  return hit.value;
}

function gifCacheSet(key, value) {
  gifResultCache.set(key, { at: Date.now(), value });
  while (gifResultCache.size > GIF_CACHE_MAX) gifResultCache.delete(gifResultCache.keys().next().value);
  return value;
}

function safeGifUrl(value) {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function gifKeyShape(value) {
  const key = String(value ?? "").trim();
  return GIF_KEY_SHAPE.test(key) ? key : "";
}

/**
 * Resolve the key for one platform. A key the space owner saved wins over the
 * deployment-wide key; GIPHY asks for separate keys per platform.
 */
async function gifKeysFor(env, db, user, platform) {
  let spaceKey = null;
  if (db && user?.spaceId) {
    const row = await db.prepare("SELECT gif_key FROM spaces WHERE id = ?").bind(user.spaceId).first();
    spaceKey = gifKeyShape(row?.gif_key) || null;
  }
  const envKey =
    platform === "android"
      ? gifKeyShape(env.GIPHY_ANDROID_API_KEY) || gifKeyShape(env.GIPHY_API_KEY) || null
      : gifKeyShape(env.GIPHY_WEB_API_KEY) || gifKeyShape(env.GIPHY_API_KEY) || null;
  const key = spaceKey || envKey || null;
  return { key, spaceKey, envKey, keySource: spaceKey ? "space" : envKey ? "env" : "" };
}

/** Provider settings for the client. Only client-side keys are returned. */
async function gifConfig(env, db, user, url) {
  const platform = String(url.searchParams.get("platform") ?? "web").toLowerCase() === "android" ? "android" : "web";
  const keys = await gifKeysFor(env, db, user, platform);
  const tenorKey = String(env.TENOR_API_KEY ?? "").trim();
  const canConfigure = user?.role === "owner" && !keys.envKey;

  return json({
    platform,
    rating: "pg",
    canConfigure,
    hasSpaceKey: Boolean(keys.spaceKey),
    keySource: keys.keySource,
    categories: GIF_CATEGORIES,
    attribution: GIF_ATTRIBUTION,
    providers: {
      giphy: keys.key
        ? {
            enabled: true,
            key: keys.key,
            keySource: keys.keySource,
            clientKey: platform === "android" ? "cove-android" : "cove-web",
          }
        : {
            enabled: false,
            reason: canConfigure
              ? "Add a free GIPHY API key for this space to turn on GIF search."
              : "GIF search isn't set up in this space yet. The space owner can add a GIPHY API key.",
          },
      tenor: tenorKey
        ? {
            enabled: true,
            key: tenorKey,
            clientKey: String(env.TENOR_CLIENT_KEY ?? "cove").slice(0, 40),
            note: "Tenor is deprecated upstream and may stop responding.",
          }
        : { enabled: false, reason: TENOR_DISCONTINUED },
    },
  });
}

function giphyCompatItem(item) {
  if (!item?.id) return null;
  // Defence in depth: the request asks for `pg`, but a response rated above the
  // general-audience ceiling is dropped rather than displayed.
  if (item.rating && !GIPHY_ALLOWED_RATINGS.has(String(item.rating).toLowerCase())) return null;
  const images = item.images ?? {};
  const preview =
    safeGifUrl(images.fixed_width?.url) || safeGifUrl(images.preview_gif?.url) || safeGifUrl(images.downsized?.url);
  const full =
    safeGifUrl(images.downsized_medium?.url) || safeGifUrl(images.downsized?.url) || safeGifUrl(images.original?.url);
  const media = full || preview;
  if (!media) return null;
  const analytics = item.analytics && typeof item.analytics === "object" ? item.analytics : null;
  const mappedAnalytics = analytics
    ? {
        onload: safeGifUrl(analytics.onload?.url),
        onclick: safeGifUrl(analytics.onclick?.url),
        onsent: safeGifUrl(analytics.onsent?.url),
      }
    : null;
  return {
    id: String(item.id),
    provider: "giphy",
    providerId: String(item.id),
    title: String(item.title ?? "").slice(0, 160),
    preview: preview || media,
    url: media,
    mp4: safeGifUrl(images.preview?.mp4) || safeGifUrl(images.original_mp4?.mp4) || null,
    webp: safeGifUrl(images.fixed_width?.webp) || null,
    width: Number(images.fixed_width?.width) || null,
    height: Number(images.fixed_width?.height) || null,
    pageUrl: safeGifUrl(item.url) || null,
    analytics: mappedAnalytics && Object.values(mappedAnalytics).some(Boolean) ? mappedAnalytics : null,
  };
}

function tenorCompatItem(item) {
  if (!item?.id) return null;
  const formats = item.media_formats ?? {};
  const preview = safeGifUrl(formats.tinygif?.url) || safeGifUrl(formats.nanogif?.url);
  const full = safeGifUrl(formats.gif?.url) || safeGifUrl(formats.mediumgif?.url) || preview;
  if (!full) return null;
  const format = formats.tinygif ?? formats.nanogif ?? formats.gif ?? {};
  return {
    id: String(item.id),
    provider: "tenor",
    providerId: String(item.id),
    title: String(item.content_description ?? item.title ?? "").slice(0, 160),
    preview: preview || full,
    url: full,
    mp4: safeGifUrl(formats.mp4?.url) || null,
    webp: safeGifUrl(formats.tinywebp?.url) || null,
    width: Number(format.dims?.[0]) || null,
    height: Number(format.dims?.[1]) || null,
    pageUrl: safeGifUrl(item.itemurl) || null,
    analytics: null,
  };
}

function dedupeGifResults(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item) continue;
    const key = `${item.provider}:${item.providerId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function gifLimitFor(url) {
  const raw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : GIF_DEFAULT_LIMIT;
  return Math.min(Math.max(limit, 1), GIF_MAX_LIMIT);
}

/**
 * Compatibility shim behind /gifs and /dm-gifs.
 *
 * Only clients that have not been updated to call the providers directly reach
 * this. It applies exactly the same rules: the query passes through untouched,
 * an empty query is trending, and errors stay errors.
 */
async function gifSearch(env, db, url, user) {
  const query = (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, GIF_QUERY_MAX);
  const provider = String(url.searchParams.get("provider") ?? "giphy").toLowerCase() === "tenor" ? "tenor" : "giphy";
  const limit = gifLimitFor(url);
  const platform = String(url.searchParams.get("platform") ?? "web").toLowerCase() === "android" ? "android" : "web";
  const offsetParam = Number(url.searchParams.get("offset") ?? 0);
  const offset = Number.isFinite(offsetParam) && offsetParam > 0 ? Math.floor(offsetParam) : 0;
  const pos = String(url.searchParams.get("pos") ?? "");

  if (provider === "tenor") {
    const tenorKey = String(env.TENOR_API_KEY ?? "").trim();
    if (!tenorKey) {
      return json({
        configured: true,
        provider,
        query,
        results: [],
        next: null,
        error: TENOR_DISCONTINUED,
        attribution: GIF_ATTRIBUTION.tenor,
      });
    }
    const cacheKey = ["tenor", query ? "search" : "trending", query.toLowerCase(), pos, limit, tenorKey.slice(-4)].join("|");
    const cached = gifCacheGet(cacheKey);
    if (cached) return json(cached);
    try {
      const target = new URL("https://tenor.googleapis.com/v2/" + (query ? "search" : "featured"));
      target.searchParams.set("key", tenorKey);
      target.searchParams.set("client_key", String(env.TENOR_CLIENT_KEY ?? "cove"));
      target.searchParams.set("limit", String(limit));
      target.searchParams.set("contentfilter", "high");
      target.searchParams.set("media_filter", "tinygif,gif,mp4");
      if (query) target.searchParams.set("q", query);
      if (pos) target.searchParams.set("pos", pos);
      const response = await fetch(target.toString(), { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Object.assign(new Error(`tenor ${response.status}`), { status: response.status });
      const data = await response.json();
      const results = dedupeGifResults((data.results ?? []).map(tenorCompatItem).filter(Boolean));
      const payload = {
        configured: true,
        provider,
        query,
        results,
        next: typeof data.next === "string" && data.next ? data.next : null,
        attribution: GIF_ATTRIBUTION.tenor,
      };
      gifCacheSet(cacheKey, payload);
      return json(payload);
    } catch (error) {
      console.error("tenor search failed", error?.message ?? error);
      return json({
        configured: true,
        provider,
        query,
        results: [],
        next: null,
        error: "Tenor search is unavailable right now.",
        attribution: GIF_ATTRIBUTION.tenor,
      });
    }
  }

  const keys = await gifKeysFor(env, db, user, platform);
  const canConfigure = Boolean(user?.role === "owner" && !keys.envKey);
  const base = { provider, query, canConfigure, attribution: GIF_ATTRIBUTION.giphy, platform };
  if (!keys.key) {
    return json({ ...base, configured: false, results: [], next: null, error: null, needsKey: true });
  }

  const cacheKey = ["giphy", query ? "search" : "trending", query.toLowerCase(), offset, limit, keys.key.slice(-4)].join("|");
  const cached = gifCacheGet(cacheKey);
  if (cached) return json({ ...cached, cached: true });

  try {
    const target = new URL("https://api.giphy.com/v1/gifs/" + (query ? "search" : "trending"));
    target.searchParams.set("api_key", keys.key);
    target.searchParams.set("limit", String(limit));
    target.searchParams.set("offset", String(offset));
    target.searchParams.set("rating", "pg");
    target.searchParams.set(
      "fields",
      "id,title,url,rating,analytics,images.original,images.downsized,images.downsized_medium," +
        "images.fixed_width,images.preview,images.original_mp4",
    );
    if (query) target.searchParams.set("q", query);
    const lang = String(url.searchParams.get("lang") ?? "").trim();
    if (/^[a-z]{2}$/i.test(lang)) target.searchParams.set("lang", lang);

    const response = await fetch(target.toString(), { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Object.assign(new Error(`giphy ${response.status}`), { status: response.status });
    const data = await response.json();
    if (Number(data?.meta?.status ?? 200) >= 400) {
      throw Object.assign(new Error(`giphy ${data.meta.status}`), { status: Number(data.meta.status) });
    }
    const raw = Array.isArray(data.data) ? data.data : [];
    const results = dedupeGifResults(raw.map((item) => giphyCompatItem(item)));
    const total = Number(data.pagination?.total_count ?? 0);
    const consumed = offset + raw.length;
    const payload = {
      ...base,
      configured: true,
      results,
      next: raw.length > 0 && (!total || consumed < total) ? String(consumed) : null,
    };
    gifCacheSet(cacheKey, payload);
    return json(payload);
  } catch (error) {
    console.error("giphy search failed", error?.message ?? error);
    const status = Number(error?.status);
    const message =
      status === 401 || status === 403
        ? "GIPHY rejected the API key."
        : status === 429
          ? "GIPHY's hourly limit was reached. Try again later."
          : "GIPHY search is unavailable right now.";
    // No fallback: an error stays an error.
    return json({ ...base, configured: true, results: [], next: null, error: message });
  }
}

async function searchGifs(env, db, url, user) {
  return gifSearch(env, db, url, user);
}

/** The owner saves (or clears) the space's own Giphy key. */
async function saveGifKey(request, db, user) {
  if (user.role !== "owner") {
    return json({ error: "Only the space owner can change GIF settings." }, 403);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const key = String(payload.key ?? "").trim();
  if (key && !GIF_KEY_SHAPE.test(key)) {
    return json({ error: "That doesn't look like a Giphy API key." }, 400);
  }

  await db
    .prepare("UPDATE spaces SET gif_key = ? WHERE id = ?")
    .bind(key || null, user.spaceId)
    .run();

  return json({ ok: true, configured: Boolean(key) });
}

/* -------------------------------------------------------------- spaces/join */

async function spaceNameTaken(db, name, exceptId = null) {
  const row = await db
    .prepare("SELECT id FROM spaces WHERE name = ? COLLATE NOCASE AND id IS NOT ? LIMIT 1")
    .bind(name, exceptId)
    .first();
  return Boolean(row);
}

async function makeSpaceId(db, name) {
  const base = spaceBase(name);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const slug = `${base}-${randomSuffix(4)}`;
    const clash = await db.prepare("SELECT id FROM spaces WHERE slug = ?").bind(slug).first();
    if (!clash) return slug;
  }
  return `cove-${randomSuffix(9)}`;
}

async function createSpace(request, env, db, account) {
  if (!(await allowRate(db, `space-create:${account.id}`, 10, 60 * 60 * 1000))) {
    return json({ error: "You've created several spaces recently. Wait a while and try again." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const spaceName = cleanSpaceName(payload.spaceName);
  if (spaceName.length < 2) return json({ error: "Give your space a name (2+ characters)." }, 400);
  if (await spaceNameTaken(db, spaceName)) {
    return json(
      { error: `The space name “${spaceName}” is already taken. Try another one.` },
      409,
    );
  }

  const fallback = String(account.email ?? "").split("@")[0].slice(0, 24);
  const name = cleanName(payload.name) || cleanName(fallback);
  if (!validName(name)) {
    return json({ error: "Your name needs 2+ characters: letters, numbers, spaces, . _ or -." }, 400);
  }

  const slug = await makeSpaceId(db, spaceName);
  const now = Date.now();
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];

  const created = await db
    .prepare(
      "INSERT INTO spaces (slug, name, owner_id, owner_account_id, created_at) VALUES (?, ?, NULL, ?, ?)",
    )
    .bind(slug, spaceName, account.id, now)
    .run();
  const spaceId = created.meta.last_row_id;

  const owner = await db
    .prepare(
      "INSERT INTO users (space_id, name, color, role, created_at, account_id) VALUES (?, ?, ?, 'owner', ?, ?)",
    )
    .bind(spaceId, name, color, now, account.id)
    .run();
  const userId = owner.meta.last_row_id;

  await db.prepare("UPDATE spaces SET owner_id = ? WHERE id = ?").bind(userId, spaceId).run();

  return json(
    {
      user: { id: userId, name, color, role: "owner" },
      space: { id: slug, name: spaceName },
      account,
    },
    201,
  );
}

async function joinSpace(request, env, db, account) {
  if (!(await allowRate(db, `space-join:${account.id}`, 30, 60 * 60 * 1000))) {
    return json({ error: "Too many join attempts. Wait a moment." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const key = normalizeSpaceKey(payload.space);
  if (!key) return json({ error: "Enter the space ID someone shared with you." }, 400);

  const space = await db.prepare("SELECT * FROM spaces WHERE slug = ?").bind(key).first();
  if (!space) {
    return json({ error: "There's no space with that ID. Check it and try again." }, 404);
  }

  const existing = await memberRowFor(db, account.id, key);
  if (existing) {
    if (existing.banned_at) {
      return json({ error: "You've been removed from this space." }, 403);
    }

    const wanted = cleanName(payload.name);
    if (
      wanted &&
      wanted !== existing.name &&
      validName(wanted) &&
      !(await nameTaken(db, space.id, wanted, existing.user_id))
    ) {
      await db.prepare("UPDATE users SET name = ? WHERE id = ?").bind(wanted, existing.user_id).run();
      existing.name = wanted;
    }
    if (existing.left_at) {
      await db
        .prepare("UPDATE users SET left_at = NULL WHERE id = ? AND banned_at IS NULL")
        .bind(existing.user_id)
        .run();
    }

    return json({
      user: { id: existing.user_id, name: existing.name, color: existing.color, role: existing.role },
      space: publicSpace(space),
      account,
    });
  }

  // Before accounts, membership was proven by a device token. A device that
  // still holds one keeps its old member row (and every message it wrote).
  if (payload.device) {
    const claimedId = await claimLegacyMember(db, payload.device, space.id, account.id);
    if (claimedId) {
      const claimed = await memberRowFor(db, account.id, key);
      if (claimed) {
        return json({
          user: {
            id: claimed.user_id,
            name: claimed.name,
            color: claimed.color,
            role: claimed.role,
          },
          space: publicSpace(space),
          account,
          claimed: true,
        });
      }
    }
  }

  const name = cleanName(payload.name);
  if (!validName(name)) {
    return json({ error: "Pick a name (2+ characters: letters, numbers, spaces, . _ or -)." }, 400);
  }
  if (await nameTaken(db, space.id, name)) {
    return json({ error: `The name “${name}” is already taken in this space. Try another.` }, 409);
  }

  const now = Date.now();
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const created = await db
    .prepare(
      "INSERT INTO users (space_id, name, color, role, created_at, account_id) VALUES (?, ?, ?, 'member', ?, ?)",
    )
    .bind(space.id, name, color, now, account.id)
    .run();
  const userId = created.meta.last_row_id;

  return json(
    {
      user: { id: userId, name, color, role: "member" },
      space: publicSpace(space),
      account,
    },
    201,
  );
}

/* -------------------------------------------------------------- my spaces */

/** Every space this account is an active member of, newest activity first. */
async function mySpacesData(db, account) {
  const rows = await db
    .prepare(
      `SELECT s.slug AS id, s.name, s.icon_key, s.allow_guest,
              COALESCE(sdn.display_name, u.name) AS you, u.role,
              (p.space_id IS NOT NULL) AS pinned,
              COALESCE(p.position, 0) AS position,
              (SELECT COUNT(*) FROM users m
                WHERE m.space_id = s.id AND m.banned_at IS NULL AND m.left_at IS NULL) AS members,
              (SELECT COUNT(*) FROM messages msg
                WHERE msg.space_id = s.id AND msg.deleted_at IS NULL
                  AND msg.user_id != u.id
                  AND msg.id > COALESCE(r.last_read_message_id, 0)) AS unread
         FROM users u
         JOIN spaces s ON s.id = u.space_id
         LEFT JOIN space_display_names sdn ON sdn.space_id = s.id AND sdn.account_id = u.account_id
         LEFT JOIN space_pins p ON p.space_id = s.id AND p.account_id = u.account_id
         LEFT JOIN space_reads r ON r.space_id = s.id AND r.account_id = u.account_id
        WHERE u.account_id = ? AND u.left_at IS NULL AND u.banned_at IS NULL
        ORDER BY (p.space_id IS NOT NULL) DESC, p.position ASC,
                 (u.role = 'owner') DESC, s.name COLLATE NOCASE ASC
        LIMIT 60`,
    )
    .bind(account.id)
    .all();

  return (rows.results ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    iconUrl: spaceIconUrl({ icon_key: row.icon_key }),
    you: row.you,
    role: row.role,
    members: row.members,
    unread: Number(row.unread ?? 0),
    pinned: Boolean(row.pinned),
    position: Number(row.position ?? 0),
    allowGuest: Boolean(row.allow_guest),
  }));
}

async function mySpaces(db, account) {
  return json({ account, spaces: await mySpacesData(db, account) });
}

/**
 * Reads the space and this account's membership for a management request.
 * Replaces the old device-token check: the account is the only identity.
 */
async function spaceMember(request, env, db, slug) {
  const key = normalizeSpaceKey(slug);
  if (!key) return { error: json({ error: "There's no space with that ID." }, 404) };

  const space = await db.prepare("SELECT * FROM spaces WHERE slug = ?").bind(key).first();
  if (!space) return { error: json({ error: "That space no longer exists." }, 404) };

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }

  const account = await accountFor(request, env, db);
  if (!account) return { error: json({ error: "Sign in first." }, 401) };

  const row = await memberRowFor(db, account.id, key);
  if (!row || row.left_at || row.banned_at) {
    return { error: json({ error: "You're not in this space." }, 403) };
  }

  return { space, member: memberFrom(row, account), payload };
}

const PREF_PLATFORMS = new Set(["web", "pwa", "android", "ios"]);

/** Web and an installed PWA/native shell keep independent preference rows. */
function requestPlatform(request) {
  const raw = String(request.headers.get("x-cove-platform") ?? "web").trim().toLowerCase();
  return PREF_PLATFORMS.has(raw) ? raw : "web";
}

async function getSpaceNotificationPrefs(db, accountId, platform) {
  const rows = await db
    .prepare(
      `SELECT s.slug AS id, p.badge, p.sound, COALESCE(p.level, 'all') AS level
         FROM space_notification_prefs p
         JOIN spaces s ON s.id = p.space_id
         JOIN users u ON u.space_id = s.id AND u.account_id = p.account_id
        WHERE p.account_id = ? AND p.platform = ?
          AND u.left_at IS NULL AND u.banned_at IS NULL
        ORDER BY s.name COLLATE NOCASE ASC LIMIT 100`,
    )
    .bind(accountId, platform)
    .all();
  const spaces = {};
  for (const row of rows.results ?? []) {
    spaces[row.id] = {
      badge: Boolean(row.badge),
      sound: Boolean(row.sound),
      level: NOTIFICATION_LEVELS.has(row.level) ? row.level : "all",
    };
  }
  return { platform, spaces };
}

async function setSpaceNotificationPrefs(request, env, db, account, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, member, payload } = found;
  const platform = requestPlatform(request);
  const existing = await db
    .prepare(
      "SELECT badge, sound, COALESCE(level, 'all') AS level FROM space_notification_prefs WHERE account_id = ? AND space_id = ? AND platform = ?",
    )
    .bind(account.id, space.id, platform)
    .first();
  const level = payload.level !== undefined && NOTIFICATION_LEVELS.has(String(payload.level))
    ? String(payload.level)
    : (NOTIFICATION_LEVELS.has(existing?.level) ? existing.level : "all");
  const badge = payload.badge === undefined
    ? (level === "muted" ? 0 : Number(existing?.badge ?? 1))
    : payload.badge ? 1 : 0;
  const sound = payload.sound === undefined
    ? (level === "muted" ? 0 : Number(existing?.sound ?? 1))
    : payload.sound ? 1 : 0;
  const now = Date.now();
  const targets = payload.sync === false ? [platform] : ["web", "android"];
  await db.batch(
    targets.map((plat) =>
      db
        .prepare(
          `INSERT INTO space_notification_prefs (account_id, space_id, platform, badge, sound, level, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(account_id, space_id, platform)
           DO UPDATE SET badge = excluded.badge, sound = excluded.sound, level = excluded.level, updated_at = excluded.updated_at`,
        )
        .bind(account.id, space.id, plat, badge, sound, level, now),
    ),
  );
  return json({
    space: space.slug,
    platform,
    prefs: { badge: Boolean(badge), sound: Boolean(sound), level },
    memberId: member.id,
  });
}

async function getFriendNotificationPrefs(db, accountId, platform) {
  const rows = await db
    .prepare(
      "SELECT friend_account, badge, sound, COALESCE(level, 'all') AS level FROM friend_notification_prefs WHERE account_id = ? AND platform = ? ORDER BY friend_account ASC LIMIT 500",
    )
    .bind(accountId, platform)
    .all();
  const friends = {};
  for (const row of rows.results ?? []) {
    const lv = row.level === "muted" ? "muted" : "all";
    friends[row.friend_account] = { badge: Boolean(row.badge), sound: Boolean(row.sound), level: lv };
  }
  return { platform, friends };
}

async function setFriendNotificationPrefs(request, db, account, friendAccount) {
  const targetId = String(friendAccount ?? "").trim();
  if (!/^[0-9a-f-]{20,64}$/i.test(targetId)) return json({ error: "That account isn't valid." }, 400);
  if (targetId === account.id) return json({ error: "You can't set notifications for yourself." }, 400);
  const target = await db.prepare("SELECT id FROM accounts WHERE id = ?").bind(targetId).first();
  if (!target) return json({ error: "That account doesn't exist." }, 404);
  if (!(await areFriends(db, account.id, targetId))) {
    return json({ error: "You can only set notifications for friends." }, 403);
  }

  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const platform = requestPlatform(request);
  const existing = await db
    .prepare(
      "SELECT badge, sound, COALESCE(level, 'all') AS level FROM friend_notification_prefs WHERE account_id = ? AND friend_account = ? AND platform = ?",
    )
    .bind(account.id, targetId, platform)
    .first();
  const level = payload.level !== undefined
    ? (payload.level === "muted" ? "muted" : "all")
    : (existing?.level === "muted" ? "muted" : "all");
  const badge = payload.badge === undefined
    ? (level === "muted" ? 0 : Number(existing?.badge ?? 1))
    : payload.badge ? 1 : 0;
  const sound = payload.sound === undefined
    ? (level === "muted" ? 0 : Number(existing?.sound ?? 1))
    : payload.sound ? 1 : 0;
  const now = Date.now();
  const targets = payload.sync === false ? [platform] : ["web", "android"];
  await db.batch(
    targets.map((plat) =>
      db
        .prepare(
          `INSERT INTO friend_notification_prefs (account_id, friend_account, platform, badge, sound, level, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(account_id, friend_account, platform)
           DO UPDATE SET badge = excluded.badge, sound = excluded.sound, level = excluded.level, updated_at = excluded.updated_at`,
        )
        .bind(account.id, targetId, plat, badge, sound, level, now),
    ),
  );
  return json({ friend: targetId, platform, prefs: { badge: Boolean(badge), sound: Boolean(sound), level } });
}

async function setSpacePin(request, env, db, account, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, payload } = found;
  const pinned = payload.pinned === undefined ? true : Boolean(payload.pinned);
  if (pinned) {
    const last = await db
      .prepare("SELECT COALESCE(MAX(position), -1) AS position FROM space_pins WHERE account_id = ?")
      .bind(account.id)
      .first();
    await db
      .prepare("INSERT OR REPLACE INTO space_pins (account_id, space_id, position, created_at) VALUES (?, ?, ?, ?)")
      .bind(account.id, space.id, Number(last?.position ?? -1) + 1, Date.now())
      .run();
  } else {
    await db
      .prepare("DELETE FROM space_pins WHERE account_id = ? AND space_id = ?")
      .bind(account.id, space.id)
      .run();
  }
  return json({ space: space.slug, pinned });
}

/** Reorders only this account's pinned spaces. Other members keep theirs. */
async function reorderSpacePins(request, env, db, account) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const order = Array.isArray(payload.order) ? payload.order.slice(0, 100) : [];
  const statements = [];
  for (const [index, raw] of order.entries()) {
    const key = normalizeSpaceKey(raw);
    if (!key) continue;
    statements.push(
      db
        .prepare(
          "UPDATE space_pins SET position = ? WHERE account_id = ? AND space_id IN (SELECT id FROM spaces WHERE slug = ?)",
        )
        .bind(index, account.id, key),
    );
  }
  if (statements.length) await db.batch(statements);
  return json({ ok: true });
}

async function markSpaceRead(request, env, db, account, slug, ctx) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, payload } = found;
  const maxRow = await db
    .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE space_id = ?")
    .bind(space.id)
    .first();
  const requested = Number(payload.lastId ?? 0) || 0;
  const lastId = Math.max(0, Math.min(maxRow?.id ?? 0, requested || (maxRow?.id ?? 0)));
  await db
    .prepare(
      `INSERT INTO space_reads (account_id, space_id, last_read_message_id, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, space_id)
       DO UPDATE SET last_read_message_id = MAX(space_reads.last_read_message_id, excluded.last_read_message_id), updated_at = excluded.updated_at`,
    )
    .bind(account.id, space.id, lastId, Date.now())
    .run();
  afterResponse(ctx, broadcastRealtime(env, db, [account.id], {
    kind: "read_sync",
    scope: "space",
    space: space.slug,
    lastReadMessageId: lastId,
  }, "read_sync"));
  return json({ ok: true, lastReadMessageId: lastId });
}

async function bannedMembers(request, env, db, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, member } = found;
  if (member.role !== "owner" && member.role !== "admin") {
    return json({ error: "Only admins can view banned members." }, 403);
  }
  const rows = await db
    .prepare(
      `SELECT u.id, u.name, u.role, u.account_id, u.banned_at, a.username, a.display_name, a.avatar_url
         FROM users u LEFT JOIN accounts a ON a.id = u.account_id
        WHERE u.space_id = ? AND u.banned_at IS NOT NULL AND u.left_at IS NULL
        ORDER BY u.banned_at DESC LIMIT 200`,
    )
    .bind(space.id)
    .all();
  return json({
    banned: (rows.results ?? []).map((row) => ({
      id: row.id,
      accountId: row.account_id ?? null,
      name: row.name,
      username: row.username ?? null,
      avatarUrl: avatarUrlFor(row.avatar_url),
      role: row.role,
      bannedAt: row.banned_at,
    })),
  });
}

async function leaveSpace(request, env, db, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, member } = found;

  if (member.role === "owner") {
    return json({ error: "The owner can't leave their own space. Delete it instead." }, 403);
  }

  await db
    .prepare("UPDATE users SET left_at = ? WHERE id = ?")
    .bind(Date.now(), member.id)
    .run();

  return json({ ok: true, id: space.slug });
}

async function renameSpace(request, env, db, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, member, payload } = found;

  if (member.role !== "owner") {
    return json({ error: "Only the space owner can rename this space." }, 403);
  }

  const name = cleanSpaceName(payload.name);
  if (name.length < 2) {
    return json({ error: "The space name needs 2+ characters." }, 400);
  }
  if (await spaceNameTaken(db, name, space.id)) {
    return json({ error: `The space name “${name}” is already taken. Try another one.` }, 409);
  }

  await db.prepare("UPDATE spaces SET name = ? WHERE id = ?").bind(name, space.id).run();
  // The generated ID never changes; only the display name does.
  return json({ space: { id: space.slug, name } });
}

async function deleteSpace(request, env, db, slug) {
  const found = await spaceMember(request, env, db, slug);
  if (found.error) return found.error;
  const { space, member } = found;

  if (member.role !== "owner") {
    return json({ error: "Only the space owner can delete this space." }, 403);
  }

  const members = await db
    .prepare("SELECT id FROM users WHERE space_id = ?")
    .bind(space.id)
    .all();
  const ids = (members.results ?? []).map((row) => row.id);

  // Remove the members' uploads and temp-conversation uploads so a deleted
  // space doesn't leave files behind.
  if (env.FILES) {
    const deletePrefix = async (prefix) => {
      try {
        let cursor;
        do {
          const listed = await env.FILES.list({ prefix, limit: 500, cursor });
          const keys = (listed.objects ?? []).map((o) => o.key).filter(Boolean);
          if (keys.length) await env.FILES.delete(keys).catch(() => undefined);
          cursor = listed.truncated ? listed.cursor : undefined;
        } while (cursor);
      } catch {
        /* files are best effort; the space rows still go */
      }
    };
    for (const id of ids) await deletePrefix(`u${id}/`);
    const tempConvs = await db
      .prepare("SELECT id FROM temp_conversations WHERE space_id = ?")
      .bind(space.id)
      .all();
    for (const tc of tempConvs.results ?? []) await deletePrefix(`temp/${tc.id}/`);
  }

  await db.batch([
    db
      .prepare("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE space_id = ?)")
      .bind(space.id),
    db
      .prepare("DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE space_id = ?)")
      .bind(space.id),
    db
      .prepare("DELETE FROM poll_options WHERE poll_id IN (SELECT id FROM polls WHERE space_id = ?)")
      .bind(space.id),
    db.prepare("DELETE FROM polls WHERE space_id = ?").bind(space.id),
    db
      .prepare("DELETE FROM temp_reactions WHERE message_id IN (SELECT id FROM temp_messages WHERE space_id = ?)")
      .bind(space.id),
    db.prepare("DELETE FROM temp_messages WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM temp_conversations WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM messages WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_display_names WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_notification_prefs WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_pins WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_reads WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_pulse_joins WHERE pulse_id IN (SELECT id FROM space_pulses WHERE space_id = ?)").bind(space.id),
    db.prepare("DELETE FROM space_pulses WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM space_event_rsvps WHERE event_id IN (SELECT id FROM space_events WHERE space_id = ?)").bind(space.id),
    db.prepare("DELETE FROM space_events WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM typing_states WHERE target_kind = 'space' AND target_id = ?").bind(String(space.id)),
    db.prepare("DELETE FROM saved_items WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM message_reminders WHERE space_id = ?").bind(space.id),
    db
      .prepare("DELETE FROM devices WHERE user_id IN (SELECT id FROM users WHERE space_id = ?)")
      .bind(space.id),
    db.prepare("DELETE FROM users WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM guest_sessions WHERE space_id = ?").bind(space.id),
    db.prepare("DELETE FROM spaces WHERE id = ?").bind(space.id),
  ]);

  return json({ ok: true, id: space.slug });
}

/* ------------------------------------------------ live typing indicators */

async function activeTypists(db, targetKind, targetId, excludeAccountId, now = Date.now()) {
  const rows = await db
    .prepare(
      `SELECT account_id, display_name, expires_at
         FROM typing_states
        WHERE target_kind = ? AND target_id = ? AND expires_at > ? AND account_id != ?
        ORDER BY expires_at DESC LIMIT 8`,
    )
    .bind(targetKind, String(targetId), now, excludeAccountId || "")
    .all();
  return (rows.results ?? []).map((r) => ({
    accountId: r.account_id,
    name: r.display_name || "Someone",
    expiresAt: Number(r.expires_at),
  }));
}

async function clearTypingFor(db, targetKind, targetId, accountId) {
  if (!accountId || !targetId) return;
  try {
    await db
      .prepare("DELETE FROM typing_states WHERE target_kind = ? AND target_id = ? AND account_id = ?")
      .bind(targetKind, String(targetId), accountId)
      .run();
  } catch { /* best effort */ }
}

async function postTyping(request, env, db, account, ctx, url = null) {
  if (!(await allowRate(db, `typing:${account.id}`, 60, 10_000))) {
    return json({ ok: true, throttled: true });
  }
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const targetType = String(payload.targetType ?? "").trim().toLowerCase();
  const isTyping = payload.typing !== false;
  const now = Date.now();
  const expiresAt = now + TYPING_TTL_MS;

  if (targetType === "space" || targetType === "temp") {
    const slug = normalizeSpaceKey(payload.space ?? url?.searchParams.get("space") ?? (targetType === "space" ? payload.targetId : ""));
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const kind = targetType;
    let dbTargetId = String(user.spaceId);
    let broadcastTargetId = user.space.id;
    if (targetType === "temp") {
      const convId = Number(payload.targetId ?? payload.conversationId ?? 0);
      if (!convId) return json({ error: "Missing temporary conversation." }, 400);
      const tc = await activeTempConversation(env, db, user, convId, ctx);
      if (tc.error) return tc.error;
      dbTargetId = String(convId);
      broadcastTargetId = convId;
    }
    const memberRow = await db
      .prepare(
        `SELECT COALESCE(sdn.display_name, u.name) AS display_name
           FROM users u
           LEFT JOIN space_display_names sdn ON sdn.space_id = u.space_id AND sdn.account_id = u.account_id
          WHERE u.id = ? LIMIT 1`,
      )
      .bind(user.id)
      .first();
    const displayName = memberRow?.display_name || user.name || safeDisplayName(account);
    if (isTyping) {
      await db
        .prepare(
          `INSERT INTO typing_states (target_kind, target_id, account_id, display_name, expires_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(target_kind, target_id, account_id)
           DO UPDATE SET display_name = excluded.display_name, expires_at = excluded.expires_at`,
        )
        .bind(kind, dbTargetId, account.id, displayName, expiresAt)
        .run();
    } else {
      await clearTypingFor(db, kind, dbTargetId, account.id);
    }
    afterResponse(ctx, (async () => {
      const peers = await db
        .prepare(
          "SELECT account_id FROM users WHERE space_id = ? AND account_id IS NOT NULL AND account_id != ? AND banned_at IS NULL AND left_at IS NULL",
        )
        .bind(user.spaceId, account.id)
        .all();
      await broadcastRealtime(
        env,
        db,
        (peers.results ?? []).map((r) => r.account_id),
        {
          kind: "typing",
          targetType: kind,
          targetId: broadcastTargetId,
          space: user.space.id,
          accountId: account.id,
          name: displayName,
          typing: isTyping,
          expiresAt: isTyping ? expiresAt : 0,
        },
        "typing",
      );
    })());
    return json({ ok: true, typing: isTyping, expiresAt: isTyping ? expiresAt : 0 });
  }

  if (targetType === "dm") {
    const convId = Number(payload.targetId ?? payload.conversationId ?? 0);
    if (!convId) return json({ error: "Missing conversation." }, 400);
    const part = await db
      .prepare(
        `SELECT p.account_id,
                EXISTS(
                  SELECT 1 FROM dm_participants op
                    JOIN blocks b ON (b.blocker = p.account_id AND b.blocked = op.account_id)
                                  OR (b.blocker = op.account_id AND b.blocked = p.account_id)
                   WHERE op.conversation_id = p.conversation_id AND op.account_id != p.account_id
                ) AS has_block
           FROM dm_participants p WHERE p.conversation_id = ? AND p.account_id = ? LIMIT 1`,
      )
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    if (part.has_block) return json({ error: "Blocked." }, 403);
    const prof = await db.prepare("SELECT username, display_name FROM accounts WHERE id = ?").bind(account.id).first();
    const displayName = safeDisplayName(prof || account);
    if (isTyping) {
      await db
        .prepare(
          `INSERT INTO typing_states (target_kind, target_id, account_id, display_name, expires_at)
           VALUES ('dm', ?, ?, ?, ?)
           ON CONFLICT(target_kind, target_id, account_id)
           DO UPDATE SET display_name = excluded.display_name, expires_at = excluded.expires_at`,
        )
        .bind(String(convId), account.id, displayName, expiresAt)
        .run();
    } else {
      await clearTypingFor(db, "dm", String(convId), account.id);
    }
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ? AND account_id != ?")
        .bind(convId, account.id)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((r) => r.account_id),
        {
          kind: "typing",
          targetType: "dm",
          targetId: convId,
          accountId: account.id,
          name: displayName,
          typing: isTyping,
          expiresAt: isTyping ? expiresAt : 0,
        },
        "typing",
      );
    })());
    return json({ ok: true, typing: isTyping, expiresAt: isTyping ? expiresAt : 0 });
  }

  return json({ error: "Invalid typing target." }, 400);
}

/* ------------------------------------------------- advanced message search */

function escapeLike(raw) {
  return String(raw ?? "").replace(/[\\%_]/g, "\\$&");
}

function matchSearchTypes(typesSet, body, media, hasPoll) {
  if (!typesSet.size) return true;
  if (typesSet.has("polls") && hasPoll) return true;
  if (typesSet.has("text") && body.length > 0) return true;
  if (typesSet.has("links") && /https?:\/\/|www\./i.test(body)) return true;
  if (media.length) {
    for (const item of media) {
      const k = String(item.kind ?? "").toLowerCase();
      const t = String(item.type ?? "").toLowerCase();
      if (typesSet.has("images") && (k === "image" || (t.startsWith("image/") && k !== "gif" && !t.includes("gif")))) return true;
      if (typesSet.has("gifs") && (k === "gif" || t === "image/gif")) return true;
      if (typesSet.has("videos") && (k === "video" || t.startsWith("video/"))) return true;
      if (typesSet.has("files") && (k === "file" || (!k && !t.startsWith("image/") && !t.startsWith("video/")))) return true;
    }
  }
  return false;
}

async function searchMessages(request, env, db, account, url, ctx) {
  if (!(await allowRate(db, `msg-search:${account.id}`, 45, 60_000))) {
    return json({ error: "Too many searches. Wait a moment." }, 429);
  }
  const scope = String(url.searchParams.get("scope") ?? "space").trim().toLowerCase();
  let qRaw = String(url.searchParams.get("q") ?? "").trim().slice(0, 120);
  if (qRaw.length >= 2 && qRaw.startsWith("\"") && qRaw.endsWith("\"")) {
    qRaw = qRaw.slice(1, -1).trim();
  }
  const senderFilter = String(url.searchParams.get("sender") ?? "").trim().slice(0, 80);
  const fromMs = Number(url.searchParams.get("from") ?? 0) || 0;
  const toMs = Number(url.searchParams.get("to") ?? 0) || 0;
  let cursor = Number(url.searchParams.get("cursor") ?? 0) || 0;
  const rawTypes = String(url.searchParams.get("types") ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => ["text", "links", "images", "videos", "files", "gifs", "polls"].includes(s));
  const typesSet = new Set(rawTypes);

  const pageSize = 25;
  const collected = [];
  let scanCursor = cursor;
  let exhausted = false;

  if (scope === "dm") {
    const convId = Number(url.searchParams.get("conversation") ?? 0);
    if (!convId) return json({ error: "Choose a conversation to search." }, 400);
    const part = await db
      .prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ? LIMIT 1")
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);

    for (let pass = 0; pass < 4 && collected.length < pageSize + 1 && !exhausted; pass += 1) {
      const clauses = [
        "m.conversation_id = ?",
        "m.deleted_at IS NULL",
        "NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)",
      ];
      const binds = [convId, account.id];
      if (scanCursor > 0) {
        clauses.push("m.id < ?");
        binds.push(scanCursor);
      }
      if (fromMs > 0) {
        clauses.push("m.created_at >= ?");
        binds.push(fromMs);
      }
      if (toMs > 0) {
        clauses.push("m.created_at <= ?");
        binds.push(toMs);
      }
      if (qRaw) {
        clauses.push("LOWER(m.body) LIKE ? ESCAPE '\\'");
        binds.push(`%${escapeLike(qRaw.toLowerCase())}%`);
      }
      if (senderFilter) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(senderFilter)) {
          clauses.push("m.sender_account = ?");
          binds.push(senderFilter);
        } else {
          const like = `%${escapeLike(senderFilter.toLowerCase())}%`;
          clauses.push("(LOWER(COALESCE(a.display_name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(a.username, '')) LIKE ? ESCAPE '\\')");
          binds.push(like, like);
        }
      }
      const res = await db
        .prepare(`${DM_MESSAGE_SELECT} WHERE ${clauses.join(" AND ")} ORDER BY m.id DESC LIMIT 120`)
        .bind(...binds)
        .all();
      const rows = res.results ?? [];
      if (rows.length < 120) exhausted = true;
      for (const row of rows) {
        scanCursor = Number(row.id);
        const body = row.body ?? "";
        const media = parseMedia(row.media);
        if (!matchSearchTypes(typesSet, body, media, false)) continue;
        collected.push({
          id: row.id,
          sourceKind: "dm",
          conversationId: convId,
          senderAccountId: row.sender_account,
          senderName: safeDisplayName({
            id: row.sender_account,
            username: row.username,
            display_name: row.display_name,
          }),
          senderAvatar: avatarUrlFor(row.avatar_url),
          body,
          media,
          hasPoll: false,
          createdAt: row.created_at,
          editedAt: row.edited_at ?? null,
        });
        if (collected.length >= pageSize + 1) break;
      }
    }
  } else if (scope === "temp") {
    const slug = normalizeSpaceKey(url.searchParams.get("space"));
    const convId = Number(url.searchParams.get("tempConversation") ?? 0);
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const check = await activeTempConversation(env, db, user, convId, ctx);
    if (check.error) return check.error;

    for (let pass = 0; pass < 4 && collected.length < pageSize + 1 && !exhausted; pass += 1) {
      const clauses = ["m.temp_conversation_id = ?", "m.deleted_at IS NULL"];
      const binds = [convId];
      if (scanCursor > 0) {
        clauses.push("m.id < ?");
        binds.push(scanCursor);
      }
      if (fromMs > 0) {
        clauses.push("m.created_at >= ?");
        binds.push(fromMs);
      }
      if (toMs > 0) {
        clauses.push("m.created_at <= ?");
        binds.push(toMs);
      }
      if (qRaw) {
        clauses.push("LOWER(m.body) LIKE ? ESCAPE '\\'");
        binds.push(`%${escapeLike(qRaw.toLowerCase())}%`);
      }
      if (senderFilter) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(senderFilter)) {
          clauses.push("u.account_id = ?");
          binds.push(senderFilter);
        } else {
          const like = `%${escapeLike(senderFilter.toLowerCase())}%`;
          clauses.push(
            "(LOWER(COALESCE(u.name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(acc.display_name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(acc.username, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM space_display_names sdn2 WHERE sdn2.space_id = u.space_id AND sdn2.account_id = u.account_id AND LOWER(sdn2.display_name) LIKE ? ESCAPE '\\'))",
          );
          binds.push(like, like, like, like);
        }
      }
      const res = await db
        .prepare(`${TEMP_MESSAGE_SELECT} WHERE ${clauses.join(" AND ")} ORDER BY m.id DESC LIMIT 120`)
        .bind(...binds)
        .all();
      const rows = res.results ?? [];
      if (rows.length < 120) exhausted = true;
      for (const row of rows) {
        scanCursor = Number(row.id);
        const body = row.body ?? "";
        const media = parseMedia(row.media);
        if (!matchSearchTypes(typesSet, body, media, false)) continue;
        collected.push({
          id: row.id,
          sourceKind: "temp",
          spaceSlug: user.space.id,
          tempConversationId: convId,
          senderAccountId: row.account_id ?? null,
          senderName: row.name,
          senderAvatar: avatarUrlFor(row.avatar_url),
          body,
          media,
          hasPoll: false,
          createdAt: row.created_at,
          editedAt: row.edited_at ?? null,
        });
        if (collected.length >= pageSize + 1) break;
      }
    }
  } else {
    const slug = normalizeSpaceKey(url.searchParams.get("space"));
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);

    for (let pass = 0; pass < 4 && collected.length < pageSize + 1 && !exhausted; pass += 1) {
      const clauses = ["m.space_id = ?", "m.deleted_at IS NULL"];
      const binds = [user.spaceId];
      if (scanCursor > 0) {
        clauses.push("m.id < ?");
        binds.push(scanCursor);
      }
      if (fromMs > 0) {
        clauses.push("m.created_at >= ?");
        binds.push(fromMs);
      }
      if (toMs > 0) {
        clauses.push("m.created_at <= ?");
        binds.push(toMs);
      }
      if (qRaw) {
        const like = `%${escapeLike(qRaw.toLowerCase())}%`;
        clauses.push(
          "(LOWER(m.body) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM polls p WHERE p.id = m.poll_id AND LOWER(p.question) LIKE ? ESCAPE '\\'))",
        );
        binds.push(like, like);
      }
      if (senderFilter) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(senderFilter)) {
          clauses.push("u.account_id = ?");
          binds.push(senderFilter);
        } else {
          const like = `%${escapeLike(senderFilter.toLowerCase())}%`;
          clauses.push(
            "(LOWER(COALESCE(u.name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(acc.display_name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(acc.username, '')) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM space_display_names sdn2 WHERE sdn2.space_id = u.space_id AND sdn2.account_id = u.account_id AND LOWER(sdn2.display_name) LIKE ? ESCAPE '\\'))",
          );
          binds.push(like, like, like, like);
        }
      }
      const res = await db
        .prepare(`${MESSAGE_SELECT} WHERE ${clauses.join(" AND ")} ORDER BY m.id DESC LIMIT 120`)
        .bind(...binds)
        .all();
      const rows = res.results ?? [];
      if (rows.length < 120) exhausted = true;
      const pagePollIds = rows.map((r) => r.poll_id).filter(Boolean);
      const pollMap = await pollHydrateMap(db, pagePollIds, account.id);
      for (const row of rows) {
        scanCursor = Number(row.id);
        const body = row.body ?? "";
        const media = parseMedia(row.media);
        const poll = row.poll_id ? pollMap.get(Number(row.poll_id)) ?? null : null;
        if (!matchSearchTypes(typesSet, body, media, Boolean(poll))) continue;
        collected.push({
          id: row.id,
          sourceKind: "space",
          spaceSlug: user.space.id,
          senderAccountId: row.account_id ?? null,
          senderName: row.display_name ?? row.name,
          senderAvatar: avatarUrlFor(row.avatar_url),
          body,
          media,
          hasPoll: Boolean(poll),
          poll,
          createdAt: row.created_at,
          editedAt: row.edited_at ?? null,
        });
        if (collected.length >= pageSize + 1) break;
      }
    }
  }

  const hasMore = collected.length > pageSize || !exhausted;
  const results = collected.slice(0, pageSize);
  // When a full scan window contains no matches, advance the cursor to the
  // oldest row actually scanned. Returning 0 makes "Load more" restart from
  // the newest message and loop forever on sparse searches.
  const nextCursor = collected.length > pageSize
    ? results[results.length - 1].id
    : scanCursor;
  return json({ results, hasMore, nextCursor });
}

/* ------------------------------------------- saved messages & collections */

async function listSavedMessages(db, account, url) {
  const collectionParam = String(url.searchParams.get("collectionId") ?? "all").trim();
  const q = String(url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 120);
  const now = Date.now();

  const [colsRes, countRes, itemsRes] = await db.batch([
    db
      .prepare("SELECT id, name, position, created_at FROM saved_collections WHERE account_id = ? ORDER BY position ASC, created_at ASC LIMIT 60")
      .bind(account.id),
    db
      .prepare("SELECT collection_id, COUNT(*) AS cnt FROM saved_items WHERE account_id = ? GROUP BY collection_id")
      .bind(account.id),
    db
      .prepare(
        `SELECT si.id AS saved_id, si.collection_id, si.source_kind, si.space_id, si.space_slug,
                si.conversation_id, si.temp_conversation_id, si.message_id, si.created_at AS saved_at,
                col.name AS collection_name,
                sp.name AS space_name, sp.slug AS live_space_slug,
                (sp_u.id IS NOT NULL AND sp_u.banned_at IS NULL AND sp_u.left_at IS NULL) AS in_space,
                m.body AS sp_body, m.media AS sp_media, m.created_at AS sp_created_at,
                m.edited_at AS sp_edited_at, m.deleted_at AS sp_deleted_at, m.poll_id AS sp_poll_id,
                COALESCE(m_sdn.display_name, m_u.name) AS sp_sender_name, m_u.account_id AS sp_sender_acc, m_acc.avatar_url AS sp_sender_avatar,
                (dm_p.account_id IS NOT NULL) AS in_dm,
                dm.body AS dm_body, dm.media AS dm_media, dm.created_at AS dm_created_at,
                dm.edited_at AS dm_edited_at, dm.deleted_at AS dm_deleted_at, dm.sender_account AS dm_sender_acc,
                dm_acc.username AS dm_sender_user, dm_acc.display_name AS dm_sender_disp, dm_acc.avatar_url AS dm_sender_avatar,
                (dm_h.message_id IS NOT NULL) AS dm_hidden,
                tm.body AS tm_body, tm.created_at AS tm_created_at, tm.edited_at AS tm_edited_at, tm.deleted_at AS tm_deleted_at,
                tc.name AS tc_name, tc.expires_at AS tc_expires_at, tc.deleted_at AS tc_deleted_at,
                COALESCE(t_sdn.display_name, t_u.name) AS tm_sender_name, t_u.account_id AS tm_sender_acc, t_acc.avatar_url AS tm_sender_avatar
           FROM saved_items si
           LEFT JOIN saved_collections col ON col.id = si.collection_id AND col.account_id = si.account_id
           LEFT JOIN spaces sp ON sp.id = si.space_id
           LEFT JOIN users sp_u ON sp_u.space_id = si.space_id AND sp_u.account_id = si.account_id
           LEFT JOIN messages m ON si.source_kind = 'space' AND m.id = si.message_id AND m.space_id = si.space_id
           LEFT JOIN users m_u ON m_u.id = m.user_id
           LEFT JOIN space_display_names m_sdn ON m_sdn.space_id = m_u.space_id AND m_sdn.account_id = m_u.account_id
           LEFT JOIN accounts m_acc ON m_acc.id = m_u.account_id
           LEFT JOIN dm_participants dm_p ON dm_p.conversation_id = si.conversation_id AND dm_p.account_id = si.account_id
           LEFT JOIN dm_messages dm ON si.source_kind = 'dm' AND dm.id = si.message_id AND dm.conversation_id = si.conversation_id
           LEFT JOIN accounts dm_acc ON dm_acc.id = dm.sender_account
           LEFT JOIN dm_message_hidden dm_h ON dm_h.message_id = dm.id AND dm_h.account_id = si.account_id
           LEFT JOIN temp_conversations tc ON tc.id = si.temp_conversation_id AND tc.space_id = si.space_id
           LEFT JOIN temp_messages tm ON si.source_kind = 'temp' AND tm.id = si.message_id AND tm.temp_conversation_id = si.temp_conversation_id
           LEFT JOIN users t_u ON t_u.id = tm.user_id
           LEFT JOIN space_display_names t_sdn ON t_sdn.space_id = t_u.space_id AND t_sdn.account_id = t_u.account_id
           LEFT JOIN accounts t_acc ON t_acc.id = t_u.account_id
          WHERE si.account_id = ?
          ORDER BY si.created_at DESC LIMIT 200`,
      )
      .bind(account.id),
  ]);

  const counts = new Map();
  let totalCount = 0;
  for (const r of countRes.results ?? []) {
    const cid = r.collection_id === null || r.collection_id === undefined ? "uncategorized" : String(r.collection_id);
    counts.set(cid, Number(r.cnt ?? 0));
    totalCount += Number(r.cnt ?? 0);
  }
  const collections = (colsRes.results ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    count: counts.get(String(c.id)) ?? 0,
    createdAt: c.created_at,
  }));

  const dmConvIds = [...new Set((itemsRes.results ?? []).filter((r) => r.source_kind === "dm" && r.conversation_id).map((r) => Number(r.conversation_id)))];
  const dmOtherMap = new Map();
  if (dmConvIds.length) {
    for (let start = 0; start < dmConvIds.length; start += 90) {
      const chunk = dmConvIds.slice(start, start + 90);
      const slots = chunk.map(() => "?").join(",");
      const others = await db
        .prepare(
          `SELECT p.conversation_id, a.id, a.username, a.display_name
             FROM dm_participants p JOIN accounts a ON a.id = p.account_id
            WHERE p.conversation_id IN (${slots}) AND p.account_id != ?`,
        )
        .bind(...chunk, account.id)
        .all();
      for (const o of others.results ?? []) {
        dmOtherMap.set(Number(o.conversation_id), safeDisplayName(o));
      }
    }
  }

  const items = [];
  for (const r of itemsRes.results ?? []) {
    if (collectionParam === "uncategorized" && r.collection_id !== null && r.collection_id !== undefined) continue;
    if (collectionParam !== "all" && collectionParam !== "uncategorized" && Number(collectionParam) !== Number(r.collection_id)) continue;

    let entry;
    if (r.source_kind === "space") {
      const ok = Boolean(r.in_space) && Boolean(r.sp_created_at) && !r.sp_deleted_at;
      const body = ok ? (r.sp_body ?? "") : "";
      const media = ok ? parseMedia(r.sp_media) : [];
      entry = {
        id: r.saved_id,
        collectionId: r.collection_id ?? null,
        collectionName: r.collection_name ?? null,
        sourceKind: "space",
        spaceSlug: r.live_space_slug ?? r.space_slug ?? "",
        spaceName: r.space_name ?? r.space_slug ?? "Space",
        messageId: r.message_id,
        savedAt: r.saved_at,
        unavailable: !ok,
        unavailableReason: !r.in_space ? "You no longer have access to this space." : !r.sp_created_at || r.sp_deleted_at ? "Original message was deleted." : null,
        senderName: ok ? (r.sp_sender_name ?? "Member") : "",
        senderAccountId: ok ? (r.sp_sender_acc ?? null) : null,
        senderAvatar: ok ? avatarUrlFor(r.sp_sender_avatar) : null,
        body,
        media,
        hasPoll: ok && Boolean(r.sp_poll_id),
        createdAt: ok ? r.sp_created_at : r.saved_at,
      };
    } else if (r.source_kind === "temp") {
      const activeTc = Boolean(r.tc_expires_at) && !r.tc_deleted_at && Number(r.tc_expires_at) > now;
      const ok = Boolean(r.in_space) && activeTc && Boolean(r.tm_created_at) && !r.tm_deleted_at;
      const body = ok ? (r.tm_body ?? "") : "";
      entry = {
        id: r.saved_id,
        collectionId: r.collection_id ?? null,
        collectionName: r.collection_name ?? null,
        sourceKind: "temp",
        spaceSlug: r.live_space_slug ?? r.space_slug ?? "",
        spaceName: r.space_name ?? r.space_slug ?? "Space",
        tempConversationId: r.temp_conversation_id,
        tempConversationName: ok ? (r.tc_name ?? "Temporary") : "Expired room",
        messageId: r.message_id,
        savedAt: r.saved_at,
        unavailable: !ok,
        unavailableReason: !activeTc ? "Temporary Conversation has expired." : "Original message is unavailable.",
        senderName: ok ? (r.tm_sender_name ?? "Member") : "",
        senderAccountId: ok ? (r.tm_sender_acc ?? null) : null,
        senderAvatar: ok ? avatarUrlFor(r.tm_sender_avatar) : null,
        body,
        media: [],
        hasPoll: false,
        createdAt: ok ? r.tm_created_at : r.saved_at,
      };
    } else {
      const ok = Boolean(r.in_dm) && Boolean(r.dm_created_at) && !r.dm_deleted_at && !r.dm_hidden;
      const body = ok ? (r.dm_body ?? "") : "";
      const media = ok ? parseMedia(r.dm_media) : [];
      entry = {
        id: r.saved_id,
        collectionId: r.collection_id ?? null,
        collectionName: r.collection_name ?? null,
        sourceKind: "dm",
        conversationId: r.conversation_id,
        conversationName: dmOtherMap.get(Number(r.conversation_id)) || "Direct Message",
        messageId: r.message_id,
        savedAt: r.saved_at,
        unavailable: !ok,
        unavailableReason: !ok ? "Original message was deleted or hidden." : null,
        senderName: ok ? safeDisplayName({ id: r.dm_sender_acc, username: r.dm_sender_user, display_name: r.dm_sender_disp }) : "",
        senderAccountId: ok ? (r.dm_sender_acc ?? null) : null,
        senderAvatar: ok ? avatarUrlFor(r.dm_sender_avatar) : null,
        body,
        media,
        hasPoll: false,
        createdAt: ok ? r.dm_created_at : r.saved_at,
      };
    }
    if (q) {
      const hay = `${entry.body} ${entry.senderName} ${entry.collectionName ?? ""} ${entry.spaceName ?? ""} ${entry.conversationName ?? ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    items.push(entry);
  }

  return json({
    collections,
    totalCount,
    uncategorizedCount: counts.get("uncategorized") ?? 0,
    items,
  });
}

async function createSavedCollection(request, db, account) {
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const name = String(payload.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) return json({ error: "Enter a collection name." }, 400);
  const existing = await db
    .prepare("SELECT id FROM saved_collections WHERE account_id = ? AND name = ? COLLATE NOCASE LIMIT 1")
    .bind(account.id, name)
    .first();
  if (existing) return json({ error: "You already have a collection with that name." }, 409);
  const now = Date.now();
  const maxPos = await db
    .prepare("SELECT COALESCE(MAX(position), -1) AS p FROM saved_collections WHERE account_id = ?")
    .bind(account.id)
    .first();
  const res = await db
    .prepare("INSERT INTO saved_collections (account_id, name, position, created_at) VALUES (?, ?, ?, ?)")
    .bind(account.id, name, Number(maxPos?.p ?? -1) + 1, now)
    .run();
  return json({ collection: { id: res.meta.last_row_id, name, count: 0, createdAt: now } }, 201);
}

async function updateSavedCollection(request, db, account, collectionId) {
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const name = String(payload.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) return json({ error: "Enter a collection name." }, 400);
  const row = await db
    .prepare("SELECT id FROM saved_collections WHERE id = ? AND account_id = ?")
    .bind(collectionId, account.id)
    .first();
  if (!row) return json({ error: "Collection not found." }, 404);
  const dup = await db
    .prepare("SELECT id FROM saved_collections WHERE account_id = ? AND name = ? COLLATE NOCASE AND id != ? LIMIT 1")
    .bind(account.id, name, collectionId)
    .first();
  if (dup) return json({ error: "You already have a collection with that name." }, 409);
  await db.prepare("UPDATE saved_collections SET name = ? WHERE id = ? AND account_id = ?").bind(name, collectionId, account.id).run();
  return json({ ok: true, id: collectionId, name });
}

async function deleteSavedCollection(db, account, collectionId) {
  const row = await db
    .prepare("SELECT id FROM saved_collections WHERE id = ? AND account_id = ?")
    .bind(collectionId, account.id)
    .first();
  if (!row) return json({ error: "Collection not found." }, 404);
  await db.batch([
    db.prepare("UPDATE saved_items SET collection_id = NULL WHERE account_id = ? AND collection_id = ?").bind(account.id, collectionId),
    db.prepare("DELETE FROM saved_collections WHERE id = ? AND account_id = ?").bind(collectionId, account.id),
  ]);
  return json({ ok: true });
}

async function saveMessageItem(request, env, db, account, ctx) {
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const sourceKind = String(payload.sourceKind ?? "").trim().toLowerCase();
  const messageId = Number(payload.messageId ?? 0);
  if (!messageId || !["space", "dm", "temp"].includes(sourceKind)) {
    return json({ error: "Invalid message to save." }, 400);
  }
  let collectionId = payload.collectionId ? Number(payload.collectionId) : null;
  if (collectionId) {
    const col = await db
      .prepare("SELECT id FROM saved_collections WHERE id = ? AND account_id = ?")
      .bind(collectionId, account.id)
      .first();
    if (!col) return json({ error: "Collection not found." }, 404);
  } else {
    collectionId = null;
  }

  let spaceId = null;
  let spaceSlug = null;
  let conversationId = null;
  let tempConversationId = null;

  if (sourceKind === "space") {
    const slug = normalizeSpaceKey(payload.space ?? payload.spaceSlug);
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const msg = await db
      .prepare("SELECT id FROM messages WHERE id = ? AND space_id = ? AND deleted_at IS NULL")
      .bind(messageId, user.spaceId)
      .first();
    if (!msg) return json({ error: "Message not found." }, 404);
    spaceId = user.spaceId;
    spaceSlug = user.space.id;
  } else if (sourceKind === "temp") {
    const slug = normalizeSpaceKey(payload.space ?? payload.spaceSlug);
    const tcId = Number(payload.tempConversationId ?? 0);
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const tc = await activeTempConversation(env, db, user, tcId, ctx);
    if (tc.error) return tc.error;
    const msg = await db
      .prepare("SELECT id FROM temp_messages WHERE id = ? AND temp_conversation_id = ? AND deleted_at IS NULL")
      .bind(messageId, tcId)
      .first();
    if (!msg) return json({ error: "Message not found." }, 404);
    spaceId = user.spaceId;
    spaceSlug = user.space.id;
    tempConversationId = tcId;
  } else {
    const convId = Number(payload.conversationId ?? 0);
    const part = convId
      ? await db.prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ?").bind(convId, account.id).first()
      : null;
    if (!part) return json({ error: "Not a participant." }, 403);
    const msg = await db
      .prepare(
        `SELECT id FROM dm_messages m WHERE m.id = ? AND m.conversation_id = ? AND m.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)`,
      )
      .bind(messageId, convId, account.id)
      .first();
    if (!msg) return json({ error: "Message not found." }, 404);
    conversationId = convId;
  }

  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO saved_items (account_id, collection_id, source_kind, space_id, space_slug, conversation_id, temp_conversation_id, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, source_kind, message_id)
       DO UPDATE SET collection_id = excluded.collection_id, space_slug = excluded.space_slug`,
    )
    .bind(account.id, collectionId, sourceKind, spaceId, spaceSlug, conversationId, tempConversationId, messageId, now)
    .run();
  const saved = await db
    .prepare("SELECT id, collection_id, source_kind, message_id, created_at FROM saved_items WHERE account_id = ? AND source_kind = ? AND message_id = ?")
    .bind(account.id, sourceKind, messageId)
    .first();
  afterResponse(ctx, broadcastRealtime(env, db, [account.id], { kind: "saved", savedId: saved?.id }, "saved"));
  return json({ saved }, 201);
}

async function moveSavedItem(request, db, account, savedId) {
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  let collectionId = payload.collectionId ? Number(payload.collectionId) : null;
  if (collectionId) {
    const col = await db
      .prepare("SELECT id FROM saved_collections WHERE id = ? AND account_id = ?")
      .bind(collectionId, account.id)
      .first();
    if (!col) return json({ error: "Collection not found." }, 404);
  } else {
    collectionId = null;
  }
  const row = await db.prepare("SELECT id FROM saved_items WHERE id = ? AND account_id = ?").bind(savedId, account.id).first();
  if (!row) return json({ error: "Saved item not found." }, 404);
  await db.prepare("UPDATE saved_items SET collection_id = ? WHERE id = ? AND account_id = ?").bind(collectionId, savedId, account.id).run();
  return json({ ok: true, id: savedId, collectionId });
}

async function deleteSavedItemById(db, account, savedId) {
  const res = await db.prepare("DELETE FROM saved_items WHERE id = ? AND account_id = ?").bind(savedId, account.id).run();
  if (!res?.meta?.changes) return json({ error: "Saved item not found." }, 404);
  return json({ ok: true });
}

async function deleteSavedBySource(db, account, url) {
  const sourceKind = String(url.searchParams.get("sourceKind") ?? "").trim().toLowerCase();
  const messageId = Number(url.searchParams.get("messageId") ?? 0);
  if (!sourceKind || !messageId) return json({ error: "Specify sourceKind and messageId." }, 400);
  await db
    .prepare("DELETE FROM saved_items WHERE account_id = ? AND source_kind = ? AND message_id = ?")
    .bind(account.id, sourceKind, messageId)
    .run();
  return json({ ok: true });
}

/* ------------------------------------------- space pulse activity cards */

async function listSpacePulses(db, spaceId, viewerAccountId, now = Date.now()) {
  const rows = await db
    .prepare(
      `SELECT sp.id, sp.space_id, sp.account_id, sp.user_id, sp.category, sp.emoji, sp.text, sp.created_at, sp.expires_at,
              COALESCE(sdn.display_name, u.name) AS creator_name, u.color AS creator_color, acc.avatar_url AS creator_avatar
         FROM space_pulses sp
         JOIN users u ON u.id = sp.user_id
         LEFT JOIN space_display_names sdn ON sdn.space_id = sp.space_id AND sdn.account_id = sp.account_id
         LEFT JOIN accounts acc ON acc.id = sp.account_id
        WHERE sp.space_id = ? AND sp.deleted_at IS NULL AND sp.expires_at > ?
          AND u.banned_at IS NULL AND u.left_at IS NULL
        ORDER BY sp.created_at DESC LIMIT 25`,
    )
    .bind(spaceId, now)
    .all();
  const list = rows.results ?? [];
  if (!list.length) return [];
  const ids = list.map((r) => Number(r.id));
  const joinsByPulse = new Map();
  for (let start = 0; start < ids.length; start += 90) {
    const chunk = ids.slice(start, start + 90);
    const slots = chunk.map(() => "?").join(",");
    const jRows = await db
      .prepare(
        `SELECT pj.pulse_id, pj.account_id, pj.emoji, COALESCE(sdn.display_name, u.name) AS name, acc.avatar_url
           FROM space_pulse_joins pj
           JOIN users u ON u.id = pj.user_id
           LEFT JOIN space_display_names sdn ON sdn.space_id = ? AND sdn.account_id = pj.account_id
           LEFT JOIN accounts acc ON acc.id = pj.account_id
          WHERE pj.pulse_id IN (${slots}) AND u.banned_at IS NULL AND u.left_at IS NULL
          ORDER BY pj.created_at ASC`,
      )
      .bind(spaceId, ...chunk)
      .all();
    for (const j of jRows.results ?? []) {
      const pid = Number(j.pulse_id);
      if (!joinsByPulse.has(pid)) joinsByPulse.set(pid, []);
      joinsByPulse.get(pid).push({
        accountId: j.account_id,
        emoji: j.emoji,
        name: j.name,
        avatarUrl: avatarUrlFor(j.avatar_url),
      });
    }
  }
  return list.map((r) => {
    const joins = joinsByPulse.get(Number(r.id)) || [];
    return {
      id: r.id,
      category: r.category,
      emoji: r.emoji,
      text: r.text,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      creatorAccountId: r.account_id,
      creatorUserId: r.user_id,
      creatorName: r.creator_name,
      creatorColor: r.creator_color,
      creatorAvatar: avatarUrlFor(r.creator_avatar),
      joins,
      joinedByMe: joins.some((j) => j.accountId === viewerAccountId),
      mine: r.account_id === viewerAccountId,
    };
  });
}

async function createSpacePulse(request, env, db, user, ctx) {
  if (!(await allowRate(db, `pulse:${user.accountId}`, 12, 60 * 60 * 1000))) {
    return json({ error: "You've posted many Pulse updates recently. Wait a moment." }, 429);
  }
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const category = PULSE_CATEGORIES.has(String(payload.category ?? "").toLowerCase())
    ? String(payload.category).toLowerCase()
    : "custom";
  const emoji = codepointSlice(String(payload.emoji ?? "").replace(/[\s\u0000-\u001f]/g, ""), 8);
  const text = String(payload.text ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  if (text.length < 2) return json({ error: "Enter what you're up to (2+ characters)." }, 400);
  let mins = Number(payload.durationMinutes ?? 120);
  if (!Number.isFinite(mins)) mins = 120;
  mins = Math.max(15, Math.min(720, Math.round(mins)));
  const now = Date.now();
  const expiresAt = now + mins * 60_000;

  // Keep Spaces uncluttered: up to 3 active cards per member (oldest replaced if exceeded)
  await db
    .prepare("UPDATE space_pulses SET deleted_at = ? WHERE space_id = ? AND account_id = ? AND deleted_at IS NULL AND expires_at <= ?")
    .bind(now, user.spaceId, user.accountId, now)
    .run();
  const mineActive = await db
    .prepare("SELECT id FROM space_pulses WHERE space_id = ? AND account_id = ? AND deleted_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
    .bind(user.spaceId, user.accountId, now)
    .all();
  const activeRows = mineActive.results ?? [];
  if (activeRows.length >= 3) {
    const dropId = activeRows[activeRows.length - 1].id;
    await db.prepare("UPDATE space_pulses SET deleted_at = ? WHERE id = ?").bind(now, dropId).run();
  }

  const res = await db
    .prepare(
      `INSERT INTO space_pulses (space_id, account_id, user_id, category, emoji, text, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(user.spaceId, user.accountId, user.id, category, emoji, text, now, expiresAt)
    .run();
  const pulses = await listSpacePulses(db, user.spaceId, user.accountId, now);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "pulse", { pulseId: res.meta.last_row_id }));
  return json({ pulses, pulse: pulses.find((p) => Number(p.id) === Number(res.meta.last_row_id)) ?? null }, 201);
}

async function togglePulseJoin(request, env, db, user, pulseId, ctx) {
  const now = Date.now();
  const pulse = await db
    .prepare("SELECT id, space_id, deleted_at, expires_at FROM space_pulses WHERE id = ? AND space_id = ?")
    .bind(pulseId, user.spaceId)
    .first();
  if (!pulse || pulse.deleted_at || Number(pulse.expires_at) <= now) {
    return json({ error: "This activity card has expired." }, 404);
  }
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const emoji = codepointSlice(String(payload.emoji ?? "✋").replace(/[\s\u0000-\u001f]/g, ""), 8) || "✋";
  const existing = await db
    .prepare("SELECT 1 AS found FROM space_pulse_joins WHERE pulse_id = ? AND account_id = ? AND emoji = ?")
    .bind(pulseId, user.accountId, emoji)
    .first();
  if (existing) {
    await db.prepare("DELETE FROM space_pulse_joins WHERE pulse_id = ? AND account_id = ? AND emoji = ?").bind(pulseId, user.accountId, emoji).run();
  } else {
    await db
      .prepare("INSERT OR IGNORE INTO space_pulse_joins (pulse_id, account_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(pulseId, user.accountId, user.id, emoji, now)
      .run();
  }
  const pulses = await listSpacePulses(db, user.spaceId, user.accountId, now);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "pulse", { pulseId }));
  return json({ pulses, pulse: pulses.find((p) => Number(p.id) === pulseId) ?? null });
}

async function deleteSpacePulse(env, db, user, pulseId, ctx) {
  const pulse = await db
    .prepare("SELECT id, account_id, deleted_at FROM space_pulses WHERE id = ? AND space_id = ?")
    .bind(pulseId, user.spaceId)
    .first();
  if (!pulse || pulse.deleted_at) return json({ error: "Activity card not found." }, 404);
  if (pulse.account_id !== user.accountId && !isModerator(user)) {
    return json({ error: "You can only remove your own activity cards." }, 403);
  }
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM space_pulse_joins WHERE pulse_id = ?").bind(pulseId),
    db.prepare("UPDATE space_pulses SET deleted_at = ? WHERE id = ?").bind(now, pulseId),
  ]);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "pulse", { pulseId, deleted: true }));
  return json({ ok: true, id: pulseId });
}

/* ----------------------------------------------------------- quick catch-up */

async function catchupData(db, account) {
  const now = Date.now();
  const [spaceRows, dmRows] = await db.batch([
    db
      .prepare(
        `SELECT * FROM (
           SELECT s.id AS space_id, s.slug, s.name, s.icon_key, u.id AS member_id,
                  COALESCE(r.last_read_message_id, 0) AS last_read_id,
                  (SELECT COUNT(*) FROM messages m
                    WHERE m.space_id = s.id AND m.deleted_at IS NULL
                      AND m.user_id != u.id
                      AND m.id > COALESCE(r.last_read_message_id, 0)) AS unread_count,
                  (SELECT MIN(m.id) FROM messages m
                    WHERE m.space_id = s.id AND m.deleted_at IS NULL
                      AND m.user_id != u.id
                      AND m.id > COALESCE(r.last_read_message_id, 0)) AS first_unread_id,
                  (SELECT MAX(m.id) FROM messages m
                    WHERE m.space_id = s.id AND m.deleted_at IS NULL
                      AND m.user_id != u.id
                      AND m.id > COALESCE(r.last_read_message_id, 0)) AS latest_id
             FROM users u
             JOIN spaces s ON s.id = u.space_id
             LEFT JOIN space_reads r ON r.space_id = s.id AND r.account_id = u.account_id
            WHERE u.account_id = ? AND u.left_at IS NULL AND u.banned_at IS NULL
         ) sub
         WHERE sub.unread_count > 0
         ORDER BY sub.latest_id DESC LIMIT 40`,
      )
      .bind(account.id),
    db
      .prepare(
        `SELECT * FROM (
           SELECT p.conversation_id, COALESCE(p.last_read_at, 0) AS last_read_at,
                  (SELECT COUNT(*) FROM dm_messages m
                    WHERE m.conversation_id = p.conversation_id AND m.deleted_at IS NULL
                      AND m.sender_account != p.account_id
                      AND m.created_at > COALESCE(p.last_read_at, 0)
                      AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = p.account_id)) AS unread_count,
                  (SELECT MIN(m.id) FROM dm_messages m
                    WHERE m.conversation_id = p.conversation_id AND m.deleted_at IS NULL
                      AND m.sender_account != p.account_id
                      AND m.created_at > COALESCE(p.last_read_at, 0)
                      AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = p.account_id)) AS first_unread_id,
                  (SELECT MAX(m.id) FROM dm_messages m
                    WHERE m.conversation_id = p.conversation_id AND m.deleted_at IS NULL
                      AND m.sender_account != p.account_id
                      AND m.created_at > COALESCE(p.last_read_at, 0)
                      AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = p.account_id)) AS latest_id,
                  oa.id AS other_id, oa.username AS other_username, oa.display_name AS other_display_name,
                  oa.avatar_url AS other_avatar, oa.online_visibility AS other_vis,
                  ${presenceColumns("oa")}
             FROM dm_participants p
             JOIN dm_participants op ON op.conversation_id = p.conversation_id AND op.account_id != p.account_id
             JOIN accounts oa ON oa.id = op.account_id
            WHERE p.account_id = ?
         ) sub
         WHERE sub.unread_count > 0
         ORDER BY sub.latest_id DESC LIMIT 40`,
      )
      .bind(now, account.id),
  ]);

  const rawSpaces = spaceRows.results ?? [];
  const rawDms = dmRows.results ?? [];

  const spMsgIds = [...new Set(rawSpaces.flatMap((s) => [Number(s.first_unread_id), Number(s.latest_id)]).filter(Boolean))];
  const dmMsgIds = [...new Set(rawDms.flatMap((d) => [Number(d.first_unread_id), Number(d.latest_id)]).filter(Boolean))];

  const batchStmts = [];
  const spMsgBatchIdx = spMsgIds.length ? batchStmts.length : -1;
  if (spMsgIds.length) {
    const slots = spMsgIds.map(() => "?").join(",");
    batchStmts.push(db.prepare(`${MESSAGE_SELECT} WHERE m.id IN (${slots})`).bind(...spMsgIds));
  }
  const dmMsgBatchIdx = dmMsgIds.length ? batchStmts.length : -1;
  if (dmMsgIds.length) {
    const slots = dmMsgIds.map(() => "?").join(",");
    batchStmts.push(db.prepare(`${DM_MESSAGE_SELECT} WHERE m.id IN (${slots})`).bind(...dmMsgIds));
  }
  const sendersBatchStart = batchStmts.length;
  for (const s of rawSpaces) {
    batchStmts.push(
      db
        .prepare(
          `SELECT DISTINCT COALESCE(sdn.display_name, u.name) AS sender
             FROM messages m
             JOIN users u ON u.id = m.user_id
             LEFT JOIN space_display_names sdn ON sdn.space_id = m.space_id AND sdn.account_id = u.account_id
            WHERE m.space_id = ? AND m.deleted_at IS NULL AND m.user_id != ? AND m.id > ?
            ORDER BY m.id DESC LIMIT 3`,
        )
        .bind(s.space_id, s.member_id, s.last_read_id),
    );
  }
  const batchResults = batchStmts.length ? await db.batch(batchStmts) : [];

  const spMsgMap = new Map();
  if (spMsgBatchIdx >= 0) {
    for (const r of batchResults[spMsgBatchIdx]?.results ?? []) {
      const media = parseMedia(r.media);
      spMsgMap.set(Number(r.id), {
        id: r.id,
        senderName: r.display_name ?? r.name,
        senderAvatar: avatarUrlFor(r.avatar_url),
        body: r.body ?? "",
        hasMedia: media.length > 0,
        hasPoll: Boolean(r.poll_id),
        createdAt: r.created_at,
      });
    }
  }

  const dmMsgMap = new Map();
  if (dmMsgBatchIdx >= 0) {
    for (const r of batchResults[dmMsgBatchIdx]?.results ?? []) {
      const media = parseMedia(r.media);
      dmMsgMap.set(Number(r.id), {
        id: r.id,
        senderName: safeDisplayName({ id: r.sender_account, username: r.username, display_name: r.display_name }),
        senderAvatar: avatarUrlFor(r.avatar_url),
        body: r.body ?? "",
        hasMedia: media.length > 0,
        createdAt: r.created_at,
      });
    }
  }

  const spaces = [];
  for (let i = 0; i < rawSpaces.length; i += 1) {
    const s = rawSpaces[i];
    const recentRes = batchResults[sendersBatchStart + i];
    spaces.push({
      spaceSlug: s.slug,
      spaceName: s.name,
      iconUrl: spaceIconUrl({ icon_key: s.icon_key }),
      unreadCount: Number(s.unread_count ?? 0),
      lastReadMessageId: Number(s.last_read_id ?? 0),
      firstUnread: spMsgMap.get(Number(s.first_unread_id)) ?? null,
      latestMessage: spMsgMap.get(Number(s.latest_id)) ?? null,
      recentSenders: (recentRes?.results ?? []).map((r) => r.sender).filter(Boolean),
    });
  }

  const dms = [];
  for (const d of rawDms) {
    const otherVis = visiblePresence({
      online_visibility: d.other_vis,
      online: d.online,
      presence_last_seen: d.presence_last_seen,
    }, false, true);
    dms.push({
      conversationId: d.conversation_id,
      unreadCount: Number(d.unread_count ?? 0),
      lastReadAt: Number(d.last_read_at ?? 0),
      other: {
        id: d.other_id,
        username: d.other_username ?? null,
        displayName: safeDisplayName({ id: d.other_id, username: d.other_username, display_name: d.other_display_name }),
        avatarUrl: avatarUrlFor(d.other_avatar),
        status: otherVis.status,
      },
      firstUnread: dmMsgMap.get(Number(d.first_unread_id)) ?? null,
      latestMessage: dmMsgMap.get(Number(d.latest_id)) ?? null,
    });
  }

  const totalUnreadSpaces = spaces.reduce((sum, s) => sum + s.unreadCount, 0);
  const totalUnreadDms = dms.reduce((sum, d) => sum + d.unreadCount, 0);
  return {
    spaces,
    dms,
    totalUnreadSpaces,
    totalUnreadDms,
    totalUnread: totalUnreadSpaces + totalUnreadDms,
    now,
  };
}

async function catchupSummary(db, account) {
  return json(await catchupData(db, account));
}

/* ------------------------------------------------- combined app bootstrap */

async function appBootstrap(db, account, platform) {
  const [profile, spaces, friends, pending, sent, conversations, requests, spacePrefs, friendPrefs, catchup] =
    await Promise.all([
      getAccountProfile(db, account.id),
      mySpacesData(db, account),
      friendsList(db, account.id),
      pendingRequests(db, account.id),
      sentRequests(db, account.id),
      dmConversations(db, account.id),
      dmRequestsFor(db, account.id),
      getSpaceNotificationPrefs(db, account.id, platform),
      getFriendNotificationPrefs(db, account.id, platform),
      catchupData(db, account),
    ]);
  return json({
    profile,
    spaces,
    friends: { friends, pending, sent },
    dms: { conversations, requests },
    prefs: { spaces: spacePrefs.spaces, friends: friendPrefs.friends },
    catchup,
    now: Date.now(),
  });
}

/* ------------------------------------------------------ message reminders */

async function listReminders(db, account) {
  const now = Date.now();
  const rows = await db
    .prepare(
      `SELECT mr.id, mr.source_kind, mr.space_id, mr.space_slug, mr.conversation_id, mr.temp_conversation_id,
              mr.message_id, mr.note, mr.remind_at, mr.completed_at, mr.created_at,
              sp.name AS space_name,
              (sp_u.id IS NOT NULL AND sp_u.banned_at IS NULL AND sp_u.left_at IS NULL) AS in_space,
              m.body AS sp_body, m.created_at AS sp_created_at, m.deleted_at AS sp_deleted_at,
              COALESCE(m_sdn.display_name, m_u.name) AS sp_sender_name,
              (dm_p.account_id IS NOT NULL) AS in_dm,
              dm.body AS dm_body, dm.created_at AS dm_created_at, dm.deleted_at AS dm_deleted_at,
              dm_acc.display_name AS dm_sender_disp, dm_acc.username AS dm_sender_user, dm.sender_account AS dm_sender_acc,
              (dm_h.message_id IS NOT NULL) AS dm_hidden,
              tm.body AS tm_body, tm.created_at AS tm_created_at, tm.deleted_at AS tm_deleted_at,
              tc.name AS tc_name, tc.expires_at AS tc_expires_at, tc.deleted_at AS tc_deleted_at,
              COALESCE(t_sdn.display_name, t_u.name) AS tm_sender_name
         FROM message_reminders mr
         LEFT JOIN spaces sp ON sp.id = mr.space_id
         LEFT JOIN users sp_u ON sp_u.space_id = mr.space_id AND sp_u.account_id = mr.account_id
         LEFT JOIN messages m ON mr.source_kind = 'space' AND m.id = mr.message_id AND m.space_id = mr.space_id
         LEFT JOIN users m_u ON m_u.id = m.user_id
         LEFT JOIN space_display_names m_sdn ON m_sdn.space_id = m.space_id AND m_sdn.account_id = m_u.account_id
         LEFT JOIN dm_participants dm_p ON mr.source_kind = 'dm' AND dm_p.conversation_id = mr.conversation_id AND dm_p.account_id = mr.account_id
         LEFT JOIN dm_messages dm ON mr.source_kind = 'dm' AND dm.id = mr.message_id AND dm.conversation_id = mr.conversation_id
         LEFT JOIN accounts dm_acc ON dm_acc.id = dm.sender_account
         LEFT JOIN dm_message_hidden dm_h ON mr.source_kind = 'dm' AND dm_h.message_id = mr.message_id AND dm_h.account_id = mr.account_id
         LEFT JOIN temp_conversations tc ON mr.source_kind = 'temp' AND tc.id = mr.temp_conversation_id
         LEFT JOIN temp_messages tm ON mr.source_kind = 'temp' AND tm.id = mr.message_id AND tm.temp_conversation_id = mr.temp_conversation_id
         LEFT JOIN users t_u ON t_u.id = tm.user_id
         LEFT JOIN space_display_names t_sdn ON t_sdn.space_id = tm.space_id AND t_sdn.account_id = t_u.account_id
        WHERE mr.account_id = ?
        ORDER BY (mr.completed_at IS NOT NULL) ASC, mr.remind_at ASC, mr.id DESC
        LIMIT 80`,
    )
    .bind(account.id)
    .all();

  const reminders = (rows.results ?? []).map((r) => {
    let ok = false;
    let body = "";
    let senderName = "";
    if (r.source_kind === "space") {
      ok = Boolean(r.in_space) && Boolean(r.sp_created_at) && !r.sp_deleted_at;
      if (ok) {
        body = r.sp_body ?? "";
        senderName = r.sp_sender_name ?? "Member";
      }
    } else if (r.source_kind === "temp") {
      ok = Boolean(r.in_space) && Boolean(r.tm_created_at) && !r.tm_deleted_at && !r.tc_deleted_at && Number(r.tc_expires_at || 0) > now;
      if (ok) {
        body = r.tm_body ?? "";
        senderName = r.tm_sender_name ?? "Member";
      }
    } else {
      ok = Boolean(r.in_dm) && Boolean(r.dm_created_at) && !r.dm_deleted_at && !r.dm_hidden;
      if (ok) {
        body = r.dm_body ?? "";
        senderName = safeDisplayName({ id: r.dm_sender_acc, username: r.dm_sender_user, display_name: r.dm_sender_disp });
      }
    }
    return {
      id: r.id,
      sourceKind: r.source_kind,
      spaceSlug: r.space_slug ?? null,
      spaceName: r.space_name ?? r.space_slug ?? null,
      conversationId: r.conversation_id ?? null,
      tempConversationId: r.temp_conversation_id ?? null,
      tempConversationName: r.tc_name ?? null,
      messageId: r.message_id,
      note: r.note ?? "",
      remindAt: r.remind_at,
      due: !r.completed_at && Number(r.remind_at) <= now,
      completedAt: r.completed_at ?? null,
      createdAt: r.created_at,
      unavailable: !ok,
      senderName,
      body,
    };
  });
  const dueCount = reminders.filter((r) => r.due).length;
  return json({ reminders, dueCount, now });
}

async function createReminder(request, env, db, account, ctx) {
  if (!(await allowRate(db, `rem:${account.id}`, 30, 60_000))) {
    return json({ error: "Too many reminders created. Wait a moment." }, 429);
  }
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const sourceKind = String(payload.sourceKind ?? "").trim().toLowerCase();
  const messageId = Number(payload.messageId ?? 0);
  const remindAt = Number(payload.remindAt ?? 0);
  const note = String(payload.note ?? "").trim().slice(0, 180);
  const now = Date.now();
  if (!messageId || !["space", "dm", "temp"].includes(sourceKind)) {
    return json({ error: "Invalid message for reminder." }, 400);
  }
  if (!Number.isFinite(remindAt) || remindAt <= now - 5000 || remindAt > now + 365 * 86400_000) {
    return json({ error: "Pick a valid reminder time within the next year." }, 400);
  }

  let spaceId = null;
  let spaceSlug = null;
  let conversationId = null;
  let tempConversationId = null;

  if (sourceKind === "space") {
    const slug = normalizeSpaceKey(payload.space ?? payload.spaceSlug);
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const msg = await db.prepare("SELECT id FROM messages WHERE id = ? AND space_id = ? AND deleted_at IS NULL").bind(messageId, user.spaceId).first();
    if (!msg) return json({ error: "Message not found." }, 404);
    spaceId = user.spaceId;
    spaceSlug = user.space.id;
  } else if (sourceKind === "temp") {
    const slug = normalizeSpaceKey(payload.space ?? payload.spaceSlug);
    const tcId = Number(payload.tempConversationId ?? 0);
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    const tc = await activeTempConversation(env, db, user, tcId, ctx);
    if (tc.error) return tc.error;
    const msg = await db.prepare("SELECT id FROM temp_messages WHERE id = ? AND temp_conversation_id = ? AND deleted_at IS NULL").bind(messageId, tcId).first();
    if (!msg) return json({ error: "Message not found." }, 404);
    spaceId = user.spaceId;
    spaceSlug = user.space.id;
    tempConversationId = tcId;
  } else {
    const convId = Number(payload.conversationId ?? 0);
    const part = convId ? await db.prepare("SELECT 1 AS ok FROM dm_participants WHERE conversation_id = ? AND account_id = ?").bind(convId, account.id).first() : null;
    if (!part) return json({ error: "You don't have access to that conversation." }, 403);
    const msg = await db
      .prepare("SELECT m.id FROM dm_messages m WHERE m.id = ? AND m.conversation_id = ? AND m.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM dm_message_hidden h WHERE h.message_id = m.id AND h.account_id = ?)")
      .bind(messageId, convId, account.id)
      .first();
    if (!msg) return json({ error: "Message not found." }, 404);
    conversationId = convId;
  }

  const inserted = await db
    .prepare(
      `INSERT INTO message_reminders (account_id, source_kind, space_id, space_slug, conversation_id, temp_conversation_id, message_id, note, remind_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(account.id, sourceKind, spaceId, spaceSlug, conversationId, tempConversationId, messageId, note, Math.round(remindAt), now)
    .first();
  return json({ reminder: { id: inserted.id, sourceKind, spaceSlug, conversationId, tempConversationId, messageId, note, remindAt: Math.round(remindAt), createdAt: now } }, 201);
}

async function updateReminder(request, db, account, reminderId) {
  const existing = await db.prepare("SELECT * FROM message_reminders WHERE id = ? AND account_id = ?").bind(reminderId, account.id).first();
  if (!existing) return json({ error: "Reminder not found." }, 404);
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const now = Date.now();
  const completedAt = payload.completed !== undefined ? (payload.completed ? now : null) : existing.completed_at;
  let remindAt = existing.remind_at;
  if (payload.remindAt !== undefined) {
    const next = Number(payload.remindAt);
    if (!Number.isFinite(next) || next <= now - 5000) return json({ error: "Invalid reminder time." }, 400);
    remindAt = Math.round(next);
  }
  await db
    .prepare("UPDATE message_reminders SET completed_at = ?, remind_at = ? WHERE id = ? AND account_id = ?")
    .bind(completedAt, remindAt, reminderId, account.id)
    .run();
  return json({ ok: true, id: reminderId, completedAt, remindAt });
}

async function deleteReminder(db, account, reminderId) {
  const res = await db.prepare("DELETE FROM message_reminders WHERE id = ? AND account_id = ?").bind(reminderId, account.id).run();
  if (!res?.meta?.changes) return json({ error: "Reminder not found." }, 404);
  return json({ ok: true });
}

/* ------------------------------------------ space events & shared schedule */

async function listSpaceEvents(db, spaceId, viewerAccountId, now = Date.now()) {
  const cutoff = now - 6 * 3600_000;
  const rows = await db
    .prepare(
      `SELECT ev.id, ev.space_id, ev.account_id, ev.user_id, ev.title, ev.description, ev.location, ev.starts_at, ev.created_at,
              COALESCE(sdn.display_name, u.name) AS creator_name
         FROM space_events ev
         JOIN users u ON u.id = ev.user_id
         LEFT JOIN space_display_names sdn ON sdn.space_id = ev.space_id AND sdn.account_id = ev.account_id
        WHERE ev.space_id = ? AND ev.deleted_at IS NULL AND ev.starts_at >= ?
          AND u.banned_at IS NULL AND u.left_at IS NULL
        ORDER BY ev.starts_at ASC, ev.id ASC LIMIT 30`,
    )
    .bind(spaceId, cutoff)
    .all();
  const list = rows.results ?? [];
  if (!list.length) return [];
  const ids = list.map((r) => Number(r.id));
  const rsvpMap = new Map();
  const slots = ids.map(() => "?").join(",");
  const rRows = await db
    .prepare(
      `SELECT er.event_id, er.account_id, er.status, COALESCE(sdn.display_name, u.name) AS name
         FROM space_event_rsvps er
         JOIN users u ON u.id = er.user_id
         LEFT JOIN space_display_names sdn ON sdn.space_id = ? AND sdn.account_id = er.account_id
        WHERE er.event_id IN (${slots}) AND u.banned_at IS NULL AND u.left_at IS NULL`,
    )
    .bind(spaceId, ...ids)
    .all();
  for (const r of rRows.results ?? []) {
    const eid = Number(r.event_id);
    if (!rsvpMap.has(eid)) rsvpMap.set(eid, []);
    rsvpMap.get(eid).push({ accountId: r.account_id, status: r.status, name: r.name });
  }
  return list.map((ev) => {
    const rsvps = rsvpMap.get(Number(ev.id)) ?? [];
    const mineRow = rsvps.find((r) => r.accountId === viewerAccountId);
    return {
      id: ev.id,
      title: ev.title,
      description: ev.description ?? "",
      location: ev.location ?? "",
      startsAt: ev.starts_at,
      createdAt: ev.created_at,
      creatorName: ev.creator_name ?? "Member",
      mine: ev.account_id === viewerAccountId,
      myRsvp: mineRow ? mineRow.status : null,
      goingCount: rsvps.filter((r) => r.status === "going").length,
      maybeCount: rsvps.filter((r) => r.status === "maybe").length,
      rsvps,
    };
  });
}

async function createSpaceEvent(request, env, db, user, ctx) {
  if (!(await allowRate(db, `sp-ev:${user.accountId}`, 15, 60 * 60_000))) {
    return json({ error: "Too many events created. Wait a bit." }, 429);
  }
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const title = String(payload.title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const description = String(payload.description ?? "").trim().slice(0, 280);
  const location = String(payload.location ?? "").trim().slice(0, 120);
  const startsAt = Number(payload.startsAt ?? 0);
  const now = Date.now();
  if (title.length < 2) return json({ error: "Give the event a title (2+ characters)." }, 400);
  if (!Number.isFinite(startsAt) || startsAt < now - 3600_000 || startsAt > now + 365 * 86400_000) {
    return json({ error: "Choose a valid event start date/time." }, 400);
  }
  const inserted = await db
    .prepare(
      `INSERT INTO space_events (space_id, account_id, user_id, title, description, location, starts_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(user.spaceId, user.accountId, user.id, title, description, location, Math.round(startsAt), now)
    .first();
  const events = await listSpaceEvents(db, user.spaceId, user.accountId, now);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "event_schedule", { eventId: inserted.id }));
  return json({ event: events.find((e) => e.id === inserted.id) ?? null, events }, 201);
}

async function rsvpSpaceEvent(request, env, db, user, eventId, ctx) {
  const now = Date.now();
  const ev = await db
    .prepare("SELECT id, deleted_at FROM space_events WHERE id = ? AND space_id = ?")
    .bind(eventId, user.spaceId)
    .first();
  if (!ev || ev.deleted_at) return json({ error: "Event not found." }, 404);
  let payload = {};
  try { payload = await request.json(); } catch { payload = {}; }
  const status = String(payload.status ?? "going").toLowerCase();
  if (!["going", "maybe", "cant", "none"].includes(status)) return json({ error: "Invalid RSVP status." }, 400);
  if (status === "none") {
    await db.prepare("DELETE FROM space_event_rsvps WHERE event_id = ? AND account_id = ?").bind(eventId, user.accountId).run();
  } else {
    await db
      .prepare(
        `INSERT INTO space_event_rsvps (event_id, account_id, user_id, status, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(event_id, account_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      )
      .bind(eventId, user.accountId, user.id, status, now)
      .run();
  }
  const events = await listSpaceEvents(db, user.spaceId, user.accountId, now);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "event_schedule", { eventId }));
  return json({ events, event: events.find((e) => e.id === eventId) ?? null });
}

async function deleteSpaceEvent(env, db, user, eventId, ctx) {
  const ev = await db
    .prepare("SELECT id, account_id, deleted_at FROM space_events WHERE id = ? AND space_id = ?")
    .bind(eventId, user.spaceId)
    .first();
  if (!ev || ev.deleted_at) return json({ error: "Event not found." }, 404);
  if (ev.account_id !== user.accountId && !isModerator(user)) {
    return json({ error: "Only the event creator or a moderator can cancel this event." }, 403);
  }
  await db.batch([
    db.prepare("DELETE FROM space_event_rsvps WHERE event_id = ?").bind(eventId),
    db.prepare("UPDATE space_events SET deleted_at = ? WHERE id = ?").bind(Date.now(), eventId),
  ]);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "event_schedule", { eventId, deleted: true }));
  return json({ ok: true, id: eventId });
}

/* ------------------------------------------------------------------ routes */

async function handleApi(request, env, url, ctx) {
  const db = env.DB;
  if (!db) return json({ error: "Database binding is missing." }, 500);
  await ensureSchema(db);

  const path = url.pathname.replace(/^\/api/, "") || "/";
  // Android's HttpURLConnection cannot send PATCH, so native clients send POST
  // with this override header instead.
  const method = (request.headers.get("x-http-method-override") || request.method).toUpperCase();

  // Public: the browser needs these to talk to Supabase Auth directly.
  if (path === "/config" && method === "GET") {
    return json({
      configured: Boolean(supabaseBase(env) && supabaseKey(env)),
      supabaseUrl: supabaseBase(env),
      supabaseAnonKey: supabaseKey(env),
    });
  }

  // Public signup preflight. Supabase Auth creates the user; this endpoint is
  // the server-side policy gate the web client must pass first, and accountFor
  // below rejects disposable addresses even if someone calls Supabase directly.
  if (path === "/auth/email-check" && method === "POST") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const email = String(payload.email ?? "").trim().toLowerCase();
    const ipHash = (await sha256(`email-check:${clientIp(request)}`)).slice(0, 32);
    if (!(await allowRate(db, `email-check:${ipHash}`, 8, 10 * 60 * 1000))) {
      return json({ allowed: false, error: "Too many signup checks. Try again in a few minutes." }, 429);
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json({ allowed: false, error: "Enter a valid email address." });
    }
    if (isDisposableEmail(email)) {
      return json({
        allowed: false,
        code: "disposable_email",
        error: "Temporary or disposable email addresses can't create Cove accounts. Use a permanent inbox.",
      });
    }
    return json({ allowed: true });
  }

  if (path === "/guest/join" && method === "POST") return guestJoin(request, env, db);
  if (path === "/guest/heartbeat" && method === "POST") return guestHeartbeat(request, db);
  if (path === "/guest/logout" && method === "POST") return guestLogout(request, db);
  if (path === "/space/guest-access" && method === "GET") return getSpaceGuestAccess(request, env, db);
  if (path === "/space/guest-access" && method === "POST") return setSpaceGuestAccess(request, env, db);

  if (path === "/status" && method === "GET") {
    const key = normalizeSpaceKey(url.searchParams.get("space"));
    if (!key) return json({ space: null, member: null });

    // Space, member count and membership are independent reads; running them
    // together takes one round trip instead of three on every page open.
    const [space, count, member] = await Promise.all([
      db.prepare("SELECT * FROM spaces WHERE slug = ?").bind(key).first(),
      db
        .prepare(
          `SELECT COUNT(*) AS total FROM users u JOIN spaces s ON s.id = u.space_id
            WHERE s.slug = ? AND u.banned_at IS NULL AND u.left_at IS NULL`,
        )
        .bind(key)
        .first(),
      memberIn(request, env, db, key),
    ]);
    if (!space) return json({ error: "There's no space with that ID." }, 404);

    return json({
      space: { ...publicSpace(space), members: count?.total ?? 0 },
      member,
    });
  }

  // Files authenticate themselves (header or ?t=) so <img> and <video> work.
  const fileMatch = path.match(/^\/files\/(.+)$/);
  if (fileMatch && method === "GET") {
    const key = safeDecode(fileMatch[1]);
    if (key === null) return json({ error: "Invalid file path." }, 400);
    return serveFile(request, env, db, key);
  }

  // Profile pictures and space icons are public reads; writes are scoped by
  // account (uploadAvatar) or by space role (uploadSpaceIcon).
  if (path.startsWith("/avatars/") && method === "GET") {
    const key = safeDecode(path.slice("/avatars/".length));
    if (key === null) return json({ error: "Invalid file path." }, 400);
    return servePublicImage(env, key, AVATAR_KEY);
  }
  if (path.startsWith("/space-icons/") && method === "GET") {
    const raw = safeDecode(path.slice("/space-icons/".length));
    if (raw === null) return json({ error: "Invalid file path." }, 400);
    const key = raw.startsWith("space-icons/") ? raw : `space-icons/${raw}`;
    return servePublicImage(env, key, SPACE_ICON_KEY);
  }
  if (path.startsWith("/banners/") && method === "GET") {
    const key = safeDecode(path.slice("/banners/".length));
    if (key === null) return json({ error: "Invalid file path." }, 400);
    return servePublicImage(env, key, BANNER_KEY);
  }
  const dmFileMatch = path.match(/^\/dm-files\/(.+)$/);
  if (dmFileMatch && method === "GET") {
    const fileAccount = await accountFor(request, env, db, url.searchParams.get("t"));
    if (!fileAccount) return json({ error: "Not found." }, 404);
    if (fileAccount.suspendedAt) {
      return json(
        { code: "account_suspended", error: fileAccount.suspendedReason || "This account is suspended." },
        403,
      );
    }
    const key = safeDecode(dmFileMatch[1]);
    if (key === null) return json({ error: "Invalid file path." }, 400);
    return serveDmFile(request, env, db, fileAccount, key);
  }

  const account = await accountFor(request, env, db);
  if (!account) {
    const guest = await guestFor(request, db, url.searchParams.get("space"));
    const guestAllowed =
      path === "/feed" ||
      path === "/events" ||
      path === "/messages" ||
      path === "/reactions" ||
      path === "/typing" ||
      path === "/search" ||
      path === "/presence" ||
      path === "/gif-config";
    if (!guest || !guestAllowed) {
      return json({ error: "Sign in first." }, 401);
    }
    if (path === "/feed" && method === "GET") return feed(db, url, guest);
    if (path === "/events" && method === "GET") return streamEvents(request, env, db, guest, url);
    if (path === "/messages" && method === "POST") return postMessage(request, db, guest, env, ctx);
    if (path === "/reactions" && method === "POST") return toggleReaction(request, db, guest, env, ctx);
    if (path === "/typing" && method === "POST") return setTypingState(request, db, guest, env, ctx);
    if (path === "/search" && method === "GET") return searchMessages(request, db, guest, url);
    if (path === "/presence" && method === "POST") return heartbeatPresence(request, db, guest);
    if (path === "/gif-config" && method === "GET") return gifConfig(env, db, guest, url);
    return json({ error: "Sign in first." }, 401);
  }

  if (account.suspendedAt) {
    return json(
      { code: "account_suspended", error: account.suspendedReason || "This account is suspended." },
      403,
    );
  }

  if (path === "/scheduled-messages" && method === "GET") return listScheduledMessages(db, account);
  if (path === "/scheduled-messages" && method === "POST") return createScheduledMessage(request, db, account);
  const schedMatch = path.match(/^\/scheduled-messages\/(\d+)$/);
  if (schedMatch && method === "PATCH") return updateScheduledMessage(request, db, account, Number(schedMatch[1]));
  if (schedMatch && method === "DELETE") return cancelScheduledMessage(db, account, Number(schedMatch[1]));

  if (path === "/admin/abuse" && method === "GET") {
    if (!isCoveAdmin(env, account.email)) return json({ error: "Not authorized." }, 403);
    const rows = await db
      .prepare("SELECT id, email, username, display_name, created_at, suspended_at FROM accounts ORDER BY created_at DESC LIMIT 500")
      .all();
    const accounts = (rows.results ?? [])
      .filter((row) => isDisposableEmail(row.email) || row.suspended_at)
      .map((row) => ({
        id: row.id,
        email: row.email,
        username: row.username,
        displayName: row.display_name,
        createdAt: row.created_at,
        suspendedAt: row.suspended_at,
        disposable: isDisposableEmail(row.email),
        prePolicy: Number(row.created_at || 0) < DISPOSABLE_POLICY_START,
      }));
    return json({ accounts });
  }
  const adminSuspendMatch = path.match(/^\/admin\/accounts\/([0-9a-f-]{20,64})\/suspend$/i);
  if (adminSuspendMatch && method === "POST") {
    if (!isCoveAdmin(env, account.email)) return json({ error: "Not authorized." }, 403);
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const target = await db
      .prepare("SELECT id FROM accounts WHERE id = ?")
      .bind(adminSuspendMatch[1])
      .first();
    if (!target) return json({ error: "Account not found." }, 404);
    const suspended = payload.suspended !== false;
    await db
      .prepare("UPDATE accounts SET suspended_at = ?, suspended_reason = ? WHERE id = ?")
      .bind(
        suspended ? Date.now() : null,
        suspended ? String(payload.reason ?? "Suspended by an administrator.").slice(0, 200) : null,
        target.id,
      )
      .run();
    invalidateAccountCacheFor(target.id);
    return json({ ok: true, accountId: target.id, suspended });
  }

  if (isDisposableEmail(account.email) && Number(account.createdAt || 0) >= DISPOSABLE_POLICY_START) {
    return json(
      {
        code: "disposable_email",
        error: "Cove doesn't allow accounts from temporary email providers.",
      },
      403,
    );
  }

  // ---- device presence ----
  if (path === "/presence" && method === "POST") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const device = presenceDeviceId(request, payload);
    if (!device) return json({ error: "Missing device id." }, 400);
    await touchPresence(db, account.id, device, request.headers.get("x-cove-platform"));
    return json({ ok: true, online: true, lastSeenAt: Date.now() });
  }
  if (path === "/presence" && method === "GET") {
    // Own device rows only: makes support questions about presence answerable
    // without exposing anyone else's devices.
    const rows = await db
      .prepare("SELECT device_id, last_seen_at, platform FROM presence WHERE account_id = ? ORDER BY last_seen_at DESC")
      .bind(account.id)
      .all();
    const summary = await db
      .prepare("SELECT status, last_seen_at FROM accounts WHERE id = ?")
      .bind(account.id)
      .first();
    return json({ devices: rows.results ?? [], account: summary ?? null, now: Date.now() });
  }
  if (path === "/presence/offline" && method === "POST") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const device = presenceDeviceId(request, payload);
    const now = Date.now();
    const [, remaining] = await db.batch([
      device
        ? db.prepare("DELETE FROM presence WHERE account_id = ? AND device_id = ?").bind(account.id, device)
        : db.prepare("SELECT 1 WHERE 0"),
      db
        .prepare("SELECT COUNT(*) AS total, COALESCE(MAX(last_seen_at), 0) AS newest FROM presence WHERE account_id = ? AND last_seen_at > ?")
        .bind(account.id, now - PRESENCE_TTL_MS),
    ]);
    const row = (remaining.results ?? [])[0] ?? {};
    const live = Number(row.total ?? 0) > 0;
    // Another signed-in device keeps the account online (until its own
    // heartbeat deadline); the last one to leave is offline immediately.
    await db
      .prepare("UPDATE accounts SET last_seen_at = ?, status = ?, presence_until = ? WHERE id = ?")
      .bind(now, live ? "online" : "offline", live ? Number(row.newest ?? now) + PRESENCE_TTL_MS : 0, account.id)
      .run();
    return json({ ok: true, online: live, lastSeenAt: now });
  }

  if (path === "/realtime/topic" && method === "GET") {
    const topic = await realtimeTopic(db, account.id);
    return json({
      topic: `realtime:${topic}`,
      url: supabaseBase(env),
      key: supabaseKey(env),
    });
  }

  // ---- account profile / username ----
  if (path === "/me/profile" && method === "GET") {
    // Presence is a heartbeat now; opening a profile must not permanently
    // mark the account online.
    const profile = await getAccountProfile(db, account.id);
    return json({ profile });
  }
  if (path === "/me/profile" && method === "PATCH") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    if (payload.username !== undefined) {
      const u = cleanUsername(payload.username);
      if (!validUsername(u)) return json({ error: "Username must be 3-20 chars: letters, numbers, underscores." }, 400);
      if (!(await usernameAvailable(db, u, account.id))) return json({ error: "That username is taken." }, 409);
      // only allow setting if not set, or allow change? Policy: allow change if available.
      await updateAccountProfile(db, account.id, { username: u });
    }
    const patch = {};
    if (payload.displayName !== undefined) patch.displayName = String(payload.displayName).trim().slice(0, 40);
    if (payload.bio !== undefined) patch.bio = String(payload.bio).trim().slice(0, 280);
    if (payload.pronouns !== undefined) patch.pronouns = String(payload.pronouns).trim().slice(0, 40);
    if (payload.location !== undefined) patch.location = String(payload.location).trim().slice(0, 80);
    if (payload.interests !== undefined) patch.interests = String(payload.interests).trim().slice(0, 240);
    if (payload.website !== undefined) {
      const site = String(payload.website).trim().slice(0, 200);
      if (site && !/^https?:\/\//i.test(site)) return json({ error: "Website links must start with http:// or https://." }, 400);
      patch.website = site;
    }
    if (payload.dateOfBirth !== undefined) {
      const dob = String(payload.dateOfBirth).trim();
      if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(`${dob}T00:00:00Z`)) || Date.parse(`${dob}T00:00:00Z`) > Date.now())) {
        return json({ error: "Use a valid date of birth in YYYY-MM-DD format." }, 400);
      }
      patch.dateOfBirth = dob;
    }
    if (payload.dobExact !== undefined) patch.dobExact = Boolean(payload.dobExact);
    for (const field of ["showBio", "showPronouns", "showLocation", "showInterests", "showWebsite", "showDob", "showMutualSpaces"]) {
      if (payload[field] !== undefined) {
        if (!VISIBILITIES.has(payload[field])) return json({ error: "Choose a valid profile visibility." }, 400);
        patch[field] = payload[field];
      }
    }
    if (payload.status !== undefined) patch.status = payload.status === "online" ? "online" : "offline";
    if (payload.privacyFriendRequests !== undefined) {
      if (!FRIEND_REQUEST_PRIVACY.has(payload.privacyFriendRequests)) {
        return json({ error: "Choose a valid friend request privacy setting." }, 400);
      }
      patch.privacyFriendRequests = payload.privacyFriendRequests;
    }
    if (payload.privacyMessages !== undefined) {
      if (!MESSAGE_PRIVACY.has(payload.privacyMessages)) return json({ error: "Choose a valid message privacy setting." }, 400);
      patch.privacyMessages = payload.privacyMessages;
    }
    if (payload.onlineVisibility !== undefined) {
      if (!ONLINE_VISIBILITIES.has(payload.onlineVisibility)) {
        return json({ error: "Choose a valid online visibility setting." }, 400);
      }
      patch.onlineVisibility = payload.onlineVisibility;
    }
    if (payload.theme !== undefined) {
      if (!PROFILE_THEMES.has(payload.theme)) return json({ error: "Choose a valid theme." }, 400);
      patch.theme = payload.theme;
    }
    if (payload.accent !== undefined) {
      if (!PROFILE_ACCENTS.has(payload.accent)) return json({ error: "Choose a valid accent style." }, 400);
      patch.accent = payload.accent;
    }
    if (payload.layout !== undefined) {
      if (!PROFILE_LAYOUTS.has(payload.layout)) return json({ error: "Choose a valid layout." }, 400);
      patch.layout = payload.layout;
    }
    if (payload.dndEnabled !== undefined) patch.dndEnabled = Boolean(payload.dndEnabled);
    if (payload.dndStart !== undefined) {
      const t = String(payload.dndStart).trim();
      if (!TIME_HHMM.test(t)) return json({ error: "Use HH:MM format for quiet hours start." }, 400);
      patch.dndStart = t;
    }
    if (payload.dndEnd !== undefined) {
      const t = String(payload.dndEnd).trim();
      if (!TIME_HHMM.test(t)) return json({ error: "Use HH:MM format for quiet hours end." }, 400);
      patch.dndEnd = t;
    }
    if (payload.sound !== undefined) patch.sound = payload.sound;
    if (payload.notif !== undefined) patch.notif = payload.notif;
    await updateAccountProfile(db, account.id, patch);
    return json({ profile: await getAccountProfile(db, account.id) });
  }
  if (path === "/me/avatar" && method === "POST") return uploadAvatar(request, env, db, account);
  if (path === "/me/avatar" && method === "DELETE") return removeAvatar(env, db, account);
  if (path === "/me/banner" && method === "POST") return uploadBanner(request, env, db, account);
  if (path === "/me/banner" && method === "DELETE") return removeBanner(env, db, account);
  if (path === "/me/dm-files" && method === "POST") return uploadDmFile(request, env, db, account);
  if (path === "/dm-gifs" && method === "GET") {
    if (!(await allowRate(db, `gif-search:${account.id}`, 40, 60_000))) {
      return json({ error: "Too many GIF searches. Wait a moment." }, 429);
    }
    return searchDmGifs(env, url);
  }

  const spaceIconMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/icon$/);
  if (spaceIconMatch && method === "POST") {
    return uploadSpaceIcon(request, env, db, account, spaceIconMatch[1], ctx);
  }
  if (spaceIconMatch && method === "DELETE") {
    return removeSpaceIcon(env, db, account, spaceIconMatch[1], ctx);
  }

  if (path === "/username/check" && method === "GET") {
    const q = cleanUsername(url.searchParams.get("q"));
    return json({ username: q, available: validUsername(q) && (await usernameAvailable(db, q, account.id)) });
  }
  if (path === "/users/search" && method === "GET") {
    if (!(await allowRate(db, `user-search:${account.id}`, 60, 60_000))) {
      return json({ error: "Too many searches. Wait a moment." }, 429);
    }
    const q = url.searchParams.get("q") ?? "";
    return json({ users: await searchUsers(db, q, account.id) });
  }
  const profileMatch = path.match(/^\/users\/([0-9a-f-]{20,64})\/profile$/i);
  if (profileMatch && method === "GET") {
    const profile = await publicAccountProfile(db, account.id, profileMatch[1]);
    if (!profile) return json({ error: "Profile not found." }, 404);
    return json({ profile });
  }

  // ---- friends ----
  if (path === "/friends" && method === "GET") {
    // Four independent reads; running them together makes the page wait for
    // one D1 round trip instead of four sequential ones.
    const [friends, pending, sent, blocked] = await Promise.all([
      friendsList(db, account.id),
      pendingRequests(db, account.id),
      sentRequests(db, account.id),
      blockedList(db, account.id),
    ]);
    return json({ friends, pending, sent, blocked });
  }
  if (path === "/friends/request" && method === "POST") {
    if (!(await allowRate(db, `friend-request:${account.id}`, 20, 60 * 60 * 1000))) {
      return json({ error: "Too many friend requests. Try again later." }, 429);
    }
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    let targetId = payload.accountId;
    if (!targetId && payload.username) {
      const u = await findAccountByUsername(db, cleanUsername(payload.username));
      targetId = u?.id;
    }
    if (!targetId) return json({ error: "User not found." }, 404);
    if (targetId === account.id) return json({ error: "You can't add yourself." }, 400);
    if (await isBlockedEither(db, account.id, targetId)) return json({ error: "This user can't be added." }, 403);
    if (await areFriends(db, account.id, targetId)) return json({ error: "You're already friends." }, 409);
    // check privacy
    const target = await getAccountProfile(db, targetId);
    if (target?.privacyFriendRequests === "nobody") return json({ error: "This user isn't accepting requests." }, 403);
    if (target?.privacyFriendRequests === "friends") return json({ error: "This user only accepts requests from friends." }, 403);
    // existing pending?
    const existing = await db.prepare("SELECT id, status FROM friend_requests WHERE from_account = ? AND to_account = ?").bind(account.id, targetId).first();
    if (existing && existing.status === "pending") return json({ error: "Request already sent." }, 409);
    const reverse = await db.prepare("SELECT id, status FROM friend_requests WHERE from_account = ? AND to_account = ?").bind(targetId, account.id).first();
    if (reverse && reverse.status === "pending") {
      // auto-accept
      const now = Date.now();
      await db.prepare("UPDATE friend_requests SET status='accepted', updated_at=? WHERE id=?").bind(now, reverse.id).run();
      const lo = account.id < targetId ? account.id : targetId;
      const hi = account.id < targetId ? targetId : account.id;
      await db.prepare("INSERT OR IGNORE INTO friendships (a,b,created_at) VALUES (?,?,?)").bind(lo, hi, now).run();
      return json({ ok: true, autoAccepted: true });
    }
    const now = Date.now();
    try {
      await db.prepare("INSERT INTO friend_requests (from_account, to_account, status, created_at, updated_at) VALUES (?,?,?,?,?)").bind(account.id, targetId, "pending", now, now).run();
    } catch {
      return json({ error: "Request already exists." }, 409);
    }
    return json({ ok: true });
  }
  const friendAcceptMatch = path.match(/^\/friends\/requests\/(\d+)\/accept$/);
  if (friendAcceptMatch && method === "POST") {
    const rid = Number(friendAcceptMatch[1]);
    const row = await db.prepare("SELECT * FROM friend_requests WHERE id = ?").bind(rid).first();
    if (!row || row.to_account !== account.id || row.status !== "pending") return json({ error: "Request not found." }, 404);
    if (await isBlockedEither(db, row.from_account, row.to_account)) return json({ error: "Blocked." }, 403);
    const now = Date.now();
    await db.prepare("UPDATE friend_requests SET status='accepted', updated_at=? WHERE id=?").bind(now, rid).run();
    const lo = row.from_account < row.to_account ? row.from_account : row.to_account;
    const hi = row.from_account < row.to_account ? row.to_account : row.from_account;
    await db.prepare("INSERT OR IGNORE INTO friendships (a,b,created_at) VALUES (?,?,?)").bind(lo, hi, now).run();
    return json({ ok: true });
  }
  const friendRejectMatch = path.match(/^\/friends\/requests\/(\d+)\/reject$/);
  if (friendRejectMatch && method === "POST") {
    const rid = Number(friendRejectMatch[1]);
    const row = await db.prepare("SELECT * FROM friend_requests WHERE id = ?").bind(rid).first();
    if (!row || row.to_account !== account.id || row.status !== "pending") return json({ error: "Request not found." }, 404);
    await db.prepare("UPDATE friend_requests SET status='rejected', updated_at=? WHERE id=?").bind(Date.now(), rid).run();
    return json({ ok: true });
  }
  const friendCancelMatch = path.match(/^\/friends\/requests\/(\d+)\/cancel$/);
  if (friendCancelMatch && method === "POST") {
    const rid = Number(friendCancelMatch[1]);
    const row = await db.prepare("SELECT * FROM friend_requests WHERE id = ?").bind(rid).first();
    if (!row || row.from_account !== account.id || row.status !== "pending") return json({ error: "Request not found." }, 404);
    await db.prepare("UPDATE friend_requests SET status='cancelled', updated_at=? WHERE id=?").bind(Date.now(), rid).run();
    return json({ ok: true });
  }
  const friendRemoveMatch = path.match(/^\/friends\/(.+)$/);
  if (friendRemoveMatch && method === "DELETE") {
    const other = safeDecode(friendRemoveMatch[1]);
    if (other === null) return json({ error: "Invalid user." }, 400);
    const lo = account.id < other ? account.id : other;
    const hi = account.id < other ? other : account.id;
    await db.prepare("DELETE FROM friendships WHERE a = ? AND b = ?").bind(lo, hi).run();
    return json({ ok: true });
  }
  // ---- blocks ----
  if (path === "/blocks" && method === "POST") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const targetId = payload.accountId;
    if (!targetId || targetId === account.id) return json({ error: "Invalid user." }, 400);
    const now = Date.now();
    await db.prepare("INSERT OR IGNORE INTO blocks (blocker, blocked, created_at) VALUES (?,?,?)").bind(account.id, targetId, now).run();
    // remove friendship
    const lo = account.id < targetId ? account.id : targetId;
    const hi = account.id < targetId ? targetId : account.id;
    await db.prepare("DELETE FROM friendships WHERE a = ? AND b = ?").bind(lo, hi).run();
    return json({ ok: true });
  }
  const blockRemoveMatch = path.match(/^\/blocks\/(.+)$/);
  if (blockRemoveMatch && method === "DELETE") {
    const other = safeDecode(blockRemoveMatch[1]);
    if (other === null) return json({ error: "Invalid user." }, 400);
    await db.prepare("DELETE FROM blocks WHERE blocker = ? AND blocked = ?").bind(account.id, other).run();
    return json({ ok: true });
  }

  // ---- direct messages ----
  if (path === "/dms" && method === "GET") {
    const [conversations, requests] = await Promise.all([
      dmConversations(db, account.id),
      dmRequestsFor(db, account.id),
    ]);
    return json({ conversations, requests });
  }
  if (path === "/dms" && method === "POST") {
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const other = payload.accountId;
    if (!other || other === account.id) return json({ error: "Invalid user." }, 400);
    if (await isBlockedEither(db, account.id, other)) return json({ error: "Can't message this user." }, 403);
    const target = await getAccountProfile(db, other);
    if (!target) return json({ error: "User not found." }, 404);
    const lo = account.id < other ? account.id : other;
    const hi = account.id < other ? other : account.id;
    const existingPair = await db
      .prepare("SELECT conversation_id FROM dm_pairs WHERE a = ? AND b = ? LIMIT 1")
      .bind(lo, hi)
      .first();
    if (existingPair) {
      return json({
        conversationId: existingPair.conversation_id,
        other: {
          id: target.id,
          username: target.username,
          displayName: target.displayName,
          avatarUrl: target.avatarUrl,
          status: target.status,
        },
      });
    }
    const friend = await areFriends(db, account.id, other);
    if (!friend && target.privacyMessages === "friends") {
      return json({ error: "This user only accepts messages from friends." }, 403);
    }
    if (!friend && target.privacyMessages === "requests") {
      const reverse = await db
        .prepare("SELECT id FROM dm_requests WHERE from_account = ? AND to_account = ? AND status = 'pending' LIMIT 1")
        .bind(other, account.id)
        .first();
      if (reverse) {
        await db.prepare("UPDATE dm_requests SET status = 'accepted', updated_at = ? WHERE id = ?").bind(Date.now(), reverse.id).run();
      } else {
        const existing = await db
          .prepare("SELECT id FROM dm_requests WHERE from_account = ? AND to_account = ? AND status = 'pending' LIMIT 1")
          .bind(account.id, other)
          .first();
        if (existing) return json({ requested: true, requestId: existing.id });
        const now = Date.now();
        try {
          const created = await db
            .prepare("INSERT INTO dm_requests (from_account, to_account, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)")
            .bind(account.id, other, now, now)
            .run();
          return json({ requested: true, requestId: created.meta.last_row_id }, 202);
        } catch {
          return json({ requested: true });
        }
      }
    }
    const convId = await findOrCreateDm(db, account.id, other);
    return json({
      conversationId: convId,
      other: {
        id: target.id,
        username: target.username,
        displayName: target.displayName,
        avatarUrl: target.avatarUrl,
        status: target.status,
      },
    });
  }
  const dmRequestMatch = path.match(/^\/dms\/requests\/(\d+)\/(accept|decline)$/);
  if (dmRequestMatch && method === "POST") {
    const rid = Number(dmRequestMatch[1]);
    const row = await db.prepare("SELECT * FROM dm_requests WHERE id = ?").bind(rid).first();
    if (!row || row.to_account !== account.id || row.status !== "pending") {
      return json({ error: "Message request not found." }, 404);
    }
    if (dmRequestMatch[2] === "accept") {
      if (await isBlockedEither(db, row.from_account, row.to_account)) {
        return json({ error: "Blocked." }, 403);
      }
      const convId = await findOrCreateDm(db, row.from_account, row.to_account);
      await db.prepare("UPDATE dm_requests SET status = 'accepted', updated_at = ? WHERE id = ?").bind(Date.now(), rid).run();
      return json({ ok: true, conversationId: convId });
    }
    await db.prepare("UPDATE dm_requests SET status = 'declined', updated_at = ? WHERE id = ?").bind(Date.now(), rid).run();
    return json({ ok: true });
  }
  if (path === "/dms/events" && method === "GET") {
    return streamDmEvents(request, env, db, account, url);
  }
  const dmMsgMatch = path.match(/^\/dms\/(\d+)\/messages$/);
  if (dmMsgMatch && method === "GET") {
    const convId = Number(dmMsgMatch[1]);
    const part = await db.prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ?").bind(convId, account.id).first();
    if (!part) return json({ error: "Not a participant." }, 403);
    const after = Number(url.searchParams.get("after") ?? 0) || 0;
    const before = Number(url.searchParams.get("before") ?? 0) || 0;
    const around = Number(url.searchParams.get("around") ?? 0) || 0;
    const page = await dmMessagesFor(db, convId, after, account.id, before, around);
    return json({
      messages: page.messages,
      ...(after ? {} : { hasMore: page.hasMore, ...(around ? { hasNewer: page.hasNewer } : {}) }),
      now: Date.now(),
    });
  }
  if (dmMsgMatch && method === "POST") {
    const dmStartedAt = performance.now();
    const convId = Number(dmMsgMatch[1]);
    if (!(await allowRate(db, `dm-msg:${account.id}`, 30, 10_000))) {
      return json({ error: "You're sending messages too quickly. Wait a moment." }, 429);
    }
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
    const media = sanitizeMedia(payload.media, { dmAccountId: account.id });
    if (!body && !media.length) return json({ error: "Message is empty." }, 400);
    const clientId = payload.clientId ? String(payload.clientId).slice(0, 80) : null;
    let replyTo = Number(payload.replyTo ?? 0) || null;
    if (replyTo) {
      const parent = await db
        .prepare("SELECT id FROM dm_messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL")
        .bind(replyTo, convId)
        .first();
      if (!parent) replyTo = null;
    }
    // One query checks membership and finds an idempotent retry; the hot path
    // then needs only one batched D1 round trip to insert and bump the thread.
    const part = await db
      .prepare(
        `SELECT p.account_id, a.username, a.display_name, a.avatar_url,
                EXISTS(
                  SELECT 1 FROM dm_participants op
                    JOIN blocks b ON (b.blocker = p.account_id AND b.blocked = op.account_id)
                                  OR (b.blocker = op.account_id AND b.blocked = p.account_id)
                   WHERE op.conversation_id = p.conversation_id AND op.account_id != p.account_id
                ) AS has_block,
                m.id AS existing_id, m.body AS existing_body, m.media AS existing_media,
                m.client_id AS existing_client_id, m.created_at AS existing_created_at,
                m.edited_at AS existing_edited_at, m.reply_to AS existing_reply_to
           FROM dm_participants p
           LEFT JOIN accounts a ON a.id = p.account_id
           LEFT JOIN dm_messages m ON m.conversation_id = p.conversation_id
                AND m.sender_account = p.account_id AND m.client_id = ? AND m.deleted_at IS NULL
          WHERE p.conversation_id = ? AND p.account_id = ? LIMIT 1`,
      )
      .bind(clientId, convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    if (part.has_block) return json({ error: "You can't message a blocked user." }, 403);
    if (part.existing_id) {
      return json({
        message: dmMessagePublic({
          id: part.existing_id,
          conversation_id: convId,
          sender_account: account.id,
          username: part.username,
          display_name: part.display_name,
          avatar_url: part.avatar_url,
          body: part.existing_body,
          media: part.existing_media,
          client_id: part.existing_client_id,
          created_at: part.existing_created_at,
          edited_at: part.existing_edited_at,
          reply_to: part.existing_reply_to,
        }, account.id),
        duplicate: true,
      });
    }
    const now = Date.now();
    const mediaJson = media.length ? JSON.stringify(media) : null;
    // One batch keeps the message and conversation timestamp consistent and
    // avoids a second network round trip. The message is built from the row we
    // just wrote, so no follow-up SELECT is needed on the hot send path.
    const [insertResult] = await db.batch([
      db
        .prepare("INSERT INTO dm_messages (conversation_id, sender_account, body, media, client_id, reply_to, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(convId, account.id, body, mediaJson, clientId, replyTo, now),
      db.prepare("UPDATE dm_conversations SET last_message_at = ? WHERE id = ?").bind(now, convId),
    ]);
    const stored = {
      id: insertResult.meta.last_row_id,
      conversation_id: convId,
      sender_account: account.id,
      username: part.username,
      display_name: part.display_name,
      avatar_url: part.avatar_url,
      body,
      media: mediaJson,
      client_id: clientId,
      created_at: now,
      edited_at: null,
      reply_to: replyTo,
    };
    const message = dmMessagePublic(stored, account.id);
    await clearTypingFor(db, "dm", String(convId), account.id);
    const serverMs = Math.round((performance.now() - dmStartedAt) * 10) / 10;
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ?")
        .bind(convId)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((row) => row.account_id),
        { kind: "dm", conversationId: convId, message },
      );
    })());
    return json({ message, serverMs }, 201, { "Server-Timing": `dm;dur=${serverMs}` });
  }
  const dmReactionMatch = path.match(/^\/dms\/(\d+)\/messages\/(\d+)\/reactions$/);
  if (dmReactionMatch && method === "GET") {
    const convId = Number(dmReactionMatch[1]);
    const messageId = Number(dmReactionMatch[2]);
    const emoji = String(url.searchParams.get("emoji") ?? "").replace(/[\s\u0000-\u001f]/g, "").slice(0, 16);
    if (!emoji) return json({ error: "Pick a reaction." }, 400);
    const part = await db
      .prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ?")
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    const message = await db
      .prepare("SELECT id FROM dm_messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL")
      .bind(messageId, convId)
      .first();
    if (!message) return json({ error: "Message not found." }, 404);
    const rows = await db
      .prepare(
        `SELECT a.id, a.username, a.display_name, a.avatar_url
           FROM dm_reactions r JOIN accounts a ON a.id = r.account_id
          WHERE r.message_id = ? AND r.emoji = ?
          ORDER BY r.created_at ASC`,
      )
      .bind(messageId, emoji)
      .all();
    const reactors = (rows.results ?? []).map((row) => ({
      id: row.id,
      username: row.username ?? null,
      displayName: safeDisplayName(row),
      avatarUrl: avatarUrlFor(row.avatar_url),
    }));
    return json({ emoji, count: reactors.length, users: reactors });
  }
  if (dmReactionMatch && (method === "POST" || method === "PATCH")) {
    const convId = Number(dmReactionMatch[1]);
    const messageId = Number(dmReactionMatch[2]);
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const emoji = codepointSlice(String(payload.emoji ?? "").replace(/[\s\u0000-\u001f]/g, ""), 16);
    if (!emoji) return json({ error: "Pick a reaction." }, 400);
    const part = await db
      .prepare(
        `SELECT p.account_id,
                EXISTS(
                  SELECT 1 FROM dm_participants op
                    JOIN blocks b ON (b.blocker = p.account_id AND b.blocked = op.account_id)
                                  OR (b.blocker = op.account_id AND b.blocked = p.account_id)
                   WHERE op.conversation_id = p.conversation_id AND op.account_id != p.account_id
                ) AS has_block
           FROM dm_participants p
          WHERE p.conversation_id = ? AND p.account_id = ?`,
      )
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    if (part.has_block) return json({ error: "Blocked." }, 403);
    const message = await db
      .prepare("SELECT id FROM dm_messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL")
      .bind(messageId, convId)
      .first();
    if (!message) return json({ error: "Message not found." }, 404);
    await db
      .prepare("INSERT OR IGNORE INTO dm_reactions (message_id, account_id, emoji, created_at) VALUES (?,?,?,?)")
      .bind(messageId, account.id, emoji, Date.now())
      .run();
    const reactions = (await dmReactionMap(db, [messageId], account.id)).get(messageId) || [];
    await logDmEvent(db, convId, "dm_reaction", messageId, account.id, { reactions });
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ?")
        .bind(convId)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((row) => row.account_id),
        { kind: "dm_reaction", conversationId: convId, messageId, reactions },
      );
    })());
    return json({ reactions });
  }
  if (dmReactionMatch && method === "DELETE") {
    const convId = Number(dmReactionMatch[1]);
    const messageId = Number(dmReactionMatch[2]);
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const emoji = codepointSlice(String(payload.emoji ?? "").replace(/[\s\u0000-\u001f]/g, ""), 16);
    if (!emoji) return json({ error: "Pick a reaction." }, 400);
    const part = await db
      .prepare(
        `SELECT p.account_id,
                EXISTS(
                  SELECT 1 FROM dm_participants op
                    JOIN blocks b ON (b.blocker = p.account_id AND b.blocked = op.account_id)
                                  OR (b.blocker = op.account_id AND b.blocked = p.account_id)
                   WHERE op.conversation_id = p.conversation_id AND op.account_id != p.account_id
                ) AS has_block
           FROM dm_participants p
          WHERE p.conversation_id = ? AND p.account_id = ?`,
      )
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    if (part.has_block) return json({ error: "Blocked." }, 403);
    const message = await db
      .prepare("SELECT id FROM dm_messages WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL")
      .bind(messageId, convId)
      .first();
    if (!message) return json({ error: "Message not found." }, 404);
    await db
      .prepare("DELETE FROM dm_reactions WHERE message_id = ? AND account_id = ? AND emoji = ?")
      .bind(messageId, account.id, emoji)
      .run();
    const reactions = (await dmReactionMap(db, [messageId], account.id)).get(messageId) || [];
    await logDmEvent(db, convId, "dm_reaction", messageId, account.id, { reactions });
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ?")
        .bind(convId)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((row) => row.account_id),
        { kind: "dm_reaction", conversationId: convId, messageId, reactions },
      );
    })());
    return json({ reactions });
  }
  const dmMsgItemMatch = path.match(/^\/dms\/(\d+)\/messages\/(\d+)$/);
  if (dmMsgItemMatch && method === "PATCH") {
    const convId = Number(dmMsgItemMatch[1]);
    const messageId = Number(dmMsgItemMatch[2]);
    if (!(await allowRate(db, `dm-edit:${account.id}`, 30, 10_000))) {
      return json({ error: "Too many edits. Wait a moment." }, 429);
    }
    const part = await db
      .prepare(
        `SELECT p.account_id,
                EXISTS(
                  SELECT 1 FROM dm_participants op
                    JOIN blocks b ON (b.blocker = p.account_id AND b.blocked = op.account_id)
                                  OR (b.blocker = op.account_id AND b.blocked = p.account_id)
                   WHERE op.conversation_id = p.conversation_id AND op.account_id != p.account_id
                ) AS has_block
           FROM dm_participants p
          WHERE p.conversation_id = ? AND p.account_id = ? LIMIT 1`,
      )
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    if (part.has_block) return json({ error: "You can't edit messages in a blocked conversation." }, 403);
    const existing = await db
      .prepare("SELECT id, sender_account, body, media, deleted_at FROM dm_messages WHERE id = ? AND conversation_id = ?")
      .bind(messageId, convId)
      .first();
    if (!existing || existing.deleted_at) return json({ error: "Message not found." }, 404);
    if (existing.sender_account !== account.id) {
      return json({ error: "You can only edit your own messages." }, 403);
    }
    let payload;
    try { payload = await request.json(); } catch { return json({ error: "Send a JSON body." }, 400); }
    const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
    if (!body && !parseMedia(existing.media).length) {
      return json({ error: "Message is empty." }, 400);
    }
    const now = Date.now();
    await db
      .prepare("UPDATE dm_messages SET body = ?, edited_at = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(body, now, messageId)
      .run();
    const [row, reactions] = await Promise.all([
      db.prepare(`${DM_MESSAGE_SELECT} WHERE m.id = ?`).bind(messageId).first(),
      dmReactionMap(db, [messageId], account.id),
    ]);
    const message = dmMessagePublic({ ...row, reactions: reactions.get(messageId) || [] }, account.id);
    await logDmEvent(db, convId, "dm_edit", messageId, account.id, { body, editedAt: now });
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ?")
        .bind(convId)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((r) => r.account_id),
        { kind: "dm_edit", conversationId: convId, messageId, body, editedAt: now },
      );
    })());
    return json({ message });
  }
  if (dmMsgItemMatch && method === "DELETE") {
    const convId = Number(dmMsgItemMatch[1]);
    const messageId = Number(dmMsgItemMatch[2]);
    if (!(await allowRate(db, `dm-del:${account.id}`, 30, 10_000))) {
      return json({ error: "Too many deletes. Wait a moment." }, 429);
    }
    let payload = {};
    try { payload = await request.json(); } catch { payload = {}; }
    const scope = payload.scope === "me" ? "me" : "all";
    const part = await db
      .prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ?")
      .bind(convId, account.id)
      .first();
    if (!part) return json({ error: "Not a participant." }, 403);
    const message = await db
      .prepare("SELECT id, sender_account, media, deleted_at FROM dm_messages WHERE id = ? AND conversation_id = ?")
      .bind(messageId, convId)
      .first();
    if (!message) return json({ error: "Message not found." }, 404);
    if (scope === "me") {
      await db
        .prepare("INSERT OR REPLACE INTO dm_message_hidden (message_id, account_id, hidden_at) VALUES (?,?,?)")
        .bind(messageId, account.id, Date.now())
        .run();
      return json({ ok: true, scope: "me", messageId });
    }
    if (message.sender_account !== account.id) {
      return json({ error: "You can only delete your own messages for everyone." }, 403);
    }
    if (env.FILES) {
      for (const item of parseMedia(message.media)) {
        if (item.key && DM_FILE_KEY.test(item.key) && item.key.startsWith(`dm/${account.id}/`)) {
          await env.FILES.delete(item.key).catch(() => undefined);
        }
      }
    }
    await db.batch([
      db.prepare("UPDATE dm_messages SET deleted_at = ?, body = '', media = NULL WHERE id = ? AND deleted_at IS NULL").bind(Date.now(), messageId),
      db.prepare("DELETE FROM dm_reactions WHERE message_id = ?").bind(messageId),
    ]);
    await logDmEvent(db, convId, "dm_delete", messageId, account.id, { scope: "all" });
    afterResponse(ctx, (async () => {
      const rows = await db
        .prepare("SELECT account_id FROM dm_participants WHERE conversation_id = ?")
        .bind(convId)
        .all();
      await broadcastRealtime(
        env,
        db,
        (rows.results ?? []).map((row) => row.account_id),
        { kind: "dm_delete", conversationId: convId, messageId, scope: "all" },
      );
    })());
    return json({ ok: true, scope: "all", messageId });
  }
  const dmReadMatch = path.match(/^\/dms\/(\d+)\/read$/);
  if (dmReadMatch && method === "POST") {
    const convId = Number(dmReadMatch[1]);
    const part = await db.prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ?").bind(convId, account.id).first();
    if (!part) return json({ error: "Not a participant." }, 403);
    const readAt = Date.now();
    await db.prepare("UPDATE dm_participants SET last_read_at = ? WHERE conversation_id = ? AND account_id = ?").bind(readAt, convId, account.id).run();
    afterResponse(ctx, broadcastRealtime(env, db, [account.id], {
      kind: "read_sync",
      scope: "dm",
      conversationId: convId,
      lastReadAt: readAt,
    }, "read_sync"));
    return json({ ok: true, lastReadAt: readAt });
  }

  // ---- per-space display name ----
  const dispMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/display-name$/);
  if (dispMatch && method === "POST") {
    const found = await spaceMember(request, env, db, dispMatch[1]);
    if (found.error) return found.error;
    const { space, member, payload } = found;
    const dn = String(payload.displayName ?? "").trim().slice(0, 40);
    if (dn.length < 2) return json({ error: "Use at least 2 characters." }, 400);
    await db
      .prepare(
        "INSERT INTO space_display_names (space_id, account_id, display_name) VALUES (?,?,?) ON CONFLICT(space_id, account_id) DO UPDATE SET display_name=excluded.display_name",
      )
      .bind(space.id, account.id, dn)
      .run();
    return json({ ok: true, displayName: dn, memberId: member.id });
  }

  if (path === "/spaces" && method === "POST") return createSpace(request, env, db, account);
  if (path === "/spaces/mine" && method === "GET") return mySpaces(db, account);
  if (path === "/join" && method === "POST") return joinSpace(request, env, db, account);

  if (path === "/prefs/spaces" && method === "GET") {
    return json(await getSpaceNotificationPrefs(db, account.id, requestPlatform(request)));
  }
  const spacePrefsMatch = path.match(/^\/prefs\/spaces\/([a-z0-9-]+)$/);
  if (spacePrefsMatch && (method === "PATCH" || method === "POST")) {
    return setSpaceNotificationPrefs(request, env, db, account, spacePrefsMatch[1]);
  }
  if (path === "/prefs/friends" && method === "GET") {
    return json(await getFriendNotificationPrefs(db, account.id, requestPlatform(request)));
  }
  const friendPrefsMatch = path.match(/^\/prefs\/friends\/([0-9a-f-]{20,64})$/i);
  if (friendPrefsMatch && (method === "PATCH" || method === "POST")) {
    return setFriendNotificationPrefs(request, db, account, friendPrefsMatch[1]);
  }

  const readMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/read$/);
  if (readMatch && method === "POST") return markSpaceRead(request, env, db, account, readMatch[1], ctx);
  if (path === "/spaces/pins/order" && method === "POST") {
    return reorderSpacePins(request, env, db, account);
  }
  const spacePinMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/pin$/);
  if (spacePinMatch && (method === "POST" || method === "PATCH")) {
    return setSpacePin(request, env, db, account, spacePinMatch[1]);
  }
  const bansMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/bans$/);
  if (bansMatch && method === "GET") return bannedMembers(request, env, db, bansMatch[1]);

  const manageMatch = path.match(/^\/spaces\/([a-z0-9-]+)$/);
  if (manageMatch && method === "PATCH") return renameSpace(request, env, db, manageMatch[1]);
  if (manageMatch && method === "DELETE") return deleteSpace(request, env, db, manageMatch[1]);

  const leaveMatch = path.match(/^\/spaces\/([a-z0-9-]+)\/leave$/);
  if (leaveMatch && method === "POST") return leaveSpace(request, env, db, leaveMatch[1]);

  if (path === "/bootstrap" && method === "GET") return appBootstrap(db, account, requestPlatform(request));
  if (path === "/typing" && method === "POST") return postTyping(request, env, db, account, ctx, url);
  if (path === "/search" && method === "GET") return searchMessages(request, env, db, account, url, ctx);
  if (path === "/catchup" && method === "GET") return catchupSummary(db, account);
  if (path === "/reminders" && method === "GET") return listReminders(db, account);
  if (path === "/reminders" && method === "POST") return createReminder(request, env, db, account, ctx);
  const remMatch = path.match(/^\/reminders\/(\d+)$/);
  if (remMatch && method === "PATCH") return updateReminder(request, db, account, Number(remMatch[1]));
  if (remMatch && method === "DELETE") return deleteReminder(db, account, Number(remMatch[1]));
  if (path === "/events-schedule") {
    const slug = normalizeSpaceKey(url.searchParams.get("space"));
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    if (method === "GET") return json({ events: await listSpaceEvents(db, user.spaceId, user.accountId) });
    if (method === "POST") return createSpaceEvent(request, env, db, user, ctx);
  }
  const evRsvpMatch = path.match(/^\/events-schedule\/(\d+)\/rsvp$/);
  if (evRsvpMatch && method === "POST") {
    const slug = normalizeSpaceKey(url.searchParams.get("space"));
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    return rsvpSpaceEvent(request, env, db, user, Number(evRsvpMatch[1]), ctx);
  }
  const evDelMatch = path.match(/^\/events-schedule\/(\d+)$/);
  if (evDelMatch && method === "DELETE") {
    const slug = normalizeSpaceKey(url.searchParams.get("space"));
    const user = slug ? await memberIn(request, env, db, slug, account) : null;
    if (!user) return json({ error: "You're not in this space." }, 403);
    return deleteSpaceEvent(env, db, user, Number(evDelMatch[1]), ctx);
  }
  if (path === "/saved" && method === "GET") return listSavedMessages(db, account, url);
  if (path === "/saved" && method === "POST") return saveMessageItem(request, env, db, account, ctx);
  if (path === "/saved" && method === "DELETE") return deleteSavedBySource(db, account, url);
  if (path === "/saved/collections" && method === "POST") return createSavedCollection(request, db, account);
  const savedColMatch = path.match(/^\/saved\/collections\/(\d+)$/);
  if (savedColMatch && method === "PATCH") return updateSavedCollection(request, db, account, Number(savedColMatch[1]));
  if (savedColMatch && method === "DELETE") return deleteSavedCollection(db, account, Number(savedColMatch[1]));
  const savedItemMatch = path.match(/^\/saved\/(\d+)$/);
  if (savedItemMatch && method === "PATCH") return moveSavedItem(request, db, account, Number(savedItemMatch[1]));
  if (savedItemMatch && method === "DELETE") return deleteSavedItemById(db, account, Number(savedItemMatch[1]));

  if (path === "/me" && method === "GET") {
    const key = normalizeSpaceKey(url.searchParams.get("space"));
    const user = key ? await memberIn(request, env, db, key, account) : null;
    if (!user) return json({ error: "You're not in this space.", account, member: null }, 403);
    return json({ account, user: publicUser(user), space: user.space });
  }

  /* GIF settings do not need a space: DMs and a first run have no space in
   * scope, and the deployment key alone is enough to search GIPHY. A space
   * that the caller belongs to still adds its own key and owner controls. */
  if (path === "/gif-config" && method === "GET") {
    const gifSpaceKey = normalizeSpaceKey(url.searchParams.get("space"));
    const gifUser = gifSpaceKey ? await memberIn(request, env, db, gifSpaceKey, account) : null;
    return gifConfig(env, db, gifUser, url);
  }

  // Everything below is scoped to a space this account is an active member of.
  const user = await memberIn(request, env, db, url.searchParams.get("space"), account);
  if (!user) return json({ error: "You're not in this space." }, 403);

  if (path === "/feed" && method === "GET") return feed(db, url, user);
  if (path === "/events" && method === "GET") return streamEvents(request, env, db, user, url);
  if (path === "/messages" && method === "POST") return postMessage(request, db, user, env, ctx);

  const messageMatch = path.match(/^\/messages\/(\d+)$/);
  if (messageMatch && method === "PATCH") {
    return editMessage(request, db, user, Number(messageMatch[1]), env, ctx);
  }
  if (messageMatch && method === "DELETE") {
    return deleteMessage(env, db, user, Number(messageMatch[1]), ctx);
  }

  const reactionMatch = path.match(/^\/messages\/(\d+)\/reactions$/);
  if (reactionMatch && method === "GET") {
    return messageReactors(db, user, Number(reactionMatch[1]), url);
  }
  if (reactionMatch && method === "POST") {
    return toggleReaction(request, db, user, Number(reactionMatch[1]), env, ctx);
  }

  const pinMatch = path.match(/^\/messages\/(\d+)\/pin$/);
  if (pinMatch && method === "POST") {
    return pinMessage(request, db, user, Number(pinMatch[1]), env, ctx);
  }

  // ---- polls inside space ----
  if (path === "/polls" && method === "POST") {
    return createPoll(request, env, db, user, ctx);
  }
  const pollVoteMatch = path.match(/^\/polls\/(\d+)\/vote$/);
  if (pollVoteMatch && method === "POST") {
    return votePoll(request, env, db, user, Number(pollVoteMatch[1]), ctx);
  }
  const pollCloseMatch = path.match(/^\/polls\/(\d+)\/close$/);
  if (pollCloseMatch && method === "POST") {
    return closePoll(env, db, user, Number(pollCloseMatch[1]), ctx);
  }

  // ---- space pulse cards ----
  if (path === "/pulses" && method === "GET") {
    const pulses = await listSpacePulses(db, user.spaceId, user.accountId, Date.now());
    return json({ pulses });
  }
  if (path === "/pulses" && method === "POST") {
    return createSpacePulse(request, env, db, user, ctx);
  }
  const pulseJoinMatch = path.match(/^\/pulses\/(\d+)\/join$/);
  if (pulseJoinMatch && method === "POST") {
    return togglePulseJoin(request, env, db, user, Number(pulseJoinMatch[1]), ctx);
  }
  const pulseDelMatch = path.match(/^\/pulses\/(\d+)$/);
  if (pulseDelMatch && method === "DELETE") {
    return deleteSpacePulse(env, db, user, Number(pulseDelMatch[1]), ctx);
  }

  // ---- temporary conversations inside space ----
  if (path === "/temp-conversations" && method === "GET") {
    return listTempConversations(env, db, user, ctx);
  }
  if (path === "/temp-conversations" && method === "POST") {
    return createTempConversation(request, env, db, user, ctx);
  }
  const tempConvDelMatch = path.match(/^\/temp-conversations\/(\d+)$/);
  if (tempConvDelMatch && method === "DELETE") {
    return deleteTempConversation(env, db, user, Number(tempConvDelMatch[1]), ctx);
  }
  const tempConvMsgsMatch = path.match(/^\/temp-conversations\/(\d+)\/messages$/);
  if (tempConvMsgsMatch && method === "GET") {
    return listTempMessages(env, db, user, Number(tempConvMsgsMatch[1]), url, ctx);
  }
  if (tempConvMsgsMatch && method === "POST") {
    return postTempMessage(request, env, db, user, Number(tempConvMsgsMatch[1]), ctx);
  }
  const tempConvReactMatch = path.match(/^\/temp-conversations\/(\d+)\/messages\/(\d+)\/reactions$/);
  if (tempConvReactMatch && method === "POST") {
    return toggleTempReaction(request, env, db, user, Number(tempConvReactMatch[1]), Number(tempConvReactMatch[2]), ctx);
  }
  const tempConvMsgMatch = path.match(/^\/temp-conversations\/(\d+)\/messages\/(\d+)$/);
  if (tempConvMsgMatch && method === "PATCH") {
    return editTempMessage(request, env, db, user, Number(tempConvMsgMatch[1]), Number(tempConvMsgMatch[2]), ctx);
  }
  if (tempConvMsgMatch && method === "DELETE") {
    return deleteTempMessage(env, db, user, Number(tempConvMsgMatch[1]), Number(tempConvMsgMatch[2]), ctx);
  }
  const tempConvEventsMatch = path.match(/^\/temp-conversations\/(\d+)\/events$/);
  if (tempConvEventsMatch && method === "GET") {
    return streamTempConvEvents(request, env, db, user, Number(tempConvEventsMatch[1]), url);
  }

  const roleMatch = path.match(/^\/members\/(\d+)\/role$/);
  if (roleMatch && method === "POST") {
    return setMemberRole(request, db, user, Number(roleMatch[1]));
  }

  const banMatch = path.match(/^\/members\/(\d+)\/ban$/);
  if (banMatch && method === "POST") {
    return setMemberBan(request, db, user, Number(banMatch[1]));
  }

  if (path === "/files" && method === "POST") return uploadFile(request, env, db, user);

  if (path === "/gifs" && method === "GET") {
    if (!(await allowRate(db, `gif-search:${user.accountId ?? user.id}`, 40, 60_000))) {
      return json({ error: "Too many GIF searches. Wait a moment." }, 429);
    }
    return searchGifs(env, db, url, user);
  }
  if (path === "/gifs/key" && method === "POST") return saveGifKey(request, db, user);

  return json({ error: "Not found." }, 404);
}

/* ------------------------------------------------- temporary conversations */

let lastTempPurgeAt = 0;

async function purgeExpiredTempConversations(env, db) {
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM typing_states WHERE expires_at <= ?").bind(now),
    db
      .prepare(
        "DELETE FROM space_pulse_joins WHERE pulse_id IN (SELECT id FROM space_pulses WHERE expires_at <= ? OR deleted_at IS NOT NULL)",
      )
      .bind(now),
    db.prepare("DELETE FROM space_pulses WHERE expires_at <= ? OR deleted_at IS NOT NULL").bind(now),
  ]);
  const expired = await db
    .prepare(
      `SELECT id FROM temp_conversations
        WHERE expires_at <= ? OR deleted_at IS NOT NULL
        ORDER BY expires_at ASC LIMIT 25`,
    )
    .bind(now)
    .all();
  const rows = expired.results ?? [];
  if (!rows.length) return 0;

  for (const row of rows) {
    const convId = Number(row.id);
    if (!convId) continue;
    if (env?.FILES) {
      try {
        let cursor;
        do {
          const listed = await env.FILES.list({ prefix: `temp/${convId}/`, limit: 500, cursor });
          const keys = (listed.objects ?? []).map((o) => o.key).filter((k) => k && k.startsWith(`temp/${convId}/`));
          if (keys.length) await env.FILES.delete(keys).catch(() => undefined);
          cursor = listed.truncated ? listed.cursor : undefined;
        } while (cursor);
      } catch {
        /* R2 cleanup is best effort; D1 rows still get purged */
      }
    }
    await db.batch([
      db
        .prepare(
          "DELETE FROM temp_reactions WHERE message_id IN (SELECT id FROM temp_messages WHERE temp_conversation_id = ?)",
        )
        .bind(convId),
      db.prepare("DELETE FROM temp_messages WHERE temp_conversation_id = ?").bind(convId),
      db.prepare("DELETE FROM temp_conversations WHERE id = ?").bind(convId),
    ]);
  }
  return rows.length;
}

function scheduleTempPurge(env, db, ctx) {
  const now = Date.now();
  if (now - lastTempPurgeAt < 60_000) return;
  lastTempPurgeAt = now;
  afterResponse(ctx, purgeExpiredTempConversations(env, db).catch(() => undefined));
}

async function tempConvCooldownStatus(db, accountId, now = Date.now()) {
  const row = await db
    .prepare("SELECT last_created_at, next_eligible_at FROM temp_conv_cooldowns WHERE account_id = ?")
    .bind(accountId)
    .first();
  if (row && Number(row.next_eligible_at) > now) {
    const remainingMs = Number(row.next_eligible_at) - now;
    return {
      canCreate: false,
      lastCreatedAt: Number(row.last_created_at),
      nextEligibleAt: Number(row.next_eligible_at),
      remainingMs,
      message: `You can create another Temporary Conversation in ${formatCooldownRemaining(remainingMs)}.`,
    };
  }
  return {
    canCreate: true,
    lastCreatedAt: row ? Number(row.last_created_at) : null,
    nextEligibleAt: null,
    remainingMs: 0,
    message: null,
  };
}

function publicTempConversation(row, now = Date.now()) {
  return {
    id: row.id,
    spaceId: row.space_id,
    name: row.name,
    description: row.description ?? "",
    creatorAccountId: row.creator_account_id,
    creatorUserId: row.creator_user_id,
    creatorName: row.creator_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    remainingMs: Math.max(0, Number(row.expires_at) - now),
    temporary: true,
  };
}

async function listTempConversations(env, db, user, ctx) {
  scheduleTempPurge(env, db, ctx);
  const now = Date.now();
  const [convRes, cooldown] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM temp_conversations
          WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?
          ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(user.spaceId, now)
      .all(),
    tempConvCooldownStatus(db, user.accountId, now),
  ]);
  return json({
    conversations: (convRes.results ?? []).map((row) => publicTempConversation(row, now)),
    cooldown,
    now,
  });
}

async function createTempConversation(request, env, db, user, ctx) {
  if (!(await allowRate(db, `temp-conv-create:${user.accountId}`, 10, 60_000))) {
    return json({ error: "Too many requests. Wait a moment." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const name = String(payload.name ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
  const description = String(payload.description ?? "").trim().slice(0, 240);
  if (name.length < 2) {
    return json({ error: "Give the Temporary Conversation a name (2+ characters)." }, 400);
  }

  const now = Date.now();
  const nextEligibleAt = now + TEMP_CONV_COOLDOWN_MS;
  const expiresAt = now + TEMP_CONV_LIFETIME_MS;
  const prev = await db
    .prepare("SELECT last_created_at, next_eligible_at FROM temp_conv_cooldowns WHERE account_id = ?")
    .bind(user.accountId)
    .first();

  // Atomic rolling 7-day per-account claim: simultaneous requests cannot both pass.
  const claimed = await db
    .prepare(
      `INSERT INTO temp_conv_cooldowns (account_id, last_created_at, next_eligible_at)
       VALUES (?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE
         SET last_created_at = excluded.last_created_at,
             next_eligible_at = excluded.next_eligible_at
       WHERE temp_conv_cooldowns.next_eligible_at <= ?
       RETURNING last_created_at, next_eligible_at`,
    )
    .bind(user.accountId, now, nextEligibleAt, now)
    .first();

  if (!claimed) {
    const cooldown = await tempConvCooldownStatus(db, user.accountId, now);
    return json(
      {
        code: "temp_conv_cooldown",
        error: cooldown.message || "You can create another Temporary Conversation in 7 days, 0 hours.",
        cooldown,
      },
      429,
    );
  }

  let row;
  try {
    const creatorRow = await db
      .prepare(
        `SELECT COALESCE(sdn.display_name, u.name) AS display_name
           FROM users u
           LEFT JOIN space_display_names sdn ON sdn.space_id = u.space_id AND sdn.account_id = u.account_id
          WHERE u.id = ? LIMIT 1`,
      )
      .bind(user.id)
      .first();
    const creatorName = String(creatorRow?.display_name || user.name || "Member").slice(0, 40);
    const created = await db
      .prepare(
        `INSERT INTO temp_conversations
          (space_id, name, description, creator_account_id, creator_user_id, creator_name, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(user.spaceId, name, description, user.accountId, user.id, creatorName, now, expiresAt)
      .run();
    row = await db
      .prepare("SELECT * FROM temp_conversations WHERE id = ?")
      .bind(created.meta.last_row_id)
      .first();
  } catch (error) {
    // Roll back cooldown if creation failed so failed attempts never consume allowance.
    if (prev) {
      await db
        .prepare("UPDATE temp_conv_cooldowns SET last_created_at = ?, next_eligible_at = ? WHERE account_id = ?")
        .bind(prev.last_created_at, prev.next_eligible_at, user.accountId)
        .run()
        .catch(() => undefined);
    } else {
      await db
        .prepare("DELETE FROM temp_conv_cooldowns WHERE account_id = ? AND last_created_at = ?")
        .bind(user.accountId, now)
        .run()
        .catch(() => undefined);
    }
    throw error;
  }

  const conversation = publicTempConversation(row, now);
  const cooldown = await tempConvCooldownStatus(db, user.accountId, now);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_conv", { conversation }));
  return json({ conversation, cooldown }, 201);
}

async function activeTempConversation(env, db, user, convId, ctx) {
  const now = Date.now();
  const conv = await db
    .prepare("SELECT * FROM temp_conversations WHERE id = ? AND space_id = ?")
    .bind(convId, user.spaceId)
    .first();
  if (!conv || conv.deleted_at || Number(conv.expires_at) <= now) {
    if (conv && !conv.deleted_at && Number(conv.expires_at) <= now) {
      afterResponse(ctx, purgeExpiredTempConversations(env, db).catch(() => undefined));
    }
    return { error: json({ error: "This Temporary Conversation has expired.", expired: true }, 410) };
  }
  return { conv, now };
}

async function deleteTempConversation(env, db, user, convId, ctx) {
  if (!(await allowRate(db, `temp-conv-del:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "Too many deletes. Wait a moment." }, 429);
  }
  const conv = await db
    .prepare("SELECT * FROM temp_conversations WHERE id = ? AND space_id = ?")
    .bind(convId, user.spaceId)
    .first();
  if (!conv || conv.deleted_at) {
    return json({ error: "This Temporary Conversation is already gone.", expired: true }, 404);
  }
  if (conv.creator_account_id !== user.accountId && !isModerator(user)) {
    return json({ error: "Only the creator or a space admin can close this Temporary Conversation." }, 403);
  }
  // Never deletes temp_conv_cooldowns — deleting a conversation does not reset cooldown.
  await db.prepare("UPDATE temp_conversations SET deleted_at = ? WHERE id = ?").bind(Date.now(), convId).run();
  afterResponse(ctx, purgeExpiredTempConversations(env, db).catch(() => undefined));
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_conv_deleted", { id: convId }));
  return json({ ok: true, id: convId });
}

const TEMP_MESSAGE_SELECT = `SELECT m.id, m.temp_conversation_id, m.user_id, m.body, m.media,
                                    m.client_id, m.created_at, m.edited_at, m.reply_to,
                                    COALESCE(sdn.display_name, u.name) AS name, u.color, u.account_id, acc.avatar_url,
                                    r.body AS reply_body, r.deleted_at AS reply_deleted,
                                    COALESCE(rsdn.display_name, ru.name) AS reply_name
                               FROM temp_messages m
                               JOIN users u ON u.id = m.user_id
                               LEFT JOIN space_display_names sdn ON sdn.space_id = u.space_id AND sdn.account_id = u.account_id
                               LEFT JOIN accounts acc ON acc.id = u.account_id
                               LEFT JOIN temp_messages r ON r.id = m.reply_to
                               LEFT JOIN users ru ON ru.id = r.user_id
                               LEFT JOIN space_display_names rsdn ON rsdn.space_id = ru.space_id AND rsdn.account_id = ru.account_id`;

function publicTempMessage(row) {
  const out = {
    id: row.id,
    tempConversationId: row.temp_conversation_id,
    user_id: row.user_id,
    body: row.body ?? "",
    media: parseMedia(row.media),
    clientId: row.client_id ?? null,
    created_at: row.created_at,
    edited_at: row.edited_at ?? null,
    reply_to: row.reply_to ?? null,
    name: row.name,
    color: row.color,
    accountId: row.account_id ?? null,
    avatarUrl: avatarUrlFor(row.avatar_url),
  };
  if (row.reply_to) {
    out.reply = {
      id: row.reply_to,
      name: row.reply_name ?? "someone",
      body: row.reply_deleted ? "" : row.reply_body ?? "",
      deleted: Boolean(row.reply_deleted),
    };
  }
  return out;
}

async function listTempMessages(env, db, user, convId, url, ctx) {
  const check = await activeTempConversation(env, db, user, convId, ctx);
  if (check.error) return check.error;
  const { conv, now } = check;
  const after = Number(url.searchParams.get("after") ?? 0) || 0;
  const since = Number(url.searchParams.get("since") ?? 0) || 0;
  const before = Number(url.searchParams.get("before") ?? 0) || 0;
  const around = Number(url.searchParams.get("around") ?? 0) || 0;

  const [msgRes, newerAroundRes, reactRes, deletedRes, editedRes] = await db.batch([
    around && !after && !before
      ? db
          .prepare(
            `${TEMP_MESSAGE_SELECT}
              WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.id <= ?
              ORDER BY m.id DESC LIMIT 51`,
          )
          .bind(convId, around)
      : after
        ? db
            .prepare(
              `${TEMP_MESSAGE_SELECT}
                WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.id > ?
                ORDER BY m.id ASC LIMIT 200`,
            )
            .bind(convId, after)
        : before
          ? db
              .prepare(
                `${TEMP_MESSAGE_SELECT}
                  WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.id < ?
                  ORDER BY m.id DESC LIMIT 51`,
              )
              .bind(convId, before)
          : db
              .prepare(
                `${TEMP_MESSAGE_SELECT}
                  WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL
                  ORDER BY m.id DESC LIMIT 101`,
              )
              .bind(convId),
    around && !after && !before
      ? db
          .prepare(
            `${TEMP_MESSAGE_SELECT}
              WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.id > ?
              ORDER BY m.id ASC LIMIT 51`,
          )
          .bind(convId, around)
      : db.prepare("SELECT NULL AS id WHERE 0"),
    db
      .prepare(
        `SELECT r.message_id, r.emoji, COUNT(*) AS count,
                MAX(CASE WHEN r.user_id = ? THEN 1 ELSE 0 END) AS mine
           FROM temp_reactions r
          WHERE r.message_id IN (
            SELECT id FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NULL
            ORDER BY id DESC LIMIT 200
          )
          GROUP BY r.message_id, r.emoji
          ORDER BY r.message_id ASC, MIN(r.created_at) ASC`,
      )
      .bind(user.id, convId),
    db
      .prepare(
        `SELECT id, deleted_at FROM temp_messages
          WHERE temp_conversation_id = ? AND deleted_at IS NOT NULL AND deleted_at >= ?
          ORDER BY id ASC LIMIT 200`,
      )
      .bind(convId, since),
    db
      .prepare(
        `${TEMP_MESSAGE_SELECT}
          WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL
            AND m.edited_at IS NOT NULL AND m.edited_at >= ?
          ORDER BY m.id ASC LIMIT 200`,
      )
      .bind(convId, since),
  ]);

  let messages = msgRes.results ?? [];
  let hasMore = false;
  let hasNewer = false;
  if (around && !after && !before) {
    let older = messages;
    let newer = newerAroundRes.results ?? [];
    hasMore = older.length > 50;
    hasNewer = newer.length > 50;
    if (hasMore) older = older.slice(0, 50);
    if (hasNewer) newer = newer.slice(0, 50);
    messages = [...older.reverse(), ...newer];
  } else if (!after) {
    const pageSize = before ? 50 : 100;
    hasMore = messages.length > pageSize;
    if (hasMore) messages = messages.slice(0, pageSize);
    messages = [...messages].reverse();
  }
  const reactions = before || around
    ? await spaceReactionMapForIds(
        db,
        messages.map((m) => m.id),
        user.id,
        true,
      )
    : reactionMapFromRows(reactRes.results);
  return json({
    conversation: publicTempConversation(conv, now),
    messages: messages.map(publicTempMessage),
    ...(after ? {} : { hasMore, ...(around ? { hasNewer } : {}) }),
    reactions,
    edited: (editedRes.results ?? []).map(publicTempMessage),
    deleted: (deletedRes.results ?? []).map((r) => ({ id: r.id, deleted_at: r.deleted_at })),
    now,
  });
}

async function postTempMessage(request, env, db, user, convId, ctx) {
  if (!(await allowRate(db, `temp-msg:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "You're sending messages too quickly. Wait a moment." }, 429);
  }
  const check = await activeTempConversation(env, db, user, convId, ctx);
  if (check.error) return check.error;

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
  // Temporary Conversations accept the same media entries as a space message,
  // including searched GIFs with their provider provenance.
  const media = sanitizeMedia(payload.media, { spaceUserId: user.id });
  if (!body && !media.length) return json({ error: "Message is empty." }, 400);
  const clientId = payload.clientId ? String(payload.clientId).slice(0, 80) : null;

  const [dupRes, replyRes] = await db.batch([
    clientId
      ? db
          .prepare(`${TEMP_MESSAGE_SELECT} WHERE m.temp_conversation_id = ? AND m.user_id = ? AND m.client_id = ? LIMIT 1`)
          .bind(convId, user.id, clientId)
      : db.prepare("SELECT NULL AS id WHERE 0"),
    payload.replyTo
      ? db
          .prepare("SELECT id FROM temp_messages WHERE id = ? AND temp_conversation_id = ? AND deleted_at IS NULL")
          .bind(Number(payload.replyTo), convId)
      : db.prepare("SELECT NULL AS id WHERE 0"),
  ]);
  const duplicate = (dupRes.results ?? [])[0];
  if (duplicate) return json({ message: publicTempMessage(duplicate), clientId, duplicate: true });

  let replyTo = null;
  if (payload.replyTo) {
    const target = (replyRes.results ?? [])[0];
    if (!target) return json({ error: "The message you're replying to is gone." }, 404);
    replyTo = target.id;
  }

  const now = Date.now();
  const inserted = await db
    .prepare(
      `INSERT INTO temp_messages (temp_conversation_id, space_id, user_id, body, media, client_id, created_at, reply_to)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(convId, user.spaceId, user.id, body, media.length ? JSON.stringify(media) : null, clientId, now, replyTo)
    .first();
  const [storedRes] = await db.batch([
    db.prepare(`${TEMP_MESSAGE_SELECT} WHERE m.id = ?`).bind(inserted.id),
    db
      .prepare("DELETE FROM typing_states WHERE target_kind = 'temp' AND target_id = ? AND account_id = ?")
      .bind(String(convId), user.accountId ?? ""),
  ]);
  const stored = (storedRes.results ?? [])[0];
  const message = publicTempMessage(stored);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_message", { convId, message }));
  return json({ message, clientId }, 201);
}

async function toggleTempReaction(request, env, db, user, convId, msgId, ctx) {
  if (!(await allowRate(db, `temp-react:${user.accountId ?? user.id}`, 60, 10_000))) {
    return json({ error: "You're reacting too quickly. Wait a moment." }, 429);
  }
  const check = await activeTempConversation(env, db, user, convId, ctx);
  if (check.error) return check.error;

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const emoji = codepointSlice(String(payload.emoji ?? "").replace(/[\s\u0000-\u001f]/g, ""), 16);
  if (!emoji) return json({ error: "Pick a reaction." }, 400);

  const [msgRes, existRes] = await db.batch([
    db
      .prepare("SELECT id, deleted_at FROM temp_messages WHERE id = ? AND temp_conversation_id = ?")
      .bind(msgId, convId),
    db
      .prepare("SELECT 1 AS found FROM temp_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?")
      .bind(msgId, user.id, emoji),
  ]);
  const msg = (msgRes.results ?? [])[0];
  if (!msg || msg.deleted_at) return json({ error: "That message is gone." }, 404);
  const existing = (existRes.results ?? [])[0];

  const mutate = existing
    ? db.prepare("DELETE FROM temp_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?").bind(msgId, user.id, emoji)
    : db
        .prepare("INSERT INTO temp_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)")
        .bind(msgId, user.id, emoji, Date.now());
  const [, rows] = await db.batch([
    mutate,
    db
      .prepare(
        `SELECT emoji, COUNT(*) AS count, MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
           FROM temp_reactions WHERE message_id = ?
          GROUP BY emoji ORDER BY MIN(created_at) ASC`,
      )
      .bind(user.id, msgId),
  ]);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_message", { convId, msgId }));
  return json({
    id: msgId,
    reactions: (rows.results ?? []).map((r) => ({ emoji: r.emoji, count: r.count, mine: Boolean(r.mine) })),
  });
}

async function editTempMessage(request, env, db, user, convId, msgId, ctx) {
  if (!(await allowRate(db, `temp-edit:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "Too many edits. Wait a moment." }, 429);
  }
  const check = await activeTempConversation(env, db, user, convId, ctx);
  if (check.error) return check.error;
  const row = await db
    .prepare("SELECT * FROM temp_messages WHERE id = ? AND temp_conversation_id = ?")
    .bind(msgId, convId)
    .first();
  if (!row || row.deleted_at) return json({ error: "That message is gone." }, 404);
  if (row.user_id !== user.id) return json({ error: "You can only edit your own messages." }, 403);
  let payload;
  try { payload = await request.json(); } catch { return json({ error: "Send a JSON body." }, 400); }
  const body = String(payload.body ?? "").trim().slice(0, MAX_TEXT);
  if (!body && !parseMedia(row.media).length) {
    return json({ error: "Message is empty." }, 400);
  }
  const now = Date.now();
  await db.prepare("UPDATE temp_messages SET body = ?, edited_at = ? WHERE id = ?").bind(body, now, msgId).run();
  const updated = await db.prepare(`${TEMP_MESSAGE_SELECT} WHERE m.id = ?`).bind(msgId).first();
  const message = publicTempMessage(updated);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_message", { convId, msgId }));
  return json({ message });
}

async function deleteTempMessage(env, db, user, convId, msgId, ctx) {
  if (!(await allowRate(db, `temp-del:${user.accountId ?? user.id}`, 30, 10_000))) {
    return json({ error: "Too many deletes. Wait a moment." }, 429);
  }
  const check = await activeTempConversation(env, db, user, convId, ctx);
  if (check.error) return check.error;
  const row = await db
    .prepare("SELECT * FROM temp_messages WHERE id = ? AND temp_conversation_id = ?")
    .bind(msgId, convId)
    .first();
  if (!row || row.deleted_at) return json({ error: "That message is already gone." }, 404);
  const mine = row.user_id === user.id;
  const mod = isModerator(user);
  if (!mine && !mod) return json({ error: "You can only delete your own messages." }, 403);
  if (mine && !mod && Date.now() - row.created_at > DELETE_WINDOW_MS) {
    return json({ error: "Messages can only be deleted within 24 hours of sending." }, 403);
  }
  const now = Date.now();
  await db.batch([
    db.prepare("UPDATE temp_messages SET deleted_at = ?, body = '', media = NULL WHERE id = ?").bind(now, msgId),
    db.prepare("DELETE FROM temp_reactions WHERE message_id = ?").bind(msgId),
  ]);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "temp_message", { convId, msgId }));
  return json({ ok: true, id: msgId, deleted_at: now });
}

async function streamTempConvEvents(request, env, db, user, convId, url) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const send = async (value) => {
    await writer.write(encoder.encode(JSON.stringify(value) + "\n"));
  };
  (async () => {
    try {
      let after = Number(url.searchParams.get("after") ?? 0) || 0;
      let since = Number(url.searchParams.get("since") ?? 0) || 0;
      let first = true;
      let lastSig = "";
      let lastTypingSig = "";
      const started = Date.now();
      while (!request.signal?.aborted && Date.now() - started < 25000) {
        const now = Date.now();
        const conv = await db
          .prepare("SELECT * FROM temp_conversations WHERE id = ? AND space_id = ?")
          .bind(convId, user.spaceId)
          .first();
        if (!conv || conv.deleted_at || Number(conv.expires_at) <= now) {
          await send({ type: "expired", conversationId: convId });
          break;
        }
        const typists = await activeTypists(db, "temp", String(convId), user.accountId, now);
        const typingSig = typists.map((t) => `${t.accountId}:${t.name}`).join("|");
        if (typingSig !== lastTypingSig) {
          lastTypingSig = typingSig;
          await send({ type: "typing", targetType: "temp", targetId: convId, typists });
        }
        const sigRow = await db
          .prepare(
            `SELECT (SELECT COALESCE(MAX(id), 0) FROM temp_messages WHERE temp_conversation_id = ?) AS max_id,
                    (SELECT COUNT(*) FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NOT NULL) AS del_cnt,
                    (SELECT COALESCE(MAX(edited_at), 0) FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NULL) AS max_edit,
                    (SELECT COUNT(*) || ':' || COALESCE(MAX(created_at), 0) FROM temp_reactions WHERE message_id IN (SELECT id FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 200)) AS react_sig`,
          )
          .bind(convId, convId, convId, convId)
          .first();
        const sig = JSON.stringify(sigRow ?? {});
        if (!first && sig === lastSig) {
          await sleep(450);
          continue;
        }
        lastSig = sig;
        const [msgRes, reactRes, deletedRes, editedRes] = await db.batch([
          after
            ? db
                .prepare(`${TEMP_MESSAGE_SELECT} WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.id > ? ORDER BY m.id ASC LIMIT 200`)
                .bind(convId, after)
            : db
                .prepare(`${TEMP_MESSAGE_SELECT} WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL ORDER BY m.id DESC LIMIT 100`)
                .bind(convId),
          db
            .prepare(
              `SELECT r.message_id, r.emoji, COUNT(*) AS count, MAX(CASE WHEN r.user_id = ? THEN 1 ELSE 0 END) AS mine
                 FROM temp_reactions r
                WHERE r.message_id IN (SELECT id FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 200)
                GROUP BY r.message_id, r.emoji ORDER BY r.message_id ASC, MIN(r.created_at) ASC`,
            )
            .bind(user.id, convId),
          db
            .prepare("SELECT id, deleted_at FROM temp_messages WHERE temp_conversation_id = ? AND deleted_at IS NOT NULL AND deleted_at >= ? ORDER BY id ASC LIMIT 200")
            .bind(convId, since),
          db
            .prepare(
              `${TEMP_MESSAGE_SELECT} WHERE m.temp_conversation_id = ? AND m.deleted_at IS NULL AND m.edited_at IS NOT NULL AND m.edited_at >= ? ORDER BY m.id ASC LIMIT 200`,
            )
            .bind(convId, since),
        ]);
        let messages = msgRes.results ?? [];
        if (!after) messages = [...messages].reverse();
        const publicMsgs = messages.map(publicTempMessage);
        for (const m of publicMsgs) after = Math.max(after, Number(m.id) || 0);
        await send({
          type: "temp_feed",
          conversationId: convId,
          data: {
            conversation: publicTempConversation(conv, now),
            messages: publicMsgs,
            reactions: reactionMapFromRows(reactRes.results),
            edited: (editedRes.results ?? []).map(publicTempMessage),
            deleted: (deletedRes.results ?? []).map((r) => ({ id: r.id, deleted_at: r.deleted_at })),
            now,
          },
        });
        since = now;
        first = false;
        await sleep(450);
      }
      await writer.close();
    } catch (error) {
      try { await writer.abort(error); } catch {}
    }
  })();
  return new Response(readable, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}

/* ------------------------------------------------------------------- polls */

async function createPoll(request, env, db, user, ctx) {
  if (!(await allowRate(db, `poll-create:${user.accountId ?? user.id}`, 15, 60_000))) {
    return json({ error: "You're creating polls too quickly. Wait a moment." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const question = String(payload.question ?? "").replace(/\s+/g, " ").trim().slice(0, 280);
  if (question.length < 2) return json({ error: "Enter a poll question (2+ characters)." }, 400);

  const rawOptions = Array.isArray(payload.options) ? payload.options : [];
  const options = rawOptions
    .map((o) => String(o ?? "").replace(/\s+/g, " ").trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 10);
  if (options.length < 2) return json({ error: "Provide at least 2 answer options." }, 400);

  const multipleChoice = Boolean(payload.multipleChoice);
  const now = Date.now();
  let expiresAt = null;
  if (payload.expiresInMinutes !== undefined && payload.expiresInMinutes !== null && payload.expiresInMinutes !== "") {
    const mins = Number(payload.expiresInMinutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
      return json({ error: "Poll expiration must be between 1 minute and 30 days." }, 400);
    }
    expiresAt = now + Math.floor(mins * 60_000);
  }
  const clientId = payload.clientId ? String(payload.clientId).slice(0, 80) : null;

  const pollRes = await db
    .prepare(
      `INSERT INTO polls (space_id, creator_user_id, creator_account_id, question, multiple_choice, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(user.spaceId, user.id, user.accountId, question, multipleChoice ? 1 : 0, expiresAt, now, now)
    .run();
  const pollId = pollRes.meta.last_row_id;

  const optStmts = options.map((label, position) =>
    db.prepare("INSERT INTO poll_options (poll_id, position, label) VALUES (?, ?, ?)").bind(pollId, position, label),
  );
  optStmts.push(
    db
      .prepare(
        "INSERT INTO messages (space_id, user_id, body, media, client_id, created_at, poll_id) VALUES (?, ?, '', NULL, ?, ?, ?)",
      )
      .bind(user.spaceId, user.id, clientId, now, pollId),
  );
  const batchOut = await db.batch(optStmts);
  const messageId = batchOut[batchOut.length - 1].meta.last_row_id;
  await db.prepare("UPDATE polls SET message_id = ? WHERE id = ?").bind(messageId, pollId).run();

  const [stored, pollMap] = await Promise.all([
    db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).bind(messageId).first(),
    pollHydrateMap(db, [pollId], user.accountId),
  ]);
  const message = publicMessage(stored, pollMap);
  const poll = pollMap.get(pollId);

  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "new_message", { kind: "space", message }));
  return json({ message, poll, clientId }, 201);
}

async function votePoll(request, env, db, user, pollId, ctx) {
  if (!(await allowRate(db, `poll-vote:${user.accountId ?? user.id}`, 60, 10_000))) {
    return json({ error: "You're voting too quickly. Wait a moment." }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }

  const poll = await db
    .prepare(
      `SELECT p.*, m.deleted_at AS message_deleted
         FROM polls p LEFT JOIN messages m ON m.id = p.message_id
        WHERE p.id = ? AND p.space_id = ?`,
    )
    .bind(pollId, user.spaceId)
    .first();
  if (!poll || poll.message_deleted) return json({ error: "Poll not found." }, 404);
  const now = Date.now();
  if (poll.closed_at || (poll.expires_at && Number(poll.expires_at) <= now)) {
    return json({ error: "This poll is closed." }, 409);
  }

  const validOptionsRes = await db
    .prepare("SELECT id FROM poll_options WHERE poll_id = ?")
    .bind(pollId)
    .all();
  const validOptionIds = new Set((validOptionsRes.results ?? []).map((r) => Number(r.id)));

  if (payload.toggleOptionId !== undefined) {
    const optId = Number(payload.toggleOptionId);
    if (!validOptionIds.has(optId)) return json({ error: "Invalid poll option." }, 400);
    if (!poll.multiple_choice) {
      const existingSame = await db
        .prepare("SELECT 1 AS found FROM poll_votes WHERE poll_id = ? AND option_id = ? AND account_id = ?")
        .bind(pollId, optId, user.accountId)
        .first();
      if (existingSame) {
        await db.batch([
          db.prepare("DELETE FROM poll_votes WHERE poll_id = ? AND account_id = ?").bind(pollId, user.accountId),
          db.prepare("UPDATE polls SET updated_at = ? WHERE id = ?").bind(now, pollId),
        ]);
      } else {
        await db.batch([
          db.prepare("DELETE FROM poll_votes WHERE poll_id = ? AND account_id = ?").bind(pollId, user.accountId),
          db
            .prepare("INSERT INTO poll_votes (poll_id, option_id, account_id, user_id, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(pollId, optId, user.accountId, user.id, now),
          db.prepare("UPDATE polls SET updated_at = ? WHERE id = ?").bind(now, pollId),
        ]);
      }
    } else {
      const existing = await db
        .prepare("SELECT 1 AS found FROM poll_votes WHERE poll_id = ? AND option_id = ? AND account_id = ?")
        .bind(pollId, optId, user.accountId)
        .first();
      await db.batch([
        existing
          ? db
              .prepare("DELETE FROM poll_votes WHERE poll_id = ? AND option_id = ? AND account_id = ?")
              .bind(pollId, optId, user.accountId)
          : db
              .prepare("INSERT OR IGNORE INTO poll_votes (poll_id, option_id, account_id, user_id, created_at) VALUES (?, ?, ?, ?, ?)")
              .bind(pollId, optId, user.accountId, user.id, now),
        db.prepare("UPDATE polls SET updated_at = ? WHERE id = ?").bind(now, pollId),
      ]);
    }
  } else {
    const rawIds = Array.isArray(payload.optionIds)
      ? payload.optionIds
      : payload.optionId !== undefined && payload.optionId !== null
        ? [payload.optionId]
        : [];
    const chosen = [...new Set(rawIds.map(Number).filter((n) => validOptionIds.has(n)))];
    if (chosen.length !== rawIds.length && rawIds.length > 0) {
      return json({ error: "Invalid poll option." }, 400);
    }
    if (!poll.multiple_choice && chosen.length > 1) {
      return json({ error: "This poll only allows one choice." }, 400);
    }
    const stmts = [
      db.prepare("DELETE FROM poll_votes WHERE poll_id = ? AND account_id = ?").bind(pollId, user.accountId),
    ];
    for (const optId of chosen) {
      stmts.push(
        db
          .prepare("INSERT OR IGNORE INTO poll_votes (poll_id, option_id, account_id, user_id, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(pollId, optId, user.accountId, user.id, now),
      );
    }
    stmts.push(db.prepare("UPDATE polls SET updated_at = ? WHERE id = ?").bind(now, pollId));
    await db.batch(stmts);
  }

  const pollMap = await pollHydrateMap(db, [pollId], user.accountId);
  const updated = pollMap.get(pollId);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { pollId }));
  return json({ poll: updated });
}

async function closePoll(env, db, user, pollId, ctx) {
  const poll = await db
    .prepare("SELECT * FROM polls WHERE id = ? AND space_id = ?")
    .bind(pollId, user.spaceId)
    .first();
  if (!poll) return json({ error: "Poll not found." }, 404);
  if (poll.creator_account_id !== user.accountId && !isModerator(user)) {
    return json({ error: "Only the poll creator or a space admin can close this poll." }, 403);
  }
  const now = Date.now();
  await db
    .prepare("UPDATE polls SET closed_at = COALESCE(closed_at, ?), closed_by_user_id = COALESCE(closed_by_user_id, ?), updated_at = ? WHERE id = ?")
    .bind(now, user.id, now, pollId)
    .run();
  const pollMap = await pollHydrateMap(db, [pollId], user.accountId);
  const updated = pollMap.get(pollId);
  afterResponse(ctx, broadcastSpaceSignal(env, db, user.spaceId, user.space.id, "space_update", { pollId }));
  return json({ poll: updated });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * DM realtime stream. It reuses the same Worker streaming mechanism as spaces:
 * one small indexed D1 read per connected client every 400ms, plus a slower
 * conversation-list refresh. No extra database is introduced.
 */
async function streamDmEvents(request, env, db, account, url) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = async (value) => {
    await writer.write(encoder.encode(JSON.stringify(value) + "\n"));
  };

  (async () => {
    try {
      const conversationId = Number(url.searchParams.get("conversation") ?? 0) || 0;
      let after = Number(url.searchParams.get("after") ?? 0) || 0;
      let eventAfter = Number(url.searchParams.get("eventAfter") ?? 0) || 0;
      let first = true;
      let authorized = !conversationId;
      const started = Date.now();
      const streamDevice = presenceDeviceValue(url.searchParams.get("device"));
      let lastPresenceTouch = 0;
      let lastTypingSig = "";

      if (conversationId) {
        const part = await db
          .prepare("SELECT 1 AS found FROM dm_participants WHERE conversation_id = ? AND account_id = ? LIMIT 1")
          .bind(conversationId, account.id)
          .first();
        if (!part) {
          await writer.close();
          return;
        }
        authorized = true;
        if (!eventAfter) {
          const latest = await db
            .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM dm_events WHERE conversation_id = ?")
            .bind(conversationId)
            .first();
          eventAfter = Number(latest?.id ?? 0);
        }
      }

      while (!request.signal?.aborted && Date.now() - started < 25000) {
        // A live stream is a live connection: keep this device's heartbeat
        // fresh without asking the client for extra requests.
        if (streamDevice && Date.now() - lastPresenceTouch > PRESENCE_TOUCH_MS) {
          lastPresenceTouch = Date.now();
          await touchPresence(db, account.id, streamDevice, request.headers.get("x-cove-platform"));
        }
        let messages = [];
        if (conversationId && authorized) {
          const [typists, dmMsgPage, changes] = await Promise.all([
            activeTypists(db, "dm", String(conversationId), account.id, Date.now()),
            dmMessagesFor(db, conversationId, after, account.id),
            db
              .prepare(
                "SELECT id, kind, message_id, payload FROM dm_events WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT 50",
              )
              .bind(conversationId, eventAfter)
              .all(),
          ]);
          const typingSig = typists.map((t) => `${t.accountId}:${t.name}`).join("|");
          if (typingSig !== lastTypingSig) {
            lastTypingSig = typingSig;
            await send({ type: "typing", targetType: "dm", targetId: conversationId, typists });
          }
          messages = dmMsgPage.messages;
          for (const change of changes.results ?? []) {
            eventAfter = Math.max(eventAfter, Number(change.id) || 0);
            let payload = null;
            try { payload = change.payload ? JSON.parse(change.payload) : null; } catch {}
            await send({
              type: "dm_event",
              conversationId,
              event: {
                id: change.id,
                kind: change.kind,
                messageId: change.message_id,
                payload,
              },
            });
          }
        }
        for (const message of messages) after = Math.max(after, Number(message.id) || 0);

        // This stream only carries message rows. The client refreshes the
        // conversation list after a message, so the hot poll never pays for
        // unread counts, participant summaries or request lookups.
        if (messages.length || first) {
          await send({ type: "dm", conversationId, messages });
          first = false;
        }
        await sleep(200);
      }

      await writer.close();
    } catch (error) {
      try {
        await writer.abort(error);
      } catch {}
    }
  })();

  return new Response(readable, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}

/* One indexed read that changes whenever the rendered feed would change. */
async function spaceFeedSignature(db, spaceId) {
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT (SELECT COALESCE(MAX(id), 0) FROM messages WHERE space_id = ?) AS max_id,
              (SELECT COUNT(*) FROM messages WHERE space_id = ? AND deleted_at IS NOT NULL) AS deleted,
              (SELECT COALESCE(MAX(edited_at), 0) FROM messages WHERE space_id = ?) AS edited,
              (SELECT COALESCE(MAX(pinned_at), 0) || ':' || COUNT(*) FROM messages WHERE space_id = ? AND pinned_at IS NOT NULL AND deleted_at IS NULL) AS pinned,
              (SELECT COUNT(*) FROM reactions r WHERE r.message_id IN (SELECT id FROM messages WHERE space_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 200)) AS reactions,
              (SELECT COALESCE(MAX(updated_at), 0) FROM polls WHERE space_id = ?) AS poll_upd,
              (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM temp_conversations WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?) AS temp_sig,
              (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(expires_at), 0) FROM space_pulses WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?) AS pulse_sig,
              (SELECT COUNT(*) FROM space_pulse_joins pj JOIN space_pulses sp ON sp.id = pj.pulse_id WHERE sp.space_id = ? AND sp.deleted_at IS NULL AND sp.expires_at > ?) AS pulse_joins,
              (SELECT GROUP_CONCAT(id || ':' || role) FROM users
                WHERE space_id = ? AND banned_at IS NULL AND left_at IS NULL) AS members,
              (SELECT COALESCE(icon_key, '') FROM spaces WHERE id = ?) AS icon
       `,
    )
    .bind(spaceId, spaceId, spaceId, spaceId, spaceId, spaceId, spaceId, now, spaceId, now, spaceId, now, spaceId, spaceId)
    .first();
  return JSON.stringify(row ?? {});
}

async function streamEvents(request, env, db, user, url) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = async (value) => {
    await writer.write(encoder.encode(JSON.stringify(value) + "\n"));
  };

  (async () => {
    try {
      const streamUrl = new URL(request.url);
      let after = Number(url.searchParams.get("after") ?? 0) || 0;
      let since = Number(url.searchParams.get("since") ?? 0) || 0;
      let lastSignature = "";
      let first = true;
      const started = Date.now();

      let lastCheap = "";
      let lastFullAt = 0;
      let lastTypingSig = "";
      const streamDevice = presenceDeviceValue(url.searchParams.get("device"));
      let lastPresenceTouch = 0;

      while (!request.signal?.aborted && Date.now() - started < 25000) {
        const loopNow = Date.now();
        if (streamDevice && user.accountId && loopNow - lastPresenceTouch > PRESENCE_TOUCH_MS) {
          lastPresenceTouch = loopNow;
          await touchPresence(db, user.accountId, streamDevice, request.headers.get("x-cove-platform"));
        }
        const [typistsRes, sigRes] = await db.batch([
          db
            .prepare(
              `SELECT account_id, display_name, expires_at
                 FROM typing_states
                WHERE target_kind = 'space' AND target_id = ? AND expires_at > ? AND account_id != ?
                ORDER BY expires_at DESC LIMIT 8`,
            )
            .bind(String(user.spaceId), loopNow, user.accountId || ""),
          db
            .prepare(
              `SELECT (SELECT COALESCE(MAX(id), 0) FROM messages WHERE space_id = ?) AS max_id,
                      (SELECT COUNT(*) FROM messages WHERE space_id = ? AND deleted_at IS NOT NULL) AS deleted,
                      (SELECT COALESCE(MAX(edited_at), 0) FROM messages WHERE space_id = ?) AS edited,
                      (SELECT COALESCE(MAX(pinned_at), 0) || ':' || COUNT(*) FROM messages WHERE space_id = ? AND pinned_at IS NOT NULL AND deleted_at IS NULL) AS pinned,
                      (SELECT COUNT(*) FROM reactions r WHERE r.message_id IN (SELECT id FROM messages WHERE space_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 200)) AS reactions,
                      (SELECT COALESCE(MAX(updated_at), 0) FROM polls WHERE space_id = ?) AS poll_upd,
                      (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM temp_conversations WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?) AS temp_sig,
                      (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) || ':' || COALESCE(MAX(expires_at), 0) FROM space_pulses WHERE space_id = ? AND deleted_at IS NULL AND expires_at > ?) AS pulse_sig,
                      (SELECT COUNT(*) FROM space_pulse_joins pj JOIN space_pulses sp ON sp.id = pj.pulse_id WHERE sp.space_id = ? AND sp.deleted_at IS NULL AND sp.expires_at > ?) AS pulse_joins,
                      (SELECT GROUP_CONCAT(id || ':' || role) FROM users WHERE space_id = ? AND banned_at IS NULL AND left_at IS NULL) AS members,
                      (SELECT COALESCE(icon_key, '') FROM spaces WHERE id = ?) AS icon`,
            )
            .bind(user.spaceId, user.spaceId, user.spaceId, user.spaceId, user.spaceId, user.spaceId, user.spaceId, loopNow, user.spaceId, loopNow, user.spaceId, loopNow, user.spaceId, user.spaceId),
        ]);
        const typists = (typistsRes.results ?? []).map((r) => ({
          accountId: r.account_id,
          name: r.display_name || "Someone",
          expiresAt: r.expires_at,
        }));
        const typingSig = typists.map((t) => `${t.accountId}:${t.name}`).join("|");
        if (typingSig !== lastTypingSig) {
          lastTypingSig = typingSig;
          await send({ type: "typing", targetType: "space", targetId: user.space.id, typists });
        }
        const cheap = JSON.stringify((sigRes.results ?? [])[0] ?? {});
        const mustRefresh = first || cheap !== lastCheap;
        if (!mustRefresh) {
          if (loopNow - lastFullAt > 15000) {
            lastFullAt = loopNow;
            await send({ type: "hb", now: loopNow });
          }
          await sleep(200);
          continue;
        }

        streamUrl.searchParams.set("after", String(after));
        streamUrl.searchParams.set("since", String(since));
        const data = await loadFeed(db, streamUrl, user);
        lastCheap = cheap;
        lastFullAt = Date.now();

        let maxId = after;
        for (const message of data.messages ?? []) maxId = Math.max(maxId, Number(message.id) || 0);
        for (const message of data.pinned ?? []) maxId = Math.max(maxId, Number(message.id) || 0);

        const signature = JSON.stringify({
          ids: (data.messages ?? []).map((m) => m.id),
          changed: data.changed ?? [],
          reactions: data.reactions ?? {},
          polls: data.polls ?? {},
          tempConversations: (data.tempConversations ?? []).map((c) => c.id),
          pulses: (data.pulses ?? []).map((p) => `${p.id}:${(p.joins || []).length}`),
          pinned: (data.pinned ?? []).map((m) => m.id),
          members: (data.members ?? []).map((m) => `${m.id}:${m.role}`),
          you: data.you ?? null,
        });

        if (first || signature !== lastSignature) {
          await send({ type: "feed", data });
          lastSignature = signature;
          first = false;
        }

        after = maxId;
        since = Number(data.now) || since;
        await sleep(200);
      }

      await writer.close();
    } catch (error) {
      try {
        await writer.abort(error);
      } catch {}
    }
  })();

  return new Response(readable, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      // Ask intermediaries not to hold the NDJSON chunk until the stream ends.
      "x-accel-buffering": "no",
    },
  });
}

export default {
  async scheduled(event, env, ctx) {
    if (env.DB) {
      ctx.waitUntil(
        ensureSchema(env.DB)
          .then(() => purgeExpiredTempConversations(env, env.DB))
          .then(() => cleanupExpiredGuests(env, env.DB))
          .then(() => deliverScheduledMessages(env, env.DB))
          .catch(() => undefined),
      );
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url, ctx);
      } catch (error) {
        console.error("api error", error?.stack ?? error);
        return json({ error: "Something went wrong on our side." }, 500);
      }
    }

    if (!env.ASSETS) return new Response("Assets binding is missing.", { status: 500 });

    const DEFAULT_META_ORIGIN = "https://cove-zdij2v-preview.freebuff.site";
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) {
      if (
        (url.pathname === "/" ||
          url.pathname === "/index.html" ||
          url.pathname === "/robots.txt" ||
          url.pathname === "/sitemap.xml") &&
        url.origin !== DEFAULT_META_ORIGIN
      ) {
        const text = await asset.text();
        const rewritten = text.replaceAll(DEFAULT_META_ORIGIN, url.origin);
        const headers = new Headers(asset.headers);
        headers.delete("content-length");
        return new Response(rewritten, { status: asset.status, headers });
      }
      return asset;
    }

    if (/\.[a-z0-9]{1,8}$/i.test(url.pathname)) {
      return new Response("Not found.", { status: 404 });
    }

    // Client-side routes (/s/<space id>) fall back to the single page shell.
    const shell = await env.ASSETS.fetch(new URL("/index.html", url.origin).toString());
    if (url.origin !== DEFAULT_META_ORIGIN) {
      const text = await shell.text();
      const rewritten = text.replaceAll(DEFAULT_META_ORIGIN, url.origin);
      const headers = new Headers(shell.headers);
      headers.delete("content-length");
      headers.set("cache-control", "no-cache");
      return new Response(rewritten, { status: 200, headers });
    }
    return new Response(shell.body, {
      status: 200,
      headers: { ...Object.fromEntries(shell.headers), "cache-control": "no-cache" },
    });
  },
};

/* ---------------------------------------------------------------- Guest Mode */

const GUEST_LEASE_MS = 90 * 1000;
const GUEST_CLEANUP_DELAY_MS = 24 * 60 * 60 * 1000;
const GUEST_RESERVED_NAMES = new Set(["admin", "administrator", "owner", "system", "moderator", "cove"]);

async function readGuestToken(request) {
  const bearer = readToken(request);
  if (bearer && bearer.startsWith("guest_")) return bearer;
  const url = new URL(request.url);
  const qp = url.searchParams.get("token");
  if (qp && qp.startsWith("guest_")) return qp.trim();
  return null;
}

async function guestFor(request, db, spaceKey = null, rawOverride = null) {
  const raw = rawOverride || (await readGuestToken(request));
  if (!raw || !raw.startsWith("guest_")) return null;
  const parsed = splitToken(raw.slice(6));
  if (!parsed) return null;

  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT g.*, u.color, u.role, u.left_at, u.banned_at
         FROM guest_sessions g
         JOIN users u ON u.id = g.user_id
        WHERE g.id = ? AND g.ended_at IS NULL AND g.expires_at > ?
        LIMIT 1`,
    )
    .bind(parsed.id, now)
    .first();
  if (!row || row.left_at || row.banned_at) return null;
  if ((await sha256(parsed.secret)) !== row.token_hash) return null;
  if (spaceKey && normalizeSpaceKey(spaceKey) !== normalizeSpaceKey(row.space_slug)) return null;

  return {
    id: row.user_id,
    spaceId: row.space_id,
    space_id: row.space_id,
    space_slug: row.space_slug,
    name: row.display_name,
    color: row.color || "#7c5cff",
    role: "guest",
    isGuest: true,
    guestSessionId: row.id,
    account_id: null,
  };
}

async function guestJoin(request, env, db) {
  const ipHash = (await sha256(`guest-join:${clientIp(request)}`)).slice(0, 32);
  if (!(await allowRate(db, `guest-join:${ipHash}`, 15, 60 * 1000))) {
    return json({ error: "Too many guest join attempts. Please wait a moment." }, 429);
  }

  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const spaceKey = normalizeSpaceKey(body.spaceId || body.space || body.slug);
  const displayName = cleanName(body.displayName || body.name);
  if (!spaceKey) return json({ error: "Enter a valid Space ID." }, 400);
  if (!validName(displayName) || GUEST_RESERVED_NAMES.has(displayName.toLowerCase())) {
    return json({ error: "Choose a valid display name (2–32 characters, not a reserved name)." }, 400);
  }

  const space = await db.prepare("SELECT * FROM spaces WHERE slug = ?").bind(spaceKey).first();
  if (!space) return json({ error: "Space not found or guest access is disabled." }, 404);
  if (!space.allow_guest) {
    return json({ error: "Guest access is disabled for this space." }, 403);
  }

  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const secret = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
  const tokenHash = await sha256(secret);
  const color = "#7c5cff";

  const userRes = await db
    .prepare(
      `INSERT INTO users (space_id, name, color, role, created_at, is_guest, guest_session_id)
       VALUES (?, ?, ?, 'guest', ?, 1, ?)`,
    )
    .bind(space.id, displayName, color, now, sessionId)
    .run();
  const userId = userRes.meta?.last_row_id;

  const expiresAt = now + GUEST_LEASE_MS;
  await db
    .prepare(
      `INSERT INTO guest_sessions
         (id, space_id, space_slug, user_id, display_name, token_hash, created_at, last_heartbeat, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(sessionId, space.id, space.slug, userId, displayName, tokenHash, now, now, expiresAt)
    .run();

  return json({
    token: `guest_${sessionId}.${secret}`,
    guest: {
      id: sessionId,
      userId,
      displayName,
      spaceId: space.slug,
      spaceName: space.name,
      expiresAt,
    },
    space: publicSpace(space),
    member: { id: userId, name: displayName, color, role: "guest", isGuest: true, guestSessionId: sessionId },
  }, 201);
}

async function guestHeartbeat(request, db) {
  const guest = await guestFor(request, db);
  if (!guest) return json({ error: "Guest session expired or invalid." }, 401);
  const now = Date.now();
  const expiresAt = now + GUEST_LEASE_MS;
  await db
    .prepare("UPDATE guest_sessions SET last_heartbeat = ?, expires_at = ? WHERE id = ? AND ended_at IS NULL")
    .bind(now, expiresAt, guest.guestSessionId)
    .run();
  return json({ ok: true, expiresAt });
}

async function guestLogout(request, db) {
  let bodyToken = null;
  try {
    const body = await request.json();
    if (body && typeof body.token === "string") bodyToken = body.token;
  } catch { /* sendBeacon may send empty or text body */ }

  const guest = await guestFor(request, db, null, bodyToken);
  if (!guest) return json({ ok: true });
  const now = Date.now();
  const cleanupAt = now + GUEST_CLEANUP_DELAY_MS;
  await db.batch([
    db.prepare("UPDATE guest_sessions SET ended_at = ?, cleanup_at = ? WHERE id = ? AND ended_at IS NULL")
      .bind(now, cleanupAt, guest.guestSessionId),
    db.prepare("DELETE FROM users WHERE id = ? AND is_guest = 1").bind(guest.id),
  ]);
  return json({ ok: true, endedAt: now, cleanupAt });
}

async function getSpaceGuestAccess(request, env, db) {
  const spaceKey = normalizeSpaceKey(new URL(request.url).searchParams.get("space"));
  if (!spaceKey) return json({ error: "Space ID is required." }, 400);
  const account = await accountFor(request, env, db);
  if (!account) return json({ error: "Unauthorized." }, 401);
  const member = await memberIn(request, env, db, spaceKey, account);
  if (!member) return json({ error: "Forbidden." }, 403);
  const space = await db.prepare("SELECT allow_guest FROM spaces WHERE slug = ?").bind(spaceKey).first();
  if (!space) return json({ error: "There's no space with that ID." }, 404);
  return json({ allowGuest: Boolean(space.allow_guest) });
}

async function setSpaceGuestAccess(request, env, db) {
  const spaceKey = normalizeSpaceKey(new URL(request.url).searchParams.get("space"));
  if (!spaceKey) return json({ error: "Space ID is required." }, 400);
  const account = await accountFor(request, env, db);
  if (!account) return json({ error: "Unauthorized." }, 401);
  const member = await memberIn(request, env, db, spaceKey, account);
  if (!member || member.isGuest) return json({ error: "Forbidden." }, 403);
  if (member.role !== "owner" && member.role !== "admin") {
    return json({ error: "Only space owners or admins can change guest access." }, 403);
  }
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const allowGuest = body.allowGuest ? 1 : 0;
  await db.prepare("UPDATE spaces SET allow_guest = ? WHERE slug = ?").bind(allowGuest, spaceKey).run();
  return json({ ok: true, allowGuest: Boolean(allowGuest) });
}

async function cleanupExpiredGuests(env, db, now = Date.now()) {
  const cleanupAt = now + GUEST_CLEANUP_DELAY_MS;

  // 1. Expire inactive guest sessions and remove their temporary Space membership.
  const expired = await db
    .prepare("SELECT id, user_id FROM guest_sessions WHERE ended_at IS NULL AND expires_at <= ?")
    .bind(now)
    .all();
  for (const row of expired.results ?? []) {
    await db.batch([
      db.prepare("UPDATE guest_sessions SET ended_at = ?, cleanup_at = ? WHERE id = ? AND ended_at IS NULL")
        .bind(now, cleanupAt, row.id),
      db.prepare("DELETE FROM users WHERE id = ? AND is_guest = 1").bind(row.user_id),
    ]);
  }

  // 2. Permanently delete guest messages, reactions, and R2 files 24h after session end.
  const due = await db
    .prepare("SELECT id, space_id, user_id FROM guest_sessions WHERE cleaned_up = 0 AND cleanup_at IS NOT NULL AND cleanup_at <= ?")
    .bind(now)
    .all();
  for (const row of due.results ?? []) {
    if (env?.BUCKET) {
      const msgs = await db
        .prepare("SELECT media FROM messages WHERE space_id = ? AND user_id = ? AND media IS NOT NULL")
        .bind(row.space_id, row.user_id)
        .all();
      for (const m of msgs.results ?? []) {
        for (const item of parseMedia(m.media)) {
          const url = String(item?.url || "");
          if (url.startsWith("/api/files/")) {
            const key = url.slice("/api/files/".length).split("?")[0];
            if (key) await env.BUCKET.delete(key).catch(() => undefined);
          }
        }
      }
    }
    await db.batch([
      db.prepare("DELETE FROM reactions WHERE user_id = ?").bind(row.user_id),
      db.prepare("DELETE FROM messages WHERE space_id = ? AND user_id = ?").bind(row.space_id, row.user_id),
      db.prepare("DELETE FROM users WHERE id = ? AND is_guest = 1").bind(row.user_id),
      db.prepare("UPDATE guest_sessions SET cleaned_up = 1 WHERE id = ?").bind(row.id),
    ]);
  }
}

/* --------------------------------------------------------- Scheduled Messages */

async function listScheduledMessages(db, account) {
  const rows = await db
    .prepare(
      `SELECT id, target_kind, space_slug, conversation_id, body, media, deliver_at, status, error_text, delivered_message_id, created_at
         FROM scheduled_messages
        WHERE account_id = ? AND status != 'cancelled'
        ORDER BY deliver_at ASC
        LIMIT 100`,
    )
    .bind(account.id)
    .all();
  return json({ scheduled: rows.results ?? [] });
}

async function createScheduledMessage(request, db, account) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const targetKind = body.targetKind === "dm" ? "dm" : "space";
  const text = String(body.body ?? "").trim().slice(0, 4000);
  const media = Array.isArray(body.media) && body.media.length ? JSON.stringify(body.media) : null;
  const deliverAt = Number(body.deliverAt);
  const now = Date.now();
  if (!text && !media) return json({ error: "Message text or media is required." }, 400);
  if (!Number.isFinite(deliverAt) || deliverAt <= now + 10_000) {
    return json({ error: "Scheduled delivery time must be in the future." }, 400);
  }

  let spaceId = null;
  let spaceSlug = null;
  let conversationId = null;
  if (targetKind === "space") {
    spaceSlug = normalizeSpaceKey(body.spaceId || body.spaceSlug || new URL(request.url).searchParams.get("space"));
    if (!spaceSlug) return json({ error: "Space ID is required." }, 400);
    const member = await memberRowFor(db, account.id, spaceSlug);
    if (!member || member.left_at || member.banned_at) {
      return json({ error: "You are not a member of that space." }, 403);
    }
    spaceId = member.space_id;
  } else {
    conversationId = Number(body.conversationId);
    if (!Number.isFinite(conversationId) || conversationId <= 0) {
      return json({ error: "Conversation ID is required." }, 400);
    }
    const part = await db
      .prepare("SELECT 1 FROM dm_participants WHERE conversation_id = ? AND account_id = ? LIMIT 1")
      .bind(conversationId, account.id)
      .first();
    if (!part) return json({ error: "You are not in that conversation." }, 403);
  }

  const res = await db
    .prepare(
      `INSERT INTO scheduled_messages
         (account_id, target_kind, space_id, space_slug, conversation_id, body, media, deliver_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(account.id, targetKind, spaceId, spaceSlug, conversationId, text, media, Math.floor(deliverAt), now, now)
    .run();

  return json({
    scheduled: {
      id: res.meta?.last_row_id,
      target_kind: targetKind,
      space_slug: spaceSlug,
      conversation_id: conversationId,
      body: text,
      deliver_at: Math.floor(deliverAt),
      status: "pending",
      precisionNote: "Scheduled messages are delivered by the 15-minute background cron.",
    },
  }, 201);
}

async function updateScheduledMessage(request, db, account, id) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const row = await db
    .prepare("SELECT * FROM scheduled_messages WHERE id = ? AND account_id = ? LIMIT 1")
    .bind(id, account.id)
    .first();
  if (!row) return json({ error: "Scheduled message not found." }, 404);
  if (row.status !== "pending") return json({ error: "Only pending scheduled messages can be edited." }, 400);

  const text = body.body !== undefined ? String(body.body).trim().slice(0, 4000) : row.body;
  const deliverAt = body.deliverAt !== undefined ? Number(body.deliverAt) : row.deliver_at;
  const now = Date.now();
  if (!text && !row.media) return json({ error: "Message cannot be empty." }, 400);
  if (!Number.isFinite(deliverAt) || deliverAt <= now + 10_000) {
    return json({ error: "Scheduled delivery time must be in the future." }, 400);
  }

  await db
    .prepare("UPDATE scheduled_messages SET body = ?, deliver_at = ?, updated_at = ? WHERE id = ? AND account_id = ? AND status = 'pending'")
    .bind(text, Math.floor(deliverAt), now, id, account.id)
    .run();
  return json({ ok: true, id, body: text, deliver_at: Math.floor(deliverAt) });
}

async function cancelScheduledMessage(db, account, id) {
  const now = Date.now();
  const res = await db
    .prepare("UPDATE scheduled_messages SET status = 'cancelled', updated_at = ? WHERE id = ? AND account_id = ? AND status = 'pending'")
    .bind(now, id, account.id)
    .run();
  if (!res.meta?.changes) return json({ error: "Pending scheduled message not found." }, 404);
  return json({ ok: true });
}

async function deliverScheduledMessages(env, db, now = Date.now()) {
  const due = await db
    .prepare("SELECT * FROM scheduled_messages WHERE status = 'pending' AND deliver_at <= ? ORDER BY deliver_at ASC LIMIT 50")
    .bind(now)
    .all();

  for (const item of due.results ?? []) {
    const claim = await db
      .prepare("UPDATE scheduled_messages SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(now, item.id)
      .run();
    if (!claim.meta?.changes) continue;

    try {
      const acc = await db.prepare("SELECT id, suspended_at FROM accounts WHERE id = ? LIMIT 1").bind(item.account_id).first();
      if (!acc || acc.suspended_at) {
        await db.prepare("UPDATE scheduled_messages SET status = 'failed', error_text = 'Account unavailable', updated_at = ? WHERE id = ?")
          .bind(now, item.id).run();
        continue;
      }

      if (item.target_kind === "space") {
        const member = await memberRowFor(db, item.account_id, item.space_slug);
        if (!member || member.left_at || member.banned_at) {
          await db.prepare("UPDATE scheduled_messages SET status = 'failed', error_text = 'Not a space member', updated_at = ? WHERE id = ?")
            .bind(now, item.id).run();
          continue;
        }
        const ins = await db
          .prepare("INSERT INTO messages (space_id, user_id, body, media, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(member.space_id, member.id, item.body, item.media, now)
          .run();
        await db.prepare("UPDATE scheduled_messages SET status = 'sent', delivered_message_id = ?, updated_at = ? WHERE id = ?")
          .bind(ins.meta?.last_row_id ?? null, now, item.id).run();
      } else {
        const part = await db
          .prepare("SELECT 1 FROM dm_participants WHERE conversation_id = ? AND account_id = ? LIMIT 1")
          .bind(item.conversation_id, item.account_id)
          .first();
        if (!part) {
          await db.prepare("UPDATE scheduled_messages SET status = 'failed', error_text = 'Conversation unavailable', updated_at = ? WHERE id = ?")
            .bind(now, item.id).run();
          continue;
        }
        const ins = await db
          .prepare("INSERT INTO dm_messages (conversation_id, sender_account_id, body, media, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(item.conversation_id, item.account_id, item.body, item.media, now)
          .run();
        await db.prepare("UPDATE dm_conversations SET last_message_at = ? WHERE id = ?")
          .bind(now, item.conversation_id).run();
        await db.prepare("UPDATE scheduled_messages SET status = 'sent', delivered_message_id = ?, updated_at = ? WHERE id = ?")
          .bind(ins.meta?.last_row_id ?? null, now, item.id).run();
      }
    } catch (err) {
      await db.prepare("UPDATE scheduled_messages SET status = 'failed', error_text = ?, updated_at = ? WHERE id = ?")
        .bind(String(err?.message || "Delivery failed").slice(0, 200), now, item.id).run();
    }
  }
}

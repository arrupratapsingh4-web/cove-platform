/**
 * Cove GIF provider core.
 *
 * Pure, DOM-free helpers shared by the web picker and the Node test suite.
 * Everything here is about talking to GIPHY and Tenor correctly:
 *
 *   - the user's query is sent exactly as typed (no rewriting, no "helpful"
 *     expansions, no keyword stuffing);
 *   - a search never turns into a trending/random feed — `kind` is explicit;
 *   - provider order is preserved, so GIPHY/Tenor relevance ranking survives;
 *   - only general-audience content is accepted (GIPHY rating g/pg is enforced
 *     again on the response, not just in the request);
 *   - GIPHY search is called from the client, as its API requires.
 */

export const GIF_PROVIDER_IDS = ["giphy", "tenor"];

/** GIPHY rating used for every request. `pg` is the general-audience ceiling. */
export const GIPHY_RATING = "pg";
const GIPHY_ALLOWED_RATINGS = new Set(["g", "pg"]);

/** Tenor's strictest content filter. */
export const TENOR_CONTENT_FILTER = "high";

export const GIF_PROVIDER_LABELS = {
  giphy: "GIPHY",
  tenor: "Tenor",
};

export const GIF_ATTRIBUTION = {
  giphy: { text: "Powered By GIPHY", url: "https://giphy.com" },
  tenor: { text: "Powered by Tenor", url: "https://tenor.com" },
};

/** Category chips are query suggestions, never invented result sets. */
export const GIF_CATEGORIES = [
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

/** Trim and collapse whitespace only — never change the words themselves. */
export function normalizeGifQuery(raw) {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function gifProviderLabel(provider) {
  return GIF_PROVIDER_LABELS[provider] ?? "GIFs";
}

function originOf(value) {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

/* ------------------------------------------------------------------ GIPHY */

const GIPHY_BASE = "https://api.giphy.com/v1";

/**
 * Build a GIPHY endpoint. `kind` is "search" | "trending" |
 * "suggestions" | "trendingSearches".
 */
export function giphyEndpoint(kind, { key, query = "", offset = 0, limit = 24, lang = "" } = {}) {
  if (!key) throw new Error("GIPHY API key is missing.");
  const url = new URL(`${GIPHY_BASE}/gifs/${kind === "trending" ? "trending" : "search"}`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 50)));
  url.searchParams.set("rating", GIPHY_RATING);
  url.searchParams.set("offset", String(Math.max(offset, 0)));
  // Fields on demand keeps the payload (and the mobile data bill) small.
  url.searchParams.set(
    "fields",
    "id,title,url,rating,analytics,images.original,images.downsized,images.downsized_medium," +
      "images.fixed_width,images.preview,images.original_mp4",
  );
  if (kind === "search" || kind === "suggestions") {
    const q = normalizeGifQuery(query);
    if (!q) throw new Error("A search needs a query.");
    url.searchParams.set("q", q);
  }
  if (lang) url.searchParams.set("lang", lang);
  return url.href;
}

export function giphySuggestionsEndpoint({ key, query = "" } = {}) {
  if (!key) throw new Error("GIPHY API key is missing.");
  const url = new URL(`${GIPHY_BASE}/gifs/search/tags`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("q", normalizeGifQuery(query));
  return url.href;
}

export function giphyTrendingSearchesEndpoint({ key } = {}) {
  if (!key) throw new Error("GIPHY API key is missing.");
  const url = new URL(`${GIPHY_BASE}/trending/searches`);
  url.searchParams.set("api_key", key);
  return url.href;
}

export function giphyCategoriesEndpoint({ key } = {}) {
  if (!key) throw new Error("GIPHY API key is missing.");
  const url = new URL(`${GIPHY_BASE}/gifs/categories`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("rating", GIPHY_RATING);
  return url.href;
}

function pickRendition(images, names) {
  for (const name of names) {
    const rendition = images?.[name];
    if (rendition && typeof rendition === "object") return rendition;
  }
  return null;
}

function giphyItem(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  // Defence in depth: the request already asks for `pg`, but never trust that
  // alone. Anything explicitly rated above pg is dropped instead of shown.
  if (raw.rating && !GIPHY_ALLOWED_RATINGS.has(String(raw.rating).toLowerCase())) return null;

  const images = raw.images ?? {};
  const previewRendition = pickRendition(images, ["fixed_width", "fixed_width_small", "downsized"]);
  const fullRendition = pickRendition(images, ["downsized_medium", "downsized", "original"]);
  const preview = originOf(previewRendition?.url);
  const url = originOf(fullRendition?.url) || preview;
  if (!url) return null;

  const analytics = raw.analytics && typeof raw.analytics === "object" ? raw.analytics : null;
  return {
    provider: "giphy",
    providerId: String(raw.id),
    id: `giphy:${raw.id}`,
    title: String(raw.title ?? "").slice(0, 160),
    preview,
    url,
    // Smaller modern renditions travel with the message so a player can pick
    // the cheap one, but `url` stays a real GIF for <img> and Android.
    mp4: originOf(images?.preview?.mp4) || originOf(images?.original_mp4?.mp4) || null,
    webp: originOf(previewRendition?.webp) || null,
    width: Number(previewRendition?.width) || null,
    height: Number(previewRendition?.height) || null,
    pageUrl: originOf(raw.url) || null,
    analytics: analytics
      ? {
          onload: originOf(analytics.onload?.url),
          onclick: originOf(analytics.onclick?.url),
          onsent: originOf(analytics.onsent?.url),
        }
      : null,
  };
}

/** Map a GIPHY payload, keeping its original ordering. */
export function mapGiphyPayload(payload, { offset = 0 } = {}) {
  const status = Number(payload?.meta?.status ?? 200);
  if (status >= 400) {
    return { items: [], next: null, error: `GIPHY returned ${status}.` };
  }
  const raw = Array.isArray(payload?.data) ? payload.data : [];
  const items = raw.map(giphyItem).filter(Boolean);
  const total = Number(payload?.pagination?.total_count ?? 0);
  const consumed = offset + raw.length;
  const next = raw.length > 0 && (!total || consumed < total) ? consumed : null;
  return { items, next, error: null };
}

export function mapGiphySuggestions(payload) {
  const list = Array.isArray(payload?.data) ? payload.data : [];
  return list
    .map((entry) => (typeof entry === "string" ? entry : entry?.name))
    .map((name) => normalizeGifQuery(name))
    .filter(Boolean)
    .slice(0, 8);
}

export function mapGiphyTrendingSearches(payload) {
  const list = Array.isArray(payload?.data) ? payload.data : [];
  return list
    .map((entry) => normalizeGifQuery(typeof entry === "string" ? entry : entry?.query))
    .filter(Boolean)
    .slice(0, 10);
}

/* ------------------------------------------------------------------ Tenor */

export const TENOR_BASE = "https://tenor.googleapis.com/v2";

export function tenorEndpoint(kind, { key, clientKey = "cove", query = "", pos = "", limit = 24, locale = "en_US" } = {}) {
  if (!key) throw new Error("Tenor API key is missing.");
  const path = kind === "categories" ? "categories" : kind === "autocomplete" ? "autocomplete" : kind === "search" ? "search" : "featured";
  const url = new URL(`${TENOR_BASE}/${path}`);
  url.searchParams.set("key", key);
  url.searchParams.set("client_key", clientKey);
  url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 50)));
  if (locale) url.searchParams.set("locale", locale);
  if (path === "search" || path === "autocomplete") {
    const q = normalizeGifQuery(query);
    if (!q) throw new Error("A search needs a query.");
    url.searchParams.set("q", q);
  }
  if (path !== "categories" && path !== "autocomplete") {
    url.searchParams.set("contentfilter", TENOR_CONTENT_FILTER);
    url.searchParams.set("media_filter", "tinygif,gif,mp4");
  }
  if (pos) url.searchParams.set("pos", pos);
  return url.href;
}

function tenorItem(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const formats = raw.media_formats ?? {};
  const preview = originOf(formats.tinygif?.url) || originOf(formats.nanogif?.url);
  const url = originOf(formats.gif?.url) || originOf(formats.mediumgif?.url) || preview;
  if (!url) return null;
  const previewFormat = formats.tinygif ?? formats.nanogif ?? formats.gif ?? {};
  return {
    provider: "tenor",
    providerId: String(raw.id),
    id: `tenor:${raw.id}`,
    title: String(raw.content_description ?? raw.title ?? "").slice(0, 160),
    preview,
    url,
    mp4: originOf(formats.mp4?.url) || null,
    webp: originOf(formats.tinywebp?.url) || null,
    width: Number(previewFormat.dims?.[0]) || null,
    height: Number(previewFormat.dims?.[1]) || null,
    pageUrl: originOf(raw.itemurl) || null,
    analytics: null,
  };
}

export function mapTenorPayload(payload) {
  if (payload?.error) {
    const message = payload.error?.message || payload.error?.status || "Tenor returned an error.";
    return { items: [], next: null, error: String(message).slice(0, 160) };
  }
  const raw = Array.isArray(payload?.results) ? payload.results : [];
  const items = raw.map(tenorItem).filter(Boolean);
  const next = typeof payload?.next === "string" && payload.next.length > 0 ? payload.next : null;
  return { items, next, error: null };
}

export function mapTenorSuggestions(payload) {
  const list = Array.isArray(payload?.results) ? payload.results : [];
  return list
    .map((entry) => normalizeGifQuery(entry))
    .filter(Boolean)
    .slice(0, 8);
}

/* ----------------------------------------------------------------- shared */

/** Remove duplicates while keeping the first (highest-ranked) occurrence. */
export function dedupeGifItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const key = item.providerId ? `${item.provider}:${item.providerId}` : `url:${item.url}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function mergeGifSections(sections) {
  const out = [];
  for (const section of Array.isArray(sections) ? sections : []) {
    for (const item of dedupeGifItems(section?.items)) out.push(item);
  }
  return dedupeGifItems(out);
}

export function gifMediaFromItem(item) {
  return {
    kind: "gif",
    name: item.title || "GIF",
    url: item.url,
    preview: item.preview || item.url,
    mp4: item.mp4 || undefined,
    webp: item.webp || undefined,
    width: item.width || undefined,
    height: item.height || undefined,
    provider: item.provider,
    providerId: item.providerId,
    pageUrl: item.pageUrl || undefined,
    analytics: item.analytics || undefined,
  };
}

/**
 * Fire one of GIPHY's action-registration pingbacks. These are the provider's
 * own analytics URLs, so they are requested as-is, once per action.
 */
export function registerGifAction(item, action, fetchImpl = globalThis.fetch) {
  const url = originOf(item?.analytics?.[action]);
  if (!url || typeof fetchImpl !== "function") return;
  try {
    fetchImpl(url, { mode: "no-cors", keepalive: true, credentials: "omit" }).catch(() => undefined);
  } catch {
    /* analytics must never break the picker */
  }
}

/** Tiny TTL cache so repeat queries and tab switches do not burn API quota. */
export function createGifCache({ ttlMs = 120000, max = 48 } = {}) {
  const store = new Map();
  return {
    get(key) {
      const hit = store.get(key);
      if (!hit) return null;
      if (Date.now() - hit.at > ttlMs) {
        store.delete(key);
        return null;
      }
      // Refresh recency for a cheap LRU eviction.
      store.delete(key);
      store.set(key, hit);
      return hit.value;
    },
    set(key, value) {
      store.delete(key);
      store.set(key, { at: Date.now(), value });
      while (store.size > max) store.delete(store.keys().next().value);
      return value;
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}

export function gifCacheKey(provider, kind, query, cursor = "") {
  return `${provider}|${kind}|${normalizeGifQuery(query).toLowerCase()}|${cursor}`;
}

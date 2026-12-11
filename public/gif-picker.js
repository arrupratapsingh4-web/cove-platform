/**
 * Cove GIF picker (web).
 *
 * A single picker component used by the space composer and the DM composer.
 * It talks to GIPHY and Tenor directly from the browser — GIPHY's API requires
 * its search calls to be made client-side — and talks to Cove only for the
 * provider configuration (`/api/gif-config`).
 *
 * Guarantees that matter:
 *   - an active search only ever renders results for that exact query;
 *   - trending is requested only when the search field is empty;
 *   - a failed provider shows its error, never a substitute feed;
 *   - the Tenor tab is hidden unless a legacy Tenor key is configured;
 *   - provider relevance order is preserved and duplicates are dropped;
 *   - requests are debounced, cancelled and cached; tiles lazy-load.
 */

import {
  GIF_ATTRIBUTION,
  GIF_CATEGORIES,
  GIF_PROVIDER_IDS,
  createGifCache,
  dedupeGifItems,
  gifCacheKey,
  gifMediaFromItem,
  gifProviderLabel,
  giphyEndpoint,
  giphySuggestionsEndpoint,
  giphyTrendingSearchesEndpoint,
  mapGiphyPayload,
  mapGiphySuggestions,
  mapGiphyTrendingSearches,
  mapTenorPayload,
  mapTenorSuggestions,
  normalizeGifQuery,
  registerGifAction,
  tenorEndpoint,
} from "./gif-core.js";

const RECENT_KEY = "cove.gif.recent.v1";
const CONFIG_TTL_MS = 5 * 60 * 1000;
const PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 300;
const SUGGEST_DEBOUNCE_MS = 220;

function readRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(raw) ? raw.map(normalizeGifQuery).filter(Boolean).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function writeRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    /* storage may be disabled */
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function localeCode() {
  const raw = String(navigator.language || "en").replace("-", "_");
  return /^[a-z]{2}(_[A-Z]{2})?$/.test(raw) ? raw : "en_US";
}

function providerErrorMessage(provider, status) {
  const label = gifProviderLabel(provider);
  if (status === 401 || status === 403) return `${label} rejected the API key.`;
  if (status === 429) return `${label} rate limit reached. Try again shortly.`;
  if (status >= 500) return `${label} is having trouble right now.`;
  return `${label} returned ${status}.`;
}

function emptySection() {
  return { items: [], cursor: null, loading: false, loadingMore: false, error: null, more: false, started: false };
}

export function createGifPicker({
  root,
  platform = "web",
  loadConfig,
  onPick,
  onSaveKey = null,
  onRequestClose = null,
  tools = {},
}) {
  const cache = createGifCache({ ttlMs: 120000, max: 48 });
  const state = {
    query: "",
    tab: "all",
    config: null,
    configAt: 0,
    configError: null,
    seq: 0,
    sections: { giphy: emptySection(), tenor: emptySection() },
    suggestions: [],
    suggestionSeq: 0,
    recent: readRecent(),
    trendingSearches: [],
    activeCategory: "",
    loadingConfig: false,
    sent: new Set(),
  };
  const controllers = { giphy: null, tenor: null };
  const frames = {};
  let searchTimer = null;
  let suggestTimer = null;
  let initialized = false;

  /* ------------------------------------------------------------------ DOM */

  const shell = el("div", "gifp");
  shell.setAttribute("role", "dialog");
  shell.setAttribute("aria-label", "GIF picker");

  const searchBar = el("div", "gifp__bar");
  const input = el("input", "gifp__input");
  input.type = "search";
  input.placeholder = "Search GIPHY and Tenor";
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Search GIFs");
  const clearBtn = el("button", "gifp__clear is-hidden", "✕");
  clearBtn.type = "button";
  clearBtn.setAttribute("aria-label", "Clear GIF search");
  const searchWrap = el("div", "gifp__searchwrap");
  searchWrap.append(el("span", "gifp__searchicon", "⌕"), input, clearBtn);
  searchBar.append(searchWrap);

  const suggestions = el("div", "gifp__suggest is-hidden");
  suggestions.setAttribute("role", "listbox");

  const tabs = el("div", "gifp__tabs");
  tabs.setAttribute("role", "tablist");
  const tabButtons = {};
  for (const id of ["all", ...GIF_PROVIDER_IDS]) {
    const label = id === "all" ? "All" : gifProviderLabel(id);
    const btn = el("button", "gifp__tab", label);
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.dataset.tab = id;
    btn.addEventListener("click", () => {
      if (state.tab === id) return;
      state.tab = id;
      render();
      ensureLoaded();
    });
    tabButtons[id] = btn;
    tabs.append(btn);
  }

  const chips = el("div", "gifp__chips");
  chips.setAttribute("aria-label", "GIF categories");
  const chipButtons = new Map();
  for (const category of GIF_CATEGORIES) {
    const chip = el("button", "gifp__chip", category.label);
    chip.type = "button";
    chip.dataset.category = category.id;
    chip.addEventListener("click", () => {
      state.activeCategory = category.id;
      setQuery(category.query, { fromCategory: true });
    });
    chipButtons.set(category.id, chip);
    chips.append(chip);
  }

  const hints = el("div", "gifp__hints");

  const body = el("div", "gifp__body");
  const sectionsHost = el("div", "gifp__sections");
  const empty = el("div", "gifp__empty is-hidden");
  body.append(sectionsHost, empty);

  const toolsRow = el("div", "gifp__tools is-hidden");

  const footer = el("div", "gifp__footer");
  const attribution = el("div", "gifp__attribution");
  const giphyMark = el("a", "gifp__powered", GIF_ATTRIBUTION.giphy.text);
  giphyMark.href = GIF_ATTRIBUTION.giphy.url;
  giphyMark.target = "_blank";
  giphyMark.rel = "noopener noreferrer";
  const tenorMark = el("a", "gifp__powered", GIF_ATTRIBUTION.tenor.text);
  tenorMark.href = GIF_ATTRIBUTION.tenor.url;
  tenorMark.target = "_blank";
  tenorMark.rel = "noopener noreferrer";
  const footerDot = el("span", "gifp__dot", "·");
  attribution.append(giphyMark, footerDot, tenorMark);
  footer.append(attribution);

  shell.append(searchBar, suggestions, tabs, chips, hints, body, toolsRow, footer);
  root.replaceChildren(shell);

  for (const provider of GIF_PROVIDER_IDS) {
    frames[provider] = createSectionFrame(provider);
    sectionsHost.append(frames[provider].el);
  }

  buildTools();

  /* -------------------------------------------------------------- sections */

  function createSectionFrame(provider) {
    const section = el("section", "gifp__section");
    section.dataset.provider = provider;

    const head = el("div", "gifp__sectionhead");
    const name = el("span", "gifp__sectionname", gifProviderLabel(provider));
    const badge = el("a", "gifp__powered", GIF_ATTRIBUTION[provider].text);
    badge.href = GIF_ATTRIBUTION[provider].url;
    badge.target = "_blank";
    badge.rel = "noopener noreferrer";
    head.append(name, badge);

    const note = el("div", "gifp__note");
    const grid = el("div", "gifp__grid");
    const more = el("button", "gifp__more is-hidden", "Load more");
    more.type = "button";
    more.addEventListener("click", () => loadProvider(provider, { append: true }));

    const sentinel = el("div", "gifp__sentinel");
    section.append(head, note, grid, more, sentinel);

    const frame = { el: section, note, grid, more, sentinel, resetKey: "", rendered: 0, skeleton: false, observer: null };
    if ("IntersectionObserver" in window) {
      frame.observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry?.isIntersecting) return;
          const current = state.sections[provider];
          if (current.more && !current.loadingMore && !current.loading) {
            loadProvider(provider, { append: true });
          }
        },
        { root: body, rootMargin: "160px" },
      );
      frame.observer.observe(sentinel);
    }
    return frame;
  }

  function visibleProviders() {
    const ids = state.tab === "all" ? GIF_PROVIDER_IDS.slice() : [state.tab];
    return ids.filter((provider) => provider !== "tenor" || tenorConfigured());
  }

  function providerConfig(provider) {
    return state.config?.providers?.[provider] ?? null;
  }

  /** Tenor's public API ended; its tab shows only for a legacy key. */
  function tenorConfigured() {
    const cfg = providerConfig("tenor");
    return !cfg || cfg.enabled;
  }

  function searchTargetsLabel() {
    return GIF_PROVIDER_IDS.filter((provider) => providerConfig(provider)?.enabled)
      .map(gifProviderLabel)
      .join(" and ");
  }

  /* ---------------------------------------------------------------- tools */

  function buildTools() {
    toolsRow.replaceChildren();
    const showLink = Boolean(tools.link);
    const showUpload = Boolean(tools.upload);
    const showKey = Boolean(tools.spaceKey) && Boolean(onSaveKey);
    if (!showLink && !showUpload && !showKey) {
      toolsRow.classList.add("is-hidden");
      return;
    }
    toolsRow.classList.remove("is-hidden");

    if (showLink) {
      const row = el("div", "gifp__toolrow");
      const link = el("input", "gifp__toolinput");
      link.type = "url";
      link.placeholder = "Paste a GIF link";
      link.autocomplete = "off";
      link.setAttribute("aria-label", "Paste a GIF link");
      const add = el("button", "gifp__toolbtn", "Add");
      add.type = "button";
      const submit = () => addGifLink(link.value.trim(), link);
      add.addEventListener("click", submit);
      link.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        submit();
      });
      row.append(link, add);
      toolsRow.append(row);
    }

    if (showUpload) {
      const row = el("div", "gifp__toolrow");
      const upload = el("button", "gifp__toolbtn", "Upload a GIF from this device");
      upload.type = "button";
      upload.addEventListener("click", () => {
        if (typeof tools.onUpload === "function") tools.onUpload();
      });
      row.append(upload);
      toolsRow.append(row);
    }

    if (showKey) {
      const row = el("div", "gifp__toolrow gifp__toolrow--key is-hidden");
      row.dataset.role = "key";
      const keyInput = el("input", "gifp__toolinput");
      keyInput.type = "text";
      keyInput.placeholder = "GIPHY API key for this space";
      keyInput.autocomplete = "off";
      keyInput.setAttribute("aria-label", "GIPHY API key for this space");
      const save = el("button", "gifp__toolbtn", "Save");
      save.type = "button";
      const commit = async () => {
        const key = keyInput.value.trim();
        save.disabled = true;
        try {
          await onSaveKey(key);
          keyInput.value = "";
          state.config = null;
          state.configAt = 0;
          cache.clear();
          row.classList.add("is-hidden");
          await ensureConfig();
          resetSections();
          ensureLoaded();
        } catch (error) {
          showEmpty(error.message || "Could not save that key.");
        } finally {
          save.disabled = false;
        }
      };
      save.addEventListener("click", commit);
      keyInput.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        commit();
      });
      row.append(keyInput, save);
      toolsRow.append(row);
    }
  }

  async function addGifLink(value, linkInput) {
    if (!value) return;
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      showEmpty("That does not look like a link.");
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      showEmpty("GIF links start with http:// or https://.");
      return;
    }
    const usable = await new Promise((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve(true);
      probe.onerror = () => resolve(false);
      probe.src = parsed.href;
    });
    if (!usable) {
      showEmpty("That link is not an image this browser can show.");
      return;
    }
    const tail = parsed.pathname.split("/").filter(Boolean).pop() || "gif";
    let name = tail;
    try {
      name = decodeURIComponent(tail);
    } catch {
      name = tail;
    }
    linkInput.value = "";
    pickItem({ kind: "gif", name, url: parsed.href, preview: parsed.href, provider: "link" });
  }

  /* --------------------------------------------------------------- config */

  async function ensureConfig(force = false) {
    if (!force && state.config && Date.now() - state.configAt < CONFIG_TTL_MS) return state.config;
    if (state.loadingConfig) return state.config;
    state.loadingConfig = true;
    try {
      const data = await loadConfig({ platform, locale: localeCode() });
      state.config = normalizeConfig(data);
      state.configAt = Date.now();
      state.configError = null;
      applyToolsVisibility();
      render();
      return state.config;
    } catch (error) {
      state.configError = error?.message || "Could not load GIF settings.";
      render();
      return null;
    } finally {
      state.loadingConfig = false;
    }
  }

  function normalizeConfig(data) {
    const providers = {};
    for (const provider of GIF_PROVIDER_IDS) {
      const raw = data?.providers?.[provider] ?? {};
      providers[provider] = {
        enabled: Boolean(raw.enabled && raw.key),
        key: raw.key || "",
        clientKey: raw.clientKey || "cove",
        reason: raw.reason || "",
        note: raw.note || "",
        keySource: raw.keySource || "",
      };
    }
    return {
      providers,
      canConfigure: Boolean(data?.canConfigure),
      hasSpaceKey: Boolean(data?.hasSpaceKey),
      attribution: data?.attribution || GIF_ATTRIBUTION,
      categories: Array.isArray(data?.categories) && data.categories.length ? data.categories : GIF_CATEGORIES,
    };
  }

  function applyToolsVisibility() {
    const keyRow = toolsRow.querySelector('[data-role="key"]');
    if (!keyRow) return;
    const canUse = Boolean(state.config?.canConfigure);
    keyRow.classList.toggle("is-hidden", !canUse);
  }

  /* --------------------------------------------------------------- search */

  function setQuery(rawQuery, { fromCategory = false, immediate = false } = {}) {
    const query = normalizeGifQuery(rawQuery);
    if (!fromCategory) state.activeCategory = "";
    clearTimeout(searchTimer);
    const run = () => {
      if (query === state.query) {
        render();
        return;
      }
      state.query = query;
      if (query) rememberSearch(query);
      resetSections();
      render();
      ensureLoaded();
    };
    if (immediate) run();
    else searchTimer = setTimeout(run, SEARCH_DEBOUNCE_MS);
  }

  function rememberSearch(query) {
    state.recent = [query, ...state.recent.filter((item) => item.toLowerCase() !== query.toLowerCase())].slice(0, 8);
    writeRecent(state.recent);
  }

  function resetSections() {
    for (const provider of GIF_PROVIDER_IDS) {
      controllers[provider]?.abort();
      controllers[provider] = null;
      state.sections[provider] = emptySection();
      frames[provider].resetKey = "";
      frames[provider].rendered = 0;
      frames[provider].skeleton = false;
    }
    state.seq += 1;
    hideSuggestions();
  }

  function ensureLoaded() {
    for (const provider of visibleProviders()) {
      const cfg = providerConfig(provider);
      if (!cfg) continue;
      if (!cfg.enabled) {
        state.sections[provider].started = true;
        state.sections[provider].error = cfg.reason || "Not configured.";
        render();
        continue;
      }
      if (!state.sections[provider].started) loadProvider(provider, { append: false });
    }
  }

  async function loadProvider(provider, { append }) {
    const cfg = providerConfig(provider);
    const section = state.sections[provider];
    if (!cfg?.enabled || !section) return;
    if (append && (!section.more || section.loadingMore || section.loading)) return;
    if (!append && section.loading) return;

    const kind = state.query ? "search" : "trending";
    const cursor = append ? section.cursor : null;
    const cacheKey = gifCacheKey(provider, kind, state.query, cursor == null ? "" : String(cursor));
    const seq = state.seq;

    section.started = true;
    if (append) section.loadingMore = true;
    else section.loading = true;
    section.error = null;
    render();

    const cached = cache.get(cacheKey);
    if (cached) {
      applyPage(provider, cached, append);
      return;
    }

    controllers[provider]?.abort();
    const controller = new AbortController();
    controllers[provider] = controller;
    const timeout = setTimeout(() => controller.abort(), 9000);

    try {
      let url;
      if (provider === "giphy") {
        url = kind === "search"
          ? giphyEndpoint("search", { key: cfg.key, query: state.query, offset: Number(cursor ?? 0), limit: PAGE_SIZE, lang: localeCode().slice(0, 2) })
          : giphyEndpoint("trending", { key: cfg.key, offset: Number(cursor ?? 0), limit: PAGE_SIZE, lang: localeCode().slice(0, 2) });
      } else {
        url = tenorEndpoint(kind, {
          key: cfg.key,
          clientKey: cfg.clientKey,
          query: state.query,
          pos: cursor ?? "",
          limit: PAGE_SIZE,
          locale: localeCode(),
        });
      }

      const response = await fetch(url, { signal: controller.signal, credentials: "omit", cache: "default" });
      if (!response.ok) {
        const error = new Error(providerErrorMessage(provider, response.status));
        error.status = response.status;
        throw error;
      }
      const payload = await response.json();
      const mapped = provider === "giphy" ? mapGiphyPayload(payload, { offset: Number(cursor ?? 0) }) : mapTenorPayload(payload);
      if (mapped.error) throw new Error(mapped.error);

      const page = {
        items: dedupeGifItems(mapped.items),
        next: mapped.next,
        query: state.query,
        kind,
      };
      cache.set(cacheKey, page);
      if (seq !== state.seq) return;
      applyPage(provider, page, append);
    } catch (error) {
      if (seq !== state.seq) return;
      if (error?.name === "AbortError") {
        // A newer query replaced this one; leave the section to the newer load.
        if (controllers[provider] === controller) {
          section.loading = false;
          section.loadingMore = false;
          render();
        }
        return;
      }
      section.loading = false;
      section.loadingMore = false;
      section.error = error?.message || `${gifProviderLabel(provider)} did not respond.`;
      section.more = false;
      render();
    } finally {
      clearTimeout(timeout);
      if (controllers[provider] === controller) controllers[provider] = null;
    }
  }

  function applyPage(provider, page, append) {
    const section = state.sections[provider];
    section.loading = false;
    section.loadingMore = false;
    const incoming = page.items;
    section.items = append ? dedupeGifItems([...section.items, ...incoming]) : incoming;
    section.cursor = page.next;
    section.more = Boolean(page.next) && incoming.length > 0;
    section.error = null;
    render();
  }

  /* ---------------------------------------------------------- suggestions */

  function hideSuggestions() {
    state.suggestions = [];
    state.suggestionSeq += 1;
    suggestions.classList.add("is-hidden");
    suggestions.replaceChildren();
  }

  function scheduleSuggestions() {
    clearTimeout(suggestTimer);
    const query = normalizeGifQuery(input.value);
    if (query.length < 2) {
      hideSuggestions();
      return;
    }
    suggestTimer = setTimeout(() => loadSuggestions(query), SUGGEST_DEBOUNCE_MS);
  }

  async function loadSuggestions(query) {
    const seq = ++state.suggestionSeq;
    const collected = [];
    const jobs = [];
    for (const provider of GIF_PROVIDER_IDS) {
      const cfg = providerConfig(provider);
      if (!cfg?.enabled) continue;
      if (provider === "giphy") {
        jobs.push(
          fetch(giphySuggestionsEndpoint({ key: cfg.key, query }), { credentials: "omit" })
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => mapGiphySuggestions(json))
            .catch(() => []),
        );
      } else {
        jobs.push(
          fetch(tenorEndpoint("autocomplete", { key: cfg.key, clientKey: cfg.clientKey, query, limit: 8, locale: localeCode() }), { credentials: "omit" })
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => mapTenorSuggestions(json))
            .catch(() => []),
        );
      }
    }
    if (!jobs.length) return;
    for (const list of await Promise.all(jobs)) {
      for (const item of list) {
        if (!collected.some((existing) => existing.toLowerCase() === item.toLowerCase())) collected.push(item);
      }
    }
    if (seq !== state.suggestionSeq) return;
    state.suggestions = collected.slice(0, 8);
    renderSuggestions();
  }

  function renderSuggestions() {
    if (!state.suggestions.length) {
      suggestions.classList.add("is-hidden");
      suggestions.replaceChildren();
      return;
    }
    suggestions.replaceChildren();
    state.suggestions.forEach((text) => {
      const row = el("button", "gifp__suggestion", text);
      row.type = "button";
      row.setAttribute("role", "option");
      row.addEventListener("click", () => {
        input.value = text;
        setQuery(text, { immediate: true });
        hideSuggestions();
        input.focus();
      });
      suggestions.append(row);
    });
    suggestions.classList.remove("is-hidden");
  }

  /* ---------------------------------------------------------------- hints */

  function renderHints() {
    hints.replaceChildren();
    if (state.query) {
      hints.classList.add("is-hidden");
      return;
    }
    hints.classList.remove("is-hidden");

    if (state.recent.length) {
      const block = el("div", "gifp__hintblock");
      block.append(el("span", "gifp__hinttitle", "Recent searches"));
      const row = el("div", "gifp__hintrow");
      for (const text of state.recent) {
        const chip = el("button", "gifp__chip gifp__chip--soft", text);
        chip.type = "button";
        chip.addEventListener("click", () => {
          input.value = text;
          setQuery(text, { immediate: true });
        });
        row.append(chip);
      }
      block.append(row);
      hints.append(block);
    }

    if (state.trendingSearches.length) {
      const block = el("div", "gifp__hintblock");
      block.append(el("span", "gifp__hinttitle", "Trending searches"));
      const row = el("div", "gifp__hintrow");
      for (const text of state.trendingSearches) {
        const chip = el("button", "gifp__chip gifp__chip--soft", text);
        chip.type = "button";
        chip.addEventListener("click", () => {
          input.value = text;
          setQuery(text, { immediate: true });
        });
        row.append(chip);
      }
      block.append(row);
      hints.append(block);
    }
  }

  async function loadTrendingSearches() {
    const cfg = providerConfig("giphy");
    if (!cfg?.enabled) return;
    const cacheKey = "giphy|trendingSearches||";
    const cached = cache.get(cacheKey);
    if (cached) {
      state.trendingSearches = cached;
      renderHints();
      return;
    }
    try {
      const response = await fetch(giphyTrendingSearchesEndpoint({ key: cfg.key }), { credentials: "omit" });
      if (!response.ok) return;
      const list = mapGiphyTrendingSearches(await response.json());
      cache.set(cacheKey, list);
      state.trendingSearches = list;
      renderHints();
    } catch {
      /* trending searches are optional; the categories still work */
    }
  }

  /* ----------------------------------------------------------------- view */

  function render() {
    if (state.tab === "tenor" && !tenorConfigured()) state.tab = "all";
    for (const [id, btn] of Object.entries(tabButtons)) {
      const active = state.tab === id;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      const shown = id !== "tenor" || tenorConfigured();
      btn.classList.toggle("is-hidden", !shown);
      btn.setAttribute("aria-hidden", shown ? "false" : "true");
    }
    const tenorShown = tenorConfigured();
    tenorMark.classList.toggle("is-hidden", !tenorShown);
    footerDot.classList.toggle("is-hidden", !tenorShown);
    if (!state.config) {
      input.placeholder = "Search GIPHY and Tenor";
    } else {
      const targets = searchTargetsLabel();
      input.placeholder = targets ? `Search ${targets}` : "Search GIFs";
    }
    for (const [id, chip] of chipButtons) {
      chip.classList.toggle("is-active", state.activeCategory === id);
      chip.setAttribute("aria-pressed", state.activeCategory === id ? "true" : "false");
    }
    clearBtn.classList.toggle("is-hidden", !input.value);
    renderHints();

    const visible = visibleProviders();
    for (const provider of GIF_PROVIDER_IDS) {
      const frame = frames[provider];
      const shown = visible.includes(provider);
      frame.el.classList.toggle("is-hidden", !shown);
      if (shown) renderSection(provider, frame);
    }
    renderEmpty();
    applyToolsVisibility();
  }

  function renderSection(provider, frame) {
    const section = state.sections[provider];
    const cfg = providerConfig(provider);
    const cacheKey = `${state.query}|${state.query ? "search" : "trending"}`;

    if (!cfg) {
      frame.note.textContent = state.loadingConfig ? "Loading GIF settings…" : state.configError || "GIF settings are unavailable.";
      frame.note.hidden = false;
      frame.grid.replaceChildren();
      frame.more.classList.add("is-hidden");
      frame.rendered = 0;
      frame.resetKey = "";
      return;
    }

    if (!cfg.enabled) {
      frame.note.textContent = cfg.reason || "This provider is not configured.";
      frame.note.hidden = false;
      frame.grid.replaceChildren();
      frame.more.classList.add("is-hidden");
      frame.rendered = 0;
      frame.resetKey = "";
      return;
    }

    if (frame.resetKey !== cacheKey) {
      frame.grid.replaceChildren();
      frame.rendered = 0;
      frame.resetKey = cacheKey;
      frame.skeleton = false;
    }

    const error = section.error;
    frame.note.hidden = !error;
    frame.note.textContent = error || "";
    frame.note.classList.toggle("gifp__note--error", Boolean(error));

    if (!section.items.length && section.loading) {
      if (!frame.skeleton) {
        frame.grid.replaceChildren();
        for (let i = 0; i < 6; i += 1) frame.grid.append(el("div", "gifp__tile gifp__tile--skeleton"));
        frame.skeleton = true;
      }
      frame.more.classList.add("is-hidden");
      return;
    }

    if (frame.skeleton) {
      frame.grid.replaceChildren();
      frame.rendered = 0;
      frame.skeleton = false;
    }

    if (section.items.length !== frame.rendered) {
      appendTiles(frame, section.items.slice(frame.rendered));
      frame.rendered = section.items.length;
    }

    frame.more.classList.toggle("is-hidden", !section.more);
    frame.more.disabled = section.loadingMore;
    frame.more.textContent = section.loadingMore ? "Loading…" : "Load more";
  }

  function appendTiles(frame, items) {
    for (const item of items) {
      const tile = el("button", "gifp__tile");
      tile.type = "button";
      tile.title = item.title || "Send GIF";
      tile.setAttribute("aria-label", `Send GIF${item.title ? `: ${item.title}` : ""} from ${gifProviderLabel(item.provider)}`);
      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.src = item.preview || item.url;
      img.alt = item.title || "";
      tile.append(img);
      tile.addEventListener("click", () => pickItem(item));
      if ("IntersectionObserver" in window && item.analytics?.onload) {
        const once = new IntersectionObserver((entries, observer) => {
          if (!entries[0]?.isIntersecting) return;
          if (!state.sent.has(`load:${item.id}`)) {
            state.sent.add(`load:${item.id}`);
            registerGifAction(item, "onload");
          }
          observer.disconnect();
        });
        once.observe(tile);
      }
      frame.grid.append(tile);
    }
  }

  function renderEmpty() {
    empty.classList.add("is-hidden");
    empty.replaceChildren();
    const visible = visibleProviders();
    const configured = visible.filter((provider) => providerConfig(provider)?.enabled);
    if (!configured.length) {
      if (state.loadingConfig) return;
      showEmpty(
        state.configError ||
          "GIF search is not set up yet. Add a GIPHY API key to enable search and trending.",
      );
      return;
    }
    if (!state.query) return;

    const sections = configured.map((provider) => state.sections[provider]);
    const busy = sections.some((section) => section.loading || section.loadingMore);
    const failed = sections.filter((section) => section.error).length;
    const hits = sections.reduce((total, section) => total + section.items.length, 0);
    if (busy || hits > 0 || failed === sections.length) return;

    showEmpty(`No GIFs matched “${state.query}”. Try a different word or a category.`);
  }

  function showEmpty(message) {
    empty.replaceChildren();
    const text = el("p", "gifp__emptytitle", message);
    const targets = searchTargetsLabel() || "GIF providers";
    const hint = el(
      "p",
      "gifp__emptysub",
      `Search sends your exact words to ${targets}. Trending GIFs only appear when the search box is empty.`,
    );
    empty.append(text, hint);
    empty.classList.remove("is-hidden");
  }

  function pickItem(item) {
    const media = item.kind === "gif" && item.url && !item.providerId ? item : gifMediaFromItem(item);
    if (item.provider === "giphy") registerGifAction(item, "onclick");
    hideSuggestions();
    state.sent.add(`pick:${item.id}`);
    if (typeof onPick === "function") onPick(media);
  }

  /* --------------------------------------------------------------- events */

  input.addEventListener("input", () => {
    clearBtn.classList.toggle("is-hidden", !input.value);
    scheduleSuggestions();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const next = normalizeGifQuery(input.value);
      if (next === state.query) return;
      state.query = next;
      state.activeCategory = "";
      if (next) rememberSearch(next);
      resetSections();
      render();
      ensureLoaded();
      if (!next) loadTrendingSearches();
    }, SEARCH_DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(searchTimer);
      const next = normalizeGifQuery(input.value);
      clearTimeout(suggestTimer);
      hideSuggestions();
      if (next !== state.query) {
        state.query = next;
        state.activeCategory = "";
        if (next) rememberSearch(next);
        resetSections();
        render();
        ensureLoaded();
      } else {
        ensureLoaded();
      }
      return;
    }
    if (event.key === "Escape") {
      if (!suggestions.classList.contains("is-hidden")) {
        hideSuggestions();
        return;
      }
      if (typeof onRequestClose === "function") onRequestClose();
    }
  });

  clearBtn.addEventListener("click", () => {
    input.value = "";
    clearBtn.classList.add("is-hidden");
    setQuery("", { immediate: true });
    input.focus();
  });

  document.addEventListener("click", (event) => {
    if (!suggestions.contains(event.target) && event.target !== input) hideSuggestions();
  });

  /* ------------------------------------------------------------------ api */

  async function open() {
    if (!initialized) {
      initialized = true;
      await ensureConfig();
      render();
      ensureLoaded();
      loadTrendingSearches();
    } else {
      await ensureConfig();
      render();
      ensureLoaded();
    }
    input.focus({ preventScroll: true });
  }

  return {
    open,
    reset() {
      cache.clear();
      state.config = null;
      state.configAt = 0;
      resetSections();
      initialized = false;
    },
    noteSent(media) {
      if (!media?.analytics) return;
      registerGifAction(media, "onsent");
    },
    get query() {
      return state.query;
    },
  };
}

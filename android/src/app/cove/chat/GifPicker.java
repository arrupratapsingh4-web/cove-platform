package app.cove.chat;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.DialogInterface;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Cove GIF picker.
 *
 * Search, trending, categories, suggestions, pagination and provider tabs are
 * shared behaviour with the web picker. Provider calls go straight from the
 * device to GIPHY (its Search API requires a client-side call), using the
 * Android key from /api/gif-config; the space's own key still wins when set.
 *
 * Trending is only requested while the search field is empty. A failed search
 * reports the failure and stops — it never falls back to unrelated GIFs.
 */
final class GifPicker {

    interface Pick {
        void onPick(JSONObject gifMedia);
    }

    private GifPicker() { }

    static void show(final MainActivity a, final String spaceSlug, final Pick pick) {
        new Instance(a, spaceSlug, pick).open();
    }

    private static final class Section {
        final List<GifProvider.Item> items = new ArrayList<GifProvider.Item>();
        String next = "";
        String error = "";
        boolean loading;
        boolean moreLoading;
        boolean started;

        boolean hasMore() {
            return next != null && next.length() > 0;
        }

        void reset() {
            items.clear();
            next = "";
            error = "";
            loading = false;
            moreLoading = false;
            started = false;
        }
    }

    private static final class Instance {

        private final MainActivity a;
        private final String spaceSlug;
        private final Pick pick;
        private final ExecutorService pool = Executors.newFixedThreadPool(3);

        private final Dialog dialog;
        private final LinearLayout card;
        private EditText search;
        private LinearLayout tabRow;
        private LinearLayout suggestionRow;
        private LinearLayout categoryRow;
        private TextView suggestionLabel;
        private TextView note;
        private ScrollView scroll;
        private LinearLayout content;
        private TextView keyBtn;

        private final Section giphy = new Section();
        private final Section tenor = new Section();

        private JSONObject config;
        private String tab = "all";
        private String query = "";
        private String activeCategory = "";
        private String lastRenderKey = "";
        private int seq = 0;
        private int suggestSeq = 0;
        private Runnable pendingSearch;
        private Runnable pendingSuggest;
        private List<String> trendingSearches = new ArrayList<String>();

        Instance(MainActivity a, String spaceSlug, Pick pick) {
            this.a = a;
            this.spaceSlug = spaceSlug;
            this.pick = pick;
            dialog = new Dialog(a);
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            card = Ui.col(a);
            card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 18)));
            Ui.pad(card, a, 12, 12, 12, 10);
        }

        void open() {
            LinearLayout head = Ui.row(a);
            head.addView(Ui.bold(a, "GIFs", 16f, Ui.TEXT),
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            TextView close = Ui.text(a, "✕", 16f, Ui.MUTED);
            close.setGravity(Gravity.CENTER);
            Ui.minTouchTarget(close, a);
            close.setContentDescription("Close GIF picker");
            close.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) { dialog.dismiss(); }
            });
            head.addView(close);
            card.addView(head);

            search = Ui.input(a, "Search GIPHY and Tenor");
            search.setSingleLine(true);
            search.setContentDescription("Search GIFs");
            LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            sp.topMargin = Ui.dp(a, 8);
            card.addView(search, sp);

            tabRow = Ui.row(a);
            LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tp.topMargin = Ui.dp(a, 8);
            card.addView(tabRow, tp);

            suggestionLabel = Ui.bold(a, "Trending searches", 10.5f, Ui.MUTED);
            suggestionLabel.setPadding(0, Ui.dp(a, 8), 0, Ui.dp(a, 2));
            card.addView(suggestionLabel);
            suggestionRow = Ui.row(a);
            HorizontalScrollView suggestionScroll = new HorizontalScrollView(a);
            suggestionScroll.setHorizontalScrollBarEnabled(false);
            suggestionScroll.addView(suggestionRow);
            card.addView(suggestionScroll);

            categoryRow = Ui.row(a);
            HorizontalScrollView categoryScroll = new HorizontalScrollView(a);
            categoryScroll.setHorizontalScrollBarEnabled(false);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.topMargin = Ui.dp(a, 4);
            categoryScroll.addView(categoryRow);
            card.addView(categoryScroll, cp);

            note = Ui.text(a, "Loading GIFs…", 11.5f, Ui.MUTED);
            note.setPadding(0, Ui.dp(a, 6), 0, Ui.dp(a, 2));
            card.addView(note);

            scroll = new ScrollView(a);
            content = Ui.col(a);
            scroll.addView(content);
            LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 288));
            gp.topMargin = Ui.dp(a, 2);
            card.addView(scroll, gp);

            LinearLayout footer = Ui.row(a);
            LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            fp.topMargin = Ui.dp(a, 8);
            TextView pasteLink = Ui.button(a, "Paste GIF link", Ui.FIELD, Ui.TEXT);
            pasteLink.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) { promptGifLink(a, dialog, pick); }
            });
            footer.addView(pasteLink, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            if (spaceSlug != null && spaceSlug.length() > 0) {
                TextView uploadBtn = Ui.button(a, "Upload GIF", Ui.FIELD, Ui.TEXT);
                LinearLayout.LayoutParams up = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                up.leftMargin = Ui.dp(a, 8);
                uploadBtn.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) { uploadLocalGif(a, spaceSlug, dialog, pick); }
                });
                footer.addView(uploadBtn, up);
            }

            keyBtn = Ui.button(a, "GIPHY key", Ui.FIELD, Ui.ACCENT);
            keyBtn.setVisibility(View.GONE);
            LinearLayout.LayoutParams kp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            kp.leftMargin = Ui.dp(a, 8);
            keyBtn.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    promptGiphyKey(a, spaceSlug, new Runnable() {
                        public void run() { loadConfig(); }
                    });
                }
            });
            footer.addView(keyBtn, kp);
            card.addView(footer, fp);

            search.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
                public void onTextChanged(CharSequence s, int start, int before, int count) { }
                public void afterTextChanged(Editable s) {
                    scheduleSearch();
                    scheduleSuggestions();
                }
            });

            dialog.setOnDismissListener(new DialogInterface.OnDismissListener() {
                public void onDismiss(DialogInterface d) {
                    if (pendingSearch != null) a.handler().removeCallbacks(pendingSearch);
                    if (pendingSuggest != null) a.handler().removeCallbacks(pendingSuggest);
                }
            });

            dialog.setContentView(card);
            dialog.setCanceledOnTouchOutside(true);
            Window w = dialog.getWindow();
            if (w != null) {
                w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
                w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
                WindowManager.LayoutParams attrs = w.getAttributes();
                attrs.dimAmount = 0.6f;
                w.setAttributes(attrs);
                w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                w.setGravity(Gravity.CENTER);
            }
            dialog.show();
            renderTabs();
            renderChips();
            loadConfig();
        }

        /* ------------------------------------------------------------ config */

        private void loadConfig() {
            note.setText("Loading GIF settings…");
            a.api.exec("GET", "/api/gif-config?platform=android", null, spaceSlug, new Api.Done() {
                public void ok(JSONObject body) {
                    config = body;
                    if (keyBtn != null) {
                        keyBtn.setVisibility(body.optBoolean("canConfigure", false) ? View.VISIBLE : View.GONE);
                    }
                    giphy.reset();
                    tenor.reset();
                    renderAll();
                    loadVisible();
                    loadTrendingSearches();
                }

                public void fail(String message, int status) {
                    note.setText(message);
                }
            });
        }

        private JSONObject provider(String id) {
            if (config == null) return null;
            JSONObject providers = config.optJSONObject("providers");
            return providers == null ? null : providers.optJSONObject(id);
        }

        private boolean enabled(String id) {
            JSONObject p = provider(id);
            return p != null && p.optBoolean("enabled", false) && p.optString("key", "").length() > 0;
        }

        /** Tenor's public API ended; its tab shows only for a legacy key. */
        private boolean tenorConfigured() {
            return config == null || enabled("tenor");
        }

        private List<String> visibleProviders() {
            List<String> out = new ArrayList<String>();
            if ("all".equals(tab)) {
                out.add("giphy");
                if (tenorConfigured()) out.add("tenor");
            } else if (!"tenor".equals(tab) || tenorConfigured()) {
                out.add(tab);
            }
            return out;
        }

        /* ------------------------------------------------------------- search */

        private void scheduleSearch() {
            if (pendingSearch != null) a.handler().removeCallbacks(pendingSearch);
            pendingSearch = new Runnable() {
                public void run() { applyQuery(search.getText().toString().trim()); }
            };
            a.handler().postDelayed(pendingSearch, 320);
        }

        private void applyQuery(String raw) {
            String next = raw == null ? "" : raw.replaceAll("\\s+", " ").trim();
            if (next.equals(query)) return;
            query = next;
            activeCategory = "";
            giphy.reset();
            tenor.reset();
            renderAll();
            loadVisible();
            if (query.length() == 0) loadTrendingSearches();
        }

        private void loadVisible() {
            for (String id : visibleProviders()) {
                if (!enabled(id)) continue;
                Section section = "tenor".equals(id) ? tenor : giphy;
                if (!section.started) load(id, false);
            }
        }

        private void load(final String id, final boolean append) {
            final Section section = "tenor".equals(id) ? tenor : giphy;
            final JSONObject p = provider(id);
            if (p == null || !enabled(id)) return;
            if (append && (!section.hasMore() || section.moreLoading)) return;
            if (!append && section.loading) return;

            final int token = ++seq;
            final String requestedQuery = query;
            final String cursor = append ? section.next : "";
            final int offset = cursor.length() > 0 ? parseInt(cursor) : 0;
            section.started = true;
            if (append) section.moreLoading = true;
            else section.loading = true;
            section.error = "";
            renderContent();

            pool.execute(new Runnable() {
                public void run() {
                    String error = "";
                    GifProvider.Page page = null;
                    try {
                        String url;
                        if ("tenor".equals(id)) {
                            url = GifProvider.tenorUrl(p.optString("key", ""), p.optString("clientKey", "cove"),
                                    requestedQuery, cursor, 24);
                        } else {
                            url = GifProvider.giphyUrl(p.optString("key", ""), requestedQuery, offset, 24);
                        }
                        String body = GifProvider.get(url);
                        page = "tenor".equals(id) ? GifProvider.parseTenor(body) : GifProvider.parseGiphy(body, offset);
                        error = page == null ? "GIF search failed." : page.error;
                    } catch (Exception failure) {
                        error = failure.getMessage() == null ? "GIF search failed." : failure.getMessage();
                    }
                    final GifProvider.Page result = page;
                    final String failure = error;
                    a.handler().post(new Runnable() {
                        public void run() {
                            if (!dialog.isShowing() || token != seq) return;
                            section.loading = false;
                            section.moreLoading = false;
                            if (failure != null && failure.length() > 0) {
                                section.error = failure;
                                section.next = "";
                                renderContent();
                                renderStatus();
                                return;
                            }
                            section.next = result == null ? "" : result.next;
                            if (result != null) {
                                if (append) section.items.addAll(result.items);
                                else {
                                    section.items.clear();
                                    section.items.addAll(result.items);
                                }
                            }
                            section.error = "";
                            renderContent();
                            renderStatus();
                        }
                    });
                }
            });
        }

        /* -------------------------------------------------------- suggestions */

        private void scheduleSuggestions() {
            if (pendingSuggest != null) a.handler().removeCallbacks(pendingSuggest);
            pendingSuggest = new Runnable() {
                public void run() { loadSuggestions(); }
            };
            a.handler().postDelayed(pendingSuggest, 240);
        }

        private void loadSuggestions() {
            final String partial = search.getText().toString().replaceAll("\\s+", " ").trim();
            final JSONObject p = provider("giphy");
            if (partial.length() < 2 || p == null || !enabled("giphy")) {
                if (partial.length() < 2) renderSuggestions(trendingSearches, "Trending searches");
                return;
            }
            final int token = ++suggestSeq;
            pool.execute(new Runnable() {
                public void run() {
                    List<String> out = new ArrayList<String>();
                    try {
                        String body = GifProvider.get(GifProvider.giphySuggestionsUrl(p.optString("key", ""), partial));
                        out = GifProvider.parseSuggestions(body);
                    } catch (Exception ignored) { }
                    final List<String> suggestions = out;
                    a.handler().post(new Runnable() {
                        public void run() {
                            if (!dialog.isShowing() || token != suggestSeq) return;
                            renderSuggestions(suggestions, "Suggestions");
                        }
                    });
                }
            });
        }

        private void loadTrendingSearches() {
            final JSONObject p = provider("giphy");
            if (p == null || !enabled("giphy")) return;
            pool.execute(new Runnable() {
                public void run() {
                    List<String> out = new ArrayList<String>();
                    try {
                        out = GifProvider.parseTrendingSearches(
                                GifProvider.get(GifProvider.giphyTrendingSearchesUrl(p.optString("key", ""))));
                    } catch (Exception ignored) { }
                    final List<String> terms = out;
                    a.handler().post(new Runnable() {
                        public void run() {
                            if (!dialog.isShowing()) return;
                            trendingSearches = terms;
                            if (query.length() == 0) renderSuggestions(terms, "Trending searches");
                        }
                    });
                }
            });
        }

        /* --------------------------------------------------------------- view */

        private void renderAll() {
            renderTabs();
            renderChips();
            renderContent();
            renderStatus();
            if (query.length() == 0) renderSuggestions(trendingSearches, "Trending searches");
        }

        private void renderTabs() {
            if (tabRow == null) return;
            if ("tenor".equals(tab) && !tenorConfigured()) tab = "all";
            if (search != null) search.setHint(tenorConfigured() ? "Search GIPHY and Tenor" : "Search GIPHY");
            tabRow.removeAllViews();
            List<String> ids = new ArrayList<String>();
            List<String> labels = new ArrayList<String>();
            ids.add("all");
            labels.add("All");
            ids.add("giphy");
            labels.add("GIPHY");
            if (tenorConfigured()) {
                ids.add("tenor");
                labels.add("Tenor");
            }
            for (int i = 0; i < ids.size(); i += 1) {
                final String id = ids.get(i);
                TextView button = Ui.button(a, labels.get(i),
                        id.equals(tab) ? 0x338B7CFF : Ui.FIELD,
                        id.equals(tab) ? Ui.TEXT : Ui.MUTED);
                button.setTextSize(11.5f);
                Ui.pad(button, a, 10, 6, 10, 6);
                button.setContentDescription("Show " + labels.get(i) + " GIFs");
                button.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (tab.equals(id)) return;
                        tab = id;
                        renderTabs();
                        renderContent();
                        renderStatus();
                        loadVisible();
                    }
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                if (i > 0) lp.leftMargin = Ui.dp(a, 4);
                tabRow.addView(button, lp);
            }
        }

        private void renderChips() {
            if (categoryRow == null) return;
            categoryRow.removeAllViews();
            JSONArray categories = config == null ? null : config.optJSONArray("categories");
            if (categories == null) return;
            for (int i = 0; i < categories.length(); i += 1) {
                JSONObject category = categories.optJSONObject(i);
                if (category == null) continue;
                final String id = category.optString("id", "");
                final String label = category.optString("label", "");
                final String term = category.optString("query", label);
                TextView chip = Ui.button(a, label,
                        id.equals(activeCategory) ? 0x338B7CFF : Ui.FIELD,
                        id.equals(activeCategory) ? Ui.TEXT : Ui.MUTED);
                chip.setTextSize(11f);
                Ui.pad(chip, a, 9, 5, 9, 5);
                chip.setContentDescription("Search " + label + " GIFs");
                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        activeCategory = id;
                        search.setText(term);
                        search.setSelection(search.getText().length());
                        applyQuery(term);
                        renderChips();
                    }
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.rightMargin = Ui.dp(a, 5);
                categoryRow.addView(chip, lp);
            }
        }

        private void renderSuggestions(List<String> terms, String label) {
            if (suggestionRow == null) return;
            suggestionRow.removeAllViews();
            boolean show = terms != null && terms.size() > 0;
            suggestionLabel.setVisibility(show ? View.VISIBLE : View.GONE);
            if (!show) return;
            suggestionLabel.setText(label);
            for (int i = 0; i < terms.size() && i < 10; i += 1) {
                final String term = terms.get(i);
                TextView chip = Ui.button(a, term, Ui.FIELD, Ui.TEXT);
                chip.setTextSize(11f);
                Ui.pad(chip, a, 9, 5, 9, 5);
                chip.setContentDescription("Search " + term);
                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        search.setText(term);
                        search.setSelection(search.getText().length());
                        applyQuery(term);
                    }
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.rightMargin = Ui.dp(a, 5);
                suggestionRow.addView(chip, lp);
            }
        }

        private void renderContent() {
            if (content == null) return;
            String renderKey = tab + "|" + query;
            boolean sameView = renderKey.equals(lastRenderKey);
            int scrollY = scroll.getScrollY();
            lastRenderKey = renderKey;
            content.removeAllViews();
            for (String id : visibleProviders()) {
                JSONObject p = provider(id);
                String label = "tenor".equals(id) ? "Tenor" : "GIPHY";
                String powered = "tenor".equals(id) ? "Powered by Tenor" : "Powered By GIPHY";

                LinearLayout header = Ui.row(a);
                header.setPadding(0, Ui.dp(a, 6), 0, Ui.dp(a, 2));
                header.addView(Ui.bold(a, label, 10.5f, Ui.MUTED),
                        new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                header.addView(Ui.text(a, powered, 9.5f, Ui.MUTED));
                content.addView(header);

                if (p == null) {
                    content.addView(Ui.text(a, "Loading GIF settings…", 11.5f, Ui.MUTED));
                    continue;
                }
                if (!enabled(id)) {
                    String reason = p.optString("reason", "This provider is not configured.");
                    content.addView(Ui.text(a, reason, 11.5f, Ui.MUTED));
                    continue;
                }

                Section section = "tenor".equals(id) ? tenor : giphy;
                if (section.error.length() > 0) {
                    content.addView(Ui.text(a, section.error, 11.5f, Ui.DANGER));
                    TextView retry = Ui.button(a, "Retry", Ui.FIELD, Ui.TEXT);
                    retry.setTextSize(11f);
                    Ui.pad(retry, a, 9, 5, 9, 5);
                    retry.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            Section target = "tenor".equals(view.getTag()) ? tenor : giphy;
                            target.reset();
                            load((String) view.getTag(), false);
                        }
                    });
                    retry.setTag(id);
                    content.addView(retry);
                    continue;
                }
                if (section.items.isEmpty() && section.loading) {
                    content.addView(Ui.text(a, "Searching…", 11.5f, Ui.MUTED));
                    continue;
                }
                if (section.items.isEmpty()) {
                    content.addView(Ui.text(a, query.length() > 0
                            ? "No GIFs matched \"" + query + "\" on " + label + "."
                            : "Nothing trending right now.", 11.5f, Ui.MUTED));
                    continue;
                }

                LinearLayout row = null;
                for (int i = 0; i < section.items.size(); i += 1) {
                    if (i % 2 == 0) {
                        row = Ui.row(a);
                        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                        rp.bottomMargin = Ui.dp(a, 4);
                        content.addView(row, rp);
                    }
                    row.addView(tile(section.items.get(i)), new LinearLayout.LayoutParams(
                            0, Ui.dp(a, 104), 1f));
                }
                if (section.items.size() % 2 == 1 && row != null) {
                    row.addView(new View(a), new LinearLayout.LayoutParams(0, 1, 1f));
                }

                if (section.hasMore()) {
                    final String providerId = id;
                    TextView more = Ui.button(a, section.moreLoading ? "Loading…" : "Load more", Ui.FIELD, Ui.TEXT);
                    more.setTextSize(11.5f);
                    Ui.pad(more, a, 10, 6, 10, 6);
                    more.setEnabled(!section.moreLoading);
                    more.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) { load(providerId, true); }
                    });
                    LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    mp.topMargin = Ui.dp(a, 4);
                    mp.bottomMargin = Ui.dp(a, 6);
                    content.addView(more, mp);
                }
            }
            final int restore = sameView ? scrollY : 0;
            scroll.post(new Runnable() {
                public void run() { scroll.scrollTo(0, restore); }
            });
        }

        private View tile(final GifProvider.Item item) {
            ImageView cell = new ImageView(a);
            cell.setScaleType(ImageView.ScaleType.CENTER_CROP);
            cell.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 10)));
            cell.setClipToOutline(true);
            cell.setClickable(true);
            cell.setFocusable(true);
            cell.setContentDescription("GIF: " + (item.title.length() > 0 ? item.title : "GIF")
                    + ". Double tap to attach.");
            Ui.loadImage(cell, item.preview.length() > 0 ? item.preview : item.url);
            cell.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    final String action = item.onclick;
                    if (action.length() > 0) {
                        pool.execute(new Runnable() {
                            public void run() { GifProvider.registerAction(action); }
                        });
                    }
                    dialog.dismiss();
                    if (pick != null) pick.onPick(item.toMedia());
                }
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, Ui.dp(a, 104), 1f);
            cell.setLayoutParams(lp);
            return cell;
        }

        private void renderStatus() {
            if (note == null) return;
            if (config == null) {
                note.setText("Loading GIF settings…");
                return;
            }
            boolean anyEnabled = enabled("giphy") || enabled("tenor");
            if (!anyEnabled) {
                JSONObject giphyProvider = provider("giphy");
                note.setText(giphyProvider == null
                        ? "GIF search is not set up yet."
                        : giphyProvider.optString("reason", "GIF search is not set up yet."));
                return;
            }
            if (query.length() > 0) {
                int hits = 0;
                int failures = 0;
                for (String id : visibleProviders()) {
                    Section section = "tenor".equals(id) ? tenor : giphy;
                    hits += section.items.size();
                    if (section.error.length() > 0) failures += 1;
                }
                if (hits == 0 && failures == 0 && !giphy.loading && !tenor.loading) {
                    note.setText("No GIFs matched \"" + query + "\". Try another word or a category.");
                } else {
                    note.setText("Results for \"" + query + "\"");
                }
            } else {
                note.setText("Trending GIFs · Tap any GIF to attach");
            }
        }

        private static int parseInt(String value) {
            try {
                return Integer.parseInt(value);
            } catch (Exception error) {
                return 0;
            }
        }
    }

    /* ------------------------------------------------------------ link/upload */

    private static void promptGifLink(final MainActivity a, final Dialog parent, final Pick pick) {
        final EditText input = Ui.input(a, "https://...image.gif");
        input.setSingleLine(true);
        new AlertDialog.Builder(a)
                .setTitle("Paste GIF or image URL")
                .setView(input)
                .setPositiveButton("Attach", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        String u = input.getText().toString().trim();
                        if (!u.startsWith("http://") && !u.startsWith("https://")) {
                            a.toast("Enter a valid https:// URL.");
                            return;
                        }
                        JSONObject media = new JSONObject();
                        try {
                            media.put("kind", "gif");
                            media.put("url", u);
                            media.put("preview", u);
                            media.put("name", "GIF");
                        } catch (Exception ignored) { }
                        parent.dismiss();
                        if (pick != null) pick.onPick(media);
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static void promptGiphyKey(final MainActivity a, final String slug, final Runnable reload) {
        final EditText input = Ui.input(a, "GIPHY API key (or empty to clear)");
        input.setSingleLine(true);
        new AlertDialog.Builder(a)
                .setTitle("Space GIPHY API Key")
                .setView(input)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        JSONObject payload = new JSONObject();
                        try { payload.put("key", input.getText().toString().trim()); } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/gifs/key", payload, slug, new Api.Done() {
                            public void ok(JSONObject body) {
                                a.toast("GIF key updated.");
                                reload.run();
                            }
                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static void uploadLocalGif(final MainActivity a, final String slug,
                                       final Dialog parent, final Pick pick) {
        a.pickAttachment(new MainActivity.FilePick() {
            public void picked(final String name, String type, byte[] bytes) {
                String mime = type == null || type.length() == 0 ? "image/gif" : type;
                if (!mime.startsWith("image/")) {
                    a.toast("Pick a GIF or image file.");
                    return;
                }
                a.toast("Uploading GIF…");
                a.api.upload("/api/files?space=" + slug, bytes, mime, name, new Api.Done() {
                    public void ok(JSONObject body) {
                        JSONObject file = body.optJSONObject("file");
                        if (file == null) return;
                        try {
                            file.put("kind", "gif");
                            if (!file.has("preview")) file.put("preview", file.optString("url", ""));
                        } catch (Exception ignored) { }
                        if (parent.isShowing()) parent.dismiss();
                        if (pick != null) pick.onPick(file);
                    }
                    public void fail(String message, int status) { a.toast(message); }
                });
            }
        });
    }
}

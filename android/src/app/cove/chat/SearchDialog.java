package app.cove.chat;

import android.app.AlertDialog;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.BackgroundColorSpan;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Native multi-filter message search modal for Spaces, Temporary Conversations, and DMs.
 */
final class SearchDialog {

    interface OnJump {
        void jump(long messageId);
    }

    private static final String[][] TYPE_OPTIONS = {
            {"text", "Text"},
            {"links", "Links"},
            {"images", "Images"},
            {"videos", "Videos"},
            {"files", "Files"},
            {"gifs", "GIFs"},
            {"polls", "Polls"},
    };

    static void show(final MainActivity a, final String scope, final String spaceSlug,
                     final String targetId, final String scopeTitle, final OnJump onJump) {
        final Set<String> activeTypes = new LinkedHashSet<String>();
        final long[] nextCursor = {0L};
        final String[] lastQuery = {""};

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);

        root.addView(Ui.bold(a, "Search: " + scopeTitle, 17f, Ui.TEXT));

        final EditText queryInput = Ui.input(a, "Keyword or \"exact phrase\"…");
        LinearLayout.LayoutParams qLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        qLp.topMargin = Ui.dp(a, 10);
        root.addView(queryInput, qLp);

        final EditText senderInput = Ui.input(a, "Sender name or @username (optional)");
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sLp.topMargin = Ui.dp(a, 8);
        root.addView(senderInput, sLp);

        LinearLayout dateRow = Ui.row(a);
        LinearLayout.LayoutParams drLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        drLp.topMargin = Ui.dp(a, 8);
        final EditText fromInput = Ui.input(a, "From YYYY-MM-DD");
        final EditText toInput = Ui.input(a, "To YYYY-MM-DD");
        LinearLayout.LayoutParams d1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        d1.rightMargin = Ui.dp(a, 6);
        dateRow.addView(fromInput, d1);
        dateRow.addView(toInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(dateRow, drLp);

        HorizontalScrollView chipScroll = new HorizontalScrollView(a);
        chipScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout chipRow = Ui.row(a);
        LinearLayout.LayoutParams csLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        csLp.topMargin = Ui.dp(a, 10);
        chipScroll.addView(chipRow);
        root.addView(chipScroll, csLp);

        for (final String[] opt : TYPE_OPTIONS) {
            final TextView chip = Ui.button(a, opt[1], Ui.FIELD, Ui.TEXT);
            chip.setTextSize(12f);
            Ui.pad(chip, a, 10, 6, 10, 6);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 6);
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    if (activeTypes.contains(opt[0])) {
                        activeTypes.remove(opt[0]);
                        chip.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 10)));
                        chip.setTextColor(Ui.TEXT);
                    } else {
                        activeTypes.add(opt[0]);
                        chip.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 10)));
                        chip.setTextColor(Ui.ON_ACCENT);
                    }
                }
            });
            chipRow.addView(chip, cp);
        }

        LinearLayout btnRow = Ui.row(a);
        LinearLayout.LayoutParams brLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        brLp.topMargin = Ui.dp(a, 10);
        final TextView searchBtn = Ui.button(a, "Search", Ui.ACCENT, Ui.ON_ACCENT);
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        sbLp.rightMargin = Ui.dp(a, 8);
        btnRow.addView(searchBtn, sbLp);
        TextView clearBtn = Ui.button(a, "Clear", Ui.FIELD, Ui.TEXT);
        btnRow.addView(clearBtn);
        root.addView(btnRow, brLp);

        final TextView status = Ui.text(a, "Filter by keyword, \"exact phrase\", sender, dates, or type.", 12f, Ui.MUTED);
        LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stLp.topMargin = Ui.dp(a, 8);
        root.addView(status, stLp);

        ScrollView resultsScroll = new ScrollView(a);
        final LinearLayout resultsBox = Ui.col(a);
        resultsScroll.addView(resultsBox, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams rsLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 300));
        rsLp.topMargin = Ui.dp(a, 8);
        root.addView(resultsScroll, rsLp);

        final TextView moreBtn = Ui.button(a, "Load more results", Ui.FIELD, Ui.ACCENT);
        moreBtn.setVisibility(View.GONE);
        LinearLayout.LayoutParams mbLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        mbLp.topMargin = Ui.dp(a, 8);
        root.addView(moreBtn, mbLp);

        final AlertDialog dialog = new AlertDialog.Builder(a)
                .setView(root)
                .setNegativeButton("Close", null)
                .create();

        final Runnable[] execSearch = new Runnable[1];
        final boolean[] appendFlag = {false};

        execSearch[0] = new Runnable() {
            public void run() {
                final boolean append = appendFlag[0];
                if (!append) {
                    nextCursor[0] = 0L;
                    resultsBox.removeAllViews();
                }
                final String q = queryInput.getText().toString().trim();
                lastQuery[0] = q;
                String sender = senderInput.getText().toString().trim();
                long fromMs = parseDateMs(fromInput.getText().toString().trim(), false);
                long toMs = parseDateMs(toInput.getText().toString().trim(), true);

                StringBuilder path = new StringBuilder("/api/search?scope=");
                path.append(enc(scope));
                if ("space".equals(scope)) path.append("&space=").append(enc(targetId));
                else if ("dm".equals(scope)) path.append("&conversation=").append(enc(targetId));
                else if ("temp".equals(scope)) {
                    path.append("&space=").append(enc(spaceSlug));
                    path.append("&tempConversation=").append(enc(targetId));
                }
                if (q.length() > 0) path.append("&q=").append(enc(q));
                if (sender.length() > 0) path.append("&sender=").append(enc(sender));
                if (fromMs > 0) path.append("&from=").append(fromMs);
                if (toMs > 0) path.append("&to=").append(toMs);
                if (!activeTypes.isEmpty()) {
                    StringBuilder typesCsv = new StringBuilder();
                    for (String t : activeTypes) {
                        if (typesCsv.length() > 0) typesCsv.append(",");
                        typesCsv.append(t);
                    }
                    path.append("&types=").append(enc(typesCsv.toString()));
                }
                if (append && nextCursor[0] > 0) path.append("&cursor=").append(nextCursor[0]);

                status.setText("Searching…");
                searchBtn.setEnabled(false);
                moreBtn.setVisibility(View.GONE);

                a.api.exec("GET", path.toString(), null, "dm".equals(scope) ? null : spaceSlug, new Api.Done() {
                    public void ok(JSONObject body) {
                        searchBtn.setEnabled(true);
                        JSONArray arr = body.optJSONArray("results");
                        int count = arr == null ? 0 : arr.length();
                        for (int i = 0; i < count; i += 1) {
                            final JSONObject r = arr.optJSONObject(i);
                            if (r == null) continue;
                            final long mid = r.optLong("id", 0);
                            LinearLayout card = Ui.card(a);
                            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                            clp.bottomMargin = Ui.dp(a, 8);

                            LinearLayout top = Ui.row(a);
                            top.addView(Ui.avatarView(a, a.session,
                                    Ui.cleanName(r.optString("senderName", ""), "Member"),
                                    r.optString("senderAvatar", ""), 26));
                            LinearLayout meta = Ui.col(a);
                            LinearLayout.LayoutParams mlp = new LinearLayout.LayoutParams(
                                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                            mlp.leftMargin = Ui.dp(a, 8);
                            meta.addView(Ui.bold(a, Ui.cleanName(r.optString("senderName", ""), "Member"), 13f, Ui.TEXT));
                            meta.addView(Ui.text(a, Ui.clock(r.optLong("createdAt", 0)), 11f, Ui.MUTED));
                            top.addView(meta, mlp);
                            card.addView(top);

                            String snippet = r.has("poll") && r.optJSONObject("poll") != null
                                    ? "📊 Poll: " + r.optJSONObject("poll").optString("question", "")
                                    : r.optString("body", "");
                            if (snippet.length() == 0) snippet = "(attachment)";
                            if (snippet.length() > 220) snippet = snippet.substring(0, 220) + "…";
                            TextView bodyView = Ui.text(a, highlight(snippet, lastQuery[0]), 13f, Ui.TEXT);
                            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                            blp.topMargin = Ui.dp(a, 6);
                            card.addView(bodyView, blp);

                            JSONArray media = r.optJSONArray("media");
                            if ((media != null && media.length() > 0) || r.optBoolean("hasPoll", false)) {
                                StringBuilder tags = new StringBuilder();
                                if (r.optBoolean("hasPoll", false)) tags.append("[Poll] ");
                                if (media != null) {
                                    for (int m = 0; m < media.length(); m += 1) {
                                        JSONObject mo = media.optJSONObject(m);
                                        if (mo != null) tags.append("[").append(mo.optString("kind", "file")).append("] ");
                                    }
                                }
                                TextView badge = Ui.text(a, tags.toString().trim(), 11f, Ui.ACCENT);
                                LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                                tlp.topMargin = Ui.dp(a, 4);
                                card.addView(badge, tlp);
                            }

                            card.setClickable(true);
                            card.setFocusable(true);
                            card.setOnClickListener(new View.OnClickListener() {
                                public void onClick(View view) {
                                    dialog.dismiss();
                                    if (onJump != null && mid > 0) onJump.jump(mid);
                                }
                            });
                            resultsBox.addView(card, clp);
                        }
                        int totalShown = resultsBox.getChildCount();
                        status.setText(totalShown > 0
                                ? "Showing " + totalShown + " match(es). Tap a result to jump to it."
                                : "No messages matched those filters.");
                        boolean hasMore = body.optBoolean("hasMore", false);
                        nextCursor[0] = body.optLong("nextCursor", 0L);
                        moreBtn.setVisibility(hasMore ? View.VISIBLE : View.GONE);
                    }

                    public void fail(String message, int statusCode) {
                        searchBtn.setEnabled(true);
                        status.setText(message == null ? "Search failed." : message);
                    }
                });
            }
        };

        searchBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                appendFlag[0] = false;
                execSearch[0].run();
            }
        });
        moreBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                appendFlag[0] = true;
                execSearch[0].run();
            }
        });
        clearBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                queryInput.setText("");
                senderInput.setText("");
                fromInput.setText("");
                toInput.setText("");
                activeTypes.clear();
                for (int i = 0; i < chipRow.getChildCount(); i += 1) {
                    View v = chipRow.getChildAt(i);
                    if (v instanceof TextView) {
                        v.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 10)));
                        ((TextView) v).setTextColor(Ui.TEXT);
                    }
                }
                resultsBox.removeAllViews();
                moreBtn.setVisibility(View.GONE);
                status.setText("Filters cleared.");
            }
        });

        dialog.show();
    }

    private static CharSequence highlight(String text, String rawQuery) {
        if (text == null || rawQuery == null) return text == null ? "" : text;
        String clean = rawQuery.replace("\"", "").trim();
        if (clean.length() == 0) return text;
        SpannableStringBuilder ssb = new SpannableStringBuilder(text);
        String lower = text.toLowerCase(Locale.US);
        String needle = clean.toLowerCase(Locale.US);
        int idx = 0;
        while (idx < lower.length()) {
            int hit = lower.indexOf(needle, idx);
            if (hit < 0) break;
            ssb.setSpan(new BackgroundColorSpan(0x558B7CFF), hit, hit + needle.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            idx = hit + needle.length();
        }
        return ssb;
    }

    private static long parseDateMs(String raw, boolean endOfDay) {
        if (raw == null || raw.length() < 10) return 0L;
        try {
            SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
            return fmt.parse(raw.substring(0, 10) + (endOfDay ? " 23:59:59" : " 00:00:00")).getTime();
        } catch (Exception ignored) {
            return 0L;
        }
    }

    private static String enc(String v) {
        try { return URLEncoder.encode(v == null ? "" : v, "UTF-8"); }
        catch (Exception e) { return ""; }
    }
}

package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.Editable;
import android.text.TextWatcher;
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
import java.util.ArrayList;
import java.util.List;

/**
 * Private Saved Messages & Collections browser + quick save helper.
 */
final class SavedDialog {

    static void saveMessage(final MainActivity a, String sourceKind, String spaceSlug,
                            int conversationId, long tempConversationId, long messageId) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("sourceKind", sourceKind);
            payload.put("messageId", messageId);
            if (spaceSlug != null && spaceSlug.length() > 0) payload.put("spaceSlug", spaceSlug);
            if (conversationId > 0) payload.put("conversationId", conversationId);
            if (tempConversationId > 0) payload.put("tempConversationId", tempConversationId);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/saved", payload, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Saved to Saved messages.");
            }
            public void fail(String message, int status) {
                a.toast(message == null ? "Couldn't save message." : message);
            }
        });
    }

    static void show(final MainActivity a) {
        final String[] activeCol = {"all"};
        final List<JSONObject> collectionsList = new ArrayList<JSONObject>();

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);
        root.addView(Ui.bold(a, "Saved messages", 18f, Ui.TEXT));
        root.addView(Ui.text(a, "Private across your Spaces, DMs, and Temporary Conversations.", 11.5f, Ui.MUTED));

        HorizontalScrollView colScroll = new HorizontalScrollView(a);
        colScroll.setHorizontalScrollBarEnabled(false);
        final LinearLayout colRow = Ui.row(a);
        colScroll.addView(colRow);
        LinearLayout.LayoutParams csLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        csLp.topMargin = Ui.dp(a, 10);
        root.addView(colScroll, csLp);

        LinearLayout toolRow = Ui.row(a);
        LinearLayout.LayoutParams trLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        trLp.topMargin = Ui.dp(a, 8);
        final EditText filterInput = Ui.input(a, "Filter saved messages…");
        LinearLayout.LayoutParams fiLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        fiLp.rightMargin = Ui.dp(a, 8);
        toolRow.addView(filterInput, fiLp);
        TextView newColBtn = Ui.button(a, "+ Collection", Ui.FIELD, Ui.ACCENT);
        newColBtn.setTextSize(12f);
        toolRow.addView(newColBtn);
        root.addView(toolRow, trLp);

        final LinearLayout colActionsRow = Ui.row(a);
        LinearLayout.LayoutParams caLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        caLp.topMargin = Ui.dp(a, 6);
        TextView renameColBtn = Ui.button(a, "Rename collection", Ui.FIELD, Ui.TEXT);
        renameColBtn.setTextSize(11.5f);
        LinearLayout.LayoutParams rcLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rcLp.rightMargin = Ui.dp(a, 8);
        TextView deleteColBtn = Ui.button(a, "Delete collection", 0x33FF7C92, Ui.DANGER);
        deleteColBtn.setTextSize(11.5f);
        colActionsRow.addView(renameColBtn, rcLp);
        colActionsRow.addView(deleteColBtn);
        colActionsRow.setVisibility(View.GONE);
        root.addView(colActionsRow, caLp);

        final TextView status = Ui.text(a, "Loading saved messages…", 12f, Ui.MUTED);
        LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stLp.topMargin = Ui.dp(a, 8);
        root.addView(status, stLp);

        ScrollView listScroll = new ScrollView(a);
        final LinearLayout listBox = Ui.col(a);
        listScroll.addView(listBox, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams lsLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 320));
        lsLp.topMargin = Ui.dp(a, 8);
        root.addView(listScroll, lsLp);

        final AlertDialog dialog = new AlertDialog.Builder(a)
                .setView(root)
                .setNegativeButton("Close", null)
                .create();

        final Runnable[] reload = new Runnable[1];
        reload[0] = new Runnable() {
            public void run() {
                String q = filterInput.getText().toString().trim();
                StringBuilder path = new StringBuilder("/api/saved?collectionId=").append(enc(activeCol[0]));
                if (q.length() > 0) path.append("&q=").append(enc(q));
                status.setText("Loading…");

                a.api.exec("GET", path.toString(), null, null, new Api.Done() {
                    public void ok(JSONObject body) {
                        collectionsList.clear();
                        JSONArray cols = body.optJSONArray("collections");
                        for (int i = 0; cols != null && i < cols.length(); i += 1) {
                            JSONObject c = cols.optJSONObject(i);
                            if (c != null) collectionsList.add(c);
                        }

                        colRow.removeAllViews();
                        addColChip(a, colRow, "all", "All (" + body.optInt("totalCount", 0) + ")",
                                "all".equals(activeCol[0]), activeCol, reload[0]);
                        addColChip(a, colRow, "uncategorized", "Uncategorized (" + body.optInt("uncategorizedCount", 0) + ")",
                                "uncategorized".equals(activeCol[0]), activeCol, reload[0]);
                        for (JSONObject c : collectionsList) {
                            String cid = String.valueOf(c.optInt("id", 0));
                            String label = c.optString("name", "Collection") + " (" + c.optInt("count", 0) + ")";
                            addColChip(a, colRow, cid, label, cid.equals(activeCol[0]), activeCol, reload[0]);
                        }

                        boolean isCustom = !"all".equals(activeCol[0]) && !"uncategorized".equals(activeCol[0]);
                        colActionsRow.setVisibility(isCustom ? View.VISIBLE : View.GONE);

                        listBox.removeAllViews();
                        JSONArray items = body.optJSONArray("items");
                        int len = items == null ? 0 : items.length();
                        status.setText(len > 0
                                ? len + " saved item(s)."
                                : "No saved messages here yet. Long-press any message → Save.");

                        for (int i = 0; i < len; i += 1) {
                            final JSONObject item = items.optJSONObject(i);
                            if (item == null) continue;
                            final long savedId = item.optLong("id", 0);
                            final boolean unavailable = item.optBoolean("unavailable", false);
                            final String kind = item.optString("sourceKind", "space");

                            LinearLayout card = Ui.card(a);
                            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                            clp.bottomMargin = Ui.dp(a, 8);

                            String origin = "dm".equals(kind)
                                    ? "DM · " + item.optString("conversationName", "Conversation")
                                    : "temp".equals(kind)
                                    ? "Temp · " + item.optString("tempConversationName", "Room")
                                    : "#" + item.optString("spaceName", item.optString("spaceSlug", "Space"));
                            card.addView(Ui.text(a, origin + (unavailable ? " · Unavailable" : ""), 11.5f, Ui.ACCENT));

                            if (unavailable) {
                                TextView unavail = Ui.text(a,
                                        item.optString("unavailableReason", "Original message was deleted or expired."),
                                        12.5f, Ui.DANGER);
                                card.addView(unavail);
                            } else {
                                card.addView(Ui.bold(a, Ui.cleanName(item.optString("senderName", ""), "Member"), 13f, Ui.TEXT));
                                String text = item.has("poll") && item.optJSONObject("poll") != null
                                        ? "📊 Poll: " + item.optJSONObject("poll").optString("question", "")
                                        : item.optString("body", "");
                                if (text.length() == 0) text = "(attachment)";
                                card.addView(Ui.text(a, text, 13f, Ui.TEXT));
                            }

                            LinearLayout acts = Ui.row(a);
                            LinearLayout.LayoutParams alp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                            alp.topMargin = Ui.dp(a, 8);

                            if (!unavailable) {
                                TextView jump = Ui.button(a, "Jump", Ui.ACCENT, Ui.ON_ACCENT);
                                jump.setTextSize(11.5f);
                                Ui.pad(jump, a, 10, 5, 10, 5);
                                LinearLayout.LayoutParams jp = new LinearLayout.LayoutParams(
                                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                                jp.rightMargin = Ui.dp(a, 6);
                                jump.setOnClickListener(new View.OnClickListener() {
                                    public void onClick(View view) {
                                        dialog.dismiss();
                                        long mid = item.optLong("messageId", 0);
                                        if ("dm".equals(kind)) {
                                            a.openDmAt(item.optInt("conversationId", 0),
                                                    item.optString("conversationName", "Chat"), mid);
                                        } else if ("temp".equals(kind)) {
                                            a.openSpaceAt(item.optString("spaceSlug", ""),
                                                    item.optString("spaceName", "Space"),
                                                    item.optLong("tempConversationId", 0), mid);
                                        } else {
                                            a.openSpaceAt(item.optString("spaceSlug", ""),
                                                    item.optString("spaceName", "Space"), 0, mid);
                                        }
                                    }
                                });
                                acts.addView(jump, jp);
                            }

                            TextView move = Ui.button(a, "Collection", Ui.FIELD, Ui.TEXT);
                            move.setTextSize(11.5f);
                            Ui.pad(move, a, 10, 5, 10, 5);
                            LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                            mp.rightMargin = Ui.dp(a, 6);
                            move.setOnClickListener(new View.OnClickListener() {
                                public void onClick(View view) {
                                    pickCollectionForItem(a, savedId, collectionsList, reload[0]);
                                }
                            });
                            acts.addView(move, mp);

                            TextView rm = Ui.button(a, "Remove", 0x33FF7C92, Ui.DANGER);
                            rm.setTextSize(11.5f);
                            Ui.pad(rm, a, 10, 5, 10, 5);
                            rm.setOnClickListener(new View.OnClickListener() {
                                public void onClick(View view) {
                                    a.api.exec("DELETE", "/api/saved/" + savedId, null, null, new Api.Done() {
                                        public void ok(JSONObject b) { reload[0].run(); }
                                        public void fail(String m, int s) { a.toast(m); }
                                    });
                                }
                            });
                            acts.addView(rm);

                            card.addView(acts, alp);
                            listBox.addView(card, clp);
                        }
                    }

                    public void fail(String message, int statusCode) {
                        status.setText(message == null ? "Failed to load." : message);
                    }
                });
            }
        };

        newColBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                final EditText nameInput = Ui.input(a, "Collection name (e.g. Study, Ideas)");
                new AlertDialog.Builder(a)
                        .setTitle("New collection")
                        .setView(nameInput)
                        .setPositiveButton("Create", new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int w) {
                                String n = nameInput.getText().toString().trim();
                                if (n.length() == 0) return;
                                JSONObject b = new JSONObject();
                                try { b.put("name", n); } catch (Exception ignored) { }
                                a.api.exec("POST", "/api/saved/collections", b, null, new Api.Done() {
                                    public void ok(JSONObject res) {
                                        JSONObject col = res.optJSONObject("collection");
                                        if (col != null) activeCol[0] = String.valueOf(col.optInt("id", 0));
                                        reload[0].run();
                                    }
                                    public void fail(String m, int s) { a.toast(m); }
                                });
                            }
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }
        });

        renameColBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                final String colId = activeCol[0];
                final EditText nameInput = Ui.input(a, "New collection name");
                new AlertDialog.Builder(a)
                        .setTitle("Rename collection")
                        .setView(nameInput)
                        .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int w) {
                                String n = nameInput.getText().toString().trim();
                                if (n.length() == 0) return;
                                JSONObject b = new JSONObject();
                                try { b.put("name", n); } catch (Exception ignored) { }
                                a.api.exec("PATCH", "/api/saved/collections/" + colId, b, null, new Api.Done() {
                                    public void ok(JSONObject res) { reload[0].run(); }
                                    public void fail(String m, int s) { a.toast(m); }
                                });
                            }
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }
        });

        deleteColBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                final String colId = activeCol[0];
                a.api.exec("DELETE", "/api/saved/collections/" + colId, null, null, new Api.Done() {
                    public void ok(JSONObject res) {
                        activeCol[0] = "all";
                        reload[0].run();
                    }
                    public void fail(String m, int s) { a.toast(m); }
                });
            }
        });

        final Runnable filterDebounced = new Runnable() {
            public void run() { reload[0].run(); }
        };
        filterInput.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a1, int a2, int a3) { }
            public void onTextChanged(CharSequence s, int a1, int a2, int a3) { }
            public void afterTextChanged(Editable s) {
                a.handler().removeCallbacks(filterDebounced);
                a.handler().postDelayed(filterDebounced, 280);
            }
        });

        dialog.show();
        reload[0].run();
    }

    private static void addColChip(final MainActivity a, LinearLayout row, final String id, String label,
                                   boolean selected, final String[] activeCol, final Runnable onPick) {
        TextView chip = Ui.button(a, label, selected ? Ui.ACCENT : Ui.FIELD, selected ? Ui.ON_ACCENT : Ui.TEXT);
        chip.setTextSize(12f);
        Ui.pad(chip, a, 10, 6, 10, 6);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.rightMargin = Ui.dp(a, 6);
        chip.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                activeCol[0] = id;
                onPick.run();
            }
        });
        row.addView(chip, lp);
    }

    private static void pickCollectionForItem(final MainActivity a, final long savedId,
                                              final List<JSONObject> collections, final Runnable onDone) {
        final String[] labels = new String[collections.size() + 1];
        final int[] ids = new int[collections.size() + 1];
        labels[0] = "Uncategorized";
        ids[0] = 0;
        for (int i = 0; i < collections.size(); i += 1) {
            JSONObject c = collections.get(i);
            labels[i + 1] = c.optString("name", "Collection");
            ids[i + 1] = c.optInt("id", 0);
        }
        new AlertDialog.Builder(a)
                .setTitle("Move to collection")
                .setItems(labels, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        JSONObject b = new JSONObject();
                        try {
                            b.put("collectionId", ids[which] > 0 ? Integer.valueOf(ids[which]) : JSONObject.NULL);
                        } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/saved/" + savedId, b, null, new Api.Done() {
                            public void ok(JSONObject res) { onDone.run(); }
                            public void fail(String m, int s) { a.toast(m); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static String enc(String v) {
        try { return URLEncoder.encode(v == null ? "" : v, "UTF-8"); }
        catch (Exception e) { return ""; }
    }
}

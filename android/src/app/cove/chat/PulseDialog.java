package app.cove.chat;

import android.app.AlertDialog;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;

/**
 * Space Pulse activity card composer & active Space activity list.
 */
final class PulseDialog {

    interface Updated {
        void onPulses(JSONArray pulses);
    }

    private static final String[][] PRESETS = {
            {"studying", "📚", "Studying"},
            {"gaming", "🎮", "Gaming"},
            {"chat", "💬", "Open to chat"},
            {"help", "🆘", "Need help"},
            {"watching", "🎬", "Watching"},
            {"custom", "⚡", "Custom"},
    };

    static String categoryLabel(String cat) {
        if (cat == null) return "Activity";
        for (String[] p : PRESETS) {
            if (p[0].equalsIgnoreCase(cat)) return p[2];
        }
        return cat;
    }

    private static final String[] DUR_LABELS = {"30 minutes", "1 hour", "3 hours", "6 hours", "12 hours"};
    private static final int[] DUR_MINS = {30, 60, 180, 360, 720};

    static void show(final MainActivity a, final String slug, final JSONArray initialPulses,
                     final String myRole, final Updated onUpdated) {
        final String[] selectedCategory = {PRESETS[0][0]};

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);
        root.addView(Ui.bold(a, "Space Pulse", 18f, Ui.TEXT));
        root.addView(Ui.text(a, "Share what you're doing. Pulses expire automatically.", 11.5f, Ui.MUTED));

        HorizontalScrollView presetScroll = new HorizontalScrollView(a);
        presetScroll.setHorizontalScrollBarEnabled(false);
        final LinearLayout presetRow = Ui.row(a);
        presetScroll.addView(presetRow);
        LinearLayout.LayoutParams psLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        psLp.topMargin = Ui.dp(a, 10);
        root.addView(presetScroll, psLp);

        LinearLayout inputRow = Ui.row(a);
        LinearLayout.LayoutParams irLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        irLp.topMargin = Ui.dp(a, 8);
        final EditText emojiInput = Ui.input(a, "⚡");
        emojiInput.setText("📚");
        LinearLayout.LayoutParams emLp = new LinearLayout.LayoutParams(Ui.dp(a, 58), ViewGroup.LayoutParams.WRAP_CONTENT);
        emLp.rightMargin = Ui.dp(a, 8);
        final EditText textInput = Ui.input(a, "Optional detail (max 160 chars)");
        inputRow.addView(emojiInput, emLp);
        inputRow.addView(textInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(inputRow, irLp);

        for (int i = 0; i < PRESETS.length; i += 1) {
            final String[] p = PRESETS[i];
            final TextView chip = Ui.button(a, p[1] + " " + p[2],
                    i == 0 ? Ui.ACCENT : Ui.FIELD, i == 0 ? Ui.ON_ACCENT : Ui.TEXT);
            chip.setTextSize(12f);
            Ui.pad(chip, a, 10, 6, 10, 6);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 6);
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    selectedCategory[0] = p[0];
                    emojiInput.setText(p[1]);
                    for (int j = 0; j < presetRow.getChildCount(); j += 1) {
                        View v = presetRow.getChildAt(j);
                        if (v instanceof TextView) {
                            boolean active = v == chip;
                            v.setBackground(Ui.round(active ? Ui.ACCENT : Ui.FIELD, Ui.dp(a, 10)));
                            ((TextView) v).setTextColor(active ? Ui.ON_ACCENT : Ui.TEXT);
                        }
                    }
                }
            });
            presetRow.addView(chip, cp);
        }

        LinearLayout actionRow = Ui.row(a);
        LinearLayout.LayoutParams arLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        arLp.topMargin = Ui.dp(a, 8);
        final Spinner durSpinner = new Spinner(a);
        ArrayAdapter<String> durAdapter = new ArrayAdapter<String>(a, android.R.layout.simple_spinner_item, DUR_LABELS);
        durAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        durSpinner.setAdapter(durAdapter);
        durSpinner.setSelection(1);
        actionRow.addView(durSpinner, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final TextView shareBtn = Ui.button(a, "Share Pulse", Ui.ACCENT, Ui.ON_ACCENT);
        actionRow.addView(shareBtn);
        root.addView(actionRow, arLp);

        root.addView(Ui.section(a, "ACTIVE IN THIS SPACE"));

        ScrollView listScroll = new ScrollView(a);
        final LinearLayout listBox = Ui.col(a);
        listScroll.addView(listBox, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams lsLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 240));
        lsLp.topMargin = Ui.dp(a, 4);
        root.addView(listScroll, lsLp);

        final Runnable[] paintList = new Runnable[1];
        final JSONArray[] currentPulses = {initialPulses == null ? new JSONArray() : initialPulses};
        final boolean mod = "owner".equals(myRole) || "admin".equals(myRole);

        paintList[0] = new Runnable() {
            public void run() {
                listBox.removeAllViews();
                long now = System.currentTimeMillis();
                int activeShown = 0;
                for (int i = 0; i < currentPulses[0].length(); i += 1) {
                    final JSONObject p = currentPulses[0].optJSONObject(i);
                    if (p == null) continue;
                    long exp = p.optLong("expiresAt", 0);
                    if (exp <= now) continue;
                    activeShown += 1;
                    final long pulseId = p.optLong("id", 0);
                    final boolean joined = p.optBoolean("joinedByMe", false);
                    final boolean mine = p.optBoolean("mine", false);
                    JSONArray joins = p.optJSONArray("joins");
                    int joinCount = joins == null ? 0 : joins.length();

                    LinearLayout card = Ui.card(a);
                    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    clp.bottomMargin = Ui.dp(a, 8);

                    long minsLeft = Math.max(1L, (exp - now + 59999L) / 60000L);
                    String ttl = minsLeft >= 60 ? ((minsLeft + 59) / 60) + "h left" : minsLeft + "m left";
                    card.addView(Ui.bold(a,
                            p.optString("emoji", "⚡") + " " + categoryLabel(p.optString("category", "custom"))
                                    + " · " + Ui.cleanName(p.optString("creatorName", ""), "Member")
                                    + " (" + ttl + ")",
                            13f, Ui.TEXT));
                    String text = p.optString("text", "");
                    if (text.length() > 0) card.addView(Ui.text(a, text, 13f, Ui.TEXT));

                    LinearLayout btns = Ui.row(a);
                    LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    blp.topMargin = Ui.dp(a, 6);

                    TextView joinBtn = Ui.button(a,
                            joined ? "Joined (" + joinCount + ")" : (joinCount > 0 ? "Join (" + joinCount + ")" : "Join"),
                            joined ? Ui.ACCENT : Ui.FIELD,
                            joined ? Ui.ON_ACCENT : Ui.TEXT);
                    joinBtn.setTextSize(12f);
                    Ui.pad(joinBtn, a, 10, 5, 10, 5);
                    LinearLayout.LayoutParams jp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    jp.rightMargin = Ui.dp(a, 8);
                    joinBtn.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            a.api.exec("POST", "/api/pulses/" + pulseId + "/join?space=" + enc(slug),
                                    new JSONObject(), slug, new Api.Done() {
                                        public void ok(JSONObject res) {
                                            JSONArray next = res.optJSONArray("pulses");
                                            if (next != null) {
                                                currentPulses[0] = next;
                                                if (onUpdated != null) onUpdated.onPulses(next);
                                                paintList[0].run();
                                            }
                                        }
                                        public void fail(String m, int s) { a.toast(m); }
                                    });
                        }
                    });
                    btns.addView(joinBtn, jp);

                    if (mine || mod) {
                        TextView rm = Ui.button(a, "Remove", 0x33FF7C92, Ui.DANGER);
                        rm.setTextSize(12f);
                        Ui.pad(rm, a, 10, 5, 10, 5);
                        rm.setOnClickListener(new View.OnClickListener() {
                            public void onClick(View view) {
                                a.api.exec("DELETE", "/api/pulses/" + pulseId + "?space=" + enc(slug),
                                        null, slug, new Api.Done() {
                                            public void ok(JSONObject res) {
                                                JSONArray next = res.optJSONArray("pulses");
                                                if (next != null) {
                                                    currentPulses[0] = next;
                                                    if (onUpdated != null) onUpdated.onPulses(next);
                                                    paintList[0].run();
                                                }
                                            }
                                            public void fail(String m, int s) { a.toast(m); }
                                        });
                            }
                        });
                        btns.addView(rm);
                    }
                    card.addView(btns, blp);
                    listBox.addView(card, clp);
                }
                if (activeShown == 0) {
                    listBox.addView(Ui.text(a, "No active pulses in this space right now.", 13f, Ui.MUTED));
                }
            }
        };

        paintList[0].run();

        shareBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                int idx = durSpinner.getSelectedItemPosition();
                int mins = idx >= 0 && idx < DUR_MINS.length ? DUR_MINS[idx] : 60;
                JSONObject b = new JSONObject();
                try {
                    b.put("category", selectedCategory[0]);
                    b.put("emoji", emojiInput.getText().toString().trim());
                    b.put("text", textInput.getText().toString().trim());
                    b.put("durationMinutes", mins);
                } catch (Exception ignored) { }
                shareBtn.setEnabled(false);
                a.api.exec("POST", "/api/pulses?space=" + enc(slug), b, slug, new Api.Done() {
                    public void ok(JSONObject res) {
                        shareBtn.setEnabled(true);
                        textInput.setText("");
                        JSONArray next = res.optJSONArray("pulses");
                        if (next != null) {
                            currentPulses[0] = next;
                            if (onUpdated != null) onUpdated.onPulses(next);
                            paintList[0].run();
                        }
                        a.toast("Pulse shared!");
                    }
                    public void fail(String m, int s) {
                        shareBtn.setEnabled(true);
                        a.toast(m);
                    }
                });
            }
        });

        AlertDialog dialog = new AlertDialog.Builder(a)
                .setView(root)
                .setNegativeButton("Close", null)
                .create();
        dialog.show();

        a.api.exec("GET", "/api/pulses?space=" + enc(slug), null, slug, new Api.Done() {
            public void ok(JSONObject res) {
                JSONArray next = res.optJSONArray("pulses");
                if (next != null) {
                    currentPulses[0] = next;
                    if (onUpdated != null) onUpdated.onPulses(next);
                    paintList[0].run();
                }
            }
            public void fail(String m, int s) { }
        });
    }

    private static String enc(String v) {
        try { return URLEncoder.encode(v == null ? "" : v, "UTF-8"); }
        catch (Exception e) { return ""; }
    }
}

package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Private per-account message reminders: schedule from any Space, Temp Conv, or DM message,
 * view upcoming/due/completed reminders, snooze +1h, mark done, or remove.
 */
final class RemindersDialog {

    static void create(final MainActivity a, final String sourceKind, final String spaceSlug,
                       final int conversationId, final long tempConversationId,
                       final long messageId, String previewText) {
        LinearLayout form = Ui.col(a);
        Ui.pad(form, a, 16, 12, 16, 4);

        if (previewText != null && previewText.trim().length() > 0) {
            TextView quote = Ui.text(a, "\"" + previewText.trim() + "\"", 12f, Ui.MUTED);
            quote.setMaxLines(2);
            quote.setPadding(0, 0, 0, Ui.dp(a, 10));
            form.addView(quote);
        }

        final String[] labels = {"In 15 minutes", "In 1 hour", "In 3 hours", "Tomorrow at 9:00 AM"};
        final int[] picked = {1};
        final TextView whenChoice = Ui.button(a, "When: " + labels[picked[0]] + " ▾", Ui.FIELD, Ui.TEXT);
        whenChoice.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        whenChoice.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                new AlertDialog.Builder(a)
                        .setTitle("Remind me when?")
                        .setSingleChoiceItems(labels, picked[0], new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int which) {
                                d.dismiss();
                                picked[0] = which;
                                whenChoice.setText("When: " + labels[which] + " ▾");
                            }
                        })
                        .show();
            }
        });
        form.addView(whenChoice);

        final EditText noteInput = Ui.input(a, "Optional note (e.g. Follow up on this)");
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np.topMargin = Ui.dp(a, 10);
        form.addView(noteInput, np);

        new AlertDialog.Builder(a)
                .setTitle("⏰ Remind me")
                .setView(form)
                .setPositiveButton("Set reminder", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        long remindAt = computePresetTime(picked[0]);
                        JSONObject payload = new JSONObject();
                        try {
                            payload.put("sourceKind", sourceKind);
                            payload.put("messageId", messageId);
                            payload.put("remindAt", remindAt);
                            payload.put("note", noteInput.getText().toString().trim());
                            if (spaceSlug != null && spaceSlug.length() > 0) payload.put("spaceSlug", spaceSlug);
                            if (conversationId > 0) payload.put("conversationId", conversationId);
                            if (tempConversationId > 0) payload.put("tempConversationId", tempConversationId);
                        } catch (Exception ignored) { }

                        a.api.exec("POST", "/api/reminders", payload, null, new Api.Done() {
                            public void ok(JSONObject body) {
                                a.toast("Reminder scheduled.");
                            }
                            public void fail(String message, int status) {
                                a.toast(message == null ? "Couldn't schedule reminder." : message);
                            }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static long computePresetTime(int idx) {
        long now = System.currentTimeMillis();
        if (idx == 0) return now + 15L * 60L * 1000L;
        if (idx == 1) return now + 60L * 60L * 1000L;
        if (idx == 2) return now + 3L * 60L * 60L * 1000L;
        Calendar cal = Calendar.getInstance();
        cal.add(Calendar.DAY_OF_YEAR, 1);
        cal.set(Calendar.HOUR_OF_DAY, 9);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    static void show(final MainActivity a) {
        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);
        root.addView(Ui.bold(a, "⏰ Message Reminders", 18f, Ui.TEXT));
        root.addView(Ui.text(a, "Private reminders on messages across Spaces and DMs.", 12f, Ui.MUTED));

        ScrollView scroll = new ScrollView(a);
        final LinearLayout list = Ui.col(a);
        scroll.addView(list, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 380));
        sp.topMargin = Ui.dp(a, 10);
        root.addView(scroll, sp);

        final AlertDialog dlg = new AlertDialog.Builder(a)
                .setView(root)
                .setPositiveButton("Close", null)
                .create();
        dlg.show();

        loadReminders(a, list);
    }

    private static void loadReminders(final MainActivity a, final LinearLayout list) {
        list.removeAllViews();
        list.addView(Ui.text(a, "Loading reminders…", 13f, Ui.MUTED));

        a.api.exec("GET", "/api/reminders", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                list.removeAllViews();
                JSONArray items = body.optJSONArray("reminders");
                if (items == null || items.length() == 0) {
                    TextView empty = Ui.text(a,
                            "No reminders yet.\nLong-press any message and pick ⏰ Remind me.",
                            13f, Ui.MUTED);
                    empty.setGravity(Gravity.CENTER);
                    Ui.pad(empty, a, 12, 32, 12, 32);
                    list.addView(empty);
                    return;
                }
                SimpleDateFormat df = new SimpleDateFormat("MMM d, h:mm a", Locale.US);
                for (int i = 0; i < items.length(); i += 1) {
                    final JSONObject r = items.optJSONObject(i);
                    if (r == null) continue;
                    final long remId = r.optLong("id", 0);
                    boolean due = r.optBoolean("due", false);
                    boolean completed = r.optLong("completedAt", 0) > 0;
                    boolean unavailable = r.optBoolean("unavailable", false);

                    LinearLayout card = Ui.col(a);
                    card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
                    Ui.pad(card, a, 12, 10, 12, 10);
                    LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    cp.bottomMargin = Ui.dp(a, 8);

                    String statusLabel = completed ? "DONE" : (due ? "DUE NOW" : "UPCOMING");
                    int statusColor = completed ? Ui.MUTED : (due ? Ui.DANGER : Ui.ACCENT);
                    LinearLayout top = Ui.row(a);
                    top.addView(Ui.bold(a, statusLabel + " · " + df.format(new Date(r.optLong("remindAt", 0))),
                            11.5f, statusColor),
                            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                    String ctx = "space".equals(r.optString("sourceKind"))
                            ? "#" + r.optString("spaceName", r.optString("spaceSlug", "space"))
                            : ("temp".equals(r.optString("sourceKind"))
                                    ? r.optString("tempConversationName", "Temp Conv")
                                    : "Direct Message");
                    top.addView(Ui.text(a, ctx, 11f, Ui.MUTED));
                    card.addView(top);

                    String note = r.optString("note", "").trim();
                    if (note.length() > 0) {
                        card.addView(Ui.bold(a, note, 13.5f, Ui.TEXT));
                    }
                    String snippet = unavailable
                            ? "Original message is no longer available"
                            : (r.optString("senderName", "Member") + ": " + r.optString("body", ""));
                    TextView msgPreview = Ui.text(a, snippet, 12.5f, unavailable ? Ui.MUTED : Ui.TEXT);
                    msgPreview.setMaxLines(2);
                    card.addView(msgPreview);

                    LinearLayout row = Ui.row(a);
                    Ui.pad(row, a, 0, 8, 0, 0);
                    if (!completed) {
                        TextView doneBtn = Ui.button(a, "Done", Ui.FIELD, Ui.OK);
                        doneBtn.setTextSize(11.5f);
                        Ui.pad(doneBtn, a, 10, 5, 10, 5);
                        LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(
                                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                        dp.rightMargin = Ui.dp(a, 6);
                        doneBtn.setOnClickListener(new View.OnClickListener() {
                            public void onClick(View view) {
                                JSONObject p = new JSONObject();
                                try { p.put("completed", true); } catch (Exception ignored) { }
                                a.api.exec("PATCH", "/api/reminders/" + remId, p, null, new Api.Done() {
                                    public void ok(JSONObject b) { loadReminders(a, list); }
                                    public void fail(String m, int s) { a.toast(m); }
                                });
                            }
                        });
                        row.addView(doneBtn, dp);

                        TextView snoozeBtn = Ui.button(a, "+1h", Ui.FIELD, Ui.ACCENT);
                        snoozeBtn.setTextSize(11.5f);
                        Ui.pad(snoozeBtn, a, 10, 5, 10, 5);
                        snoozeBtn.setOnClickListener(new View.OnClickListener() {
                            public void onClick(View view) {
                                JSONObject p = new JSONObject();
                                try {
                                    p.put("remindAt", System.currentTimeMillis() + 3600L * 1000L);
                                } catch (Exception ignored) { }
                                a.api.exec("PATCH", "/api/reminders/" + remId, p, null, new Api.Done() {
                                    public void ok(JSONObject b) { loadReminders(a, list); }
                                    public void fail(String m, int s) { a.toast(m); }
                                });
                            }
                        });
                        row.addView(snoozeBtn, dp);
                    }
                    TextView delBtn = Ui.button(a, "Delete", 0x33FF7C92, Ui.DANGER);
                    delBtn.setTextSize(11.5f);
                    Ui.pad(delBtn, a, 10, 5, 10, 5);
                    delBtn.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            a.api.exec("DELETE", "/api/reminders/" + remId, null, null, new Api.Done() {
                                public void ok(JSONObject b) { loadReminders(a, list); }
                                public void fail(String m, int s) { a.toast(m); }
                            });
                        }
                    });
                    row.addView(delBtn);
                    card.addView(row);
                    list.addView(card, cp);
                }
            }

            public void fail(String message, int status) {
                list.removeAllViews();
                list.addView(Ui.text(a, message == null ? "Failed to load reminders." : message, 13f, Ui.DANGER));
            }
        });
    }
}

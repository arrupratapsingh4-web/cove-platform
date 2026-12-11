package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Schedule messages for Spaces and DMs and manage pending scheduled items. */
final class ScheduledMessagesDialog {
    static void openSchedulePrompt(
            final MainActivity activity,
            final String targetKind,
            final String spaceSlug,
            final long conversationId,
            final String initialBody,
            final Runnable onScheduled) {
        if (activity.session.isGuest()) {
            activity.toast("Guests cannot schedule messages.");
            return;
        }
        LinearLayout box = Ui.col(activity);
        int pad = Ui.dp(activity, 16);
        box.setPadding(pad, pad, pad, pad);

        final EditText bodyInput = Ui.input(activity, "Message text");
        bodyInput.setText(initialBody != null ? initialBody : "");
        final EditText minsInput = Ui.input(activity, "Deliver in minutes (e.g. 30)");
        minsInput.setText("30");
        TextView note = Ui.text(activity,
                "Note: Background scheduler runs every 15 minutes; delivery occurs on the next cron tick after your chosen time.",
                11.5f, Ui.MUTED);

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = Ui.dp(activity, 10);
        box.addView(bodyInput);
        box.addView(minsInput, lp);
        box.addView(note, lp);

        new AlertDialog.Builder(activity)
                .setTitle("Schedule Message")
                .setView(box)
                .setNegativeButton("Cancel", null)
                .setNeutralButton("View Scheduled", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        openList(activity);
                    }
                })
                .setPositiveButton("Schedule", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        final String text = bodyInput.getText().toString().trim();
                        long mins = 30;
                        try { mins = Long.parseLong(minsInput.getText().toString().trim()); } catch (Exception ignored) {}
                        if (text.length() == 0 || mins < 1) {
                            activity.toast("Enter message text and valid minutes.");
                            return;
                        }
                        final long deliverAt = System.currentTimeMillis() + mins * 60_000L;
                        try {
                            JSONObject payload = new JSONObject()
                                    .put("targetKind", targetKind)
                                    .put("body", text)
                                    .put("deliverAt", deliverAt);
                            if ("space".equals(targetKind)) payload.put("spaceId", spaceSlug);
                            else payload.put("conversationId", conversationId);

                            activity.api.exec("POST", "/api/scheduled-messages", payload, null, new Api.Done() {
                                public void ok(JSONObject body) {
                                    activity.toast("Message scheduled (15-min cron precision).");
                                    if (onScheduled != null) onScheduled.run();
                                }
                                public void fail(String message, int status) {
                                    activity.toast(message);
                                }
                            });
                        } catch (Exception e) {
                            activity.toast("Could not schedule message.");
                        }
                    }
                })
                .show();
    }

    static void openList(final MainActivity activity) {
        if (activity.session.isGuest()) {
            activity.toast("Guests cannot view scheduled messages.");
            return;
        }
        activity.api.exec("GET", "/api/scheduled-messages", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                JSONArray arr = body.optJSONArray("scheduled");
                ScrollView sv = new ScrollView(activity);
                LinearLayout list = Ui.col(activity);
                int pad = Ui.dp(activity, 14);
                list.setPadding(pad, pad, pad, pad);
                sv.addView(list);

                if (arr == null || arr.length() == 0) {
                    list.addView(Ui.text(activity, "No scheduled messages.", 14f, Ui.MUTED));
                } else {
                    SimpleDateFormat fmt = new SimpleDateFormat("MMM d, h:mm a", Locale.getDefault());
                    for (int i = 0; i < arr.length(); i++) {
                        final JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        final long id = item.optLong("id");
                        String status = item.optString("status", "pending");
                        String text = item.optString("body", "");
                        long deliverAt = item.optLong("deliver_at", 0L);

                        TextView tv = Ui.text(activity,
                                "[" + status.toUpperCase(Locale.US) + "] " + fmt.format(new Date(deliverAt)) + "\n" + text,
                                13.5f, Ui.TEXT);
                        list.addView(tv);

                        if ("pending".equals(status)) {
                            LinearLayout actions = Ui.row(activity);
                            TextView editBtn = Ui.button(activity, "Edit", Ui.FIELD, Ui.TEXT);
                            TextView cancelBtn = Ui.button(activity, "Cancel", Ui.FIELD, Ui.TEXT);
                            editBtn.setOnClickListener(new View.OnClickListener() {
                                public void onClick(View v) {
                                    final EditText ed = Ui.input(activity, "New message text");
                                    ed.setText(item.optString("body", ""));
                                    new AlertDialog.Builder(activity)
                                            .setTitle("Edit Scheduled Message")
                                            .setView(ed)
                                            .setNegativeButton("Back", null)
                                            .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                                                public void onClick(DialogInterface d, int w) {
                                                    try {
                                                        JSONObject p = new JSONObject().put("body", ed.getText().toString().trim());
                                                        activity.api.exec("PATCH", "/api/scheduled-messages/" + id, p, null, new Api.Done() {
                                                            public void ok(JSONObject b) {
                                                                activity.toast("Updated.");
                                                            }
                                                            public void fail(String m, int s) {
                                                                activity.toast(m);
                                                            }
                                                        });
                                                    } catch (Exception ignored) {}
                                                }
                                            }).show();
                                }
                            });
                            cancelBtn.setOnClickListener(new View.OnClickListener() {
                                public void onClick(View v) {
                                    activity.api.exec("DELETE", "/api/scheduled-messages/" + id, null, null, new Api.Done() {
                                        public void ok(JSONObject b) {
                                            activity.toast("Scheduled message cancelled.");
                                        }
                                        public void fail(String m, int s) {
                                            activity.toast(m);
                                        }
                                    });
                                }
                            });
                            actions.addView(editBtn);
                            actions.addView(cancelBtn);
                            list.addView(actions);
                        }
                    }
                }

                new AlertDialog.Builder(activity)
                        .setTitle("Scheduled Messages")
                        .setView(sv)
                        .setPositiveButton("Close", null)
                        .show();
            }

            public void fail(String message, int status) {
                activity.toast(message);
            }
        });
    }
}

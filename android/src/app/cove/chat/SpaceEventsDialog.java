package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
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
 * Shared Space Events & Schedule: view upcoming Space events, RSVP (Going / Maybe / Can't),
 * create a new event, or delete events you created (or as admin).
 */
final class SpaceEventsDialog {

    static void show(final MainActivity a, final String slug, final String spaceName, final String myRole) {
        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);

        LinearLayout header = Ui.row(a);
        LinearLayout titles = Ui.col(a);
        titles.addView(Ui.bold(a, "📅 Space Events", 18f, Ui.TEXT));
        titles.addView(Ui.text(a, spaceName, 12f, Ui.MUTED));
        header.addView(titles, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final LinearLayout list = Ui.col(a);
        TextView newBtn = Ui.button(a, "+ New Event", Ui.ACCENT, Ui.ON_ACCENT);
        newBtn.setTextSize(12f);
        Ui.pad(newBtn, a, 10, 6, 10, 6);
        newBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openCreate(a, slug, list, myRole);
            }
        });
        header.addView(newBtn);
        root.addView(header);

        ScrollView scroll = new ScrollView(a);
        scroll.addView(list, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 380));
        sp.topMargin = Ui.dp(a, 10);
        root.addView(scroll, sp);

        new AlertDialog.Builder(a)
                .setView(root)
                .setPositiveButton("Close", null)
                .show();

        loadEvents(a, slug, list, myRole);
    }

    private static void loadEvents(final MainActivity a, final String slug,
                                   final LinearLayout list, final String myRole) {
        list.removeAllViews();
        list.addView(Ui.text(a, "Loading schedule…", 13f, Ui.MUTED));

        a.api.exec("GET", "/api/events-schedule?space=" + slug, null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                list.removeAllViews();
                JSONArray events = body.optJSONArray("events");
                if (events == null || events.length() == 0) {
                    TextView empty = Ui.text(a,
                            "No upcoming events yet.\nTap + New Event to schedule something for the space.",
                            13f, Ui.MUTED);
                    empty.setGravity(Gravity.CENTER);
                    Ui.pad(empty, a, 12, 32, 12, 32);
                    list.addView(empty);
                    return;
                }
                SimpleDateFormat df = new SimpleDateFormat("EEE, MMM d · h:mm a", Locale.US);
                boolean canModerate = "owner".equals(myRole) || "admin".equals(myRole);
                for (int i = 0; i < events.length(); i += 1) {
                    final JSONObject ev = events.optJSONObject(i);
                    if (ev == null) continue;
                    final long evId = ev.optLong("id", 0);
                    String myRsvp = ev.optString("myRsvp", "");

                    LinearLayout card = Ui.col(a);
                    card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
                    Ui.pad(card, a, 12, 10, 12, 10);
                    LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    cp.bottomMargin = Ui.dp(a, 8);

                    card.addView(Ui.bold(a, ev.optString("title", "Event"), 15f, Ui.TEXT));
                    card.addView(Ui.text(a,
                            df.format(new Date(ev.optLong("startsAt", 0)))
                                    + " · by " + ev.optString("creatorName", "Member"),
                            12f, Ui.ACCENT));
                    String loc = ev.optString("location", "").trim();
                    if (loc.length() > 0) card.addView(Ui.text(a, "📍 " + loc, 12f, Ui.MUTED));
                    String desc = ev.optString("description", "").trim();
                    if (desc.length() > 0) card.addView(Ui.text(a, desc, 12.5f, Ui.TEXT));

                    card.addView(Ui.text(a,
                            ev.optInt("goingCount", 0) + " going · " + ev.optInt("maybeCount", 0) + " maybe",
                            11.5f, Ui.OK));

                    LinearLayout rsvpRow = Ui.row(a);
                    Ui.pad(rsvpRow, a, 0, 8, 0, 0);
                    addRsvpButton(a, slug, evId, "Going", "going", "going".equals(myRsvp), list, myRole, rsvpRow);
                    addRsvpButton(a, slug, evId, "Maybe", "maybe", "maybe".equals(myRsvp), list, myRole, rsvpRow);
                    addRsvpButton(a, slug, evId, "Can't", "cant", "cant".equals(myRsvp), list, myRole, rsvpRow);

                    if (ev.optBoolean("mine", false) || canModerate) {
                        TextView delBtn = Ui.button(a, "Cancel", 0x33FF7C92, Ui.DANGER);
                        delBtn.setTextSize(11f);
                        Ui.pad(delBtn, a, 8, 5, 8, 5);
                        delBtn.setOnClickListener(new View.OnClickListener() {
                            public void onClick(View view) {
                                a.api.exec("DELETE", "/api/events-schedule/" + evId + "?space=" + slug,
                                        null, slug, new Api.Done() {
                                            public void ok(JSONObject b) { loadEvents(a, slug, list, myRole); }
                                            public void fail(String m, int s) { a.toast(m); }
                                        });
                            }
                        });
                        rsvpRow.addView(delBtn);
                    }
                    card.addView(rsvpRow);
                    list.addView(card, cp);
                }
            }

            public void fail(String message, int status) {
                list.removeAllViews();
                list.addView(Ui.text(a, message == null ? "Couldn't load events." : message, 13f, Ui.DANGER));
            }
        });
    }

    private static void addRsvpButton(final MainActivity a, final String slug, final long evId,
                                      String label, final String status, final boolean active,
                                      final LinearLayout list, final String myRole, LinearLayout row) {
        TextView btn = Ui.button(a, label, active ? Ui.ACCENT : Ui.FIELD, active ? Ui.ON_ACCENT : Ui.TEXT);
        btn.setTextSize(11.5f);
        Ui.pad(btn, a, 10, 5, 10, 5);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.rightMargin = Ui.dp(a, 6);
        btn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                JSONObject p = new JSONObject();
                try { p.put("status", active ? "none" : status); } catch (Exception ignored) { }
                a.api.exec("POST", "/api/events-schedule/" + evId + "/rsvp?space=" + slug, p, slug, new Api.Done() {
                    public void ok(JSONObject b) { loadEvents(a, slug, list, myRole); }
                    public void fail(String m, int s) { a.toast(m); }
                });
            }
        });
        row.addView(btn, bp);
    }

    private static void openCreate(final MainActivity a, final String slug,
                                   final LinearLayout list, final String myRole) {
        LinearLayout form = Ui.col(a);
        Ui.pad(form, a, 16, 10, 16, 4);
        final EditText titleInput = Ui.input(a, "Event title (e.g. Study session)");
        final EditText locInput = Ui.input(a, "Where / link (optional)");
        final EditText descInput = Ui.input(a, "Details (optional)");

        final String[] whenLabels = {"In 2 hours", "Tonight 8:00 PM", "Tomorrow 6:00 PM", "This Weekend"};
        final int[] picked = {1};
        final TextView whenBtn = Ui.button(a, "Start: " + whenLabels[picked[0]] + " ▾", Ui.FIELD, Ui.TEXT);
        whenBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                new AlertDialog.Builder(a)
                        .setTitle("When does it start?")
                        .setSingleChoiceItems(whenLabels, picked[0], new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int which) {
                                d.dismiss();
                                picked[0] = which;
                                whenBtn.setText("Start: " + whenLabels[which] + " ▾");
                            }
                        })
                        .show();
            }
        });

        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gap.topMargin = Ui.dp(a, 8);
        form.addView(titleInput);
        form.addView(whenBtn, gap);
        form.addView(locInput, gap);
        form.addView(descInput, gap);

        new AlertDialog.Builder(a)
                .setTitle("Create Space Event")
                .setView(form)
                .setPositiveButton("Create", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        String t = titleInput.getText().toString().trim();
                        if (t.length() < 2) {
                            a.toast("Give the event a title (2+ characters).");
                            return;
                        }
                        JSONObject p = new JSONObject();
                        try {
                            p.put("title", t);
                            p.put("location", locInput.getText().toString().trim());
                            p.put("description", descInput.getText().toString().trim());
                            p.put("startsAt", computeEventTime(picked[0]));
                        } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/events-schedule?space=" + slug, p, slug, new Api.Done() {
                            public void ok(JSONObject b) {
                                a.toast("Event created.");
                                loadEvents(a, slug, list, myRole);
                            }
                            public void fail(String m, int s) { a.toast(m); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private static long computeEventTime(int idx) {
        long now = System.currentTimeMillis();
        if (idx == 0) return now + 2L * 3600L * 1000L;
        Calendar cal = Calendar.getInstance();
        if (idx == 1) {
            cal.set(Calendar.HOUR_OF_DAY, 20);
            cal.set(Calendar.MINUTE, 0);
            if (cal.getTimeInMillis() <= now) cal.add(Calendar.DAY_OF_YEAR, 1);
            return cal.getTimeInMillis();
        }
        if (idx == 2) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
            cal.set(Calendar.HOUR_OF_DAY, 18);
            cal.set(Calendar.MINUTE, 0);
            return cal.getTimeInMillis();
        }
        cal.add(Calendar.DAY_OF_YEAR, 3);
        cal.set(Calendar.HOUR_OF_DAY, 15);
        cal.set(Calendar.MINUTE, 0);
        return cal.getTimeInMillis();
    }
}

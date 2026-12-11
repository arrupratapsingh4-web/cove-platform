package app.cove.chat;

import android.app.AlertDialog;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Non-mutating Quick Catch-up summary across Spaces and Direct Messages.
 * Opening Catch-up or viewing previews never alters read state.
 */
final class CatchupDialog {

    static void show(final MainActivity a) {
        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);
        Ui.pad(root, a, 16, 14, 16, 14);
        root.addView(Ui.bold(a, "Quick Catch-up", 18f, Ui.TEXT));
        final TextView summary = Ui.text(a, "Checking unread activity…", 12f, Ui.MUTED);
        root.addView(summary);

        ScrollView scroll = new ScrollView(a);
        final LinearLayout list = Ui.col(a);
        scroll.addView(list, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 340));
        slp.topMargin = Ui.dp(a, 10);
        root.addView(scroll, slp);

        final AlertDialog dialog = new AlertDialog.Builder(a)
                .setView(root)
                .setNegativeButton("Close", null)
                .create();
        dialog.show();

        a.api.exec("GET", "/api/catchup", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                int total = body.optInt("totalUnread", 0);
                JSONArray spaces = body.optJSONArray("spaces");
                JSONArray dms = body.optJSONArray("dms");
                int sc = spaces == null ? 0 : spaces.length();
                int dc = dms == null ? 0 : dms.length();

                if (sc == 0 && dc == 0) {
                    summary.setText("You're all caught up across all Spaces and DMs.");
                    list.addView(Ui.text(a, "No unread messages right now.", 13f, Ui.MUTED));
                    return;
                }
                summary.setText(total + " unread across " + sc + " Space(s) and " + dc
                        + " DM(s). Viewing here keeps unread markers intact.");

                for (int i = 0; i < sc; i += 1) {
                    final JSONObject sp = spaces.optJSONObject(i);
                    if (sp == null) continue;
                    final String slug = sp.optString("spaceSlug", "");
                    final String name = sp.optString("spaceName", slug);
                    int unread = sp.optInt("unreadCount", 0);
                    final JSONObject first = sp.optJSONObject("firstUnread");
                    JSONArray senders = sp.optJSONArray("recentSenders");

                    LinearLayout card = Ui.card(a);
                    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    clp.bottomMargin = Ui.dp(a, 8);
                    card.addView(Ui.bold(a, "# " + name + " · " + unread + " unread", 14f, Ui.ACCENT));

                    if (senders != null && senders.length() > 0) {
                        StringBuilder sb = new StringBuilder("Active: ");
                        for (int s = 0; s < senders.length(); s += 1) {
                            if (s > 0) sb.append(", ");
                            sb.append(senders.optString(s, ""));
                        }
                        card.addView(Ui.text(a, sb.toString(), 11.5f, Ui.MUTED));
                    }
                    if (first != null) {
                        String bodyStr = first.optString("body", "");
                        if (bodyStr.length() == 0) bodyStr = "(attachment / poll)";
                        card.addView(Ui.text(a,
                                Ui.cleanName(first.optString("senderName", ""), "Member") + ": " + bodyStr,
                                13f, Ui.TEXT));
                    }
                    card.setClickable(true);
                    card.setFocusable(true);
                    card.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            dialog.dismiss();
                            long targetId = first == null ? 0L : first.optLong("id", 0L);
                            a.openSpaceAt(slug, name, 0L, targetId);
                        }
                    });
                    list.addView(card, clp);
                }

                for (int i = 0; i < dc; i += 1) {
                    final JSONObject dm = dms.optJSONObject(i);
                    if (dm == null) continue;
                    final int convId = dm.optInt("conversationId", 0);
                    int unread = dm.optInt("unreadCount", 0);
                    JSONObject other = dm.optJSONObject("other");
                    final String otherName = other == null
                            ? "Direct Message"
                            : Ui.cleanName(other.optString("displayName", other.optString("username", "")), "Direct Message");
                    final JSONObject first = dm.optJSONObject("firstUnread");

                    LinearLayout card = Ui.card(a);
                    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    clp.bottomMargin = Ui.dp(a, 8);
                    card.addView(Ui.bold(a, "@ " + otherName + " · " + unread + " unread", 14f, Ui.ACCENT));
                    if (first != null) {
                        String bodyStr = first.optString("body", "");
                        if (bodyStr.length() == 0) bodyStr = "(attachment)";
                        card.addView(Ui.text(a,
                                Ui.cleanName(first.optString("senderName", ""), otherName) + ": " + bodyStr,
                                13f, Ui.TEXT));
                    }
                    card.setClickable(true);
                    card.setFocusable(true);
                    card.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            dialog.dismiss();
                            long targetId = first == null ? 0L : first.optLong("id", 0L);
                            a.openDmAt(convId, otherName, targetId);
                        }
                    });
                    list.addView(card, clp);
                }
            }

            public void fail(String message, int status) {
                summary.setText(message == null ? "Couldn't load Catch-up." : message);
            }
        });
    }
}
